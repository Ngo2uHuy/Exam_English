// E4: blank-answer warning with quick pick before submit, then the pace report on the result page.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, user;
before(async () => {
  server = await startServer();
  user = client(server.base);
  await user.request('/auth/register','POST',{username:'pacing_b',password:'test-password-123'},201);
  await user.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });

test('submit warns about blanks, quick pick fills them, result shows pace and a timed drill', async () => {
  const t = await user.request('/tests','POST',{exam:'toeic',skill:'reading',mode:'mini'});
  const context = await browser.newContext({serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:user.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  try {
    await page.goto(`${server.base}/#/tests/${t.attempt_id}`);
    const total = t.items.reduce((n,i) => n + i.questions.length,0);
    await page.locator('.test-item input[type=radio]').first().check();
    await page.getByRole('button',{name:'Nộp bài',exact:true}).click();
    const warning = page.locator('.blank-warning');
    assert.match(await warning.innerText(),new RegExp(`Còn ${total - 1} câu trống[\\s\\S]*kỳ vọng`));
    await warning.getByRole('button',{name:/Chọn nhanh/}).click();
    await warning.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Nộp bài',exact:true}).click();
    const report = page.locator('.pacing-report');
    await report.waitFor();
    const result = (await user.request(`/tests/${t.attempt_id}`)).result;
    assert.ok(result.feedback.every(f => f.response !== ''));
    await report.getByRole('button',{name:'Luyện có giờ'}).first().click();
    await page.getByText(/Luyện nhịp: \d+ giây\/câu/).waitFor();
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
});
