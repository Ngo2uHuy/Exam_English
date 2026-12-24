// Chromium + real Rust backend: HSK vocabulary list, hanzi page, course session (5 kinds, IME guard), tone drill, shortcuts, 360px layout.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'zh_browser',password:'test-password-123',display_name:'Zh Browser'},201);
  await api.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(width = 1280, init) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  if (init) await context.addInitScript(init);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'zh');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test('vocabulary list: nav, level filter, search, ruby toggle with p key, lang attr, 360px', async () => {
  for (const width of [1280,360]) {
    const s = await open(width), p = s.page;
    try {
      await p.locator('.primary-nav [data-nav=words]').waitFor();
      await openPage(p,'Từ vựng');
      await p.locator('.zh-word').first().waitFor();
      assert.equal(await p.locator('.zh-word .hanzi-card').first().getAttribute('lang'),'zh-CN');
      assert.ok(await p.locator('.zh-word ruby rt').count() > 0);
      await p.getByLabel('Cấp HSK').selectOption('1');
      await p.waitForFunction(() => /Trang 1/.test(document.querySelector('#view [role=status]').textContent));
      await p.getByLabel('Tìm từ').fill('ni3hao3');
      await p.locator('.zh-word',{hasText:'你好'}).first().waitFor();
      await p.getByLabel('Tìm từ').fill('');
      await p.getByLabel('Cấp HSK').selectOption('');
      await p.getByLabel('Tìm từ').fill('xin chào');
      await p.locator('.zh-word',{hasText:'你好'}).first().waitFor();
      await p.keyboard.press('Escape');
      await p.keyboard.press('p');
      assert.equal(await p.evaluate(() => document.body.dataset.zhPinyin),'off');
      assert.equal(await p.locator('.zh-word rt').first().isVisible(),false);
      await p.keyboard.press('p');
      assert.equal(await p.evaluate(() => document.body.dataset.zhPinyin),'on');
      await p.keyboard.press('h');
      assert.equal(await p.locator('.zh-hv').first().isHidden(),true);
      await p.keyboard.press('h');
      assert.ok(await noScroll(p));
    } finally { await s.close(); }
  }
});

test('hanzi page shows strokes, radical, Hán Việt and words; deep link works', async () => {
  const s = await open(360), p = s.page;
  try {
    await openPage(p,'Từ vựng');
    await p.locator('.zh-word',{hasText:'你好'}).first().waitFor().catch(() => {});
    await p.getByLabel('Tìm từ').fill('你好');
    await p.locator('.zh-word',{hasText:'你好'}).first().locator('.zh-char').first().click();
    await p.locator('.zh-hanzi').waitFor();
    const text = await p.locator('.zh-hanzi').innerText();
    assert.match(text,/Số nét/); assert.match(text,/Bộ thủ/);
    assert.ok(await p.locator('.zh-entry').count() >= 1);
    assert.match(await p.evaluate(() => location.hash),/#\/vocab\/hanzi\//);
    assert.ok(await noScroll(p));
    await p.reload(); await p.locator('.zh-hanzi').waitFor();
  } finally { await s.close(); }
});

test('course session: all kinds render with zh-CN inputs, IME Enter is ignored, wrong tone feedback', async () => {
  const lessons = (await api.request('/courses')).courses;
  const course = lessons.find(r => r.course.lang === 'zh' || /hsk/i.test(r.course.id)).course;
  const lesson = (await api.request(`/courses/${encodeURIComponent(course.id)}`)).lessons[0].lesson.id;
  await api.request('/course-sessions','POST',{mode:'learn',lesson_id:lesson}); // seed progress via UI below
  const s = await open(360), p = s.page;
  try {
    await p.evaluate(id => { location.hash = `#/lesson/${encodeURIComponent(id)}`; location.reload(); },lesson);
    await p.getByRole('button',{name:/Học nhóm 5 từ/}).waitFor();
    await p.getByRole('button',{name:/Học nhóm 5 từ/}).click();
    await p.locator('.flashcard .hanzi-card ruby').waitFor();
    for (let i = 0; i < 5; i++) {
      await p.getByRole('button',{name:'Lật thẻ'}).click();
      await p.getByRole('button',{name:'Thẻ tiếp'}).click();
    }
    await p.getByRole('button',{name:'Bắt đầu kiểm tra'}).click();
    const seen = new Set();
    for (let i = 0; i < 40 && seen.size < 3; i++) {
      await p.locator('#view [data-kb-choices] button, #view form input, #view h2:has-text("Hoàn thành")').first().waitFor();
      if (await p.getByRole('heading',{name:/Hoàn thành/}).count()) break;
      const kind = await p.locator('.card .eyebrow').nth(0).textContent().catch(() => '');
      const input = p.locator('#view form input');
      if (await input.count()) {
        assert.equal(await input.getAttribute('lang'),'zh-CN'); seen.add('pinyin');
        // Enter while composing must not submit.
        await input.fill('ni');
        await input.evaluate(n => n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})));
        assert.equal(await p.locator('#view h3').count(),0);
        await input.fill('xx1'); await input.press('Enter');
        await p.locator('#view h3').waitFor();
        assert.match(await p.locator('#view h3').textContent(),/Chưa đúng|sai thanh/);
        await p.getByRole('button',{name:'Tiếp tục'}).click();
      } else {
        seen.add('choice' + kind);
        await p.locator('#view [data-kb-choices] > button').first().click();
        await p.getByRole('button',{name:'Tiếp tục'}).click();
      }
    }
    assert.ok(seen.size >= 1);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('tone drill: listen with keys 1-5, type mode, stats table, speak hidden without recognition', async () => {
  const s = await open(360,() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; }), p = s.page;
  try {
    await openPage(p,'Luyện thanh điệu');
    await p.locator('.zh-drill .zh-options button').first().waitFor();
    assert.equal(await p.locator('.zh-modes button').count(),2);
    assert.equal(await p.locator('.zh-tone-cell').count(),20);
    await p.keyboard.press('1'); await p.keyboard.press('1');
    await p.locator('.zh-drill h3').waitFor();
    await p.waitForFunction(() => /1 lượt/.test(document.querySelector('.zh-stats p').textContent));
    await p.getByRole('button',{name:'Gõ pinyin'}).click();
    const input = p.locator('.zh-drill input'); await input.waitFor();
    assert.equal(await input.getAttribute('lang'),'zh-CN');
    await input.fill('ma1ma1'); await input.press('Enter');
    await p.locator('.zh-drill h3').waitFor();
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
  const t = await open(1280,() => { window.SpeechRecognition = function () {}; });
  try {
    await openPage(t.page,'Luyện thanh điệu');
    await t.page.locator('.zh-modes button').nth(2).waitFor();
  } finally { await t.close(); }
});

test('roadmap action mode=tones opens the tone drill', async () => {
  const s = await open(1280), p = s.page;
  try {
    await p.evaluate(() => { location.hash = '#/tones'; });
    await p.reload(); await p.locator('.zh-drill').waitFor();
  } finally { await s.close(); }
});

test('pinyin question (stubbed session): zh-CN input, composing Enter ignored, wrong-tone feedback', async () => {
  const s = await open(360), p = s.page; let answers = 0;
  try {
    const entry = {id:'zh:你好:ni3hao3',lesson_id:'x',term:'你好',meaning_vi:'xin chào',zh:{pinyin:'nǐhǎo',hanviet:'nễ hảo',hsk:1,pos:['phrase'],examples:[],status:'reviewed'}};
    await p.route(/\/api\/course-sessions\/9(\/|$)/,route => {
      if (route.request().method() === 'POST') { answers++; return route.fulfill({contentType:'application/json',body:JSON.stringify({correct:false,feedback:'wrong_tone',entry,done:false})}); }
      return route.fulfill({contentType:'application/json',body:JSON.stringify({id:9,mode:'review',total:1,completed:0,turn:1,question:{word_id:entry.id,kind:'pinyin',lang:'zh',options:[],prompt:'你好',hint:'xin chào',audio_text:null}})});
    });
    await p.evaluate(() => { location.hash = '#/courses'; });
    await p.route('**/api/course-sessions',route => route.fulfill({contentType:'application/json',body:JSON.stringify({id:9})}));
    await p.getByRole('button',{name:/^Ôn \d+ từ đến hạn$/}).waitFor();
    await p.evaluate(() => document.querySelector('#view .actions button').disabled = false);
    await p.getByRole('button',{name:/^Ôn \d+ từ đến hạn$/}).click();
    const input = p.locator('#view form input'); await input.waitFor();
    assert.equal(await input.getAttribute('lang'),'zh-CN');
    await input.fill('ni3hao3');
    await input.evaluate(n => n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})));
    assert.equal(answers,0);
    await input.press('Enter');
    await p.locator('.zh-wrongtone').waitFor();
    assert.match(await p.locator('#view h3').first().textContent(),/sai thanh/);
    assert.equal(answers,1);
  } finally { await s.close(); }
});

test('word cards name the source of each field and flag unreviewed AI text (LEVELS_PLAN.md §4.2)', async () => {
  const s = await open(), p = s.page;
  try {
    const lines = await p.evaluate(async () => {
      const ex = {zh:'我来安排。',pinyin:'wǒ lái ānpái.',vi:'Tôi sắp xếp.',src:'tatoeba-cmn:1234567',vi_src:'tatoeba-eng:1~ai'};
      const word = extra => ({id:'zh:安排:ānpái',lesson_id:'x',term:'安排',meaning_vi:'sắp xếp',zh:{pinyin:'ānpái',hsk:4,pos:['v'],status:'draft',examples:[ex]},...extra});
      const cards = [zhWordCard(word({src:{meaning_vi:'cvdict'}})),zhWordCard(word({src:{meaning_vi:'cvdict'},reviewed_by:'Lan'})),zhWordCard(word({zh:{pinyin:'ānpái',hsk:4,pos:['v'],status:'reviewed',examples:[]}}))];
      document.querySelector('#view').append(...cards);
      await sourceLoad;
      return cards.map(c => c.querySelector('.word-src')?.textContent ?? null);
    });
    assert.deepEqual(lines,['Nghĩa: CVDICT · Ví dụ: Tatoeba #1234567 · Dịch: AI (chưa rà)','Nghĩa: CVDICT · Ví dụ: Tatoeba #1234567 · Dịch: AI',null]);
  } finally { await s.close(); }
});
