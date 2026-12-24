const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
let server,a,b,anonymous,aId;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);anonymous=client(server.base);
  for(const [c,username] of [[a,'metrics_a'],[b,'metrics_b']]){
    await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
    await c.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:45});
  }
  aId=(await a.request('/me')).id;
});
after(async()=>{await server?.stop();});

test('answers carry time, heartbeats carry the page and ttfq is recorded per learner',async()=>{
  await a.request('/timer/heartbeat','POST',{seconds:20,page:'practice'});
  await a.request('/timer/heartbeat','POST',{seconds:5});
  const pages=server.db.prepare('SELECT page,seconds FROM study_time_page WHERE user_id=? ORDER BY page').all(aId).map(r=>[r.page,r.seconds]);
  const total=server.db.prepare('SELECT SUM(seconds) s FROM study_time WHERE user_id=?').get(aId).s;
  assert.equal(pages.reduce((n,p)=>n+p[1],0),total);
  assert.ok(pages.some(p=>p[0]==='practice'&&p[1]>0));
  const attempt=await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5',mode:'adaptive'});
  await a.request(`/practice/${attempt.attempt_id}/submit`,'POST',{answers:{},elapsed_ms:600000,confidence:{[attempt.item.questions[0].id]:true}});
  const rows=server.db.prepare('SELECT time_ms,confidence FROM answers WHERE attempt_id=?').all(attempt.attempt_id);
  assert.ok(rows.length>0);
  // The client's claim is bounded by the server clock since the attempt started.
  assert.ok(rows.every(r=>r.time_ms>0&&r.time_ms<=600000/rows.length&&r.time_ms<=60000),JSON.stringify(rows));
  assert.equal(rows.filter(r=>r.confidence===1).length,1);
  await a.request('/metrics/event','POST',{kind:'ttfq',page:'practice',ms:900,taps:1});
  await a.request('/metrics/event','POST',{kind:'drop table',ms:1},400);
  await anonymous.request('/metrics/event','POST',{kind:'ttfq',ms:1},401);
  await anonymous.request('/metrics','GET',undefined,401);
  const m=await a.request('/metrics?days=7');
  assert.equal(m.days,7);
  assert.equal(m.m5.n,1);assert.equal(m.m5.p50_ms,900);assert.equal(m.m5.p50_taps,1);
  assert.equal(m.pace.timed_rate,1);
  assert.equal(m.time.page_seconds,m.time.day_seconds);
  for(const key of ['m1_baseline','m2','m3','m4','m5']) assert.ok(m[key],key);
  const other=await b.request('/metrics');
  assert.equal(other.m5.n,0);assert.equal(other.pace.answers,0);assert.equal(other.time.page_seconds,0);
});
