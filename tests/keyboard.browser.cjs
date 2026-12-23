// Chromium + real Rust API: central keyboard manager, typing guard, exam restriction and the per-user off switch.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'keys_learner',password:'test-password-123',display_name:'Keys Learner'},201);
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
const hash = page => page.evaluate(() => location.hash);

test('? opens a labelled dialog and Esc closes it', async () => {
  const {context,page} = await open();
  try {
    await page.keyboard.press('Shift+?');
    const dialog = page.getByRole('dialog',{name:'Phím tắt'});
    await dialog.waitFor();
    assert.ok(await dialog.getByText('Chọn đáp án').count() > 0);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  } finally { await context.close(); }
});

test('g then a letter navigates; / focuses the page search', async () => {
  const {context,page} = await open();
  try {
    await page.keyboard.press('g'); await page.keyboard.press('e');
    await page.waitForFunction(() => location.hash === '#/tests');
    await page.keyboard.press('g'); await page.keyboard.press('v');
    await page.waitForFunction(() => location.hash === '#/vocab');
    await page.keyboard.press('g'); await page.keyboard.press('l');
    await page.waitForFunction(() => location.hash === '#/practice');
    await page.keyboard.press('g'); await page.keyboard.press('p');
    await page.waitForFunction(() => location.hash === '#/reports');
    await page.keyboard.press('g'); await page.keyboard.press('h');
    await page.waitForFunction(() => location.hash === '#/dashboard');
    await page.keyboard.press('g'); await page.keyboard.press('t'); await page.waitForFunction(() => location.hash === '#/courses');
    await page.keyboard.press('g'); await page.keyboard.press('x');
    await openPage(page,'Chủ đề & lĩnh vực');
    await page.locator('main input[type=search]').waitFor();
    await page.keyboard.press('/');
    assert.equal(await page.evaluate(() => document.activeElement?.type),'search');
  } finally { await context.close(); }
});

test('multiple choice: digits and letters pick, arrows move, Enter advances', async () => {
  const {context,page} = await open('/#/practice');
  try {
    await page.getByRole('button',{name:'Luyện phần này →'}).first().click();
    await page.waitForFunction(() => /^#\/practice\/\d+$/.test(location.hash));
    const questions = page.locator('main form fieldset.question');
    const count = await questions.count();
    await page.keyboard.press('2');
    assert.equal(await questions.first().locator('input:checked').count(),1);
    assert.equal(await questions.first().locator('input').nth(1).isChecked(),true);
    await page.keyboard.press('c');
    assert.equal(await questions.first().locator('input').nth(2).isChecked(),true);
    if (count > 1) {
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('1');
      assert.equal(await questions.nth(1).locator('input').first().isChecked(),true);
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Enter');
      await page.keyboard.press('2');
      assert.equal(await questions.nth(1).locator('input').nth(1).isChecked(),true);
    }
    await page.waitForFunction(() => document.querySelector('main form button[type=submit]')?.getAttribute('aria-keyshortcuts') === 'Enter');
  } finally { await context.close(); }
});

test('typing in a field never triggers shortcuts; Ctrl+S saves a draft at once', async () => {
  const {context,page} = await open('/#/writing');
  try {
    await page.getByRole('button',{name:'Mở đề'}).first().click();
    const text = page.getByLabel('Bài làm');
    await text.focus();
    await page.keyboard.type('g t ? 1 m / T');
    assert.equal(await text.inputValue(),'g t ? 1 m / T');
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.match(await hash(page),/^#\/task\//);
    await page.keyboard.press('Control+s');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ep:draft:')).length),1);
    await page.keyboard.press('Escape');
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName),'TEXTAREA');
  } finally { await context.close(); }
});

test('Ctrl+Enter submits the writing form; T toggles the study clock', async () => {
  const {context,page} = await open('/#/writing');
  try {
    const before = (await api.request('/submissions')).submissions.length;
    await page.getByRole('button',{name:'Mở đề'}).first().click();
    const text = page.getByLabel('Bài làm');
    await text.fill('Many people believe that cities offer better chances of work.');
    for (const box of await page.locator('main form input[type=checkbox]').all()) await box.check();
    await text.focus(); await page.keyboard.press('Control+Enter');
    await page.getByRole('heading',{name:'Phản hồi bài làm'}).waitFor();
    assert.equal((await api.request('/submissions')).submissions.length,before + 1);
    await page.keyboard.press('t');
    await page.getByRole('button',{name:'Tiếp tục học'}).waitFor();
    await page.keyboard.press('t');
    await page.getByRole('button',{name:'Tạm dừng học'}).waitFor();
  } finally { await context.close(); }
});

test('flashcards: Space flips, 1-5 grade', async () => {
  const word = (await api.request('/vocab?exam=toeic')).words[0];
  await api.request('/srs','POST',{word:word.word,context:word.example});
  const {context,page} = await open('/#/srs');
  try {
    const flip = page.getByRole('button',{name:'Lật thẻ'});
    await flip.waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent === 'Lật thẻ' && b.getAttribute('aria-keyshortcuts') === 'Space'));
    await page.keyboard.press('Space');
    await page.getByRole('button',{name:'Nhớ',exact:true}).waitFor();
    await page.keyboard.press('4');
    // One word can yield one card per direction.
    for (let n = 0; n < 3 && !(await page.getByRole('heading',{name:'Đã ôn hết lượt này'}).isVisible()); n++) {
      await page.getByRole('button',{name:'Lật thẻ'}).waitFor({timeout:3000}).catch(() => {});
      await page.keyboard.press('Space'); await page.keyboard.press('5');
      await page.waitForTimeout(300);
    }
    await page.getByRole('heading',{name:'Đã ôn hết lượt này'}).waitFor();
  } finally { await context.close(); }
});

test('exam mode keeps only answer and navigation keys', async () => {
  const {context,page} = await open('/#/tests');
  try {
    await page.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await page.waitForFunction(() => /^#\/tests\/\d+$/.test(location.hash));
    const url = await hash(page);
    await page.keyboard.press('g'); await page.keyboard.press('d');
    await page.keyboard.press('Shift+?');
    await page.keyboard.press('t');
    assert.equal(await hash(page),url);
    assert.equal(await page.getByRole('dialog').count(),0);
    await page.keyboard.press('1');
    assert.equal(await page.locator('.test-item input:checked').count(),1);
  } finally { await context.close(); }
});

test('shortcuts can be turned off per user and the choice is remembered', async () => {
  const {context,page} = await open();
  try {
    await openPage(page,'profile'); await page.locator('.experience-settings').waitFor();
    await page.getByLabel('Bật phím tắt bàn phím').uncheck();
    await page.keyboard.press('g'); await page.keyboard.press('e');
    await page.waitForTimeout(200);
    assert.equal(await hash(page),'#/profile');
    await page.reload(); await page.locator('main h1').waitFor();
    await page.keyboard.press('Shift+?');
    assert.equal(await page.getByRole('dialog').count(),0);
    await openPage(page,'profile'); await page.locator('.experience-settings').waitFor();
    assert.equal(await page.getByLabel('Bật phím tắt bàn phím').isChecked(),false);
    await page.getByLabel('Bật phím tắt bàn phím').check();
    await page.keyboard.press('g'); await page.keyboard.press('e');
    await page.waitForFunction(() => location.hash === '#/tests');
  } finally { await context.close(); }
});
