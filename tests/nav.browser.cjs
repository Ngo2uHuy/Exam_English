// Chromium + real Rust API: five primary items per language, mobile bottom nav, every route opens, active item/tab, ≡ menu.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
const PROFILES = {en:{exam:'toeic',target:750},zh:{exam:'hsk',target:3},ja:{exam:'jlpt',target:4}};
const PRIMARY = ['Hôm nay','Từ vựng','Luyện tập','Thi thử','Tiến độ'];
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'nav5_learner',password:'test-password-123',display_name:'Nav Five'},201);
  for (const lang of ['ja','zh','en']) await api.request('/profile','PUT',{...PROFILES[lang],daily_minutes:45});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(lang,{width = 1280,height = 900,path = ''} = {}) {
  await api.request('/profile/active','POST',{exam:PROFILES[lang].exam});
  const context = await browser.newContext({viewport:{width,height}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  await page.goto(server.base + '/' + path); await page.locator('main h1').waitFor();
  return {context,page};
}
const primary = page => page.locator('nav[aria-label="Điều hướng chính"] button');
const tabs = page => page.locator('nav[aria-label="Mục con"] a');
const texts = locator => locator.allTextContents().then(list => list.map(t => t.replace(/\s+/g,' ').trim()));
const goto = async (page,hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.locator('main h1').waitFor(); await page.waitForTimeout(150); };

test('every language shows the same five primary items', async () => {
  for (const lang of ['en','zh','ja']) {
    const {context,page} = await open(lang);
    try {
      assert.equal(await page.evaluate(() => document.body.dataset.lang),lang);
      const labels = (await texts(primary(page))).map(t => PRIMARY.find(name => t.endsWith(name)));
      assert.deepEqual(labels,PRIMARY,lang);
      assert.equal(await page.getByText('chỉ có tiếng Anh').count(),0);
    } finally { await context.close(); }
  }
});

test('tabs per primary item follow the language', async () => {
  const expected = {
    en:{courses:['Hôm nay','Lộ trình'],words:['Học & ôn','Sổ từ vựng','Sổ tay'],practice:['Nghe–Đọc','Viết','Nói','Ngữ pháp','Sổ lỗi sai','Mở rộng']},
    zh:{words:['Học & ôn','Từ HSK & Chữ Hán','Thanh điệu','Sổ tay'],practice:['Nghe–Đọc','Viết','Nói','Ngữ pháp','Sổ lỗi sai','Mở rộng']},
    ja:{words:['Học & ôn','Từ JLPT','Kanji','Kana','Sổ tay'],practice:['Nghe–Đọc','Ngữ pháp','Sổ lỗi sai','Mở rộng']},
  };
  for (const lang of ['en','zh','ja']) {
    const {context,page} = await open(lang);
    try {
      assert.deepEqual(await texts(tabs(page)),['Hôm nay','Lộ trình']);
      await goto(page,'#/courses'); assert.deepEqual(await texts(tabs(page)),expected[lang].words,`${lang} words`);
      await goto(page,'#/practice'); assert.deepEqual(await texts(tabs(page)),expected[lang].practice,`${lang} practice`);
    } finally { await context.close(); }
  }
});

test('active primary item and tab follow the route, including deep links and sub-routes', async () => {
  const {context,page} = await open('en');
  try {
    const active = async () => ({nav:await primary(page).evaluateAll(list => list.filter(n => n.getAttribute('aria-current') === 'page').map(n => n.dataset.nav)),tab:await texts(page.locator('nav[aria-label="Mục con"] a[aria-current=page]'))});
    assert.deepEqual(await active(),{nav:['today'],tab:['Hôm nay']});
    const cases = [['#/roadmap','today','Lộ trình'],['#/courses','words','Học & ôn'],['#/srs','words','Học & ôn'],['#/vocab','words','Sổ từ vựng'],['#/courses/notebook','words','Sổ tay'],['#/practice','practice','Nghe–Đọc'],['#/writing','practice','Viết'],['#/speaking','practice','Nói'],['#/grammar','practice','Ngữ pháp'],['#/errors','practice','Sổ lỗi sai'],['#/study','practice','Mở rộng'],['#/reading','practice','Mở rộng'],['#/youtube','practice','Mở rộng']];
    for (const [hash,nav,tab] of cases) { await goto(page,hash); assert.deepEqual(await active(),{nav:[nav],tab:[tab]},hash); }
    await goto(page,'#/tests'); assert.deepEqual((await active()).nav,['exam']);
    await goto(page,'#/reports'); assert.deepEqual((await active()).nav,['progress']);
    await tabs(page).first().waitFor({state:'detached',timeout:500}).catch(() => {});
    await goto(page,'#/lessons'); assert.deepEqual((await active()).nav,[]);
    await goto(page,'#/practice'); await page.locator('nav[aria-label="Mục con"] a',{hasText:'Viết'}).click(); await page.waitForFunction(() => location.hash === '#/writing');
  } finally { await context.close(); }
});

test('every route still opens for every language (menu pages included), no dashboard bounce for shared pages', async () => {
  const shared = ['dashboard','roadmap','courses','srs','vocab','courses/notebook','practice','errors','study','tests','reports','lessons','resources','profile'];
  const only = {en:['writing','speaking','grammar','reading','topics','youtube'],zh:['writing','speaking','grammar','tones'],ja:['grammar','kana','kanji']};
  for (const lang of ['en','zh','ja']) {
    const {context,page} = await open(lang);
    try {
      for (const route of [...shared,...only[lang]]) {
        await goto(page,`#/${route}`);
        assert.equal(await page.evaluate(() => location.hash),`#/${route.split('/')[0] === 'courses' ? route : route}`,`${lang} ${route}`);
        assert.ok((await page.locator('main h1').textContent()).trim(),`${lang} ${route} heading`);
      }
    } finally { await context.close(); }
  }
});

test('library: lessons and web resources use the active exam for zh/ja', async () => {
  const {context,page} = await open('zh');
  try {
    await goto(page,'#/resources');
    await page.getByText(/Danh mục nguồn học HSK/).waitFor();
    assert.equal(await page.getByText('TOEIC/IELTS').count(),0);
    await goto(page,'#/lessons');
    assert.equal(await page.locator('main h1').textContent(),'Thư viện bài học');
  } finally { await context.close(); }
});

test('secondary menu: desktop sidebar bottom, mobile ≡ popover', async () => {
  const {context,page} = await open('en');
  try {
    const more = page.locator('#more-menu');
    assert.equal(await page.locator('.menu-toggle').isVisible(),false);
    for (const name of ['Bài học & tài liệu','Chủ đề','Mục tiêu & cài đặt','Đăng xuất']) assert.equal(await more.getByRole('button',{name,exact:true}).isVisible(),true,name);
    await more.getByRole('button',{name:'Mục tiêu & cài đặt',exact:true}).click();
    await page.getByRole('heading',{name:'Trải nghiệm học'}).waitFor();
    assert.equal(await page.getByText('Bật phím tắt bàn phím').isVisible(),true);
    assert.equal(await page.getByRole('radio',{name:'Brown noise'}).count(),1);
  } finally { await context.close(); }
  for (const lang of ['zh','ja']) {
    const {context:ctx,page:p} = await open(lang);
    try { assert.equal(await p.locator('#more-menu').getByRole('button',{name:'Chủ đề',exact:true}).count(),0,`${lang} topics hidden`); } finally { await ctx.close(); }
  }
  for (const width of [360,320]) {
    const {context:ctx,page:p} = await open('en',{width,height:700});
    try {
      assert.equal(await p.locator('#more-menu').isVisible(),false);
      await p.locator('.menu-toggle').click();
      for (const name of ['Bài học & tài liệu','Mục tiêu & cài đặt','Đăng xuất']) assert.equal(await p.locator('#more-menu').getByRole('button',{name,exact:true}).isVisible(),true,`${width} ${name}`);
      await p.locator('#more-menu').getByRole('button',{name:'Bài học & tài liệu',exact:true}).click();
      await p.getByRole('heading',{name:'Thư viện bài học'}).waitFor();
      assert.equal(await p.locator('#more-menu').isVisible(),false);
    } finally { await ctx.close(); }
  }
});

test('mobile: fixed bottom nav with five labelled items, tabs scroll, no horizontal page scroll', async () => {
  for (const width of [360,320]) {
    const {context,page} = await open('en',{width,height:700});
    try {
      const boxes = await primary(page).evaluateAll(list => list.map(n => {const r = n.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,label:n.querySelector('.nav-label').textContent,vis:n.offsetParent !== null};}));
      assert.equal(boxes.length,5);
      for (const box of boxes) { assert.ok(box.vis); assert.ok(box.w >= 60 && box.w <= 72.5,`${width} item width ${box.w}`); assert.ok(Math.abs(box.y + box.h - 700) < 2,'items sit at the bottom'); }
      assert.equal(await page.locator('.sidebar').evaluate(n => getComputedStyle(n).position),'fixed');
      await goto(page,'#/practice');
      const strip = await page.locator('nav.nav-tabs').evaluate(n => ({overflowX:getComputedStyle(n).overflowX,scrolls:n.scrollWidth > n.clientWidth}));
      assert.equal(strip.overflowX,'auto'); assert.equal(strip.scrolls,true);
      for (const hash of ['#/dashboard','#/practice','#/courses','#/reports']) { await goto(page,hash); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true,`${width} ${hash}`); }
    } finally { await context.close(); }
  }
});

test('bottom nav is hidden while an exam is open', async () => {
  const {context,page} = await open('en',{width:360,height:700});
  try {
    await goto(page,'#/tests');
    await page.evaluate(() => { document.body.dataset.kbMode = 'exam'; });
    assert.equal(await page.locator('.sidebar').isVisible(),false);
  } finally { await context.close(); }
});

test('keyboard: g + letter jumps to the five primary items', async () => {
  const {context,page} = await open('en');
  try {
    for (const [key,hash] of [['t','#/courses'],['l','#/practice'],['e','#/tests'],['p','#/reports'],['h','#/dashboard'],['v','#/vocab']]) {
      await page.locator('main h1').click(); await page.keyboard.press('g'); await page.keyboard.press(key);
      await page.waitForFunction(h => location.hash === h,hash);
    }
  } finally { await context.close(); }
});
