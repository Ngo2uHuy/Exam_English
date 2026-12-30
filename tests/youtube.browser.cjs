// Chromium + actual Rust API + isolated SQLite. YouTube itself is never contacted.
const {test,before,after}=require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {startStub}=require('./youtube-stub.cjs');
let server,stub,browser,api;
before(async()=>{
  stub=await startStub();server=await startServer({env:{YOUTUBE_BASE_URL:stub.base,YOUTUBE_API_KEY:''}});api=client(server.base);
  await api.request('/auth/register','POST',{username:'yt_browser',password:'test-password-123',display_name:'Video Learner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();await stub?.stop();});
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
// Real YouTube hosts are never reached: images get a 1x1 PNG, the player iframe a stub page.
async function guard(context,external){
  await context.route(/^https?:\/\/[^/]*(youtube|ytimg|googlevideo)[^/]*\//,route=>{const url=route.request().url();external.push(url);return url.includes('ytimg.com')?route.fulfill({status:200,contentType:'image/png',body:PNG}):route.fulfill({status:200,contentType:'text/html',body:'<html><body>stub player</body></html>'});});
}
async function open(browser,viewport={width:1280,height:900}){
  const context=await browser.newContext({viewport}),external=[];
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  await guard(context,external);
  const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.base);await page.getByRole('heading',{name:'Hôm nay bạn muốn học gì?',exact:true}).waitFor();
  await openPage(page,'YouTube');
  return {context,page,errors,external};
}
test('one sentence runs through the chosen skills, then the round is summed up',async()=>{
  const {context,page,errors,external}=await open(browser);
  try{
    await page.getByText('Dán link/phụ đề thủ công',{exact:true}).click();
    await page.getByLabel('Link YouTube',{exact:true}).fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await page.getByLabel('Tiêu đề (tùy chọn)',{exact:true}).fill('Budget meeting');
    await page.getByLabel('Phụ đề tiếng Anh (có mốc giờ)',{exact:true}).fill('0:05\nThe committee approved the budget yesterday.\n0:10\nContracts require careful review.\n');
    await page.getByLabel('Phụ đề tiếng Việt (tùy chọn)',{exact:true}).fill('0:05\nỦy ban đã phê duyệt ngân sách hôm qua.\n0:10\nHợp đồng cần xem xét cẩn thận.\n');
    await page.getByRole('button',{name:'Thêm video',exact:true}).click();
    await page.getByRole('heading',{name:'Budget meeting',level:1}).waitFor();
    // Default mix, plus translation.
    for(const skill of ['Nghe','Đọc','Nói'])assert.equal(await page.getByRole('checkbox',{name:new RegExp('^'+skill)}).isChecked(),true,skill);
    await page.getByRole('checkbox',{name:/^Dịch/}).check();
    await page.getByText('Mỗi câu: Nghe → Đọc → Nói → Dịch. Đã học 0/2 câu.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Bắt đầu',exact:true}).click();
    await page.getByRole('heading',{name:'Câu 1/2',exact:true}).waitFor();
    assert.deepEqual(await page.getByRole('tab').allTextContents(),['Nghe','Đọc','Nói','Dịch']);
    assert.equal(await page.locator('.yt-transcript').isVisible(),false,'no transcript while listening');
    const frame=page.locator('iframe.yt-player');
    assert.equal(await frame.getAttribute('referrerpolicy'),'strict-origin-when-cross-origin');
    assert.equal(await frame.getAttribute('src'),'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&rel=0');
    // Listen
    await page.getByLabel('Câu bạn nghe được',{exact:true}).fill('the committee approved the yesterday');
    await page.getByRole('button',{name:'Bỏ qua bước này →',exact:true}).waitFor();
    await page.getByRole('button',{name:'Đối chiếu',exact:true}).click();
    await page.getByText(/^Khớp văn bản: 8\d%$/).waitFor();
    await page.getByRole('button',{name:'Tiếp: Đọc →',exact:true}).click();
    // The word missed by ear comes back in the next skill.
    await page.getByText('Bạn vừa nghe sót: budget. Để ý những từ này.',{exact:true}).waitFor();
    // Translate
    await page.getByRole('tab',{name:'Dịch',exact:true}).click();
    await page.locator('.yt-quote',{hasText:'The committee approved the budget yesterday.'}).waitFor();
    await page.getByLabel('Bản dịch của bạn',{exact:true}).fill('Ủy ban đã phê duyệt ngân sách hôm qua.');
    await page.getByRole('button',{name:'Kiểm tra offline',exact:true}).click();
    await page.getByText('Trùng từ có dấu 100%').waitFor();
    await page.getByRole('button',{name:'Chấm AI',exact:true}).waitFor();
    // Read: answer the cloze using the full transcript (the user's own text)
    await page.getByRole('tab',{name:'Đọc',exact:true}).click();
    const masked=await page.locator('.yt-quote').innerText();
    assert.ok(masked.includes('_____'));
    const original='The committee approved the budget yesterday.'.split(' '),maskedWords=masked.split(' ');
    const answers=original.filter((_,i)=>maskedWords[i].includes('_____')).map(w=>w.replace(/[^A-Za-z']/g,''));
    for(let n=0;n<answers.length;n++)await page.getByLabel(`Chỗ trống ${n+1}`,{exact:true}).fill(answers[n]);
    await page.getByRole('button',{name:'Kiểm tra',exact:true}).click();
    await page.getByText('Chính xác!',{exact:true}).waitFor();
    await page.locator('.yt-transcript .study-word',{hasText:'committee'}).first().click();
    await page.getByLabel('Cụm tiếng Anh',{exact:true}).waitFor();
    // Speak: leaving the step ends it; skipping to the end shows the result.
    await page.getByRole('button',{name:'Tiếp: Nói →',exact:true}).click();
    await page.getByLabel('Transcript câu bạn nói',{exact:true}).fill('the committee approved the budget yesterday');
    await page.getByRole('button',{name:'Đối chiếu',exact:true}).click();await page.getByText('Khớp văn bản: 100%').waitFor();
    await page.getByRole('button',{name:'Tiếp: Dịch →',exact:true}).click();
    await page.getByRole('button',{name:'Bỏ qua bước này →',exact:true}).click();
    await page.getByRole('heading',{name:'Câu 2/2',exact:true}).waitFor();
    for(let n=0;n<3;n++)await page.getByRole('button',{name:'Bỏ qua bước này →',exact:true}).click();
    await page.getByRole('button',{name:'Kết thúc lượt',exact:true}).click();
    await page.getByRole('heading',{name:'Kết quả lượt học',exact:true}).waitFor();
    await page.getByText('Đã làm 4/8 bước.',{exact:true}).waitFor();
    assert.match(await page.locator('.yt-scores').innerText(),/Nghe\s+đúng 8\d% · 1 câu/);
    // Coming back resumes at the sentence not finished yet.
    await page.getByRole('button',{name:'Đổi kỹ năng',exact:true}).click();
    await page.getByText('Mỗi câu: Nghe → Đọc → Nói → Dịch. Đã học 1/2 câu.',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Bắt đầu từ',{exact:true}).inputValue(),'1');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(external.every(u=>u.startsWith('https://www.youtube-nocookie.com/embed/')||u.startsWith('https://i.ytimg.com/')),external.join());
  }finally{await context.close();}
  assert.deepEqual(errors,[]);
});

test('search, pick a card, choose a skill and start; going back keeps the results',async()=>{
  const {context,page,errors,external}=await open(browser);
  try{
    await page.getByLabel('Tìm video YouTube',{exact:true}).fill('TED-Ed talks');
    await page.getByLabel('Tìm video YouTube',{exact:true}).press('Enter');
    await page.locator('.yt-card').nth(3).waitFor();
    assert.equal(await page.locator('.yt-card').count(),4);
    assert.equal(await page.locator('.yt-card .yt-duration').first().innerText(),'4:12');
    assert.match(await page.locator('.yt-card img').first().getAttribute('src'),/^https:\/\/i\.ytimg\.com\/vi\/AAAAAAAAAAA\/mqdefault\.jpg$/);
    assert.equal(await page.locator('.yt-card img').first().getAttribute('loading'),'lazy');
    await page.getByRole('button',{name:'Mở video Great talk about budgets'}).click();
    await page.getByRole('heading',{name:'Great talk about budgets',level:1}).waitFor();
    for(const skill of ['Nghe','Nói','Đọc','Viết','Dịch'])await page.getByRole('checkbox',{name:new RegExp('^'+skill)}).waitFor();
    assert.equal(await page.locator('.yt-panel').isVisible(),false);
    for(const skill of ['Nghe','Đọc','Nói'])await page.getByRole('checkbox',{name:new RegExp('^'+skill)}).uncheck();
    assert.equal(await page.getByRole('button',{name:'Bắt đầu',exact:true}).isDisabled(),true);
    await page.getByRole('checkbox',{name:/^Viết/}).check();
    await page.getByRole('button',{name:'Bắt đầu',exact:true}).click();
    await page.getByRole('heading',{name:'Viết về video',exact:true}).waitFor();
    await page.getByLabel('Bài viết của bạn',{exact:true}).fill('The committee approved the budget yesterday. However, contracts require careful review because the payment is large.');
    await page.getByText('Tóm tắt nội dung video trong 80–150 từ',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Chấm offline',exact:true}).click();
    await page.getByText(/chưa đủ độ dài/).waitFor();
    await page.getByRole('button',{name:'Chấm AI',exact:true}).waitFor();
    await page.getByRole('button',{name:'← Kết quả tìm kiếm',exact:true}).click();
    await page.locator('.yt-card').nth(3).waitFor();
    assert.equal(stub.hits.results,1,'results kept without searching again');
    assert.equal(await page.getByLabel('Tìm video YouTube',{exact:true}).inputValue(),'TED-Ed talks');
    assert.ok(external.every(u=>u.startsWith('https://www.youtube-nocookie.com/embed/')||u.startsWith('https://i.ytimg.com/vi/')),external.join());
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await context.close();}
  assert.deepEqual(errors,[]);
});
test('no captions: 422 opens the paste form with the link and title filled in; mobile has one column',async()=>{
  const {context,page,errors}=await open(browser,{width:390,height:800});
  try{
    await page.getByLabel('Tìm video YouTube',{exact:true}).fill('TED-Ed talks');
    await page.getByRole('button',{name:'Tìm',exact:true}).click();
    await page.locator('.yt-card').nth(3).waitFor();
    const columns=await page.locator('.yt-grid').evaluate(g=>getComputedStyle(g).gridTemplateColumns.split(' ').length);
    assert.equal(columns,1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('button',{name:'Mở video No captions here'}).click();
    await page.getByText(/Dán phụ đề vào form bên dưới/).waitFor();
    assert.match(await page.getByLabel('Link YouTube',{exact:true}).inputValue(),/watch\?v=BBBBBBBBBBB$/);
    assert.equal(await page.getByLabel('Tiêu đề (tùy chọn)',{exact:true}).inputValue(),'No captions here');
    await page.getByLabel('Phụ đề tiếng Anh (có mốc giờ)',{exact:true}).fill('0:01\nHello everyone today.\n0:05\nThanks for watching.\n');
    await page.getByRole('button',{name:'Thêm video',exact:true}).click();
    await page.getByRole('heading',{name:'No captions here',level:1}).waitFor();
  }finally{await context.close();}
  assert.deepEqual(errors,[]);
});
