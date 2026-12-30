// Chromium + real Rust backend: TOPIK word list and cards, course session (typing, keyboard, preview), 360px layout.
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
  await api.request('/auth/register','POST',{username:'ko_cards',password:'test-password-123',display_name:'Ko Cards'},201);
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
const shot = async (page,name,fullPage = false) => { if (SHOTS) { fs.mkdirSync(SHOTS,{recursive:true}); await page.screenshot({path:path.join(SHOTS,`${name}.png`),fullPage}); } };

test('Từ TOPIK: cards with pronunciation, Hanja, stroke writing and search by romaja; sources list',async () => {
  for (const width of [1280,360]) {
    const s = await open(width), p = s.page, name = width > 500 ? 'desktop' : 'mobile';
    try {
      await openPage(p,'vocab');
      await p.locator('.ko-word').first().waitFor();
      assert.equal(await p.locator('.ko-word .kanji-card').first().getAttribute('lang'),'ko');
      await p.getByLabel('Tìm từ').fill('hakgyo');
      const card = p.locator('.ko-word').filter({has:p.locator('.kanji-card',{hasText:/^학교$/})});
      await card.waitFor();
      assert.equal(await p.locator('#view .zh-preview').innerText(),'→ 학교');
      assert.equal(await card.locator('.ko-pron').innerText(),'[학꾜]');
      assert.match(await card.innerText(),/學校 · Hán Việt: học hiệu[\s\S]*Chưa rà/);
      await card.getByRole('button',{name:'Xem chữ Hán 學'}).click();
      await card.locator('.ko-hanja',{hasText:'Hán Việt'}).waitFor();
      await card.locator('.ko-steps summary').click();
      await card.locator('.ko-steps',{hasText:'[학꾜]'}).waitFor();
      await card.getByRole('button',{name:'Tập viết 학'}).click();
      await card.locator('.sw-panel[data-state=ready]').waitFor();
      assert.ok(await noScroll(p)); await card.scrollIntoViewIfNeeded(); await shot(p,`vocab-${name}`);

      await p.goto(server.base + '/#/lessons');
      await p.locator('.ko-sources summary').click();
      await p.locator('.ko-sources p',{hasText:'CC-BY-SA'}).first().waitFor();
      assert.ok(await noScroll(p));
    } finally { await s.close(); }
  }
});

test('course session: preview cards, choices and typed answers with preview and keyboard',async () => {
  for (const width of [1280,360]) {
    const s = await open(width), p = s.page, name = width > 500 ? 'desktop' : 'mobile';
    try {
      await openPage(p,'courses');
      await p.getByRole('button',{name:'Mở khóa'}).first().click();
      await p.getByRole('button',{name:'Xem bài'}).first().click();
      await p.locator('.card .ko-head').first().waitFor();
      await p.getByRole('button',{name:/Học nhóm 5 từ/}).click();
      await p.locator('.learn-card .ko-head').waitFor();
      await p.getByRole('button',{name:'Lật thẻ'}).click();
      await p.locator('.learn-card .ko-details').waitFor();
      assert.ok(await noScroll(p)); await shot(p,`learn-${name}`,true);
    } finally { await s.close(); }
  }
  // Every course kind: the words are made due at rising stability until a typed kind shows up.
  const uid = server.db.prepare("SELECT id FROM users WHERE username='ko_cards'").get().id;
  const words = (await api.request('/ko/words?level=1&limit=200')).words.filter(w => w.term.length > 1).slice(0,40);
  const insert = server.db.prepare("INSERT OR REPLACE INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,200,5,2,0,9,0,9,0,0,0,1,'ko')");
  for (const w of words) insert.run(uid,w.id);
  const s = await open(360), p = s.page, seen = new Set();
  try {
    await openPage(p,'courses');
    await p.getByRole('button',{name:/Ôn \d+ từ đến hạn/}).click();
    for (let turn = 0; turn < 20 && !seen.has('typed'); turn++) {
      const card = p.locator('#view section.card').filter({has:p.locator('[data-kb-choices]')});
      await card.locator('[data-kb-choices] input, [data-kb-choices] .btn').first().waitFor();
      const input = card.locator('form input');
      if (await input.count()) {
        seen.add('typed');
        assert.equal(await input.getAttribute('lang'),'ko');
        await input.fill('hakgyo');
        assert.equal(await card.locator('.zh-preview').innerText(),'→ 학교');
        await input.fill('');
        await card.getByRole('button',{name:'Bàn phím 한글'}).click();
        for (const key of ['ㄴ','ㅏ']) await card.locator('.ko-kb .ko-key',{hasText:key}).click();
        assert.equal(await input.inputValue(),'나');
        assert.ok(await noScroll(p)); await shot(p,'quiz-typing-mobile',true);
        await card.getByRole('button',{name:'Kiểm tra'}).click();
      } else await card.locator('[data-kb-choices] .btn').first().click();
      await p.locator('#view .ko-head').first().waitFor();
      await p.getByRole('button',{name:'Tiếp tục'}).click();
    }
    assert.ok(seen.has('typed'),'a typed kind (vi2ko/dictation) appeared');
  } finally { await s.close(); }
});
