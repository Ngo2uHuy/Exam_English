const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const zlib=require('node:zlib');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const fx=path.join(__dirname,'fixtures/import');
const json=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const lib=require('../scripts/import/lib.cjs');
const {build,checkOffline}=require('../scripts/import/registry.cjs');
const att=require('../scripts/import/attribution.cjs');
const {overlaps}=require('../scripts/import/overlap.cjs');
const tmp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'import-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d};
const all=async it=>{const out=[];for await(const x of it)out.push(x);return out};
const sources=()=>lib.openSources(path.join(fx,'sources'));
const catalog=json(path.join(fx,'catalog.json'));

test('lib: tìm theo id, đọc TSV/CSV/JSONL/XML',async t=>{
  const s=sources();
  assert.deepEqual(await all(lib.tsv(s.file('demo-bysa','words.tsv'))),[['word','level'],['爱','1']]);
  assert.deepEqual(lib.csv(s.file('demo-mit','words.csv')),[{Word:'goods, sold',Rank:'1'}]);
  const d=tmp(t),gz=path.join(d,'a.jsonl.gz'),xml=path.join(d,'a.xml');
  fs.writeFileSync(gz,zlib.gzipSync('{"word":"a"}\n{"word":"b"}\n'));
  fs.writeFileSync(xml,'<root>\n<entry>\n<k>1</k>\n</entry>\n<entry>\n<k>2</k>\n</entry>\n</root>\n');
  assert.deepEqual((await all(lib.jsonl(gz))).map(x=>x.word),['a','b']);
  assert.equal((await all(lib.xmlBlocks(xml,'entry'))).length,2);
});

test('lib: thiếu nguồn, lệch sha256 và bản giải nén cũ đều báo lỗi',t=>{
  assert.throws(()=>sources().file('nope','x'),/thiếu nguồn nope: chạy node scripts\/collect\/collect\.cjs --only nope/);
  const d=tmp(t);fs.cpSync(path.join(fx,'sources'),d,{recursive:true});
  const dir=path.join(d,'zh/demo-bysa');
  fs.mkdirSync(path.join(dir,'extracted'));
  fs.writeFileSync(path.join(dir,'extracted/words'),'x');
  fs.writeFileSync(path.join(dir,'extracted/.words.tsv.sha256'),'cũ');
  assert.throws(()=>lib.openSources(d).extracted('demo-bysa','words.tsv','words'),/thiếu nguồn/);
  fs.appendFileSync(path.join(dir,'words.tsv'),'x\n');
  assert.throws(()=>lib.openSources(d).file('demo-bysa','words.tsv'),/sha256 lệch/);
});

test('lib: mã nguồn và giấy phép',()=>{
  assert.deepEqual(lib.parseSrc('jmdict-e:1358280~ai'),{id:'jmdict-e',ref:'1358280',ai:true});
  assert.equal(lib.parseSrc('legacy').id,null);
  assert.equal(lib.parseSrc('assets/a.png'),null);
  for(const ok of ['CC0-1.0','CC-BY','CC-BY-SA-2.0-KR','CC-BY-SA-4.0 AND GFDL-1.3-or-later','Unicode-3.0'])assert.ok(lib.licenceAllowed(ok),ok);
  for(const bad of ['GPL-2.0-or-later','CC-BY-NC-4.0','CC-BY-ND-4.0','UNKNOWN'])assert.ok(!lib.licenceAllowed(bad),bad);
});

test('registry: tất định, loại giấy phép cấm, phát hiện sổ cũ',()=>{
  const text=build(catalog,sources()),reg=JSON.parse(text);
  assert.equal(text,build(catalog,sources()));
  assert.deepEqual(reg.sources.map(s=>s.id),['demo-bysa','demo-mit']);
  assert.ok(reg.sources[0].share_alike&&!reg.sources[1].share_alike);
  assert.match(reg.sources[0].files[0].sha256,/^[0-9a-f]{64}$/);
  checkOffline(catalog,reg);
  reg.sources[0].attribution='khác';
  assert.throws(()=>checkOffline(catalog,reg),/đã cũ/);
});

test('attribution: gom src/vi_src, liệt kê file BY-SA, chỉ thay vùng marker',t=>{
  const reg=JSON.parse(build(catalog,sources()));
  const used=att.scan(fx,reg);
  assert.deepEqual([...used.keys()],['content/zh/words.json']);
  assert.deepEqual([...used.get('content/zh/words.json')].sort(),['demo-bysa','demo-mit']);
  const block=att.render(reg,used);
  assert.match(block,/`content\/zh\/words\.json`: CC BY-SA 4\.0 \(demo-bysa\)/);
  const readme=att.apply(`a\n${att.START}\ncũ\n${att.END}\nz\n`,block);
  assert.ok(readme.startsWith('a\n')&&readme.endsWith('\nz\n')&&!readme.includes('cũ'));
  assert.equal(att.apply(readme,block),readme);
  assert.throws(()=>att.apply('không marker',block),/marker/);
  const d=tmp(t);fs.mkdirSync(path.join(d,'content'));
  fs.writeFileSync(path.join(d,'content/x.json'),'{"items":[{"src":{"passage":"la-nguon"}}]}');
  assert.throws(()=>att.scan(d,reg),/không có trong sổ/);
});

test('overlap: 8 ký tự zh, 6 từ en',t=>{
  const d=tmp(t);
  for(const l of ['zh','toeic'])fs.mkdirSync(path.join(d,l));
  const put=(f,v)=>{const p=path.join(d,f);fs.writeFileSync(p,JSON.stringify(v));return p};
  const zh=put('zh/a.json',{items:[{passage:'他说：官方样卷里的文字内容！'}]}),ok=put('zh/b.json',{items:[{passage:'样卷里的文字'}]});
  const en=put('toeic/a.json',{items:[{passage:'Please submit the report before next Friday.'}]});
  const refs=[{name:'s',text:fs.readFileSync(path.join(fx,'ref/sample.txt'),'utf8')},{name:'e',text:'submit the report before next\nFriday'}];
  assert.deepEqual(overlaps([zh,ok,en],refs).map(h=>[h.file,h.ref]),[[zh,'s'],[en,'e']]);
});

test('repo: registry --check và attribution --check sạch',()=>{
  for(const s of ['registry','attribution']){
    const r=spawnSync(process.execPath,[`scripts/import/${s}.cjs`,'--check'],{cwd:root,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr+r.stdout);
  }
});
