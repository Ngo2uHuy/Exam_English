// Chromium + real Rust backend: JLPT mock UI (J3C): picker by level, block windows that lock other blocks, listening played once,
// result page with /180 bar, per-section floor and reference table, readable 409 for N3+.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser;
const users = {};
before(async () => {
  server = await startServer();
  for (const [name,target] of Object.entries({n5:5,n3:3})) {
    const c = client(server.base); users[name] = c;
    await c.request('/auth/register','POST',{username:`jmb_${name}`,password:'test-password-123'},201);
    await c.request('/profile','PUT',{exam:'jlpt',target,daily_minutes:30});
  }
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
const speechStub = () => {
  window.__said = [];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
    getVoices: () => [{lang:'ja-JP',name:'Microsoft Nanami'}],
    speak(u) { window.__said.push(u.text); setTimeout(() => u.onend?.(),0); },
    cancel() {}, addEventListener() {}, removeEventListener() {},
  }});
};
async function open(user,width = 1000) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:users[user].cookie.split('=')[1],url:server.base}]);
  await context.addInitScript(speechStub);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'ja');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const goTests = async page => { await page.locator('.sidebar nav').getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click(); await page.getByLabel('Kỹ năng').waitFor(); };
const attemptId = async page => Number((await page.evaluate(() => location.hash)).split('/').pop());
const visibleBlocks = page => page.evaluate(() => [...new Set([...document.querySelectorAll('.test-item')].filter(n => !n.hidden).map(n => n.dataset.block))]);

test('N5 full mock: picker, block lock, listening heard once, result page', async () => {
  const s = await open('n5'), p = s.page;
  try {
    await goTests(p);
    assert.match(await p.locator('#view form').first().innerText(),/Cấp thi: N5/);
    assert.deepEqual(await p.getByLabel('Bộ đề (chỉ đề đầy đủ)').locator('option').allTextContents(),['Ghép ngẫu nhiên','Đề N5 A','Đề N5 B']);
    await p.getByLabel('Bộ đề (chỉ đề đầy đủ)').selectOption('ja-n5-a');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.jlpt-paper').waitFor();
    assert.match(await p.locator('.jlpt-paper summary').innerText(),/JLPT N5/);
    await p.waitForFunction(() => document.querySelector('.test-item'));
    assert.deepEqual(await visibleBlocks(p),['moji_goi'],'only the open block is shown');
    assert.match(await p.locator('.test-bar strong').first().innerText(),/còn/);
    const id = await attemptId(p);
    // Jump into 聴解: the earlier blocks lock and the listening button hands out audio once.
    server.db.prepare("UPDATE attempts SET deadline=unixepoch('now')+? WHERE id=?").run(30 * 60 - 5,id);
    await p.reload(); await p.locator('.jlpt-paper').waitFor();
    await p.waitForFunction(() => [...document.querySelectorAll('.test-item')].some(n => !n.hidden));
    assert.deepEqual(await visibleBlocks(p),['choukai']);
    assert.equal(await p.getByRole('button',{name:'Nghe lại'}).count(),0,'no replay before submit');
    const play = p.getByRole('button',{name:'▶ Nghe một lượt'}).first();
    await play.click();
    await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).first().waitFor();
    assert.ok((await p.evaluate(() => window.__said.length)) > 0);
    await p.reload(); await p.locator('.jlpt-paper').waitFor();
    await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).first().waitFor();
    assert.ok(await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).first().isDisabled(),'a claimed item cannot be replayed');
    assert.equal(await p.locator('details',{hasText:'Transcript'}).count(),0,'no transcript before submit');
    await p.getByRole('button',{name:'Nộp bài'}).click();
    await p.locator('.jlpt-result').waitFor();
    const text = await p.locator('.jlpt-result').innerText();
    assert.match(text,/kết quả ước tính · jlpt n5/i); assert.match(text,/\/180/); assert.match(text,/Điểm từng phần/);
    assert.ok(await p.locator('.jlpt-section').count() >= 2, 'per-section bars');
    assert.match(text,/điểm sàn/);
  } finally { await s.close(); }
});

test('N3 has no full paper: 409 is explained as a Vietnamese card', async () => {
  const s = await open('n3'), p = s.page;
  try {
    await goTests(p);
    assert.match(await p.locator('#view form').first().innerText(),/Cấp thi: N3/);
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.zh-alert').waitFor({state:'visible'});
    const text = await p.locator('.zh-alert').innerText();
    assert.match(text,/Chưa ghép được đề này/); assert.match(text,/N5 và N4/);
  } finally { await s.close(); }
});
