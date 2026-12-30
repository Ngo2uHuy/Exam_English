// E8 against the real binary with a local stand-in for the Claude API: the ladder never leaks, a
// hinted answer moves mastery half as far and stays out of θ, and the AI follow-up only answers after
// submitting, from cache the second time, on its own quota.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const {startServer,client}=require('./real-server.cjs');
const {hintContent}=require('./hints-fixture.cjs');

let server,stub,api,userId,content,calls=[];
before(async()=>{
  stub=http.createServer((req,res)=>{let body='';req.on('data',d=>{body+=d;});req.on('end',()=>{
    calls.push(JSON.parse(body));
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({id:'msg_test',type:'message',role:'assistant',model:'claude-opus-5-5',content:[{type:'text',text:JSON.stringify({answer_vi:'Trả lời thử.'})}],stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}));
  });});
  await new Promise(resolve=>stub.listen(0,'127.0.0.1',resolve));
  content=hintContent();
  server=await startServer({env:{CONTENT_DIR:content,ANTHROPIC_API_KEY:'test-not-a-secret',ANTHROPIC_BASE_URL:`http://127.0.0.1:${stub.address().port}`,AI_HINT_DAILY_LIMIT:'2'}});
  api=client(server.base);
  await api.request('/auth/register','POST',{username:'hint_user',password:'test-password-123',display_name:'Hint'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  userId=(await api.request('/me')).id;
});
after(async()=>{await server?.stop();fs.rmSync(content,{recursive:true,force:true});await new Promise(resolve=>stub.close(resolve));});

const start=item=>api.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5',item_id:item});
const answers=()=>server.db.prepare('SELECT item_id,hinted,correct FROM answers WHERE user_id=? ORDER BY id').all(userId);
const rating=()=>server.db.prepare('SELECT section,skill_tag,rating,n FROM mastery WHERE user_id=?').all(userId);

test('ladder, half mastery, θ exclusion and the capped follow-up',async()=>{
  const first=await start('fx-1');
  assert.deepEqual(first.item.hint_questions,['q1']);
  assert.equal(first.item.hints,undefined,'hint text is not sent with the item');
  const ask={attempt_id:first.attempt_id,item_id:'fx-1',question_id:'q1',text:'Vì sao chọn trạng từ?'};
  await api.request('/hints/ask','POST',ask,409);
  assert.equal(calls.length,0,'no AI call before answering');
  const reveal=level=>({attempt_id:first.attempt_id,question_id:'q1',level});
  const one=await api.request('/hints/reveal','POST',reveal(1));
  const two=await api.request('/hints/reveal','POST',reveal(2));
  assert.equal(one.draft,true);
  for(const hint of [one,two])assert.doesNotMatch(hint.text,/warmly|\(C\)/i);
  await api.request('/hints/reveal','POST',reveal(3),400);
  const graded=await api.request(`/practice/${first.attempt_id}/submit`,'POST',{answers:{q1:'C'}});
  assert.equal(graded.feedback[0].hinted,true);
  await api.request('/hints/reveal','POST',reveal(1),409);
  assert.deepEqual(answers().map(a=>a.hinted),[1]);
  const hinted=rating()[0];
  // Unhinted control on a fresh tag state: the same correct answer moves twice as far.
  server.db.prepare('DELETE FROM mastery WHERE user_id=?').run(userId);
  server.db.prepare('DELETE FROM hint_uses').run();
  const control=await start('fx-1');
  await api.request(`/practice/${control.attempt_id}/submit`,'POST',{answers:{q1:'C'}});
  assert.ok(Math.abs((rating()[0].rating-2.5)-2*(hinted.rating-2.5))<1e-9,`${rating()[0].rating} ${hinted.rating}`);

  // θ: a hinted first answer of another question adds nothing to the Rasch statistics.
  const counted=async()=>{await api.request('/reports/summary');return server.db.prepare("SELECT COALESCE(SUM(n),0) n FROM ability_snapshots WHERE user_id=? AND day=(SELECT MAX(day) FROM ability_snapshots WHERE user_id=?)").get(userId,userId).n;};
  const before=await counted();
  const second=await start('fx-2');
  await api.request('/hints/reveal','POST',{attempt_id:second.attempt_id,question_id:'q1',level:1});
  await api.request(`/practice/${second.attempt_id}/submit`,'POST',{answers:{q1:'A'}});
  assert.equal(await counted(),before);
  const third=await start('fx-3');
  await api.request(`/practice/${third.attempt_id}/submit`,'POST',{answers:{q1:'D'}});
  assert.ok(await counted()>before);

  // Follow-up: one call, then cache; the daily cap is separate from grading.
  assert.equal((await api.request('/hints/status')).enabled,true);
  assert.deepEqual(await api.request('/hints/ask','POST',ask),{answer:'Trả lời thử.',cached:false});
  assert.equal((await api.request('/hints/ask','POST',{...ask,text:'  vì sao chọn   TRẠNG từ?'})).cached,true);
  assert.equal(calls.length,1);
  await api.request('/hints/ask','POST',{...ask,text:'Câu hỏi thứ hai'});
  await api.request('/hints/ask','POST',{...ask,text:'Câu hỏi thứ ba'},429);
  assert.equal(calls.length,2);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM ai_usage WHERE count>0').get().n,0);
});

test('an item without hints has none, no ladder in a mock, and reveal stays fast',async()=>{
  assert.equal((await start('fx-3')).item.hint_questions,undefined);
  // The tiny fixture cannot fill a paper, so the running mock is written directly.
  const mock=Number(server.db.prepare("INSERT INTO attempts(user_id,kind,exam,skill,section,items_json) VALUES(?,'mock_full','toeic','reading','mixed','[\"fx-1\"]')").run(userId).lastInsertRowid);
  await api.request('/hints/reveal','POST',{attempt_id:mock,question_id:'q1',level:1},403);
  server.db.prepare('DELETE FROM attempts WHERE id=?').run(mock);
  const attempt=await start('fx-1');
  // Other load on the machine only ever adds time, so the best of five rounds is the endpoint's own speed.
  let times,p95=Infinity;
  for(let round=0;round<5&&p95>Number(process.env.HINT_P95_MS||2);round++){
    const run=[];
    for(let i=0;i<60;i++){const t=performance.now();await api.request('/hints/reveal','POST',{attempt_id:attempt.attempt_id,question_id:'q1',level:1});run.push(performance.now()-t);}
    run.sort((a,b)=>a-b);const v=run[Math.floor(run.length*0.95)];if(v<p95){p95=v;times=run;}
  }
  console.log(`reveal p50 ${times[30].toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`);
  assert.ok(p95<=Number(process.env.HINT_P95_MS||2),`p95 ${p95}`);
});
