// Chromium + real Rust backend: JLPT mondai practice (J2D): list by mondai with N filter, ★ by tap/keyboard, 「」 underline,
// spoken-only options, hidden transcript without a voice, tap-to-lookup, ja dictation, grammar page ruby, furigana modes, 360px layout.
const {test,before,after} = require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'ja_practice',password:'test-password-123',display_name:'Ja Practice'},201);
  await api.request('/profile','PUT',{exam:'jlpt',target:4,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
// voices: a fake ja-JP voice that records what is spoken, or none at all (the transcript must then stay hidden).
const speechStub = voices => {
  window.__said = [];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
    getVoices: () => voices ? [{lang:'ja-JP',name:'Microsoft Nanami'}] : [],
    speak(u) { window.__said.push(u.text); setTimeout(() => u.onend?.(),0); },
    cancel() {}, addEventListener() {}, removeEventListener() {},
  }});
};
async function open(width = 1280, init) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  if (init) await context.addInitScript(speechStub,init === 'voice');
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'ja');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const nav = (page,name) => openPage(page,name);
const start = (page,body) => page.evaluate(async b => { const attempt = await api('/practice','POST',{exam:'jlpt',mode:'drill',jlpt_level:5,...b}); renderAttempt(attempt); return attempt; },body);
const submit = async page => { await page.getByRole('button',{name:'Nộp bài & xem lời giải'}).click(); await page.locator('.hero').waitFor(); };

test('practice list: four mondai groups, N-level filter, 360px', async () => {
  const s = await open(360), p = s.page;
  try {
    await nav(p,'Luyện tập');
    await p.getByLabel('Cấp JLPT').waitFor();
    for (const title of ['文字・語彙','文法','読解','聴解']) await p.locator('h2.section-header',{hasText:title}).waitFor();
    assert.equal(await p.getByLabel('Cấp JLPT').locator('option').count(),3,'N5, N4 and the "all" entry for an N4 goal');
    const cards = () => p.locator('#view .card h3').allInnerTexts();
    const all = await cards();
    await p.getByLabel('Cấp JLPT').selectOption('5');
    await p.waitForFunction(() => /bài ở cấp này/.test(document.querySelector('#view').innerText));
    assert.ok((await cards()).length > 0 && (await cards()).length <= all.length);
    assert.match(await p.locator('#view').innerText(),/文字・語彙/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('★ question is built by tapping or keys (no drag), undo and clear work, answer is the piece in the ★ blank', async () => {
  const s = await open(360), p = s.page;
  try {
    await start(p,{skill:'reading',section:'g_kumitate'});
    const q = p.locator('form .question').first();
    await q.locator('.ja-chip').first().waitFor();
    assert.equal(await q.locator('.ja-chip').count(),4);
    assert.equal(await q.locator('.ja-slot').count(),4);
    assert.equal(await q.locator('.ja-slot[data-star=true]').innerText(),'★');
    const star = await q.locator('.ja-slot').evaluateAll(nodes => nodes.findIndex(n => n.dataset.star === 'true'));
    const answer = () => q.locator('input[type=hidden]').inputValue();
    for (let i = 0; i < 4; i++) await q.locator('.ja-chip').nth(i).click();
    assert.equal(await answer(),String(star + 1),'chips tapped in order 1-4, so the ★ blank holds piece star+1');
    assert.equal(await q.locator('.ja-slot[data-star=true]').innerText().then(t => t.includes('★')),false);
    await q.getByRole('button',{name:'Hoàn tác'}).click();
    assert.equal(await answer(),'');
    await q.getByRole('button',{name:'Xóa hết'}).click();
    assert.equal(await q.locator('.ja-chip[aria-pressed=true]').count(),0);
    await p.keyboard.press('2');
    assert.equal(await q.locator('.ja-chip').nth(1).getAttribute('aria-pressed'),'true','digit keys pick pieces like zh letters');
    await p.keyboard.press('2');
    assert.equal(await q.locator('.ja-chip[aria-pressed=true]').count(),0,'pressing a placed piece again takes it back');
    const questions = p.locator('form .question'), n = await questions.count();
    for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) await questions.nth(k).locator('.ja-chip').nth(i).click();
    await submit(p);
    assert.match(await p.locator('.hero').innerText(),/câu trả lời đúng/);
    assert.ok(await p.locator('.feedback').count() >= n);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('vocabulary mondai: 「target」 underlined, bare kanji in 読み, draft badge, furigana modes cycle with P', async () => {
  const s = await open(1280), p = s.page;
  try {
    await start(p,{skill:'reading',section:'v_hyoki'});
    await p.locator('.ja-target').first().waitFor();
    assert.match(await p.locator('.ja-target').first().innerText(),/^「.+」$/);
    assert.match(await p.locator('.ja-draft').first().innerText(),/AI đã rà, chưa có người bản ngữ rà/);
    await start(p,{skill:'reading',section:'v_yomi'});
    await p.locator('.ja-target').first().waitFor();
    assert.equal(await p.locator('.ja-target rt').count(),0,'the kanji to read stays bare');
    await start(p,{skill:'reading',section:'v_bunmyaku'});
    await p.locator('form ruby rt').first().waitFor();
    const mode = () => p.evaluate(() => document.body.dataset.jaFurigana);
    const hidden = () => p.locator('form ruby rt').first().evaluate(n => getComputedStyle(n).visibility);
    assert.equal(await mode(),'all');
    assert.equal(await hidden(),'visible');
    await p.keyboard.press('p'); assert.equal(await mode(),'over');
    await p.keyboard.press('p'); assert.equal(await mode(),'off');
    assert.equal(await hidden(),'hidden');
    await p.keyboard.press('p'); assert.equal(await mode(),'all');
  } finally { await s.close(); }
});

test('spoken-only options: text hidden, each option has its own play button, text appears after submitting', async () => {
  const s = await open(360,'voice'), p = s.page;
  try {
    const attempt = await start(p,{skill:'listening',section:'l_sokuji'});
    const question = attempt.item.questions[0], first = question.options[0];
    await p.locator('.ja-option-audio button').first().waitFor();
    assert.equal(await p.locator('.ja-option-audio button').count(),question.options.length);
    assert.equal((await p.locator('form.card').first().innerText()).includes(first),false,'options are not shown before answering');
    await p.locator('.ja-option-audio button').first().click();
    await p.waitForFunction(() => window.__said.length > 0);
    assert.ok((await p.evaluate(() => window.__said)).some(t => t.includes(first.replace(/[　\s]/g,'')) || first.includes(t)));
    await p.locator('form .option').first().click();
    await submit(p);
    // Options may carry furigana: compare against the base text, without the <rt> readings.
    const revealed = await p.locator('form.card').first().evaluate(n => { const c = n.cloneNode(true); c.querySelectorAll('rt,rp').forEach(r => r.remove()); return c.textContent; });
    assert.ok(revealed.includes(first.split('　')[0]),'option text is revealed after submitting');
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('listening without a ja-JP voice: no transcript before answering; afterwards transcript with ruby and dictation per segment', async () => {
  const s = await open(360,'none'), p = s.page;
  try {
    const attempt = await start(p,{skill:'listening',section:'l_point'});
    const line = attempt.item.audio_script[0].text;
    await p.getByRole('button',{name:'▶ Phát bài nghe'}).click();
    await p.locator('#speech-status:not([hidden])').waitFor();
    assert.match(await p.locator('#speech-status').innerText(),/Transcript chỉ hiện sau khi nộp/);
    assert.equal((await p.locator('#view').innerText()).includes(line),false,'the script must stay hidden');
    await submit(p);
    await p.locator('details.card summary',{hasText:'Transcript'}).first().waitFor();
    assert.ok(await p.locator('.transcript-line ruby').count() > 0,'transcript carries furigana');
    await p.getByRole('heading',{name:/Nghe lại/}).waitFor();
    const dictation = p.locator('section:has(> h2:has-text("Nghe lại")) textarea').first();
    assert.equal(await dictation.getAttribute('lang'),'ja');
    await dictation.fill('あああ');
    await p.getByRole('button',{name:'Đối chiếu',exact:true}).click();
    await p.locator('.ja-diff .diff-error').first().waitFor();
    assert.match(await p.locator('.ja-diff').innerText(),/Khớp theo chữ/);
    assert.equal(await p.getByRole('button',{name:'Đối chiếu shadowing'}).count(),0,'shadowing is a J4 feature');
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('reading: tap or key a word to look it up, Enter does not submit, evidence is plain text, answers submit', async () => {
  const s = await open(360), p = s.page;
  try {
    await start(p,{skill:'reading',section:'r_chubun'});
    await p.locator('.ja-tap').first().waitFor();
    assert.ok(await p.locator('.passage ruby rt').count() > 0);
    await p.locator('[role=group][tabindex="0"]').first().focus();
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter');
    await p.locator('.ja-lookup:not([hidden])').waitFor();
    await p.waitForFunction(() => !/Đang tra/.test(document.querySelector('.ja-lookup').innerText));
    assert.equal(await p.locator('.hero').count(),0,'Enter on the passage must not submit the form');
    await p.locator('.ja-lookup').getByRole('button',{name:'Đóng'}).click();
    assert.equal(await p.locator('.ja-lookup').isHidden(),true);
    await p.locator('.ja-tap').first().click();
    await p.locator('.ja-lookup:not([hidden])').waitFor();
    await p.waitForFunction(() => !/Đang tra/.test(document.querySelector('.ja-lookup').innerText));
    assert.ok(await p.locator('.ja-lookup').innerText().then(t => t.length > 3));
    for (const q of await p.locator('form .question').all()) await q.locator('.option').first().click();
    // Evidence boxes are plain text boxes tagged ja (the server decides whether they are mandatory).
    for (const area of await p.locator('form textarea').all()) { assert.equal(await area.getAttribute('lang'),'ja'); await area.fill('駅から近いです。'); }
    await submit(p);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('grammar topics: rule text keeps line breaks and ruby; extensive reading taps words', async () => {
  const s = await open(360), p = s.page;
  try {
    await nav(p,'Game ngữ pháp');
    const rule = p.locator('.card .ja-lines').first();
    await rule.waitFor();
    assert.ok(await rule.locator('ruby').count() > 0,'rule_vi furigana is rendered as ruby');
    assert.equal(await rule.evaluate(n => getComputedStyle(n).whiteSpace),'pre-line');
    assert.ok((await rule.innerText()).includes('\n'),'lines of rule_vi stay on separate lines');
    await nav(p,'Đọc/nghe mở rộng');
    await p.getByRole('button',{name:'Mở bài'}).first().click();
    await p.getByRole('button',{name:'Bắt đầu phiên'}).click();
    await p.locator('.ja-tap').first().waitFor();
    await p.locator('.ja-tap').first().click();
    await p.locator('.ja-lookup:not([hidden])').waitFor();
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('lookup popup shows the dictionary form and rule of an inflected word; ★ feedback lists the correct order', async () => {
  const s = await open(360), p = s.page;
  try {
    await p.evaluate(async () => { const lookup = jaLookupBox(); lookup.box.id = 'probe'; document.body.append(lookup.box); await lookup.show('食べました',0); });
    await p.locator('#probe:not([hidden]) strong').first().waitFor();
    const text = await p.locator('#probe').innerText();
    assert.match(text,/食べる/);
    assert.match(text,/Thể từ điển: 食べる/,'de-inflection hint with the rule');
    await start(p,{skill:'reading',section:'g_kumitate'});
    const questions = p.locator('form .question'), n = await questions.count();
    for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) await questions.nth(k).locator('.ja-chip').nth(i).click();
    await submit(p);
    assert.equal(await p.locator('.feedback',{hasText:'Thứ tự đúng:'}).count(),n);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});
