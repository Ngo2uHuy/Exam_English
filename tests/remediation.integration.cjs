// Real Rust API: review on isomorphic items with fallback, "sure / guess" ratings and the Brier score,
// and the micro-lesson of an error cluster.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
const {items,right,wrong}=require('./remediation-helper.cjs');
let server,a,b,aId,bId;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  for(const [c,username] of [[a,'rem_a'],[b,'rem_b']]){
    await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
    await c.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:45});
  }
  aId=(await a.request('/me')).id;bId=(await b.request('/me')).id;
});
after(async()=>{await server?.stop();});

const TAG='grammar_word_form';
const tagged=[...items.values()].filter(i=>i.exam==='toeic'&&i.section==='part5'&&i.questions[0].skill_tag===TAG);
const original=tagged.reduce((x,y)=>y.level>x.level?y:x);
const qid=original.questions[0].id;
function answered(user,item,correct,when='-1 minutes'){
  const attempt=server.db.prepare("INSERT INTO attempts(user_id,kind,exam,skill,section,items_json,score_json) VALUES(?,'practice','toeic','reading','part5',?,'{}')").run(user,JSON.stringify([item.id])).lastInsertRowid;
  server.db.prepare("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,created_at) VALUES(?,?,?,?,'toeic','part5',?,?,'A',?,datetime('now',?))")
    .run(attempt,user,item.id,item.questions[0].id,item.questions[0].skill_tag,item.level,correct?1:0,when);
}
const row=async(c,item)=>(await c.request('/errors')).errors.find(e=>e.item_id===item.id);
const due=user=>server.db.prepare("UPDATE error_log SET due_at='2000-01-01' WHERE user_id=?").run(user);
const review=(c,body,status=200)=>c.request('/errors/review','POST',{item_id:original.id,question_id:qid,...body},status);

test('early repetitions ask unseen isomorphs, the last one the original',async()=>{
  answered(aId,original,false);
  server.db.prepare("INSERT INTO error_log(user_id,item_id,question_id,last_response,due_at) VALUES(?,?,?,'A','2000-01-01')").run(aId,original.id,qid);
  const used=[];
  for(const stage of [0,1]){
    const {ask}=await row(a,original);
    assert.ok(ask,'isomorph offered');
    const item=items.get(ask.item.id);
    assert.notEqual(item.id,original.id);assert.ok(!used.includes(item.id));used.push(item.id);
    assert.equal(item.section,original.section);assert.ok(item.level<=original.level);
    assert.equal(item.questions.find(q=>q.id===ask.question_id).skill_tag,TAG);
    const result=await review(a,{stage,response:right(item.id,ask.question_id),asked_item_id:item.id,asked_question_id:ask.question_id});
    assert.equal(result.correct,true);assert.equal(result.stage,stage+1);
    due(aId);
  }
  const last=await row(a,original);
  assert.equal(last.ask,undefined);
  await review(a,{stage:2,response:'A',asked_item_id:used[0],asked_question_id:items.get(used[0]).questions[0].id},400);
  const done=await review(a,{stage:2,response:right(original.id,qid)});
  assert.equal(done.resolved,true);
  const log=server.db.prepare('SELECT asked_item_id,stage FROM remediation_log WHERE user_id=? ORDER BY id').all(aId).map(r=>[r.asked_item_id,r.stage]);
  assert.deepEqual(log,[[used[0],0],[used[1],1],[original.id,2]]);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM answers WHERE user_id=?').get(aId).n,1,'reviews stay out of answers');
});

test('with no unseen isomorph the original is asked',async()=>{
  for(const item of tagged)answered(bId,item,true,'-30 days');
  server.db.prepare("INSERT INTO error_log(user_id,item_id,question_id,last_response,due_at) VALUES(?,?,?,'A','2000-01-01')").run(bId,original.id,qid);
  const found=await row(b,original);
  assert.ok(found);assert.equal(found.ask,undefined);
});

test('a guessed right answer is reviewed once, ratings feed the Brier score',async()=>{
  const c=client(server.base);
  await c.request('/auth/register','POST',{username:'rem_c',password:'test-password-123',display_name:'c'},201);
  await c.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:45});
  const id=(await c.request('/me')).id;
  const submit=async(pick,sure)=>{
    const attempt=await c.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5',mode:'adaptive'});
    const item=attempt.item,q=item.questions[0].id;
    const result=await c.request(`/practice/${attempt.attempt_id}/submit`,'POST',{answers:{[q]:pick(item.id,q)},confidence:{[q]:sure}});
    assert.equal(result.feedback[0].sure,sure);
    return {item,q};
  };
  const guessed=await submit(right,false);
  await submit(wrong,true);
  const entry=server.db.prepare('SELECT wrong_count,stage,resolved FROM error_log WHERE user_id=? AND item_id=?').get(id,guessed.item.id);
  assert.deepEqual({...entry},{wrong_count:0,stage:0,resolved:0});
  const cal=await c.request('/reports/calibration');
  // Guess right: (1-.5)^2; sure wrong: .9^2.
  assert.equal(cal.n,2);assert.equal(cal.brier,0.53);
  assert.deepEqual(cal.sure,{n:1,accuracy:0});assert.deepEqual(cal.guess,{n:1,accuracy:100});
  due(id);
  const {ask}=(await c.request('/errors')).errors.find(e=>e.item_id===guessed.item.id);
  const body={item_id:guessed.item.id,question_id:guessed.q,stage:0,response:ask?right(ask.item.id,ask.question_id):right(guessed.item.id,guessed.q),...(ask?{asked_item_id:ask.item.id,asked_question_id:ask.question_id}:{})};
  assert.equal((await c.request('/errors/review','POST',body)).resolved,true);
});

test('a mock keeps the ratings and marks them in its feedback',async()=>{
  const c=client(server.base);
  await c.request('/auth/register','POST',{username:'rem_d',password:'test-password-123',display_name:'d'},201);
  await c.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:45});
  const mock=await c.request('/tests','POST',{exam:'toeic',skill:'reading',mode:'mini'});
  const item=mock.items[0],q=item.questions[0].id;
  const result=await c.request(`/tests/${mock.attempt_id}/submit`,'POST',{answers:{[item.id]:{[q]:right(item.id,q)}},confidence:{[item.id]:{[q]:false}}});
  assert.equal(result.feedback.find(f=>f.item_id===item.id&&f.id===q).sure,false);
  const stored=await c.request(`/tests/${mock.attempt_id}`);
  assert.equal(stored.result.feedback.find(f=>f.item_id===item.id&&f.id===q).sure,false);
  const id=(await c.request('/me')).id;
  assert.equal(server.db.prepare('SELECT confidence FROM answers WHERE user_id=? AND item_id=? AND question_id=?').get(id,item.id,q).confidence,0);
  assert.equal(server.db.prepare('SELECT wrong_count FROM error_log WHERE user_id=? AND item_id=? AND question_id=?').get(id,item.id,q).wrong_count,0);
});

test('three errors of a tag within 14 days give one micro-lesson',async()=>{
  const c=client(server.base);
  await c.request('/auth/register','POST',{username:'rem_e',password:'test-password-123',display_name:'e'},201);
  await c.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:45});
  const id=(await c.request('/me')).id;
  answered(id,tagged[0],false);answered(id,tagged[1],false);answered(id,tagged[2],false,'-20 days');
  assert.equal((await c.request('/errors/micro')).micro,null);
  answered(id,tagged[3],false);
  const {micro}=await c.request('/errors/micro');
  assert.equal(micro.tag,TAG);assert.equal(micro.errors,3);
  assert.equal(micro.lesson.id,'lesson-toeic-p5-grammar-map');assert.ok(micro.lesson.body_html);
  assert.ok(micro.example.answer&&micro.example.explanation_vi);
  assert.ok(micro.questions.length>=3&&micro.questions.length<=5);
  assert.equal(micro.questions.filter(q=>q.tag!==TAG).length,1,'one nearby tag is interleaved');
  assert.notEqual(micro.questions.at(-1).tag,'',"tags are reported");
  assert.ok(!micro.questions.some(q=>q.item.id===micro.example.item.id));
  assert.equal((await b.request('/errors/micro')).micro,null,'scoped to the learner');
  for(const q of micro.questions.slice(0,3))await c.request('/errors/micro/answer','POST',{tag:micro.tag,item_id:q.item.id,question_id:q.question_id,response:right(q.item.id,q.question_id)});
  assert.equal((await c.request('/errors/micro')).micro,null);
});
