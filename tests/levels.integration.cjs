const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
let server,a;
before(async()=>{
  server=await startServer();a=client(server.base);
  await a.request('/auth/register','POST',{username:'levels_a',password:'test-password-123',display_name:'levels'},201);
});
after(async()=>{await server?.stop();});

test('GET /api/levels serves the shared table the browser mocks use (LEVELS_PLAN.md §4.1)',async()=>{
  const levels=await a.request('/levels');
  assert.deepEqual(levels,require('./fixtures/levels.json'));
  // Public: the goal form may load it before the first profile.
  assert.equal((await fetch(server.base+'/api/levels')).status,200);
});

test('profile targets follow the table: TOEIC 250–990 step 5, IELTS 3.0–9.0 step 0.5',async()=>{
  for(const [exam,target,status] of [['toeic',245,400],['toeic',250,200],['toeic',252,400],['toeic',990,200],['toeic',995,400],
    ['ielts',2.5,400],['ielts',3,200],['ielts',6.25,400],['ielts',9,200],['ielts',9.5,400],['hsk',9,200],['hsk',10,400],['jlpt',1,200],['jlpt',0,400],['topik',6,200]]){
    const r=await fetch(server.base+'/api/profile',{method:'PUT',headers:{Cookie:a.cookie,'X-Exam-Request':'1','Content-Type':'application/json'},body:JSON.stringify({exam,target,daily_minutes:30})});
    assert.equal(r.status,status,`${exam} ${target}`);
    if(status===400)assert.match((await r.json()).error,{toeic:/TOEIC là 250–990 \(bước 5\)/,ielts:/IELTS là 3\.0–9\.0 \(bước 0\.5\)/,hsk:/HSK là cấp 1–9/,jlpt:/JLPT là N1–N5/}[exam]);
  }
});
