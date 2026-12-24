// Chromium + real Rust backend: Hangul page (table, syllable builder, 받침, drills, stroke writing), 360px layout.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
const {openPage} = require('./nav-helper.cjs');
const SHOTS = process.env.KO_SHOTS;
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'ko_hangul',password:'test-password-123',display_name:'Ko Hangul'},201);
  await api.request('/profile','PUT',{exam:'topik',target:1,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(width = 1280) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'ko');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const shot = async (page,name) => { if (SHOTS) { fs.mkdirSync(SHOTS,{recursive:true}); await page.screenshot({path:path.join(SHOTS,`${name}.png`),fullPage:true}); } };
// Draws the given medians on the board with real pointer events.
async function draw(page,board,ch) {
  const medians = await page.evaluate(async ch => (await (await fetch(`/api/strokes/ko/${encodeURIComponent(ch)}`)).json()).medians,ch);
  await board.scrollIntoViewIfNeeded();
  const box = await board.boundingBox(), at = ([x,y]) => [box.x + x / 1024 * box.width,box.y + y / 1024 * box.height];
  for (const stroke of medians) {
    await page.mouse.move(...at(stroke[0])); await page.mouse.down();
    for (const point of stroke.slice(1)) await page.mouse.move(...at(point),{steps:8});
    await page.mouse.up();
  }
}

test('table, stroke writing, syllable builder and 받침 at desktop and 360px',async () => {
  for (const width of [1280,360]) {
    const s = await open(width), p = s.page, name = width > 500 ? 'desktop' : 'mobile';
    try {
      await openPage(p,'hangul');
      await p.locator('.ko-jamo').first().waitFor();
      assert.equal(await p.locator('.ko-jamo').count(),51);
      await p.locator('.ko-jamo[data-jamo="ㄱ"]').click();
      const detail = p.locator('.ko-jamo-detail');
      await detail.locator('.sw-panel[data-state=ready]').waitFor();
      assert.match(await detail.innerText(),/기역[\s\S]*đầu âm tiết: g/);
      await detail.getByRole('button',{name:'Tự viết'}).click();
      await draw(p,detail.locator('.sw-board'),'ㄱ');
      await p.waitForFunction(() => document.querySelector('.ko-jamo-detail .sw-board')?.dataset.done === 'true');
      assert.ok(await noScroll(p)); await shot(p,`hangul-table-${name}`);
      await p.locator('.ko-jamo[data-jamo="ㄺ"]').click();
      assert.equal(await detail.locator('.sw-toggle').count(),2,'겹받침 writes its two letters');

      await p.getByRole('button',{name:'Ghép âm tiết'}).click();
      const syllable = p.locator('.ko-syllable');
      await syllable.locator('.sw-panel[data-state=ready]').waitFor();
      assert.equal(await syllable.locator('.kanji-card').innerText(),'한');
      await p.getByLabel('Phụ âm cuối').selectOption('ㄹ');
      await p.waitForFunction(() => document.querySelector('.ko-syllable .kanji-card')?.textContent === '할');
      await p.getByLabel('Hoặc gõ').fill('hakgyo');
      await p.waitForFunction(() => document.querySelector('.ko-syllable .kanji-card')?.textContent === '교');
      assert.equal(await p.locator('.ko-hangul .zh-preview').innerText(),'→ 학교');
      await p.getByLabel('Hoặc gõ').fill('');
      await p.getByRole('button',{name:'Bàn phím 한글'}).click();
      for (const key of ['ㄷ','ㅏ','ㄹ','ㄱ']) await p.locator('.ko-kb .ko-key',{hasText:key}).click();
      assert.equal(await p.getByLabel('Hoặc gõ').inputValue(),'닭');
      await p.getByRole('button',{name:'Xóa'}).click();
      assert.equal(await p.getByLabel('Hoặc gõ').inputValue(),'달');
      assert.ok((await p.locator('.ko-key').first().boundingBox()).height >= 44);
      assert.ok(await noScroll(p)); await shot(p,`hangul-build-${name}`);

      await p.getByRole('button',{name:'받침',exact:true}).click();
      await p.locator('.ko-rep').nth(6).waitFor();
      await p.waitForFunction(() => /음악 → \[으막\]/.test(document.querySelector('.ko-hangul').textContent));
      assert.ok(await noScroll(p)); await shot(p,`hangul-batchim-${name}`);
    } finally { await s.close(); }
  }
});

test('drills record answers for every mode and update the gate',async () => {
  for (const width of [1280,360]) {
    const s = await open(width), p = s.page, name = width > 500 ? 'desktop' : 'mobile';
    const count = () => server.db.prepare('SELECT COUNT(*) n FROM ko_drill_log').get().n;
    try {
      await openPage(p,'hangul');
      await p.getByRole('button',{name:'Luyện',exact:true}).click();
      const drill = p.locator('.zh-drill'), modes = p.getByRole('group',{name:'Chế độ luyện Hangul'});
      await drill.locator('.zh-options .btn').first().waitFor();
      assert.equal(await p.locator('.gate-banner').getAttribute('data-gate'),'hangul');
      for (const label of ['Đọc chữ','Nghe & chọn','Bộ ba 가·까·카','받침']) {
        const before = count();
        await modes.getByRole('button',{name:label,exact:true}).click();
        await p.waitForFunction(() => /Câu 1\/10/.test(document.querySelector('.zh-drill')?.textContent));
        await drill.locator('.zh-options .btn').first().click();
        await drill.getByRole('button',{name:'Câu tiếp theo'}).waitFor();
        assert.match(await drill.innerText(),/[✓✕]/);
        assert.ok(await drill.locator('.zh-options .btn').first().isDisabled());
        assert.equal(count(),before + 1,label);
        await drill.getByRole('button',{name:'Câu tiếp theo'}).click();
        await p.waitForFunction(() => /Câu 2\/10/.test(document.querySelector('.zh-drill')?.textContent));
      }
      assert.ok(await noScroll(p)); await shot(p,`hangul-drill-${name}`);
      await modes.getByRole('button',{name:'Nghe & ghép'}).click();
      await drill.locator('.ko-tiles').first().waitFor();
      const check = drill.getByRole('button',{name:'Kiểm tra'});
      assert.ok(await check.isDisabled());
      for (const row of await drill.locator('.ko-tiles').all()) await row.locator('.btn').first().click();
      await check.click();
      await drill.getByRole('button',{name:'Câu tiếp theo'}).waitFor();
      await modes.getByRole('button',{name:'Viết nét'}).click();
      await drill.locator('.sw-panel[data-state=ready]').waitFor();
      const before = count();
      await draw(p,drill.locator('.sw-board'),await drill.locator('.sw-panel').getAttribute('data-char'));
      await drill.getByRole('button',{name:'Câu tiếp theo'}).waitFor();
      assert.equal(count(),before + 1);
      assert.ok(await noScroll(p)); await shot(p,`hangul-write-${name}`);
    } finally { await s.close(); }
  }
});
