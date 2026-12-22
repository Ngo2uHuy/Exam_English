const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const load=file=>JSON.parse(fs.readFileSync(path.join(root,'content',file),'utf8'));

test('all picture prompts have real images and retain their exam bank quotas',()=>{
  const p1=load('toeic/listening/part1.json').items;
  const writing=load('toeic/writing/tasks_a.json').tasks.filter(t=>t.section==='w_picture');
  const speaking=load('toeic/speaking/tasks_a.json').tasks.filter(t=>t.section==='s_describe_picture');
  const charts=load('ielts/writing/task1.json').tasks;
  assert.deepEqual([p1.length,writing.length,speaking.length,charts.length],[12,15,8,7]);
  const referenced=new Set();
  for(const task of [...p1,...writing,...speaking,...charts]){
    assert.match(task.image,/^[a-z0-9_-]+\.png$/);
    referenced.add(task.image);
    const png=fs.readFileSync(path.join(root,'content','assets',task.image));
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a',task.image);
    assert.ok(png.readUInt32BE(16)>=1000 && png.readUInt32BE(20)>=700,task.image);
    if(task.samples)assert.ok(task.samples.every(s=>s.text.trim().length>10));
  }
  assert.equal(referenced.size,19);
  assert.equal(new Set(p1.map(i=>i.image)).size,12);
  assert.equal(new Set(charts.map(i=>i.image)).size,7);
  for(const task of writing){assert.equal(task.keywords.length,2);assert.equal(task.samples.length,2);}
});
