const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const json=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8'));
const {parseFuri,allKana,isHan}=require('../scripts/ja/lib.cjs');
const n5=json('content/ja/vocab/n5.json'),n4=json('content/ja/vocab/n4.json');
const kj=json('content/ja/kanji/kanji.json'),kc=json('content/ja/kanji/courses.json');
const words=[...n5.course_words,...n4.course_words];
const POS=new Set(['n','pron','num','ctr','v1','v5','vs','vk','v-irr','adj-i','adj-na','adv','prt','conj','interj','exp','pref','suf','aux','adj-pn']);
const run=(s,a)=>spawnSync(process.execPath,[`scripts/ja/${s}.cjs`,...a],{cwd:root,encoding:'utf8'});

test('nguồn và bảng trích khớp (chạy được khi offline)',()=>{
  const r=run('extract_sources',['--check']);assert.equal(r.status,0,r.stderr+r.stdout);
  const m=json('scripts/ja/sources.json');
  for(const f of m.files){assert.match(f.sha256,/^[0-9a-f]{64}$/,f.id);assert.match(f.url,/^https:\/\//);assert.ok(f.license,f.id)}
  assert.ok(m.files.some(f=>/CC BY/.test(f.license)&&/Waller/.test(f.license)));
  assert.ok(m.files.some(f=>/Unicode/.test(f.license)&&/Unihan/.test(f.url)));
  const s=JSON.stringify(m).toLowerCase();
  for(const bad of ['jmdict','kanjidic','kanjivg'])assert.ok(!s.includes(bad),`không đóng gói ${bad}`);
});

test('build_lexicon --check: sinh lại ra đúng byte như file trong repo',()=>{
  const r=run('build_lexicon',['--check']);assert.equal(r.status,0,r.stderr+r.stdout);
});

test('ghi công nguồn trong file dữ liệu và resources',()=>{
  for(const d of [n5,n4,kj])assert.ok(/Waller/.test(d.source)&&/CC BY/.test(d.source));
  assert.ok(/Unihan/.test(kj.source));
  const ids=json('content/ja/resources.json').resources.map(r=>r.id);
  assert.ok(ids.includes('web-ja-jlpt-waller')&&ids.includes('web-ja-unihan'));
  assert.ok(/Jonathan Waller/.test(fs.readFileSync(path.join(root,'README.md'),'utf8')));
});

test('khoá học, bài học và số lượng',()=>{
  assert.ok(n5.course_words.length>=650&&n5.course_words.length<=700,`N5 ${n5.course_words.length}`);
  assert.ok(n4.course_words.length>=600,`N4 ${n4.course_words.length}`);
  assert.ok(words.length>=1280&&words.length<=1360,`tổng ${words.length}`);
  for(const [v,id] of [[n5,'jlpt-n5'],[n4,'jlpt-n4']]){
    assert.equal(v.courses.length,1);assert.equal(v.courses[0].id,id);assert.equal(v.courses[0].lang,'ja');
    const ids=new Set(v.course_lessons.map(l=>l.id));
    for(const l of v.course_lessons){
      const n=v.course_words.filter(w=>w.lesson_id===l.id).length;
      assert.ok(n>=10&&n<=20,`${l.id} có ${n} từ`);assert.equal(l.course_id,id);assert.ok(l.title&&l.emoji);
    }
    for(const w of v.course_words)assert.ok(ids.has(w.lesson_id),w.id);
  }
});

test('mỗi từ đủ trường, không trùng',()=>{
  const ids=new Set(),keys=new Set();
  for(const w of words){
    const j=w.ja;
    assert.ok(w.term&&w.meaning_vi&&j,w.id);
    assert.ok(allKana(j.kana),`${w.id} kana`);
    assert.ok([4,5].includes(j.jlpt),w.id);
    assert.ok(Array.isArray(j.pos)&&j.pos.length&&j.pos.every(p=>POS.has(p)),`${w.id} pos ${j.pos}`);
    assert.ok(['reviewed','draft'].includes(j.status),w.id);
    assert.equal(j.examples.length>=1,true,w.id);
    if([...w.term].some(isHan))assert.ok(j.hanviet,`${w.id} thiếu Hán Việt`);
    assert.ok(!ids.has(w.id),`trùng id ${w.id}`);ids.add(w.id);
    const k=`${w.term}|${j.kana}`;assert.ok(!keys.has(k),`trùng ${k}`);keys.add(k);
  }
});

test('N5, N4 reviewed (rà bằng AI)',()=>{
  assert.ok(n5.course_words.every(w=>w.ja.status==='reviewed'));
  assert.ok(n4.course_words.every(w=>w.ja.status==='reviewed'));
});

test('furigana parse được, khớp ví dụ và chứa từ',()=>{
  for(const w of words){
    const {term,ja:j}=w;
    for(const e of j.examples){
      const p=parseFuri(e.furigana);
      assert.deepEqual(p.errors,[],`${w.id}: ${e.furigana}`);
      assert.equal(p.plain,e.ja,`${w.id} plain`);
      assert.ok(e.vi&&e.vi.length>3,w.id);
      const conj=j.pos.some(x=>['v1','v5','vs','vk','v-irr','adj-i'].includes(x));
      const kanaStem=conj?j.kana.slice(0,-1):j.kana;
      const termStem=conj?term.slice(0,-1):term;
      const kanaOk=p.reading.includes(kanaStem.normalize())||p.reading.includes(termStem);
      const termOk=e.ja.includes(termStem)||(j.alt||[]).some(a=>e.ja.includes(conj?a.slice(0,-1):a));
      assert.ok(kanaOk||termOk,`${w.id}: ví dụ không chứa từ: ${e.ja}`);
      assert.ok(!/[ -]\s*$/.test(e.ja));
    }
  }
});

test('trans/pair đối xứng',()=>{
  const by=new Map(words.map(w=>[w.id,w]));
  for(const w of words)if(w.ja.pair){
    const o=by.get(w.ja.pair);assert.ok(o,`${w.id} pair ${w.ja.pair}`);assert.equal(o.ja.pair,w.id,`${w.id} pair không đối xứng`);
  }
});

test('kanji: đủ trường, khớp khoá kanji',()=>{
  const ks=kj.ja_kanji;
  const waller=new Set(fs.readFileSync(path.join(root,'scripts/ja/data/waller_kanji.tsv'),'utf8').split('\n').filter(l=>l&&l[0]!=='#').map(l=>l.split('\t')[1]));
  assert.ok(waller.size>=240&&waller.size<=300,`waller ${waller.size}`);
  assert.ok(ks.length>=700&&ks.length<=800,`kanji ${ks.length}`);
  // Mọi kanji trong từ N5-N4 đều có thẻ; chữ ngoài danh sách Waller là draft và lấy cấp thấp nhất của từ dùng chữ.
  const inVocab=new Map();
  for(const w of words)for(const c of w.term)if(isHan(c)&&c!=='々')inVocab.set(c,Math.max(inVocab.get(c)||0,w.ja.jlpt));
  const table=new Set(ks.map(k=>k.char));
  assert.deepEqual([...inVocab.keys()].filter(c=>!table.has(c)),[]);
  assert.equal(new Set(ks.map(k=>k.char)).size,ks.length);
  for(const k of ks){
    assert.equal([...k.char].length,1);assert.ok(isHan(k.char));
    assert.ok([4,5].includes(k.jlpt));assert.ok(k.strokes>=1&&k.strokes<=30,k.char);
    assert.ok(k.radical>=1&&k.radical<=214&&k.radical_vi,k.char);
    assert.ok(k.on.length+k.kun.length>0,k.char);
    assert.ok(k.on.every(x=>/^[ァ-ヶー]+$/.test(x)),`${k.char} on`);
    assert.ok(k.kun.every(x=>/^[ぁ-ゟー.]+$/.test(x)),`${k.char} kun`);
    assert.ok(k.hanviet&&k.meaning_vi,k.char);
    if(waller.has(k.char))assert.equal(k.status,'reviewed',k.char);
    else{assert.ok(['draft','reviewed'].includes(k.status),k.char);assert.equal(k.jlpt,inVocab.get(k.char),k.char)}
  }
  const ids=new Set(kc.course_words.map(w=>w.id));
  assert.deepEqual([...ids].sort(),ks.filter(k=>waller.has(k.char)).map(k=>`jak:${k.char}`).sort());
  assert.deepEqual(kc.courses.map(c=>c.id).sort(),['jlpt-kanji-n4','jlpt-kanji-n5']);
  for(const l of kc.course_lessons){const n=kc.course_words.filter(w=>w.lesson_id===l.id).length;assert.ok(n>=1&&n<=25,l.id)}
});

test('kanji mẫu: 日 và 楽',()=>{
  const by=new Map(kj.ja_kanji.map(k=>[k.char,k]));
  assert.equal(by.get('日').strokes,4);assert.ok(by.get('日').on.includes('ニチ'));
  assert.ok(by.get('楽').on.includes('ガク')&&by.get('楽').on.includes('ラク'));
});

test('N3 nhập từ nguồn: trường, src, draft; kanji mới ở file riêng; import --check',()=>{
  const r=run('import_level',['--level','3','--check']);assert.equal(r.status,0,r.stderr+r.stdout);
  const v=json('content/ja/vocab/n3.json'),nk=json('content/ja/kanji/kanji_n3.json'),nc=json('content/ja/kanji/courses_n3.json');
  assert.ok(/CC BY-SA/.test(v.source)&&/CC BY-SA/.test(nk.source));
  const ids=new Set(words.map(w=>w.id));
  for(const w of v.course_words){
    assert.ok(!ids.has(w.id),`trùng ${w.id}`);ids.add(w.id);
    assert.equal(w.ja.jlpt,3);assert.equal(w.ja.status,'draft');
    assert.ok(w.meaning_vi&&w.src.meaning_vi&&w.src['ja.kana']&&allKana(w.ja.kana),w.id);
    assert.ok(w.ja.pos.length&&w.ja.pos.every(p=>POS.has(p)),w.id);
    for(const x of w.ja.examples||[]){const f=parseFuri(x.furigana);assert.ok(!f.errors.length&&f.plain===x.ja&&x.vi&&x.vi_src,w.id);}
  }
  const table=new Set(kj.ja_kanji.map(k=>k.char));
  for(const k of nk.ja_kanji){
    assert.ok(!table.has(k.char)&&isHan(k.char),k.char);table.add(k.char);
    assert.equal(k.jlpt,3);assert.equal(k.status,'draft');
    assert.ok(k.hanviet&&k.meaning_vi&&k.src.meaning_vi.endsWith('~ai'),k.char);
    assert.ok(k.on.every(o=>/^[\u30a1-\u30fc]+$/.test(o)),k.char);
  }
  assert.deepEqual(nc.courses.map(c=>c.id),['jlpt-kanji-n3']);
  for(const w of nc.course_words)assert.ok(table.has(w.term),w.term);
});

test('N2 nhập từ nguồn: đủ kanji, không lặp từ cấp dưới, dịch AI là draft; import --check',()=>{
  const r=run('import_level',['--level','2','--check']);assert.equal(r.status,0,r.stderr+r.stdout);
  const v=json('content/ja/vocab/n2.json'),nk=json('content/ja/kanji/kanji_n2.json'),nc=json('content/ja/kanji/courses_n2.json');
  const lower=new Set([...words,...json('content/ja/vocab/n3.json').course_words].map(w=>w.id));
  assert.ok(v.course_words.length>1700);
  for(const w of v.course_words){
    assert.ok(!lower.has(w.id),`trùng ${w.id}`);
    assert.equal(w.ja.jlpt,2);assert.equal(w.ja.status,'draft');
    assert.ok(w.meaning_vi&&w.src.meaning_vi&&allKana(w.ja.kana),w.id);
    for(const x of w.ja.examples||[]){const f=parseFuri(x.furigana);assert.ok(!f.errors.length&&f.plain===x.ja&&x.vi&&x.vi_src,w.id);}
  }
  for(const k of nk.ja_kanji)assert.ok(k.jlpt===2&&k.status==='draft'&&k.hanviet&&k.meaning_vi,k.char);
  assert.deepEqual(nc.courses.map(c=>c.id),['jlpt-kanji-n2']);
  assert.equal(nc.course_words.length,367);
});
