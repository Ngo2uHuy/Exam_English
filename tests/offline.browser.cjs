// Chromium + real Rust API: service worker shell, offline banner, local drafts, retry queue without duplicate submissions.
const {test,before,after} = require('node:test');
const {openPage,logout} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'offline_learner',password:'test-password-123',display_name:'Offline Learner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(path = '',who = api,clock = false) {
  const context = await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:who.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  if (clock) await page.clock.install();
  await page.goto(server.base + path); await page.locator('main h1').waitFor();
  return {context,page};
}
// The worker must control the page before the network is cut.
async function controlled(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await page.locator('main h1').waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}
const BANNER = 'Đang offline — bài làm được lưu trên máy';
const mine = async path => (await api.request(path));

test('service worker is served with the right headers and a build-specific version', async () => {
  const response = await fetch(server.base + '/sw.js');
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/text\/javascript/);
  assert.equal(response.headers.get('service-worker-allowed'),'/');
  assert.match(response.headers.get('cache-control'),/no-cache/);
  assert.match(await response.text(),/const VERSION = '[0-9a-f]{16}'/);
  const manifest = await fetch(server.base + '/manifest.webmanifest');
  assert.equal(manifest.status,200);
  const data = await manifest.json();
  assert.equal(data.display,'standalone'); assert.equal(data.start_url,'/');
  assert.equal((await fetch(server.base + data.icons[0].src)).headers.get('content-type'),'image/svg+xml');
});

test('app shell opens offline from the worker and shows the offline banner', async () => {
  const {context,page} = await open();
  try {
    await controlled(page);
    await context.setOffline(true);
    await page.reload();
    await page.locator('main h1').waitFor();
    await page.getByText(BANNER).waitFor();
    await context.setOffline(false);
    await page.getByText(BANNER).waitFor({state:'hidden'});
  } finally { await context.close(); }
});

test('a writing draft survives reload (also offline), can be discarded and is removed after submitting', async () => {
  const {context,page} = await open('/#/writing');
  try {
    await page.getByRole('button',{name:'Mở đề'}).first().click();
    const text = page.getByLabel('Bài làm');
    await text.fill('My first draft sentence.');
    await page.waitForTimeout(800);
    await page.reload(); await page.getByLabel('Bài làm').waitFor();
    assert.equal(await page.getByLabel('Bài làm').inputValue(),'My first draft sentence.');
    await page.getByText('Đã khôi phục bản nháp').waitFor();
    await controlled(page);
    await context.setOffline(true);
    await page.reload(); await page.getByLabel('Bài làm').waitFor();
    assert.equal(await page.getByLabel('Bài làm').inputValue(),'My first draft sentence.');
    await page.getByText(BANNER).waitFor();
    await page.getByRole('button',{name:'Bỏ nháp'}).click();
    assert.equal(await page.getByLabel('Bài làm').inputValue(),'');
    await context.setOffline(false);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ep:draft:')).length),0);
  } finally { await context.close(); }
});

async function fillTask(page,text) {
  await page.getByRole('button',{name:'Mở đề'}).first().click();
  await page.getByLabel('Bài làm').fill(text);
  for (const box of await page.locator('main form input[type=checkbox]').all()) await box.check();
}

test('writing submitted offline is queued, can be dropped, and is sent once automatically', async () => {
  const {context,page} = await open('/#/writing');
  try {
    const before = (await mine('/submissions')).submissions.length;
    await fillTask(page,'The graph shows a clear increase over the period.');
    await context.setOffline(true);
    await page.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await page.getByText(BANNER).waitFor();
    await page.getByText('1 bài đang chờ gửi').waitFor();
    await page.getByRole('button',{name:/Bỏ bài đã lưu/}).waitFor();
    const queued = await page.evaluate(() => Object.values(localStorage).filter(v => v.includes('"client_id"')).length);
    assert.equal(queued,1,'client_id is stored with the queued write');
    assert.equal((await mine('/submissions')).submissions.length,before);
    await context.setOffline(false);
    await page.getByText('1 bài đang chờ gửi').waitFor({state:'hidden'});
    await page.waitForTimeout(500);
    assert.equal((await mine('/submissions')).submissions.length,before + 1);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ep:draft:')).length),0,'draft removed after sending');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ep:queue:')).length),0);
  } finally { await context.close(); }
});

test('a queued submission can be dropped before it is sent', async () => {
  const {context,page} = await open('/#/writing');
  try {
    const before = (await mine('/submissions')).submissions.length;
    await fillTask(page,'This one will be discarded before it is sent anywhere.');
    await context.setOffline(true);
    await page.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await page.getByRole('button',{name:/Bỏ bài đã lưu/}).click();
    await context.setOffline(false);
    await page.waitForTimeout(800);
    assert.equal((await mine('/submissions')).submissions.length,before);
  } finally { await context.close(); }
});

test('lost responses never create duplicate submissions, even after two retries', async () => {
  const {context,page} = await open('/#/writing');
  try {
    const before = (await mine('/submissions')).submissions.length;
    let reached = 0; const ids = new Set();
    // The request reaches the server, then the response is dropped: the exact case a client-only guard cannot see.
    await page.route('**/api/submissions',async route => {
      if (route.request().method() !== 'POST') return route.continue();
      ids.add(JSON.parse(route.request().postData()).client_id);
      if (reached++ < 2) { await route.fetch(); return route.abort('failed'); }
      return route.continue();
    });
    await fillTask(page,'Prices rose steadily and then levelled off at the end of the year.');
    await page.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await page.getByText('1 bài đang chờ gửi').waitFor();
    for (let i = 0; i < 4 && reached < 3; i++) { await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(500); }
    await page.getByText('1 bài đang chờ gửi').waitFor({state:'hidden'});
    assert.equal(reached,3,'one original try plus two retries');
    assert.equal(ids.size,1,'every resend carries the same client_id');
    assert.equal((await mine('/submissions')).submissions.length,before + 1,'server stored exactly one');
  } finally { await context.close(); }
});

test('a practice attempt submitted offline is delivered automatically once', async () => {
  const {context,page} = await open('/#/practice');
  try {
    const posts = [];
    page.on('response',response => { if (response.request().method() === 'POST' && /\/practice\/\d+\/submit$/.test(response.url())) posts.push(response.status()); });
    await page.getByRole('button',{name:'Luyện phần này →'}).first().click();
    await page.waitForFunction(() => /^#\/practice\/\d+$/.test(location.hash));
    const id = Number((await page.evaluate(() => location.hash)).split('/').pop());
    const first = page.locator('main form fieldset.question').first().locator('input').first();
    await first.check();
    await context.setOffline(true);
    await page.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await page.getByText('1 bài đang chờ gửi').waitFor();
    await context.setOffline(false);
    await page.getByText('1 bài đang chờ gửi').waitFor({state:'hidden'});
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('câu trả lời đúng'));
    assert.deepEqual(posts.filter(status => status === 200),[200],'one accepted submit');
    assert.ok((await mine(`/practice/${id}`)).result);
  } finally { await context.close(); }
});

test('signing out removes the API cache and the cached identity', async () => {
  const other = client(server.base);
  await other.request('/auth/register','POST',{username:'offline_signout',password:'test-password-123',display_name:'Sign Out'},201);
  await other.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  const {context,page} = await open('/#/lessons',other);
  try {
    await controlled(page);
    await openPage(page,'Tổng quan');
    await page.locator('main h1').waitFor();
    await page.waitForFunction(async () => (await caches.keys()).some(name => name.startsWith('api-')));
    await logout(page);
    await page.getByRole('button',{name:'Đăng nhập'}).waitFor();
    assert.deepEqual(await page.evaluate(async () => (await caches.keys()).filter(name => name.startsWith('api-'))),[]);
    assert.equal(await page.evaluate(() => localStorage.getItem('ep:session')),null);
  } finally { await context.close(); }
});

test('an expired session also drops the API cache and cached identity', async () => {
  const other = client(server.base);
  await other.request('/auth/register','POST',{username:'offline_expired',password:'test-password-123',display_name:'Expired'},201);
  await other.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  const {context,page} = await open('/#/lessons',other);
  try {
    await controlled(page);
    await openPage(page,'Tổng quan');
    await page.waitForFunction(async () => (await caches.keys()).some(name => name.startsWith('api-')));
    // The session ends outside this tab (expiry, sign-out elsewhere); the next request gets 401.
    await other.request('/auth/logout','POST',{},204);
    await page.evaluate(() => { location.hash = '#/reports'; });
    await page.getByRole('button',{name:'Đăng nhập'}).waitFor();
    // The sign-in page names every exam the app teaches.
    await page.getByText('Góc học TOEIC, IELTS, HSK, JLPT & TOPIK của bạn',{exact:false}).waitFor();
    await page.waitForFunction(async () => !(await caches.keys()).some(name => name.startsWith('api-')));
    assert.equal(await page.evaluate(() => localStorage.getItem('ep:session')),null);
  } finally { await context.close(); }
});

test('heartbeat is skipped while offline instead of queued, then resumes', async () => {
  const {context,page} = await open('',api,true);
  try {
    const beats = [];
    page.on('request',request => { if (request.method() === 'POST' && request.url().includes('/timer/heartbeat')) beats.push(request.url()); });
    await page.clock.runFor(1000);
    await context.setOffline(true);
    await page.clock.runFor(95000);
    assert.equal(beats.length,0);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ep:queue:')).length),0);
    await context.setOffline(false);
    await page.clock.runFor(31000);
    await page.waitForFunction(() => true);
    for (let n = 0; n < 30 && !beats.length; n++) await new Promise(resolve => setTimeout(resolve,100));
    assert.ok(beats.length >= 1,'heartbeat resumed after reconnecting');
  } finally { await context.close(); }
});
