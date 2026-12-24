const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// Korean words, Hanja, Hangul table, drill, pronunciation and course cards (KOREAN_PLAN.md K1C).
const koDir=path.join(__dirname,'..','content','ko');
const read=f=>JSON.parse(fs.readFileSync(path.join(koDir,f),'utf8'));
const vocab=['vocab/topik1.json','vocab/topik2.json'].map(read);
const words=vocab.flatMap(f=>f.course_words);
const jamo=read('hangul/jamo.json').ko_jamo;
const hanja=read('hanja/hanja.json').ko_hanja;
const KO_KINDS=['ko2vi','listen','vi2ko','cloze','hv2ko','pron','dictation'];
let server,a,b;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'kv_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'kv_b',password:'test-password-123'},201);
  await a.request('/profile','PUT',{exam:'topik',target:1,daily_minutes:30});
});
after(async()=>{await server?.stop();});
const uid=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;
const enc=encodeURIComponent;

test('words: search by Hangul, pronunciation, romanisation, Hán Việt and meaning; level filter',async()=>{
  const all=await a.request('/ko/words?limit=1');
  assert.equal(all.total,words.length);assert.equal(all.lang,'ko');
  assert.equal((await a.request('/ko/words?level=1&limit=1')).total,words.filter(w=>w.ko.topik===1).length);
  await a.request('/ko/words?level=7','GET',undefined,400);
  await a.request('/ko/words?level=0','GET',undefined,400);
  const w=words.find(x=>x.term==='학교');
  for(const q of ['학교','학꾜','hakgyo','haggyo','học hiệu','hoc hieu','學校']){
    const r=await a.request('/ko/words?q='+enc(q)+'&limit=200');
    assert.ok(r.words.some(x=>x.id===w.id),`query ${q} finds 학교`);
  }
  const meaning=words.find(x=>x.meaning_vi.length>4&&!x.meaning_vi.includes(';'));
  assert.ok((await a.request('/ko/words?q='+enc(meaning.meaning_vi)+'&limit=200')).words.some(x=>x.id===meaning.id));
  assert.equal((await a.request('/ko/words?q=zzzzqq')).total,0);
  assert.equal((await a.request('/ko/words?q='+enc('!!!'))).total,0);
  server.db.prepare("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,5,5,2,0,3,0,3,0,0,0,1,'ko')").run(uid('kv_a'),w.id);
  assert.equal((await a.request('/ko/words?q='+enc('학교'))).words.find(x=>x.id===w.id).progress.reps,3);
  assert.equal((await b.request('/ko/words?q='+enc('학교'))).words.find(x=>x.id===w.id).progress,null);
});

test('hanja: readings, Hán Việt and the words using it',async()=>{
  const h=hanja.find(x=>x.ch==='學');
  const r=await a.request('/ko/hanja/'+enc('學'));
  assert.deepEqual([r.ch,r.readings,r.hanviet,r.level],[h.ch,h.readings,h.hanviet,h.level]);
  assert.equal(r.hun,h.hun);
  assert.equal(r.words.length,h.words.length);
  assert.ok(r.words.every(x=>x.id&&x.term.includes('학')&&x.meaning_vi));
  await a.request('/ko/hanja/'+enc('學校'),'GET',undefined,400);
  await a.request('/ko/hanja/'+enc('학'),'GET',undefined,400);
  await a.request('/ko/hanja/'+enc('龘'),'GET',undefined,404);
});

test('hangul table: 40 letters + 11 겹받침 with stroke counts',async()=>{
  const t=await a.request('/ko/hangul');
  assert.equal(t.length,51);assert.equal(t.length,jamo.length);
  const g=t.find(x=>x.jamo==='ㄱ');
  assert.deepEqual([g.name,g.kind,g.group,g.rr.initial,g.rr.final,g.rep_final],['기역','consonant','basic','g','k','ㄱ']);
  assert.deepEqual(g.example,{syllable:'가',word:'가방'});
  assert.ok(g.strokes>0);
  const dalk=t.find(x=>x.jamo==='ㄺ');
  assert.equal(dalk.strokes,t.find(x=>x.jamo==='ㄹ').strokes+g.strokes);
  assert.equal(t.filter(x=>x.kind==='vowel').length,21);
});

test('pron: dictionary form with rule steps, rule fallback, corrected source entries',async()=>{
  const r=await a.request('/ko/pron?text='+enc('학교'));
  assert.deepEqual([r.text,r.pron,r.rr,r.source,r.exception],['학교','학꾜','hakgyo','krdict',false]);
  assert.ok(r.steps.some(s=>s.rule==='tensification'&&s.name_vi));
  const phrase=await a.request('/ko/pron?text='+enc('밥 먹어요'));
  assert.equal(phrase.pron,'밤 머거요');assert.equal(phrase.source,'rule');
  assert.deepEqual(phrase.steps.map(s=>s.rule),['liaison','nasalization']);
  // krdict wrote 자근아버지; the source is corrected in scripts/ko/authoring/pron_fix.tsv.
  const fixed=await a.request('/ko/pron?text='+enc('작은아버지'));
  assert.deepEqual([fixed.pron,fixed.source],['자그나버지','self']);
  await a.request('/ko/pron?text=','GET',undefined,400);
  await a.request('/ko/pron?text=hello','GET',undefined,400);
});

test('drill: 10 questions per mode, graded answers logged to ko_drill_log, gate progress',async()=>{
  await a.request('/ko/drill?mode=bogus','GET',undefined,400);
  await a.request('/ko/drill?set=bogus','GET',undefined,400);
  await a.request('/ko/drill?focus=bogus','GET',undefined,400);
  for(const mode of ['read','listen','triplet','build','batchim','write']){
    const d=await a.request(`/ko/drill?mode=${mode}&set=all`);
    assert.equal(d.questions.length,10,mode);
    assert.equal(d.gate.kind,'hangul');
    for(const q of d.questions){
      assert.equal([...q.item].length,1,`${mode} ${q.item}`);
      if(['listen','triplet'].includes(mode))assert.ok(q.options.includes(q.item)&&q.audio_text===q.item);
      if(mode==='batchim')assert.deepEqual(q.options,['ㄱ','ㄴ','ㄷ','ㄹ','ㅁ','ㅂ','ㅇ']);
      if(mode==='write')assert.ok(q.strokes>0);
      if(mode==='build')assert.ok(q.tiles.lead.length>=2&&q.tiles.vowel.length>=2);
    }
  }
  const t=await a.request('/ko/drill?mode=triplet&set=triplet&focus=laryngeal');
  assert.ok(t.questions.every(q=>q.focus==='laryngeal'&&q.options.length>=2));
  const ans=(body,status)=>a.request('/ko/drill/answer','POST',body,status);
  const ok=await ans({mode:'read',item:'가',expected:'ga',answered:'ga',focus:'vowel',ms:800});
  assert.deepEqual([ok.correct,ok.expected,ok.feedback.kind],[true,'ga','ok']);
  assert.equal((await ans({mode:'triplet',item:'까',answered:'카'})).feedback.kind,'laryngeal');
  assert.equal((await ans({mode:'listen',item:'어',answered:'오'})).feedback.kind,'vowel');
  assert.ok((await ans({mode:'build',item:'강',answered:'ㄱㅏㅇ'})).correct);
  const b1=await ans({mode:'batchim',item:'낮',answered:'ㅈ'});
  assert.deepEqual([b1.correct,b1.expected,b1.feedback.kind],[false,'ㄷ','batchim']);
  assert.ok(b1.feedback.note_vi.includes('ㄷ'));
  assert.ok((await ans({mode:'batchim',item:'밟',answered:'ㅂ'})).correct);
  assert.ok((await ans({mode:'write',item:'ㄱ',mistakes:0,total:1})).correct);
  await ans({mode:'batchim',item:'가',answered:'ㄱ'},400);
  await ans({mode:'read',item:'가',answered:''},400);
  await ans({mode:'x',item:'가',answered:'ga'},400);
  await ans({mode:'write',item:'A',mistakes:0},404);
  const unknown=await fetch(server.base+'/api/ko/drill/answer',{method:'POST',headers:{Cookie:a.cookie,'X-Exam-Request':'1','Content-Type':'application/json'},body:JSON.stringify({mode:'read',item:'가',answered:'ga',bogus:1})});
  assert.equal(unknown.status,422);
  const rows=server.db.prepare('SELECT kind,mode,focus,correct FROM ko_drill_log WHERE user_id=? ORDER BY id').all(uid('kv_a'));
  assert.deepEqual(rows.map(r=>r.kind),['hangul','listen','listen','build','hangul','hangul','write']);
  // Focus comes from the item, never from the client.
  assert.deepEqual(rows.map(r=>r.focus),[null,'laryngeal',null,'batchim','batchim','batchim',null]);
  const last=await ans({mode:'read',item:'나',answered:'na'});
  assert.equal(last.gate.metrics.attempts,8);assert.equal(last.gate.passed,false);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM ko_drill_log WHERE user_id=?').get(uid('kv_b')).n,0);
  assert.equal((await b.request('/ko/drill?mode=read')).gate.metrics.attempts,0);
});

async function play(client,lessonId,mode,answerFor){
  const s=await client.request('/course-sessions','POST',{mode,lesson_id:lessonId});
  const seen=new Set();
  for(let i=0;i<60;i++){
    const st=await client.request('/course-sessions/'+s.id);
    if(!st.question)return seen;
    seen.add(st.question.kind);
    const res=await client.request(`/course-sessions/${s.id}/answer`,'POST',{turn:st.turn,answer:answerFor(st.question)});
    if(res.done)return seen;
  }
  return seen;
}

test('a TOPIK lesson asks only Korean kinds and schedules ko cards',async()=>{
  const lesson=vocab[0].course_lessons[0];
  const lessonWords=words.filter(w=>w.lesson_id===lesson.id);
  const byTerm=new Map(lessonWords.map(w=>[w.term,w]));
  const kinds=await play(a,lesson.id,'learn',q=>{
    assert.ok(KO_KINDS.includes(q.kind),q.kind);
    assert.equal(q.lang,'ko');
    const w=lessonWords.find(x=>x.id===q.word_id);
    if(q.kind==='listen'){assert.ok(byTerm.get(q.audio_text));return q.audio_text;}
    if(q.kind==='ko2vi')return w.meaning_vi;
    return w.term;
  });
  assert.ok(kinds.size>=1);
  assert.ok(server.db.prepare("SELECT COUNT(*) n FROM course_cards WHERE user_id=? AND lang='ko'").get(uid('kv_a')).n>=1);
});

test('sturdy Korean cards: typed near miss is Hard, dictation and pron grade',async()=>{
  const w=words.find(x=>x.term==='학교');
  const now=Math.floor(Date.now()/1000);
  // Level-5 card due now, so review asks the late kinds (cloze, dictation, vi2ko, …).
  server.db.prepare("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,200,5,2,0,9,0,9,0,?,?,1,'ko') ON CONFLICT(user_id,word_id) DO UPDATE SET stability=200,due_at=excluded.due_at,version=version+1").run(uid('kv_a'),w.id,now-86400,now-60);
  server.db.prepare("UPDATE course_cards SET due_at=? WHERE user_id=? AND lang='ko' AND word_id<>?").run(now+86400*30,uid('kv_a'),w.id);
  const seen=new Map();
  for(let t=0;t<40&&seen.size<3;t++){
    const s=await a.request('/course-sessions','POST',{mode:'review',lang:'ko'});
    const st=await a.request('/course-sessions/'+s.id);
    const q=st.question;
    assert.ok(KO_KINDS.includes(q.kind),q.kind);
    if(seen.has(q.kind))continue;
    let answer=w.term,expect={correct:true};
    if(q.kind==='vi2ko'){assert.deepEqual(q.options,[]);answer='학꾜';expect={correct:true,feedback:'liaison',rating:2};}
    if(q.kind==='dictation'){assert.equal(q.audio_text,w.ko.examples[0].ko);answer=w.ko.examples[0].ko;expect={correct:true,feedback:'ok'};}
    if(q.kind==='pron'){assert.ok(q.options.includes('학꾜')&&q.options.includes('학교'));answer='학꾜';}
    if(q.kind==='ko2vi')answer=w.meaning_vi;
    if(q.kind==='hv2ko')assert.match(q.prompt,/học hiệu/);
    const res=await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn:st.turn,answer});
    for(const [k,v] of Object.entries(expect))assert.equal(res[k],v,`${q.kind} ${k}`);
    seen.set(q.kind,res);
    server.db.prepare('UPDATE course_cards SET due_at=? WHERE user_id=? AND word_id=?').run(now-60,uid('kv_a'),w.id);
  }
  assert.ok(seen.size>=2,[...seen.keys()].join());
});
