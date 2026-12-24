// Chromium + in-process API mock: language switcher, HSK goal form, English-only nav, ?exam= on scoped GETs, zh.js helpers.
// The mock follows the Đợt 0 API contract (CHINESE_PLAN.md 1.2) so the shell can be verified without the Rust backend.
const {test,before,after} = require('node:test');
const {openPage,tabRoutes,menuLabels} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const LEVELS = require('./fixtures/levels.json');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const BASE = 'http://mock.test', STATIC = path.resolve(__dirname,'..','static');
const TYPES = {'.js':'text/javascript','.css':'text/css','.html':'text/html'};
let browser;
before(async () => { browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}); });
after(async () => { await browser?.close(); });

function makeState(profiles) {
  const state = {active:Object.keys(profiles)[0],profiles,calls:[]};
  state.row = exam => ({exam,lang:exam === 'hsk' ? 'zh' : 'en',target:state.profiles[exam].target,exam_date:null,daily_minutes:state.profiles[exam].daily_minutes || 45,diagnostic_done:false});
  return state;
}
const toeic = {target:750}, hsk = {target:3};

async function open(state,{width = 1280,height = 900} = {}) {
  const context = await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
  await context.route(`${BASE}/**`,async route => {
    const request = route.request(), url = new URL(request.url()), json = (body,status = 200) => route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if (!url.pathname.startsWith('/api/')) {
      const file = path.join(STATIC,url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
      if (!file.startsWith(STATIC) || !fs.existsSync(file)) return route.fulfill({status:404,body:''});
      return route.fulfill({status:200,contentType:TYPES[path.extname(file)] || 'application/octet-stream',body:fs.readFileSync(file)});
    }
    const api = url.pathname.slice(4), method = request.method(), body = request.postData() ? JSON.parse(request.postData()) : null;
    state.calls.push({method,api,search:url.search,body});
    if (api === '/me') return json({id:1,username:'zh_learner',display_name:'Zh Learner'});
    if (api === '/levels') return json(LEVELS);
    if (api === '/profile' && method === 'GET') return json(state.profiles[state.active] ? state.row(state.active) : null);
    if (api === '/profile' && method === 'PUT') { state.profiles[body.exam] = {target:body.target,daily_minutes:body.daily_minutes}; state.active = body.exam; return json(state.row(body.exam)); }
    if (api === '/profiles') return json({active:state.active,profiles:Object.keys(state.profiles).map(state.row)});
    if (api === '/profile/active') { if (!state.profiles[body.exam]) return json({error:'Chưa có hồ sơ'},404); state.active = body.exam; return json({ok:true}); }
    if (api === '/speech/status') return json({engine:'browser',langs:{en:true,zh:!!state.zhServer}});
    if (api === '/timer/today') return json({seconds:0});
    if (api === '/timer/heartbeat') return json({seconds:0});
    if (api === '/progress') return json({attempts:0,total:0,correct:0,history:[]});
    if (api === '/dashboard') return json({plan:{roadmap:null,phase:'Khởi động',tasks:[]},streak:0,srs_due:0,errors_due:0,weak_tags:[],activity:[],profile:{},courses:null});
    if (api === '/study') return json({items:[]});
    return json({});
  });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.goto(BASE + '/'); await page.locator('main h1').waitFor();
  return {context,page};
}
const nav = page => page.locator('.sidebar nav');
const scrollsSideways = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

test('switcher lists both profiles and switching posts the exam, reloads data with ?exam= and hides English-only pages', async () => {
  const state = makeState({toeic:{...toeic},hsk:{...hsk}}), {context,page} = await open(state);
  try {
    assert.equal(await page.evaluate(() => document.body.dataset.lang),'en');
    const items = page.locator('.lang-list button[data-exam]');
    assert.deepEqual(await items.allInnerTexts(),['EN · TOEIC 750','中 · HSK 3']);
    await tabRoutes(page,'practice'); await openPage(page,'youtube'); await page.getByRole('heading',{name:'Học qua YouTube'}).waitFor();
    await openPage(page,'dashboard'); await page.locator('main h1').waitFor();
    await items.nth(1).click();
    await page.waitForFunction(() => document.body.dataset.lang === 'zh');
    assert.deepEqual(state.calls.filter(c => c.api === '/profile/active').map(c => c.body),[{exam:'hsk'}]);
    await page.waitForTimeout(400);
    const zhTabs = await tabRoutes(page,'practice');
    for (const route of ['youtube','reading']) assert.ok(!zhTabs.includes(route),route);
    for (const route of ['writing','grammar']) assert.ok(zhTabs.includes(route),route);
    assert.deepEqual(await menuLabels(page),['Bài học & tài liệu','Mục tiêu & cài đặt','Đăng xuất']);
    assert.equal(await page.locator('.primary-nav button').count(),5);
    assert.equal(await page.locator('.nav-note').count(),0);
    assert.equal(await page.locator('.lang-list [aria-pressed=true]').getAttribute('data-exam'),'hsk');
    const after = state.calls.slice(state.calls.findIndex(c => c.api === '/profile/active'));
    for (const route of ['/dashboard']) assert.ok(after.some(c => c.api === route && c.search.includes('exam=hsk')),`${route} sent ?exam=hsk`);
    // English-only route falls back to the dashboard while studying Chinese.
    await page.evaluate(() => { location.hash = '#/youtube'; }); await page.reload(); await page.locator('main h1').waitFor();
    assert.equal(await page.evaluate(() => location.hash),'#/dashboard');
    await page.locator('.lang-list button').first().click();
    await page.waitForFunction(() => document.body.dataset.lang === 'en');
    await tabRoutes(page,'practice'); await openPage(page,'youtube'); await page.getByRole('heading',{name:'Học qua YouTube'}).waitFor();
    assert.ok(state.calls.some(c => c.api === '/dashboard' && c.search.includes('exam=toeic')));
  } finally { await context.close(); }
});

test('g then n focuses the language switcher and the shortcut sheet lists Chinese keys only in Chinese mode', async () => {
  const state = makeState({toeic:{...toeic},hsk:{...hsk}}), {context,page} = await open(state);
  try {
    await page.keyboard.press('g'); await page.keyboard.press('n');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.lang-list') !== null && document.activeElement.getAttribute('aria-pressed')),'true');
    await page.keyboard.press('Escape');
    await page.locator('.lang-list button').nth(1).click(); await page.waitForFunction(() => document.body.dataset.lang === 'zh');
    await page.locator('body').click({position:{x:5,y:5}}); await page.keyboard.press('?');
    assert.match(await page.locator('.shortcut-dialog').innerText(),/Bật \/ tắt pinyin/);
    await page.keyboard.press('Escape');
    await page.locator('.lang-list button').first().click(); await page.waitForFunction(() => document.body.dataset.lang === 'en');
    await page.locator('body').click({position:{x:5,y:5}}); await page.keyboard.press('?');
    assert.doesNotMatch(await page.locator('.shortcut-dialog').innerText(),/Bật \/ tắt pinyin/);
  } finally { await context.close(); }
});

test('at 360px the switcher collapses to one compact button with a menu and the page does not scroll sideways', async () => {
  const state = makeState({toeic:{...toeic},hsk:{...hsk}}), {context,page} = await open(state,{width:360,height:740});
  try {
    const current = page.locator('.lang-current'), list = page.locator('.lang-list');
    assert.ok(await current.isVisible()); assert.ok(!(await list.isVisible()));
    assert.match(await current.innerText(),/EN · TOEIC 750/);
    assert.equal(await scrollsSideways(page),false);
    const box = await current.boundingBox(); assert.ok(box.width <= 200 && box.height >= 36 && box.x >= 0 && box.x + box.width <= 360);
    await current.click();
    assert.ok(await list.isVisible()); assert.equal(await current.getAttribute('aria-expanded'),'true');
    for (const button of await list.locator('button').all()) { const b = await button.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 360 && b.height >= 40); }
    await list.locator('button').nth(1).click();
    await page.waitForFunction(() => document.body.dataset.lang === 'zh');
    assert.ok(!(await list.isVisible()), 'menu closes after choosing');
    assert.match(await current.innerText(),/中 · HSK 3/);
    assert.equal(await scrollsSideways(page),false);
    // Clicking outside closes the menu.
    await current.click(); assert.ok(await list.isVisible());
    await page.mouse.click(5,400); assert.ok(!(await list.isVisible()));
  } finally { await context.close(); }
});

test('add-language opens the goal form with HSK preselected, a level 1-9 list and the HSKK / 7-9 note', async () => {
  const state = makeState({toeic:{...toeic}}), {context,page} = await open(state,{width:360,height:740});
  try {
    await page.locator('.lang-current').click();
    await page.getByRole('button',{name:'+ Thêm ngôn ngữ'}).click();
    await page.getByRole('heading',{name:'Đặt mục tiêu của bạn'}).waitFor();
    const form = page.locator('.profile-form');
    assert.equal(await form.locator('select[name=exam]').inputValue(),'hsk');
    const level = form.locator('select[name=hsk_level]');
    assert.ok(await level.isVisible()); assert.ok(!(await form.locator('input[name=target]').isVisible()));
    assert.deepEqual(await level.locator('option').allInnerTexts(),['HSK 1','HSK 2','HSK 3','HSK 4','HSK 5','HSK 6','HSK 7 · Đề chung 7–9','HSK 8 · Đề chung 7–9','HSK 9 · Đề chung 7–9']);
    assert.match(await form.locator('.hsk-note').innerText(),/7–9[\s\S]*HSKK/);
    assert.equal(await scrollsSideways(page),false);
    await level.selectOption('5'); await form.locator('input[name=daily_minutes]').fill('30');
    await form.getByRole('button',{name:'Lưu mục tiêu'}).click();
    await page.waitForFunction(() => document.body.dataset.lang === 'zh');
    const put = state.calls.find(c => c.method === 'PUT' && c.api === '/profile');
    assert.deepEqual({exam:put.body.exam,target:put.body.target,daily_minutes:put.body.daily_minutes},{exam:'hsk',target:5,daily_minutes:30});
    assert.match(await page.locator('.lang-current').innerText(),/中 · HSK 5/);
    // Switching the exam select back to TOEIC restores the numeric goal field.
    await openPage(page,'Mục tiêu của tôi');
    await page.locator('.profile-form select[name=exam]').selectOption('toeic');
    assert.equal(await page.locator('.profile-form input[name=target]').inputValue(),'750');
    // Bounds, milestone chips and the CEFR hint come from /api/levels (LEVELS_PLAN.md §4.2).
    const target = page.locator('.profile-form input[name=target]'), chips = page.locator('.profile-form .target-milestones .chip'), hint = page.locator('.profile-form .target-cefr');
    assert.deepEqual([await target.getAttribute('min'),await target.getAttribute('max'),await target.getAttribute('step')],['250','990','5']);
    assert.deepEqual(await chips.allInnerTexts(),['250','400','550','650','785','860','945','990']);
    assert.equal(await hint.innerText(),'≈ B1 (CEFR)');
    await chips.filter({hasText:'400'}).click();
    assert.equal(await target.inputValue(),'400');
    assert.equal(await chips.filter({hasText:'400'}).getAttribute('aria-pressed'),'true');
    assert.match(await hint.innerText(),/A2 \(CEFR\) · lộ trình bắt đầu bằng giai đoạn Khởi động/);
    await page.locator('.profile-form select[name=exam]').selectOption('ielts');
    assert.deepEqual(await chips.allInnerTexts(),['3.5','4.5','5.5','6.5','7.0','8.0','9.0']);
    await target.fill('3');
    assert.match(await hint.innerText(),/^Dưới B1 \(CEFR\)/);
    await page.locator('.profile-form select[name=exam]').selectOption('hsk');
    assert.ok(!(await page.locator('.profile-form .target-hints').isVisible()));
  } finally { await context.close(); }
});

test('zh.js: character counting, IME guard, pinyin tone marks, chunking, ruby, no-voice fallback', async () => {
  const state = makeState({hsk:{...hsk}}), {context,page} = await open(state);
  try {
    const result = await page.evaluate(async () => {
      const z = window.EnglishPathZh, out = {};
      out.count = [z.countChars('你好, world 世界!'),z.countChars('')];
      out.composing = [z.composing({isComposing:true}),z.composing({keyCode:229}),z.composing({key:'Enter',keyCode:13,isComposing:false})];
      out.tones = ['ma3','hao3','lv4','nu:e4','liu2','gui4','de5','zhong1'].map(z.toneMark);
      out.upper = ['NI3','Ai4','LV4','Ou1'].map(z.toneMark);
      out.numbered = z.numberedToMarks('ni3 hao3 ma5');
      out.latin = [z.looksLatin('nihao'),z.looksLatin('你好'),z.looksLatin('你好abc')];
      out.chunks = z.chunks('你好。'.repeat(3) + '很'.repeat(230));
      const node = z.ruby([['你','ni3'],['好','hao3'],['！','']]);
      out.ruby = {lang:node.lang,rt:[...node.querySelectorAll('rt')].map(n => n.textContent),text:[...node.childNodes].map(n => n.nodeType === 3 ? n.textContent : n.firstChild.textContent).join('')};
      // Enter inside a composition must not reach the handler; a plain Enter must.
      const field = document.createElement('input'); document.body.append(field);
      let hits = 0; z.onEnter(field,() => { hits++; });
      field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true}));
      field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229}));
      field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
      out.hits = hits;
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:() => [{lang:'zh-HK',name:'Cantonese'},{lang:'en-US',name:'English'}],cancel() {}},configurable:true});
      out.noVoice = await z.speak([{text:'你好'}]);
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:() => [{lang:'zh-HK',name:'x'},{lang:'zh-CN',name:'Xiaoxiao'},{lang:'zh-TW',name:'y'}],cancel() {}},configurable:true});
      out.voices = z.voices().map(v => v.lang);
      return out;
    });
    assert.deepEqual(result.count,[4,0]);
    assert.deepEqual(result.composing,[true,true,false]);
    assert.deepEqual(result.tones,['mǎ','hǎo','lǜ','nüè','liú','guì','de','zhōng']);
    assert.deepEqual(result.upper,['NǏ','Ài','LǛ','Ōu'],'capitals keep their tone');
    assert.equal(result.numbered,'nǐ hǎo ma');
    assert.deepEqual(result.latin,[true,false,false]);
    assert.ok(result.chunks.length >= 3 && result.chunks.every(c => [...c].length <= 100),'chunks are at most 100 characters');
    assert.deepEqual(result.ruby,{lang:'zh-CN',rt:['nǐ','hǎo'],text:'你好！'});
    assert.equal(result.hits,1);
    assert.deepEqual(result.noVoice,{ok:false,reason:'no-voice'});
    assert.deepEqual(result.voices,['zh-CN']);
  } finally { await context.close(); }
});

test('Chinese text is tagged lang=zh-CN', async () => {
  const state = makeState({hsk:{...hsk}}), {context,page} = await open(state);
  try {
    await page.waitForFunction(() => document.body.dataset.lang === 'zh');
    await page.evaluate(() => { const p = document.createElement('p'); p.id = 'probe'; p.textContent = '你好，世界'; document.querySelector('#view').append(p); });
    await page.waitForFunction(() => document.querySelector('#probe')?.lang === 'zh-CN');
    const family = await page.evaluate(() => getComputedStyle(document.querySelector('#probe')).fontFamily);
    assert.match(family,/Microsoft YaHei|PingFang SC|Noto Sans CJK SC/);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#probe')).letterSpacing),'normal');
    assert.equal(await page.evaluate(() => document.querySelector('h1').lang),'');
  } finally { await context.close(); }
});

test('zh.canSpeak: the local server voice counts when the browser has no zh-CN voice', async () => {
  for (const zhServer of [false,true]) {
    const state = {...makeState({hsk:{...hsk}}),zhServer}, {context,page} = await open(state);
    try {
      const out = await page.evaluate(async () => {
        Object.defineProperty(window,'speechSynthesis',{value:{getVoices:() => [{lang:'en-US',name:'English'}],cancel() {},addEventListener() {}},configurable:true});
        return [await window.EnglishPathZh.ready(),await window.EnglishPathZh.canSpeak()];
      });
      assert.deepEqual(out,[false,zhServer]);
    } finally { await context.close(); }
  }
});
