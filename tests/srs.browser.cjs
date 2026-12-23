// Chromium + real Rust backend: "Lịch ôn thông minh" panel on the course page (SRS optimiser + leeches).
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
const {course_words:words} = require('../content/englishmomo/course_words.json');
const DAY = 86400;
let server, browser, api, uid;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'srs_ui',password:'test-password-123'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:30});
  uid = server.db.prepare('SELECT id FROM users WHERE username=?').get('srs_ui').id;
  const due = Math.floor(Date.now() / 1000);
  const ins = server.db.prepare("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,2,7,2,0,?,?,1,?,?,?,1,'en')");
  for (const [i,lapses] of [[500,9],[501,10]]) ins.run(uid,words[i].id,lapses + 2,lapses,lapses,due - DAY,due - DAY);
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(width = 1000) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(`${server.base}/#/courses`); await page.locator('#srs-panel h2').waitFor();
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}

test('panel shows parameters, review count, retention; optimise is disabled below 400 reviews', async () => {
  const s = await open(), p = s.page;
  try {
    const text = await p.locator('#srs-panel').innerText();
    assert.match(text,/Lịch ôn thông minh/); assert.match(text,/Tham số: mặc định/); assert.match(text,/Số lượt ôn: 0 \/ 400/); assert.match(text,/Tỉ lệ nhớ mục tiêu: 90%/);
    assert.ok(await p.locator('#srs-optimize').isDisabled());
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),true);
  } finally { await s.close(); }
});

test('leeches are listed and "Học lại" resets them', async () => {
  const s = await open(360), p = s.page;
  try {
    assert.equal(await p.locator('.leech-row').count(),2);
    assert.match(await p.locator('.leech-row').first().innerText(),/quên \d+ lần/);
    await p.locator('.leech-row').first().getByRole('button',{name:'Học lại'}).click();
    await p.waitForFunction(() => document.querySelectorAll('.leech-row').length === 1);
    assert.equal((await api.request('/srs/leeches')).leeches.length,1);
  } finally { await s.close(); }
});

test('the panel hides itself when the status call fails', async () => {
  const context = await browser.newContext({serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.route('**/api/srs/status*',route => route.fulfill({status:500,contentType:'application/json',body:'{"error":"x"}'}));
  await page.goto(`${server.base}/#/courses`); await page.getByRole('button',{name:'Sổ tay từ đã học'}).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#srs-panel').isVisible(),false);
  await context.close();
});
