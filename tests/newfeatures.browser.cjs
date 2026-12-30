// Real Chromium + Rust HTTP + SQLite. Speech uses the documented typed-transcript fallback;
// these tests do not verify physical microphone, speech recognition or audible TTS.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server,browser,api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'browser_real',password:'test-password-123',display_name:'Browser Learner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {})});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function session() {
  const context = await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(),errors=[];
  page.setDefaultTimeout(7000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(server.base);
  await page.getByRole('heading',{name:'Hôm nay bạn muốn học gì?'}).waitFor();
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
async function screenshot(page,name) {
  if (!process.env.EXAM_ENGLISH_SCREENSHOT_DIR) return;
  fs.mkdirSync(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,{recursive:true});
  await page.screenshot({path:path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,name+'.png'),fullPage:true});
}
async function checkSelfReview(page) { for (const box of await page.locator('form input[type=checkbox]').all()) await box.check(); }

test('website library filters the website resources and opens source links safely',async () => {
  const s=await session(),p=s.page;
  try {
    await openPage(p,'Tài liệu web');
    const listed=['websites','official-collected'].flatMap(f=>require(`../content/resources/${f}.json`).resources);
    await p.getByText(`${listed.length} mục · ${new Set(listed.map(r=>r.provider)).size} website`,{exact:true}).waitFor();
    await p.getByLabel('Nguồn tài liệu',{exact:true}).selectOption('IELTS Liz');
    await p.getByLabel('Kỹ năng tài liệu',{exact:true}).selectOption('writing');
    await p.getByText('2 tài liệu phù hợp',{exact:true}).waitFor();
    await p.getByLabel('Tìm tài liệu',{exact:true}).fill('Task 2');
    await p.getByText('1 tài liệu phù hợp',{exact:true}).waitFor();
    const link=p.getByRole('link',{name:'Mở nguồn ↗',exact:true});
    assert.equal(await link.getAttribute('href'),'https://ieltsliz.com/ielts-writing-task-2/');
    assert.equal(await link.getAttribute('target'),'_blank');
    assert.match(await link.getAttribute('rel'),/noreferrer/);
    await p.getByText('Quyền sử dụng',{exact:true}).click();
    await p.getByText(/Bài học, bài mẫu thuộc IELTS Liz/).waitFor();
    await screenshot(p,'website-materials');
  } finally { await s.close(); }
});

test('real picture and Task1 chart images load and Task1 keeps its source data',async () => {
  const s=await session(),p=s.page;
  try {
    await openPage(p,'Luyện Viết');
    await p.locator('section.card').filter({has:p.locator('small').filter({hasText:/^w_picture$/})}).first().getByRole('button',{name:'Mở đề'}).click();
    const image=p.locator('img.task-image');
    await image.waitFor();
    await p.waitForFunction(()=>document.querySelector('img.task-image')?.naturalWidth>0);
    assert.match(await image.getAttribute('src'),/^\/api\/assets\/toeic-p1-/);
    await api.request('/profile','PUT',{exam:'ielts',target:7,daily_minutes:45});
    await p.reload();
    await openPage(p,'Luyện Viết');
    await p.locator('section.card').filter({has:p.locator('small').filter({hasText:/^task1_academic$/})}).first().getByRole('button',{name:'Mở đề'}).click();
    await p.waitForFunction(()=>document.querySelector('img.task-image')?.naturalWidth>0);
    await p.locator('pre').filter({hasText:'Norland'}).waitFor();
    await screenshot(p,'ielts-task1-chart');
  } finally {
    await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
    await s.close();
  }
});

test('reading study saves real time, custom phrase persists, reports render reflection advice and reading speed',async () => {
  const s=await session(),p=s.page;
  try {
    await openPage(p,'Đọc/nghe mở rộng');
    await p.getByRole('button',{name:'Mở bài',exact:true}).first().click();
    await p.getByLabel('Chế độ',{exact:true}).selectOption('scan');
    await p.getByRole('button',{name:'Bắt đầu phiên',exact:true}).click();
    await p.locator('.study-word').first().waitFor();
    await p.getByText('Tra từ hoặc lưu cụm trong bài',{exact:true}).click();
    await p.getByLabel('Cụm tiếng Anh',{exact:true}).fill('read between the lines');
    await p.getByLabel('Nghĩa tiếng Việt hoặc cách diễn đạt tương đương').fill('hiểu ý ngầm');
    await p.getByRole('button',{name:'Thêm hai chiều vào SRS'}).click();
    await p.getByText('Đã lưu hai chiều.',{exact:false}).waitFor();
    await p.getByLabel('Ghi nhớ sau khi đọc/nghe').fill('The reading explains a practical daily routine.');
    await p.waitForTimeout(1200);
    await p.getByRole('button',{name:'Hoàn thành và lưu thời gian'}).click();
    await p.getByText(/Đã lưu \d+ giây/).waitFor();
    assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM study_sessions WHERE finished_at IS NOT NULL').get().n,1);
    assert.equal(server.db.prepare("SELECT COUNT(*) AS n FROM review_cards WHERE word='read between the lines'").get().n,2);
    const writing=(await api.request('/tasks?exam=toeic&skill=writing')).tasks[0];
    const sub=await api.request('/submissions','POST',{task_id:writing.id,text:'I can see a person working carefully in this place.',duration_sec:20});
    await api.request('/reflections','POST',{submission_id:sub.id,reason:'vocabulary'});
    await openPage(p,'Thống kê & báo cáo');
    await p.getByRole('heading',{name:'Nguyên nhân sai tự đánh giá'}).waitFor();
    await p.getByText('Chưa hiểu từ: 1 lần',{exact:false}).waitFor();
    await p.getByRole('heading',{name:'Tốc độ đọc/nghe tự luyện · 20 phiên gần nhất'}).waitFor();
    await screenshot(p,'reports-extras');
    await p.getByRole('button',{name:'Luyện cách khắc phục'}).click();
    await p.getByRole('heading',{name:/Ôn flashcard/}).waitFor();
  } finally { await s.close(); }
});

test('writing model and scaffold feed an independent draft, then revision comparison',async () => {
  const s=await session(),p=s.page;
  try {
    await openPage(p,'Luyện Viết');
    const card=p.locator('section.card').filter({has:p.locator('small').filter({hasText:/^w_email$/})}).first();
    await card.getByRole('button',{name:'Mở đề'}).click();
    await p.getByRole('button',{name:'Học theo mẫu trước khi viết'}).click();
    await p.locator('summary').filter({hasText:'Phân tích bài mẫu'}).first().click();
    await p.locator('.model-part').first().waitFor();
    const questions = p.locator('.model-part').filter({has:p.locator('p').filter({hasText:/First, how long/})}).first();
    assert.equal(await questions.locator('strong').textContent(),'Câu hỏi cần làm rõ');
    await p.getByText('Điền khung trước khi viết độc lập',{exact:true}).click();
    await p.getByLabel('Lời chào và mục đích',{exact:true}).fill('Dear team, thank you for contacting me.');
    await p.getByRole('button',{name:'Chuyển khung thành dàn ý'}).click();
    assert.match(await p.getByLabel('Dàn ý riêng (lưu cùng bài, không chấm)').inputValue(),/Dear team/);
    assert.equal(await p.getByLabel('Bài làm',{exact:true}).inputValue(),'');
    await p.getByLabel('Bài làm',{exact:true}).fill('Dear team, thank you for contacting me. I can attend the meeting next Monday. Please send me the agenda before Friday so that I can prepare my report. Kind regards, Learner.');
    await p.getByLabel('Thời lượng thực hành (giây)').fill('100');
    await checkSelfReview(p);
    await screenshot(p,'writing-model-scaffold');
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.getByRole('heading',{name:'Phản hồi bài làm',exact:true}).waitFor();
    await p.getByRole('button',{name:'Sửa bài & nộp phiên bản tiếp theo'}).click();
    await p.getByLabel('Bài làm',{exact:true}).fill('Dear team, thank you for your message. I confirm that I will attend the meeting next Monday at nine. Please send the agenda before Friday because I would like to prepare a detailed report. I look forward to meeting everyone. Kind regards, Learner.');
    await checkSelfReview(p);
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.getByRole('heading',{name:'Phản hồi bài làm',exact:true}).waitFor();
    assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE parent_id IS NOT NULL').get().n,1);
    await screenshot(p,'writing-revision');
  } finally { await s.close(); }
});

test('speaking manual transcript preserves self-review and repeated-topic fluency charts',async () => {
  const s=await session(),p=s.page;
  try {
    await openPage(p,'Luyện Nói');
    const card=p.locator('section.card').filter({has:p.locator('small').filter({hasText:/^s_read_aloud$/})}).first();
    const title=await card.getByRole('heading').textContent();
    await card.getByRole('button',{name:'Mở đề'}).click();
    const text='Our office will open at nine tomorrow. Please bring the completed report and meet your colleagues in the main conference room.';
    await p.getByLabel('Transcript có thể chỉnh sửa',{exact:true}).fill(text);
    await p.getByLabel('Thời lượng thực hành (giây)').fill('60');
    await p.getByLabel('Tự nghe: đánh dấu thời điểm ngập ngừng/âm cuối và cách sửa').fill('00:10: kiểm tra âm cuối của report');
    await checkSelfReview(p);
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.getByRole('heading',{name:'Phản hồi bài làm',exact:true}).waitFor();
    assert.match(server.db.prepare("SELECT heuristic_json FROM submissions WHERE skill='speaking' ORDER BY id DESC LIMIT 1").get().heuristic_json,/00:10/);
    await p.getByRole('button',{name:'Sửa bài & nộp phiên bản tiếp theo'}).click();
    assert.equal(await p.getByLabel('Transcript có thể chỉnh sửa',{exact:true}).inputValue(),'');
    await p.getByText('Lời nói lượt trước',{exact:true}).click();
    await p.getByRole('button',{name:'Sửa từ lời lượt trước'}).click();
    assert.equal(await p.getByLabel('Transcript có thể chỉnh sửa',{exact:true}).inputValue(),text);
    await p.getByLabel('Thời lượng thực hành (giây)').fill('45');
    await checkSelfReview(p);
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.getByRole('heading',{name:'Phản hồi bài làm',exact:true}).waitFor();
    await openPage(p,'Luyện Nói');
    await p.getByRole('heading',{name:`Cùng chủ đề ${title} · tốc độ`,exact:true}).waitFor();
    await p.getByRole('heading',{name:'Từ đệm trong các lượt (không đo khoảng dừng)'}).waitFor();
    await screenshot(p,'speaking-progress');
  } finally { await s.close(); }
});

test('combined full mock hides future and completed sections and resumes saved answers',async () => {
  const attempt=await api.request('/tests','POST',{exam:'toeic',skill:'general',mode:'full'});
  const s=await session(),p=s.page;
  async function resume() {
    await openPage(p,'Thi thử & chẩn đoán');
    await p.getByLabel('Tiếp tục trên thiết bị khác').fill(String(attempt.attempt_id));
    await p.getByRole('button',{name:'Mở bài theo mã'}).click();
    await p.getByRole('heading',{name:`Bài thi #${attempt.attempt_id}`,exact:true}).waitFor();
  }
  try {
    await resume();
    assert.ok(await p.locator('.test-item[data-skill=listening]:visible').count()>0);
    assert.equal(await p.locator('.test-item[data-skill=reading]:visible').count(),0);
    await p.locator('.test-item[data-skill=listening] input[type=radio]').first().check();
    await p.getByText('Đã lưu nháp trên server',{exact:true}).waitFor();
    server.db.prepare('UPDATE attempts SET deadline=unixepoch()+4499 WHERE id=?').run(attempt.attempt_id);
    await resume();
    assert.equal(await p.locator('.test-item[data-skill=listening]:visible').count(),0);
    assert.ok(await p.locator('.test-item[data-skill=reading]:visible').count()>0);
    await p.locator('.test-item[data-skill=reading] input[type=radio]').first().check();
    await p.getByText('Đã lưu nháp trên server',{exact:true}).waitFor();
    await resume();
    assert.equal(await p.locator('.test-item[data-skill=reading] input[type=radio]:checked').count(),1);
    await screenshot(p,'full-mock-reading');
    await p.getByRole('button',{name:'Nộp bài',exact:true}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click();
    await p.getByText('Đã hoàn thành',{exact:true}).waitFor();
    assert.ok(await p.locator('.test-item[data-skill=listening]:visible').count()>0);
    assert.ok(await p.locator('.test-item[data-skill=reading]:visible').count()>0);
  } finally { await s.close(); }
});

test('Part 1 options-only exposes dictation and shadowing after practice',async () => {
  const attempt=await api.request('/practice','POST',{exam:'toeic',skill:'listening',section:'part1'});
  await api.request(`/practice/${attempt.attempt_id}/submit`,'POST',{answers:{}});
  const lines=[...attempt.item.audio_script.map(l=>l.text)];
  for (const q of attempt.item.questions) { if (q.prompt) lines.push(q.prompt); q.options.forEach((option,index)=>lines.push(`${q.labels[index]}. ${option}`)); }
  const s=await session(),p=s.page;
  try {
    await p.evaluate(id => { location.hash = '#/practice/' + id; },attempt.attempt_id);
    await p.getByRole('heading',{name:'Nghe lại → chép chính tả → shadowing'}).waitFor();
    await p.getByLabel('Chọn câu',{exact:true}).selectOption(String(lines.length-1));
    await p.getByLabel('Chép lại câu bạn nghe được',{exact:true}).fill(lines.at(-1));
    await p.getByRole('button',{name:'Đối chiếu',exact:true}).click();
    await p.getByLabel('Transcript (tùy chọn)',{exact:true}).fill(lines.at(-1));
    await p.getByRole('button',{name:'Đối chiếu shadowing',exact:true}).click();
    // The click does not wait for the POST; poll until both checks are stored.
    let results=[];
    for (let i=0;i<50 && results.length<2;i++) { results=server.db.prepare('SELECT result_json FROM dictation_logs WHERE item_id=?').all(attempt.item.id); if (results.length<2) await p.waitForTimeout(100); }
    assert.equal(results.length,2);
    assert.ok(results.every(r=>JSON.parse(r.result_json).accuracy===1));
    await screenshot(p,'part1-listening-review');
  } finally { await s.close(); }
});
