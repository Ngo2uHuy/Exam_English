// HSK mocks (CHINESE_PLAN.md Đợt 4A): blueprint papers, writing tasks joined to the attempt,
// pass/fail per level, HSKK mock, HSK diagnostic on the 0–100 scale, locking while sitting.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
const root=path.join(__dirname,'..','content','zh');
const items=new Map(['hsk1','hsk2','hsk3','hsk4','sample','extensive'].flatMap(d=>{
  const dir=path.join(root,d);
  return fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>f.endsWith('.json')).flatMap(f=>require(path.join(dir,f)).items||[]):[];
}).map(i=>[i.id,i]));
const answerOf=q=>Array.isArray(q.answer)?q.answer[0]:String(q.answer);
const allCorrect=ids=>Object.fromEntries(ids.map(id=>[id,Object.fromEntries(items.get(id).questions.map(q=>[q.id,answerOf(q)]))]));
let server,a,b,c,d;
before(async()=>{
  server=await startServer();
  [a,b,c,d]=[0,1,2,3].map(()=>client(server.base));
  const targets=[3,3,2,6];
  for(const [i,cl] of [a,b,c,d].entries()){
    await cl.request('/auth/register','POST',{username:'zm_'+i,password:'test-password-123'},201);
    await cl.request('/profile','PUT',{exam:'hsk',target:targets[i],daily_minutes:30});
  }
});
after(async()=>{await server?.stop();});
const uid=n=>server.db.prepare('SELECT id FROM users WHERE username=?').get(n).id;
const questions=(t,skill)=>t.items.filter(i=>i.skill===skill).reduce((n,i)=>n+i.questions.length,0);

test('HSK3 full mock: blueprint counts, level timings, writing tasks joined and graded',async()=>{
  const t=await a.request('/tests','POST',{exam:'hsk',skill:'general',mode:'full'});
  assert.equal(t.hsk_level,3);
  assert.deepEqual([questions(t,'listening'),questions(t,'reading'),questions(t,'writing')],[30,30,5]);
  assert.equal(t.tasks.length,5);assert.ok(t.tasks.every(x=>x.section==='w_sentence'&&!('samples' in x)&&x.submission_id===null));
  assert.deepEqual(t.paper.parts.map(p=>[p.skill,p.no,p.count]),[['listening',1,10],['listening',2,10],['listening',3,10],['reading',1,10],['reading',2,10],['reading',3,10],['writing',1,5],['writing',2,5]]);
  assert.ok(t.items.every(i=>i.hsk_level===3&&i.questions.every(q=>!('answer' in q))));
  assert.equal(new Set(t.items.map(i=>i.test_id)).size,1,'one test_id set');
  assert.equal(t.duration_sec,78*60);
  assert.deepEqual(t.section_windows.map(w=>[w.skill,w.deadline-w.starts_at]),[['listening',28*60],['reading',30*60],['writing',20*60]]);
  // Locked while sitting: samples of the paper's tasks, practice of its items.
  const task=t.tasks[0];
  await a.request(`/tasks/${task.id}/model`,'GET',undefined,409);
  await a.request('/submissions','POST',{task_id:task.id,text:'我今天很开心。'},409);
  // Writing window is still closed.
  await a.request('/submissions','POST',{task_id:task.id,text:'我今天很开心。',attempt_id:t.attempt_id},409);
  await b.request('/submissions','POST',{task_id:task.id,text:'我今天很开心。',attempt_id:t.attempt_id},404);
  // Jump to the writing window (last 20 of 78 minutes), keeping all-correct L/R answers saved.
  const lr=t.items.filter(i=>i.skill!=='writing').map(i=>i.id);
  server.db.prepare('UPDATE attempts SET deadline=unixepoch(\'now\')+600,draft_json=? WHERE id=?').run(JSON.stringify(allCorrect(lr)),t.attempt_id);
  const sub=await a.request('/submissions','POST',{task_id:task.id,text:'他开心得跳起来了。',attempt_id:t.attempt_id,client_id:'mock-zh-0001'});
  assert.equal(sub.attempt_id,t.attempt_id);assert.deepEqual(sub.samples,[]);assert.deepEqual(sub.references,[]);
  assert.equal(sub.heuristic.scale,'hsk_0_100');
  assert.equal((await a.request('/submissions','POST',{task_id:task.id,text:'他开心得跳起来了。',attempt_id:t.attempt_id,client_id:'mock-zh-0001'})).duplicate,true);
  await a.request('/submissions','POST',{task_id:task.id,text:'又一次。',attempt_id:t.attempt_id},409);
  await a.request('/submissions','POST',{task_id:'zh-hskk3-a-rep-1',text:'我想喝茶。',duration_sec:5,attempt_id:t.attempt_id},400);
  await a.request('/submissions','POST',{task_id:t.tasks[1].id,text:'我很好。',attempt_id:t.attempt_id,diagnostic:true},400);
  assert.deepEqual((await a.request(`/submissions/${sub.id}`)).samples,[]);
  const view=await a.request(`/tests/${t.attempt_id}`);
  assert.equal(view.tasks.find(x=>x.id===task.id).submission_id,sub.id);
  const w=t.items.filter(i=>i.skill==='writing').map(i=>i.id);
  const r=await a.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:allCorrect(w)});
  assert.equal(r.scores.listening.score.value,100);assert.equal(r.scores.reading.score.value,100);
  const pe=sub.heuristic.point_estimate;
  assert.equal(r.scores.writing.total,10);
  assert.equal(r.scores.writing.score.value,Math.round(100*(5+pe/100)/10));
  assert.equal(r.score.max,300);assert.equal(r.score.pass,180);
  assert.equal(r.score.value,200+r.scores.writing.score.value);assert.equal(r.score.passed,true);
  assert.equal(r.parts.length,8);assert.deepEqual(r.parts.slice(0,3).map(p=>[p.correct,p.total,p.score]),[[10,10,100],[10,10,100],[10,10,100]]);
  assert.deepEqual(r.tasks.map(x=>x.submitted),[true,false,false,false,false]);
  // Elo per level; answers keep the plain tag.
  const tags=server.db.prepare("SELECT DISTINCT skill_tag FROM mastery WHERE user_id=? AND exam='hsk'").all(uid('zm_0')).map(x=>x.skill_tag);
  assert.ok(tags.length&&tags.every(x=>x.endsWith('@h3')),tags.join());
  assert.ok(server.db.prepare('SELECT skill_tag FROM answers WHERE attempt_id=?').all(t.attempt_id).every(x=>!x.skill_tag.includes('@')));
  // Unlocked once submitted; samples come back.
  await a.request(`/tasks/${task.id}/model`);
  assert.ok(Array.isArray((await a.request(`/submissions/${sub.id}`)).samples));
  const summary=await a.request('/reports/summary?exam=hsk');
  const row=JSON.stringify(summary).includes('"passed":true');
  assert.ok(row,'mock timeline carries pass/fail');
});

test('HSKK mock: official 8+5+2 layout, 0–100 with pass 60',async()=>{
  const t=await b.request('/tests','POST',{exam:'hsk',skill:'speaking',mode:'full'});
  assert.equal(t.tasks.length,15);assert.deepEqual(t.paper.parts.map(p=>p.count),[8,5,2]);
  assert.equal(t.duration_sec,15*60);assert.deepEqual(t.section_windows.map(w=>w.skill),['speaking']);
  assert.equal(t.items.length,0);
  const rep=t.tasks.find(x=>x.section==='s_repeat');
  await b.request('/submissions','POST',{task_id:rep.id,text:rep.prompt,attempt_id:t.attempt_id},400);
  const s=await b.request('/submissions','POST',{task_id:rep.id,text:rep.prompt,duration_sec:8,attempt_id:t.attempt_id});
  const r=await b.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:{}});
  assert.equal(r.score.max,100);assert.equal(r.score.pass,60);
  assert.equal(r.score.value,Math.round(s.heuristic.point_estimate/15));assert.equal(r.score.passed,false);
  await c.request('/tests','POST',{exam:'hsk',skill:'speaking',mode:'full'},400);
  await b.request('/tests','POST',{exam:'hsk',skill:'speaking',mode:'mini'},400);
});

test('HSK diagnostic fills 0–100 estimates and finishes without HSKK',async()=>{
  const t=await c.request('/tests','POST',{exam:'hsk',skill:'general',mode:'diagnostic'});
  assert.ok(t.items.every(i=>i.hsk_level===2));
  assert.ok(t.items.some(i=>i.skill==='writing'),'HSK2 objective writing is diagnosed');
  const r=await c.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:allCorrect(t.items.map(i=>i.id))});
  assert.equal(r.score.max,300);assert.equal(r.score.value,300);
  assert.equal(r.score.passed,null,'a diagnostic gives no pass verdict (only full mocks do, like JLPT)');assert.equal(r.score.pass,180);
  const p=server.db.prepare("SELECT est_listening,est_reading,est_writing,est_speaking,diagnostic_done FROM exam_profiles WHERE user_id=? AND exam='hsk'").get(uid('zm_2'));
  assert.deepEqual([p.est_listening,p.est_reading,p.est_writing,p.est_speaking,p.diagnostic_done],[100,100,100,null,1]);
  // A diagnostic essay writes its 0–100 point estimate, not a band midpoint.
  const sub=await c.request('/submissions','POST',{task_id:'zh-w-sentence-01',text:'我每天早上都喝一杯牛奶。',diagnostic:true});
  const est=server.db.prepare("SELECT est_writing FROM exam_profiles WHERE user_id=? AND exam='hsk'").get(uid('zm_2')).est_writing;
  assert.equal(est,sub.heuristic.point_estimate);
});

test('HSK4 full mock: 32 + 32 questions, word boxes and sentence gaps, 5 + 1 writing tasks, 80 minutes',async()=>{
  const cl=client(server.base);
  await cl.request('/auth/register','POST',{username:'zm_h4',password:'test-password-123'},201);
  await cl.request('/profile','PUT',{exam:'hsk',target:4,daily_minutes:30});
  const t=await cl.request('/tests','POST',{exam:'hsk',skill:'general',mode:'full'});
  assert.equal(t.hsk_level,4);
  assert.deepEqual([questions(t,'listening'),questions(t,'reading'),questions(t,'writing')],[32,32,0]);
  assert.deepEqual(t.paper.parts.map(p=>[p.skill,p.no,p.count]),[['listening',1,14],['listening',2,18],['reading',1,10],['reading',2,15],['reading',3,7],['writing',1,5],['writing',2,1]]);
  assert.deepEqual(t.tasks.map(x=>x.section),['w_sentence','w_sentence','w_sentence','w_sentence','w_sentence','w_short']);
  assert.ok(t.items.every(i=>i.hsk_level===4&&i.questions.every(q=>!('answer' in q))));
  assert.equal(new Set(t.items.map(i=>i.test_id)).size,1,'one test_id set');
  assert.equal(t.duration_sec,80*60);
  assert.deepEqual(t.section_windows.map(w=>[w.skill,w.deadline-w.starts_at]),[['listening',25*60],['reading',30*60],['writing',25*60]]);
  // Jump to the writing window (last 25 of 80 minutes) with all-correct L/R answers saved.
  server.db.prepare('UPDATE attempts SET deadline=unixepoch(\'now\')+1200,draft_json=? WHERE id=?').run(JSON.stringify(allCorrect(t.items.map(i=>i.id))),t.attempt_id);
  const r=await cl.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:{}});
  assert.equal(r.scores.listening.score.value,100);assert.equal(r.scores.reading.score.value,100);
  assert.deepEqual([r.score.max,r.score.pass,r.score.value,r.score.passed],[300,180,200,true]);
  // Practice outside a mock: mini stays at HSK4.
  const m=await cl.request('/tests','POST',{exam:'hsk',skill:'reading',mode:'mini'});
  assert.ok(m.items.length&&m.items.every(i=>i.hsk_level===4&&i.skill==='reading'));
});

test('refusals: unchecked level, missing writing, foreign attempts; mini stays at the level',async()=>{
  const full=await d.request('/tests','POST',{exam:'hsk',skill:'general',mode:'full'},409);
  assert.match(full.error,/HSK 6 chưa được đối chiếu/);
  await d.request('/tests','POST',{exam:'hsk',skill:'listening',mode:'mini'},409);
  await d.request('/profile','PUT',{exam:'hsk',target:1,daily_minutes:30});
  await d.request('/tests','POST',{exam:'hsk',skill:'writing',mode:'full'},400);
  const h1=await d.request('/tests','POST',{exam:'hsk',skill:'general',mode:'mini'});
  assert.equal(h1.duration_sec,2400);assert.ok(h1.items.every(i=>i.hsk_level===1&&i.skill!=='writing'));
  const h1r=await d.request(`/tests/${h1.attempt_id}/submit`,'POST',{answers:allCorrect(h1.items.map(i=>i.id))});
  assert.deepEqual([h1r.score.value,h1r.score.max,h1r.score.passed],[200,200,null],'a mini mock gives no pass verdict');
  const m=await a.request('/tests','POST',{exam:'hsk',skill:'reading',mode:'mini'});
  assert.ok(m.items.length&&m.items.every(i=>i.hsk_level===3&&i.skill==='reading'));
  assert.equal(m.duration_sec,1200);
  await c.request(`/tests/${m.attempt_id}`,'GET',undefined,404);
  await a.request('/tests','POST',{exam:'hsk',skill:'writing',mode:'full'});
  await a.request('/tests','POST',{exam:'toeic',skill:'writing',mode:'mini'},400);
});

test('full papers keep each part in its official form (HSK1–4, real content)',async()=>{
  const forms={1:{listening:[['mcq'],['mcq'],['matching'],['mcq']],reading:[['matching'],['matching'],['matching'],['mcq']]},
    2:{listening:[['mcq'],['matching'],['mcq']],reading:[['matching'],['matching'],['matching'],['mcq']],writing:[['mcq'],['gap']]},
    3:{listening:[['matching'],['mcq'],['mcq']],reading:[['matching'],['matching'],['mcq']],writing:[['gap']]},
    4:{listening:[['mcq'],['mcq']],reading:[['matching'],['mcq'],['mcq']]}};
  for(const level of [1,2,3,4]){
    const cl=client(server.base);
    await cl.request('/auth/register','POST',{username:'zm_form'+level,password:'test-password-123'},201);
    await cl.request('/profile','PUT',{exam:'hsk',target:level,daily_minutes:30});
    for(let round=0;round<3;round++){
      const t=await cl.request('/tests','POST',{exam:'hsk',skill:'general',mode:'full'});
      const byId=new Map(t.items.map(i=>[i.id,i]));
      for(const part of t.paper.parts.filter(p=>!p.task)){
        const want=forms[level][part.skill][part.no-1];
        assert.deepEqual(part.qtypes,want,`HSK${level} ${part.skill} ${part.no}`);
        const qs=part.ids.flatMap(id=>byId.get(id).questions);
        assert.equal(qs.length,part.count);
        assert.ok(qs.every(q=>want.includes(q.type)),`HSK${level} ${part.skill} phần ${part.no}: ${qs.map(q=>q.type)}`);
      }
      // Items come in printed part order, so HSK1 listening alternates picture/dialog forms.
      assert.deepEqual(t.items.map(i=>i.id),t.paper.parts.flatMap(p=>p.task?[]:p.ids));
      await cl.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:{}});
    }
  }
});
