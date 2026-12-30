// Chromium + real Rust API: every screen at every common viewport has no horizontal overflow, readable line length
// and (on touch devices) tap targets of at least 44px. Set EXAM_ENGLISH_SCREENSHOT_DIR to also write full-page screenshots.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
const {startStub} = require('./youtube-stub.cjs');
const {startStub: startReadingStub} = require('./reading-stub.cjs');
let server, stub, readingStub, browser, api, wizardApi, routes;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
const VIEWPORTS = [
  {name:'320',width:320,height:640,touch:true},{name:'375',width:375,height:667,touch:true},{name:'414',width:414,height:896,touch:true},
  {name:'768',width:768,height:1024,touch:true},{name:'1024',width:1024,height:768,touch:false},{name:'1280',width:1280,height:800,touch:false},
  {name:'1920',width:1920,height:1080,touch:false},{name:'844x390',width:844,height:390,touch:true},
];
before(async () => {
  stub = await startStub(); readingStub = await startReadingStub();
  server = await startServer({env:{YOUTUBE_BASE_URL:stub.base,VOA_BASE_URL:readingStub.base,GUTENDEX_BASE_URL:readingStub.base,GUTENBERG_BASE_URL:readingStub.base}}); api = client(server.base);
  wizardApi = client(server.base);
  await wizardApi.request('/auth/register','POST',{username:'resp_wizard',password:'test-password-123',display_name:'Wizard'},201);
  await wizardApi.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  await api.request('/auth/register','POST',{username:'resp_learner',password:'test-password-123',display_name:'Resp Learner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
  const catalog = await api.request('/catalog?exam=toeic');
  const section = skill => catalog.sections.find(s => s.skill === skill && s.items > 0).section;
  const reading = await api.request('/practice','POST',{exam:'toeic',skill:'reading',section:section('reading'),mode:'drill'});
  const listening = await api.request('/practice','POST',{exam:'toeic',skill:'listening',section:section('listening'),mode:'drill'});
  const done = await api.request('/practice','POST',{exam:'toeic',skill:'reading',section:section('reading'),mode:'drill'});
  await api.request(`/practice/${done.attempt_id}/submit`,'POST',{answers:{}});
  const test_ = await api.request('/tests','POST',{exam:'toeic',skill:'general',mode:'mini'});
  const topics = await api.request('/topics');
  const topicId = (topics.topics || topics.domains?.flatMap(d => d.topics) || [])[0]?.id;
  const writing = (await api.request('/tasks?exam=toeic&skill=writing')).tasks[0].id;
  const speaking = (await api.request('/tasks?exam=toeic&skill=speaking')).tasks[0].id;
  const courses = await api.request('/courses');
  const course = (courses.courses || courses.rows || courses)[0];
  const courseId = course.course?.id || course.id;
  const lessonId = (await api.request(`/courses/${encodeURIComponent(courseId)}`)).lessons[0].lesson.id;
  const study = (await api.request('/study?exam=toeic&skill=reading&level=5')).items[0].id;
  const grammar = await api.request('/grammar/sessions','POST',{mode:'mix'});
  const word = (await api.request('/vocab?exam=toeic')).words[0];
  await api.request('/srs','POST',{word:word.word,context:word.example});
  const video = await api.request('/youtube/import','POST',{video_id:'AAAAAAAAAAA',title:'Responsive video'},201);
  const news = await api.request('/reading/docs/import','POST',{kind:'news',source_id:'1001'},201), book = await api.request('/reading/docs/import','POST',{kind:'book',source_id:'11'},201);
  await api.request('/roadmap','POST',{weeks:8});
  routes = [
    ['profile','#/profile'],['dashboard','#/dashboard'],['practice','#/practice'],['attempt-reading',`#/practice/${reading.attempt_id}`],
    ['attempt-listening',`#/practice/${listening.attempt_id}`],['attempt-result',`#/practice/${done.attempt_id}`],['study','#/study'],
    ['study-item',`#/study/${study}`],['topics','#/topics'],['topic',`#/topics/${topicId}`],['writing','#/writing'],['writing-editor',`#/task/${writing}`],
    ['speaking','#/speaking'],['speaking-editor',`#/task/${speaking}`],['tests','#/tests'],['exam',`#/tests/${test_.attempt_id}`],['errors','#/errors'],
    ['flashcards','#/srs'],['courses','#/courses'],['course',`#/courses/${courseId}`],['course-lesson',`#/lesson/${lessonId}`],['vocab','#/vocab'],
    ['grammar','#/grammar'],['grammar-session',`#/grammar/${grammar.id}`],['lessons','#/lessons'],['resources','#/resources'],
    ['youtube','#/youtube'],['youtube-video',`#/youtube/${video.id}`],
    ['reading','#/reading'],['reader-news',`#/reading/doc/${news.id}`],['reader-book',`#/reading/doc/${book.id}/1`],['reports','#/reports'],['reports-week','#/reports'],['roadmap','#/roadmap'],
  ].filter(([,hash]) => !hash.endsWith('/undefined'));
});
after(async () => { await browser?.close(); await server?.stop(); await stub?.stop(); await readingStub?.stop(); });

async function newPage(viewport, cookie) {
  const context = await browser.newContext({viewport:{width:viewport.width,height:viewport.height},isMobile:viewport.touch,hasTouch:viewport.touch,deviceScaleFactor:viewport.touch ? 2 : 1});
  if (cookie) await context.addCookies([{name:'ee_session',value:cookie.split('=')[1],url:server.base}]);
  await context.route(/^https?:\/\/[^/]*(youtube|ytimg|googlevideo)[^/]*\//,route => route.request().url().includes('ytimg.com') ? route.fulfill({status:200,contentType:'image/png',body:PNG}) : route.fulfill({status:200,contentType:'text/html',body:'<html><body>stub</body></html>'}));
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  return {context,page};
}
async function shot(page, viewport, name) {
  const dir = process.env.EXAM_ENGLISH_SCREENSHOT_DIR; if (!dir) return;
  fs.mkdirSync(dir,{recursive:true}); await page.screenshot({path:path.join(dir,`${name}-${viewport.name}.png`),fullPage:true});
}
// Returns everything that breaks the layout contract on the current screen.
function audit(page, viewport) {
  return page.evaluate(({touch,wide}) => {
    const problems = [], limit = innerWidth;
    const name = n => `${n.tagName.toLowerCase()}${n.id ? '#' + n.id : ''}${n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\s+/).join('.') : ''}`;
    const visible = n => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !n.closest('[hidden],dialog:not([open]),details:not([open]) > :not(summary)'); };
    if (document.documentElement.scrollWidth > limit) {
      const wide_ = [...document.querySelectorAll('body *')].filter(n => visible(n) && n.getBoundingClientRect().right > limit + 1 && !n.closest('.scroll-x,pre,table,.nav-scroll,nav')).slice(0,6).map(name);
      problems.push(`horizontal overflow ${document.documentElement.scrollWidth}>${limit}: ${wide_.join(' | ')}`);
    }
    const main = document.querySelector('#view,.auth');
    if (!main || main.getBoundingClientRect().height < 20) problems.push('main content missing');
    if (touch) {
      const targets = [...document.querySelectorAll('button,a[href],select,textarea,summary,[role=button],[role=tab],input:not([type=hidden])')].filter(visible);
      for (const n of targets) {
        if (n.closest('.study-word') || n.classList.contains('study-word')) continue;
        if (n.tagName === 'A' && getComputedStyle(n).display === 'inline') continue;
        const box = (n.matches('input[type=checkbox],input[type=radio]') ? n.closest('label') || n : n).getBoundingClientRect();
        if (box.width < 43.5 || box.height < 43.5) problems.push(`small target ${Math.round(box.width)}x${Math.round(box.height)} ${name(n)} "${(n.textContent || n.getAttribute('aria-label') || '').trim().slice(0,24)}"`);
      }
      const inputs = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]),select,textarea')].filter(visible);
      for (const n of inputs) if (parseFloat(getComputedStyle(n).fontSize) < 16 && innerWidth <= 900) problems.push(`input font ${getComputedStyle(n).fontSize} ${name(n)}`);
    }
    if (wide) for (const n of document.querySelectorAll('#view p,#view .passage,#view .lesson')) {
      if (visible(n) && n.textContent.length > 160 && n.getBoundingClientRect().width > 780) problems.push(`line too long ${Math.round(n.getBoundingClientRect().width)}px ${name(n)}`);
    }
    return problems;
  },{touch:viewport.touch,wide:viewport.width >= 1280});
}
async function settle(page) {
  await page.waitForFunction(() => document.querySelector('#view')?.children.length > 0 || document.querySelector('.auth'));
  await page.waitForTimeout(350);
}

for (const viewport of VIEWPORTS) {
  test(`every screen fits at ${viewport.name}`, async () => {
    const {context,page} = await newPage(viewport,api.cookie), failures = [], seen = new Set();
    // The same shared chrome (top bar, nav) is audited on every screen: report each distinct problem once.
    const record = (name,found) => { for (const problem of found) if (!seen.has(problem)) { seen.add(problem); failures.push(`${name}: ${problem}`); } };
    try {
      await page.goto(server.base + '/#/dashboard'); await settle(page);
      for (const [name,hash] of routes) {
        await page.evaluate(h => { location.hash = h; }, hash); await settle(page);
        if (name === 'youtube-video') {
          for (const skill of ['Dịch','Viết']) await page.getByRole('checkbox',{name:new RegExp('^' + skill)}).check();
          await page.getByRole('button',{name:'Bắt đầu',exact:true}).click();
          for (const tab of ['Nghe','Nói','Đọc','Viết','Dịch']) {
            await page.getByRole('tab',{name:tab,exact:true}).click(); await page.waitForTimeout(150);
            record(`${name}/${tab}`,await audit(page,viewport));
          }
        }
        if (name === 'dashboard') {
          await page.evaluate(() => { location.hash = '#/profile'; }); await page.locator('.experience-settings').waitFor(); await page.waitForTimeout(150);
          record('settings-panel',await audit(page,viewport)); await page.evaluate(() => { location.hash = '#/dashboard'; }); await settle(page);
        }
        if (name === 'reading') { await page.getByRole('tab',{name:'Sách'}).click(); await page.waitForTimeout(300); record('reading-books',await audit(page,viewport)); await page.getByRole('tab',{name:'Tin tức'}).click(); await page.waitForTimeout(300); }
        if (name === 'reports-week') { await page.getByRole('tab',{name:'Báo cáo tuần'}).click(); await page.waitForTimeout(400); }
        if (name === 'roadmap') { await page.getByRole('tab',{name:'Tuần'}).click(); await page.waitForTimeout(300); record('roadmap-week',await audit(page,viewport)); await page.getByRole('tab',{name:'Tháng'}).click(); await page.waitForTimeout(300); }
        if (name === 'flashcards') { const flip = page.getByRole('button',{name:'Lật thẻ'}); if (await flip.count()) { await flip.click(); await page.waitForTimeout(600); } }
        record(name,await audit(page,viewport));
        await shot(page,viewport,name);
        if (name === 'dashboard' && !viewport.touch) {
          await page.keyboard.press('Shift+?'); await page.waitForTimeout(150);
          record('shortcut-dialog',await audit(page,viewport));
          await shot(page,viewport,'dialog'); await page.keyboard.press('Escape');
        }
      }
      const wizard = await newPage(viewport,wizardApi.cookie);
      try { await wizard.page.goto(server.base + '/#/roadmap'); await settle(wizard.page); record('roadmap-wizard',await audit(wizard.page,viewport)); await shot(wizard.page,viewport,'roadmap-wizard'); } finally { await wizard.context.close(); }
      // Sign-in screen has no session.
      const anonymous = await newPage(viewport);
      try {
        await anonymous.page.goto(server.base); await settle(anonymous.page);
        record('login',await audit(anonymous.page,viewport));
        await shot(anonymous.page,viewport,'login');
      } finally { await anonymous.context.close(); }
    } finally { await context.close(); }
    assert.deepEqual(failures,[]);
  });
}

test('200% text zoom does not break the layout', async () => {
  const {context,page} = await newPage({width:375,height:667,touch:true},api.cookie);
  try {
    await page.goto(server.base + '/#/dashboard'); await settle(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    for (const hash of ['#/dashboard','#/practice','#/tests','#/vocab']) {
      await page.evaluate(h => { location.hash = h; }, hash); await settle(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),`${hash} overflows at 200%`);
    }
  } finally { await context.close(); }
});

test('top bar stays one row at 320px and keeps accessible control names', async () => {
  const {context,page} = await newPage({width:320,height:640,touch:true},api.cookie);
  try {
    await page.goto(server.base + '/#/dashboard'); await settle(page);
    assert.ok(await page.evaluate(() => document.querySelector('.topbar').getBoundingClientRect().height <= 64),'top bar wrapped onto a second row');
    await page.getByRole('button',{name:'Tạm dừng học'}).waitFor(); await page.locator('.menu-toggle').click(); await page.getByRole('button',{name:'Đăng xuất'}).waitFor();
  } finally { await context.close(); }
});
