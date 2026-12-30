// Chromium + real Rust API: stroke-order writing (tập viết) on hanzi detail, the HSK handwriting card, kana and kanji pages.
// Strokes are drawn with synthetic pointer input along the medians from /api/strokes (correct and wrong order).
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
let server, browser, hsk, jp;
before(async () => {
  server = await startServer();
  [hsk,jp] = [client(server.base),client(server.base)];
  for (const [c,name,profile] of [[hsk,'sw_hsk',{exam:'hsk',target:3,daily_minutes:45}],[jp,'sw_jlpt',{exam:'jlpt',target:5,daily_minutes:45}]]) {
    await c.request('/auth/register','POST',{username:name,password:'test-password-123',display_name:name},201);
    await c.request('/profile','PUT',profile);
  }
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); });

async function open(user,{width = 1280,height = 900,reducedMotion = 'reduce',hasTouch = false} = {}) {
  const context = await browser.newContext({viewport:{width,height},reducedMotion,hasTouch});
  await context.addCookies([{name:'ee_session',value:user.cookie.split('=')[1],url:server.base}]);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(10000); page.on('pageerror',e => errors.push(e.message));
  await page.goto(server.base);
  await page.waitForFunction(() => typeof runAction === 'function' && document.querySelector('#view h1,#view h2'));
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}
const medians = (p,lang,ch) => p.evaluate(async ([lang,ch]) => (await (await fetch(`/api/strokes/${lang}/${encodeURIComponent(ch)}`)).json()).medians,[lang,ch]);
// Mouse drag along a median (box units -> screen pixels), with intermediate moves like a real pen.
async function draw(p,board,median) {
  await board.evaluate(n => n.scrollIntoView({block:'center'})); // keep clear of the fixed mobile tab bar
  const box = await board.boundingBox(), at = ([x,y]) => [box.x + x / 1024 * box.width, box.y + y / 1024 * box.height];
  await p.mouse.move(...at(median[0])); await p.mouse.down();
  for (const q of median.slice(1)) await p.mouse.move(...at(q),{steps:4});
  await p.mouse.up();
}
const state = board => board.evaluate(n => ({mode:n.dataset.mode,stroke:Number(n.dataset.stroke),mistakes:Number(n.dataset.mistakes),done:n.dataset.done === 'true'}));

test('hanzi detail: Tập viết animates (reduced motion), trace in order passes, quiz in wrong order counts a mistake', async () => {
  const s = await open(hsk), p = s.page;
  try {
    await p.evaluate(() => openHanzi('十'));
    await p.getByRole('button',{name:'Tập viết'}).click();
    const panel = p.locator('.sw-panel[data-state=ready]'), board = panel.locator('.sw-board');
    await board.waitFor();
    assert.equal(await board.evaluate(n => getComputedStyle(n).touchAction),'none');
    // Animate: numbered start points, both strokes filled at the end.
    await p.waitForFunction(() => document.querySelector('.sw-board').dataset.done === 'true');
    assert.equal(await board.locator('.sw-num').count(),2);
    assert.equal(await board.locator('.sw-done path').count(),2);
    const m = await medians(p,'zh','十');
    // Trace: outline visible, correct order -> 0 mistakes.
    await panel.getByRole('button',{name:'Tô theo'}).click();
    assert.equal(await board.locator('.sw-outline').isVisible(),true);
    await draw(p,board,m[0]); assert.deepEqual(await state(board),{mode:'trace',stroke:1,mistakes:0,done:false});
    await draw(p,board,m[1]); assert.deepEqual(await state(board),{mode:'trace',stroke:2,mistakes:0,done:true});
    assert.match(await panel.locator('.sw-status').textContent(),/Hoàn thành! Không lỗi nào/);
    // Quiz: outline hidden; vertical first is wrong order (shake + message), then the right order finishes with 1 mistake.
    await panel.getByRole('button',{name:'Tự viết'}).click();
    assert.equal(await board.locator('.sw-outline').isVisible(),false);
    await draw(p,board,m[1]);
    assert.deepEqual(await state(board),{mode:'quiz',stroke:0,mistakes:1,done:false});
    assert.match(await panel.locator('.sw-status').textContent(),/sai thứ tự nét/);
    assert.equal(await board.evaluate(n => n.classList.contains('sw-shake')),true);
    // Reversed stroke (right to left) is a direction mistake.
    await draw(p,board,[...m[0]].reverse());
    assert.match(await panel.locator('.sw-status').textContent(),/ngược chiều/);
    await draw(p,board,m[0]); await draw(p,board,m[1]);
    assert.deepEqual(await state(board),{mode:'quiz',stroke:2,mistakes:2,done:true});
    assert.match(await panel.locator('.sw-status').textContent(),/2 lỗi/);
  } finally { await s.close(); }
});

test('quiz hint appears after 3 misses; touch pointer events draw too', async () => {
  const s = await open(hsk,{width:390,height:844,hasTouch:true}), p = s.page;
  try {
    await p.evaluate(() => openHanzi('十'));
    await p.getByRole('button',{name:'Tập viết'}).click();
    const panel = p.locator('.sw-panel[data-state=ready]'), board = panel.locator('.sw-board'); await board.waitFor();
    await panel.getByRole('button',{name:'Tự viết'}).click();
    const far = [[60,980],[200,960]];
    for (let i = 0; i < 2; i++) await draw(p,board,far);
    assert.equal(await board.locator('.sw-hint path').count(),0);
    await draw(p,board,far);
    assert.equal(await board.locator('.sw-hint path').count(),1);
    // Touch: dispatch pointer events with pointerType touch along stroke 1.
    const m = await medians(p,'zh','十');
    await board.evaluate(n => n.scrollIntoView({block:'center'})); // keep clear of the fixed mobile tab bar
    await board.evaluate((n,pts) => {
      const r = n.getBoundingClientRect(), ev = (type,[x,y]) => n.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:9,pointerType:'touch',isPrimary:true,clientX:r.left + x / 1024 * r.width,clientY:r.top + y / 1024 * r.height}));
      ev('pointerdown',pts[0]); for (let k = 1; k <= 20; k++) { const t = k / 20; ev('pointermove',[pts[0][0] + (pts.at(-1)[0] - pts[0][0]) * t,pts[0][1] + (pts.at(-1)[1] - pts[0][1]) * t]); } ev('pointerup',pts.at(-1));
    },m[0]);
    assert.deepEqual(await state(board),{mode:'quiz',stroke:1,mistakes:3,done:false});
    assert.equal(await board.locator('.sw-hint path').count(),0,'hint cleared by the correct stroke');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),true);
  } finally { await s.close(); }
});

test('HSK handwriting card: quiz on the board, 0 mistakes grades Nhớ and submits', async () => {
  const s = await open(hsk), p = s.page;
  try {
    await p.evaluate(() => runAction({page:'courses',params:{mode:'learn',course_id:'zh-handwriting'}}));
    const start = p.getByRole('button',{name:'Bắt đầu kiểm tra'});
    for (let i = 0; i < 8 && !(await start.count()); i++) { await p.getByRole('button',{name:'Lật thẻ'}).click(); await p.getByRole('button',{name:'Thẻ tiếp'}).click(); }
    await start.click();
    const panel = p.locator('.sw-panel[data-state=ready]'), board = panel.locator('.sw-board.sw-quiz'); await board.waitFor();
    assert.equal(await panel.getByRole('button',{name:'Tô theo'}).count(),0,'quiz only on the card');
    assert.equal(await p.locator('.write-reveal').count(),0,'character hidden while writing');
    const ch = await panel.getAttribute('data-char'), m = await medians(p,'zh',ch);
    for (const median of m) await draw(p,board,median);
    await p.locator('.write-result[data-answer=good]').waitFor();
    assert.equal(await p.locator('.write-reveal .zh-prompt').textContent(),ch);
    await p.getByRole('button',{name:'Tiếp tục (Nhớ)'}).click();
    await p.getByRole('heading',{name:'Chính xác'}).waitFor();
  } finally { await s.close(); }
});

test('kana page has a Tập viết mode; kanji detail has a Tập viết panel', async () => {
  const s = await open(jp), p = s.page;
  try {
    await p.evaluate(() => renderKana());
    await p.locator('.ja-modes button[data-mode=write]').click();
    const panel = p.locator('.zh-drill .sw-panel[data-state=ready]'); await panel.waitFor();
    const ch = await panel.getAttribute('data-char');
    assert.match(ch,/^[\u3041-\u3096]$/);
    await p.waitForFunction(() => document.querySelector('.zh-drill .sw-board').dataset.done === 'true');
    const m = await medians(p,'ja',ch), board = panel.locator('.sw-board');
    await panel.getByRole('button',{name:'Tô theo'}).click();
    for (const median of m) await draw(p,board,median);
    assert.equal((await state(board)).done,true);
    await p.getByRole('button',{name:'Chữ tiếp theo'}).click();
    await p.locator('.zh-drill .sw-panel[data-state=ready]').waitFor();
    await p.evaluate(() => openKanji('九'));
    await p.getByRole('button',{name:'Tập viết'}).click();
    await p.locator('.ja-kanji .sw-panel[data-state=ready] .sw-board').waitFor();
    assert.equal(await p.locator('.ja-kanji .sw-panel').getAttribute('data-char'),'九');
  } finally { await s.close(); }
});
