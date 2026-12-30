// Chromium + real Rust backend: JLPT mock UI (J3C): picker by level, block windows that lock other blocks, listening played once,
// result page with /180 bar, per-section floor and reference table, readable 409 for N1.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser;
const users = {};
before(async () => {
  server = await startServer();
  for (const [name,target] of Object.entries({n5:5,n1:1})) {
    const c = client(server.base); users[name] = c;
    await c.request('/auth/register','POST',{username:`jmb_${name}`,password:'test-password-123'},201);
    await c.request('/profile','PUT',{exam:'jlpt',target,daily_minutes:30});
  }
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
const speechStub = () => {
  window.__said = [];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
    getVoices: () => [{lang:'ja-JP',name:'Microsoft Nanami'}],
    speak(u) { window.__said.push(u.text); setTimeout(() => u.onend?.(),0); },
    cancel() {}, addEventListener() {}, removeEventListener() {},
  }});
};
async function open(user,width = 1000) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:users[user].cookie.split('=')[1],url:server.base}]);
  await context.addInitScript(speechStub);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'ja');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const goTests = async page => { await openPage(page,'Thi thử & chẩn đoán'); await page.getByLabel('Kỹ năng').waitFor(); };
const attemptId = async page => Number((await page.evaluate(() => location.hash)).split('/').pop());
const visibleBlocks = page => page.evaluate(() => [...new Set([...document.querySelectorAll('.test-item')].filter(n => !n.hidden).map(n => n.dataset.block))]);

test('N5 full mock: picker, block lock, listening heard once, result page', async () => {
  const s = await open('n5'), p = s.page;
  try {
    await goTests(p);
    assert.match(await p.locator('#view form').first().innerText(),/Cấp thi: N5/);
    assert.deepEqual(await p.getByLabel('Bộ đề (chỉ đề đầy đủ)').locator('option').allTextContents(),['Ghép ngẫu nhiên','Đề N5 A','Đề N5 B']);
    await p.getByLabel('Bộ đề (chỉ đề đầy đủ)').selectOption('ja-n5-a');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.jlpt-paper').waitFor();
    assert.match(await p.locator('.jlpt-paper summary').innerText(),/JLPT N5/);
    await p.waitForFunction(() => document.querySelector('.test-item'));
    assert.deepEqual(await visibleBlocks(p),['moji_goi'],'only the open block is shown');
    assert.match(await p.locator('.test-bar strong').first().innerText(),/còn/);
    const id = await attemptId(p);
    // Jump into 聴解: the earlier blocks lock and the listening button hands out audio once.
    server.db.prepare("UPDATE attempts SET deadline=unixepoch('now')+? WHERE id=?").run(30 * 60 - 5,id);
    await p.reload(); await p.locator('.jlpt-paper').waitFor();
    await p.waitForFunction(() => [...document.querySelectorAll('.test-item')].some(n => !n.hidden));
    assert.deepEqual(await visibleBlocks(p),['choukai']);
    assert.equal(await p.getByRole('button',{name:'Nghe lại'}).count(),0,'no replay before submit');
    const play = p.getByRole('button',{name:'▶ Nghe một lượt'}).first();
    await play.click();
    await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).first().waitFor();
    assert.ok((await p.evaluate(() => window.__said.length)) > 0);
    await p.reload(); await p.locator('.jlpt-paper').waitFor();
    await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).first().waitFor();
    assert.ok(await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).first().isDisabled(),'a claimed item cannot be replayed');
    assert.equal(await p.locator('details',{hasText:'Transcript'}).count(),0,'no transcript before submit');
    await p.getByRole('button',{name:'Nộp bài'}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click();
    await p.locator('.jlpt-result').waitFor();
    const text = await p.locator('.jlpt-result').innerText();
    assert.match(text,/kết quả ước tính · jlpt n5/i); assert.match(text,/\/180/); assert.match(text,/Điểm từng phần/);
    assert.ok(await p.locator('.jlpt-section').count() >= 2, 'per-section bars');
    assert.match(text,/điểm sàn/);
  } finally { await s.close(); }
});

test('N1 has no full paper: 409 is explained as a Vietnamese card', async () => {
  const s = await open('n1'), p = s.page;
  try {
    await goTests(p);
    assert.match(await p.locator('#view form').first().innerText(),/Cấp thi: N1/);
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.locator('.zh-alert').waitFor({state:'visible'});
    const text = await p.locator('.zh-alert').innerText();
    assert.match(text,/Chưa ghép được đề này/); assert.match(text,/N5–N2/);
  } finally { await s.close(); }
});

// Answer keys come straight from the authored N5 set-a banks, so the expected score does not depend on the server's own marking.
const keyOf = Object.fromEntries(['reading','listening'].flatMap(f => require(`../content/ja/n5/set-a-${f}.json`).items).map(i => [i.id,Object.fromEntries(i.questions.map(q => [q.id,String(Array.isArray(q.answer) ? q.answer[0] : q.answer)]))]));
// Start the N5 mock in the UI, then jump to the 聴解 window with 言語知識 saved all-correct (the server's draft snapshot); 聴解 is saved all-correct only when `listenAnswered`.
async function sitN5Mock(p, listenAnswered) {
  await goTests(p);
  await p.getByLabel('Bộ đề (chỉ đề đầy đủ)').selectOption('ja-n5-a');
  await p.getByRole('button',{name:'Bắt đầu bài mới'}).click(); await p.locator('.jlpt-paper').waitFor();
  const id = await attemptId(p), detail = await users.n5.request(`/tests/${id}`);
  const ids = skill => detail.items.filter(i => i.skill === skill).map(i => i.id);
  const pick = list => Object.fromEntries(list.map(x => [x,keyOf[x]]));
  const draft = {...pick(ids('reading')),...pick(listenAnswered ? ids('listening') : [])};
  assert.ok(ids('reading').every(x => keyOf[x]),'every reading item has a key'); assert.ok(ids('listening').every(x => keyOf[x]),'every listening item has a key');
  server.db.prepare("UPDATE attempts SET deadline=unixepoch('now')+?,draft_json=? WHERE id=?").run(30 * 60 - 5,JSON.stringify(draft),id);
  await p.reload(); await p.locator('.jlpt-paper').waitFor();
  await p.waitForFunction(() => [...document.querySelectorAll('.test-item')].some(n => !n.hidden));
  assert.deepEqual(await visibleBlocks(p),['choukai']);
  return id;
}

test('N5 full mock answered all-correct: 180/180, Đạt, no section below its floor, A/B/C all A', async () => {
  const s = await open('n5'), p = s.page;
  try {
    await sitN5Mock(p,true);
    await p.getByRole('button',{name:'Nộp bài'}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click(); await p.locator('.jlpt-result').waitFor();
    const text = await p.locator('.jlpt-result').innerText();
    const m = text.match(/(\d+)\/180\s*·?\s*(Đạt|Chưa đạt)/); assert.ok(m,text);
    const total = Number(m[1]), pass = Number(text.match(/Vạch đạt: (\d+)\/180/)[1]);
    assert.ok(total > pass,`${total} > ${pass}`); assert.equal(m[2],'Đạt'); assert.equal(total,180);
    assert.match(text,/67\/67 câu đúng/);
    assert.ok(await p.locator('.jlpt-section').count() >= 2);
    assert.equal(await p.locator('.jlpt-section .zh-verdict.fail').count(),0); assert.doesNotMatch(text,/Phần dưới điểm sàn/);
    const rows = await p.locator('.jlpt-result table').first().locator('tbody tr').allInnerTexts();
    assert.ok(rows.length >= 3); for (const r of rows) assert.match(r.split('\t').pop().trim(),/^A$/);
    assert.match(await p.locator('.jlpt-result caption').first().innerText(),/Bảng tham khảo A\/B\/C/);
  } finally { await s.close(); }
});

test('N5 full mock with a blank listening block: Chưa đạt and 聴解 flagged below its floor', async () => {
  const s = await open('n5'), p = s.page;
  try {
    await sitN5Mock(p,false);
    await p.getByRole('button',{name:'Nộp bài'}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click(); await p.locator('.jlpt-result').waitFor();
    const text = await p.locator('.jlpt-result').innerText();
    assert.match(text,/\d+\/180\s*·?\s*Chưa đạt/); assert.match(text,/Phần dưới điểm sàn: 聴解/);
    const flagged = p.locator('.jlpt-section').filter({hasText:'dưới điểm sàn'}); assert.equal(await flagged.count(),1);
    assert.match(await flagged.innerText(),/聴解/);
    assert.match(text,/Dưới điểm sàn ở bất kỳ phần nào là chưa đạt dù tổng đủ điểm/);
  } finally { await s.close(); }
});

test('result verdict line: a full mock never says "Bài ngắn", a mini mock does and has no Đạt/Chưa đạt', async () => {
  const c = users.n5, mini = await c.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'mini'});
  await c.request(`/tests/${mini.attempt_id}/submit`,'POST',{answers:{}});
  const s = await open('n5'), p = s.page;
  try {
    await p.goto(`${server.base}/#/tests/${mini.attempt_id}`); await p.locator('.jlpt-result').waitFor();
    const text = await p.locator('.jlpt-result').innerText();
    assert.match(text,/Bài ngắn\/chẩn đoán không kết luận đạt hay không đạt/); assert.doesNotMatch(text,/Chưa đạt|· Đạt/);
    await sitN5Mock(p,true);
    await p.getByRole('button',{name:'Nộp bài'}).click(); if (await p.locator('.blank-warning').isVisible()) await p.getByRole('button',{name:'Nộp luôn'}).click(); await p.locator('.jlpt-result').waitFor();
    assert.doesNotMatch(await p.locator('.jlpt-result').innerText(),/Bài ngắn\/chẩn đoán/);
  } finally { await s.close(); }
});
