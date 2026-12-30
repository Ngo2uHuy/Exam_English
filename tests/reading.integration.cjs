const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
const {startStub}=require('./reading-stub.cjs');
let server,stub,a,b,anonymous;
before(async()=>{
  stub=await startStub();
  server=await startServer({env:{VOA_BASE_URL:stub.base,GUTENDEX_BASE_URL:stub.base,GUTENBERG_BASE_URL:stub.base}});
  a=client(server.base);b=client(server.base);anonymous=client(server.base);
  for(const [c,username]of [[a,'rd_a'],[b,'rd_b']])await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
});
after(async()=>{await server?.stop();await stub?.stop();});
test('reading routes need a login and the request header',async()=>{
  await anonymous.request('/reading/news','GET',undefined,401);
  await anonymous.request('/reading/books/shelf','GET',undefined,401);
  const noHeader=await fetch(server.base+'/api/reading/docs/import',{method:'POST',headers:{Cookie:a.cookie,'Content-Type':'application/json'},body:'{}'});
  assert.equal(noHeader.status,403);
});
test('news list is cached for 30 minutes and refresh fetches again',async()=>{
  await a.request('/reading/news?feed=bogus','GET',undefined,400);
  const first=await a.request('/reading/news');
  assert.equal(first.feed,'science');assert.ok(first.feeds.length>=6);
  assert.deepEqual(first.items.map(i=>i.source_id),['1001','1002','1005','1006']);
  assert.equal(first.items[0].title,'Brothers & Planes');assert.equal(first.items[0].saved,false);assert.match(first.source_note,/VOA Learning English/);
  await b.request('/reading/news');assert.equal(stub.hits.rss,1);
  await a.request('/reading/news?refresh=1');assert.equal(stub.hits.rss,2);
});
test('a news article is fetched once, shared by users, and stripped to body text',async()=>{
  for(const body of [{kind:'x',source_id:'1'},{kind:'news',source_id:'abc'},{kind:'news',source_id:'../etc'},{kind:'news',source_id:''}])await a.request('/reading/docs/import','POST',body,400);
  const before=stub.hits.article;
  const first=await a.request('/reading/docs/import','POST',{kind:'news',source_id:'1001'},201);
  assert.equal(first.existing,false);
  const second=await b.request('/reading/docs/import','POST',{kind:'news',source_id:'1001'},200);
  assert.equal(second.existing,true);assert.equal(second.id,first.id);assert.equal(stub.hits.article,before+1);
  const doc=await b.request('/reading/docs/'+first.id);
  assert.equal(doc.kind,'news');assert.equal(doc.title,'Brothers & Planes');assert.equal(doc.audio_url,'https://voa-audio.voanews.eu/vle/2025/a.mp3');
  assert.match(doc.source_note,/VOA Learning English \(phạm vi công cộng\)/);assert.match(doc.url,/learningenglish\.voanews\.com\/a\/1001\.html/);
  assert.equal(doc.chapters.length,1);assert.equal(doc.level_estimated,true);assert.ok(doc.estimate.avg_sentence>0);
  const ch=await b.request(`/reading/docs/${first.id}/chapters/0`);
  assert.equal(ch.paragraphs.length,9);assert.equal(ch.has_next,false);assert.equal(ch.has_prev,false);
  assert.deepEqual(ch.paragraphs[8],{type:'image',url:stub.base+'/img/fig.png',alt:'Glider',caption:'The first glider'});
  assert.equal(ch.image.url,stub.base+'/img/lead.png');assert.equal(doc.image.url,ch.image.url);
  const text=JSON.stringify(ch.paragraphs.slice(0,8));for(const bad of ['script text','caption','glossary','footer','No media'])assert.equal(text.includes(bad),false,bad);
  await b.request(`/reading/docs/${first.id}/chapters/1`,'GET',undefined,404);
  await b.request('/reading/docs/99999','GET',undefined,404);
  const news=await a.request('/reading/news');assert.equal(news.items[0].saved,true);assert.equal(news.items[0].doc_id,first.id);
});
test('wire-service articles are refused and redirects stay on the VOA host',async()=>{
  const wire=await a.request('/reading/docs/import','POST',{kind:'news',source_id:'1002'},422);assert.match(wire.error,/AP\/Reuters/);
  await a.request('/reading/docs/import','POST',{kind:'news',source_id:'1005'},201);
  const hitsBefore=stub.hits.evil;
  await a.request('/reading/docs/import','POST',{kind:'news',source_id:'1006'},502);
  assert.equal(stub.hits.evil,hitsBefore);
  await a.request('/reading/docs/import','POST',{kind:'news',source_id:'4040'},404);
});
let shelfDoc;
test('shelf books are downloaded once, cleaned and split into chapters',async()=>{
  const shelf=await a.request('/reading/books/shelf');
  assert.ok(shelf.books.length>=18);assert.ok(shelf.books.every(x=>['A2','B1','B2','C1'].includes(x.level)&&x.title&&x.genre));
  assert.ok(shelf.books.some(x=>x.source_id==='11'&&x.title.startsWith('Alice')));
  const first=await a.request('/reading/docs/import','POST',{kind:'book',source_id:'11'},201);
  const again=await b.request('/reading/docs/import','POST',{kind:'book',source_id:'11'},200);
  assert.equal(again.id,first.id);assert.equal(stub.hits.text,1);shelfDoc=first.id;
  const doc=await b.request('/reading/docs/'+first.id);
  assert.equal(doc.kind,'book');assert.equal(doc.level,'B1');assert.equal(doc.level_estimated,false);assert.match(doc.estimate.level,/^(A2|B1|B2|C1)$/);
  assert.equal(doc.source_note,'Bản phạm vi công cộng · gutenberg.org/ebooks/11');
  assert.deepEqual(doc.chapters.map(c=>c.title),['CHAPTER I. Title 1','CHAPTER II. Title 2','CHAPTER III. Title 3']);
  const ch=await b.request(`/reading/docs/${first.id}/chapters/1`);
  assert.equal(ch.paragraphs.length,2);assert.equal(ch.has_prev,true);assert.equal(ch.has_next,true);
  const all=JSON.stringify([ch,await b.request(`/reading/docs/${first.id}/chapters/0`)]);
  assert.equal(/gutenberg|Produced by|Illustration/i.test(all),false);
  assert.equal((await a.request('/reading/books/shelf')).books.find(x=>x.source_id==='11').doc_id,first.id);
  const list=await a.request('/reading/docs');assert.ok(list.docs.some(d=>d.id===first.id&&d.progress===null));
});
test('search keeps free English texts; other books import through Gutendex with host checks',async()=>{
  await a.request('/reading/books/search?q=x','GET',undefined,400);
  const found=await a.request('/reading/books/search?q=holmes');
  assert.deepEqual(found.results.map(r=>r.source_id),['9001','9003','9004','1661']);
  assert.equal(found.results[0].author,'Arthur Conan Doyle');
  await b.request('/reading/books/search?q=holmes');assert.equal(stub.hits.search,1);
  assert.deepEqual((await a.request('/reading/books/search?q=nothing')).results,[]);
  const imported=await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9001'},201);
  const doc=await a.request('/reading/docs/'+imported.id);
  assert.equal(doc.title,'Stub Holmes 9001');assert.equal(doc.level_estimated,true);assert.equal(doc.author,'Arthur Conan Doyle');
  assert.equal((await a.request('/reading/books/search?q=holmes')).results[0].doc_id,imported.id);
  const evilBefore=stub.hits.evil;
  await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9003'},502);assert.equal(stub.hits.evil,evilBefore);
  const huge=await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9004'},422);assert.match(huge.error,/3 MB/);
  await a.request('/reading/docs/import','POST',{kind:'book',source_id:'777777'},404);
});
test('when Gutendex is down search falls back to the official OPDS feed and imports check rights',async()=>{
  stub.state.gutendexDown=true;
  try{
    const found=await a.request('/reading/books/search?q=watson');
    assert.deepEqual(found.results.map(r=>r.source_id),['9101','9102']);
    assert.ok(found.results.every(r=>r.via==='opds'));assert.equal(found.results[0].author,'Arthur Conan Doyle');
    assert.deepEqual((await a.request('/reading/books/search?q=nothing')).results,[]);
    const ok=await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9101'},201);
    const doc=await a.request('/reading/docs/'+ok.id);
    assert.equal(doc.title,'Stub OPDS 9101');assert.equal(doc.author,'Arthur Conan Doyle');assert.equal(doc.level_estimated,true);assert.equal(doc.chapters.length,3);
    assert.match((await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9102'},422)).error,/phạm vi công cộng/);
    assert.match((await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9103'},422)).error,/tiếng Anh/);
    // OPDS says public domain but the file header says copyrighted: refuse and store nothing.
    assert.match((await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9104'},422)).error,/bản quyền/);
    assert.equal(server.db.prepare("SELECT COUNT(*) n FROM reading_docs WHERE source_id='9104'").get().n,0);
    await a.request('/reading/docs/import','POST',{kind:'book',source_id:'777777'},404);
  }finally{stub.state.gutendexDown=false;}
});
test('books stored by an older splitter are re-split without losing progress or marks',async()=>{
  const id=shelfDoc;
  await a.request('/reading/progress','PUT',{doc_id:id,chapter:1,paragraph:1,finished:false});
  const mark=await a.request('/reading/marks','POST',{doc_id:id,chapter:2,paragraph:0,kind:'highlight',quote:'Alice sentence 0 is short.'},201);
  const para=(await a.request(`/reading/docs/${id}/chapters/1`)).paragraphs[1];
  const titles=(await a.request('/reading/docs/'+id)).chapters.map(c=>c.title);
  // Simulate an old split: wrong titles, and the stored splitter version is behind.
  server.db.exec(`UPDATE reading_chapters SET title='old '||idx WHERE doc_id=${id}; UPDATE reading_raw SET splitter_version=1 WHERE doc_id=${id}`);
  const textHits=stub.hits.text;
  const reopened=await a.request('/reading/docs/'+id);
  assert.deepEqual(reopened.chapters.map(c=>c.title),titles);assert.equal(stub.hits.text,textHits);
  assert.equal(server.db.prepare('SELECT splitter_version v FROM reading_raw WHERE doc_id=?').get(id).v,2);
  const progress=(await a.request('/reading/progress?doc_id='+id)).progress;
  assert.equal(progress.chapter,1);assert.equal(progress.paragraph,1);assert.equal(reopened.resplit,undefined);
  assert.equal((await a.request(`/reading/docs/${id}/chapters/1`)).paragraphs[1],para);
  assert.equal((await a.request('/reading/marks?doc_id='+id)).marks.find(m=>m.id===mark.id).chapter,2);
  // Without the stored original text the book is fetched again.
  server.db.exec(`DELETE FROM reading_raw WHERE doc_id=${id}; UPDATE reading_chapters SET title='old' WHERE doc_id=${id}`);
  assert.deepEqual((await a.request('/reading/docs/'+id)).chapters.map(c=>c.title),titles);
  assert.equal(stub.hits.text,textHits+1);
  assert.equal(server.db.prepare('SELECT splitter_version v FROM reading_raw WHERE doc_id=?').get(id).v,2);
  // The next test expects a clean slate for this user.
  await a.request('/reading/marks/'+mark.id,'DELETE',undefined,200);
  server.db.exec(`DELETE FROM reading_progress WHERE doc_id=${id}`);
});
test('progress and marks are separate per user and validated',async()=>{
  assert.equal((await a.request('/reading/progress?doc_id='+shelfDoc)).progress,null);
  const saved=await a.request('/reading/progress','PUT',{doc_id:shelfDoc,chapter:1,paragraph:1});
  assert.equal(saved.progress.chapter,1);assert.ok(saved.progress.percent>0&&saved.progress.percent<100);
  await a.request('/reading/progress','PUT',{doc_id:shelfDoc,chapter:9,paragraph:0},404);
  await a.request('/reading/progress','PUT',{doc_id:shelfDoc,chapter:1,paragraph:5},400);
  assert.equal((await b.request('/reading/progress?doc_id='+shelfDoc)).progress,null);
  assert.equal((await b.request('/reading/progress')).items.length,0);
  const mine=await a.request('/reading/progress');assert.equal(mine.items[0].doc_id,shelfDoc);assert.equal(mine.items[0].finished,false);
  const done=await a.request('/reading/progress','PUT',{doc_id:shelfDoc,chapter:2,paragraph:0,finished:true});assert.equal(done.progress.percent,100);
  assert.equal((await a.request('/reading/progress','PUT',{doc_id:shelfDoc,chapter:2,paragraph:1})).progress.finished,true);
  assert.equal((await a.request('/reading/docs')).docs.find(d=>d.id===shelfDoc).progress.finished,true);
  const mark=await a.request('/reading/marks','POST',{doc_id:shelfDoc,chapter:0,paragraph:1,kind:'highlight',quote:'Alice sentence 0 is short.',note:'nice'},201);
  const bookmark=await a.request('/reading/marks','POST',{doc_id:shelfDoc,chapter:0,paragraph:0,kind:'bookmark'},201);
  assert.equal((await a.request('/reading/marks','POST',{doc_id:shelfDoc,chapter:0,paragraph:0,kind:'bookmark'},200)).id,bookmark.id);
  await a.request('/reading/marks','POST',{doc_id:shelfDoc,chapter:0,paragraph:0,kind:'note',note:'x'.repeat(501)},400);
  await a.request('/reading/marks','POST',{doc_id:shelfDoc,chapter:0,paragraph:0,kind:'highlight'},400);
  await a.request('/reading/marks','POST',{doc_id:shelfDoc,chapter:7,paragraph:0,kind:'bookmark'},404);
  const listed=await a.request('/reading/marks?doc_id='+shelfDoc);assert.equal(listed.marks.length,2);assert.equal(listed.marks[0].kind,'bookmark');
  assert.equal((await b.request('/reading/marks?doc_id='+shelfDoc)).marks.length,0);
  await b.request('/reading/marks/'+mark.id,'DELETE',undefined,404);
  assert.equal((await a.request('/reading/marks?doc_id='+shelfDoc)).marks.length,2);
  await a.request('/reading/marks/'+mark.id,'DELETE');assert.equal((await a.request('/reading/marks?doc_id='+shelfDoc)).marks.length,1);
});
test('lookup resolves inflected words and saves SRS cards with the sentence',async()=>{
  await a.request('/reading/lookup?word=','GET',undefined,400);await a.request('/reading/lookup?word=a%20b%3B','GET',undefined,400);
  const hit=await a.request('/reading/lookup?word=Itineraries');
  assert.equal(hit.found,true);assert.equal(hit.base,'itinerary');assert.ok(hit.entry.meaning_vi);assert.equal(hit.saved,false);
  assert.equal((await a.request('/reading/lookup?word=zzzqqq')).found,false);
  await a.request('/reading/cards','POST',{word:'zzzqqq'},404);
  const sentence='They checked the itineraries before the trip.';
  await a.request('/reading/cards','POST',{word:'itineraries',context:sentence});
  const rows=server.db.prepare("SELECT direction,context FROM review_cards WHERE word='itinerary' ORDER BY direction").all();
  assert.deepEqual(rows.map(r=>r.direction),['en_vi','vi_en']);assert.equal(rows[0].context,sentence);
  assert.equal((await a.request('/reading/lookup?word=itinerary')).saved,true);assert.equal((await b.request('/reading/lookup?word=itinerary')).saved,false);
  const course=await a.request('/reading/lookup?word=neighbors');assert.equal(course.found,true);
  await a.request('/reading/cards','POST',{word:'neighbors',context:'My neighbors are kind.',exam:'ielts'});
  const custom=server.db.prepare("SELECT exam,entry_json FROM review_cards WHERE word='neighbor' AND direction='en_vi'").get();
  assert.equal(custom.exam,'ielts');assert.ok(JSON.parse(custom.entry_json).meaning_vi);
});
test('reading sessions add activity time and a capped WPM',async()=>{
  await a.request('/reading/sessions','POST',{doc_id:99999},404);
  const s1=await a.request('/reading/sessions','POST',{doc_id:shelfDoc});
  await b.request(`/reading/sessions/${s1.id}/finish`,'POST',{seconds:5,words:10},404);
  server.db.prepare('UPDATE reading_sessions SET started_at=started_at-100 WHERE id=?').run(s1.id);
  const done=await a.request(`/reading/sessions/${s1.id}/finish`,'POST',{seconds:60,words:100});
  assert.equal(done.seconds,60);assert.equal(done.words,100);assert.equal(done.wpm,100);
  assert.equal((await a.request(`/reading/sessions/${s1.id}/finish`,'POST',{seconds:1,words:1})).seconds,60);
  const activity=server.db.prepare('SELECT SUM(seconds) s FROM activity WHERE user_id=(SELECT id FROM users WHERE username=?)').get('rd_a').s;assert.equal(activity,60);
  const stats=await a.request('/reading/sessions');assert.equal(stats.sessions,1);assert.equal(stats.avg_wpm,100);assert.equal((await b.request('/reading/sessions')).sessions,0);
});
test('source outages return 502 while saved documents stay readable',async()=>{
  stub.state.fail=true;
  try{
    const stale=await a.request('/reading/news?refresh=1');assert.equal(stale.stale,true);assert.equal(stale.items.length,4);
    const offline=await a.request('/reading/news?feed=health');assert.equal(offline.offline,true);assert.ok(offline.items.length>=2&&offline.items.every(i=>i.saved));
    await a.request('/reading/books/search?q=unseen','GET',undefined,502);
    assert.equal((await a.request('/reading/books/search?q=holmes')).results.length,4);
    await a.request('/reading/docs/import','POST',{kind:'news',source_id:'1007'},502);
    await a.request('/reading/docs/import','POST',{kind:'book',source_id:'9001'},200);
    await a.request('/reading/docs/import','POST',{kind:'book',source_id:'35'},502);
    const doc=await a.request('/reading/docs/'+shelfDoc);assert.equal(doc.chapters.length,3);
    assert.ok((await a.request(`/reading/docs/${shelfDoc}/chapters/0`)).paragraphs.length>0);
  }finally{stub.state.fail=false;}
});
test('image proxy serves and caches allowed images and refuses everything else',async()=>{
  const get=(url,cookie=a.cookie)=>fetch(server.base+'/api/reading/image?u='+encodeURIComponent(url),{headers:{Cookie:cookie}});
  assert.equal((await get(stub.base+'/img/lead.png','')).status,401);
  const news=await a.request('/reading/news');
  assert.equal(news.items[0].image.url,stub.base+'/img/lead.png');assert.equal(news.items[1].image,null);
  const before=stub.hits.image;
  for(let i=0;i<2;i++){
    const res=await get(news.items[0].image.url);
    assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'image/png');
    assert.equal(res.headers.get('cache-control'),'private, max-age=604800');assert.equal(res.headers.get('x-content-type-options'),'nosniff');
    assert.ok((await res.arrayBuffer()).byteLength>0);
  }
  assert.equal(stub.hits.image,before+1);
  const cover=(await a.request('/reading/books/shelf')).books[0].image.url;
  assert.equal((await get(cover)).status,200);
  const evil=stub.hits.evil;
  for(const bad of ['https://evil.example/a.png','http://127.0.0.1:1/a.png','file:///etc/passwd'])assert.equal((await get(bad)).status,400,bad);
  for(const bad of ['away','fake','huge'])assert.equal((await get(stub.base+'/img/'+bad+'.png')).status,502,bad);
  assert.equal(stub.hits.evil,evil);
});
