// Chromium + real Rust backend: HSK Writing / Speaking / Translation (3C): Han-character counter, IME guard, sentence repeat with stubbed ASR,
// typed fallback without ASR, translation result with references, "estimated" 0-100 labelling, 360px layout.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'zh_production',password:'test-password-123',display_name:'Zh Production'},201);
  await api.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(width = 360, init) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  if (init) await context.addInitScript(init);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'zh');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const nav = (page,name) => page.locator('.sidebar nav').getByRole('button',{name,exact:true}).click();
const openTask = (page,id) => page.evaluate(async task => renderTaskEditor(await api(`/tasks/${task}`)),id);
const tick = page => page.locator('form input[type=checkbox][required]').evaluateAll(nodes => nodes.forEach(n => n.click()));
// Stubs: ASR returns a fixed transcript, the microphone and MediaRecorder are fakes so no device is needed.
const withAsr = () => {
  window.SpeechRecognition = class { start() { setTimeout(() => this.onresult?.({results:[[{transcript:'我想喝茶'}]]}),150); } stop() {} };
  delete window.webkitSpeechRecognition;
  const media = {getUserMedia: async () => ({getTracks: () => [{stop() {}}]})};
  Object.defineProperty(navigator,'mediaDevices',{value:media,configurable:true});
  window.MediaRecorder = class { constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; } start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable?.({data:new Blob(['x'])}); this.onstop?.(); } };
};
const noAsr = () => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; };

test('writing list groups tasks by form; sentence editor counts Han characters, hints at IME, result is an estimate on 0-100', async () => {
  const s = await open(360), p = s.page;
  try {
    await nav(p,'Luyện Viết');
    await p.getByRole('heading',{name:'Viết một câu theo từ cho sẵn'}).waitFor();
    await p.getByRole('heading',{name:'Dịch Việt → Trung (viết)'}).waitFor();
    assert.ok(await noScroll(p));
    await openTask(p,'zh-w-sentence-01');
    const text = p.getByLabel('Bài làm');
    assert.equal(await text.getAttribute('lang'),'zh-CN');
    await text.fill('zhaopian');
    await p.waitForFunction(() => /bộ gõ pinyin/.test(document.querySelector('#view form').innerText));
    await text.fill('这张照片很漂亮。');
    await p.waitForFunction(() => /^7 chữ/.test([...document.querySelectorAll('#view form p.muted')].map(n => n.textContent).find(t => /chữ/.test(t)) || ''));
    await tick(p);
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.locator('.hero').waitFor();
    const hero = await p.locator('.hero').innerText();
    assert.match(hero,/Ước tính \d+\/100/); assert.match(hero,/Ước tính offline/); assert.match(hero,/7 chữ/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('translation Vietnamese to Chinese: source shown, result carries chrF, keyword coverage and references only after submitting', async () => {
  const s = await open(360), p = s.page;
  try {
    await openTask(p,'zh-t-written-01');
    await p.locator('.zh-source').waitFor();
    assert.doesNotMatch(await p.locator('#view').innerText(),/我常常坐地铁/,'reference stays hidden before submitting');
    await p.getByLabel('Bài làm').fill('我常常坐地铁去上班。');
    await tick(p);
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.locator('.hero').waitFor();
    assert.match(await p.locator('.hero').innerText(),/chrF\): \d+%.*phủ từ khóa: \d+%/s);
    await p.locator('details:has(summary:has-text("Bản dịch tham khảo"))').waitFor();
    assert.match(await p.locator('details:has(summary:has-text("Bản dịch tham khảo"))').textContent(),/地铁/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});

test('sentence repeat: sentence hidden, ASR fills the transcript, diff and tone hint after submitting', async () => {
  const s = await open(360,withAsr), p = s.page;
  try {
    await openTask(p,'zh-hskk3-a-rep-4');
    await p.getByRole('button',{name:'▶ Nghe câu'}).waitFor();
    assert.doesNotMatch(await p.locator('#view').innerText(),/我想喝一杯茶/);
    assert.equal(await p.locator('.audio input[type=checkbox]').isChecked(),true,'ASR is on by default for zh-CN');
    await p.getByRole('button',{name:'● Ghi âm'}).click();
    await p.waitForFunction(() => document.querySelector('textarea[lang="zh-CN"]:not([aria-hidden])') && [...document.querySelectorAll('textarea')].some(t => t.value.includes('我想喝茶')));
    await p.getByRole('button',{name:'Dừng ghi'}).click();
    assert.ok(Number(await p.getByLabel('Thời lượng thực hành (giây)').inputValue()) >= 1);
    await tick(p);
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.locator('.hero').waitFor();
    assert.match(await p.locator('.hero').innerText(),/Khớp câu gốc theo chữ \(ASR\): \d+%/);
    await p.locator('.zh-diff .diff-error').first().waitFor();
    assert.match(await p.locator('#view').innerText(),/Đối chiếu với câu gốc/);
    assert.match(await p.locator('#view').innerText(),/thiếu chữ/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
  // Tone hint: same syllables, wrong tone (茶 chá -> 差 chà).
  const r = await api.request('/submissions','POST',{task_id:'zh-hskk3-a-rep-4',text:'我想喝一杯差',duration_sec:6});
  const t = await open(360,noAsr);
  try {
    await t.page.evaluate(async id => openSubmission(id),r.id);
    await t.page.locator('.hero').waitFor();
    assert.equal(r.metrics.read_aloud.tone_hint,true);
    assert.match(await t.page.locator('#view').innerText(),/Gợi ý thanh điệu/);
  } finally { await t.close(); }
});

test('browser without speech recognition: typed transcript works and the page says so', async () => {
  const s = await open(360,noAsr), p = s.page;
  try {
    await openTask(p,'zh-hskk3-a-rep-4');
    await p.getByRole('button',{name:'● Ghi âm'}).waitFor();
    assert.equal(await p.locator('.audio input[type=checkbox]').isDisabled(),true);
    assert.match(await p.locator('.audio').innerText(),/không có nhận dạng giọng nói/);
    await p.getByLabel('Transcript có thể chỉnh sửa').fill('我想喝一杯茶');
    await p.getByLabel('Thời lượng thực hành (giây)').fill('6');
    await tick(p);
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.locator('.hero').waitFor();
    assert.match(await p.locator('.hero').innerText(),/Ước tính 100\/100/);
    assert.ok(await noScroll(p));
  } finally { await s.close(); }
});
