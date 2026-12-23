// Chromium + real Rust API: training-method UI (handwriting card, English cloze, roadmap handwriting option, quota card,
// kana per-type bars and gate banner, roadmap activity actions, per-card reading aids).
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, en, hsk, hsk1, jp;
const everyDay = m => Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d => [d,m]));
before(async () => {
  server = await startServer();
  [en,hsk,hsk1,jp] = [client(server.base),client(server.base),client(server.base),client(server.base)];
  const specs = [[en,'mt_en',{exam:'toeic',target:750,daily_minutes:45}],[hsk,'mt_hsk3',{exam:'hsk',target:3,daily_minutes:45}],[hsk1,'mt_hsk1',{exam:'hsk',target:1,daily_minutes:45}],[jp,'mt_jlpt',{exam:'jlpt',target:5,daily_minutes:45}]];
  for (const [c,name,profile] of specs) {
    await c.request('/auth/register','POST',{username:name,password:'test-password-123',display_name:name},201);
    await c.request('/profile','PUT',profile);
  }
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });

// Learn rounds show a preview of 5 cards first; flip each and move on until the quiz can start.
async function toQuiz(p) {
  const start = p.getByRole('button',{name:'Bắt đầu kiểm tra'});
  for (let i = 0; i < 8 && !(await start.count()); i++) { await p.getByRole('button',{name:'Lật thẻ'}).click(); await p.getByRole('button',{name:'Thẻ tiếp'}).click(); }
  await start.click();
}
async function open(user) {
  const context = await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:user.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(10000); page.on('pageerror',e => errors.push(e.message));
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}

test('handwriting card: paper fallback, flip reveals the character, Quên/Nhớ rate it (keys 1/2)', async () => {
  const s = await open(hsk), p = s.page;
  try {
    await p.goto(server.base);
    await p.waitForFunction(() => typeof runAction === 'function' && document.querySelector('#view h1,#view h2'));
    await p.evaluate(() => runAction({page:'courses',params:{mode:'learn',course_id:'zh-handwriting'}}));
    await toQuiz(p);
    // The stroke board (quiz mode) is the default; "Viết trên giấy" switches to the self-graded paper flow.
    await p.locator('.sw-board.sw-quiz').waitFor();
    await p.getByRole('button',{name:'Viết trên giấy, tự chấm'}).click();
    const flip = p.getByRole('button',{name:'Lật thẻ'}); await flip.waitFor();
    assert.equal(await p.locator('.write-reveal').count(),0,'character hidden before the flip');
    assert.ok(await p.locator('#view .eyebrow',{hasText:'Viết chữ Hán'}).count() >= 1);
    await flip.click();
    const reveal = p.locator('.write-reveal .zh-prompt'); await reveal.waitFor();
    assert.equal([...(await reveal.textContent())].length,1);
    await p.getByRole('button',{name:/^Quên/}).waitFor(); await p.getByRole('button',{name:/^Nhớ/}).waitFor();
    await p.keyboard.press('2');
    await p.getByRole('heading',{name:'Chính xác'}).waitFor();
  } finally { await s.close(); }
});

test('English cloze is a multiple-choice card with a blank', async () => {
  const s = await open(en), p = s.page;
  try {
    const lessonCourse = (await en.request('/courses')).courses[0].course.id;
    const lesson = (await en.request(`/courses/${encodeURIComponent(lessonCourse)}`)).lessons[0].lesson.id;
    // Real session, but the first question is replaced by a cloze card so the UI path is deterministic.
    await p.route(/\/api\/course-sessions\/[^/]+$/,async route => {
      const response = await route.fetch(), body = await response.json();
      if (body.question) body.question = {...body.question,kind:'cloze',prompt:'Please _____ the report by Friday.',hint:'Vui lòng nộp báo cáo trước thứ Sáu.',options:['submit','remember','suggest','arrive'],audio_text:null};
      await route.fulfill({response,json:body});
    });
    await p.goto(server.base);
    await p.waitForFunction(() => typeof startCourseSession === 'function' && document.querySelector('#view h1,#view h2'));
    await p.evaluate(id => startCourseSession('learn',id),lesson);
    await toQuiz(p);
    await p.getByRole('heading',{name:/_____/}).waitFor();
    assert.ok(await p.locator('#view .eyebrow',{hasText:'Chọn từ điền vào chỗ trống'}).count() >= 1);
    assert.equal(await p.locator('[data-kb-choices] > button').count(),4);
    assert.equal(await p.getByText('Vui lòng nộp báo cáo').count(),1);
  } finally { await s.close(); }
});

test('roadmap wizard offers handwriting only for HSK2-3; quota card shows the warning', async () => {
  for (const [user,shown] of [[hsk,true],[hsk1,false],[en,false],[jp,false]]) {
    const s = await open(user), p = s.page;
    try {
      await p.goto(`${server.base}/#/roadmap`); await p.getByRole('heading',{name:'Lập lộ trình học'}).waitFor();
      const box = p.getByRole('checkbox',{name:/Luyện viết tay chữ Hán/});
      assert.equal(await box.count(),shown ? 1 : 0);
      if (shown) {
        assert.equal(await box.isChecked(),true,'default from defaults.availability.handwriting');
        await box.uncheck(); await p.getByLabel('Hoặc số tuần còn lại').fill('1');
        await p.getByRole('button',{name:'Tạo lộ trình'}).click(); await p.getByRole('heading',{name:/^Thi ngày /}).waitFor();
        const made = await user.request('/roadmap');
        assert.equal(made.roadmap.availability.handwriting,false);
        const quota = p.locator('.rm-quota'); await quota.waitFor();
        assert.match(await quota.textContent(),/từ\/ngày/);
        assert.equal(await quota.locator('.banner.warn').count(),made.vocab_quota.warning_vi ? 1 : 0);
        assert.equal(made.vocab_quota.handwriting,undefined,'handwriting off: no handwriting quota');
      }
    } finally { await s.close(); }
  }
});

test('quota card for JLPT shows kanji, for English the recommended courses', async () => {
  for (const [user,pattern] of [[jp,/Kanji: \d+ chữ\/ngày|Đã mở đủ kanji/],[en,/Khóa khuyến nghị: \S/]]) {
    await user.request('/roadmap','POST',{weeks:6,availability:everyDay(45)});
    const s = await open(user), p = s.page;
    try {
      await p.goto(`${server.base}/#/roadmap`); const quota = p.locator('.rm-quota'); await quota.waitFor();
      assert.match(await quota.textContent(),pattern);
    } finally { await s.close(); }
  }
});

test('kana page: special focus, per-type accuracy bars and gate banner', async () => {
  const d = await jp.request('/ja/kana?mode=type&set=hira&focus=special');
  await jp.request('/ja/kana/answer','POST',{item:d.item,mode:d.mode,answer:'ん'});
  const s = await open(jp), p = s.page;
  try {
    await p.goto(`${server.base}/#/kana`); await p.locator('.kana-types .chart-row').first().waitFor();
    assert.equal(await p.locator('.kana-types .chart-row').count(),5);
    assert.match(await p.locator('.kana-types .chart-row[data-type=basic]').textContent(),/Cơ bản/);
    assert.match(await p.locator('.gate-banner').textContent(),/Cổng kana.*90%.*85%/s);
    assert.ok(await p.locator('select option[value=special]').count() >= 1);
    await p.locator('select').filter({has:p.locator('option[value=special]')}).selectOption('special');
    await p.locator('.kana-types .chart-row').first().waitFor();
  } finally { await s.close(); }
});

test('roadmap actions open the new places: dictation mode, writing revision, fluency speaking, kana', async () => {
  const s = await open(en), p = s.page;
  try {
    await p.goto(server.base); await p.waitForFunction(() => typeof runAction === 'function' && document.querySelector('#view h1,#view h2'));
    await p.evaluate(() => runAction({page:'errors',params:{exam:'toeic',skill:'listening',dictation:true}}));
    await p.getByRole('heading',{name:'Chép chính tả + shadowing'}).waitFor();
    await p.getByRole('button',{name:'Về sổ lỗi sai'}).click(); await p.getByRole('heading',{name:'Sổ lỗi sai'}).waitFor();
    await p.evaluate(() => runAction({page:'writing',params:{exam:'toeic',revision:true}}));
    await p.getByRole('heading',{name:'Viết lại bản đã sửa'}).waitFor();
    await p.evaluate(() => runAction({page:'speaking',params:{exam:'toeic',fluency:true,rounds_sec:[120,90,60]}}));
    await p.getByText(/Luyện trôi chảy: chọn một đề rồi nói 120 → 90 → 60 giây/).waitFor();
    await p.getByRole('button',{name:'Mở đề'}).first().click();
    const banner = p.locator('[data-fluency]'); await banner.waitFor();
    assert.match(await banner.textContent(),/vòng 1\/3 · nói 120 giây/);
  } finally { await s.close(); }
});

test('per-card reading aids: show_pinyin=false hides pinyin in the preview', async () => {
  const s = await open(hsk), p = s.page;
  try {
    await p.route(/\/api\/course-sessions$/,async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch(), body = await response.json();
      body.preview = body.preview.map(w => ({...w,show_pinyin:false})); await route.fulfill({response,json:body});
    });
    await p.goto(server.base); await p.waitForFunction(() => typeof runAction === 'function' && document.querySelector('#view h1,#view h2'));
    await p.evaluate(() => runAction({page:'courses',params:{mode:'learn',course_id:'zh-handwriting'}}));
    const card = p.locator('.flashcard'); await card.waitFor();
    assert.equal(await card.getAttribute('data-pinyin'),'off');
    assert.equal(await card.locator('rt').first().isVisible().catch(() => false),false);
  } finally { await s.close(); }
});

test('English course quiz: an answer flagged leech shows the "Thẻ này hay quên" toast', async () => {
  const s = await open(en), p = s.page;
  try {
    await p.route('**/api/course-sessions/*/answer',async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({response,json:{...body,leech:true}});
    });
    await p.goto(server.base);
    await p.waitForFunction(() => typeof runAction === 'function' && document.querySelector('#view h1,#view h2'));
    await p.evaluate(() => runAction({page:'courses',params:{mode:'learn',course_id:'mochi-course-1'}}));
    await toQuiz(p);
    const answer = p.locator('[data-kb-choices] button,[data-kb-choices] input').first(); await answer.waitFor();
    if (await answer.evaluate(n => n.tagName === 'INPUT')) { await answer.fill('x'); await p.keyboard.press('Enter'); } else await answer.click();
    await p.locator('#notice').filter({hasText:'Thẻ này hay quên'}).waitFor({state:'visible'});
    assert.match(await p.locator('#notice').innerText(),/Thẻ này hay quên — đã chuyển sang danh sách cần học lại/);
  } finally { await s.close(); }
});

test('English quota card names the recommended courses by title, not id', async () => {
  const detail = (await en.request('/roadmap')).vocab_quota?.courses_detail;
  assert.ok(detail?.length,'courses_detail present');
  const s = await open(en), p = s.page;
  try {
    await p.goto(`${server.base}/#/roadmap`); const quota = p.locator('.rm-quota'); await quota.waitFor();
    const text = await quota.locator('small').filter({hasText:'Khóa khuyến nghị'}).innerText();
    for (const c of detail) { assert.ok(c.title && c.title !== c.id); assert.ok(text.includes(c.title),`title ${c.title}`); assert.ok(!text.includes(c.id) || c.title.includes(c.id),'no raw id'); }
  } finally { await s.close(); }
});
