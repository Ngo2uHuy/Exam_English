const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const json=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8'));
const lib=require('../scripts/ko/lib.cjs');
const {shortfalls}=require('../scripts/ko/coverage.cjs');
const run=(s,a,env={})=>spawnSync(process.execPath,[`scripts/ko/${s}.cjs`,...a],{cwd:root,encoding:'utf8',env:{...process.env,...env}});
const vocab=[1,2].map(n=>json(`content/ko/vocab/topik${n}.json`)),words=vocab.flatMap(v=>v.course_words);
// Máy không có local/sources thì bỏ qua các ca cần sinh lại từ bản thô.
const offline=fs.existsSync(path.join(root,'local/sources/manifest.json'))?false:'không có local/sources';

test('manifest giả: thiếu file, sha256 lệch và thiếu nguồn đều báo lệnh collect',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ko-src-'));
  try{
    fs.mkdirSync(path.join(dir,'ko/krdict'),{recursive:true});
    fs.writeFileSync(path.join(dir,'ko/krdict/001.xml'),'<x/>');
    const manifest=sha=>fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({sources:{krdict:{lang:'ko',files:[{file:'001.xml',sha256:sha}]}}}));
    manifest(crypto.createHash('sha256').update('<x/>').digest('hex'));
    assert.equal(lib.requireSource('krdict',dir).files.length,1);
    manifest('0'.repeat(64));
    assert.throws(()=>lib.requireSource('krdict',dir),e=>e.code===2&&/sha256 lệch/.test(e.message)&&/--only krdict/.test(e.message));
    assert.throws(()=>lib.requireSource('unihan',dir),/--only unihan/);
    const r=run('build_lexicon',['--check'],{KO_SOURCES_DIR:dir});
    assert.equal(r.status,2,r.stderr+r.stdout);assert.match(r.stderr,/collect\.cjs --only krdict/);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('parser LMF trên XML mẫu nhỏ',()=>{
  const [e]=lib.parseLmf(`<LexicalEntry att="id" val="7">
    <feat att="homonym_number" val="2" /><feat att="lexicalUnit" val="단어" /><feat att="partOfSpeech" val="동사" />
    <Lemma><feat att="writtenForm" val="돕다" /></Lemma>
    <WordForm><feat att="type" val="발음" /><feat att="pronunciation" val="돕ː따" /></WordForm>
    <WordForm><feat att="type" val="활용" /><feat att="writtenForm" val="도와" /></WordForm>
    <feat att="vocabularyLevel" val="초급" /><feat att="origin" val="&lt;hanja&gt;1_1&lt;/hanja&gt;" />
    <Sense att="id" val="1"><SenseExample><feat att="type" val="대화" /><feat att="example" val="가?" /><feat att="example" val="네." /></SenseExample>
      <Equivalent><feat att="language" val="영어" /><feat att="lemma" val="help" /></Equivalent>
      <Equivalent><feat att="language" val="베트남어" /><feat att="lemma" val="giúp " /></Equivalent></Sense>
  </LexicalEntry>`);
  assert.deepEqual([e.id,e.hom,e.term,e.pos,e.level,e.pron,e.forms],[7,2,'돕다','동사','초급','돕따',['도와']]);
  assert.deepEqual(e.senses,[{vi:'giúp',ex:[{type:'대화',text:'가? 네.'}]}]);
  assert.equal(lib.cleanOrigin(e.origin),'');
  assert.equal(lib.irregular('돕다',e.forms),'ㅂ');
});

test('căn chữ Hán, 두음법칙, bất quy tắc',()=>{
  assert.deepEqual(lib.alignHanja('가루약','가루藥'),[{ch:'藥',syl:'약'}]);
  assert.deepEqual(lib.alignHanja('공항버스','空港bus').map(x=>x.syl),['공','항']);
  assert.ok(lib.readingMatches('리','이')&&lib.readingMatches('녀','여')&&lib.readingMatches('로','노'));
  assert.ok(!lib.readingMatches('학','악'));
  for(const [t,f,c] of [['듣다',['들어'],'ㄷ'],['낫다',['나아'],'ㅅ'],['빨갛다',['빨개'],'ㅎ'],['모르다',['몰라'],'르'],['좋다',['좋아'],null],['받다',['받아'],null],['좁다',['좁아'],null]])
    assert.equal(lib.irregular(t,f),c,t);
});

test('tra Hán Việt: chữ đa âm, bảng dự án qua biến thể, Unihan, Wiktionary',()=>{
  const t=lib.hanvietTables(new Map([['豫',['dự']]]));
  const uni=new Map([['學',{variants:['学'],vn:''}],['甲',{variants:[],vn:'giáp'}]]);
  assert.deepEqual(lib.hanvietOf('樂','락',t,uni),{hv:'lạc',src:'ai'});
  assert.equal(lib.hanvietOf('學','학',t,uni).src,'self');
  assert.equal(lib.hanvietOf('淸','청',t,uni).hv,'thanh');
  assert.equal(lib.hanvietOf('\u{2A6A5}','가',t,uni),null);
});

test('ngưỡng độ phủ: dưới sàn thì báo, rule chỉ tính cho pron',()=>{
  const rows=[{level:1,n:10,fields:{pron:{source:90,rule:10},meaning_vi:{source:90,rule:10},hanviet:{source:89}}}];
  assert.deepEqual(shortfalls(rows),['cấp 1 meaning_vi: 90% < 95%','cấp 1 hanviet: 89% < 93%']);
  assert.equal(shortfalls(rows,{hanviet:86}).length,1);
});

test('coverage --check: sinh lại đúng byte và đạt sàn',{skip:offline},()=>{
  const r=run('coverage',['--check']);assert.equal(r.status,0,r.stderr+r.stdout);
});

test('cấp 1-2 đủ trường bắt buộc, AI thì draft',()=>{
  assert.equal(vocab[0].course_words.length,735);assert.equal(words.length,2501);
  assert.equal(new Set(words.map(w=>w.id)).size,words.length);
  for(const [i,v] of vocab.entries()){
    assert.equal(v.courses[0].id,`topik-${i+1}`);assert.equal(v.courses[0].lang,'ko');
    assert.match(v.source,/CC BY-SA 2\.0 KR/);
    const ids=new Set(v.course_lessons.map(l=>l.id));
    for(const w of v.course_words)assert.ok(ids.has(w.lesson_id)&&w.ko.topik===i+1,w.id);
  }
  for(const w of words){
    const k=w.ko;
    assert.ok(w.term&&w.meaning_vi&&k.pos&&k.examples.length&&k.krdict_id,w.id);
    const ai=Object.values(k.src).includes('ai');
    assert.ok(!ai||k.status==='draft',w.id);
  }
});

test('cấp 3-4: đủ 1.655 + 2.200 từ, không trùng id cấp 1-2, Hán Việt ≥ 90%',()=>{
  const upper=[3,4].map(n=>json(`content/ko/vocab/topik${n}.json`).course_words);
  assert.deepEqual(upper.map(w=>w.length),[1655,2200]);
  const all=words.concat(...upper);
  assert.equal(new Set(all.map(w=>w.id)).size,all.length);
  for(const [i,list] of upper.entries()){
    assert.ok(list.every(w=>w.ko.topik===i+3&&w.meaning_vi&&w.ko.examples.length&&(!Object.values(w.ko.src).includes('ai')||w.ko.status==='draft')));
    const han=list.filter(w=>w.ko.hanja);
    assert.ok(han.filter(w=>w.ko.hanviet&&w.ko.src.hanviet!=='ai').length>=han.length*0.9,`cấp ${i+3}`);
  }
});

test('ghi công: attribution, resources, README',()=>{
  const ids=json('content/ko/attribution.json').ko_attribution.map(a=>a.id);
  for(const id of ['krdict','libhangul-hanja','unihan'])assert.ok(ids.includes(id),id);
  assert.ok(json('content/ko/resources.json').resources.some(r=>/CC BY-SA 2\.0 KR/.test(r.license_note_vi)));
  assert.match(fs.readFileSync(path.join(root,'README.md'),'utf8'),/## Nguồn dữ liệu tiếng Hàn/);
});
