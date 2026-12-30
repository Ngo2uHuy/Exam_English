const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
// HSK writing, translation and speaking grading (Đợt 3A): offline estimate on a 0-100 scale.
let server,a;
before(async()=>{
  server=await startServer();a=client(server.base);
  await a.request('/auth/register','POST',{username:'zhprod',password:'test-password-123'},201);
  await a.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
});
after(async()=>{await server?.stop();});
const submit=(task_id,text,extra={})=>a.request('/submissions','POST',{task_id,text,...extra});

test('w_sentence needs the given word and a single well-formed sentence',async()=>{
  const good=await submit('zh-w-sentence-01','这张照片很漂亮。',{duration_sec:60});
  const h=good.heuristic;
  assert.equal(h.estimated,true);assert.equal(h.scale,'hsk_0_100');assert.match(h.label_vi,/Ước tính/);
  assert.ok(h.point_estimate>=90,JSON.stringify(h));assert.equal(good.metrics.char_count,7);
  const bad=await submit('zh-w-sentence-01','我喜欢看书 book，今天很好。明天也好。');
  assert.ok(bad.heuristic.point_estimate<=50);
  const cats=bad.heuristic.errors.map(e=>e.category);
  for(const c of ['zh_missing_keyword','zh_latin','zh_multi_sentence'])assert.ok(cats.includes(c),cats.join());
  assert.ok(bad.heuristic.band_range.high<=100&&bad.heuristic.band_range.low>=0);
});

test('translation is scored by chrF against references and required terms',async()=>{
  const near=await submit('zh-t-written-01','我常常坐地铁去上班。');
  const far=await submit('zh-t-written-01','今天天气很好。');
  assert.ok(near.heuristic.point_estimate>=95,JSON.stringify(near.heuristic));
  assert.ok(far.heuristic.point_estimate<40);
  assert.ok(near.metrics.chrf>0.99);assert.match(near.heuristic.label_vi,/độ gần bản tham khảo/);
  assert.ok(far.heuristic.errors.some(e=>e.category==='zh_missing_term'));
  assert.ok(near.references.length>0,'references appear only with the result');
});

test('s_repeat compares the ASR text with the original sentence',async()=>{
  const exact=await submit('zh-hskk3-a-rep-4','我想喝一杯茶',{duration_sec:5});
  assert.equal(exact.heuristic.point_estimate,100);
  const part=await submit('zh-hskk3-a-rep-4','我想喝茶',{duration_sec:5});
  assert.ok(part.heuristic.point_estimate>0&&part.heuristic.point_estimate<80);
  assert.ok(part.metrics.read_aloud.diff.some(d=>d.op==='missing'));
  await submit('zh-hskk3-a-rep-4','我想喝一杯茶',{duration_sec:0}).then(()=>assert.fail(),e=>assert.match(String(e.message||e),/400|thời lượng/i));
});

test('free speaking and client_id replay work for zh',async()=>{
  const view=await submit('zh-hskk3-a-ans-1','我家有四口人，爸爸、妈妈、哥哥和我。因为爸爸工作很忙，所以周末我们常常一起吃饭。',{duration_sec:20});
  assert.equal(view.heuristic.scale,'hsk_0_100');assert.ok(view.metrics.chars_per_min>0);
  const body={task_id:'zh-w-sentence-01',text:'这张照片很漂亮。',client_id:'zh-prod-0001'};
  const first=await a.request('/submissions','POST',body);
  const again=await a.request('/submissions','POST',body);
  assert.equal(again.id,first.id);assert.equal(again.duplicate,true);
  const list=await a.request('/submissions');
  assert.equal(list.submissions.filter(s=>s.id===first.id).length,1);
});

