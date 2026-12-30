// Chromium + real Rust backend: HSK mock exams (4C): level/skill/mode picker, per-part clock windows, pinyin rule by level,
// writing tasks joined to the attempt, result page with part scores and pass line, HSKK mock, readable 409 when a paper cannot be built.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
const root = path.join(__dirname,'..','content','zh');
const items = new Map(['hsk1','hsk2','hsk3','sample','extensive'].flatMap(d => {
  const dir = path.join(root,d);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => require(path.join(dir,f)).items || []) : [];
}).map(i => [i.id,i]));
const answerOf = q => Array.isArray(q.answer) ? q.answer[0] : String(q.answer);
const allCorrect = ids => Object.fromEntries(ids.map(id => [id,Object.fromEntries(items.get(id).questions.map(q => [q.id,answerOf(q)]))]));
let server, browser;
const users = {};
before(async () => {
  server = await startServer();
  const targets = {h3:3,h1:1,h6:6,k3:3};
  for (const [name,target] of Object.entries(targets)) {
    const c = client(server.base); users[name] = c;
    await c.request('/auth/register','POST',{username:`zm_${name}`,password:'test-password-123'},201);
    await c.request('/profile','PUT',{exam:'hsk',target,daily_minutes:30});
  }
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(user,width = 360,init) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:users[user].cookie.split('=')[1],url:server.base}]);
  if (init) await context.addInitScript(init);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'zh');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const goTests = async page => { await openPage(page,'Thi thử & chẩn đoán'); await page.getByLabel('Kỹ năng').waitFor(); };
const attemptId = async page => Number((await page.evaluate(() => location.hash)).split('/').pop());
const noAsr = () => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; };

test('picker follows the target level; a paper that cannot be built (409) is explained in Vietnamese', async () => {
  const s = await open('h6'), p = s.page;
  try {
    await goTests(p);
    assert.match(await p.locator('#view form').first().innerText(),/Cấp thi: HSK 6/);
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.zh-alert').waitFor({state:'visible'});
    const text = await p.locator('.zh-alert').innerText();
    assert.match(text,/Chưa ghép được đề này/); assert.match(text,/HSK 6 chưa được đối chiếu/); assert.match(text,/Thi thử ngắn/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
  const t = await open('h1');
  try {
    await goTests(t.page);
    const skills = await t.page.getByLabel('Kỹ năng').locator('option').allTextContents();
    assert.deepEqual(skills,['Nghe + Đọc','Nghe','Đọc'],'HSK1 has no Writing paper and no HSKK');
  } finally { await t.close(); }
  const k = await open('k3');
  try {
    await goTests(k.page);
    await k.page.getByLabel('Kỹ năng').selectOption('speaking');
    assert.equal(await k.page.getByLabel('Chế độ').isDisabled(),true);
    assert.equal(await k.page.getByLabel('Chế độ').inputValue(),'full');
  } finally { await k.close(); }
});

test('HSK3 full mock: no pinyin on the paper, only the open part shows, writing tasks join the attempt, result shows parts and the pass line', async () => {
  const s = await open('h3'), p = s.page;
  try {
    await goTests(p);
    await p.getByLabel('Kỹ năng').selectOption('general'); await p.getByLabel('Chế độ').selectOption('full');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.test-bar strong').waitFor();
    const id = await attemptId(p);
    assert.match(await p.locator('.test-bar strong').innerText(),/Nghe còn \d\d:\d\d · Tổng/);
    assert.ok(await p.locator('form.zh-py-off').count() === 1);
    await p.locator('.test-item[data-skill=listening]:not([hidden])').first().waitFor();
    assert.equal(await p.locator('.test-item[data-skill=reading]:not([hidden])').count(),0,'Reading is locked while Listening runs');
    assert.match(await p.locator('details:has(summary:has-text("Cấu trúc đề"))').innerText(),/Cấu trúc đề · HSK 3 · 70 câu/);
    assert.ok(await noScroll(p));
    // Jump to the writing window (last 20 of 78 minutes) with every Listening/Reading/objective Writing answer saved.
    const t = await users.h3.request(`/tests/${id}`);
    server.db.prepare("UPDATE attempts SET deadline=unixepoch('now')+600,draft_json=? WHERE id=?").run(JSON.stringify(allCorrect(t.items.map(i => i.id))),id);
    await p.evaluate(x => openTest(x),id);
    const card = p.locator('.test-item[data-skill=writing]:has(h2:has-text("Viết một câu theo từ cho sẵn"))').first();
    await card.waitFor({state:'visible'});
    assert.equal(await p.locator('.test-item[data-skill=writing]:has(h2:has-text("Viết một câu"))').count(),5);
    assert.equal(await p.locator('.test-item[data-skill=listening]:not([hidden])').count(),0);
    await card.locator('textarea').fill('他开心得跳起来了。');
    await card.getByRole('button',{name:'Nộp phần này'}).click();
    await card.locator('.task-state:has-text("Đã nộp")').waitFor();
    assert.equal(await card.locator('textarea').isDisabled(),true);
    // The writing task is joined to the attempt on the server.
    assert.equal((await users.h3.request(`/tests/${id}`)).tasks.filter(x => x.submission_id).length,1);
    await p.locator('.test-bar').getByRole('button',{name:'Nộp bài'}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click();
    await p.locator('.zh-scorebar').waitFor();
    const hero = await p.locator('.hero').innerText();
    assert.match(hero,/\/300/); assert.match(hero,/Vạch đạt: 180\/300/); assert.match(hero,/kết quả ước tính/i);
    await p.locator('.zh-verdict.pass').waitFor();
    assert.equal(await p.locator('.hero tbody tr').count(),8);
    assert.match(await p.locator('#view').innerText(),/Đã nộp · ước tính \d+\/100/);
    assert.match(await p.locator('#view').innerText(),/Chưa nộp · tính 0 điểm/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('HSK1 mini mock prints pinyin above the characters', async () => {
  const s = await open('h1'), p = s.page;
  try {
    await goTests(p);
    await p.getByLabel('Chế độ').selectOption('mini'); await p.getByLabel('Kỹ năng').selectOption('reading');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.test-bar strong').waitFor();
    assert.ok(await p.locator('form.zh-py-on').count() === 1);
    assert.ok(await p.locator('.zh-py').first().isVisible());
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('HSKK mock: tasks in one speaking window, typed transcript without ASR, 0-100 result with pass line 60', async () => {
  const s = await open('k3',360,noAsr), p = s.page;
  try {
    await goTests(p);
    await p.getByLabel('Kỹ năng').selectOption('speaking');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.test-item[data-skill=speaking]').first().waitFor();
    assert.equal(await p.locator('.test-item[data-skill=speaking]').count(),15);
    assert.match(await p.locator('.test-bar strong').innerText(),/Nói còn/);
    const first = p.locator('.test-item[data-skill=speaking]').first();
    assert.match(await first.innerText(),/Nghe và nhắc lại/);
    await first.locator('textarea').fill('我今天很高兴');
    await first.getByLabel('Thời lượng nói (giây)').fill('6');
    await first.getByRole('button',{name:'Nộp phần này'}).click();
    await first.locator('.task-state:has-text("Đã nộp")').waitFor();
    assert.ok(await noScroll(p));
    await p.locator('.test-bar').getByRole('button',{name:'Nộp bài'}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click();
    await p.locator('.zh-scorebar').waitFor();
    assert.match(await p.locator('.hero').innerText(),/\/100/); assert.match(await p.locator('.hero').innerText(),/Vạch đạt: 60\/100/);
    await p.locator('.zh-verdict.fail').waitFor();
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

// A zh-CN voice that fails on every utterance: the one-time audio is claimed but cannot play.
const brokenVoice = () => {
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:() => [{lang:'zh-CN',name:'Xiaoxiao'}],speak(u) { setTimeout(() => u.onerror?.({error:'synthesis-failed'}),0); },cancel() {},addEventListener() {}}});
};

test('HSK1 mini: failed playback keeps the script hidden before submitting; the result gives no pass verdict', async () => {
  const s = await open('h1',1280,brokenVoice), p = s.page;
  p.on('dialog',d => d.accept());
  try {
    await goTests(p);
    await p.getByLabel('Kỹ năng').selectOption('general'); await p.getByLabel('Chế độ').selectOption('mini');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.test-bar strong').waitFor();
    await p.locator(`.test-item[data-skill=listening]:not([hidden])`).first().getByRole('button',{name:'▶ Nghe một lượt'}).click();
    await p.locator('#speech-status:not([hidden])').waitFor();
    assert.match(await p.locator('#speech-status').innerText(),/Transcript chỉ hiện sau khi nộp/);
    assert.equal(await p.locator('#speech-status .zh-transcript').count(),0,'no transcript before submitting');
    await p.locator('.test-bar').getByRole('button',{name:'Nộp bài'}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click();
    await p.locator('.zh-scorebar').waitFor();
    assert.equal(await p.locator('.hero .zh-verdict').count(),0,'a mini mock shows no Đạt/Chưa đạt');
    assert.match(await p.locator('.hero').innerText(),/Bài ngắn\/chẩn đoán không kết luận đạt hay không đạt/);
  } finally { await s.close(); }
});
