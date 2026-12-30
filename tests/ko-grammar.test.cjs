const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {startServer,client}=require('./real-server.cjs');
const root=path.join(__dirname,'..');
const files=[1,2].map(n=>JSON.parse(fs.readFileSync(path.join(root,`content/ko/grammar/topik${n}.json`),'utf8')));
const topics=files.flatMap(f=>f.grammar_topics),exercises=new Map(files.flatMap(f=>f.grammar_exercises).map(e=>[e.id,e]));
let server,ko;
before(async()=>{
  server=await startServer();ko=client(server.base);
  await ko.request('/auth/register','POST',{username:'kg_ko',password:'test-password-123'},201);
  await ko.request('/profile','PUT',{exam:'topik',target:2,daily_minutes:30});
});
after(async()=>{await server?.stop();});

test('build_grammar --check: JSON khớp file soạn',()=>{
  const r=spawnSync(process.execPath,['scripts/ko/build_grammar.cjs','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
});

test('45 + 45 mẫu cấp 1–2, mỗi mẫu ≥ 6 bài, toàn bộ draft',()=>{
  assert.deepEqual([1,2].map(n=>topics.filter(t=>t.topik===n).length),[45,45]);
  assert.equal(new Set(topics.map(t=>t.id)).size,90);
  for(const id of ['ko-g1-iga-eunneun','ko-g1-e-eseo'])assert.ok(topics.some(t=>t.id===id),id);
  for(const t of topics){
    assert.match(t.rule_vi,/Cấu trúc:[\s\S]*Ý nghĩa:[\s\S]*Cách dùng:[\s\S]*Lỗi hay gặp của người Việt:[\s\S]*Ví dụ:/);
    const mine=[...exercises.values()].filter(e=>e.topic_id===t.id);
    assert.deepEqual(['choose','build','fix'].map(k=>mine.filter(e=>e.kind===k).length),[3,2,1],t.id);
  }
  assert.ok([...topics,...exercises.values()].every(x=>x.status==='draft'&&x.lang!=='en'));
  for(const e of exercises.values())if(e.kind==='fix')assert.ok(!e.prompt.includes(e.answers[0]),`${e.id}: câu "sai" trùng đáp án`);
});

test('hub lọc theo ko, chấm bỏ qua NFD và dấu câu nhưng giữ cách chữ',async()=>{
  const hub=await ko.request('/grammar');
  assert.equal(hub.lang,'ko');assert.equal(hub.topics.length,90);assert.equal(hub.total,540);
  let s=await ko.request('/grammar/sessions','POST',{mode:'mix',lang:'ko'});
  while(s.question){
    const e=exercises.get(s.question.id),q=s.question;
    let answer=e.answers[0];
    if(q.kind==='build'){const used=new Set();answer=e.tokens.map(tok=>{const i=q.tokens.findIndex((x,k)=>x===tok&&!used.has(k));used.add(i);return i;});}
    else if(q.kind==='fix')answer=answer.normalize('NFD').replace(/[.?!]$/,'');
    const r=await ko.request(`/grammar/sessions/${s.id}/answer`,'POST',{turn:s.turn,answer});
    assert.equal(r.correct,true,e.id);s=r.next;
  }
  const fix=await ko.request('/grammar/sessions','POST',{mode:'fix',topic_id:'ko-g1-e-eseo'});
  const wrong=await ko.request(`/grammar/sessions/${fix.id}/answer`,'POST',{turn:fix.turn,answer:exercises.get(fix.question.id).answers[0].replace(/ /g,'')});
  assert.equal(wrong.correct,false);
});
