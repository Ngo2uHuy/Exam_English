// Chromium + in-process API mock: 4-language switcher, TOPIK goal form (1–6, PBT/IBT), Korean shell at 360px, ko.js speech.
// The mock follows the K0 API contract (KOREAN_PLAN.md 1.4) so the shell is verified without the Rust backend.
const {test,before,after} = require('node:test');
const {tabRoutes,menuLabels} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const LEVELS = require('./fixtures/levels.json');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const BASE = 'http://mock.test', STATIC = path.resolve(__dirname,'..','static');
const TYPES = {'.js':'text/javascript','.css':'text/css','.html':'text/html'};
const LANGS = {toeic:'en',hsk:'zh',jlpt:'ja',topik:'ko'};
let browser;
before(async () => { browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}); });
after(async () => { await browser?.close(); });

function makeState(profiles,speech = {en:true,zh:false,ja:false,ko:false}) {
  const state = {active:Object.keys(profiles)[0],profiles,speech,calls:[]};
  state.row = exam => ({exam,lang:LANGS[exam],target:state.profiles[exam].target,exam_date:null,daily_minutes:state.profiles[exam].daily_minutes || 45,diagnostic_done:false});
  return state;
}
const toeic = {target:750}, hsk = {target:3}, jlpt = {target:4}, topik = {target:2};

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
    if (api === '/me') return json({id:9,username:'ko_learner',display_name:'Ko Learner'});
    if (api === '/levels') return json(LEVELS);
    if (api === '/profile' && method === 'GET') return json(state.profiles[state.active] ? state.row(state.active) : null);
    if (api === '/profile' && method === 'PUT') {
      if (body.exam === 'topik' && !(Number.isInteger(body.target) && body.target >= 1 && body.target <= 6)) return json({error:'Mục tiêu TOPIK là cấp 1–6'},400);
      state.profiles[body.exam] = {target:body.target,daily_minutes:body.daily_minutes}; state.active = body.exam; return json(state.row(body.exam));
    }
    if (api === '/profiles') return json({active:state.active,profiles:Object.keys(state.profiles).map(state.row)});
    if (api === '/profile/active') { if (!state.profiles[body.exam]) return json({error:'Chưa có hồ sơ'},404); state.active = body.exam; return json({ok:true}); }
    if (api === '/speech/status') return json({engine:'browser',langs:state.speech});
    if (api === '/speech') return json({url:'/audio/ko.wav'});
    if (api === '/timer/today' || api === '/timer/heartbeat') return json({seconds:0});
    if (api === '/progress') return json({attempts:0,total:0,correct:0,history:[]});
    if (api === '/dashboard') return json({plan:{roadmap:null,phase:'Khởi động',tasks:[]},streak:0,srs_due:0,errors_due:0,weak_tags:[],activity:[],profile:{},courses:null});
    if (api === '/study') return json({items:[]});
    return json({});
  });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.goto(BASE + '/'); await page.locator('main h1').waitFor();
  return {context,page};
}
const scrollsSideways = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

test('at 360px the add-language flow offers TOPIK 1–6 with PBT/IBT, saves the target and the Korean shell fits', async () => {
  const state = makeState({toeic:{...toeic},hsk:{...hsk},jlpt:{...jlpt}}), {context,page} = await open(state,{width:360,height:740});
  try {
    await page.locator('.lang-current').click();
    await page.getByRole('button',{name:'+ Thêm ngôn ngữ'}).click();
    await page.getByRole('heading',{name:'Đặt mục tiêu của bạn'}).waitFor();
    const form = page.locator('.profile-form'), exam = form.locator('select[name=exam]');
    assert.equal(await exam.inputValue(),'topik','the only missing language is preselected');
    assert.deepEqual(await exam.locator('option').allInnerTexts(),['TOEIC','IELTS Academic','HSK 3.0 (tiếng Trung)','JLPT (tiếng Nhật)','TOPIK (tiếng Hàn)']);
    const level = form.locator('select[name=topik_level]'), format = form.locator('select[name=topik_format]');
    assert.ok(await level.isVisible() && await format.isVisible());
    assert.ok(!(await form.locator('input[name=target]').isVisible()) && !(await form.locator('select[name=jlpt_level]').isVisible()));
    assert.deepEqual(await level.locator('option').allInnerTexts(),['Cấp 1 · TOPIK I','Cấp 2 · TOPIK I','Cấp 3 · TOPIK II','Cấp 4 · TOPIK II','Cấp 5 · TOPIK II','Cấp 6 · TOPIK II']);
    assert.deepEqual(await format.locator('option').evaluateAll(o => o.map(x => x.value)),['pbt','ibt']);
    assert.equal(await format.inputValue(),'pbt');
    assert.match(await form.locator('.topik-note').innerText(),/1–2: TOPIK I[\s\S]*3–6: TOPIK II/);
    assert.equal(await scrollsSideways(page),false);
    await level.selectOption('6'); await format.selectOption('ibt'); await form.locator('input[name=daily_minutes]').fill('30');
    await form.getByRole('button',{name:'Lưu mục tiêu'}).click();
    await page.waitForFunction(() => document.body.dataset.lang === 'ko');
    const put = state.calls.find(c => c.method === 'PUT' && c.api === '/profile');
    assert.deepEqual(put.body.exam + ':' + put.body.target,'topik:6');
    assert.equal(await page.evaluate(() => localStorage.getItem('ep:ko:format:9')),'ibt');
    assert.match(await page.locator('.lang-current').innerText(),/한 · TOPIK cấp 6/);
    assert.match(await page.locator('.badge').innerText(),/TOPIK · Mục tiêu cấp 6/);
    assert.equal(await scrollsSideways(page),false);
    await page.locator('.lang-current').click();
    const list = page.locator('.lang-list');
    assert.deepEqual(await list.locator('button[data-exam]').allInnerTexts(),['EN · TOEIC 750','中 · HSK 3','日 · JLPT N4','한 · TOPIK cấp 6']);
    assert.equal(await list.locator('[data-exam=topik]').getAttribute('lang'),'ko');
    assert.equal(await page.getByRole('button',{name:'+ Thêm ngôn ngữ'}).count(),0,'all four languages have profiles');
    for (const button of await list.locator('button').all()) { const b = await button.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 360 && b.height >= 40); }
    await page.locator('.lang-current').click();
    // An invalid target is refused by the server with the plan's message.
    const err = await page.evaluate(async () => (await fetch('/api/profile',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({exam:'topik',target:7,daily_minutes:30})})).json());
    assert.equal(err.error,'Mục tiêu TOPIK là cấp 1–6');
  } finally { await context.close(); }
});

test('Korean shell hides English-only, Viết/Nói and other-script pages, scopes GETs with ?exam=topik and marks Hangul lang="ko"', async () => {
  const state = makeState({toeic:{...toeic},jlpt:{...jlpt},topik:{...topik}}), {context,page} = await open(state);
  try {
    await page.locator('.lang-list [data-exam=topik]').click();
    await page.waitForFunction(() => document.body.dataset.lang === 'ko');
    assert.deepEqual(state.calls.filter(c => c.api === '/profile/active').map(c => c.body),[{exam:'topik'}]);
    const practice = await tabRoutes(page,'practice');
    for (const route of ['youtube','reading','writing','speaking']) assert.ok(!practice.includes(route),route);
    assert.ok(practice.includes('grammar'));
    const words = await tabRoutes(page,'words');
    for (const route of ['tones','kana','kanji']) assert.ok(!words.includes(route),route);
    assert.deepEqual(await menuLabels(page),['Bài học & tài liệu','Mục tiêu & cài đặt','Đăng xuất']);
    const after = state.calls.slice(state.calls.findIndex(c => c.api === '/profile/active'));
    assert.ok(after.some(c => c.api === '/dashboard' && c.search.includes('exam=topik')),'/dashboard sent ?exam=topik');
    for (const hash of ['#/kana','#/tones','#/youtube','#/writing']) {
      await page.evaluate(h => { location.hash = h; },hash); await page.reload(); await page.locator('main h1').waitFor();
      assert.equal(await page.evaluate(() => location.hash),'#/dashboard',hash);
    }
    await page.evaluate(() => { const p = document.createElement('p'); p.className = 'passage'; p.textContent = '학교에 가요.'; document.querySelector('#view').append(p); });
    await page.waitForFunction(() => document.querySelector('#view .passage')?.lang === 'ko');
    assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('#view .passage')).fontFamily),/Malgun Gothic|Noto Sans/);
    assert.equal(await page.evaluate(() => document.title),'English Path · Luyện TOEIC, IELTS, HSK, JLPT & TOPIK');
    await page.locator('.lang-list [data-exam=jlpt]').click();
    await page.waitForFunction(() => document.body.dataset.lang === 'ja');
    assert.ok((await tabRoutes(page,'words')).includes('kana'),'ja keeps its kana page');
  } finally { await context.close(); }
});

const stubSpeech = page => page.evaluate(() => {
  const spoken = [];
  const voices = [{name:'Microsoft SunHi - Korean (Korea)',lang:'ko-KR'},{name:'Microsoft InJoon - Korean (Korea)',lang:'ko-KR'},{name:'Microsoft Zira',lang:'en-US'},{name:'Microsoft Ayumi',lang:'ja-JP'}];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:() => voices,cancel() {},addEventListener() {},speak(u) { spoken.push({text:u.text,lang:u.lang,voice:u.voice?.name,rate:u.rate}); setTimeout(() => u.onend?.(),0); }}});
  window.__spoken = spoken; window.__audio = [];
  window.Audio = class { constructor(url) { this.url = url; window.__audio.push(url); } play() { setTimeout(() => this.onended?.(),0); return Promise.resolve(); } pause() {} };
});

test('EnglishPathKo.speak uses the ko-KR browser voice by default and the server only when langs.ko === true', async () => {
  const state = makeState({topik:{...topik}}), {context,page} = await open(state);
  try {
    await stubSpeech(page);
    const result = await page.evaluate(() => EnglishPathKo.speak([{text:'가방이 있어요?',speaker:'여자',gender:'female'},{text:'네, 있어요.',speaker:'남자',gender:'male'}],{rate:EnglishPathKo.rateFor(2)}));
    assert.deepEqual(result,{ok:true});
    const spoken = await page.evaluate(() => window.__spoken);
    assert.deepEqual(spoken.map(s => s.text),['가방이 있어요?','네, 있어요.']);
    assert.ok(spoken.every(s => s.lang === 'ko-KR' && /Korean/.test(s.voice) && s.rate === .85));
    assert.match(spoken[0].voice,/SunHi/); assert.match(spoken[1].voice,/InJoon/);
    assert.equal(state.calls.filter(c => c.api === '/speech').length,0);
    assert.deepEqual(await page.evaluate(() => [EnglishPathKo.hasHangul('학교'),EnglishPathKo.hasHangul('school'),typeof EnglishPathKo.composing]),[true,false,'function']);
  } finally { await context.close(); }
  const on = makeState({topik:{...topik}},{en:true,zh:false,ja:false,ko:true}), second = await open(on);
  try {
    await stubSpeech(second.page);
    assert.deepEqual(await second.page.evaluate(() => EnglishPathKo.speak([{text:'안녕하세요.',speaker:'a',gender:'female'}],{})),{ok:true});
    assert.deepEqual(on.calls.filter(c => c.api === '/speech').map(c => [c.body.lang,c.body.text,c.body.voice_id]),[['ko','안녕하세요.','F1']]);
    assert.equal(await second.page.evaluate(() => window.__spoken.length),0);
  } finally { await second.context.close(); }
  const none = makeState({topik:{...topik}}), third = await open(none);
  try {
    const res = await third.page.evaluate(() => {
      Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:() => [{name:'Zira',lang:'en-US'}],cancel() {},addEventListener() {}}});
      window.SpeechSynthesisUtterance = class {};
      return EnglishPathKo.speak([{text:'안녕하세요'}],{});
    });
    assert.deepEqual(res,{ok:false,reason:'no-voice'});
  } finally { await third.context.close(); }
});

test('the service worker shell and API cache cover ko', () => {
  const sw = fs.readFileSync(path.join(STATIC,'sw.js'),'utf8'), html = fs.readFileSync(path.join(STATIC,'index.html'),'utf8');
  assert.ok(sw.includes("'/ko.js'"));
  const cacheable = new RegExp(sw.match(/const API_CACHEABLE = (\/.*\/);/)[1].slice(1,-1));
  assert.ok(cacheable.test('/api/ko/levels') && cacheable.test('/api/ja/levels') && !cacheable.test('/api/kox/levels'));
  assert.ok(html.indexOf('/ko.js') > html.indexOf('/cjk.js') && html.indexOf('/ko.js') < html.indexOf('/app.js'));
});
