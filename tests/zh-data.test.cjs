const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const json=f=>JSON.parse(read(f));
const isHan=c=>/\p{Script=Han}/u.test(c);
const POS=new Set(['n','v','adj','adv','pron','num','mw','prep','conj','part','interj','onom','aux','phrase','idiom']);
const syl=new Set(read('scripts/zh/data/syllables.txt').split('\n').filter(l=>l&&l[0]!=='#'));
const strip=s=>[...s.normalize('NFC').toLowerCase()].map(c=>({'ā':'a','á':'a','ǎ':'a','à':'a','ē':'e','é':'e','ě':'e','è':'e','ī':'i','í':'i','ǐ':'i','ì':'i','ō':'o','ó':'o','ǒ':'o','ò':'o','ū':'u','ú':'u','ǔ':'u','ù':'u','ǖ':'ü','ǘ':'ü','ǚ':'ü','ǜ':'ü'}[c]||c)).join('');
// Có tách được chuỗi pinyin (không khoảng trắng) thành đúng n âm tiết hợp lệ không; dấu ' là ranh giới bắt buộc.
function canSplit(py,n){
  const parts=py.normalize('NFC').toLowerCase().split(/['’]/);
  const ok=new Map();
  const count=s=>{ // tập số âm tiết khả dĩ của một đoạn
    if(ok.has(s))return ok.get(s);
    const res=new Set();
    if(s==='')res.add(0);
    for(let l=1;l<=6&&l<=s.length;l++){const h=s.slice(0,l);if(syl.has(strip(h))||h==='r'){for(const k of count(s.slice(l)))res.add(k+1)}}
    ok.set(s,res);return res;
  };
  let sums=new Set([0]);
  for(const p of parts){const c=count(p);const next=new Set();for(const a of sums)for(const b of c)next.add(a+b);sums=next}
  return sums.has(n);
}
const hanCount=s=>[...s].filter(isHan).length;
const vocab=[1,2,3].map(n=>json(`content/zh/vocab/hsk${n}.json`));
const words=vocab.flatMap(v=>v.course_words);

test('nguồn và bảng trích khớp (chạy được khi offline)',()=>{
  const r=spawnSync(process.execPath,['scripts/zh/extract_sources.cjs','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr+r.stdout);
  const m=json('scripts/zh/sources.json');
  for(const f of m.files){assert.match(f.sha256,/^[0-9a-f]{64}$/,f.id);assert.match(f.url,/^https:\/\//);assert.ok(f.license,f.id)}
  assert.ok(m.files.some(f=>/MIT/.test(f.license)&&/ivankra/.test(f.url)));
  assert.ok(m.files.some(f=>/MIT/.test(f.license)&&/harukicoder/.test(f.url)));
  assert.ok(!JSON.stringify(m).toLowerCase().includes('cedict'),'không đóng gói CC-CEDICT');
});

test('build_lexicon --check: sinh lại ra đúng byte như file trong repo',()=>{
  const r=spawnSync(process.execPath,['scripts/zh/build_lexicon.cjs','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr+r.stdout);
});

test('khoá học, bài học và số lượng',()=>{
  assert.deepEqual(vocab.map(v=>v.course_words.length),[300,200,500]);
  for(const [i,v] of vocab.entries()){
    assert.equal(v.courses.length,1);assert.equal(v.courses[0].lang,'zh');assert.equal(v.courses[0].id,`hsk${i+1}`);
    assert.ok(/MIT/.test(v.source)&&/ivankra/.test(v.source)&&/harukicoder/.test(v.source),'ghi công nguồn');
    const lessonIds=new Set(v.course_lessons.map(l=>l.id));
    for(const l of v.course_lessons){
      const n=v.course_words.filter(w=>w.lesson_id===l.id).length;
      assert.ok(n>=10&&n<=20,`${l.id} có ${n} từ`);
      assert.equal(l.course_id,v.courses[0].id);assert.ok(l.title&&l.emoji);
    }
    for(const w of v.course_words)assert.ok(lessonIds.has(w.lesson_id),w.id);
  }
});

test('trường bắt buộc, id, từ loại, không trùng',()=>{
  const ids=new Set(),pairs=new Set();
  for(const w of words){
    assert.ok(!ids.has(w.id),`trùng id ${w.id}`);ids.add(w.id);
    assert.ok(w.id.startsWith(`zh:${w.term}:`),w.id);
    assert.ok([...w.term].some(isHan),w.term);
    assert.ok(w.meaning_vi.trim().length>0,w.id);
    const z=w.zh;
    assert.ok(z.pinyin&&z.hanviet,w.id);
    assert.ok(z.hsk>=1&&z.hsk<=3,w.id);
    if(z.hsk2021!==undefined)assert.ok(z.hsk2021>=1&&z.hsk2021<=7,w.id);
    assert.ok(z.pos.length>0&&z.pos.every(p=>POS.has(p)),w.id);
    assert.ok(['draft','reviewed'].includes(z.status),w.id);
    assert.equal(z.examples.length>=1,true,`${w.id} thiếu ví dụ`);
    const key=w.term+'|'+z.pinyin;
    if(pairs.has(key))assert.ok(w.id.includes('#'),`trùng (term,pinyin) không có #n: ${w.id}`);
    pairs.add(key);
    if(w.id.includes('#'))assert.ok(ids.has(w.id.replace(/#\d+$/,'')),`${w.id} thiếu bản gốc`);
  }
  assert.equal(words.length,1000);
  const reviewed12=words.filter(w=>w.zh.hsk<=2&&w.zh.status==='reviewed').length;
  assert.ok(reviewed12>=500,`chỉ ${reviewed12} từ HSK1-2 reviewed`);
});

test('pinyin hợp lệ, số âm tiết khớp số chữ (trừ 儿 hóa), Hán Việt và phồn thể cùng độ dài',()=>{
  for(const w of words){
    const z=w.zh,n=hanCount(w.term);
    assert.ok(canSplit(z.pinyin,n),`${w.id}: pinyin ${z.pinyin} không tách được thành ${n} âm tiết`);
    assert.equal(z.hanviet.trim().split(/\s+/).length,n,`${w.id}: số âm Hán Việt`);
    if(z.trad)assert.equal([...z.trad].length,[...w.term].length,`${w.id}: phồn thể`);
    assert.ok(/^[\p{L}\u0300-\u036f' ]+$/u.test(z.pinyin),w.id);
    assert.ok(!/\d/.test(z.pinyin),w.id);
    const idPy=w.id.slice(`zh:${w.term}:`.length).replace(/#\d+$/,'');
    assert.match(idPy,/^([a-zü]+[1-5])+$/,w.id);
    assert.equal(idPy.replace(/[1-5]/g,'').replace(/ü/g,'ü'),strip(z.pinyin.replace(/['’]/g,'')),`${w.id}: id lệch pinyin`);
  }
});

test('ví dụ chứa từ, pinyin ví dụ khớp số chữ, có bản dịch',()=>{
  for(const w of words){
    for(const e of w.zh.examples){
      assert.ok(e.zh.includes(w.term),`${w.id}: ví dụ không chứa từ`);
      assert.ok(e.vi.trim().length>3,w.id);
      const py=e.pinyin.replace(/[,.?!;:，。？！；：、]/g,' ').trim();
      const toks=py.split(/\s+/).filter(Boolean);
      let total=new Set([0]);
      for(const t of toks){
        const next=new Set();
        for(let n=1;n<=40;n++)if(canSplit(t,n))for(const a of total)next.add(a+n);
        total=next;assert.ok(total.size>0,`${w.id}: âm tiết lạ trong "${t}"`);
      }
      assert.ok(total.has(hanCount(e.zh)),`${w.id}: "${e.zh}" ${hanCount(e.zh)} chữ, pinyin "${e.pinyin}"`);
    }
  }
});

test('bảng chữ: đủ chữ của HSK1-3, nét, bộ, Hán Việt',()=>{
  const j=json('content/zh/hanzi/chars.json');
  assert.ok(/Unihan/.test(j.source)&&/MIT/.test(j.source));
  const chars=new Map();
  for(const c of j.zh_chars){
    assert.ok(!chars.has(c.char),`trùng ${c.char}`);chars.set(c.char,c);
    assert.equal([...c.char].length,1);assert.ok(isHan(c.char));
    assert.ok(c.strokes>=1&&c.strokes<=64,c.char);
    assert.ok(c.radical>=1&&c.radical<=214&&c.radical_vi,c.char);
    assert.ok(c.readings.length>0&&c.readings.every(r=>r.pinyin&&r.hanviet&&!/\s/.test(r.hanviet)),c.char);
    assert.ok(['draft','reviewed'].includes(c.status),c.char);
    // Mọi chữ phải có thanh gốc 1-4, trừ trợ từ: cách đọc đầu (của HSK1-3) là thanh nhẹ, thanh gốc chỉ đến từ cấp nhập.
    const isToned=p=>/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(p.normalize('NFC'));
    if('么们吗吧呢啊的'.includes(c.char))assert.ok(!isToned(c.readings[0].pinyin),`thanh gốc: ${c.char}`);
    else assert.ok(c.readings.some(r=>isToned(r.pinyin)),`thanh gốc: ${c.char}`);
  }
  const need=new Set(words.flatMap(w=>[...w.term].filter(isHan)));
  for(const ch of need)assert.ok(chars.has(ch),`thiếu chữ ${ch}`);
  assert.equal(chars.size,need.size);
  // Hán Việt của từ phải khớp bảng chữ khi chữ đó chỉ có một cách đọc.
  for(const w of words){
    const hv=w.zh.hanviet.split(' '),cs=[...w.term].filter(isHan);
    cs.forEach((ch,i)=>{const c=chars.get(ch);if(c.readings.length===1&&!w.zh.hv_trap)assert.equal(hv[i],c.readings[0].hanviet,`${w.id}: ${ch}`)});
  }
  for(const [ch,hv] of [['长','trường'],['长','trưởng'],['行','hành'],['行','hàng'],['乐','lạc'],['乐','nhạc']])
    assert.ok(chars.get(ch).readings.some(r=>r.hanviet===hv),`${ch} ${hv}`);
});

test('src/zh/t2s.tsv: phồn → giản, không mâu thuẫn, có ghi công',()=>{
  const lines=read('src/zh/t2s.tsv').split('\n').filter(Boolean);
  assert.ok(lines.filter(l=>l[0]==='#').some(l=>/MIT/.test(l)&&/ivankra/.test(l)));
  const map=new Map();
  for(const l of lines.filter(l=>l[0]!=='#')){
    const [t,s,...rest]=l.split('\t');
    assert.equal(rest.length,0,l);assert.equal([...t].length,1,l);assert.equal([...s].length,1,l);assert.notEqual(t,s);
    assert.ok(!map.has(t),`trùng ${t}`);map.set(t,s);
  }
  assert.equal(map.get('愛'),'爱');assert.equal(map.get('學'),'学');assert.equal(map.get('漢'),'汉');assert.equal(map.get('後'),'后');
  const trads=new Set(words.map(w=>w.zh.trad).filter(Boolean).flatMap(t=>[...t]));
  for(const t of trads)if(isHan(t)&&!map.has(t)){
    // chữ phồn trùng giản thể (ví dụ 子) thì không cần dòng; còn lại phải có
    const simp=words.find(w=>w.zh.trad&&[...w.zh.trad].includes(t));
    assert.ok([...simp.term].includes(t),`t2s thiếu ${t}`);
  }
});

test('content/zh/resources.json ghi công nguồn mở',()=>{
  const r=json('content/zh/resources.json').resources;
  assert.ok(r.length>=3);
  for(const x of r){
    assert.equal(x.exam,'hsk');assert.match(x.url,/^https:\/\//);assert.ok(x.license_note_vi.length>20);assert.match(x.verified_at,/^\d{4}-\d{2}-\d{2}$/);
  }
  assert.ok(r.some(x=>/ivankra/.test(x.url))&&r.some(x=>/harukicoder/.test(x.url)));
});

test('validator Rust (tùy chọn: ZH_DATA_CARGO=1)',{skip:!process.env.ZH_DATA_CARGO},()=>{
  const r=spawnSync('cargo',['run','-q','--','validate'],{cwd:root,encoding:'utf8'});
  assert.equal(r.status,0,(r.stderr+r.stdout).split('\n').filter(l=>/Lỗi/.test(l)).join('\n'));
});


// Quét pinyin mọi trường trong hsk1/hsk2/hsk3/extensive/tasks/sample (gồm cả quy ước không ghi biến điệu 3-3): số âm tiết, âm tiết hợp lệ, 3-3, và khớp cách đọc của chữ.
test('pinyin hsk1-3/extensive/tasks/sample: số âm tiết, âm tiết hợp lệ, 3-3, cách đọc khớp chữ',()=>{
  const MARK={'ā':1,'á':2,'ǎ':3,'à':4,'ē':1,'é':2,'ě':3,'è':4,'ī':1,'í':2,'ǐ':3,'ì':4,'ō':1,'ó':2,'ǒ':3,'ò':4,'ū':1,'ú':2,'ǔ':3,'ù':4,'ǖ':1,'ǘ':2,'ǚ':3,'ǜ':4};
  const parse=s=>{let tone=0;const b=[...s.normalize('NFC').toLowerCase()].map(c=>{if(MARK[c]){tone=MARK[c];return strip(c)}return c}).join('');return{base:b,tone}};
  const rd=new Map();
  const add=(ch,py)=>{const p=parse(py);if(!rd.has(ch))rd.set(ch,new Set());rd.get(ch).add(p.base+'|'+p.tone)};
  for(const c of json('content/zh/hanzi/chars.json').zh_chars)for(const r of c.readings||[])add(c.char,r.pinyin);
  // Bổ sung cách đọc từ từ vựng: từ 1 chữ, hoặc từ nhiều chữ tách được đúng số âm tiết (chữ đa âm chưa có trong readings).
  for(const w of words){const hs=[...w.term].filter(isHan);const py=(w.zh&&w.zh.pinyin)||'';if(!hs.length||!/[a-zA-Z]/.test(py))continue;
    for(const alt of py.split(/[\/,]/)){const toks=alt.match(/[A-Za-zÀ-ɏ]+/g)||[];const rec=(s,n)=>{if(s==='')return n===0?[]:null;if(n===0)return null;for(let l=Math.min(6,s.length);l>=1;l--){const h=s.slice(0,l),b=parse(h).base;if(syl.has(b)||b==='r'){const r=rec(s.slice(l),n-1);if(r)return[h,...r]}}return null};
      const sp=rec(toks.join('').replace(/['’]/g,''),hs.length);if(sp)hs.forEach((c,i)=>add(c,sp[i]))}}
  const letters=/[A-Za-zÀ-ɏ]+/g;
  const errs={count:[],syl:[],t33:[],read:[]};const unknown=new Set();
  const segs=tok=>{const memo=new Map();const rec=str=>{if(str==='')return[[]];if(memo.has(str))return memo.get(str);const out=[];for(let l=Math.min(6,str.length);l>=1&&out.length<40;l--){const h=str.slice(0,l),bb=parse(h).base;if(syl.has(bb)||bb==='r')for(const r of rec(str.slice(l))){out.push([h,...r]);if(out.length>=40)break}}memo.set(str,out);return out};return rec(tok.normalize('NFC').replace(/['’]/g,''))};
  const okRead=(ch,s)=>{const p=parse(s);if(p.base==='r'&&ch==='儿')return true;if(p.tone===0)return true;
    if(ch==='一'&&p.base==='yi'&&(p.tone===2||p.tone===4))return true;if(ch==='不'&&p.base==='bu'&&p.tone===2)return true;
    const rs=rd.get(ch);if(!rs)return null;return rs.has(p.base+'|'+p.tone)||[...rs].some(x=>x.startsWith(p.base+'|')&&p.tone===0)};
  const seg=(han,py,where)=>{
    const hs=[...han],idx=[];hs.forEach((c,i)=>{if(isHan(c))idx.push(i)});
    const toks=py.match(letters)||[];
    const bad=toks.find(t=>!segs(t).length);
    if(bad){errs.syl.push(`${where}: âm tiết không hợp lệ "${bad}" | ${han} / ${py}`);return}
    const opts=toks.map(segs);const memo=new Map();
    // DP: chọn cách tách mỗi token sao cho tổng âm tiết = số chữ Hán và ít lệch cách đọc nhất
    const go=(i,pos)=>{if(i===opts.length)return pos===idx.length?{m:0,acc:[]}:null;const k=i+'|'+pos;if(memo.has(k))return memo.get(k);let best=null;
      for(const o of opts[i]){if(pos+o.length>idx.length)continue;const r=go(i+1,pos+o.length);if(!r)continue;const m=r.m+o.reduce((n,x,j)=>n+(okRead(hs[idx[pos+j]],x)===false?1:0),0);if(!best||m<best.m)best={m,acc:[...o,...r.acc]}}
      memo.set(k,best);return best};
    const best=go(0,0);
    if(!best){errs.count.push(`${where}: số âm tiết ≠ số chữ Hán | ${han} / ${py}`);return}
    const f=best.acc;
    f.forEach((s,j)=>{const ch=hs[idx[j]];const r=okRead(ch,s);if(r===null)unknown.add(ch);else if(r===false)errs.read.push(`${where}: ${ch} đọc "${s}" không có trong readings | ${han} / ${py}`)});
    for(let i=0;i+1<f.length;i++){const a=parse(f[i]),b=parse(f[i+1]);if(a.tone===2&&b.tone===3&&idx[i+1]===idx[i]+1){const rs=rd.get(hs[idx[i]]);if(rs&&rs.has(a.base+'|3')&&!rs.has(a.base+'|2'))errs.t33.push(`${where}: ${hs[idx[i]]} ${f[i]} ${f[i+1]} | ${han}`)}}
  };
  const pair=(han,py,where,answer)=>{
    let h=han,p=py;
    const pm=p.match(/^(.*?)\s*\(([^)]*)\)\s*$/),hm=h.match(/^(.*?)[（(][^）)]*[）)]\s*$/);
    if(pm&&hm){if(Array.isArray(answer)&&typeof answer[0]==='string')pair(answer[0],pm[2],where);p=pm[1];h=hm[1]}
    const hp=h.split('____'),pp=p.split('____');
    if(hp.length!==pp.length){errs.count.push(`${where}: số chỗ trống lệch`);return}
    hp.forEach((x,i)=>{if(/[A-Za-zÀ-ɏ]/.test(pp[i]))seg(x,pp[i],where)});
  };
  const walk=(n,where)=>{
    if(Array.isArray(n))return n.forEach(x=>walk(x,where));
    if(!n||typeof n!=='object')return;
    for(const[k,v]of Object.entries(n)){
      if(k==='pinyin'&&typeof v==='string'&&typeof n.text==='string')pair(n.text,v,where+(n.id||''));
      else if(k==='prompt_pinyin'&&typeof v==='string'&&typeof n.prompt==='string')pair(n.prompt,v,where+(n.id||''),n.answer);
      else if(k==='options_pinyin'&&Array.isArray(v)&&Array.isArray(n.options))v.forEach((p,i)=>typeof n.options[i]==='string'&&pair(n.options[i],p,where+(n.id||'')));
      else walk(v,where);
    }
  };
  for(const d of['hsk1','hsk2','hsk3','extensive','tasks','sample'])
    for(const f of fs.readdirSync(path.join(root,'content/zh',d)).filter(x=>x.endsWith('.json')))
      walk(json(`content/zh/${d}/${f}`),`${d}/${f}:`);
  if(unknown.size)console.log('Chữ không có trong bảng readings (bỏ qua):',[...unknown].join(''));
  const all=Object.entries(errs).flatMap(([k,v])=>v.map(x=>`[${k}] ${x}`));
  assert.ok(all.length===0,`${all.length} lỗi pinyin:\n`+all.slice(0,60).map(x=>x.replace(/\|.*$/,'').slice(0,160)).join('\n'));
});

for(const [lv,total] of [[4,1000],[5,1600],[6,1800]])test(`HSK${lv} nhập từ nguồn: trường, src, draft, chữ mới ở file riêng; import --check`,()=>{
  const r=spawnSync(process.execPath,['scripts/zh/import_level.cjs','--level',String(lv),'--check'],{cwd:root,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr+r.stdout);
  const v=json('content/zh/vocab/hsk'+lv+'.json'),ch=json('content/zh/hanzi/chars_hsk'+lv+'.json');
  assert.ok(/CC BY-SA/.test(v.source)&&/CC BY-SA/.test(ch.source));
  assert.deepEqual(v.courses.map(c=>[c.id,c.lang]),[[`hsk${lv}`,'zh']]);
  const base=new Set([json('content/zh/hanzi/chars.json'),...[4,5,6].filter(l=>l<lv).map(l=>json(`content/zh/hanzi/chars_hsk${l}.json`))].flatMap(f=>f.zh_chars.map(c=>c.char)));
  const have=new Set([...base,...ch.zh_chars.map(c=>c.char)]);
  const ids=new Set(words.map(w=>w.id));
  assert.equal(v.course_words.length,total);
  for(const w of v.course_words){
    assert.ok(!ids.has(w.id),`trùng ${w.id}`);ids.add(w.id);
    assert.equal(w.zh.hsk,lv);assert.equal(w.zh.status,'draft');
    assert.ok(w.meaning_vi&&w.src.meaning_vi&&w.src.term&&w.src['zh.pinyin'],w.id);
    assert.ok(w.zh.pos.every(p=>POS.has(p)),w.id);
    for(const x of w.zh.examples||[])assert.ok(x.zh.includes(w.term)&&x.vi&&/^tatoeba-cmn:\d+$/.test(x.src)&&/^(ai$|tatoeba-)/.test(x.vi_src),w.id);
    for(const c of w.term)if(isHan(c))assert.ok(have.has(c),`thiếu chữ ${c}`);
  }
  for(const c of ch.zh_chars){
    assert.ok(!base.has(c.char),c.char);assert.equal(c.status,'draft');
    assert.ok(c.src.strokes&&c.src.radical&&c.readings.length&&c.readings.every(x=>x.pinyin&&x.hanviet&&!/\s/.test(x.hanviet)),c.char);
  }
});
