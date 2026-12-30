// Chromium + real Rust backend: TOPIK I mock UI (K3C): full paper with format and set pickers, timed
// listening window, audio played twice and claimed once, 급 result page, history, IBT.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, user;
before(async () => {
  server = await startServer();
  user = client(server.base);
  await user.request('/auth/register','POST',{username:'kmb_a',password:'test-password-123'},201);
  await user.request('/profile','PUT',{exam:'topik',target:2,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
const speechStub = () => {
  window.__said = [];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
    getVoices: () => [{lang:'ko-KR',name:'Microsoft Heami'}],
    speak(u) { window.__said.push(u.text); setTimeout(() => u.onend?.(),0); },
    cancel() {}, addEventListener() {}, removeEventListener() {},
  }});
};

test('full mock: pickers, listening twice, submit blank, level result, history, IBT', async () => {
  const context = await browser.newContext({viewport:{width:390,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:user.cookie.split('=')[1],url:server.base}]);
  await context.addInitScript(speechStub);
  const p = await context.newPage(), errors = []; p.setDefaultTimeout(8000);
  p.on('pageerror',e => errors.push(e.message));
  try {
    await p.goto(server.base); await p.waitForFunction(() => document.body.dataset.lang === 'ko');
    await openPage(p,'Thi thử & chẩn đoán');
    const set = p.getByLabel('Bộ đề (chỉ đề đầy đủ)'), format = p.getByLabel('Dạng thi (chỉ đề đầy đủ)');
    await set.waitFor();
    assert.ok(await set.isDisabled(),'set applies to full papers only');
    await p.getByLabel('Chế độ').selectOption('full');
    await set.selectOption('topik1-mock2');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.ko-paper').waitFor();
    assert.match(await p.locator('.ko-paper summary').innerText(),/TOPIK I PBT · 70 câu · 200 điểm/);
    assert.match(await p.locator('.test-bar strong').first().innerText(),/Nghe còn/);
    assert.deepEqual(await p.evaluate(() => [...new Set([...document.querySelectorAll('.test-item')].filter(n => !n.hidden).map(n => n.dataset.skill))]),['listening']);
    await p.getByRole('button',{name:'▶ Nghe (phát 2 lần)'}).first().click();
    await p.waitForFunction(() => window.__said.length >= 2);
    const said = await p.evaluate(() => window.__said);
    assert.deepEqual(said.slice(0,said.length / 2),said.slice(said.length / 2),'the passage plays twice');
    assert.ok(await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).first().isDisabled());
    await p.locator('.test-item input[type=radio]').first().check();
    await p.getByRole('button',{name:'Nộp bài'}).click();
    await p.locator('.blank-warning').waitFor();
    await p.getByRole('button',{name:'Nộp luôn'}).click();
    await p.locator('.ko-result').waitFor();
    const text = await p.locator('.ko-result').innerText();
    assert.match(text,/\/200/); assert.match(text,/Chưa đạt/); assert.match(text,/Kết quả theo dạng bài/);
    assert.ok(await p.locator('.pacing-report').count() <= 1);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),'no page overflow on a phone');
    await p.getByRole('button',{name:'← Chọn bài thi'}).click();
    await p.getByRole('button',{name:/Đề đầy đủ · .*Đã nộp/}).waitFor();
    await p.getByLabel('Chế độ').selectOption('full');
    await format.selectOption('ibt');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.ko-paper').waitFor();
    assert.match(await p.locator('.ko-paper summary').innerText(),/TOPIK I IBT · 52 câu · 400 điểm/);
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
});
