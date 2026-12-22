const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
let server,a,b,noProfile,anonymous,aId;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);noProfile=client(server.base);anonymous=client(server.base);
  for(const [c,username,exam,target]of [[a,'report_a','toeic',750],[b,'report_b','ielts',7]]){
    await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
    await c.request('/profile','PUT',{exam,target,daily_minutes:30});
  }
  await noProfile.request('/auth/register','POST',{username:'report_c',password:'test-password-123',display_name:'c'},201);
  aId=(await a.request('/me')).id;
});
after(async()=>{await server?.stop();});

test('summary requires login and a profile, validates range',async()=>{
  await anonymous.request('/reports/summary','GET',undefined,401);
  await anonymous.request('/reports/weekly','GET',undefined,401);
  await noProfile.request('/reports/summary','GET',undefined,400);
  await a.request('/reports/summary?range=2y','GET',undefined,400);
  const empty=await a.request('/reports/summary?range=7d');
  assert.equal(empty.time.total_minutes,0);assert.equal(empty.time.daily.length,7);
  assert.equal(empty.prediction.confidence,'low');assert.equal(empty.prediction.value,null);
  assert.equal(empty.heatmap.days.length,(new Date().getDay()+6)%7+78);
});

test('practice and study time show up per skill, are not double counted and stay private',async()=>{
  const p=await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5'});
  const result=await a.request(`/practice/${p.attempt_id}/submit`,'POST',{answers:{}});
  // Heartbeat time and submit time describe the same study; the report takes the larger one per day.
  server.db.prepare("INSERT INTO study_time(user_id,day,seconds) VALUES(?,date('now','localtime'),1800) ON CONFLICT(user_id,day) DO UPDATE SET seconds=1800").run(aId);
  server.db.prepare("INSERT INTO activity(user_id,day,seconds) VALUES(?,date('now','localtime'),600) ON CONFLICT(user_id,day) DO UPDATE SET seconds=600").run(aId);
  const s=await a.request('/reports/summary?range=30d');
  const reading=s.skills.find(x=>x.skill==='reading');
  assert.equal(reading.questions,result.total);assert.equal(reading.exercises,1);assert.equal(reading.accuracy,Math.round(result.correct/result.total*1000)/10);
  assert.equal(s.time.total_minutes,30);assert.equal(s.time.goal_met_days,1);assert.ok(s.time.streak_current>=1);
  assert.equal(s.comparison.current.questions,result.total);assert.equal(s.comparison.delta.questions,result.total);
  assert.ok(s.skills.map(x=>x.skill).join()==='listening,reading,writing,speaking,vocabulary,grammar,youtube');
  assert.ok(Array.isArray(s.mock_timeline)&&Array.isArray(s.weaknesses.actions));
  for(const action of s.weaknesses.actions)assert.ok(action.page&&action.params);
  const all=await a.request('/reports/summary?range=all');assert.equal(all.comparison.previous,null);
  const other=await b.request('/reports/summary?range=30d');
  assert.equal(other.time.total_minutes,0);assert.ok(other.skills.every(x=>x.questions===0));
});

test('weekly report has structure, validates week and is fast',async()=>{
  const w=await a.request('/reports/weekly');
  assert.match(w.week,/^\d{4}-W\d{2}$/);assert.ok(w.achievements.length>=1);assert.ok(w.summary_vi.includes('phút'));
  assert.ok(w.next_week&&Array.isArray(w.next_week.goals));
  assert.equal((await a.request('/reports/weekly?week='+w.week)).from,w.from);
  await a.request('/reports/weekly?week=2026-53','GET',undefined,400);
  await a.request('/reports/weekly?week=2999-W01','GET',undefined,400);
  const started=performance.now();await a.request('/reports/summary?range=90d');
  assert.ok(performance.now()-started<1000);
});
