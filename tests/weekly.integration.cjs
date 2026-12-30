// E5: the habit cue and weekly goal, the weekly streak, ability feedback and the three weekly tasks, per user.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
let server,a,b,aId;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  for(const [c,username] of [[a,'week_a'],[b,'week_b']]) await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:30});
  aId=(await a.request('/me')).id;
});
after(async()=>{await server?.stop();});

test('the cue and weekly goal are validated, saved per user and shown on the dashboard',async()=>{
  await client(server.base).request('/habits','GET',undefined,401);
  assert.deepEqual((await b.request('/habits')).tasks,[]);
  await a.request('/habits','PUT',{days_per_week:8},400);
  await a.request('/habits','PUT',{intention:'x'.repeat(101)},400);
  await a.request('/habits','PUT',{intention:'a\nb'},400);
  assert.equal((await a.request('/habits','PUT',{intention:'  19:00, ở bàn học '})).days_per_week,5);
  const saved=await a.request('/habits','PUT',{days_per_week:3});
  assert.equal(saved.intention,'19:00, ở bàn học');assert.equal(saved.days_per_week,3);
  assert.equal((await a.request('/dashboard')).habits.intention,'19:00, ở bàn học');
  assert.equal((await b.request('/habits')).intention,'');
});

test('a week with one day missed keeps the streak, and fixed mistakes are reported',async()=>{
  await a.request('/habits','PUT',{days_per_week:5});
  // Four days in each of the two previous weeks: one short of five.
  const add=server.db.prepare("INSERT INTO activity(user_id,day,seconds) VALUES(?,date('now','localtime','weekday 0','-6 days',?),600)");
  for(const week of [1,2]) for(let day=0;day<4;day++) add.run(aId,`-${week*7-day} days`);
  assert.equal((await a.request('/habits')).weeks,2);
  const p=await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5'});
  await a.request(`/practice/${p.attempt_id}/submit`,'POST',{answers:{}});
  server.db.prepare('UPDATE error_log SET resolved=1 WHERE user_id=?').run(aId);
  const fixed=server.db.prepare('SELECT COUNT(*) n FROM error_log WHERE user_id=?').get(aId).n;
  assert.ok((await a.request('/habits')).feedback.includes(`${fixed} lỗi đã sửa xong`));
  const w=await a.request('/reports/weekly');
  assert.equal(w.habit.weeks,2);assert.ok(w.achievements.includes('Chuỗi 2 tuần đạt nhịp'));
});

test('at most three tasks, each with a quantified reason and an action, for every exam',async()=>{
  for(const [exam,target] of [['toeic',750],['ielts',7],['hsk',3],['jlpt',3],['topik',3]]){
    await a.request('/profile','PUT',{exam,target,daily_minutes:30});
    const {tasks}=await a.request('/habits');
    assert.ok(tasks.length>0&&tasks.length<=3,`${exam}: ${tasks.length}`);
    for(const t of tasks){assert.ok(t.title_vi&&/\d|Chưa/.test(t.reason_vi),`${exam}: ${t.reason_vi}`);assert.ok(t.action.page&&t.action.params);assert.ok(t.minutes>0);}
    const practice=tasks.find(t=>t.action.page==='practice');
    if(practice)await a.request('/practice','POST',practice.action.params);
    assert.equal((await a.request('/reports/weekly')).tasks.length,tasks.length);
  }
  assert.deepEqual((await a.request('/reports/weekly?week=2020-W01')).tasks,[]);
});
