// E7 sentence mining in Chromium: tapping a word in a study passage and in a submitted practice
// passage saves one card that keeps the source sentence.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {openPage}=require('./nav-helper.cjs');
let server,browser,api;
before(async()=>{
  server=await startServer();api=client(server.base);
  await api.request('/auth/register','POST',{username:'mine_ui',password:'test-password-123',display_name:'Miner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();});
async function open(hash=''){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page=await context.newPage(),errors=[];page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.base+hash);
  return {page,async close(){await context.close();assert.deepEqual(errors,[]);}};
}
// First passage word the dictionary knows and the learner has no card for yet.
async function unsaved(page){
  const tokens=await page.locator('.passage .study-word').allInnerTexts();
  for(const [index,token] of tokens.entries()){
    if(token.length<5)continue;
    const hit=await api.request('/reading/lookup?word='+encodeURIComponent(token));
    if(hit.found&&!hit.saved)return {index,token,base:hit.base};
  }
  assert.fail('no unsaved word in the passage');
}
const contexts=word=>server.db.prepare('SELECT context FROM review_cards WHERE word=?').all(word).map(r=>r.context);
async function check(page,{index,token,base}){
  const node=page.locator('.passage .study-word').nth(index);
  await node.click();
  await page.getByText('Đã thêm SRS.',{exact:false}).waitFor();
  const saved=contexts(base);
  assert.equal(saved.length,2);
  assert.ok(saved[0].includes(token),saved[0]);
  const flat=text=>text.replace(/\s+/g,' ');
  const passages=await page.locator('.passage').allTextContents();
  assert.ok(passages.some(p=>flat(p).includes(flat(saved[0]))),saved[0]);
  await node.click();
  await page.getByText('Đã có thẻ ôn.',{exact:false}).waitFor();
  assert.deepEqual(contexts(base),saved);
}

test('study passage: tap saves the word with its sentence once',async()=>{
  const s=await open(),p=s.page;
  try{
    await p.getByRole('heading',{name:'Hôm nay bạn muốn học gì?'}).waitFor();
    await openPage(p,'Đọc/nghe mở rộng');
    await p.getByRole('button',{name:'Mở bài',exact:true}).first().click();
    await p.getByLabel('Chế độ',{exact:true}).selectOption('scan');
    await p.getByRole('button',{name:'Bắt đầu phiên',exact:true}).click();
    await p.locator('.passage .study-word').first().waitFor();
    await check(p,await unsaved(p));
  }finally{await s.close();}
});

test('practice passage: words are tappable only after submitting',async()=>{
  const attempt=await api.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part7_single'});
  let s=await open('/#/practice/'+attempt.attempt_id);
  try{
    await s.page.locator('.passage').first().waitFor();
    assert.equal(await s.page.locator('.passage .study-word').count(),0);
  }finally{await s.close();}
  const answers=Object.fromEntries(attempt.item.questions.map(q=>[q.id,q.labels?.[0]??'A']));
  const quote=attempt.item.passages[0].text.slice(0,40);
  const evidence=Object.fromEntries(attempt.item.questions.map(q=>[q.id,quote]));
  await api.request(`/practice/${attempt.attempt_id}/submit`,'POST',{answers,evidence});
  s=await open('/#/practice/'+attempt.attempt_id);
  try{
    await s.page.locator('.passage .study-word').first().waitFor();
    await check(s.page,await unsaved(s.page));
  }finally{await s.close();}
});
