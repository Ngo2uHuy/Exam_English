// Chromium + in-process API mock: 3-language switcher, JLPT goal form, Japanese-only shell behaviour, ja.js helpers.
// The mock follows the J0 API contract (JAPANESE_PLAN.md 1.4) so the shell is verified without the Rust backend.
const {test,before,after} = require('node:test');
const {openPage,tabRoutes,menuLabels} = require('./nav-helper.cjs');
const assert = require('node:assert/strict');
const LEVELS = require('./fixtures/levels.json');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const BASE = 'http://mock.test', STATIC = path.resolve(__dirname,'..','static');
const TYPES = {'.js':'text/javascript','.css':'text/css','.html':'text/html'};
const LANGS = {toeic:'en',hsk:'zh',jlpt:'ja'};
let browser;
before(async () => { browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}); });
after(async () => { await browser?.close(); });

function makeState(profiles,speech = {en:true,zh:false,ja:false}) {
  const state = {active:Object.keys(profiles)[0],profiles,speech,calls:[]};
  state.row = exam => ({exam,lang:LANGS[exam],target:state.profiles[exam].target,exam_date:null,daily_minutes:state.profiles[exam].daily_minutes || 45,diagnostic_done:false});
  return state;
}
const toeic = {target:750}, hsk = {target:3}, jlpt = {target:4};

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
    if (api === '/me') return json({id:7,username:'ja_learner',display_name:'Ja Learner'});
    if (api === '/levels') return json(LEVELS);
    if (api === '/profile' && method === 'GET') return json(state.profiles[state.active] ? state.row(state.active) : null);
    if (api === '/profile' && method === 'PUT') {
      if (body.exam === 'jlpt' && !(Number.isInteger(body.target) && body.target >= 1 && body.target <= 5)) return json({error:'Mục tiêu JLPT là N1–N5'},400);
      state.profiles[body.exam] = {target:body.target,daily_minutes:body.daily_minutes}; state.active = body.exam; return json(state.row(body.exam));
    }
    if (api === '/profiles') return json({active:state.active,profiles:Object.keys(state.profiles).map(state.row)});
    if (api === '/profile/active') { if (!state.profiles[body.exam]) return json({error:'Chưa có hồ sơ'},404); state.active = body.exam; return json({ok:true}); }
    if (api === '/speech/status') return json({engine:'browser',langs:state.speech});
    if (api === '/speech') return json({url:'/audio/ja.wav'});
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
const switchTo = async (page,lang) => { await page.locator(`.lang-list [data-exam=${{en:'toeic',zh:'hsk',ja:'jlpt'}[lang]}]`).click(); await page.waitForFunction(l => document.body.dataset.lang === l,lang); };

test('switcher lists en/zh/ja, switching to Japanese posts jlpt, hides English-only/Viết/Nói pages and scopes GETs with ?exam=jlpt', async () => {
  const state = makeState({toeic:{...toeic},hsk:{...hsk},jlpt:{...jlpt}}), {context,page} = await open(state);
  try {
    assert.deepEqual(await page.locator('.lang-list button[data-exam]').allInnerTexts(),['EN · TOEIC 750','中 · HSK 3','日 · JLPT N4']);
    assert.equal(await page.locator('.lang-list button').nth(2).getAttribute('lang'),'ja');
    assert.equal(await page.locator('.lang-list button').nth(1).getAttribute('lang'),'zh-CN');
    assert.equal(await page.getByRole('button',{name:'+ Thêm ngôn ngữ'}).count(),1,'Korean has no profile yet');
    await switchTo(page,'ja');
    assert.deepEqual(state.calls.filter(c => c.api === '/profile/active').map(c => c.body),[{exam:'jlpt'}]);
    const jaPractice = await tabRoutes(page,'practice');
    for (const route of ['youtube','reading','writing','speaking']) assert.ok(!jaPractice.includes(route),route);
    assert.ok(jaPractice.includes('grammar'));
    assert.ok(!(await tabRoutes(page,'words')).includes('tones'));
    assert.deepEqual(await menuLabels(page),['Bài học & tài liệu','Mục tiêu & cài đặt','Đăng xuất']);
    assert.equal(await page.locator('.primary-nav button').count(),5);
    assert.equal(await page.locator('.nav-note').count(),0);
    assert.match(await page.locator('.badge').innerText(),/JLPT · Mục tiêu N4/);
    assert.equal(await page.locator('.lang-list [aria-pressed=true]').getAttribute('data-exam'),'jlpt');
    const after = state.calls.slice(state.calls.findIndex(c => c.api === '/profile/active'));
    for (const route of ['/dashboard']) assert.ok(after.some(c => c.api === route && c.search.includes('exam=jlpt')),`${route} sent ?exam=jlpt`);
    await page.evaluate(() => { location.hash = '#/youtube'; }); await page.reload(); await page.locator('main h1').waitFor();
    assert.equal(await page.evaluate(() => location.hash),'#/dashboard');
    await switchTo(page,'zh'); assert.ok((await tabRoutes(page,'words')).includes('tones'),'zh keeps its tone page');
    await switchTo(page,'en'); await tabRoutes(page,'practice'); await openPage(page,'youtube'); await page.getByRole('heading',{name:'Học qua YouTube'}).waitFor();
  } finally { await context.close(); }
});

test('add-language at 360px preselects the first missing language, JLPT form lists N5-N1 with the exam note and saves the target', async () => {
  const state = makeState({toeic:{...toeic},hsk:{...hsk}}), {context,page} = await open(state,{width:360,height:740});
  try {
    await page.locator('.lang-current').click();
    await page.getByRole('button',{name:'+ Thêm ngôn ngữ'}).click();
    await page.getByRole('heading',{name:'Đặt mục tiêu của bạn'}).waitFor();
    const form = page.locator('.profile-form'), exam = form.locator('select[name=exam]');
    assert.deepEqual(await exam.locator('option').allInnerTexts(),['TOEIC','IELTS Academic','HSK 3.0 (tiếng Trung)','JLPT (tiếng Nhật)','TOPIK (tiếng Hàn)']);
    await exam.selectOption('jlpt');
    const level = form.locator('select[name=jlpt_level]');
    assert.ok(await level.isVisible()); assert.ok(!(await form.locator('input[name=target]').isVisible())); assert.ok(!(await form.locator('select[name=hsk_level]').isVisible()));
    assert.deepEqual(await level.locator('option').allInnerTexts(),['N5','N4','N3','N2','N1']);
    assert.equal(await level.inputValue(),'4');
    assert.match(await form.locator('.jlpt-note').innerText(),/tháng 7[\s\S]*tháng 12[\s\S]*Nói\/Viết/);
    assert.ok(!(await form.locator('.hsk-note').isVisible()));
    assert.equal(await scrollsSideways(page),false);
    await level.selectOption('3'); await form.locator('input[name=daily_minutes]').fill('30');
    await form.getByRole('button',{name:'Lưu mục tiêu'}).click();
    await page.waitForFunction(() => document.body.dataset.lang === 'ja');
    const put = state.calls.find(c => c.method === 'PUT' && c.api === '/profile');
    assert.deepEqual({exam:put.body.exam,target:put.body.target,daily_minutes:put.body.daily_minutes},{exam:'jlpt',target:3,daily_minutes:30});
    assert.match(await page.locator('.lang-current').innerText(),/日 · JLPT N3/);
    assert.equal(await scrollsSideways(page),false);
    await openPage(page,'Mục tiêu của tôi');
    await page.locator('.profile-form select[name=exam]').selectOption('toeic');
    assert.equal(await page.locator('.profile-form input[name=target]').inputValue(),'750');
    await page.locator('.profile-form select[name=exam]').selectOption('jlpt');
    assert.equal(await page.locator('.profile-form select[name=jlpt_level]').inputValue(),'3','saved JLPT goal is reused');
  } finally { await context.close(); }
});

test('Japanese text gets lang="ja", the furigana mode defaults by level, P cycles it and the shortcut sheet shows the Japanese group only in ja', async () => {
  const state = makeState({jlpt:{target:3},toeic:{...toeic}}), {context,page} = await open(state);
  try {
    assert.equal(await page.evaluate(() => document.body.dataset.lang),'ja');
    assert.equal(await page.evaluate(() => document.body.dataset.jaFurigana),'over','N3 defaults to beyond-level furigana');
    await page.evaluate(() => { const p = document.createElement('p'); p.id = 'probe'; p.textContent = '今日は天気です'; document.querySelector('#view').append(p); const q = document.createElement('p'); q.id = 'zhonly'; q.lang = 'zh-CN'; q.textContent = '今天'; document.querySelector('#view').append(q); });
    await page.waitForFunction(() => document.querySelector('#probe').lang === 'ja');
    assert.equal(await page.evaluate(() => document.querySelector('#zhonly').lang),'zh-CN','existing lang kept');
    const button = page.locator('[data-kb=furigana]');
    assert.match(await button.innerText(),/chỉ chữ vượt cấp/);
    await page.locator('body').click({position:{x:5,y:5}});
    await page.keyboard.press('p'); assert.equal(await page.evaluate(() => document.body.dataset.jaFurigana),'off');
    await page.keyboard.press('p'); assert.equal(await page.evaluate(() => document.body.dataset.jaFurigana),'all');
    await page.keyboard.press('p'); assert.equal(await page.evaluate(() => document.body.dataset.jaFurigana),'over');
    assert.equal(await page.evaluate(() => localStorage.getItem('ep:ja:furigana:7')),'over');
    await page.keyboard.press('?');
    assert.match(await page.locator('.shortcut-dialog').innerText(),/Tiếng Nhật[\s\S]*furigana/);
    assert.doesNotMatch(await page.locator('.shortcut-dialog').innerText(),/Bật \/ tắt pinyin/);
    await page.keyboard.press('Escape');
    await switchTo(page,'en');
    await page.locator('body').click({position:{x:5,y:5}}); await page.keyboard.press('?');
    assert.doesNotMatch(await page.locator('.shortcut-dialog').innerText(),/furigana/);
  } finally { await context.close(); }
});

test('ruby rendering, kana conversion and furigana visibility modes', async () => {
  const state = makeState({jlpt:{...jlpt}}), {context,page} = await open(state);
  try {
    const out = await page.evaluate(() => {
      const J = EnglishPathJa, host = document.createElement('div'); document.querySelector('#view').append(host);
      const node = J.ruby('{漢字|かん|じ}を{今日|きょう}勉強する', {levels:{漢:3,字:3,今:5,日:5},target:4});
      host.append(node);
      const rubies = [...node.querySelectorAll('ruby')].map(r => ({base:r.firstChild.textContent,rt:r.querySelector('rt').textContent,known:!!r.dataset.known}));
      const vis = () => [...node.querySelectorAll('rt')].map(rt => getComputedStyle(rt).visibility);
      const res = {rubies,lang:node.lang,text:node.textContent.replace(/[()]/g,''),all:(J.setFurigana(host,'all'),vis())};
      res.over = (J.setFurigana(host,'over'),vis()); res.off = (J.setFurigana(host,'off'),vis());
      res.kana = ['ohayou','konnichiha','onna','gakkou','shinbun','toukyou','kyou','san',"kon'nichi"].map(t => J.toKana(t));
      res.kata = J.toKana('kohi-',{kata:true}); res.pass = J.toKana('かんじ'); res.hira = J.toHira('カタカナ');
      res.plain = J.plain('{漢字|かん|じ}を{今日|きょう}'); res.read = J.kana('{漢字|かん|じ}を{今日|きょう}');
      res.chunks = J.chunks('今日は{天気|てん|き}です。明日も晴れます！ありがとう', 10);
      res.next = [J.nextFurigana('all'),J.nextFurigana('over'),J.nextFurigana('off')];
      res.latin = [J.looksLatin('ohayou'),J.looksLatin('おはよう'),J.looksLatin('ab')];
      res.enter = (() => { let n = 0; const input = document.createElement('input'); J.onEnter(input,() => n++);
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true})); input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229}));
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'})); return n; })();
      return res;
    });
    assert.deepEqual(out.rubies,[{base:'漢',rt:'かん',known:false},{base:'字',rt:'じ',known:false},{base:'今日',rt:'きょう',known:true}]);
    assert.equal(out.lang,'ja'); assert.equal(out.text,'漢かん字じを今日きょう勉強する');
    assert.deepEqual(out.all,['visible','visible','visible']);
    assert.deepEqual(out.over,['visible','visible','hidden']);
    assert.deepEqual(out.off,['hidden','hidden','hidden']);
    assert.deepEqual(out.kana,['おはよう','こんにちは','おんな','がっこう','しんぶん','とうきょう','きょう','さん','こんにち']);
    assert.equal(out.kata,'コヒー'); assert.equal(out.pass,'かんじ'); assert.equal(out.hira,'かたかな');
    assert.equal(out.plain,'漢字を今日'); assert.equal(out.read,'かんじをきょう');
    assert.deepEqual(out.chunks,['今日は天気です。','明日も晴れます！','ありがとう']);
    assert.deepEqual(out.next,['over','off','all']); assert.deepEqual(out.latin,[true,false,false]); assert.equal(out.enter,1,'Enter ignored while composing / keyCode 229');
  } finally { await context.close(); }
});

const stubSpeech = page => page.evaluate(() => {
  const spoken = [];
  const voices = [{name:'Microsoft Ayumi - Japanese (Japan)',lang:'ja-JP'},{name:'Microsoft Ichiro - Japanese (Japan)',lang:'ja-JP'},{name:'Microsoft Zira',lang:'en-US'},{name:'Microsoft Huihui',lang:'zh-CN'}];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:() => voices,cancel() {},addEventListener() {},speak(u) { spoken.push({text:u.text,lang:u.lang,voice:u.voice?.name,rate:u.rate}); setTimeout(() => u.onend?.(),0); }}});
  window.__spoken = spoken; window.__audio = [];
  window.Audio = class { constructor(url) { this.url = url; window.__audio.push(url); } play() { setTimeout(() => this.onended?.(),0); return Promise.resolve(); } pause() {} };
});

test('speech uses the ja-JP browser voice by default; the server is used only when langs.ja === true', async () => {
  const state = makeState({jlpt:{...jlpt}}), {context,page} = await open(state);
  try {
    await stubSpeech(page);
    const result = await page.evaluate(() => EnglishPathJa.speak([{text:'{今日|きょう}は晴れです。明日も！',speaker:'a',gender:'female'},{text:'そうですね',speaker:'b',gender:'male'}],{rate:EnglishPathJa.rateFor(4)}));
    assert.deepEqual(result,{ok:true});
    const spoken = await page.evaluate(() => window.__spoken);
    assert.deepEqual(spoken.map(s => s.text),['今日は晴れです。明日も！','そうですね']);
    assert.ok(spoken.every(s => s.lang === 'ja-JP' && /Japanese/.test(s.voice) && s.rate === .9));
    assert.match(spoken[0].voice,/Ayumi/); assert.match(spoken[1].voice,/Ichiro/);
    assert.equal(state.calls.filter(c => c.api === '/speech').length,0);
    assert.deepEqual(await page.evaluate(() => [EnglishPathJa.rateFor(5),EnglishPathJa.rateFor(4),EnglishPathJa.rateFor(3),EnglishPathJa.hasVoice()]),[.85,.9,1,true]);
  } finally { await context.close(); }
  // The truthy string "true" must not switch on the server voice.
  const odd = makeState({jlpt:{...jlpt}},{en:true,zh:false,ja:'true'}), second = await open(odd);
  try {
    await stubSpeech(second.page);
    await second.page.evaluate(() => EnglishPathJa.speak([{text:'こんにちは'}],{}));
    assert.equal(odd.calls.filter(c => c.api === '/speech').length,0);
    assert.equal(await second.page.evaluate(() => window.__spoken.length),1);
  } finally { await second.context.close(); }
  const on = makeState({jlpt:{...jlpt}},{en:true,zh:false,ja:true}), third = await open(on);
  try {
    await stubSpeech(third.page);
    const res = await third.page.evaluate(() => EnglishPathJa.speak([{text:'{今日|きょう}は晴れです。',speaker:'a',gender:'female'},{text:'はい',speaker:'b',gender:'male'}],{rate:.9}));
    assert.deepEqual(res,{ok:true});
    const posts = on.calls.filter(c => c.api === '/speech');
    assert.deepEqual(posts.map(c => ({text:c.body.text,lang:c.body.lang,voice:c.body.voice_id})),[{text:'今日は晴れです。',lang:'ja',voice:'F1'},{text:'はい',lang:'ja',voice:'M1'}]);
    assert.equal(await third.page.evaluate(() => window.__spoken.length),0);
  } finally { await third.context.close(); }
});

test('without a ja voice the transcript is shown instead of failing silently', async () => {
  const state = makeState({jlpt:{...jlpt}}), {context,page} = await open(state);
  try {
    const result = await page.evaluate(() => {
      Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:() => [{name:'Zira',lang:'en-US'}],cancel() {},addEventListener() {}}});
      window.SpeechSynthesisUtterance = class {};
      return EnglishPathJa.speak([{text:'こんにちは'}],{});
    });
    assert.deepEqual(result,{ok:false,reason:'no-voice'});
  } finally { await context.close(); }
});

test('at 360px the Japanese shell does not scroll sideways, the menu lists three languages and the furigana button is tappable', async () => {
  const state = makeState({toeic:{...toeic},hsk:{...hsk},jlpt:{...jlpt}}), {context,page} = await open(state,{width:360,height:740});
  try {
    const current = page.locator('.lang-current'), list = page.locator('.lang-list');
    assert.ok(await current.isVisible()); assert.ok(!(await list.isVisible()));
    await current.click(); assert.equal(await list.locator('button[data-exam]').count(),3);
    for (const button of await list.locator('button').all()) { const b = await button.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 360 && b.height >= 40); }
    await list.locator('button').nth(2).click();
    await page.waitForFunction(() => document.body.dataset.lang === 'ja');
    assert.match(await current.innerText(),/日 · JLPT N4/);
    assert.equal(await scrollsSideways(page),false);
    const box = await page.locator('[data-kb=furigana]').boundingBox(); assert.ok(box.height >= 36 && box.x >= 0 && box.x + box.width <= 360);
    await page.evaluate(() => { const h = document.createElement('h2'); h.className = 'kanji-card'; h.textContent = '勉強'; document.querySelector('#view').append(h); });
    const size = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.kanji-card')).fontSize)); assert.ok(size >= 43 && size <= 96);
    assert.equal(await scrollsSideways(page),false);
    assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('.kanji-card')).fontFamily),/Yu Gothic|Noto Sans/);
  } finally { await context.close(); }
});
