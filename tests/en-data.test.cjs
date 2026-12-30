const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const json=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8').replace(/^\uFEFF/,''));
const run=(s,a)=>spawnSync(process.execPath,[`scripts/en/${s}.cjs`,...a],{cwd:root,encoding:'utf8'});
const LISTS=['ngsl','tsl','bsl'];

test('build_lexicon --check và import_level --check (chạy được khi offline)',()=>{
  for(const s of ['build_lexicon','import_level']){const r=run(s,['--check']);assert.equal(r.status,0,r.stderr+r.stdout);}
});

test('NGSL/TSL/BSL: chỉ từ chưa có trong kho, không trùng giữa các danh sách, có src và draft',()=>{
  const app=new Set(json('content/englishmomo/course_words.json').course_words.map(w=>w.term.toLowerCase()));
  const seen=new Set();
  for(const id of LISTS){
    const f=json(`content/wordlists/${id}.json`);
    assert.ok(/CC BY-SA/.test(f.source),id);
    assert.deepEqual(f.courses.map(c=>[c.id,c.lang]),[[id,'en']]);
    const lessons=new Set(f.course_lessons.map(l=>l.id));
    assert.ok(f.course_words.length>100,id);
    for(const w of f.course_words){
      assert.ok(!seen.has(w.term)&&!app.has(w.term),`trùng ${w.term}`);seen.add(w.term);
      assert.equal(w.id,`en:${w.term}`);assert.ok(lessons.has(w.lesson_id),w.id);
      assert.equal(w.status,'draft');assert.equal(w.src.term,id);
      assert.ok(w.meaning_vi&&w.src.meaning_vi&&w.part_of_speech&&w.src.part_of_speech,w.id);
      if(w.example_en)assert.ok(/^tatoeba-eng:\d+$/.test(w.src.example_en),w.id);
      if(w.example_vi)assert.ok(w.example_en&&/^tatoeba-vie:\d+$/.test(w.src.example_vi),w.id);
      if(w.ipa)assert.ok(/^\/[^/]+\/$/.test(w.ipa)&&w.src.ipa,w.id);
    }
  }
});
