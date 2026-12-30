const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
// TOPIK roadmap and reports (K1F + KOREAN_PLAN.md §8): Hangul gate stage, word quota per 급,
// tense/aspirated upkeep, rotating follow-up, "Học ngay" queue, coverage 1–6, sound-group errors.
const day=offset=>{const d=new Date();d.setDate(d.getDate()+offset);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const everyDay=m=>Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,m]));
let server,a;
const user=async(username,target,minutes=60)=>{
  const c=client(server.base);
  await c.request('/auth/register','POST',{username,password:'test-password-123'},201);
  await c.request('/profile','PUT',{exam:'topik',target,daily_minutes:minutes});
  c.id=(await c.request('/me')).id;
  return c;
};
// `rows`: [focus, correct, feedback] newest last, as the drill logs them.
const drill=(id,rows)=>{
  const ins=server.db.prepare("INSERT INTO ko_drill_log(user_id,kind,item,mode,focus,expected,answered,correct,feedback) VALUES(?,'hangul','가','read',?,'ga','ga',?,?)");
  for(const [focus,ok,feedback] of rows)ins.run(id,focus,ok?1:0,feedback??(ok?'ok':'wrong'));
};
const gatePass=(laryngealWrong=0)=>Array.from({length:100},(_,i)=>i<20?['laryngeal',i>=laryngealWrong]:i<40?['batchim',true]:[null,true]);
const calendar=async(c,from,to)=>(await c.request(`/roadmap/calendar?from=${day(from)}&to=${day(to)}`)).days.flatMap(d=>d.sessions.map(s=>({...s,date:d.date})));
before(async()=>{server=await startServer();a=await user('kor_a',1);});
after(async()=>{await server?.stop();});

test('TOPIK 1 roadmap: Hangul gate days first, word quota per 급, rotating follow-up, no writing',async()=>{
  const none=await a.request('/roadmap');
  assert.ok(!none.defaults.phases.includes('diagnostic'));
  const r=await a.request('/roadmap','POST',{weeks:8,availability:everyDay(60)});
  assert.equal(r.roadmap.exam,'topik');assert.equal(r.roadmap.availability.topik_format,'pbt');
  assert.ok(r.method_note_vi.some(n=>/Hangul/.test(n))&&r.method_note_vi.some(n=>/căng\/bật hơi/.test(n)));
  const q=r.vocab_quota;
  assert.equal(q.target_level,1);assert.equal(q.ceiling,20);assert.ok(q.missing>0&&q.per_day<=Math.min(20,q.new_cap));
  assert.deepEqual(q.levels.map(l=>l.level),[1]);assert.equal(q.levels[0].missing,q.missing);
  const g=r.gate_progress;
  assert.equal(g.kind,'hangul');assert.equal(g.passed,false);
  assert.deepEqual(g.thresholds,{overall_acc:0.9,special_acc:0.75,min:50,special_min:20});
  // Every study day of the first 10 has a gate drill on the Hangul page, and no mock.
  const first=(await a.request(`/roadmap/calendar?from=${day(0)}&to=${day(9)}`)).days.filter(d=>d.sessions.length);
  assert.ok(first.length>=9);
  for(const d of first){
    const h=d.sessions.find(s=>s.activity==='hangul');
    assert.ok(h,d.date);assert.equal(h.action.page,'hangul');
    assert.deepEqual(h.action.params,{gate:true,tab:'drill',mode:'read',focus:'mixed'});
    assert.ok(!d.sessions.some(s=>/^mock_/.test(s.activity)));
    assert.ok(d.sessions.filter(s=>s.action.params?.new_words).every(s=>s.action.params.new_words<=8),d.date);
  }
  const sessions=await calendar(a,0,55);
  const main=new Set(sessions.filter(s=>s.priority===2).map(s=>s.skill));
  for(const skill of ['listening','reading','vocabulary'])assert.ok(main.has(skill),skill);
  assert.ok(!sessions.some(s=>s.skill==='writing'),'TOPIK I has no writing');
  // TOPIK I sections of the paper; follow-up turns dictation → pronunciation → mistakes.
  const sections=sessions.filter(s=>s.priority===2&&['listening','reading'].includes(s.skill)&&s.activity!=='mixed').map(s=>s.action.params.section).filter(Boolean);
  assert.ok(sections.length>0&&sections.every(x=>/^[lr]1_/.test(x)),JSON.stringify([...new Set(sections)]));
  const follow=new Set(sessions.filter(s=>s.priority===1&&!/new_words|flashcards|hangul/.test(s.activity)).map(s=>s.activity));
  for(const f of ['dictation','pron','error_review'])assert.ok(follow.has(f),JSON.stringify([...follow]));
  assert.ok(!follow.has('youtube')&&!follow.has('extensive'));
  const pron=sessions.find(s=>s.activity==='pron');
  assert.deepEqual(pron.action,{page:'hangul',params:{tab:'drill',mode:'batchim',focus:'batchim'}});
  const goals=r.weeks.flatMap(w=>w.goals.map(x=>x.kind));
  assert.ok(goals.includes('hangul')&&goals.includes('new_words'),JSON.stringify([...new Set(goals)]));
});

test('"Học ngay" runs today\'s Korean roadmap blocks, Hangul drill included',async()=>{
  const run=await a.request('/session/today','POST',{});
  assert.equal(run.source,'roadmap');
  const h=run.steps.find(s=>s.action?.page==='hangul');
  assert.ok(h&&h.kind==='page',JSON.stringify(run.steps.map(s=>[s.kind,s.action?.page])));
  assert.equal(h.action.params.gate,true);
  // Ten answers on the drill are the evidence that completes the block.
  drill(a.id,Array.from({length:10},()=>[null,true]));
  const today=(await a.request('/roadmap')).today.find(s=>s.activity==='hangul');
  assert.equal(today.status,'done');
});

test('TOPIK reports: coverage 급 1–6 against the 2017 curriculum, sound-group errors, part targets',async()=>{
  drill(a.id,[['laryngeal',false],['laryngeal',false],['laryngeal',true],['laryngeal',true],['batchim',false],['batchim',true],['vowel',true],[null,false,'liaison']]);
  const s=await a.request('/reports/summary?range=7d');
  const cov=s.vocab_coverage;
  assert.equal(cov.target_level,1);assert.equal(cov.levels[0].label_vi,'TOPIK cấp 1');
  assert.equal(cov.levels[0].syllabus_words,735);assert.ok(cov.levels[0].in_target);
  assert.ok(cov.to_target.total>0&&cov.to_target.syllabus_words===735);
  assert.ok(!cov.levels.some(l=>l.level>6));
  const ks=s.ko_sounds,row=k=>ks.rows.find(r=>r.kind===k);
  assert.equal(ks.answers,18);
  assert.deepEqual([row('laryngeal').attempts,row('laryngeal').errors,row('laryngeal').error_pct],[4,2,50]);
  assert.deepEqual([row('batchim').attempts,row('batchim').errors],[2,1]);
  assert.deepEqual([row('vowel').attempts,row('vowel').errors],[1,0]);
  assert.deepEqual([row('liaison').attempts,row('liaison').errors],[18,1]);
  const p=s.prediction;
  assert.equal(p.topik_level,1);assert.equal(p.target,80);
  assert.deepEqual(p.parts.map(x=>[x.skill,x.target,x.max]),[['listening',40,100],['reading',40,100]]);
  // Other exams carry no Korean blocks.
  const en=client(server.base);
  await en.request('/auth/register','POST',{username:'kor_en',password:'test-password-123'},201);
  await en.request('/profile','PUT',{exam:'toeic',target:600,daily_minutes:30});
  assert.equal((await en.request('/reports/summary?range=7d')).ko_sounds,null);
});

test('Hangul gate passed: gate days drop at the next rebalance; 급 1 keeps 3 short triplet drills a week',async()=>{
  const b=await user('kor_b',1,45);
  await b.request('/roadmap','POST',{weeks:8,availability:everyDay(45)});
  assert.ok((await calendar(b,1,7)).filter(s=>s.activity==='hangul'&&s.action.params.gate).length>=6);
  drill(b.id,gatePass());
  await b.request('/roadmap/rebalance','POST',{});
  const g=(await b.request('/roadmap')).gate_progress;
  assert.equal(g.passed,true);assert.equal(g.metrics.attempts,100);assert.equal(g.metrics.special_attempts,40);
  const month=(await calendar(b,1,28)).filter(s=>s.activity==='hangul');
  assert.ok(month.every(s=>!s.action.params.gate&&s.action.params.mode==='triplet'&&s.action.params.focus==='laryngeal'&&s.minutes===5));
  assert.ok(month.length>=8&&month.length<=14,`${month.length}`);
});

test('TOPIK 4: Hangul stage too, then triplet upkeep only while tense/aspirated accuracy is under 85%',async()=>{
  const c=await user('kor_c',4);
  const r=await c.request('/roadmap','POST',{weeks:8,availability:everyDay(60)});
  assert.equal(r.gate_progress.kind,'hangul');
  assert.deepEqual(r.vocab_quota.levels.map(l=>l.level),[1,2,3,4]);
  assert.ok((await calendar(c,0,6)).some(s=>s.activity==='hangul'&&s.action.params.gate));
  drill(c.id,gatePass());
  await c.request('/roadmap/rebalance','POST',{});
  assert.equal((await calendar(c,1,28)).filter(s=>s.activity==='hangul').length,0);
  // Newest window: triplets 16/20 (80%) while the gate still passes.
  drill(c.id,gatePass(4));
  await c.request('/roadmap/rebalance','POST',{});
  const g=(await c.request('/roadmap')).gate_progress;
  assert.equal(g.passed,true);
  const week=(await calendar(c,1,28)).filter(s=>s.activity==='hangul');
  assert.ok(week.length>=3&&week.length<=5,`${week.length}`);
  const cov=(await c.request('/reports/summary?range=7d')).vocab_coverage;
  assert.equal(cov.target_level,4);
  assert.deepEqual(cov.levels.filter(l=>l.in_target).map(l=>l.level),[1,2,3,4]);
  assert.equal(cov.to_target.syllabus_words,735+1100+1655+2200);
  assert.equal((await c.request('/reports/summary?range=7d')).prediction.parts.length,3);
});

test('TOPIK 3–4: TOPIK II sections, Writing 51–54 as a main skill, mock only once a paper II set exists',async()=>{
  for(const target of [3,4]){
    const c=await user(`kor_w${target}`,target);
    const r=await c.request('/roadmap','POST',{weeks:8,availability:everyDay(60)});
    assert.deepEqual(Object.keys(r.roadmap.weights).sort(),['listening','reading','writing']);
    assert.ok(r.method_note_vi.some(n=>/buổi Viết \(câu 51–54\)/.test(n)));
    drill(c.id,gatePass());
    await c.request('/roadmap/rebalance','POST',{});
    const sessions=await calendar(c,0,55),main=sessions.filter(s=>s.priority===2);
    const skills=new Set(main.map(s=>s.skill));
    assert.ok(['listening','reading','writing'].every(x=>skills.has(x)),`${target} ${[...skills]}`);
    const writing=main.filter(s=>s.skill==='writing');
    assert.ok(writing.length>=4&&writing.every(s=>s.activity==='writing_task'&&s.action.page==='writing'&&s.action.params.exam==='topik'),`${target}`);
    assert.deepEqual([...new Set(writing.map(s=>s.action.params.section))].sort(),['w_51','w_52','w_53','w_54']);
    const sections=main.filter(s=>['listening','reading'].includes(s.skill)&&s.activity!=='mixed').map(s=>s.action.params.section).filter(Boolean);
    assert.ok(sections.length>0&&sections.every(x=>/^[lr]2_/.test(x)),JSON.stringify([...new Set(sections)]));
    // No TOPIK II mock set in the library yet: mocks wait for one (K5), a II full mock is 듣기 + 읽기.
    for(const m of sessions.filter(s=>s.activity==='mock_full'))assert.equal(m.minutes,130);
  }
});
