// Chromium + real Rust API (E5): set the cue on the dashboard, see it by "Học ngay", and start a weekly task from the report.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {openOverview}=require('./nav-helper.cjs');
let server,browser,api;
before(async()=>{
  server=await startServer();api=client(server.base);
  await api.request('/auth/register','POST',{username:'habit_ui',password:'test-password-123',display_name:'habit'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:30});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();});

test('cue and weekly goal on the dashboard, weekly tasks on the report',async()=>{
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page=await context.newPage();page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.base+'/#/dashboard');await openOverview(page);
  await page.getByText('Chuỗi 0 tuần đạt nhịp · tuần này 0/5 ngày').waitFor();
  await page.getByRole('heading',{name:'Đáng làm nhất tuần này'}).waitFor();
  await page.getByText('Đặt thói quen',{exact:true}).click();
  await page.getByLabel('Khi [giờ/nơi], tôi sẽ bấm Học ngay').fill('19:00, ở bàn học');
  await page.getByLabel('Mục tiêu mỗi tuần').selectOption('4');
  await page.getByRole('button',{name:'Lưu thói quen'}).click();
  await page.getByText('Khi 19:00, ở bàn học, tôi sẽ bấm Học ngay.').waitFor();
  await page.getByText('tuần này 0/4 ngày',{exact:false}).waitFor();
  await page.goto(server.base+'/#/reports/week');
  await page.getByRole('heading',{name:'Việc đáng làm nhất tuần tới'}).waitFor();
  const buttons=page.locator('.week-tasks button');
  assert.ok((await buttons.count())>=1&&(await buttons.count())<=3);
  await buttons.first().click();
  await page.locator('.question, .item-card, main fieldset').first().waitFor();
  assert.deepEqual(errors,[]);
  await context.close();
});
