// JLPT mocks (JAPANESE_PLAN.md J3A): blueprint papers per N level, timed blocks that lock each
// other, listening heard once, sectional scores with 基準点, pass/fail in reports.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
const root=path.join(__dirname,'..','content','ja');
// The pool paper draws from every authored JLPT bank, so index every file under content/ja.
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):e.name.endsWith('.json')?[path.join(d,e.name)]:[]);
const items=new Map(walk(root).flatMap(f=>require(f).items||[]).map(i=>[i.id,i]));
const answerOf=q=>Array.isArray(q.answer)?q.answer[0]:String(q.answer);
const allCorrect=ids=>Object.fromEntries(ids.map(id=>[id,Object.fromEntries(items.get(id).questions.map(q=>[q.id,answerOf(q)]))]));
const count=(t,pred)=>t.items.filter(pred).reduce((n,i)=>n+i.questions.length,0);
let server,a,b,c;
before(async()=>{
  server=await startServer();
  [a,b,c]=[0,1,2].map(()=>client(server.base));
  const targets=[5,4,3];
  for(const [i,cl] of [a,b,c].entries()){
    await cl.request('/auth/register','POST',{username:'jm_'+i,password:'test-password-123'},201);
    await cl.request('/profile','PUT',{exam:'jlpt',target:targets[i],daily_minutes:30});
  }
});
after(async()=>{await server?.stop();});
const shift=(id,secondsLeft,draft)=>server.db.prepare(`UPDATE attempts SET deadline=unixepoch('now')+?${draft?',draft_json=?':''} WHERE id=?`).run(...(draft?[secondsLeft,JSON.stringify(draft),id]:[secondsLeft,id]));

test('N5 full mock from ja-n5-a: exact mondai counts, blocks, locking, once-only audio, scoring',async()=>{
  const t=await a.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full',test_id:'ja-n5-a'});
  assert.equal(t.jlpt_level,5);assert.equal(t.paper.kind,'jlpt');assert.equal(t.paper.test_id,'ja-n5-a');
  assert.ok(t.items.every(i=>i.test_id==='ja-n5-a'&&i.jlpt_level===5&&i.questions.every(q=>!('answer' in q))));
  assert.deepEqual(t.paper.parts.map(p=>[p.block,p.no,p.count]),[
    ['moji_goi',1,7],['moji_goi',2,5],['moji_goi',3,6],['moji_goi',4,3],
    ['bunpo_dokkai',1,9],['bunpo_dokkai',2,4],['bunpo_dokkai',3,4],['bunpo_dokkai',4,2],['bunpo_dokkai',5,2],['bunpo_dokkai',6,1],
    ['choukai',1,7],['choukai',2,6],['choukai',3,5],['choukai',4,6]]);
  assert.deepEqual(['moji_goi','bunpo_dokkai','choukai'].map(b=>count(t,i=>i.block===b)),[21,22,24]);
  assert.equal(t.duration_sec,90*60);
  assert.deepEqual(t.section_windows.map(w=>[w.block,w.skill,w.deadline-w.starts_at]),[['moji_goi','reading',20*60],['bunpo_dokkai','reading',40*60],['choukai','listening',30*60]]);
  assert.equal(t.paper.play_once,true);assert.ok(t.items.every(i=>i.play_once===(i.skill==='listening')));
  assert.ok(t.paper.unreviewed_items>0,'draft content is flagged');
  assert.deepEqual(t.paper.sections.map(s=>[s.code,s.max,s.min]),[['gengo_dokkai',120,38],['choukai',60,19]]);
  // Locked while sitting: practice of its items.
  const moji=t.items.filter(i=>i.block==='moji_goi').map(i=>i.id);
  const bunpo=t.items.filter(i=>i.block==='bunpo_dokkai').map(i=>i.id);
  const listen=t.items.filter(i=>i.block==='choukai').map(i=>i.id);
  await a.request('/practice','POST',{exam:'jlpt',skill:'reading',section:items.get(moji[0]).section,item_id:moji[0]},409);
  // 文字・語彙 window open: its answers are kept, 文法・読解 and 聴解 are locked.
  const d1=await a.request(`/tests/${t.attempt_id}/draft`,'PUT',{answers:allCorrect([moji[0],bunpo[0],listen[0]])});
  assert.deepEqual(Object.keys(d1.answers),[moji[0]]);
  await a.request(`/tests/${t.attempt_id}/audio`,'POST',{item_id:listen[0]},409);
  // Jump into 聴解 (last 30'), with 言語知識 answered all-correct in the saved draft.
  shift(t.attempt_id,30*60-5,allCorrect([...moji,...bunpo]));
  const d2=await a.request(`/tests/${t.attempt_id}/draft`,'PUT',{answers:{[moji[0]]:{[items.get(moji[0]).questions[0].id]:'4'},[listen[0]]:{[items.get(listen[0]).questions[0].id]:'1'}}});
  assert.equal(d2.answers[moji[0]][items.get(moji[0]).questions[0].id],answerOf(items.get(moji[0]).questions[0]),'closed block keeps its snapshot');
  const audio=await a.request(`/tests/${t.attempt_id}/audio`,'POST',{item_id:listen[0]});
  assert.ok(audio.audio_script.length>0);
  await a.request(`/tests/${t.attempt_id}/audio`,'POST',{item_id:listen[0]},409);
  await b.request(`/tests/${t.attempt_id}`,'GET',undefined,404);
  // 聴解: half right, half left blank → 12/24 = 30/60, above 基準点 19; total 150 ≥ 80.
  const half=listen.slice(0,12);
  const r=await a.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:allCorrect(half)});
  assert.equal(r.jlpt_level,5);assert.equal(r.total,67);assert.equal(r.correct,43+12);
  assert.deepEqual(r.score.sections.map(s=>[s.code,s.correct,s.total,s.value,s.max,s.below_min]),[['gengo_dokkai',43,43,120,120,false],['choukai',12,24,30,60,false]]);
  assert.deepEqual([r.score.value,r.score.max,r.score.pass,r.score.passed],[150,180,80,true]);
  assert.deepEqual(r.score.missing,[]);assert.deepEqual(r.score.failed_sections,[]);
  assert.equal(r.scores.reading.score.value,120);assert.equal(r.scores.listening.score.value,30);
  assert.deepEqual(r.reference.map(x=>[x.code,x.grade]),[['moji_goi','A'],['bunpo','A'],['dokkai','A']]);
  assert.equal(r.parts.length,14);assert.ok(r.unreviewed_items>0&&/draft/.test(r.note_vi));
  assert.equal(r.score.estimated,true);
  // Unlocked once submitted; the view reveals answers.
  await a.request('/practice','POST',{exam:'jlpt',skill:'reading',section:items.get(moji[0]).section,item_id:moji[0]});
  const summary=await a.request('/reports/summary');
  const row=summary.mock_timeline.find(m=>m.attempt_id===t.attempt_id);
  assert.deepEqual([row.passed,row.jlpt_level,row.max,row.listening,row.reading],[true,5,180,30,120]);
  assert.match(summary.prediction.scale,/^JLPT N5/);assert.equal(summary.prediction.target,80);
  assert.deepEqual(summary.prediction.parts.map(p=>[p.code,p.max,p.min]),[['gengo_dokkai',120,38],['choukai',60,19]]);
});

test('JLPT listening below 基準点 fails despite the total; pool paper without test_id',async()=>{
  const t=await a.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full'});
  assert.equal(count(t,()=>true),67);
  assert.equal(t.paper.test_id,null);
  const ids=t.items.filter(i=>i.skill==='reading').map(i=>i.id);
  shift(t.attempt_id,30*60-5,allCorrect(ids));
  const listen=t.items.filter(i=>i.skill==='listening').map(i=>i.id);
  // 7/24 → 18/60 < 19: total 138 ≥ 80 but fails.
  const r=await a.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:allCorrect(listen.slice(0,7))});
  assert.equal(r.score.value,138);assert.equal(r.score.passed,false);assert.deepEqual(r.score.failed_sections,['choukai']);
  assert.equal(r.reference.length,3);
});

test('N4 full listening-only mock, unknown set',async()=>{
  const t=await b.request('/tests','POST',{exam:'jlpt',skill:'listening',mode:'full',test_id:'ja-n4-mock2'});
  assert.equal(t.jlpt_level,4);assert.equal(count(t,()=>true),28);assert.equal(t.duration_sec,35*60);
  assert.deepEqual(t.section_windows.map(w=>w.block),['choukai']);
  const r=await b.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:{}});
  assert.deepEqual([r.score.value,r.score.max,r.score.passed,r.score.missing],[0,60,null,['gengo_dokkai']]);
  const full=await b.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full',test_id:'ja-n4-mock1'});
  assert.equal(count(full,()=>true),85);assert.equal(full.duration_sec,115*60);
  await b.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full',test_id:'ja-n5-a'},400);
  await b.request('/tests','POST',{exam:'jlpt',skill:'writing',mode:'full'},400);
});

test('N3 full mock from ja-n3-mock1: 101 questions, three sections of 60, 基準点 fails a high total; N1 refused',async()=>{
  const t=await c.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full',test_id:'ja-n3-mock1'});
  assert.equal(t.jlpt_level,3);
  assert.ok(t.items.every(i=>i.test_id==='ja-n3-mock1'&&i.jlpt_level===3&&i.questions.every(q=>!('answer' in q))));
  assert.deepEqual(t.paper.parts.map(p=>[p.block,p.no,p.count]),[
    ['moji_goi',1,8],['moji_goi',2,6],['moji_goi',3,11],['moji_goi',4,5],['moji_goi',5,5],
    ['bunpo_dokkai',1,13],['bunpo_dokkai',2,5],['bunpo_dokkai',3,4],['bunpo_dokkai',4,4],['bunpo_dokkai',5,6],['bunpo_dokkai',6,4],['bunpo_dokkai',7,2],
    ['choukai',1,6],['choukai',2,6],['choukai',3,3],['choukai',4,4],['choukai',5,9]]);
  assert.deepEqual(['moji_goi','bunpo_dokkai','choukai'].map(b=>count(t,i=>i.block===b)),[35,38,28]);
  assert.equal(t.duration_sec,140*60);
  assert.deepEqual(t.section_windows.map(w=>[w.block,w.deadline-w.starts_at]),[['moji_goi',30*60],['bunpo_dokkai',70*60],['choukai',40*60]]);
  assert.deepEqual(t.paper.sections.map(s=>[s.code,s.max,s.min]),[['gengo',60,19],['dokkai',60,19],['choukai',60,19]]);
  assert.equal(t.paper.pass_score,95);
  // 言語知識 and 読解 all correct, 聴解 5/28 (< 19/60): the total clears 95 but the paper fails.
  shift(t.attempt_id,40*60-5,allCorrect(t.items.filter(i=>i.skill==='reading').map(i=>i.id)));
  const listen=t.items.filter(i=>i.skill==='listening').map(i=>i.id);
  const r=await c.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:allCorrect(listen.slice(0,5))});
  assert.equal(r.total,101);
  assert.deepEqual(r.score.sections.map(s=>[s.code,s.correct,s.total,s.max,s.below_min]),[['gengo',57,57,60,false],['dokkai',16,16,60,false],['choukai',5,28,60,true]]);
  assert.ok(r.score.value>=95);assert.equal(r.score.passed,false);assert.deepEqual(r.score.failed_sections,['choukai']);
  // Pool paper: the mock set and the practice bank fill every mondai again.
  const pool=await c.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full'});
  assert.equal(count(pool,()=>true),101);assert.equal(pool.paper.test_id,null);
  await c.request(`/tests/${pool.attempt_id}/submit`,'POST',{answers:{}});
  await c.request('/profile','PUT',{exam:'jlpt',target:1,daily_minutes:30});
  const n1=await c.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full'},409);
  assert.match(JSON.stringify(n1),/N1/);
});

test('JLPT mini and diagnostic: every mondai in proportion, shorter clock, no pass verdict',async()=>{
  const full=await a.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'full',test_id:'ja-n5-a'});
  const fullCount=Object.fromEntries(full.paper.parts.map(p=>[p.block+p.no,p.count]));
  await a.request(`/tests/${full.attempt_id}/submit`,'POST',{answers:{}});
  const mini=await a.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'mini'});
  assert.equal(mini.paper.kind,'jlpt');assert.equal(mini.duration_sec,30*60);
  assert.deepEqual([...new Set(mini.paper.parts.map(p=>p.block))],['moji_goi','bunpo_dokkai','choukai']);
  // Every block gets about a third of its questions; whole-mondai items may overshoot a single mondai's share.
  for(const p of mini.paper.parts){
    assert.ok(p.count>=1&&fullCount[p.block+p.no]>=1,`${p.block}${p.no}: ${p.count}`);
    assert.equal(p.count,mini.items.filter(i=>p.ids.includes(i.id)).reduce((k,i)=>k+i.questions.length,0));
  }
  const total=count(mini,()=>true);assert.ok(total>=10&&total<=36,String(total));
  const r=await a.request(`/tests/${mini.attempt_id}/submit`,'POST',{answers:allCorrect(mini.items.map(i=>i.id).filter(id=>items.has(id)))});
  assert.equal(r.mode,'mock_mini');assert.equal(r.score.passed,null);
  const listen=await a.request('/tests','POST',{exam:'jlpt',skill:'listening',mode:'mini'});
  assert.ok(listen.items.length>0&&listen.items.every(i=>i.skill==='listening'));
  assert.deepEqual([...new Set(listen.paper.parts.map(p=>p.block))],['choukai']);
  await a.request(`/tests/${listen.attempt_id}/submit`,'POST',{answers:{}});
  await a.request('/tests','POST',{exam:'jlpt',skill:'writing',mode:'mini'},400);
  // Diagnostic: shorter again; finishing it records the level estimates and closes the diagnostic.
  const uid=(await a.request('/me')).id;
  const d=await a.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'diagnostic'});
  assert.equal(d.duration_sec,18*60);
  const dt=count(d,()=>true);assert.ok(dt>=5&&dt<total,`${dt} vs ${total}`);
  const res=await a.request(`/tests/${d.attempt_id}/submit`,'POST',{answers:allCorrect(d.items.map(i=>i.id).filter(id=>items.has(id)))});
  assert.equal(res.score.passed,null);
  const row=server.db.prepare("SELECT est_listening,est_reading,diagnostic_done FROM exam_profiles WHERE user_id=? AND exam='jlpt'").get(uid);
  assert.ok(row.est_listening!=null&&row.est_reading!=null&&row.diagnostic_done===1,JSON.stringify(row));
});
