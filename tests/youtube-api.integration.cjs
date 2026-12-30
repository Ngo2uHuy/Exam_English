const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
const {startStub}=require('./youtube-stub.cjs');
const G='AAAAAAAAAAA',NOCAP='BBBBBBBBBBB',IOSONLY='EEEEEEEEEEE';
let stub,keyed,quota,plain,a,q,p;
const register=async(server,username)=>{const c=client(server.base);await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);return c;};
before(async()=>{
  stub=await startStub();
  keyed=await startServer({env:{YOUTUBE_BASE_URL:stub.base,YOUTUBE_API_BASE_URL:stub.base,YOUTUBE_API_KEY:'secret-test-key'}});
  quota=await startServer({env:{YOUTUBE_BASE_URL:stub.base,YOUTUBE_API_BASE_URL:stub.base,YOUTUBE_API_KEY:'quota-key'}});
  plain=await startServer({env:{YOUTUBE_BASE_URL:stub.base,YOUTUBE_API_BASE_URL:stub.base,YOUTUBE_API_KEY:''}});
  a=await register(keyed,'yt_api_a');q=await register(quota,'yt_api_q');p=await register(plain,'yt_api_p');
});
after(async()=>{await keyed?.stop();await quota?.stop();await plain?.stop();await stub?.stop();});
test('with a key, search uses Data API v3 (search.list + videos.list) and never leaks the key',async()=>{
  const scraped=stub.hits.results;
  const r=await a.request('/youtube/search?q=official-one');
  assert.equal(stub.hits.results,scraped,'scraper not used');
  assert.deepEqual(r.results.map(v=>v.video_id),[G]);
  assert.equal(r.results[0].title,'Official & API talk');assert.equal(r.results[0].duration,'1:02:03');assert.equal(r.results[0].views,'4,321 views');
  assert.equal(r.results[0].thumbnail,`https://i.ytimg.com/vi/${G}/mqdefault.jpg`);
  assert.equal(stub.last.apiKey,'secret-test-key');
  const s=stub.last.apiSearch;
  assert.equal(s.get('part'),'snippet');assert.equal(s.get('type'),'video');assert.equal(s.get('videoCaption'),'closedCaption');assert.equal(s.get('maxResults'),'24');assert.equal(s.get('relevanceLanguage'),'en');assert.equal(s.get('q'),'official-one');
  assert.equal(stub.last.apiVideos.get('part'),'contentDetails,statistics');
  assert.equal(JSON.stringify(r).includes('secret-test-key'),false);
  const before=stub.hits.api;await a.request('/youtube/search?q=official-one');assert.equal(stub.hits.api,before,'cached');
});
test('quota exhausted falls back to scraping',async()=>{
  const before=stub.hits.results;
  const r=await q.request('/youtube/search?q=fallback-one');
  assert.ok(stub.hits.results>before);assert.equal(r.results[0].video_id,G);assert.equal(r.results[0].duration,'4:12');
});
test('no key never calls the Data API',async()=>{
  const before=stub.hits.api;
  await p.request('/youtube/search?q=plain-one');assert.equal(stub.hits.api,before);
});
test('caption import retries with the IOS client when ANDROID returns no tracks',async()=>{
  stub.last.clients.length=0;
  const made=await p.request('/youtube/import','POST',{video_id:IOSONLY},201);
  assert.deepEqual(stub.last.clients.slice(0,2),['ANDROID','IOS']);assert.ok(made.line_count>=1);
  stub.last.clients.length=0;
  await p.request('/youtube/import','POST',{video_id:NOCAP},422);
  assert.deepEqual(stub.last.clients,['ANDROID','IOS']);
});
