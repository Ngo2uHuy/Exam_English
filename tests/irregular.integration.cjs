// Irregular-verb game: content check, server grading of every mode, the shared review ladder and sprint clock.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {startServer,client}=require('./real-server.cjs'),data=require('../content/grammar/irregular_verbs.json');
let server,a,b,anonymous;
const verb=id=>data.irregular_verbs.find(v=>v.id===id);
before(async()=>{server=await startServer();a=client(server.base);b=client(server.base);anonymous=client(server.base);for(const [c,username]of [[a,'irr_a'],[b,'irr_b']]){await c.request('/auth/register','POST',{username,password:'test-password-123'},201);await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});}});
after(async()=>{await server?.stop();});
const start=(c,mode,group)=>c.request('/grammar/irregular/sessions','POST',{mode,...(group?{group}:{})});
const send=(c,s,answer)=>c.request(`/grammar/sessions/${s.id}/answer`,'POST',{turn:s.turn,answer});
function right(q){const v=verb(q.id);if(q.kind==='choose')return v[q.slot][0];if(q.kind==='gap')return v.example_form;return [v.past.at(-1).toUpperCase()+' ',v.participle[0]];}

test('about 150 verbs with variants, provenance and a reproducible generator',()=>{
  execFileSync(process.execPath,['scripts/en/build_irregular.cjs','--check'],{cwd:require('node:path').resolve(__dirname,'..')});
  assert.ok(data.irregular_verbs.length>=140);assert.equal(new Set(data.irregular_verbs.map(v=>v.rank)).size,data.irregular_verbs.length);
  assert.deepEqual(verb('irr:get').participle,['got','gotten']);assert.deepEqual(verb('irr:learn').past,['learnt','learned']);
  for(const v of data.irregular_verbs){assert.equal(v.status,'draft');for(const f of ['past','participle','meaning_vi','example_en','example_vi','group'])assert.ok(v.src[f],`${v.base} ${f}`);assert.ok(data.irregular_groups.some(g=>g.id===v.group));}
});
test('every mode grades on the server and a finished round counts first answers only',async()=>{
  await anonymous.request('/grammar/irregular','GET',undefined,401);
  const hub=await a.request('/grammar/irregular');assert.equal(hub.total,data.irregular_verbs.length);assert.equal(hub.groups.length,data.irregular_groups.length);
  for(const mode of ['irr-type','irr-choose','irr-listen','irr-gap']){
    let s=await start(a,mode);assert.equal(s.total,10);
    while(s.question){
      const q=s.question,v=verb(q.id);assert.equal(q.answers,undefined);
      if(q.kind==='choose')assert.equal(new Set(q.choices).size,4);
      if(q.kind==='listen'){assert.equal(q.base,undefined);assert.equal(q.say,`${v.past[0]}. ${v.participle[0]}.`);}
      if(q.kind==='gap')assert.ok(q.sentence.includes('___'));
      const r=await send(a,s,right(q));assert.equal(r.correct,true,`${mode} ${q.id}`);s=r.next;
    }
    assert.equal(s.complete,true);assert.equal(s.first_correct,10);
  }
  await a.request('/grammar/irregular/sessions','POST',{mode:'mix'},400);await a.request('/grammar/irregular/sessions','POST',{mode:'irr-group'},400);
  await a.request('/grammar/irregular/sessions','POST',{mode:'irr-group',group:'nope'},404);
});
test('a missed verb returns at the end of the round, enters review and stays private',async()=>{
  let s=await start(b,'irr-group','aba');assert.equal(s.total,data.irregular_verbs.filter(v=>v.group==='aba').length);
  const first=s.question.id;
  await a.request(`/grammar/sessions/${s.id}`,'GET',undefined,404);
  await b.request(`/grammar/sessions/${s.id}/answer`,'POST',{turn:0,answer:'came'},400);
  let r=await send(b,s,['wrong',verb(first).participle[0]]);assert.equal(r.correct,false);assert.deepEqual(r.parts,[false,true]);assert.equal(r.repeated,true);
  assert.equal((await b.request('/grammar/irregular')).resume_id,s.id);assert.equal((await b.request('/grammar')).resume_id,null);
  await b.request(`/grammar/sessions/${s.id}/answer`,'POST',{turn:0,answer:['x','y']},409);
  s=r.next;let last;while(s.question){last=s.question.id;r=await send(b,s,right(s.question));s=r.next;}
  assert.equal(last,first);assert.equal(s.first_correct,s.total-1);assert.deepEqual(s.missed.map(v=>v.base),[verb(first).base]);
  const hub=await b.request('/grammar/irregular');assert.equal(hub.mistakes,1);assert.equal(hub.groups.find(g=>g.id==='aba').mistakes,1);
  const grammar=await b.request('/grammar');assert.equal(grammar.mistakes,0);assert.equal(grammar.topics.reduce((n,t)=>n+t.practised,0),0);
  const review=await start(b,'irr-review');assert.equal(review.total,1);assert.equal(review.question.id,first);await send(b,review,right(review.question));
  await b.request('/grammar/irregular/sessions','POST',{mode:'irr-review'},409);
});
test('the sprint is timed by the server and closes without accepting late answers',async()=>{
  let s=await start(a,'irr-sprint');assert.ok(s.deadline-s.server_now>55000&&s.deadline-s.server_now<=60000);assert.equal(s.question.kind,'choose');
  const q=s.question,wrong=q.choices.find(c=>!verb(q.id)[q.slot].includes(c)),r=await send(a,s,wrong);assert.equal(r.correct,false);assert.equal(r.repeated,false);s=r.next;
  const row=server.db.prepare('SELECT state_json FROM grammar_sessions WHERE id=?').get(s.id),state=JSON.parse(row.state_json);state.deadline=Date.now()-10000;
  server.db.prepare('UPDATE grammar_sessions SET state_json=? WHERE id=?').run(JSON.stringify(state),s.id);
  assert.equal((await a.request(`/grammar/sessions/${s.id}`)).complete,true);
  const before=server.db.prepare("SELECT COUNT(*) n FROM grammar_progress").get().n;
  const late=await send(a,s,right(s.question));assert.equal(late.expired,true);assert.equal(late.next.complete,true);assert.equal(late.next.missed.length,1);
  assert.equal(server.db.prepare("SELECT COUNT(*) n FROM grammar_progress").get().n,before);
  assert.ok(server.db.prepare('SELECT finished_at FROM grammar_sessions WHERE id=?').get(s.id).finished_at);
});
test('"Học ngay" offers a review step once an English learner has irregular verbs due',async()=>{
  server.db.prepare("UPDATE grammar_progress SET due_at='2000-01-01' WHERE exercise_id LIKE 'irr:%'").run();
  const run=await a.request('/session/today','POST',{});
  assert.ok(run.steps.some(s=>s.action?.params?.irregular==='irr-review'),JSON.stringify(run.steps.map(s=>s.title)));
});
