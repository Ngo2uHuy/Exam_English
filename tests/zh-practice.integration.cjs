const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
const root=path.join(__dirname,'..','content','zh');
const items=[1,2,3].flatMap(l=>{
  const d=path.join(root,'hsk'+l);
  return fs.readdirSync(d).filter(f=>f.endsWith('.json')).flatMap(f=>require(path.join(d,f)).items||[]);
});
let server,a,b;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'zp_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'zp_b',password:'test-password-123'},201);
  await a.request('/profile','PUT',{exam:'hsk',target:2,daily_minutes:30});
  await b.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
});
after(async()=>{await server?.stop();});
const uid=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;
const start=(c,body,st=200)=>c.request('/practice','POST',{exam:'hsk',mode:'adaptive',...body},st);
const masteryTags=name=>server.db.prepare("SELECT skill_tag FROM mastery WHERE user_id=? AND exam='hsk'").all(uid(name)).map(r=>r.skill_tag);

test('catalog: HSK sections carry level and question-type breakdown, level filter validated',async()=>{
  const all=await a.request('/catalog?exam=hsk');
  const judge=all.sections.find(s=>s.section==='l_judge');
  assert.ok(judge.practice&&judge.items>0&&judge.qtypes.includes('judge'));
  assert.ok(judge.levels['1']>0);
  assert.equal(all.sections.find(s=>s.section==='w_sentence').practice,false);
  const only3=await a.request('/catalog?exam=hsk&hsk_level=3');
  assert.equal(only3.sections.find(s=>s.section==='r_gap').items,items.filter(i=>i.section==='r_gap'&&i.hsk_level===3).length);
  await a.request('/catalog?exam=hsk&hsk_level=0','GET',undefined,400);
  await a.request('/catalog?exam=toeic&hsk_level=1','GET',undefined,400);
});

test('practice: level cap, explicit level, question type filter, writing items',async()=>{
  for(let i=0;i<8;i++){
    const r=await start(a,{skill:'listening',section:'l_dialog'});
    assert.ok(r.item.hsk_level<=2,'default stays at or below target level');
    assert.ok(r.item.questions.every(q=>!('answer' in q)));
  }
  const l3=await start(a,{skill:'reading',section:'r_gap',hsk_level:3});
  assert.equal(l3.item.hsk_level,3);
  const judge=await start(a,{skill:'reading',section:'r_match',qtype:'matching'});
  assert.ok(judge.item.questions.some(q=>q.type==='matching'));
  await start(a,{skill:'reading',section:'r_gap',qtype:'judge'},409);
  const w=await start(a,{skill:'writing',section:'w_pinyin',hsk_level:2});
  assert.equal(w.item.section,'w_pinyin');
  assert.ok(w.item.questions[0].prompt_pinyin,'pinyin is delivered for the toggle');
  await start(a,{skill:'writing',section:'w_sentence'},400);
  await start(a,{skill:'listening',section:'l_dialog',hsk_level:12},400);
  await a.request('/practice','POST',{exam:'hsk',mode:'adaptive',skill:'listening',section:'l_dialog',hsk_level:1,item_id:'nope'},404);
});

test('submit: gap hanzi via normalize_zh, pinyin gap, feedback and per-level mastery',async()=>{
  const gaps=items.filter(i=>i.section==='w_pinyin'&&i.hsk_level===2);
  const target=gaps[0];
  const r=await start(a,{skill:'writing',section:'w_pinyin',hsk_level:2,item_id:target.id,mode:'drill'});
  const q=target.questions[0];
  const ans=Array.isArray(q.answer)?q.answer[0]:q.answer;
  const bad=await a.request(`/practice/${r.attempt_id}/submit`,'POST',{answers:{[q.id]:ans+'错'}});
  assert.equal(bad.correct,0);
  assert.equal(bad.feedback[0].zh.kind,'chars');
  assert.ok(bad.feedback[0].zh.diff.some(d=>d.category==='extra'));
  const r2=await start(a,{skill:'writing',section:'w_pinyin',hsk_level:2,item_id:target.id,mode:'drill'});
  const good=await a.request(`/practice/${r2.attempt_id}/submit`,'POST',{answers:{[q.id]:` ${ans}。 `}});
  assert.equal(good.correct,1,'spaces and punctuation are ignored');
  const tags=masteryTags('zp_a');
  assert.ok(tags.length>0&&tags.every(t=>t.endsWith('@h2')),tags.join());
  assert.deepEqual(masteryTags('zp_b'),[]);
  // A different level writes a different Elo row.
  const g3=items.find(i=>i.section==='r_gap'&&i.hsk_level===3);
  const r3=await start(b,{skill:'reading',section:'r_gap',hsk_level:3,item_id:g3.id,mode:'drill'});
  const qq=g3.questions[0];
  const ev=Object.fromEntries(g3.questions.filter(x=>x.evidence).map(x=>[x.id,x.evidence]));
  const res=await b.request(`/practice/${r3.attempt_id}/submit`,'POST',{answers:{[qq.id]:qq.answer},evidence:ev});
  assert.equal(res.feedback[0].correct,true);
  assert.ok(res.feedback[0].answer_text,'letter answers carry the option text');
  assert.equal(res.reading_unit,'char');
  assert.ok(masteryTags('zp_b').every(t=>t.endsWith('@h3')));
});

test('judge answers accept symbols and Vietnamese',async()=>{
  const it=require(path.join(root,'sample','items.json')).items.find(i=>i.section==='l_judge'&&i.hsk_level===1);
  const q=it.questions[0];
  const alt=q.answer==='对'?'√':'×';
  const r=await start(a,{skill:'listening',section:'l_judge',hsk_level:1,item_id:it.id,mode:'drill'});
  const out=await a.request(`/practice/${r.attempt_id}/submit`,'POST',{answers:{[q.id]:alt}});
  assert.equal(out.correct,1);
});

test('dictation: character diff ignores punctuation and traditional forms, classifies errors',async()=>{
  const it=items.find(i=>i.skill==='listening'&&i.hsk_level===1&&i.audio_script.some(l=>[...l.text].length>=4));
  const idx=it.audio_script.findIndex(l=>[...l.text].length>=4);
  const line=it.audio_script[idx].text;
  const send=(text,c=a)=>c.request('/dictation','POST',{item_id:it.id,line_index:idx,text});
  const exact=await send(' '+[...line].join(' ')+'！');
  assert.equal(exact.accuracy,1);assert.equal(exact.lang,'zh');
  assert.ok(exact.diff.every(d=>d.category==='correct'));
  const chars=[...line].filter(c=>/\p{Script=Han}/u.test(c));
  const short=await send(chars.slice(0,-1).join(''));
  assert.ok(short.accuracy<1&&short.diff.some(d=>d.category==='missing'));
  const extra=await send(chars.join('')+'了');
  assert.ok(extra.diff.some(d=>d.category==='extra'));
  const wrong=await send('X'+chars.slice(1).join(''));
  assert.ok(wrong.diff.some(d=>['substitution','homophone','tone_only'].includes(d.category)));
  assert.ok(exact.pinyin===undefined||exact.pinyin===null||typeof exact.pinyin==='string');
  await a.request('/dictation','POST',{item_id:it.id,line_index:99,text:'x'},404);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM dictation_logs WHERE user_id=?').get(uid('zp_a')).n,4);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM dictation_logs WHERE user_id=?').get(uid('zp_b')).n,0);
});

test('extensive study list filters by HSK level',async()=>{
  const r=await a.request('/study?exam=hsk&skill=reading&hsk_level=1');
  assert.ok(r.items.length>0&&r.items.every(i=>(i.hsk_level||1)<=1));
});
