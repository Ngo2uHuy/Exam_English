const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
const {startStub}=require('./youtube-stub.cjs');
let server,stub,a,b,anonymous;
const panel='0:00\n[Music]\n0:05\nThe committee approved the budget yesterday.\n0:10 Contracts require careful review.\n0:16\nThanks for watching everyone today.\n';
const vi='0:05\nỦy ban đã phê duyệt ngân sách hôm qua.\n0:10 Hợp đồng cần xem xét cẩn thận.\n';
before(async()=>{
  stub=await startStub();server=await startServer({env:{YOUTUBE_BASE_URL:stub.base,YOUTUBE_API_KEY:''}});a=client(server.base);b=client(server.base);anonymous=client(server.base);
  for(const [c,username]of [[a,'yt_a'],[b,'yt_b']])await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
});
after(async()=>{await server?.stop();await stub?.stop();});
const add=(c,body,expected=201)=>c.request('/youtube/videos','POST',{url:'https://youtu.be/dQw4w9WgXcQ',title:'Demo',transcript:panel,...body},expected);
test('requires login and the custom request header; CSP only opens frames to youtube-nocookie',async()=>{
  await anonymous.request('/youtube/videos','GET',undefined,401);
  const noHeader=await fetch(server.base+'/api/youtube/videos',{method:'POST',headers:{Cookie:a.cookie,'Content-Type':'application/json'},body:'{}'});
  assert.equal(noHeader.status,403);
  const csp=(await fetch(server.base+'/')).headers.get('content-security-policy');
  assert.match(csp,/frame-src https:\/\/www\.youtube-nocookie\.com;/);assert.match(csp,/script-src 'self';/);assert.match(csp,/img-src 'self' https:\/\/i\.ytimg\.com;/);
});
test('URL, transcript formats and limits are validated at the boundary',async()=>{
  for(const url of ['https://example.com/watch?v=dQw4w9WgXcQ','https://www.youtube.com/watch?v=short',''])await add(a,{url},400);
  for(const url of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ','https://m.youtube.com/shorts/dQw4w9WgXcQ','https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'])assert.equal((await add(a,{url})).video_id,'dQw4w9WgXcQ');
  await add(a,{transcript:'no timestamps here'},400);await add(a,{title:'x'.repeat(121)},400);
  await add(a,{transcript:'0:01\n'+'a'.repeat(501)},400);
  await add(a,{transcript:Array.from({length:2001},(_,i)=>`${Math.floor(i/60)}:${String(i%60).padStart(2,'0')}\nx`).join('\n')},400);
  const srt=await add(a,{transcript:'1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld\n'});assert.equal(srt.line_count,2);
  const vtt=await add(a,{transcript:'WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n\n00:03.000 --> 00:04.000\nWorld\n'});assert.equal(vtt.line_count,2);
  // Larger than the app-wide 64 KB body limit but within the 256 KB transcript limit.
  const big=Array.from({length:1500},(_,i)=>`${Math.floor(i/60)}:${String(i%60).padStart(2,'0')}\n${'word '.repeat(20)}`).join('\n');
  assert.ok(big.length>64*1024&&big.length<256*1024);assert.equal((await add(a,{transcript:big})).line_count,1500);
  await add(a,{transcript:'0:00\nx\n'.repeat(1)+' '.repeat(257*1024)},400);
});
test('video detail hides cloze answers, checks every mode and stays private per user',async()=>{
  const {id,line_count}=await add(b,{translation:vi});assert.equal(line_count,3);
  const d=await b.request('/youtube/videos/'+id);assert.equal(d.lines[0].start,5);assert.equal(d.lines[0].end,10);assert.equal(d.lines[0].has_vi,true);assert.equal(d.lines[2].has_vi,false);
  assert.equal(d.lines[2].end,21);
  const cloze=d.lines[0].cloze;assert.ok(cloze.blanks>=1&&cloze.text.includes('_____'));assert.equal(cloze.answers,undefined);assert.equal(JSON.stringify(cloze).includes('answer'),false);
  const listen=await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'listen',input:'the committee approved the budget yesterday'});assert.equal(listen.result.accuracy,1);
  const speak=await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'speak',input:'the committee'});assert.ok(speak.result.accuracy<1);
  const answers=d.lines[0].text.split(/\s+/).filter((_,i)=>cloze.text.split(/\s+/)[i].includes('_____')).map(w=>w.replace(/[^A-Za-z']/g,''));
  const good=await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'read',input:answers.join(' | ').toUpperCase()});assert.equal(good.result.correct,true);
  const bad=await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'read',input:'nope'});assert.equal(bad.result.correct,false);
  const tr=await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'translate',input:'Ủy ban đã phê duyệt ngân sách hôm qua.'});
  assert.equal(tr.result.overlap,1);assert.ok(tr.result.reference.includes('Ủy ban'));assert.ok(tr.result.note_vi.includes('không phải điểm'));
  const plain=await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'translate',input:'Uy ban da phe duyet ngan sach hom qua'});assert.ok(plain.result.overlap<1);assert.equal(plain.result.overlap_no_diacritics,1);
  await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:99,mode:'listen',input:'x'},404);
  await b.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'bogus',input:'x'},400);
  const list=await b.request('/youtube/videos');assert.equal(list.videos[0].attempts.translate,2);assert.equal(list.videos[0].attempts.listen,1);
  // Other users cannot see, check, grade or delete it.
  await a.request('/youtube/videos/'+id,'GET',undefined,404);
  await a.request(`/youtube/videos/${id}/check`,'POST',{line_index:0,mode:'listen',input:'x'},404);
  await a.request(`/youtube/attempts/${tr.attempt_id}/ai`,'POST',{},404);
  await a.request('/youtube/videos/'+id,'DELETE',undefined,404);
  assert.ok(!(await a.request('/youtube/videos')).videos.some(v=>v.id===id));
  // AI is refused for non-translation attempts before any provider or quota is touched.
  await b.request(`/youtube/attempts/${listen.attempt_id}/ai`,'POST',{},400);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM ai_usage').get().n,0);
  await b.request('/youtube/videos/'+id,'DELETE');
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM youtube_attempts').get().n,0);
});

const G='AAAAAAAAAAA',NOCAP='BBBBBBBBBBB',EVIL='CCCCCCCCCCC',ASR='DDDDDDDDDDD';
test('search needs login, validates input, builds thumbnails itself and caches',async()=>{
  await anonymous.request('/youtube/search?q=ted','GET',undefined,401);
  await a.request('/youtube/search?q=','GET',undefined,400);
  await a.request('/youtube/search?q='+'x'.repeat(101),'GET',undefined,400);
  const r=await a.request('/youtube/search?q='+encodeURIComponent('  TED-Ed  talks '));
  assert.deepEqual(r.results.map(v=>v.video_id),[G,NOCAP,EVIL,ASR]);
  assert.equal(r.results[0].title,'Great talk about budgets');assert.equal(r.results[0].duration,'4:12');assert.equal(r.results[0].channel,'TED-Ed');
  for(const v of r.results)assert.equal(v.thumbnail,`https://i.ytimg.com/vi/${v.video_id}/mqdefault.jpg`);
  assert.ok(!JSON.stringify(r).includes('evil.invalid'));
  const before=stub.hits.results;assert.ok(before>=1);
  assert.equal(stub.last.search,'ted-ed talks'.replace('ted-ed','TED-Ed'));assert.equal(stub.last.sp,'EgIoAQ%253D%253D');
  assert.match(stub.last.cookie,/CONSENT=YES\+1/);assert.match(stub.last.ua,/Mozilla/);
  await a.request('/youtube/search?q='+encodeURIComponent('ted-ed TALKS'));
  assert.equal(stub.hits.results,before,'second search served from cache');
});
test('unrecognised search page gives a Vietnamese 502 hint',async()=>{
  const e=await b.request('/youtube/search?q=consent-page','GET',undefined,502);
  assert.match(e.error,/dán link trực tiếp/);
});
test('search is throttled per user',async()=>{
  const c=client(server.base);await c.request('/auth/register','POST',{username:'yt_c',password:'test-password-123',display_name:'c'},201);
  for(let i=0;i<30;i++)await c.request('/youtube/search?q=throttle'+i);
  await c.request('/youtube/search?q=throttle-more','GET',undefined,429);
});
test('import downloads English captions with Vietnamese reference and never duplicates',async()=>{
  await anonymous.request('/youtube/import','POST',{video_id:G},401);
  await a.request('/youtube/import','POST',{video_id:'short'},400);
  const made=await a.request('/youtube/import','POST',{video_id:G,title:'Picked title'},201);
  assert.equal(made.title,'Picked title');assert.equal(made.existing,false);assert.equal(made.line_count,3);
  assert.equal(stub.last.playerClient,'ANDROID');
  const d=await a.request('/youtube/videos/'+made.id);
  assert.equal(d.lines[0].text,'Welcome to the budget meeting.');assert.equal(d.lines[0].has_vi,true);assert.equal(d.lines[2].has_vi,false);
  assert.ok(!d.lines.some(l=>/music/i.test(l.text)));
  const again=await a.request('/youtube/import','POST',{video_id:G},200);
  assert.equal(again.id,made.id);assert.equal(again.existing,true);
  assert.equal((await a.request('/youtube/videos')).videos.filter(v=>v.video_id===G).length,1);
  // Another account gets its own copy and cannot read the first one.
  const other=await b.request('/youtube/import','POST',{video_id:G},201);assert.notEqual(other.id,made.id);
  await b.request('/youtube/videos/'+made.id,'GET',undefined,404);
  await a.request('/youtube/videos/'+other.id,'DELETE',undefined,404);
  // Auto captions without a title use the player's title, ASR fragments become sentences.
  const asr=await a.request('/youtube/import','POST',{video_id:ASR},201);assert.equal(asr.title,'Auto captioned video');
  const ad=await a.request('/youtube/videos/'+asr.id);assert.ok(ad.lines.length>=1&&ad.lines.length<=2);assert.ok(ad.lines[0].text.split(' ').length>5);
});
test('missing captions or a foreign caption host answer 422 needs_transcript and save nothing',async()=>{
  const before=(await a.request('/youtube/videos')).videos.length;
  for(const id of [NOCAP,EVIL]){
    const e=await a.request('/youtube/import','POST',{video_id:id},422);
    assert.equal(e.needs_transcript,true);assert.match(e.error,/phụ đề/);
  }
  assert.equal(stub.hits.evil,0,'foreign caption host must never be contacted');
  assert.equal((await a.request('/youtube/videos')).videos.length,before);
  // The paste path still works for the same id.
  const manual=await add(a,{url:'https://youtu.be/'+NOCAP});assert.equal(manual.video_id,NOCAP);
});
test('write mode: offline score with keyword coverage, stored attempt, ownership and AI refusal paths',async()=>{
  const {id}=await add(b,{});
  const essay='The committee approved the budget yesterday. However, contracts require careful review because the payment is large and the thanks go to everyone.';
  const w=await b.request(`/youtube/videos/${id}/check`,'POST',{mode:'write',prompt_kind:'summary',input:essay});
  assert.equal(w.line_index,0);assert.equal(w.result.prompt_kind,'summary');assert.equal(w.result.length,'short');
  assert.ok(w.result.keywords.covered.includes('committee'));assert.ok(w.result.band_range.high>=w.result.band_range.low);
  await b.request(`/youtube/videos/${id}/check`,'POST',{mode:'write',prompt_kind:'nope',input:essay},400);
  await b.request(`/youtube/videos/${id}/check`,'POST',{mode:'write',prompt_kind:'opinion',input:'tiny'},400);
  await a.request(`/youtube/videos/${id}/check`,'POST',{mode:'write',prompt_kind:'opinion',input:essay},404);
  await a.request(`/youtube/attempts/${w.attempt_id}/ai`,'POST',{},404);
  assert.equal(server.db.prepare("SELECT COUNT(*) n FROM youtube_attempts WHERE mode='write'").get().n,1);
  assert.equal((await b.request('/youtube/videos')).videos.find(v=>v.id===id).attempts.write,1);
});
