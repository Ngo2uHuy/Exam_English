// Chromium + real Rust API: every page and every opened item has its own URL; Back/Forward and reload stay inside the app.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'nav_learner',password:'test-password-123',display_name:'Nav Learner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(path = '') {
  const context = await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  await page.goto(server.base + path); await page.locator('main h1').waitFor();
  return {context,page};
}
const heading = page => page.locator('main h1');
const hash = page => page.evaluate(() => location.hash);

test('Back and Forward move between pages inside the app', async () => {
  const {context,page} = await open();
  try {
    assert.equal(await hash(page),'#/dashboard');
    await openPage(page,'Luyện tập');
    await page.getByRole('heading',{name:'Luyện tập từng phần'}).waitFor();
    await openPage(page,'Từ vựng');
    await page.getByRole('heading',{name:'Sổ từ vựng',exact:true}).waitFor();
    assert.equal(await hash(page),'#/vocab');
    await page.goBack(); await page.waitForFunction(() => location.hash === '#/courses'); await page.goBack();
    await page.getByRole('heading',{name:'Luyện tập từng phần'}).waitFor();
    assert.equal(await hash(page),'#/practice');
    await page.goBack();
    await page.waitForFunction(() => location.hash === '#/dashboard');
    await page.goForward(); await page.goForward(); await page.goForward();
    await page.getByRole('heading',{name:'Sổ từ vựng',exact:true}).waitFor();
    assert.ok(page.url().startsWith(server.base),'still inside the app');
  } finally { await context.close(); }
});

test('an opened exercise has its own URL, survives reload and Back returns to the list', async () => {
  const {context,page} = await open('/#/practice');
  try {
    await page.getByRole('heading',{name:'Luyện tập từng phần'}).waitFor();
    await page.getByRole('button',{name:'Luyện phần này →'}).first().click();
    await page.waitForFunction(() => /^#\/practice\/\d+$/.test(location.hash));
    const url = await hash(page), title = await heading(page).innerText();
    await page.reload(); await page.locator('main h1').waitFor();
    assert.equal(await hash(page),url); assert.equal(await heading(page).innerText(),title);
    await page.goBack();
    await page.getByRole('heading',{name:'Luyện tập từng phần'}).waitFor();
    await page.goForward(); await page.waitForFunction(h => location.hash === h,url);
    assert.equal(await heading(page).innerText(),title);
  } finally { await context.close(); }
});

test('reload keeps the page, unknown routes fall back to the dashboard', async () => {
  const {context,page} = await open('/#/errors');
  try {
    await page.getByRole('heading',{name:'Sổ lỗi sai'}).waitFor();
    await page.reload(); await page.getByRole('heading',{name:'Sổ lỗi sai'}).waitFor();
    assert.equal(await hash(page),'#/errors');
    await page.evaluate(() => { location.hash = '#/practice/999999'; });
    await page.waitForFunction(() => location.hash === '#/dashboard');
    assert.equal(await page.locator('#notice').isVisible(),true);
  } finally { await context.close(); }
});

test('leaving an exam with Back flushes the draft to the server first', async () => {
  const {context,page} = await open('/#/tests');
  try {
    await page.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await page.waitForFunction(() => /^#\/tests\/\d+$/.test(location.hash));
    const id = Number((await hash(page)).split('/').pop());
    await page.locator('.test-item input[type=radio]').first().check();
    await page.goBack();
    await page.getByRole('heading',{name:'Thi thử & chẩn đoán'}).waitFor();
    let answers = {};
    for (let n = 0; n < 30 && !Object.keys(answers).length; n++) { answers = (await api.request(`/tests/${id}`)).answers || {}; if (!Object.keys(answers).length) await new Promise(r => setTimeout(r,100)); }
    assert.ok(Object.keys(answers).length > 0,'draft saved before leaving');
  } finally { await context.close(); }
});

test('topic page is addressable', async () => {
  const {context,page} = await open('/#/topics');
  try {
    await page.getByRole('button',{name:'Mở chủ đề'}).first().click();
    await page.waitForFunction(() => /^#\/topics\/.+/.test(location.hash));
    const url = await hash(page);
    await page.reload(); await page.getByRole('button',{name:'← Chủ đề & lĩnh vực'}).waitFor();
    assert.equal(await hash(page),url);
    await page.goBack(); await page.getByRole('heading',{name:'Chủ đề & lĩnh vực'}).waitFor();
  } finally { await context.close(); }
});
