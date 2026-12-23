const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const script=path.join(root,'scripts/collect/collect.cjs');
const {validate,parseRobots,allowed,loadCatalog}=require(script);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const run=(a,env)=>spawnSync(process.execPath,[script,...a],{cwd:root,encoding:'utf8',env:{...process.env,...env}});

test('catalog.json hợp lệ: id duy nhất, có giấy phép, url http(s), manual có hướng dẫn',()=>{
  const cat=loadCatalog(path.join(root,'scripts/collect/catalog.json'));
  assert.deepEqual(validate(cat),[]);
  assert.ok(cat.sources.length>=20);
  for(const l of ['en','zh','ja','ko','multi'])assert.ok(cat.sources.some(s=>s.lang===l),l);
  for(const s of cat.sources){assert.ok(s.licence&&s.attribution,s.id);if(s.manual)assert.ok(s.instructions,s.id)}
  // Nguồn tham chiếu phải trỏ tới mục có thật trong manifest zh/ja.
  for(const s of cat.sources)for(const u of s.urls.filter(u=>u.from)){
    const [mf,id]=u.from.split('#');
    assert.ok(JSON.parse(fs.readFileSync(path.join(root,mf),'utf8')).files.some(f=>f.id===id),u.from);
  }
});

test('validate bắt lỗi id trùng, thiếu giấy phép, url không phải http(s)',()=>{
  const base={lang:'zh',title:'t',licence:'MIT',licence_url:'https://x.org',attribution:'a',homepage:'https://x.org',fields:[],levels:[],format:'txt',approx_size:'1 KB',manual:false,urls:[{url:'https://x.org/a',file:'a',sha256:''}]};
  const errs=validate({sources:[{...base,id:'a'},{...base,id:'a',licence:''},{...base,id:'b',urls:[{url:'ftp://x/a',file:'../a'}]}]});
  assert.ok(errs.some(e=>/id trùng/.test(e)));
  assert.ok(errs.some(e=>/thiếu licence/.test(e)));
  assert.ok(errs.some(e=>/url phải là http/.test(e)));
  assert.ok(errs.some(e=>/file không hợp lệ/.test(e)));
});

test('robots.txt: nhóm *, Allow dài hơn thắng, Crawl-delay',()=>{
  const r=parseRobots('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /cgi-bin/\nAllow: /cgi-bin/ok$\nCrawl-delay: 5\n');
  assert.equal(r.delay,5);
  assert.ok(allowed(r.rules,'/pub/x.gz'));
  assert.ok(!allowed(r.rules,'/cgi-bin/x'));
  assert.ok(allowed(r.rules,'/cgi-bin/ok'));
});

test('--check chạy offline trên fixture: khớp thì 0, lệch hoặc thiếu thì 1',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'collect-'));
  try{
    const body=Buffer.from('hello\n');
    const src={id:'fx',lang:'en',title:'fixture',homepage:'https://example.org',licence:'CC0-1.0',licence_url:'https://example.org/l',attribution:'x',fields:[],levels:[],format:'txt',approx_size:'1 KB',manual:false,
      urls:[{url:'https://example.invalid/a.txt',file:'a.txt',sha256:sha(body)}]};
    const man={...src,id:'mx',manual:true,instructions:'tự tải',urls:[]};
    const cat=path.join(tmp,'catalog.json'),out=path.join(tmp,'out');
    fs.writeFileSync(cat,JSON.stringify({sources:[src,man]}));
    const env={COLLECT_CATALOG:cat,COLLECT_OUT:out};
    let r=run(['--check'],env);
    assert.equal(r.status,1);assert.match(r.stdout,/thiếu a\.txt/);
    fs.mkdirSync(path.join(out,'en/fx'),{recursive:true});
    fs.writeFileSync(path.join(out,'en/fx/a.txt'),body);
    r=run(['--check'],env);
    assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/fx\s+en\s+CC0-1\.0\s+6 B\s+ok/);assert.match(r.stdout,/mx.*manual/);
    fs.writeFileSync(path.join(out,'en/fx/a.txt'),'tampered');
    r=run(['--check'],env);
    assert.equal(r.status,1);assert.match(r.stdout,/sha256 lệch a\.txt/);
    r=run(['--check','--only','nope'],env);
    assert.equal(r.status,1);assert.match(r.stderr,/không có nguồn id=nope/);
    assert.ok(!fs.existsSync(path.join(out,'manifest.json')),'--check không ghi manifest');
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
});
