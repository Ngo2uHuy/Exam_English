// Chromium + real Rust API + isolated SQLite: layout, study stopwatch, heartbeat and lesson countdown.
const {test,before,after}=require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {startStub}=require('./youtube-stub.cjs');
let server,stub,browser,api;
before(async()=>{
  stub=await startStub();server=await startServer({env:{YOUTUBE_BASE_URL:stub.base}});api=client(server.base);
  await api.request('/auth/register','POST',{username:'ui_learner',password:'test-password-123',display_name:'UI Learner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();await stub?.stop();});
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
async function open({width=1280,height=900,clock=false,cookie=api.cookie,name='Hôm nay bạn muốn học gì?'}={}){
  const context=await browser.newContext({viewport:{width,height}});
  await context.addCookies([{name:'ee_session',value:cookie.split('=')[1],url:server.base}]);
  await context.route(/^https?:\/\/[^/]*(youtube|ytimg|googlevideo)[^/]*\//,route=>route.request().url().includes('ytimg.com')?route.fulfill({status:200,contentType:'image/png',body:PNG}):route.fulfill({status:200,contentType:'text/html',body:'<html><body>stub</body></html>'}));
  const page=await context.newPage();page.setDefaultTimeout(10000);
  if(clock)await page.clock.install();
  await page.goto(server.base);await page.getByRole('heading',{name,exact:true}).waitFor();
  return {context,page};
}
const noOverflow=page=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
async function shot(page,name){const dir=process.env.EXAM_ENGLISH_SCREENSHOT_DIR;if(!dir)return;fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,name+'.png'),fullPage:true});}
const session=page=>page.locator('.study-session').innerText();

test('study stopwatch counts, pauses and resumes',async()=>{
  const {context,page}=await open({clock:true});
  try{
    await page.clock.runFor(5000);
    assert.equal(await session(page),'Phiên 00:05');
    await page.getByRole('button',{name:'Tạm dừng học',exact:true}).click();
    await page.clock.runFor(10000);
    assert.equal(await session(page),'Phiên 00:05');
    await page.getByRole('button',{name:'Tiếp tục học',exact:true}).click();
    await page.clock.runFor(3000);
    assert.match(await session(page),/^Phiên 00:0[78]$/);
    // No interaction for over five minutes: the stopwatch stops by itself.
    await page.clock.runFor(330000);
    const idle=await session(page);await page.clock.runFor(20000);
    assert.equal(await session(page),idle);
    assert.ok(idle<'Phiên 05:30',idle);
  }finally{await context.close();}
});

test('heartbeat is stored per user and cannot be inflated',async()=>{
  const {context,page}=await open({clock:true});
  try{
    const sum=()=>server.db.prepare("SELECT COALESCE(SUM(seconds),0) s FROM study_time WHERE user_id=1").get().s,start=sum();
    await page.clock.runFor(31000);
    let stored=0;
    for(let n=0;n<30&&!stored;n++){stored=sum()-start;if(!stored)await new Promise(r=>setTimeout(r,100));}
    assert.ok(stored>=1&&stored<=35,`stored ${stored}`);
    const before=(await api.request('/timer/today')).seconds;
    const burst=await api.request('/timer/heartbeat','POST',{seconds:600});
    assert.ok(burst.accepted<=6,`accepted ${burst.accepted}`);
    assert.ok((await api.request('/timer/today')).seconds-before<=6);
    assert.equal((await api.request('/timer/today')).daily_minutes,45);
  }finally{await context.close();}
  const other=client(server.base);
  await other.request('/auth/register','POST',{username:'ui_other',password:'test-password-123',display_name:'Other'},201);
  assert.equal((await other.request('/timer/today')).seconds,0);
});

test('lesson countdown changes minutes, reports expiry and does not lock the exercise',async()=>{
  const {context,page}=await open({clock:true});
  try{
    await openPage(page,'Luyện Viết');
    await page.getByRole('button',{name:'Mở đề',exact:true}).first().click();
    const box=page.locator('.countdown').filter({hasText:'Thời gian viết'});
    await box.waitFor();
    await box.getByLabel('Số phút Thời gian viết',{exact:true}).fill('2');await box.getByLabel('Số phút Thời gian viết',{exact:true}).blur();
    assert.equal(await box.locator('.countdown-clock').innerText(),'02:00');
    await box.getByRole('button',{name:'Bắt đầu đếm giờ',exact:true}).click();
    await page.clock.runFor(30000);
    assert.equal(await box.locator('.countdown-clock').innerText(),'01:30');
    await box.getByRole('button',{name:'Tạm dừng đếm giờ',exact:true}).click();
    await page.clock.runFor(30000);
    assert.equal(await box.locator('.countdown-clock').innerText(),'01:30');
    await box.getByRole('button',{name:'Tiếp tục đếm giờ',exact:true}).click();
    await page.clock.runFor(95000);
    assert.ok(await box.evaluate(n=>n.classList.contains('expired')));
    await box.getByText('Hết giờ',{exact:false}).waitFor();
    assert.equal(await page.locator('textarea').first().isEnabled(),true);
    await box.getByRole('button',{name:'Đặt lại giờ',exact:true}).click();
    assert.equal(await box.locator('.countdown-clock').innerText(),'02:00');
  }finally{await context.close();}
});

for(const [label,width,height] of [['desktop',1280,900],['mobile',375,800]])test(`main pages fit without horizontal scroll at ${width}px`,async()=>{
  const {context,page}=await open({width,height});
  try{
    await shot(page,`${label}-dashboard`);assert.ok(await noOverflow(page),'dashboard');
    await openPage(page,'Luyện tập');
    await page.getByRole('button',{name:'Luyện phần này →'}).first().click();
    await page.locator('.question').first().waitFor();
    await shot(page,`${label}-reading`);assert.ok(await noOverflow(page),'reading');
    await openPage(page,'Luyện Viết');await page.getByRole('button',{name:'Mở đề',exact:true}).first().click();
    await page.locator('.countdown').first().waitFor();
    await shot(page,`${label}-writing`);assert.ok(await noOverflow(page),'writing');
    await openPage(page,'Thi thử & chẩn đoán');await page.getByRole('button',{name:'Bắt đầu bài mới'}).first().click();
    await page.locator('.test-bar').waitFor();
    await shot(page,`${label}-mock`);assert.ok(await noOverflow(page),'mock');
    await openPage(page,'Ôn flashcard');
    await page.waitForTimeout(400);
    await shot(page,`${label}-flashcard`);assert.ok(await noOverflow(page),'flashcard');
    await openPage(page,'YouTube');
    await page.getByLabel('Tìm video YouTube',{exact:true}).fill('TED-Ed talks');
    await page.getByRole('button',{name:'Tìm',exact:true}).click();
    await page.locator('.yt-card').first().waitFor();
    await shot(page,`${label}-youtube`);assert.ok(await noOverflow(page),'youtube');
  }finally{await context.close();}
});

test('sign-in page fits both viewports',async()=>{
  for(const [label,width,height] of [['desktop',1280,900],['mobile',375,800]]){
    const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage();
    try{await page.goto(server.base);await page.getByRole('button',{name:'Đăng nhập',exact:true}).waitFor();await shot(page,`${label}-login`);assert.ok(await noOverflow(page));}
    finally{await context.close();}
  }
});

test('listening practice budget counts transcript words, not line objects',async()=>{
  const attempt=await api.request('/practice','POST',{exam:'toeic',skill:'listening',section:'part3',mode:'drill'});
  const words=attempt.item.audio_script.map(line=>line.text).join(' ').split(/\s+/).length;
  const seconds=Math.max(60,Math.round(words*.4)+attempt.item.questions.length*15);
  assert.ok(seconds>60,'part 3 scripts are long enough to exceed the 60s floor');
  const {context,page}=await open();
  try{
    await page.evaluate(id=>{location.hash=`#/practice/${id}`;},attempt.attempt_id);
    const clock=page.locator('.countdown').filter({hasText:'Định mức nghe'}).locator('.countdown-clock');
    assert.equal(await clock.innerText(),`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`);
  }finally{await context.close();}
});

test('mock review transcript has no empty speaker prefix on narrator and option lines',async()=>{
  const mock=await api.request('/tests','POST',{exam:'toeic',skill:'listening',mode:'mini'});
  await api.request(`/tests/${mock.attempt_id}/submit`,'POST',{answers:{}});
  const {context,page}=await open();
  try{
    await page.evaluate(id=>{location.hash=`#/tests/${id}`;},mock.attempt_id);
    await page.getByRole('heading',{name:/câu đúng$/}).waitFor();
    // Closed <details> hide their body from innerText; read the text node under the summary.
    const lines=(await page.locator('.test-item details').evaluateAll(list=>list.map(d=>[...d.childNodes].filter(n=>n.tagName!=='SUMMARY').map(n=>n.textContent).join('')))).flatMap(t=>t.split('\n')).filter(Boolean);
    assert.ok(lines.some(l=>/^[A-D]\. /.test(l)),'part 1/2 option lines are read out');
    assert.deepEqual(lines.filter(l=>l.startsWith(':')),[]);
  }finally{await context.close();}
});

test('mini mock timer does not name one section while both are open',async()=>{
  const mock=await api.request('/tests','POST',{exam:'toeic',skill:'general',mode:'mini'});
  const {context,page}=await open();
  try{
    await page.evaluate(id=>{location.hash=`#/tests/${id}`;},mock.attempt_id);
    await page.locator('.test-bar strong').waitFor();
    await page.waitForFunction(()=>/^Còn \d\d:\d\d$/.test(document.querySelector('.test-bar strong').textContent));
    const main=await page.locator('main').innerText();
    assert.ok(main.includes('Thi thử ngắn')&&!main.includes('mock_mini'),'mode is shown in Vietnamese');
  }finally{await context.close();await api.request(`/tests/${mock.attempt_id}/submit`,'POST',{answers:{}});}
});

test('IELTS feedback states the IELTS scale, not TOEIC Writing/Speaking',async()=>{
  await api.request('/profile','PUT',{exam:'ielts',target:6.5,daily_minutes:45});
  const {context,page}=await open();
  try{
    const task=(await api.request('/tasks?exam=ielts&skill=writing')).tasks[0];
    const sub=await api.request('/submissions','POST',{task_id:task.id,text:'The chart shows that sales rose steadily over the period.',duration_sec:300});
    await page.evaluate(id=>{location.hash=`#/submission/${id}`;},sub.id);
    const hero=await page.locator('.hero').innerText();
    assert.ok(hero.includes('band IELTS')&&!hero.includes('TOEIC'),hero);
  }finally{await context.close();await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});}
});
