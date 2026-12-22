// Chromium + real Rust backend: HSK Listening/Reading practice (2C): level/type filters, shared A–F bank, tap builders, pinyin toggle,
// zh feedback, dictation diff, tap-to-lookup in reading and extensive reading, 360px layout.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'zh_practice',password:'test-password-123',display_name:'Zh Practice'},201);
  await api.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(width = 1280) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'zh');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const nav = (page,name) => page.locator('.sidebar nav').getByRole('button',{name,exact:true}).click();
const start = (page,body) => page.evaluate(async b => { renderAttempt(await api('/practice','POST',{exam:'hsk',mode:'drill',...b})); },body);

test('practice list: level and question-type filters, A–F items share one bank, letters by key, pinyin toggle, 360px', async () => {
  const s = await open(360), p = s.page;
  try {
    await nav(p,'Luyện tập');
    await p.getByLabel('Cấp HSK').selectOption('1'); await p.getByLabel('Dạng câu').selectOption('matching');
    const group = p.locator('h2:has-text("Đọc hiểu") + .grid .card button');
    await group.first().waitFor();
    assert.ok(await p.locator('h2:has-text("Viết") + .grid').count() === 1);
    await p.getByLabel('Dạng câu').selectOption('order');
    assert.match(await p.locator('#view').innerText(),/Chưa có bài khớp cấp\/dạng câu này/);
    await p.getByLabel('Dạng câu').selectOption('matching');
    await group.first().click();
    await p.locator('.zh-bank').waitFor();
    assert.equal(await p.locator('.zh-bank li').count(),6);
    const questions = p.locator('form .question'); const n = await questions.count();
    assert.ok(n >= 5);
    assert.equal(await questions.first().locator('input[type=radio]').count(),6);
    assert.ok(await p.locator('.zh-py').first().isVisible());
    await p.keyboard.press('p');
    assert.equal(await p.locator('.zh-py').first().isVisible(),false);
    await p.keyboard.press('p');
    await p.keyboard.press('b');
    assert.equal(await questions.first().locator('input[value=B]').isChecked(),true);
    for (let i = 1; i < n; i++) await questions.nth(i).locator('.option').nth(i % 6).click();
    // Reading answers need evidence for every question; the answer must not be accepted without it.
    await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await p.locator('#notice:not([hidden])').waitFor();
    for (const area of await p.locator('form textarea').all()) await area.fill('一直往前走');
    await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await p.locator('.hero').waitFor();
    assert.match(await p.locator('.hero').innerText(),/câu trả lời đúng/);
    assert.match(await p.locator('.feedback').first().innerText(),/Đáp án: [A-F]/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('gap: Han input is zh-CN, Latin typing shows the IME hint, composing Enter does not submit, char diff on wrong answer', async () => {
  const s = await open(360), p = s.page;
  try {
    await start(p,{skill:'writing',section:'w_pinyin',hsk_level:2});
    const input = p.locator('form input[type=text]').first(); await input.waitFor();
    assert.equal(await input.getAttribute('lang'),'zh-CN');
    await input.fill('hongse'); await p.locator('.zh-ime-hint').first().waitFor({state:'visible'});
    await input.evaluate(n => n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})));
    assert.equal(await p.locator('.hero').count(),0);
    for (const box of await p.locator('form input[type=text]').all()) await box.fill('错');
    await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await p.locator('.hero').waitFor();
    await p.locator('.zh-feedback .diff-error').first().waitFor();
    assert.match(await p.locator('.zh-feedback').first().innerText(),/Khớp \d+% theo chữ/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('order and arrange are built by tapping (no drag), judge shows 对/错 buttons', async () => {
  const s = await open(360), p = s.page;
  try {
    await p.evaluate(() => renderAttempt({attempt_id:9001,item:{id:'t1',exam:'hsk',skill:'reading',section:'r_order',title:'Sắp xếp',hsk_level:4,questions:[
      {id:'q1',type:'order',prompt:'Sắp xếp câu',options:['我们去公园','天气很好','所以'],labels:['A','B','C'],options_pinyin:['wǒmen qù gōngyuán','tiānqì hěn hǎo','suǒyǐ']},
      {id:'q2',type:'arrange',prompt:'Sắp xếp từ',options:['我','喜欢','茶'],labels:[]},
      {id:'q3',type:'judge',prompt:'她是学生。',options:[],labels:['对','错']}],passages:[],audio_script:[]},result:null}));
    const q1 = p.locator('form .question').nth(0), q2 = p.locator('form .question').nth(1);
    await q1.locator('.zh-chip').nth(1).click(); await q1.locator('.zh-chip').nth(0).click();
    assert.equal(await q1.locator('input[type=text]').inputValue(),'B A');
    await q1.getByRole('button',{name:'Hoàn tác'}).click();
    assert.equal(await q1.locator('input[type=text]').inputValue(),'B');
    await q2.locator('.zh-chip').nth(0).click(); await q2.locator('.zh-chip').nth(1).click(); await q2.locator('.zh-chip').nth(2).click();
    assert.equal(await q2.locator('input[type=text]').inputValue(),'我喜欢茶');
    assert.equal(await q2.locator('.zh-chip').first().isDisabled(),true);
    await q2.getByRole('button',{name:'Xóa hết'}).click();
    assert.equal(await q2.locator('input[type=text]').inputValue(),'');
    assert.equal(await p.locator('form .question').nth(2).locator('input[type=radio]').count(),2);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('reading: tap or arrow-key a character to look the word up; listening: dictation shows a character diff', async () => {
  const s = await open(360), p = s.page;
  try {
    await start(p,{skill:'reading',section:'r_passage',hsk_level:1});
    await p.locator('.zh-tap').first().waitFor();
    await p.locator('[role=group][tabindex="0"]').first().focus();
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter');
    await p.locator('.zh-lookup:not([hidden]) h3').first().waitFor();
    assert.equal(await p.locator('.hero').count(),0,'Enter on the passage must not submit the form');
    await p.locator('.zh-lookup').getByRole('button',{name:'Đóng'}).click();
    assert.equal(await p.locator('.zh-lookup').isHidden(),true);
    await p.locator('.zh-tap').first().click();
    await p.locator('.zh-lookup:not([hidden]) h3').first().waitFor();
    assert.ok(await p.locator('.zh-lookup').innerText().then(t => t.length > 3));
    await start(p,{skill:'listening',section:'l_dialog',hsk_level:1});
    await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await p.getByRole('heading',{name:/Nghe lại/}).waitFor();
    const dictation = p.locator('section:has(> h2:has-text("Nghe lại")) textarea').first();
    assert.equal(await dictation.getAttribute('lang'),'zh-CN');
    await dictation.fill('错错错');
    await p.getByRole('button',{name:'Đối chiếu',exact:true}).click();
    await p.locator('.zh-diff .diff-error').first().waitFor();
    assert.match(await p.locator('.diff').first().innerText(),/Khớp theo chữ/);
    // Mastery keys carry @hN internally; they must never reach the screen.
    await nav(p,'Tổng quan'); await p.locator('#view').waitFor();
    assert.doesNotMatch(await p.locator('#view').innerText(),/@h\d/);
    await nav(p,'Thống kê & báo cáo'); await p.waitForTimeout(500);
    assert.doesNotMatch(await p.locator('#view').innerText(),/@h\d/);
  } finally { await s.close(); }
});

test('extensive reading: HSK level filter, tap-to-lookup, characters per minute on finish', async () => {
  const s = await open(360), p = s.page;
  try {
    await nav(p,'Đọc/nghe mở rộng');
    await p.getByLabel('Cấp HSK tối đa').waitFor();
    await p.getByRole('button',{name:'Mở bài'}).first().click();
    await p.getByRole('button',{name:'Bắt đầu phiên'}).click();
    await p.locator('.zh-tap').first().waitFor();
    await p.locator('.zh-tap').first().click();
    await p.locator('.zh-lookup:not([hidden])').waitFor();
    assert.ok(await p.locator('.countdown').count() >= 1,'reading budget counts Han characters');
    await p.getByRole('button',{name:'Hoàn thành và lưu thời gian'}).click();
    await p.waitForFunction(() => /chữ\/phút/.test(document.querySelector('#view').innerText));
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});
