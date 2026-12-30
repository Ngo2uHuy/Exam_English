// Chromium + real Rust API: roadmap wizard, overview, month/week calendar, session actions, .ics download, dashboard card.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, a, fresh;
const day = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
before(async () => {
  server = await startServer(); a = client(server.base); fresh = client(server.base);
  for (const [c,name] of [[a,'rm_ui'],[fresh,'rm_fresh']]) {
    await c.request('/auth/register','POST',{username:name,password:'test-password-123',display_name:name},201);
    await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  }
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });

async function open(user, viewport = {width:1280,height:900}) {
  const touch = viewport.width < 800;
  const context = await browser.newContext({viewport,isMobile:touch,hasTouch:touch,acceptDownloads:true});
  await context.addCookies([{name:'ee_session',value:user.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(); page.setDefaultTimeout(10000); return {context,page};
}
async function shot(page, name) {
  const dir = process.env.EXAM_ENGLISH_SCREENSHOT_DIR; if (!dir) return;
  fs.mkdirSync(dir,{recursive:true}); await page.screenshot({path:path.join(dir,`${name}.png`),fullPage:true});
}

test('wizard creates a roadmap, calendar shows month and week, sessions can be done, undone and moved', async () => {
  const {context,page} = await open(a);
  try {
    await page.goto(server.base + '/#/roadmap');
    await page.getByRole('heading',{name:'Lập lộ trình học'}).waitFor(); await shot(page,'roadmap-wizard-1280');
    await page.getByLabel('Hoặc số tuần còn lại').fill('8');
    await page.getByRole('checkbox',{name:'Chủ nhật'}).uncheck();
    await page.getByLabel('Số phút Thứ Hai').fill('60');
    await page.getByLabel('Giờ bắt đầu học').fill('06:30');
    await page.getByLabel(/Ngày nghỉ đặc biệt/).fill(day(3)); await page.getByRole('button',{name:'Thêm ngày nghỉ'}).click();
    await page.getByRole('button',{name:/^Bỏ ngày nghỉ/}).waitFor();
    await page.getByRole('button',{name:'Tạo lộ trình'}).click();
    await page.getByRole('heading',{name:/^Thi ngày /}).waitFor();
    const made = await a.request('/roadmap');
    assert.equal(made.roadmap.availability.days.sun,0); assert.equal(made.roadmap.availability.days.mon,60);
    assert.equal(made.roadmap.availability.start_time,'06:30'); assert.deepEqual(made.roadmap.availability.rest_dates,[day(3)]); assert.equal(made.roadmap.weeks_total,8);
    // Overview: phases with a today marker, current week goals, notes.
    await page.getByRole('heading',{name:'Các giai đoạn'}).waitFor();
    assert.ok(await page.locator('.phase').count() >= 4); assert.equal(await page.locator('.phase[aria-current=step]').count(),1);
    await page.getByRole('heading',{name:/^Tuần 1\/8/}).waitFor(); assert.ok(await page.locator('.rm-goal').count() >= 1);
    await page.getByText(/Tải file \.ics rồi nhập vào Google Calendar/).waitFor();
    // Month view.
    const grid = page.getByRole('grid',{name:/Lịch tháng/}); await grid.waitFor();
    const todayCell = page.locator('.rm-cell.today'); assert.match(await todayCell.getAttribute('aria-label'),/buổi, \d+ phút/);
    assert.ok(await page.locator('.rm-cell .rm-dot').count() >= 1); await shot(page,'roadmap-month-1280');
    await todayCell.click(); await page.locator('.rm-day-panel .rm-session').first().waitFor();
    // Week view + session actions.
    await page.getByRole('tab',{name:'Tuần'}).click(); await page.locator('.rm-week .rm-col.today').waitFor(); await shot(page,'roadmap-week-1280');
    const sessions = page.locator('.rm-col.today .rm-session'); assert.ok(await sessions.count() >= 2);
    await sessions.first().click();
    const detail = page.locator('.rm-detail'); await detail.getByRole('button',{name:'Bắt đầu'}).waitFor();
    await detail.getByRole('button',{name:'Đánh dấu xong'}).click();
    await detail.getByText('✓ Đã xong (thủ công)').waitFor();
    assert.ok((await a.request('/roadmap')).today.some(s => s.status === 'done' && s.done_source === 'manual'));
    await detail.getByRole('button',{name:'Hoàn tác'}).click(); await detail.getByText('○ Dự kiến').waitFor();
    await detail.getByLabel('Dời sang ngày').fill(day(2)); await detail.getByRole('button',{name:'Dời buổi'}).click();
    assert.ok((await a.request('/roadmap')).today.length >= 1);
    const moved = (await a.request(`/roadmap/calendar?from=${day(2)}&to=${day(2)}`)).days[0].sessions.find(s => s.status === 'moved'); assert.ok(moved,'session moved to the chosen day');
    await page.locator('#view').getByRole('button',{name:'Hôm nay'}).click();
    // Skip, then undo.
    await sessions.first().click(); await page.locator('.rm-detail').getByRole('button',{name:'Bỏ qua buổi này'}).click();
    await page.locator('.rm-detail').getByText('– Bỏ qua').waitFor(); await page.locator('.rm-detail').getByRole('button',{name:'Hoàn tác'}).click();
    await page.getByRole('button',{name:'Sau ›'}).click(); await page.locator('.rm-col').first().waitFor();
    // Calendar download.
    const link = page.getByRole('link',{name:'Tải lịch (.ics)'}); assert.equal(await link.getAttribute('href'),'/api/roadmap/ics');
    const [download] = await Promise.all([page.waitForEvent('download'),link.click()]);
    assert.match(download.suggestedFilename(),/\.ics$/);
    const ics = await context.request.get(server.base + '/api/roadmap/ics'); assert.match(ics.headers()['content-type'],/text\/calendar/);
    assert.match(await ics.text(),/^BEGIN:VCALENDAR/);
    // Rebalance keeps the roadmap, re-create asks first and bumps the version.
    await page.getByRole('button',{name:'Cân lại lộ trình'}).click(); await page.getByText('Đã cân lại lộ trình').waitFor();
    const version = (await a.request('/roadmap')).roadmap.version;
    await page.getByRole('button',{name:'Tạo lại lộ trình'}).click(); await page.getByText(/sẽ được thay thế bằng lộ trình mới/).waitFor();
    await page.getByRole('button',{name:'Giữ lộ trình hiện tại'}).click();
    assert.equal((await a.request('/roadmap')).roadmap.version,version);
    await page.getByRole('button',{name:'Tạo lại lộ trình'}).click(); await page.getByRole('button',{name:'Đồng ý, tạo lại'}).click();
    await page.getByRole('heading',{name:'Tạo lại lộ trình'}).waitFor(); await page.getByRole('button',{name:'Tạo lại lộ trình'}).click();
    await page.getByRole('heading',{name:/^Thi ngày /}).waitFor();
    assert.ok((await a.request('/roadmap')).roadmap.version > version);
  } finally { await context.close(); }
});

test('dashboard shows today from the roadmap and starts a session; mobile calendar is compact', async () => {
  const {context,page} = await open(a);
  try {
    await page.goto(server.base + '/#/dashboard');
    await page.locator('.home-overview > summary').click();
    await page.getByRole('heading',{name:'Hôm nay theo lộ trình'}).waitFor();
    await page.locator('.rm-today').getByRole('button',{name:/^Bắt đầu: /}).first().click();
    await page.waitForURL(/#\/(tests|practice)\/\d+|#\/(writing|speaking|courses|grammar|youtube|errors|study)/);
  } finally { await context.close(); }
  const mobile = await open(a,{width:375,height:700});
  try {
    await mobile.page.goto(server.base + '/#/roadmap'); await mobile.page.getByRole('grid').waitFor();
    assert.ok(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.equal(await mobile.page.locator('.rm-min').first().isVisible().catch(() => false),false,'month view is dots only on phones');
    await shot(mobile.page,'roadmap-month-375');
    await mobile.page.locator('.rm-cell.today').click(); await mobile.page.locator('.rm-day-panel .rm-session').first().waitFor();
    await mobile.page.getByRole('tab',{name:'Tuần'}).click(); await mobile.page.locator('.rm-col.today').waitFor(); await shot(mobile.page,'roadmap-week-375');
    assert.ok(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  } finally { await mobile.context.close(); }
});

test('no roadmap: dashboard offers to create one', async () => {
  const {context,page} = await open(fresh);
  try {
    await page.goto(server.base + '/#/dashboard');
    await page.locator('.home-overview > summary').click();
    await page.getByRole('heading',{name:'Lộ trình học'}).waitFor();
    await page.getByRole('button',{name:'Lập lộ trình'}).click(); await page.getByRole('heading',{name:'Lập lộ trình học'}).waitFor();
    await page.getByRole('checkbox',{name:'Thứ Hai'}).uncheck();
    for (const name of ['Thứ Ba','Thứ Tư','Thứ Năm','Thứ Sáu','Thứ Bảy','Chủ nhật']) await page.getByRole('checkbox',{name}).uncheck();
    await page.getByRole('button',{name:'Tạo lộ trình'}).click(); await page.getByText('Chọn ít nhất một ngày học trong tuần.').waitFor();
  } finally { await context.close(); }
});

test('TOEIC wizard offers S&W and a writing session opens its task directly',async () => {
  const user = client(server.base);
  await user.request('/auth/register','POST',{username:'rm_sw_ui',password:'test-password-123',display_name:'rm_sw_ui'},201);
  await user.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  const {context,page} = await open(user);
  try {
    await page.goto(server.base + '/#/roadmap');
    await page.getByRole('heading',{name:'Lập lộ trình học'}).waitFor();
    const option = page.getByRole('checkbox',{name:/TOEIC Speaking\/Writing/});
    assert.equal(await option.isChecked(),false,'off by default');
    await page.getByLabel('Hoặc số tuần còn lại').fill('8');
    await option.check();
    await page.getByRole('button',{name:'Tạo lộ trình'}).click();
    await page.getByRole('heading',{name:/^Thi ngày /}).waitFor();
    const made = await user.request('/roadmap');
    assert.equal(made.roadmap.availability.include_speaking_writing,true);
    const cal = await user.request('/roadmap/calendar?from='+day(0)+'&to='+day(40));
    const session = cal.days.flatMap(d => d.sessions).find(s => s.activity === 'writing_task');
    assert.ok(session?.action.params.task_id,'server picked a task');
    await page.evaluate(action => runAction(action),session.action);
    await page.waitForFunction(id => location.hash === '#/task/' + id,session.action.params.task_id);
    await page.getByLabel('Bài làm').waitFor();
  } finally { await context.close(); }
});

test('a roadmap word session opens the course its quota counts, not library order',async () => {
  const {context,page} = await open(fresh);
  try {
    await page.goto(server.base + '/#/dashboard');
    await page.locator('main h1').first().waitFor();
    const lessons = (await fresh.request('/courses/mochi-course-10')).lessons.map(l => l.lesson.id);
    const posted = page.waitForRequest(r => r.url().endsWith('/api/course-sessions') && r.method() === 'POST');
    await page.evaluate(() => runAction({page:'courses',params:{mode:'learn',new_words:5,course_ids:['mochi-course-10']}}));
    const body = JSON.parse((await posted).postData());
    assert.ok(lessons.includes(body.lesson_id),body.lesson_id);
  } finally { await context.close(); }
});
