// Chromium + real Rust backend: JLPT vocabulary list, kanji page, kana tables and drill, course session (8 kinds, IME guard), shortcuts, 360px layout.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'ja_browser',password:'test-password-123',display_name:'Ja Browser'},201);
  await api.request('/profile','PUT',{exam:'jlpt',target:5,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(width = 1280, init) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  if (init) await context.addInitScript(init);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'ja');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const {openPage} = require('./nav-helper.cjs');
const nav = (page,name) => ({click:() => openPage(page,name)});

test('vocabulary list: nav, ruby, level filter, romaji/kana/Hán Việt search, H and O toggles, 360px', async () => {
  for (const width of [1280,360]) {
    const s = await open(width), p = s.page;
    try {
      await nav(p,'Từ vựng').click();
      await p.locator('.ja-word').first().waitFor();
      assert.equal(await p.locator('.ja-word .kanji-card').first().getAttribute('lang'),'ja');
      assert.ok(await p.locator('.ja-word ruby rt').count() > 0,'kanji words carry ruby furigana');
      assert.ok(await p.locator('.ja-word .ja-hv').count() > 0);
      assert.ok(await p.locator('.ja-word .ja-example').count() > 0);
      await p.getByLabel('Cấp JLPT').selectOption('5');
      await p.waitForFunction(() => /Trang 1/.test(document.querySelector('#view [role=status]').textContent));
      await p.getByLabel('Tìm từ').fill('taberu');
      await p.locator('.ja-word',{hasText:/食.*べる/}).first().waitFor();
      await p.getByLabel('Tìm từ').fill('たべる');
      await p.locator('.ja-word',{hasText:/食.*べる/}).first().waitFor();
      await p.getByLabel('Tìm từ').fill('');
      await p.getByLabel('Cấp JLPT').selectOption('');
      await p.getByLabel('Tìm từ').fill('thùy');
      await p.locator('.ja-word',{hasText:/誰.*か/}).first().waitFor();
      await p.keyboard.press('Escape');
      // Hán Việt is shown by default, romaji hidden; H and O flip them.
      assert.equal(await p.locator('.ja-hv').first().isVisible(),true);
      assert.equal(await p.locator('.ja-romaji').first().isVisible(),false);
      await p.keyboard.press('o');
      assert.equal(await p.locator('.ja-word .ja-romaji').first().isVisible(),true);
      await p.keyboard.press('o');
      assert.equal(await p.locator('.ja-word .ja-romaji').first().isVisible(),false);
      await p.keyboard.press('h');
      assert.equal(await p.locator('.ja-word .ja-hv').first().isHidden(),true);
      await p.keyboard.press('h');
      await p.keyboard.press('p');
      assert.equal(await p.evaluate(() => document.body.dataset.jaFurigana),'over');
      assert.ok(await noScroll(p));
    } finally { await s.close(); }
  }
});

test('kanji page: list, level filter, card with on/kun, strokes, radical, Hán Việt and words; deep link', async () => {
  for (const width of [1280,360]) {
    const s = await open(width), p = s.page;
    try {
      await nav(p,'Kanji').click();
      await p.locator('.ja-tile').first().waitFor();
      assert.ok(await p.locator('.ja-kanji-grid .ja-tile').count() > 50);
      await p.getByLabel('Cấp JLPT').selectOption('4');
      const n4 = await p.locator('.ja-tile').count();
      await p.getByLabel('Cấp JLPT').selectOption('5');
      assert.notEqual(await p.locator('.ja-tile').count(),n4);
      await p.getByLabel('Tìm kanji').fill('食');
      await p.locator('.ja-tile').first().click();
      await p.locator('.ja-kanji').waitFor();
      const text = await p.locator('.ja-kanji').innerText();
      for (const label of ['Số nét','Bộ thủ','Âm On','Âm Kun','Hán Việt','Nghĩa']) assert.match(text,new RegExp(label));
      assert.ok(await p.locator('.zh-entry').count() >= 1,'words using the kanji');
      assert.match(await p.evaluate(() => decodeURIComponent(location.hash)),/#\/kanji\/食/);
      assert.ok(await noScroll(p));
      await p.reload(); await p.locator('.ja-kanji').waitFor();
      await p.getByRole('button',{name:'← Về danh sách kanji'}).click();
      await p.locator('.ja-tile').first().waitFor();
    } finally { await s.close(); }
  }
  // A kanji course is offered from the page and sorted by order.
  const s = await open(1280);
  try {
    await nav(s.page,'Kanji').click();
    await s.page.getByRole('button',{name:'Mở khóa'}).first().waitFor();
    const titles = await s.page.locator('#view .card h2').allTextContents();
    assert.ok(titles.indexOf('Kanji JLPT N5') < titles.indexOf('Kanji JLPT N4'));
  } finally { await s.close(); }
});

test('kana page: hiragana/katakana tables and the three drill modes with feedback at 360px', async () => {
  const s = await open(360,() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; }), p = s.page;
  try {
    await nav(p,'Kana').click();
    await p.locator('.ja-kana-table').first().waitFor();
    assert.equal(await p.locator('.ja-kana-group').first().locator('.ja-kana-cell').count(),46);
    assert.match(await p.locator('.ja-kana-group').first().innerText(),/あ[\s\S]*a/);
    await p.getByRole('button',{name:'Katakana',exact:true}).first().click();
    assert.match(await p.locator('.ja-kana-group').first().innerText(),/ア/);
    assert.equal(await p.locator('.ja-modes button[data-mode]').count(),3);
    assert.equal(await p.locator('.ja-kana-cell').first().evaluate(n => n.getBoundingClientRect().height >= 44),true);
    // Listen: keys 1-4 pick an option.
    await p.locator('.zh-drill [data-kb-choices] button').first().waitFor();
    assert.equal(await p.locator('.zh-drill [data-kb-choices] button').count(),4);
    await p.keyboard.press('1');
    await p.locator('.zh-drill h3').waitFor();
    await p.waitForFunction(() => /1 lượt/.test(document.querySelector('main').textContent));
    // Type: romaji prompt, kana answer only (retyping the romaji prompt is refused, not graded), composing Enter ignored.
    await p.getByRole('button',{name:'Gõ kana từ romaji'}).click();
    const input = p.locator('.zh-drill input'); await input.waitFor();
    assert.equal(await input.getAttribute('lang'),'ja');
    const romaji = (await p.locator('.zh-drill h2').textContent()).trim();
    await input.fill(romaji);
    await input.press('Enter');
    await p.getByText('Chế độ này cần gõ kana').first().waitFor();
    assert.equal(await p.locator('.zh-drill h3').count(),0,'romaji is not graded in type mode');
    assert.equal(await p.locator('.zh-drill .zh-preview').textContent(),'','no romaji→kana preview gives the answer away');
    await input.fill(await p.evaluate(r => EnglishPathJa.toKana(r),romaji));
    await input.evaluate(n => n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})));
    assert.equal(await p.locator('.zh-drill h3').count(),0,'Enter during composition does not submit');
    await input.press('Enter');
    await p.locator('.zh-drill h3').waitFor();
    assert.equal(await p.locator('.zh-drill h3').textContent(),'Chính xác');
    // Read: wrong answer shows feedback and the correct reading.
    await p.getByRole('button',{name:'Đọc kana ra romaji'}).click();
    const read = p.locator('.zh-drill input'); await read.waitFor();
    await read.fill('zzz'); await read.press('Enter');
    await p.locator('.zh-drill h3').waitFor();
    assert.notEqual(await p.locator('.zh-drill h3').textContent(),'Chính xác');
    assert.ok(await p.locator('.ja-kana-answer').count() === 1);
    await p.waitForFunction(() => /Các cặp hay nhầm[\s\S]*→/.test(document.querySelector('main').textContent));
    await p.getByLabel('Nhóm âm').selectOption('sokuon');
    await p.locator('.zh-drill').waitFor();
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('real course session: lesson cards show kanji + ruby, quiz kinds render and submit', async () => {
  const courses = (await api.request('/courses?lang=ja')).courses.filter(r => r.kind === 'word').sort((a,b) => a.course.order - b.course.order);
  const lesson = (await api.request(`/courses/${encodeURIComponent(courses[0].course.id)}`)).lessons[0].lesson.id;
  const s = await open(360), p = s.page;
  try {
    await p.evaluate(id => { location.hash = `#/lesson/${encodeURIComponent(id)}`; location.reload(); },lesson);
    await p.locator('.ja-word').first().waitFor();
    await p.getByRole('button',{name:/Học nhóm 5 từ/}).click();
    await p.locator('.flashcard .kanji-card').waitFor();
    for (let i = 0; i < 5; i++) {
      await p.getByRole('button',{name:'Lật thẻ'}).click();
      assert.ok(await p.locator('.flashcard .ja-details').count() === 1);
      await p.getByRole('button',{name:'Thẻ tiếp'}).click();
    }
    await p.getByRole('button',{name:'Bắt đầu kiểm tra'}).click();
    const seen = new Set();
    for (let i = 0; i < 40; i++) {
      await p.locator('#view [data-kb-choices] > button, #view form input, #view h2:has-text("Hoàn thành")').first().waitFor();
      if (await p.getByRole('heading',{name:/Hoàn thành/}).count()) break;
      const input = p.locator('#view form input');
      if (await input.count()) {
        assert.equal(await input.getAttribute('lang'),'ja'); seen.add('typed');
        await input.fill('xx'); await input.press('Enter');
      } else { seen.add('choice'); await p.locator('#view [data-kb-choices] > button').first().click(); }
      await p.locator('#view h3').waitFor();
      await p.getByRole('button',{name:'Tiếp tục'}).click();
    }
    assert.ok(seen.size >= 1);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('all 8 question kinds render and submit (stubbed session): typed input lang=ja, composing Enter ignored, reading feedback', async () => {
  const s = await open(360), p = s.page; const answers = []; let turn = 0;
  const entry = {id:'ja:食べる:たべる',lesson_id:'x',term:'食べる',meaning_vi:'ăn',ja:{kana:'たべる',hanviet:'thực',jlpt:5,pos:['v1'],examples:[{ja:'パンを食べる。',furigana:'パンを{食|た}べる。',vi:'Ăn bánh mì.'}],status:'reviewed'}};
  const opts = (...list) => list;
  const questions = [
    {kind:'ja2vi',prompt:'食べる',options:opts('ăn','uống','đi','đọc')},
    {kind:'listen',prompt:'Nghe và chọn từ đúng',options:opts('食べる','飲む','行く','読む'),audio_text:'食べる'},
    {kind:'reading',prompt:'食べる',hint:'ăn',options:[]},
    {kind:'vi2ja',prompt:'ăn',options:[]},
    {kind:'hyoki',prompt:'たべる',hint:'ăn',options:opts('食べる','飲る','喰べる','食める')},
    {kind:'cloze',prompt:'パンを＿＿。',hint:'Ăn bánh mì.',options:opts('食べる','飲む','行く','読む')},
    {kind:'kanji2vi',prompt:'食',options:opts('ăn','nước','lửa','cây')},
    {kind:'kanji_reading',prompt:'食',hint:'ăn',options:opts('しょく','か','ほん','じん')},
  ].map(q => ({word_id:entry.id,lang:'ja',audio_text:null,...q}));
  try {
    await p.route(/\/api\/course-sessions\/9(\/|$)/,route => {
      if (route.request().method() === 'POST') {
        answers.push(JSON.parse(route.request().postData()).answer); const kind = questions[turn].kind; turn++;
        const body = {correct:kind !== 'reading',feedback:kind === 'reading' ? 'long_vowel' : null,expected_kana:kind === 'reading' ? 'たべる' : null,entry,done:turn >= questions.length};
        return route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
      }
      return route.fulfill({contentType:'application/json',body:JSON.stringify({id:9,mode:'review',total:8,completed:turn,turn,question:questions[turn] || null})});
    });
    await p.route('**/api/course-sessions',route => route.fulfill({contentType:'application/json',body:JSON.stringify({id:9})}));
    await p.evaluate(() => { void startCourseSession('review'); });
    for (const q of questions) {
      await p.locator('#view [data-kb-choices] > button, #view form input').first().waitFor();
      assert.ok((await p.locator('#view .eyebrow').nth(1).textContent()).length > 3);
      const input = p.locator('#view form input');
      if (['reading','vi2ja'].includes(q.kind)) {
        assert.equal(await input.getAttribute('lang'),'ja');
        const before = answers.length;
        await input.fill('tabeeru');
        assert.match(await p.locator('.zh-preview').textContent(),/たべえる/);
        await input.evaluate(n => n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})));
        assert.equal(answers.length,before,'composing Enter is ignored');
        await input.press('Enter');
      } else {
        assert.equal(await input.count(),0);
        assert.ok(await p.locator('#view [data-kb-choices] > button').count() >= 2);
        if (['listen','hyoki','cloze','kanji_reading'].includes(q.kind)) assert.equal(await p.locator('#view [data-kb-choices] > button').first().getAttribute('lang'),'ja');
        await p.keyboard.press('1');
      }
      await p.locator('#view h3').waitFor();
      if (q.kind === 'reading') {
        const note = await p.locator('.zh-wrongtone').textContent();
        assert.match(note,/trường âm/); assert.match(note,/たべる/); assert.match(note,/taberu/);
      }
      assert.ok(await p.locator('#view .ja-word').count() === 1,'feedback shows the word card');
      if (q.kind !== questions.at(-1).kind) await p.getByRole('button',{name:'Tiếp tục'}).click();
    }
    assert.equal(answers.length,8);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('shortcut sheet lists the Japanese group (H, O, 1-4) and ? works', async () => {
  const s = await open(1280), p = s.page;
  try {
    await nav(p,'Kana').click(); await p.locator('.ja-kana-table').first().waitFor();
    await p.keyboard.press('?');
    const text = await p.locator('.shortcut-dialog').innerText();
    assert.match(text,/Tiếng Nhật/); assert.match(text,/romaji/); assert.match(text,/Hán Việt/); assert.match(text,/1–4/);
    await p.keyboard.press('Escape');
  } finally { await s.close(); }
});

test('zh and en navigation do not show the Japanese pages', async () => {
  await api.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
  try {
    for (const [exam,lang] of [['hsk','zh'],['toeic','en']]) {
      if (exam === 'toeic') await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:30});
      await api.request('/profile/active','POST',{exam});
      const context = await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
      await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
      const page = await context.newPage(); page.setDefaultTimeout(8000);
      try {
        await page.goto(server.base); await page.waitForFunction(l => document.body.dataset.lang === l,lang);
        await page.locator('.primary-nav [data-nav=words]').click(); await page.locator('nav.nav-tabs').waitFor();
        assert.equal(await page.locator('nav.nav-tabs a[data-route=kanji]').count(),0); assert.equal(await page.locator('nav.nav-tabs a[data-route=kana]').count(),0);
        assert.equal(await page.locator('.ja-toolbar').count(),0);
      } finally { await context.close(); }
    }
  } finally { await api.request('/profile/active','POST',{exam:'jlpt'}); }
});

test('cloze/hyoki without options fall back to a kana input and never say "tiếng Anh"', async () => {
  const s = await open(360), p = s.page; let turn = 0;
  const entry = {id:'ja:食べる:たべる',lesson_id:'x',term:'食べる',meaning_vi:'ăn',ja:{kana:'たべる',jlpt:5,pos:['v1'],examples:[],status:'reviewed'}};
  const questions = ['cloze','hyoki'].map(kind => ({word_id:entry.id,lang:'ja',kind,prompt:'パンを＿＿。',hint:'ăn',options:[],audio_text:null}));
  try {
    await p.route(/\/api\/course-sessions\/9(\/|$)/,route => {
      if (route.request().method() === 'POST') { turn++; return route.fulfill({contentType:'application/json',body:JSON.stringify({correct:true,entry,done:true})}); }
      return route.fulfill({contentType:'application/json',body:JSON.stringify({id:9,mode:'review',total:2,completed:0,turn,question:questions[turn]})});
    });
    await p.route('**/api/course-sessions',route => route.fulfill({contentType:'application/json',body:JSON.stringify({id:9})}));
    await p.evaluate(() => { void startCourseSession('review'); });
    for (let i = 0; i < 2; i++) {
      const input = p.locator('#view form input'); await input.waitFor();
      assert.equal(await input.getAttribute('lang'),'ja');
      assert.doesNotMatch(await p.locator('#view').innerText(),/tiếng Anh/);
      if (i === 0) { await input.fill('たべる'); await input.press('Enter'); await p.locator('#view h3').waitFor(); await p.getByRole('button',{name:'Tiếp tục'}).click(); }
    }
  } finally { await s.close(); }
});
