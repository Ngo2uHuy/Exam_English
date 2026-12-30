// Chromium + real Rust API: page contents after the 5-item shell: 4-block dashboard, Từ vựng SM-2 entry, Mở rộng sub-tabs, reports extras, lessons + web resources.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
const {openOverview} = require('./nav-helper.cjs');
let server, browser, api;
const PROFILES = {en:{exam:'toeic',target:750},zh:{exam:'hsk',target:3},ja:{exam:'jlpt',target:4}};
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'restructure_learner',password:'test-password-123',display_name:'Restructure'},201);
  for (const lang of ['ja','zh','en']) await api.request('/profile','PUT',{...PROFILES[lang],daily_minutes:45});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(lang,hash = '') {
  await api.request('/profile/active','POST',{exam:PROFILES[lang].exam});
  const context = await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  await page.goto(`${server.base}/${hash}`); await page.locator('main h1').waitFor();
  return {context,page};
}
const goto = async (page,hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.locator('main h1').waitFor(); await page.waitForTimeout(200); };
const blocks = page => page.locator('#view .dash-block');

test('dashboard has four blocks, no legacy plan, roadmap call-to-action and due links', async () => {
  const {context,page} = await open('en','#/dashboard');
  try {
    await openOverview(page);
    await page.getByRole('heading',{name:'Cần ôn hôm nay'}).waitFor();
    assert.equal(await blocks(page).count(),4);
    assert.ok(await page.locator('#view > section, #view > div').count() <= 4,'nothing but the four blocks');
    for (const text of ['Đánh dấu xong','Thời gian 14 ngày','Thời gian học · 14','Bài luyện gần đây','Hồ sơ lỗi viết/nói','Nguyên nhân sai tự đánh giá','Ước tính đầu vào']) assert.equal(await page.getByText(text).count(),0,text);
    assert.equal(await page.getByText(/^Hôm nay · /).count(),0,'legacy plan header');
    await page.getByRole('heading',{name:'Lộ trình học'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Lập lộ trình'}).count(),1);
    await page.getByRole('button',{name:/^Khóa từ · \d+ đến hạn$/}).click(); await page.waitForFunction(() => location.hash === '#/courses');
    await goto(page,'#/dashboard');
    await page.getByRole('button',{name:/^Thẻ tự lưu · \d+ đến hạn$/}).click(); await page.waitForFunction(() => location.hash === '#/srs');
  } finally { await context.close(); }
  for (const lang of ['zh','ja']) {
    const {context:ctx,page:p} = await open(lang,'#/dashboard');
    try {
      await p.getByRole('heading',{name:'Cần ôn hôm nay'}).waitFor();
      assert.equal(await blocks(p).count(),4,lang);
      assert.equal(await p.getByRole('button',{name:/^Thẻ tự lưu/}).count(),0,`${lang} has no SM-2 link`);
      await p.getByRole('button',{name:/^Khóa từ · /}).waitFor();
    } finally { await ctx.close(); }
  }
});

test('with a roadmap the dashboard shows today instead of the call-to-action', async () => {
  await api.request('/profile/active','POST',{exam:'toeic'});
  await api.request('/roadmap','POST',{weeks:8,availability:{mon:60,tue:60,wed:60,thu:60,fri:60,sat:60,sun:60}});
  const {context,page} = await open('en','#/dashboard');
  try {
    await openOverview(page);
    await page.getByRole('heading',{name:'Hôm nay theo lộ trình'}).waitFor();
    assert.equal(await blocks(page).count(),4);
    assert.equal(await page.getByRole('button',{name:'Lập lộ trình'}).count(),0);
  } finally { await context.close(); }
});

test('Học & ôn: SM-2 entry only for English, no leaderboard, SM-2 page is English-only', async () => {
  const {context,page} = await open('en','#/courses');
  try {
    await page.getByRole('button',{name:/^Thẻ tự lưu · \d+ đến hạn$/}).click();
    await page.waitForFunction(() => location.hash === '#/srs'); await page.getByRole('heading',{name:/Ôn flashcard/}).waitFor();
    await goto(page,'#/courses');
    await page.getByRole('button',{name:/^Ôn \d+ từ đến hạn$/}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Xếp hạng từ vựng'}).count(),0);
  } finally { await context.close(); }
  for (const lang of ['zh','ja']) {
    const {context:ctx,page:p} = await open(lang,'#/courses');
    try {
      await p.getByRole('button',{name:/^Ôn \d+ từ đến hạn$/}).waitFor();
      assert.equal(await p.getByRole('button',{name:/^Thẻ tự lưu/}).count(),0,lang);
      assert.equal(await p.getByRole('button',{name:'Xếp hạng từ vựng'}).count(),0,lang);
      await goto(p,'#/srs');
      await p.getByText('Thẻ tự lưu chỉ dành cho tiếng Anh',{exact:false}).waitFor();
      await p.getByRole('button',{name:'Về Học & ôn'}).click(); await p.waitForFunction(() => location.hash === '#/courses');
    } finally { await ctx.close(); }
  }
});

test('Mở rộng groups graded reading, news & books and YouTube for English only', async () => {
  const {context,page} = await open('en','#/study');
  try {
    const ext = page.locator('nav.ext-tabs a');
    assert.deepEqual(await ext.allTextContents(),['Bài đọc/nghe theo cấp','Tin tức & sách','YouTube']);
    assert.equal(await page.locator('nav[aria-label="Mục con"] a[aria-current=page]').textContent(),'Mở rộng');
    await page.locator('nav.ext-tabs a[data-ext=reading]').click(); await page.getByRole('heading',{name:'Tin tức & sách'}).waitFor();
    assert.equal(await page.locator('nav.ext-tabs a[aria-current=page]').getAttribute('data-ext'),'reading');
    await page.locator('nav.ext-tabs a[data-ext=youtube]').click(); await page.getByRole('heading',{name:'Học qua YouTube'}).waitFor();
    await page.locator('nav.ext-tabs a[data-ext=study]').click(); await page.getByRole('heading',{name:'Đọc/nghe mở rộng'}).waitFor();
  } finally { await context.close(); }
  for (const lang of ['zh','ja']) {
    const {context:ctx,page:p} = await open(lang,'#/study');
    try { await p.getByRole('heading',{name:'Đọc/nghe mở rộng'}).waitFor(); assert.equal(await p.locator('nav.ext-tabs').count(),0,lang); } finally { await ctx.close(); }
  }
});

test('lessons page hosts Tài liệu web and #/resources is an alias', async () => {
  const {context,page} = await open('en','#/lessons');
  try {
    await page.getByRole('heading',{name:'Tài liệu web'}).waitFor();
    await page.getByLabel('Nguồn tài liệu',{exact:true}).waitFor();
    assert.equal(await page.locator('#more-menu').getByRole('button',{name:'Tài liệu web'}).count(),0,'no separate menu entry');
    await goto(page,'#/resources');
    await page.getByRole('heading',{name:'Thư viện bài học'}).waitFor();
    await page.getByRole('heading',{name:'Tài liệu web'}).waitFor();
    assert.ok(await page.locator('#resources-section').isVisible());
  } finally { await context.close(); }
});

test('reports show the sections moved from the dashboard; grammar advice opens Ngữ pháp', async () => {
  await api.request('/profile/active','POST',{exam:'toeic'});
  const tasks = (await api.request('/tasks?exam=toeic&skill=writing')).tasks;
  for (const [index,reason] of ['vocabulary','grammar'].entries()) {
    const sub = await api.request('/submissions','POST',{task_id:tasks[index].id,text:'I can see a person working carefully in this place.',duration_sec:20});
    await api.request('/reflections','POST',{submission_id:sub.id,reason});
  }
  const items = (await api.request('/study?exam=toeic&skill=reading&level=3')).items;
  const session = await api.request('/study','POST',{item_id:items[0].id,mode:'extensive'});
  await new Promise(resolve => setTimeout(resolve,1100));
  await api.request(`/study/${session.id}/finish`,'POST',{seconds:30});
  const {context,page} = await open('en','#/dashboard');
  try {
    await openOverview(page);
    await page.getByRole('heading',{name:'Cần ôn hôm nay'}).waitFor();
    for (const name of ['Nguyên nhân sai tự đánh giá','Tốc độ đọc/nghe tự luyện · 20 phiên gần nhất']) assert.equal(await page.getByRole('heading',{name}).count(),0,`dashboard: ${name}`);
    await goto(page,'#/reports');
    await page.getByRole('heading',{name:'Nguyên nhân sai tự đánh giá'}).waitFor();
    await page.getByRole('heading',{name:'Tốc độ đọc/nghe tự luyện · 20 phiên gần nhất'}).waitFor();
    await page.getByText('Chưa hiểu từ: 1 lần',{exact:false}).waitFor();
    await page.locator('.row',{hasText:'Ngữ pháp: 1 lần'}).getByRole('button',{name:'Luyện cách khắc phục'}).click();
    await page.waitForFunction(() => location.hash === '#/grammar');
  } finally { await context.close(); }
});
