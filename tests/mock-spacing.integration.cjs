// E4 (EFFECTIVENESS_PLAN.md §2.4): mock builders prefer never-answered items, label low-novelty
// papers and keep them out of the predictor, and report pace per part.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):e.name.endsWith('.json')?[path.join(d,e.name)]:[]);
const authored=walk(path.join(__dirname,'..','content','toeic')).flatMap(f=>require(f).items||[]).filter(i=>i.exam==='toeic'&&!i.foundation&&!i.id.startsWith('extensive-'));
let server,a;
before(async()=>{
  server=await startServer();
  a=client(server.base);
  await a.request('/auth/register','POST',{username:'spacing',password:'test-password-123'},201);
  await a.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:120});
});
after(async()=>{await server?.stop();});
const full=()=>a.request('/tests','POST',{exam:'toeic',skill:'general',mode:'full'});
const submit=(id,body={answers:{}})=>a.request(`/tests/${id}/submit`,'POST',body);
const rasch=async()=>(await a.request('/reports/summary')).prediction_v2.parts.map(p=>p.n);

test('consecutive full mocks overlap only as the pool forces; low novelty is labelled and excluded',async()=>{
  const first=await full(),r1=await submit(first.attempt_id);
  assert.deepEqual([r1.novelty.new_share,r1.novelty.low],[1,false]);
  const second=await full();
  const seen=new Set(first.items.map(i=>i.id));
  for(const section of new Set(second.items.map(i=>i.section))){
    const of=t=>t.items.filter(i=>i.section===section);
    const size=list=>list.reduce((n,i)=>n+i.questions.length,0);
    const forced=Math.max(0,size(of(first))+size(of(second))-size(authored.filter(i=>i.section===section)));
    // Whole items with exact part counts may force one more multi-question item.
    const slack=of(second).some(i=>i.questions.length>1)?5:0;
    const overlap=size(of(second).filter(i=>seen.has(i.id)));
    assert.ok(overlap<=forced+slack,`${section}: overlap ${overlap}, forced ${forced}`);
  }
  await submit(second.attempt_id);
  let result,before;
  for(let n=0;n<4&&!result?.novelty.low;n++){
    before=await rasch();
    result=await submit((await full()).attempt_id);
  }
  assert.ok(result.novelty.low&&result.novelty.new_share<0.7);
  assert.match(result.novelty.note_vi,/cao hơn thực tế/);
  assert.deepEqual(await rasch(),before,'low-novelty answers do not feed the predictor');
});

test('pace per part uses client item times, bounded by the server clock',async()=>{
  const t=await a.request('/tests','POST',{exam:'toeic',skill:'reading',mode:'mini'});
  server.db.prepare('UPDATE attempts SET deadline=deadline-600 WHERE id=?').run(t.attempt_id);
  const item=t.items.find(i=>i.section==='part5'),q=item.questions.length;
  const r=await submit(t.attempt_id,{answers:{},times:{[item.id]:45000*q,'not-in-test':1000}});
  assert.deepEqual(r.pacing.map(p=>[p.section,p.questions,p.seconds_per_question,p.target_seconds]),[['part5',q,45,30]]);
  const row=server.db.prepare('SELECT time_ms FROM answers WHERE attempt_id=? AND item_id=?').get(t.attempt_id,item.id);
  assert.equal(row.time_ms,45000);
  const report=await a.request('/metrics/pacing?exam=toeic');
  assert.equal(report.sections.find(p=>p.section==='part5').seconds_per_question,45);
  assert.ok(report.drills.some(d=>d.section==='part5'&&d.target_seconds===30));
  const greedy=await a.request('/tests','POST',{exam:'toeic',skill:'reading',mode:'mini'});
  const one=greedy.items.find(i=>i.section==='part5');
  server.db.prepare('UPDATE attempts SET deadline=deadline-10 WHERE id=?').run(greedy.attempt_id);
  const g=await submit(greedy.attempt_id,{answers:{},times:{[one.id]:3600000}});
  assert.ok(g.pacing[0].seconds_per_question<=12,'cannot claim more than the sitting lasted');
});
