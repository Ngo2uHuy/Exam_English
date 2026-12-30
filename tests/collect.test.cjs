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

// ---- --index: chỉ mục metadata (không dùng mạng) ----
const {parseSitemap,detectLevel,detectType,detectTopics,buildRecord,assertRecord,validateSites,loadSites,extractTitle,extractLinks,RECORD_FIELDS}=require(script);

test('robots.txt: nhóm theo UA của collector, Allow/Disallow, Crawl-delay, Sitemap',()=>{
  const txt='# c\nUser-agent: exam-english-collector\nDisallow: /private/\nCrawl-delay: 7\n\nUser-agent: *\nDisallow: /\n\nSitemap: https://x.org/s.xml\n';
  const r=parseRobots(txt);
  assert.equal(r.delay,7);assert.deepEqual(r.sitemaps,['https://x.org/s.xml']);
  assert.ok(allowed(r.rules,'/lesson/1'));assert.ok(!allowed(r.rules,'/private/a'));
  // Không có nhóm riêng thì rơi về "*"; nhiều User-agent liền nhau dùng chung luật.
  const s=parseRobots('User-agent: bad\nUser-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/ajax.php\nDisallow: /*?s=\n');
  assert.ok(!allowed(s.rules,'/wp-admin/x'));assert.ok(allowed(s.rules,'/wp-admin/ajax.php'));
  assert.ok(!allowed(s.rules,'/page?s=abc'));assert.ok(allowed(s.rules,'/page'));
  assert.ok(!allowed(parseRobots('User-agent: *\nDisallow: /\n').rules,'/a'));
  assert.ok(allowed(parseRobots('User-agent: *\nDisallow:\n').rules,'/a'));
  assert.equal(parseRobots('User-agent: *\nCrawl-delay: 3\n').delay,3);
});

test('sitemap: urlset, sitemapindex, thực thể XML',()=>{
  const u=parseSitemap('<urlset><url><loc>https://x.org/a?x=1&amp;y=2</loc><lastmod>2026-01-01</lastmod></url><url><loc> https://x.org/b </loc></url></urlset>');
  assert.deepEqual(u.urls,['https://x.org/a?x=1&y=2','https://x.org/b']);assert.deepEqual(u.sitemaps,[]);
  const i=parseSitemap('<sitemapindex><sitemap><loc>https://x.org/s1.xml</loc></sitemap><sitemap><loc>https://x.org/s2.xml.gz</loc></sitemap></sitemapindex>');
  assert.deepEqual(i.sitemaps,['https://x.org/s1.xml','https://x.org/s2.xml.gz']);assert.deepEqual(i.urls,[]);
});

test('nhận diện cấp, loại, chủ đề từ url/tiêu đề/gợi ý',()=>{
  const lv=[{re:'hsk[-_ ]?(\\d)[-_ –]+(\\d)(?!\\d)',level:'HSK$1-$2'},{re:'hsk[-_ ]?([1-9])(?!\\d)',level:'HSK$1'},{re:'jlpt[-_ ]?n([1-5])',level:'N$1'},{re:'topik[ _-]?([1-6])',level:'TOPIK$1'},{re:'toeic[ _-]?(\\d{3})',level:'TOEIC $1'},{re:'ielts band[ _-]?(\\d(?:\\.\\d)?)',level:'IELTS $1'},{re:'Category:([ABC][12])',level:'CEFR $1'}];
  const p=(url,title='',hints='')=>({url,title,hints});
  assert.equal(detectLevel(lv,p('/grammar-hsk-3-4/')),'HSK3-4');
  assert.equal(detectLevel(lv,p('/hsk-2-grammar-test/')),'HSK2');
  assert.equal(detectLevel(lv,p('/x','JLPT N3 reading')),'N3');
  assert.equal(detectLevel(lv,p('/wiki/TOPIK_2')),'TOPIK2');
  assert.equal(detectLevel(lv,p('/toeic-990-tips')),'TOEIC 990');
  assert.equal(detectLevel(lv,p('/x','IELTS Band 6.5 writing')),'IELTS 6.5');
  assert.equal(detectLevel(lv,p('/g/Foo','Foo','Category:B1 grammar points')),'CEFR B1');
  assert.equal(detectLevel(lv,p('/about')),null);
  const ty=[{re:'grammar',type:'grammar',on:'url'},{re:'listening',type:'listening',on:'url'},{re:'quiz',type:'test',on:'title'}];
  assert.equal(detectType(ty,p('/n5-grammar/listening')),'grammar');
  assert.equal(detectType(ty,p('/x','Daily quiz')),'test');
  assert.equal(detectType(ty,p('/x','Hello')),'other');
  assert.deepEqual(detectTopics([{re:'grammar',topic:'grammar',on:'url'},{re:'hsk',topic:'exam-prep',on:'url'}],p('/hsk-grammar')),['grammar','exam-prep']);
  assert.equal(detectLevel([{re:'x',level:'A',on:'title'}],p('/x','y')),null);
});

test('bản ghi chỉ chứa trường metadata (allow-list), không có thân/văn bản',()=>{
  const site={id:'s',lang:'zh',level_rules:[{re:'hsk(\\d)',level:'HSK$1'}],type_rules:[{re:'grammar',type:'grammar',on:'url'}],topic_rules:[]};
  const rec=buildRecord(site,'https://x.org/hsk1-grammar','Title','', '2026-01-01T00:00:00Z');
  assert.deepEqual(Object.keys(rec).sort(),[...RECORD_FIELDS].sort());
  assert.equal(rec.level,'HSK1');assert.equal(rec.type,'grammar');
  for(const k of ['text','body','content','html','excerpt','description','example','audio','image'])assert.ok(!(k in rec),k);
  assert.throws(()=>assertRecord({...rec,body:'x'}),/thừa: body/);
  assert.throws(()=>assertRecord({...rec,text:'x'}),/sai lược đồ/);
  assert.throws(()=>{const {title,...r}=rec;assertRecord(r)},/thiếu: title/);
  assert.throws(()=>assertRecord({...rec,type:'lesson'}),/type không hợp lệ/);
  assert.throws(()=>assertRecord({...rec,title:'x'.repeat(201)}),/title/);
  // Tiêu đề bị cắt ở 200 ký tự và chỉ lấy từ <title>, không lấy nội dung.
  assert.equal(extractTitle('<html><head><title>A &amp; B</title></head><body><p>nội dung dài</p></body>'),'A & B');
  assert.deepEqual(extractLinks('<a href="/a?x=1#f">x</a><a href="mailto:a@b">m</a><a class="c" href="https://y.org/b">y</a>','https://x.org/p'),['https://x.org/a','https://y.org/b']);
});

test('sites.json hợp lệ: 4 ngôn ngữ, crawl=false có lý do, mọi site có tos_url + tos_checked',()=>{
  const cfg=loadSites(path.join(root,'scripts/collect/sites.json'));
  assert.deepEqual(validateSites(cfg),[]);
  for(const l of ['zh','ja','ko','en']){assert.ok(cfg.sites.filter(s=>s.lang===l).length>=6,l);assert.ok(cfg.sites.some(s=>s.lang===l&&s.crawl),l)}
  for(const s of cfg.sites){assert.ok(s.tos_url&&s.tos_checked&&s.reason,s.id);if(s.crawl)assert.ok(s.sitemaps?.length||s.seeds?.length,s.id)}
  assert.ok(validateSites({sites:[{id:'a',lang:'xx',homepage:'x',crawl:'yes'}]}).length>=4);
});

test('--index offline: site crawl=false chỉ ghi manifest, không tạo tệp chỉ mục',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'collect-idx-'));
  try{
    const sites=path.join(tmp,'sites.json'),out=path.join(tmp,'out');
    fs.writeFileSync(sites,JSON.stringify({sites:[{id:'locked',lang:'en',homepage:'https://example.invalid/',tos_url:'https://example.invalid/tos',tos_checked:'2026-01-01',crawl:false,reason:'terms forbid scraping'}]}));
    const r=run(['--index'],{COLLECT_SITES:sites,COLLECT_OUT:out});
    assert.equal(r.status,0,r.stdout+r.stderr);
    const m=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8'));
    assert.equal(m.index.locked.crawl,false);assert.match(m.index.locked.reason,/forbid/);
    assert.ok(!fs.existsSync(path.join(out,'index')));
    assert.equal(run(['--index','--only','nope'],{COLLECT_SITES:sites,COLLECT_OUT:out}).status,1);
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
});
