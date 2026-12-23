const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
const dir=path.join(__dirname,'..','content','zh','grammar');
const files=[1,2,3].map(n=>JSON.parse(fs.readFileSync(path.join(dir,`hsk${n}.json`),'utf8')));
const topics=files.flatMap(f=>f.grammar_topics),exercises=new Map(files.flatMap(f=>f.grammar_exercises).map(e=>[e.id,e]));
let server,zh,en;
before(async()=>{
  server=await startServer();zh=client(server.base);en=client(server.base);
  await zh.request('/auth/register','POST',{username:'zg_zh',password:'test-password-123'},201);
  await en.request('/auth/register','POST',{username:'zg_en',password:'test-password-123'},201);
  await zh.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
});
after(async()=>{await server?.stop();});
const answerFor=(q,e,variant)=>{
  if(q.kind==='choose')return e.answers[0];
  if(q.kind==='build'){const used=new Set();return e.tokens.map(tok=>{const i=q.tokens.findIndex((x,k)=>x===tok&&!used.has(k));used.add(i);return i;});}
  return variant(e.answers[0]);
};

test('40 HSK1-3 grammar points with 5 exercises each, 2 choose + 2 build + 1 fix',()=>{
  assert.equal(topics.length,40);assert.equal(exercises.size,200);
  assert.deepEqual([1,2,3].map(h=>topics.filter(t=>t.hsk===h).length),[14,14,12]);
  for(const t of topics){
    assert.equal(t.lang,'zh');assert.match(t.rule_vi,/Cấu trúc:[\s\S]*Ý nghĩa:[\s\S]*Cách dùng:[\s\S]*Lỗi hay gặp của người Việt:[\s\S]*Ví dụ:/);
    const mine=[...exercises.values()].filter(e=>e.topic_id===t.id);
    assert.deepEqual(['choose','build','fix'].map(k=>mine.filter(e=>e.kind===k).length),[2,2,1],t.id);
  }
});

test('zh grammar hub is scoped by language and graded in simplified Han ignoring spaces and punctuation',async()=>{
  const hub=await zh.request('/grammar?lang=zh');
  assert.equal(hub.lang,'zh');assert.equal(hub.topics.length,40);assert.equal(hub.total,200);
  assert.ok(hub.topics.every(t=>t.topic.lang==='zh'&&t.topic.hsk>=1&&t.topic.hsk<=3));
  assert.equal((await zh.request('/grammar')).lang,'zh','active HSK profile defaults to zh');
  assert.equal((await en.request('/grammar')).lang,'en');
  const variants=[s=>s,s=>s.replace(/[。？！]$/,''),s=>s.split('').join(' '),s=>s.replace(/，/g,',').replace(/？/g,'?')];
  let s=await zh.request('/grammar/sessions','POST',{mode:'mix',lang:'zh'}),turns=0;
  assert.equal(s.total,8);
  while(s.question){
    const e=exercises.get(s.question.id);assert.ok(e&&e.id.startsWith('zh-h'));
    const r=await zh.request(`/grammar/sessions/${s.id}/answer`,'POST',{turn:s.turn,answer:answerFor(s.question,e,variants[turns%variants.length])});
    assert.equal(r.correct,true,`${e.id} ${e.kind}`);s=r.next;turns++;
  }
  assert.equal(turns,8);
  const fix=await zh.request('/grammar/sessions','POST',{mode:'fix',topic_id:'zh-h1-shi'});
  const e=exercises.get(fix.question.id);
  const wrong=await zh.request(`/grammar/sessions/${fix.id}/answer`,'POST',{turn:fix.turn,answer:e.prompt.match(/： ?(.+?)（/)?.[1]||'x'});
  assert.equal(wrong.correct,false);assert.equal(wrong.repeated,true);
  const trad=await zh.request('/grammar/sessions','POST',{mode:'fix',topic_id:'zh-h1-zai-place'});
  const te=exercises.get(trad.question.id),t2=await zh.request(`/grammar/sessions/${trad.id}/answer`,'POST',{turn:trad.turn,answer:te.answers[0].replace('学','學').replace('饭馆','飯館')});
  assert.equal(t2.correct,true,'traditional answer is accepted');
});
