// Chromium + real Rust backend: TOPIK I practice (①–④, audio twice, lookup, dictation), grammar page, 390px.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
const SHOTS = process.env.KO_SHOTS;
let server, browser, api;
before(async () => {
  server = await startServer(); api = client(server.base);
  await api.request('/auth/register','POST',{username:'ko_practice',password:'test-password-123'},201);
  await api.request('/profile','PUT',{exam:'topik',target:2,daily_minutes:30});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });
async function open(width) {
  const context = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  // Records what would be spoken: headless Chromium has no Korean voice.
  await context.addInitScript(() => {
    window.spoken = [];
    const voice = {lang:'ko-KR',name:'Stub',default:true,localService:true};
    window.SpeechSynthesisUtterance = function(text) { this.text = text; };
    Object.defineProperty(window,'speechSynthesis',{value:{getVoices:() => [voice],cancel() {},addEventListener() {},speak(u) { window.spoken.push(u.text); setTimeout(() => u.onend?.(),0); }}});
  });
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base); await page.waitForFunction(() => document.body.dataset.lang === 'ko');
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const shot = async (page,name) => { if (SHOTS) { fs.mkdirSync(SHOTS,{recursive:true}); await page.screenshot({path:path.join(SHOTS,`${name}.png`),fullPage:true}); } };
async function start(skill,section) {
  return (await api.request('/practice','POST',{exam:'topik',skill,section,mode:'drill'})).attempt_id;
}

for (const width of [1280,390]) {
  test(`reading: ①–④ choices, tap a word, conjugation table (${width}px)`,async () => {
    const s = await open(width), p = s.page;
    try {
      const id = await start('reading','r1_topic');
      await p.goto(`${server.base}/#/practice/${id}`);
      await p.locator('#view .passage .ko-word-tap').first().waitFor();
      assert.match(await p.locator('#view .option').first().innerText(),/^① /);
      assert.equal(await p.locator('#view .option').count() % 4,0);
      await p.locator('#view .passage .ko-word-tap').first().click();
      await p.locator('.ko-lookup h3').waitFor();
      assert.ok(await noScroll(p)); await shot(p,`reading-${width}`);
    } finally { await s.close(); }
  });

  test(`listening: audio twice, submit, transcript lookup and dictation (${width}px)`,async () => {
    const s = await open(width), p = s.page;
    try {
      const id = await start('listening','l1_answer');
      await p.goto(`${server.base}/#/practice/${id}`);
      const lines = (await api.request(`/practice/${id}`)).item.audio_script.length;
      await p.getByRole('button',{name:'▶ Phát bài nghe (2 lần)'}).click();
      await p.waitForFunction(n => window.spoken.length >= n,lines * 2);
      await p.locator('#view .option input').first().check();
      await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
      await p.locator('#view .feedback').first().waitFor();
      await p.locator('#view summary',{hasText:'Transcript'}).click();
      await p.locator('#view .transcript-line .ko-word-tap').first().click();
      await p.locator('.ko-lookup h3').waitFor();
      await p.getByLabel('Chép lại câu bạn nghe được').fill('틀려요');
      await p.getByRole('button',{name:'Đối chiếu',exact:true}).click();
      await p.locator('#view .ko-diff').waitFor();
      assert.ok(await p.locator('#view .ko-diff-row').count() > 0);
      assert.ok(await noScroll(p)); await shot(p,`listening-${width}`);
    } finally { await s.close(); }
  });

  test(`grammar page: conjugation card (${width}px)`,async () => {
    const s = await open(width), p = s.page;
    try {
      await p.goto(`${server.base}/#/grammar`);
      await p.getByLabel('Dạng nguyên thể (-다)').fill('듣다');
      await p.getByRole('button',{name:'Chia',exact:true}).click();
      await p.locator('.ko-conjugate .ko-form',{hasText:'들어요'}).waitFor();
      assert.ok(await noScroll(p)); await shot(p,`grammar-${width}`);
    } finally { await s.close(); }
  });
}

