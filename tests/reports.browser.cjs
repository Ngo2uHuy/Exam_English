// Chromium + real Rust API: statistics page (KPI, heatmap, charts, tables), weaknesses -> actions, weekly report and print layout.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, a, empty, aId;
before(async () => {
  server = await startServer(); a = client(server.base); empty = client(server.base);
  for (const [c,name] of [[a,'rp_ui'],[empty,'rp_empty']]) {
    await c.request('/auth/register','POST',{username:name,password:'test-password-123',display_name:name},201);
    await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  }
  aId = (await a.request('/me')).id;
  for (const [skill,section] of [['reading','part5'],['listening','part2'],['reading','part5']]) {
    const p = await a.request('/practice','POST',{exam:'toeic',skill,section,mode:'drill'}); await a.request(`/practice/${p.attempt_id}/submit`,'POST',{answers:{}});
  }
  for (const [kind,correct,when] of [['diagnostic',12,'-20 days'],['mock_full',30,'-9 days'],['mock_full',44,'-2 days']])
    server.db.prepare(`INSERT INTO attempts(user_id,kind,exam,skill,section,started_at,finished_at,total,correct) VALUES(?,?,'toeic','general','mixed',datetime('now','localtime','${when}'),datetime('now','localtime','${when}'),60,?)`).run(aId,kind,correct);
  for (let i = 0; i < 75; i++) if (i % 4 !== 3) server.db.prepare("INSERT INTO study_time(user_id,day,seconds) VALUES(?,date('now','localtime',?),?) ON CONFLICT(user_id,day) DO UPDATE SET seconds=excluded.seconds").run(aId,`-${i} days`,600 + (i * 137) % 3000);
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });

async function open(user, viewport = {width:1280,height:900}, colorScheme = 'light') {
  const touch = viewport.width < 800;
  const context = await browser.newContext({viewport,isMobile:touch,hasTouch:touch,colorScheme});
  await context.addCookies([{name:'ee_session',value:user.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(); page.setDefaultTimeout(10000); return {context,page};
}
async function shot(page, name) {
  const dir = process.env.EXAM_ENGLISH_SCREENSHOT_DIR; if (!dir) return;
  fs.mkdirSync(dir,{recursive:true}); await page.screenshot({path:path.join(dir,`${name}.png`),fullPage:true});
}

test('overview shows KPIs with deltas, heatmap, charts with table alternatives and range switching', async () => {
  const {context,page} = await open(a);
  try {
    await page.goto(server.base + '/#/reports');
    await page.getByRole('heading',{name:'Thống kê & báo cáo',level:1}).waitFor();
    for (const label of ['Tổng thời gian học','Ngày đạt mục tiêu','Chuỗi ngày học','Độ chính xác Nghe/Đọc','Điểm dự đoán']) await page.getByText(label,{exact:true}).first().waitFor();
    await page.getByText(/Độ tin cậy .* · \d+ mẫu/).waitFor();
    assert.ok(await page.getByText(/^(▲|▼|■) /).count() >= 1,'delta carries an arrow, not only a colour');
    const cells = page.locator('svg.heatmap rect[role=img]'); assert.ok(await cells.count() >= 78);
    assert.match(await cells.last().getAttribute('aria-label'),/^\d{2}\/\d{2}\/\d{4}: \d+ phút$/);
    await page.getByRole('img',{name:/Biểu đồ phút học theo ngày/}).waitFor();
    await page.getByRole('img',{name:/Điểm 3 bài thi thử/}).waitFor();
    await page.getByRole('img',{name:/Xu hướng độ chính xác theo tuần/}).waitFor();
    assert.ok(await page.getByText('Xem dạng bảng').count() >= 4);
    await page.getByRole('table',{name:'Bảng kỹ năng'}).waitFor();
    await page.getByRole('heading',{name:'Bài luyện gần đây'}).waitFor();
    await shot(page,'reports-1280');
    await page.getByRole('button',{name:'90 ngày'}).click(); await page.getByRole('button',{name:'90 ngày',pressed:true}).waitFor();
    await page.getByRole('button',{name:'7 ngày'}).click(); await page.getByRole('button',{name:'7 ngày',pressed:true}).waitFor();
    await page.getByRole('button',{name:'Tất cả'}).click(); await page.getByRole('button',{name:'Tất cả',pressed:true}).waitFor();
    await page.getByText('Chưa có kỳ trước để so sánh').first().waitFor();
    await page.getByRole('button',{name:'30 ngày'}).click(); await page.getByRole('button',{name:'30 ngày',pressed:true}).waitFor();
  } finally { await context.close(); }
});

test('dark mode and mobile stay readable', async () => {
  const dark = await open(a,{width:1280,height:900},'dark'), mobile = await open(a,{width:375,height:700});
  try {
    await dark.page.goto(server.base + '/#/reports'); await dark.page.getByText('Lịch học').first().waitFor(); await shot(dark.page,'reports-dark-1280');
    await mobile.page.goto(server.base + '/#/reports'); await mobile.page.getByText('Lịch học').first().waitFor(); await shot(mobile.page,'reports-375');
    assert.ok(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  } finally { await dark.context.close(); await mobile.context.close(); }
});

test('weekly report: pick a week, summary, goals, print layout hides navigation', async () => {
  const {context,page} = await open(a);
  try {
    await page.goto(server.base + '/#/reports');
    await page.getByRole('tab',{name:'Báo cáo tuần'}).click();
    await page.waitForURL(/#\/reports\/week\/\d{4}-W\d{2}$/);
    await page.getByRole('heading',{name:/^Báo cáo \d{4}-W\d{2}$/}).waitFor();
    await page.getByText(/học \d+ phút trong \d\/7 ngày/).waitFor();
    await page.getByRole('heading',{name:'Chỉ tiêu tuần sau'}).waitFor(); await page.getByRole('heading',{name:'Thành tích trong tuần'}).waitFor();
    const first = page.url();
    await page.getByRole('button',{name:'← Tuần trước'}).click(); await page.waitForURL(url => url.href !== first);
    await page.getByRole('heading',{name:/^Báo cáo /}).waitFor(); await shot(page,'reports-week-1280');
    await page.goto(server.base + '/#/reports/week/2999-W01'); // future week is rejected, page falls back to the current week
    await page.getByRole('heading',{name:/^Báo cáo \d{4}-W\d{2}$/}).waitFor();
    await page.getByRole('button',{name:'In / lưu PDF'}).waitFor();
    await page.emulateMedia({media:'print'});
    for (const selector of ['.topbar','.sidebar','.tabs']) assert.equal(await page.locator(selector).first().isVisible(),false,`${selector} hidden in print`);
    assert.equal(await page.getByRole('button',{name:'In / lưu PDF'}).isVisible(),false);
    assert.equal(await page.getByRole('heading',{name:/^Báo cáo /}).isVisible(),true);
  } finally { await context.close(); }
});

test('no data shows a helpful empty state', async () => {
  const {context,page} = await open(empty);
  try {
    await page.goto(server.base + '/#/reports');
    await page.getByRole('heading',{name:'Chưa có dữ liệu để thống kê'}).waitFor();
    await page.getByRole('button',{name:'Làm chẩn đoán đầu vào'}).click(); await page.waitForURL(/#\/tests/);
  } finally { await context.close(); }
});

test('recent practice rows show N/M đúng and link to the review page', async () => {
  const {context,page} = await open(a), errors = []; page.on('pageerror',e => errors.push(e.message));
  try {
    await page.goto(server.base + '/#/reports');
    const heading = page.getByRole('heading',{name:'Bài luyện gần đây'}); await heading.waitFor();
    const links = page.locator('a.rp-review-link'); assert.ok(await links.count() >= 3);
    for (const text of await links.allTextContents()) assert.match(text,/^\d+\/\d+ đúng · Xem lại$/);
    const hrefs = await links.evaluateAll(list => list.map(n => n.getAttribute('href')));
    assert.ok(hrefs.every(h => /^#\/(practice|tests)\/\d+$/.test(h)),hrefs.join());
    const practice = hrefs.find(h => h.startsWith('#/practice/')); assert.ok(practice,'a practice row');
    await page.locator(`a.rp-review-link[href="${practice}"]`).click();
    await page.waitForFunction(h => location.hash === h,practice);
    await page.locator('main h1').waitFor();
    assert.equal(await page.getByRole('heading',{name:'Thống kê & báo cáo',level:1}).count(),0,'left the reports page');
    const mixed = hrefs.find(h => h.startsWith('#/tests/')); assert.ok(mixed,'a mixed row links to tests');
    // The mixed rows are inserted straight into the DB without items, so only their link target is asserted here.
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
});
