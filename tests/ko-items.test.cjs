const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {SECTIONS}=require('../scripts/ko/build_items.cjs');
const root=path.join(__dirname,'..'),dir=path.join(root,'content/ko/topik1');
const items=fs.readdirSync(dir).flatMap(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')).items);

test('build_items --check: JSON khớp file soạn và khuôn',()=>{
  const r=spawnSync(process.execPath,['scripts/ko/build_items.cjs','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
});

test('≥ 210 câu draft, đủ mọi section l1_/r1_, khoảng 27% dựng theo khuôn',()=>{
  assert.ok(items.length>=210);
  assert.equal(new Set(items.map(i=>i.id)).size,items.length);
  assert.deepEqual([...new Set(items.map(i=>i.section))].sort(),Object.keys(SECTIONS).filter(s=>/^[lr]1_/.test(s)).sort());
  assert.ok(items.every(i=>i.status==='draft'));
  const share=items.filter(i=>i.src.questions==='template').length/items.length;
  assert.ok(share>0.24&&share<0.30,String(share));
  for(const i of items.filter(i=>i.skill==='listening'))assert.ok(i.audio_script.length&&i.audio_script.every(l=>l.text&&l.voice==='ko-KR'),i.id);
  // Đáp án không được dồn vào một vị trí.
  const answers=items.flatMap(i=>i.questions.map(q=>q.answer));
  for(const label of '①②③④')assert.ok(answers.filter(a=>a===label).length>answers.length*0.15,label);
});

test('TOPIK II: ≥ 300 câu draft, đủ mọi section l2_/r2_, bài nghe dài 2 giọng, mỗi lượt ≤ 120 ký tự',{skip:fs.existsSync(path.join(root,'content/ko/topik2'))?false:'chưa có câu TOPIK II'},()=>{
  const upper=['listening','reading'].flatMap(d=>{const p=path.join(root,'content/ko/topik2',d);return fs.readdirSync(p).flatMap(f=>JSON.parse(fs.readFileSync(path.join(p,f),'utf8')).items);});
  assert.ok(upper.length>=300,String(upper.length));
  assert.equal(new Set(upper.map(i=>i.id)).size,upper.length);
  assert.deepEqual([...new Set(upper.map(i=>i.section))].sort(),Object.keys(SECTIONS).filter(s=>/^[lr]2_/.test(s)).sort());
  assert.ok(upper.every(i=>i.status==='draft'&&i.topik_level>=3&&i.topik_level<=4));
  for(const i of upper.filter(i=>i.skill==='listening'))assert.ok(i.audio_script.every(l=>l.text&&l.text.length<=120&&l.voice==='ko-KR'),i.id);
  for(const i of upper.filter(i=>['l2_pair','l2_lecture'].includes(i.section)))assert.equal(new Set(i.audio_script.map(l=>l.gender)).size,2,i.id);
});
