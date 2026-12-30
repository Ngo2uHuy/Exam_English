const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {startServer,client,privateRows}=require('./real-server.cjs'),data=require('../content/grammar/games.json');
let server,a,b,anonymous;
before(async()=>{server=await startServer();a=client(server.base);b=client(server.base);anonymous=client(server.base);for(const [c,username]of [[a,'grammar_a'],[b,'grammar_b']])await c.request('/auth/register','POST',{username,password:'test-password-123'},201);});
after(async()=>{await server?.stop();});
function correct(q){const e=data.grammar_exercises.find(e=>e.id===q.id);if(q.kind!=='build')return e.answers[0];const used=new Set();return e.tokens.map(token=>{const i=q.tokens.findIndex((v,i)=>v===token&&!used.has(i));used.add(i);return i;});}
test('126 original grammar exercises cover fourteen topics and three modes without leaking answer keys',async()=>{
  execFileSync(process.execPath,['scripts/grammar_content.cjs','--check'],{cwd:require('node:path').resolve(__dirname,'..')});assert.equal(data.grammar_topics.length,14);assert.equal(data.grammar_exercises.length,126);assert.equal(new Set(data.grammar_exercises.map(e=>e.id)).size,126);
  for(const t of data.grammar_topics)for(const kind of ['choose','build','fix'])assert.equal(data.grammar_exercises.filter(e=>e.topic_id===t.id&&e.kind===kind).length,3);
  await anonymous.request('/grammar','GET',undefined,401);await anonymous.request('/grammar/sessions','POST',{mode:'mix'},401);
  const hub=await a.request('/grammar');assert.equal(hub.total,126+privateRows('grammar_exercises').length);assert.equal(hub.topics.length,14+privateRows('grammar_topics').length);assert.equal(hub.mistakes,0);
  const s=await a.request('/grammar/sessions','POST',{mode:'mix',topic_id:'agreement'});assert.equal(s.total,8);assert.equal(s.question.answers,undefined);assert.equal(s.question.explanation_vi,undefined);
  const kinds=new Set();let state=s;while(state.question){kinds.add(state.question.kind);state=(await a.request(`/grammar/sessions/${s.id}/answer`,'POST',{turn:state.turn,answer:correct(state.question)})).next;}assert.equal(kinds.size,3);assert.equal(state.first_correct,8);assert.equal(state.complete,true);
});
test('wrong answers receive contrastive feedback, retry without score farming and support persistent owner-only resume',async()=>{
  let state=await a.request('/grammar/sessions','POST',{mode:'choose',topic_id:'past'}),id=state.id;assert.equal(state.total,3);
  await b.request(`/grammar/sessions/${id}`,'GET',undefined,404);await b.request(`/grammar/sessions/${id}/answer`,'POST',{turn:0,answer:state.question.choices[0]},404);
  const q=state.question,answer=correct(q),wrong=q.choices.find(c=>c!==answer),result=await a.request(`/grammar/sessions/${id}/answer`,'POST',{turn:state.turn,answer:wrong});assert.equal(result.correct,false);assert.equal(result.repeated,true);assert.ok(result.explanation_vi&&result.contrast_vi&&result.answer);state=result.next;
  await a.request(`/grammar/sessions/${id}/answer`,'POST',{turn:0,answer:wrong},409);
  const reloaded=await a.request(`/grammar/sessions/${id}`);assert.equal(reloaded.turn,state.turn);assert.deepEqual(reloaded.question,state.question);
  while(state.question)state=(await a.request(`/grammar/sessions/${id}/answer`,'POST',{turn:state.turn,answer:correct(state.question)})).next;
  assert.equal(state.first_correct,2);assert.equal(state.total,3);assert.equal(state.turn,4);
  const p=server.db.prepare('SELECT * FROM grammar_progress WHERE user_id=1 AND exercise_id=?').get(q.id);assert.equal(p.attempts,1);assert.equal(p.correct,0);assert.equal(p.streak,0);assert.equal(p.last_correct,0);
  assert.equal((await b.request('/grammar')).topics.reduce((n,t)=>n+t.practised,0),0);
  const review=await a.request('/grammar/sessions','POST',{mode:'review',topic_id:'past'});assert.equal(review.question.id,q.id);assert.equal(review.total,1);await a.request(`/grammar/sessions/${review.id}/answer`,'POST',{turn:0,answer:correct(review.question)});
  const revised=server.db.prepare('SELECT * FROM grammar_progress WHERE user_id=1 AND exercise_id=?').get(q.id);assert.equal(revised.attempts,2);assert.equal(revised.correct,1);assert.equal(revised.streak,0);assert.equal(revised.due_at,p.due_at);
});
test('sentence building rejects invalid permutations and correction accepts authored alternatives',async()=>{
  for(const kind of ['build','fix']){
    let state=await a.request('/grammar/sessions','POST',{mode:kind,topic_id:'connectors'});
    if(kind==='build'){await a.request(`/grammar/sessions/${state.id}/answer`,'POST',{turn:0,answer:[0,0,0]},400);assert.equal((await a.request(`/grammar/sessions/${state.id}`)).turn,0);}
    while(state.question){const e=data.grammar_exercises.find(e=>e.id===state.question.id),answer=e.kind==='fix'?e.answers.at(-1):correct(state.question);const r=await a.request(`/grammar/sessions/${state.id}/answer`,'POST',{turn:state.turn,answer});assert.equal(r.correct,true);state=r.next;}
    await a.request(`/grammar/sessions/${state.id}/answer`,'POST',{turn:state.turn,answer:'replay'},409);
  }
  await a.request('/grammar/sessions','POST',{mode:'unknown'},400);await a.request('/grammar/sessions','POST',{mode:'mix',topic_id:'unknown'},404);
  let conditional=await a.request('/grammar/sessions','POST',{mode:'fix',topic_id:'conditionals'}),checkedMeaning=false;
  while(conditional.question){
    if(conditional.question.id==='grammar-conditionals-fix-2'&&!checkedMeaning){
      assert.match(conditional.question.prompt,/Giữ nguyên/);const changedMeaning=await a.request(`/grammar/sessions/${conditional.id}/answer`,'POST',{turn:conditional.turn,answer:'If I know the answer, I will tell you.'});assert.equal(changedMeaning.correct,false);checkedMeaning=true;conditional=changedMeaning.next;
    }else conditional=(await a.request(`/grammar/sessions/${conditional.id}/answer`,'POST',{turn:conditional.turn,answer:correct(conditional.question)})).next;
  }
  assert.ok(checkedMeaning);
  await b.request('/grammar/sessions','POST',{mode:'review'},409);
  const exp=await a.request('/grammar/sessions','POST',{mode:'mix'});server.db.prepare('UPDATE grammar_sessions SET started_at=0 WHERE id=?').run(exp.id);await a.request(`/grammar/sessions/${exp.id}`,'GET',undefined,410);
});
test('spaced review advances once per day and never changes exam estimates',async()=>{
  let state=await a.request('/grammar/sessions','POST',{mode:'choose',topic_id:'articles'});const ids=[];while(state.question){ids.push(state.question.id);state=(await a.request(`/grammar/sessions/${state.id}/answer`,'POST',{turn:state.turn,answer:correct(state.question)})).next;}
  const row=server.db.prepare('SELECT * FROM grammar_progress WHERE user_id=1 AND exercise_id=?').get(ids[0]);assert.equal(row.streak,1);
  server.db.prepare("UPDATE grammar_progress SET last_review_day='2026-01-01',due_at='2026-01-02' WHERE user_id=1 AND exercise_id=?").run(ids[0]);
  const review=await a.request('/grammar/sessions','POST',{mode:'review',topic_id:'articles'});assert.equal(review.question.id,ids[0]);const r=await a.request(`/grammar/sessions/${review.id}/answer`,'POST',{turn:0,answer:correct(review.question)});assert.equal(r.correct,true);
  const next=server.db.prepare('SELECT * FROM grammar_progress WHERE user_id=1 AND exercise_id=?').get(ids[0]);assert.equal(next.streak,2);assert.ok(next.due_at>row.due_at);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM mastery').get().n,0);assert.equal(server.db.prepare('SELECT COUNT(*) n FROM attempts').get().n,0);
});
