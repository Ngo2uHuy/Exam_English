// "Học ngay" API (EFFECTIVENESS_PLAN.md E3): queue building, resume, idempotent steps, privacy and the M5 session row.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
let server,en,zh,other,noProfile,anonymous;
const ALL_DAYS={mon:60,tue:60,wed:60,thu:60,fri:60,sat:60,sun:60};
before(async()=>{
  server=await startServer();[en,zh,other,noProfile,anonymous]=Array.from({length:5},()=>client(server.base));
  for(const [c,username,exam,target] of [[en,'ss_en','toeic',750],[zh,'ss_zh','hsk',3],[other,'ss_other','toeic',600],[noProfile,'ss_none']]){
    await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
    if(exam) await c.request('/profile','PUT',{exam,target,daily_minutes:45});
  }
});
after(async()=>{await server?.stop();});

// Runs every step through the endpoints the client uses; a step without content is skipped like the client does.
async function walk(c,run){
  for(let guard=0;run.status==='active'&&guard<100;guard++){
    const step=run.steps[run.step],p=step.action?.params||{};
    if(step.kind==='practice'||step.kind==='exam_set'){
      let section=p.section;
      if(!section) section=(await c.request(`/catalog?exam=${p.exam}`)).sections.find(s=>s.skill===p.skill&&s.items>0&&s.practice!==false)?.section;
      let attempt=null;
      try{attempt=await c.request('/practice','POST',{exam:p.exam,skill:p.skill,section,mode:p.mode||'adaptive'});}catch{/* no item at this level */}
      if(!attempt){run=await c.request(`/session/${run.id}/next`,'POST',{step:run.step,outcome:'skip'});continue;}
      await c.request(`/practice/${attempt.attempt_id}/submit`,'POST',{answers:{},evidence:Object.fromEntries(attempt.item.questions.map(q=>[q.id,'evidence'])),elapsed_ms:20000});
      run=await c.request(`/session/${run.id}/next`,'POST',{step:run.step,outcome:'item',flow_taps:1,active_ms:90000});
    }else run=await c.request(`/session/${run.id}/next`,'POST',{step:run.step,outcome:'done',flow_taps:1,active_ms:120000});
  }
  return run;
}

test('without a roadmap the queue comes from abilities; one run a day resumes, steps are idempotent and private',async()=>{
  assert.deepEqual(await en.request('/session'),{run:null});
  await anonymous.request('/session','GET',undefined,401);
  await anonymous.request('/session/today','POST',{},401);
  await noProfile.request('/session/today','POST',{},400);
  const run=await en.request('/session/today','POST',{});
  assert.equal(run.source,'ability');assert.equal(run.status,'active');assert.equal(run.step,0);
  const kinds=run.steps.map(s=>s.kind);
  for(const k of ['practice','new_words','exam_set']) assert.ok(kinds.includes(k),kinds.join());
  assert.ok(kinds.indexOf('practice')<kinds.indexOf('new_words')&&kinds.indexOf('new_words')<kinds.indexOf('exam_set'),kinds.join());
  assert.ok(run.total_minutes>=40&&run.total_minutes<=50,String(run.total_minutes));
  const drill=run.steps.find(s=>s.kind==='practice');
  assert.equal(drill.action.page,'practice');assert.ok(drill.action.params.section);assert.ok(drill.items>=2);
  const set=run.steps.find(s=>s.kind==='exam_set');assert.equal(set.action.params.mode,'mixed');
  // A second tap (or another tab) resumes the same run; the dashboard knows where it is.
  assert.equal((await en.request('/session/today','POST',{})).id,run.id);
  assert.equal((await en.request('/session')).run.id,run.id);
  assert.deepEqual((await en.request('/dashboard')).session,{id:run.id,status:'active',step:0,steps:run.steps.length});
  // Another learner can neither see nor move it.
  await other.request(`/session/${run.id}/next`,'POST',{step:0,outcome:'done'},404);
  assert.deepEqual(await other.request('/session'),{run:null});
  // A stale step (double tap, retried request) changes nothing; bad outcomes are rejected.
  assert.equal((await en.request(`/session/${run.id}/next`,'POST',{step:3,outcome:'done'})).step,0);
  const bad=await fetch(`${server.base}/api/session/${run.id}/next`,{method:'POST',headers:{Cookie:en.cookie,'X-Exam-Request':'1','Content-Type':'application/json'},body:JSON.stringify({step:0,outcome:'jump'})});
  assert.equal(bad.status,422);
  // Dừng only records taps and time.
  const paused=await en.request(`/session/${run.id}/next`,'POST',{step:0,outcome:'pause',nav_taps:2,active_ms:30000});
  assert.equal(paused.step,0);
  const first=await en.request(`/session/${run.id}/next`,'POST',{step:0,outcome:'item',flow_taps:500});
  assert.equal(first.steps[0].done,1);assert.equal(first.step,drill.items>1?0:1);
  assert.equal((await en.request('/session')).run.steps[0].done,1,'a reload resumes the same step');
  const done=await walk(en,first);
  assert.equal(done.status,'done');assert.equal(done.step,done.steps.length);assert.ok(done.done_minutes>0);
  const row=server.db.prepare("SELECT nav_taps,flow_taps,active_ms,finished_at FROM study_runs WHERE id=?").get(run.id);
  assert.equal(row.nav_taps,2);assert.ok(row.flow_taps>=100&&row.flow_taps<300,'client counts are bounded');assert.ok(row.finished_at);
  const events=server.db.prepare("SELECT kind,page,ms,taps FROM ux_events WHERE kind='session'").all();
  assert.equal(events.length,1);assert.equal(events[0].taps,2);assert.equal(events[0].ms,row.active_ms);
  // Finished: the same run comes back until the learner asks for more.
  assert.equal((await en.request('/session/today','POST',{})).id,run.id);
  const again=await en.request('/session/today','POST',{again:true});
  assert.notEqual(again.id,run.id);assert.equal(again.status,'active');
  assert.equal((await en.request(`/session/${run.id}/next`,'POST',{step:done.step,outcome:'done'})).status,'done');
  const m=await en.request('/metrics?days=7');
  assert.equal(m.m5.session.runs,2);assert.equal(m.m5.session.done,1);
  assert.equal((await other.request('/metrics?days=7')).m5.session.runs,0);
});

test('with a roadmap the queue follows today\'s plan (HSK) and walks to the end',async()=>{
  await zh.request('/roadmap','POST',{weeks:8,availability:ALL_DAYS});
  const open=(await zh.request('/roadmap')).today.filter(s=>s.status==='planned'||s.status==='moved');
  const run=await zh.request('/session/today','POST',{});
  assert.equal(run.exam,'hsk');
  if(!open.length){assert.equal(run.source,'ability');return;}
  assert.equal(run.source,'roadmap');
  const linked=run.steps.filter(s=>s.roadmap_session).map(s=>s.roadmap_session).sort((a,b)=>a-b);
  assert.deepEqual(linked,open.map(s=>s.id).sort((a,b)=>a-b),'every open session of today, nothing else');
  const order={cards:0,practice:1,errors:2,new_words:3};
  const ranks=run.steps.map(s=>order[s.kind]??4);
  assert.deepEqual(ranks,[...ranks].sort((a,b)=>a-b),'reviews, main practice, errors, new words, then the rest');
  for(const s of run.steps.filter(s=>s.roadmap_session)){
    const source=open.find(o=>o.id===s.roadmap_session);
    assert.equal(s.minutes,source.minutes);assert.equal(s.title,source.title);
  }
  // The English run is untouched by the Chinese one.
  assert.equal((await zh.request('/session')).run.id,run.id);
  const done=await walk(zh,run);
  assert.equal(done.status,'done');
});
