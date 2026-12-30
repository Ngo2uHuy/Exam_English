const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// JLPT roadmap and reports (J1F + JAPANESE_PLAN.md §10): kana gate, word + kanji quotas,
// 言語知識/読解 turns, rotating follow-up sessions, kanji attached to new words, coverage.
const root=path.join(__dirname,'..');
const jaWords=['content/ja/vocab','content/ja/kanji'].flatMap(d=>fs.readdirSync(path.join(root,d)).filter(f=>f.endsWith('.json')).map(f=>require(path.join(root,d,f))));
const words=jaWords.flatMap(j=>j.course_words||[]);
const lessons=jaWords.flatMap(j=>j.course_lessons||[]);
const kanjiIds=new Set(words.filter(w=>w.id.startsWith('jak:')).map(w=>w.id));
const day=offset=>{const d=new Date();d.setDate(d.getDate()+offset);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const everyDay=m=>Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,m]));
let server,a,b,bId;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  for(const [c,username] of [[a,'jar_a'],[b,'jar_b']])await c.request('/auth/register','POST',{username,password:'test-password-123'},201);
  bId=(await b.request('/me')).id;
});
after(async()=>{await server?.stop();});

test('JLPT N5 roadmap: kana gate first, words + kanji quota, reading turns, mocks after the gate',async()=>{
  await a.request('/profile','PUT',{exam:'jlpt',target:5,daily_minutes:60});
  const none=await a.request('/roadmap');
  assert.ok(!none.defaults.phases.includes('diagnostic'));
  const r=await a.request('/roadmap','POST',{weeks:8,availability:everyDay(60)});
  assert.equal(r.roadmap.exam,'jlpt');assert.equal(r.roadmap.availability.handwriting,null);
  assert.ok(r.method_note_vi.some(n=>/kana/.test(n)));
  const q=r.vocab_quota;
  assert.equal(q.target_level,5);assert.ok(q.missing>0&&q.missing_words===q.missing);
  assert.equal(q.ceiling,15);assert.ok(q.per_day<=Math.min(15,q.new_cap));
  assert.ok(q.missing_kanji>0&&q.kanji_per_day>0&&q.kanji_per_day<=5);
  const sessions=(await a.request(`/roadmap/calendar?from=${day(0)}&to=${day(55)}`)).days.flatMap(d=>d.sessions.map(s=>({...s,date:d.date})));
  // A beginner gets mocks (a full N5 paper exists) but no diagnostic, and none while the kana gate is open.
  assert.ok(!sessions.some(s=>s.activity==='diagnostic'));
  const mocks=sessions.filter(s=>/^mock_/.test(s.activity));
  assert.ok(mocks.length>0,'N5 roadmap schedules mocks');
  assert.ok(mocks.every(s=>s.date>=day(14)&&s.action.page==='tests'&&s.action.params.exam==='jlpt'));
  // Kana gate: every study day of the first two weeks has a kana drill.
  const first=(await a.request(`/roadmap/calendar?from=${day(0)}&to=${day(13)}`)).days.filter(d=>d.sessions.length);
  assert.ok(first.length>=13);
  for(const d of first)assert.ok(d.sessions.some(s=>s.activity==='kana'&&s.action.page==='kana'),d.date);
  // Words are a main skill at N5–N4; new-word sessions carry the kanji quota.
  const main=new Set(sessions.filter(s=>s.priority===2).map(s=>s.skill));
  for(const skill of ['listening','reading','vocabulary'])assert.ok(main.has(skill),skill);
  const nw=sessions.filter(s=>s.activity==='new_words');
  assert.ok(nw.length>0&&nw.every(s=>s.action.params.new_kanji>0));
  // Reading turns between 言語知識 (v_/g_) and 読解 (r_), about 60 : 40.
  const reading=sessions.filter(s=>s.skill==='reading'&&s.priority===2&&s.activity!=='mixed'&&!/^mock_/.test(s.activity)).map(s=>s.action.params.section);
  const lk=reading.filter(x=>/^[vg]_/.test(x)).length,rd=reading.filter(x=>/^r_/.test(x)).length;
  assert.equal(lk+rd,reading.length);assert.ok(rd>0&&lk>rd,JSON.stringify(reading));
  // The follow-up session turns instead of always reviewing errors.
  const follow=new Set(sessions.filter(s=>s.priority===1&&!/new_words|flashcards|kana/.test(s.activity)).map(s=>s.activity));
  assert.ok(follow.has('dictation')&&follow.has('extensive'),JSON.stringify([...follow]));
  const goals=r.weeks.flatMap(w=>w.goals.map(g=>g.kind));
  assert.ok(goals.includes('kana')&&goals.includes('new_kanji'),JSON.stringify([...new Set(goals)]));
});

test('JLPT reports: word and kanji coverage from N5 down to the target',async()=>{
  const s=await a.request('/reports/summary?range=7d');
  const cov=s.vocab_coverage;
  assert.equal(cov.target_level,5);assert.equal(cov.levels[0].label_vi,'N5');
  assert.ok(cov.levels.find(l=>l.level===5).in_target);
  assert.ok(cov.to_target.total>0&&cov.to_target.learned===0);
  assert.ok(cov.kanji.to_target.total>0);
  assert.ok(s.skills.some(x=>x.skill==='vocabulary'));
});

test('kana gate passed: warm-up days drop at the next rebalance',async()=>{
  await b.request('/profile','PUT',{exam:'jlpt',target:4,daily_minutes:45});
  await b.request('/roadmap','POST',{weeks:6,availability:everyDay(45)});
  const before=(await b.request(`/roadmap/calendar?from=${day(1)}&to=${day(7)}`)).days.flatMap(d=>d.sessions);
  assert.ok(before.filter(s=>s.activity==='kana').length>=6);
  const g0=(await b.request('/roadmap')).gate_progress;
  assert.equal(g0.kind,'kana');assert.equal(g0.passed,false);
  assert.deepEqual(g0.metrics,{overall_acc:null,special_acc:null,attempts:0,special_attempts:0});
  assert.deepEqual(g0.thresholds,{overall_acc:0.9,special_acc:0.85,min:50,special_min:10});
  const ins=server.db.prepare("INSERT INTO ja_drill_log(user_id,kind,item,mode,expected,answered,correct) VALUES(?,'kana',?,'read',?,?,1)");
  for(let i=0;i<100;i++){const item=i%3?'あ':'かっき';ins.run(bId,item,item,item);}
  await b.request('/roadmap/rebalance','POST',{});
  const after=(await b.request(`/roadmap/calendar?from=${day(1)}&to=${day(7)}`)).days.flatMap(d=>d.sessions);
  // Gate passed with special sounds at 100%: no kana upkeep at all.
  assert.equal(after.filter(s=>s.activity==='kana').length,0,JSON.stringify(after.map(s=>s.activity)));
  assert.ok(!after.some(s=>s.activity==='kana'&&s.action.params.gate));
  const g1=(await b.request('/roadmap')).gate_progress;
  assert.equal(g1.passed,true);assert.equal(g1.metrics.attempts,100);assert.equal(g1.metrics.special_attempts,34);
  assert.equal(g1.metrics.overall_acc,1);
  assert.deepEqual((await b.request('/ja/kana?mode=read')).gate,g1);
  // The kana drill can focus the special sounds and reports them per type.
  const k=await b.request('/ja/kana?mode=read&focus=special');
  assert.ok(['dakuten','yoon','sokuon','choon'].some(t=>k.stats.by_type[t]));
  assert.equal(k.stats.by_type.sokuon.total,34);
});

test('kana upkeep after the gate: one session a week while special sounds stay under 90%',async()=>{
  // Newest 100 answers: 34 special sounds at 30/34 (88%), the rest basic and right; gate still passes.
  const ins=server.db.prepare("INSERT INTO ja_drill_log(user_id,kind,item,mode,expected,answered,correct) VALUES(?,'kana',?,'read',?,?,?)");
  for(let i=0;i<100;i++){const sp=i%3===0;const item=sp?'かっき':'あ';ins.run(bId,item,item,item,i%27===0?0:1);}
  await b.request('/roadmap/rebalance','POST',{});
  const g=(await b.request('/roadmap')).gate_progress;
  assert.equal(g.passed,true);assert.ok(g.metrics.special_acc<0.9&&g.metrics.special_acc>=0.85,JSON.stringify(g.metrics));
  const week=(await b.request(`/roadmap/calendar?from=${day(1)}&to=${day(7)}`)).days.flatMap(d=>d.sessions);
  assert.equal(week.filter(s=>s.activity==='kana').length,1,JSON.stringify(week.map(s=>s.activity)));
  const month=(await b.request(`/roadmap/calendar?from=${day(1)}&to=${day(28)}`)).days.flatMap(d=>d.sessions);
  assert.ok(month.filter(s=>s.activity==='kana').length<=5,'at most one a week');
});

test('learning words attaches up to 3 kanji cards and furigana flags',async()=>{
  const lesson=lessons.find(l=>words.filter(w=>w.lesson_id===l.id).slice(0,5).some(w=>[...w.term].some(c=>kanjiIds.has('jak:'+c))));
  assert.ok(lesson,'a lesson with kanji cards');
  const s=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:lesson.id});
  const kanji=s.preview.filter(w=>w.id.startsWith('jak:'));
  assert.ok(kanji.length>=1&&kanji.length<=3,JSON.stringify(s.preview.map(w=>w.id)));
  assert.ok(s.preview.every(w=>w.show_furigana===true));
  const q=(await a.request(`/course-sessions/${s.id}`)).question;
  assert.equal(q.show_furigana,true);
});

test('JLPT N4 roadmap: diagnostic week and mocks, none on gate days; N3 has them, N1 has neither',async()=>{
  const c=client(server.base);
  await c.request('/auth/register','POST',{username:'jar_c',password:'test-password-123'},201);
  await c.request('/profile','PUT',{exam:'jlpt',target:4,daily_minutes:60});
  assert.ok((await c.request('/roadmap')).defaults.phases.includes('diagnostic'));
  await c.request('/roadmap','POST',{weeks:8,availability:everyDay(60)});
  const days=(await c.request(`/roadmap/calendar?from=${day(0)}&to=${day(55)}`)).days;
  const sessions=days.flatMap(d=>d.sessions.map(s=>({...s,date:d.date})));
  const diag=sessions.filter(s=>s.activity==='diagnostic');
  assert.equal(diag.length,1);assert.deepEqual(diag[0].action.params,{exam:'jlpt',skill:'general',mode:'diagnostic'});
  const mocks=sessions.filter(s=>/^mock_/.test(s.activity));
  assert.ok(mocks.length>0);
  // A day holds one special session: no mock shares the diagnostic day or a kana-gate day.
  for(const m of mocks){
    assert.notEqual(m.date,diag[0].date);
    const same=days.find(d=>d.date===m.date).sessions;
    assert.ok(!same.some(s=>s.activity==='kana'&&s.action.params.gate),m.date);
  }
  // N3 has a checked paper and authored sets; N1 still has neither (N2 has its layout only).
  await c.request('/profile','PUT',{exam:'jlpt',target:3,daily_minutes:60});
  const n3=await c.request('/roadmap','POST',{weeks:8,availability:everyDay(60)});
  assert.ok(n3.weeks.flatMap(w=>w.goals.map(g=>g.kind)).some(k=>/mock|diagnostic/.test(k)));
  const d=await c.request('/profile','PUT',{exam:'jlpt',target:1,daily_minutes:60});
  assert.equal(d.target,1);
  const n2=await c.request('/roadmap','POST',{weeks:8,availability:everyDay(60)});
  assert.ok(!n2.weeks.flatMap(w=>w.goals.map(g=>g.kind)).some(k=>/mock|diagnostic/.test(k)));
});
