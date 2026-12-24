// Opt-in latency benchmark (not part of `node --test`): PERF=1 node tests/perf.bench.cjs
// Release binary: cargo build --release --target-dir target/perf (or EXAM_ENGLISH_BINARY=...).
// PERF_RUNS (default 20), PERF_OUT=file.json to keep the numbers, PERF_BROWSER=1 for client timings
// (needs PLAYWRIGHT_MODULE / PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH), LOCAL_TTS=1 to time Supertonic.
if (!process.env.PERF) { console.log('perf bench skipped: set PERF=1'); process.exit(0); }
const fs = require('node:fs');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const root = path.resolve(__dirname,'..');
process.env.EXAM_ENGLISH_BINARY ||= path.join(root,'target','perf','release',process.platform === 'win32' ? 'exam_english.exe' : 'exam_english');
const {startServer} = require('./real-server.cjs');
const RUNS = Number(process.env.PERF_RUNS || 20), WARMUP = 2;
const stats = new Map(), problems = new Set();
let recording = false, dbRef;

function user(base) {
  let cookie = '';
  return {async call(name,url,method='GET',body,ok=[200,201]) {
    const t = performance.now();
    const r = await fetch(base+'/api'+url,{method,headers:{Cookie:cookie,'X-Exam-Request':'1',...(body === undefined ? {} : {'Content-Type':'application/json'})},body:body === undefined ? undefined : JSON.stringify(body)});
    const text = await r.text();
    const ms = performance.now()-t;
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    if (!ok.includes(r.status)) problems.add(`${name}: HTTP ${r.status} ${text.slice(0,160)}`);
    if (recording && name) { if (!stats.has(name)) stats.set(name,[]); stats.get(name).push(ms); }
    try { return text ? JSON.parse(text) : null; } catch { return null; }
  },get cookie() { return cookie; }};
}
const pick = q => q.choices?.[0]?.label ?? q.choices?.[0] ?? q.options?.[0]?.label ?? q.options?.[0] ?? 'A';
const answersOf = item => Object.fromEntries((item?.questions || []).map(q => [q.id,String(pick(q))]));
const ESSAY = 'Dear Ms Taylor, thank you for your email about the training session next week. I am writing to confirm that our team will attend on Tuesday morning. However, two colleagues have a client meeting at ten, so could we start at nine instead? In addition, we would appreciate it if you could send the agenda in advance, because it would help us prepare relevant questions. Finally, please let me know whether lunch will be provided or whether we should make our own arrangements. I look forward to hearing from you. Best regards, Minh';
const ZH_ESSAY = '我每天早上七点起床，然后去公园跑步。跑步以后我觉得很舒服。吃完早饭，我坐地铁去公司上班。虽然工作很忙，但是我很喜欢我的同事。晚上我常常跟朋友一起吃饭，有时候也去看电影。周末我喜欢在家看书，或者去图书馆学习汉语。';

async function practice(u,tag,exam,sections,extra={}) {
  for (const s of sections) {
    const a = await u.call(`practice start ${tag} ${s.skill}/${s.section}`,'/practice','POST',{exam,skill:s.skill,section:s.section,...extra});
    if (!a?.attempt_id) continue;
    await u.call(`practice get ${tag}`,`/practice/${a.attempt_id}`);
    await u.call(`practice submit ${tag} ${s.skill}`,`/practice/${a.attempt_id}/submit`,'POST',{answers:answersOf(a.item),evidence:Object.fromEntries((a.item.questions||[]).map(q => [q.id,'evidence']))});
    const line = a.item.audio_script?.[0]?.text;
    if (line) await u.call(`dictation ${tag}`,'/dictation','POST',{item_id:a.item.id,line_index:0,text:line.slice(0,-1)});
  }
}
async function grammar(u,tag,body) {
  let st = await u.call(`grammar start ${tag}`,'/grammar/sessions','POST',body);
  for (let i = 0; i < 3 && st?.question; i++) {
    const q = st.question, answer = q.choices?.length ? q.choices[0] : q.tokens?.length ? q.tokens.map((_,i) => i) : 'x';
    const r = await u.call(`grammar answer ${tag}`,`/grammar/sessions/${st.id}/answer`,'POST',{turn:st.turn,answer});
    st = r?.next;
  }
}
async function course(u,tag,body) {
  const s = await u.call(`course start ${tag}`,'/course-sessions','POST',body,body.mode === 'review' ? [200,201,400] : [200,201]);
  if (!s?.id) return;
  for (let i = 0; i < 4; i++) {
    const st = await u.call(`course get ${tag}`,`/course-sessions/${s.id}`);
    const q = st?.question; if (!q) break;
    const opt = q.options?.[0];
    await u.call(`course answer ${tag}`,`/course-sessions/${s.id}/answer`,'POST',{turn:st.turn,answer:String(opt?.id ?? opt?.text ?? opt ?? q.term ?? 'x')});
  }
}
async function mock(u,tag,body) {
  const t = await u.call(`mock start ${tag}`,'/tests','POST',body);
  if (!t?.attempt_id) return;
  const answers = Object.fromEntries((t.items || []).map(it => [it.id,answersOf(it)]));
  await u.call(`mock draft ${tag}`,`/tests/${t.attempt_id}/draft`,'PUT',{answers});
  await u.call(`mock get ${tag}`,`/tests/${t.attempt_id}`);
  await u.call(`mock submit ${tag}`,`/tests/${t.attempt_id}/submit`,'POST',{answers});
}
async function study(u,tag,query) {
  const list = await u.call(`study list ${tag}`,`/study?${query}`);
  const item = list?.items?.find(i => i.id.startsWith('extensive-')) || list?.items?.[0];
  if (!item) return;
  const s = await u.call(`study open ${tag}`,'/study','POST',{item_id:item.id,mode:'extensive'});
  if (s?.id) dbRef.prepare('UPDATE study_sessions SET started_at=started_at-120 WHERE id=?').run(s.id);
  if (s?.id) await u.call(`study finish ${tag}`,`/study/${s.id}/finish`,'POST',{seconds:120});
}
async function nav(u,tag,lang) {
  for (const [n,url] of [['dashboard','/dashboard'],['roadmap','/roadmap'],['calendar','/roadmap/calendar'],['reports','/reports/summary'],['courses',`/courses?lang=${lang}`],['srs status',`/srs/status?lang=${lang}`],['grammar hub',`/grammar?lang=${lang}`],['tests history',`/tests?exam=${{en:'toeic',zh:'hsk',ja:'jlpt'}[lang]}`],['me','/me']])
    await u.call(`nav ${n} ${tag}`,url);
}
async function production(u,tag,exam,skill,text,firstPerSection=true) {
  const tasks = (await u.call(null,`/tasks?exam=${exam}&skill=${skill}`))?.tasks || [];
  const seen = new Set();
  for (const t of tasks) {
    if (firstPerSection && seen.has(t.section)) continue; seen.add(t.section);
    const body = skill === 'speaking' ? {task_id:t.id,text:typeof text === 'function' ? text(t) : text,duration_sec:40} : {task_id:t.id,text:typeof text === 'function' ? text(t) : text};
    await u.call(`submit ${tag} ${skill}/${t.section}`,'/submissions','POST',body,[200,201,400]);
  }
}
function sectionsOf(cat,skills,n=2) {
  const out = [];
  for (const skill of skills) out.push(...(cat?.sections || []).filter(s => s.skill === skill && s.practice && s.items > 0).slice(0,n));
  return out;
}

async function setup(base,db) {
  dbRef = db;
  const en = user(base), zh = user(base), ja = user(base);
  for (const [u,name,exam,target] of [[en,'perf_en','toeic',750],[zh,'perf_zh','hsk',3],[ja,'perf_ja','jlpt',5]]) {
    await u.call(null,'/auth/register','POST',{username:name,password:'test-password-123'});
    await u.call(null,'/profile','PUT',{exam,target,daily_minutes:45});
    await u.call(null,'/roadmap','POST',{weeks:8});
  }
  // Personal FSRS parameters, so zh courses take the personalised scheduling path.
  const p = [0.3,1.2931,2.3065,8.2956,6.4133,0.8334,3.0194,0.001,1.8722,0.1666,0.796,1.4835,0.0614,0.2629,1.6483,0.6014,1.8729,0.5425,0.0912,0.0658,0.1542];
  db.prepare("INSERT INTO srs_params(user_id,lang,params_json,review_count,trained_at) SELECT id,'zh',?,0,unixepoch() FROM users WHERE username='perf_zh'").run(JSON.stringify(p));
  const cat = {en:await en.call(null,'/catalog?exam=toeic'),zh:await zh.call(null,'/catalog?exam=hsk'),ja:await ja.call(null,'/catalog?exam=jlpt')};
  const firstLesson = async (u,lang) => { const c = await u.call(null,`/courses?lang=${lang}`); const d = await u.call(null,'/courses/'+encodeURIComponent(c.courses[0].course.id)); const ids = d.lessons.map(l => l.lesson.id); let i = 0; return {get id() { return ids[i++ % ids.length]; }}; };
  const lessons = {en:await firstLesson(en,'en'),zh:await firstLesson(zh,'zh'),ja:await firstLesson(ja,'ja')};
  return {en,zh,ja,cat,lessons};
}

async function round(ctx) {
  const {en,zh,ja,cat,lessons} = ctx;
  // Listening / reading
  await practice(en,'en',      'toeic',sectionsOf(cat.en,['listening','reading']));
  await practice(zh,'zh',      'hsk',  sectionsOf(cat.zh,['listening','reading']));
  await practice(ja,'ja',      'jlpt', sectionsOf(cat.ja,['listening','reading']));
  await study(en,'en','exam=toeic&skill=reading&level=2');
  await study(zh,'zh','exam=hsk&skill=reading&hsk_level=1');
  await study(ja,'ja','exam=jlpt&skill=reading');
  await zh.call('zh lookup','/zh/lookup?q='+encodeURIComponent('我们明天一起去图书馆学习汉语吧'));
  await zh.call('zh words q','/zh/words?q='+encodeURIComponent('xuexi'));
  await zh.call('zh words list','/zh/words?level=3&limit=50');
  await ja.call('ja lookup','/ja/lookup?q='+encodeURIComponent('明日は友だちと図書館で日本語を勉強します'));
  await ja.call('ja words q','/ja/words?q='+encodeURIComponent('taberu'));
  await ja.call('ja words list','/ja/words?level=5&limit=50');
  // Writing / speaking / translation (offline grading)
  await production(en,'en','toeic','writing',ESSAY);
  await production(en,'en','toeic','speaking',t => t.data || t.prompt || ESSAY);
  await production(zh,'zh','hsk','writing',ZH_ESSAY);
  await production(zh,'zh','hsk','speaking',t => t.prompt || ZH_ESSAY);
  await grammar(en,'en',{mode:'mix'});
  await grammar(zh,'zh',{mode:'mix',lang:'zh'});
  await grammar(ja,'ja',{mode:'mix',lang:'ja'});
  await course(en,'en',{mode:'learn',lesson_id:lessons.en.id});
  await course(zh,'zh (personal FSRS)',{mode:'learn',lesson_id:lessons.zh.id});
  await course(ja,'ja',{mode:'learn',lesson_id:lessons.ja.id});
  await course(zh,'zh review',{mode:'review',lang:'zh'});
  const tone = await zh.call('tones drill','/zh/tones?mode=listen');
  if (tone?.word) await zh.call('tones answer','/zh/tones/answer','POST',{word_id:tone.word.word_id,mode:'listen',answer:'43'});
  const kana = await ja.call('kana drill','/ja/kana?mode=read');
  const k = kana?.item ?? kana?.items?.[0]?.item ?? kana?.items?.[0] ?? 'あ';
  await ja.call('kana answer','/ja/kana/answer','POST',{item:typeof k === 'string' ? k : 'あ',mode:'read',answer:'a'});
  // Mocks
  await mock(en,'toeic mini',{exam:'toeic',skill:'general',mode:'mini'});
  await mock(zh,'hsk3 full',{exam:'hsk',skill:'general',mode:'full'});
  await mock(ja,'jlpt n5 full',{exam:'jlpt',skill:'general',mode:'full'});
  // Navigation data
  await nav(en,'en','en'); await nav(zh,'zh','zh'); await nav(ja,'ja','ja');
  // "Học ngay": resume today's run (built in the warm-up round), read it, and a Dừng that only records taps.
  for (const [u,tag] of [[en,'en'],[zh,'zh'],[ja,'ja']]) {
    const run = await u.call(`session today ${tag}`,'/session/today','POST',{});
    await u.call(`session get ${tag}`,'/session');
    if (run?.id) await u.call(`session next (pause) ${tag}`,`/session/${run.id}/next`,'POST',{step:run.step,outcome:'pause',nav_taps:1});
  }
  // Speech: local TTS off by default, the browser voice is used.
  await en.call('speech (tts off)','/speech','POST',{text:'Please check the meeting time.'},[200,503]);
}

// Multiplies every per-user table so the navigation queries see a long history (~2^n×).
function grow(db,times) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('users','sessions') AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
  for (let i = 0; i < times; i++) for (const t of tables) {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all();
    if (!cols.some(c => c.name === 'user_id')) continue;
    const keep = cols.filter(c => !(c.pk === 1 && /INT/i.test(c.type) && cols.filter(x => x.pk).length === 1)).map(c => `"${c.name}"`).join(',');
    db.exec(`INSERT OR IGNORE INTO ${t}(${keep}) SELECT ${keep} FROM ${t}`);
  }
  // ~60 days of course reviews per learned word, so course answers pass the FSRS re-training threshold.
  const days = JSON.stringify(Array.from({length:60},(_,i) => i+1));
  db.prepare(`INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at,lang)
    SELECT r.user_id,r.word_id||'#'||k.value,r.session_id,1+(k.value%4),r.elapsed_ms,r.reviewed_at-k.value*86400,r.lang
    FROM course_reviews r,json_each(?) k`).run(days);
  return Object.fromEntries(['attempts','answers','course_reviews','course_cards','submissions','study_sessions','grammar_progress'].map(t => [t,db.prepare(`SELECT count(*) n FROM ${t}`).get().n]));
}

function q(a,p) { const s = [...a].sort((x,y) => x-y); return s[Math.min(s.length-1,Math.ceil(p*s.length)-1)]; }
function table(title) {
  const rows = [...stats].map(([k,v]) => ({k,n:v.length,p50:q(v,.5),p95:q(v,.95),max:Math.max(...v)}));
  console.log(`\n## ${title}\n${'endpoint'.padEnd(46)}    n    p50    p95    max (ms)`);
  for (const r of rows) console.log(`${r.k.padEnd(46)} ${String(r.n).padStart(4)} ${r.p50.toFixed(1).padStart(6)} ${r.p95.toFixed(1).padStart(6)} ${r.max.toFixed(1).padStart(6)}${r.p95 >= 1000 ? '  >=1s' : r.p95 >= 300 ? '  >=300ms' : ''}`);
  return rows;
}

// Click → first frame showing the feedback, timed inside the page (no Playwright polling delay).
const clickTimed = (page,label,kind) => page.evaluate(([label,kind]) => new Promise(resolve => {
  const done = () => kind === 'practice' ? [...document.querySelectorAll('.card.hero')].some(h => h.textContent.includes('Hoàn thành bài luyện')) : document.querySelector('main h1')?.textContent.includes('Phản hồi bài làm');
  const t = performance.now(), ob = new MutationObserver(() => { if (done()) { ob.disconnect(); requestAnimationFrame(() => setTimeout(() => resolve(performance.now()-t))); } });
  ob.observe(document.body,{subtree:true,childList:true,characterData:true});
  [...document.querySelectorAll('#view button')].find(b => b.textContent.trim() === label).click();
}),[label,kind]);

async function browserBench(server,ctx) {
  const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
  const out = {};
  const add = (k,ms) => (out[k] ||= []).push(ms);
  try {
    for (const [lang,u,exam,sec] of [['en',ctx.en,'toeic',sectionsOf(ctx.cat.en,['listening'],1)[0]],['zh',ctx.zh,'hsk',sectionsOf(ctx.cat.zh,['listening'],1)[0]],['ja',ctx.ja,'jlpt',sectionsOf(ctx.cat.ja,['listening'],1)[0]]]) {
      const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
      await context.addCookies([{name:'ee_session',value:u.cookie.split('=')[1],url:server.base}]);
      const page = await context.newPage(); page.setDefaultTimeout(30000);
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        await page.goto(server.base); await page.locator('main h1').first().waitFor();
        add(`${lang} cold load → first page`,performance.now()-t);
        for (const r of ['dashboard','roadmap','practice','courses','grammar','tests','reports','writing','speaking','study',...(lang === 'zh' ? ['tones','vocab'] : lang === 'ja' ? ['kana','kanji','vocab'] : ['vocab','srs'])]) {
          const ms = await page.evaluate(async r => { const t = performance.now(); await navigate(r); await new Promise(f => requestAnimationFrame(() => setTimeout(f))); return performance.now()-t; },r);
          add(`${lang} route ${r}`,ms);
        }
        await page.evaluate(async b => { renderAttempt(await api('/practice','POST',b)); },{exam,mode:'drill',skill:sec.skill,section:sec.section});
        const btn = page.getByRole('button',{name:'Nộp bài & xem lời giải'});
        await btn.waitFor();
        add(`${lang} practice Nộp → feedback`,await clickTimed(page,'Nộp bài & xem lời giải','practice'));
        const mockBody = {en:{exam:'toeic',skill:'general',mode:'mini'},zh:{exam:'hsk',skill:'general',mode:'full'},ja:{exam:'jlpt',skill:'general',mode:'full'}}[lang];
        const ms = await page.evaluate(async b => { const t = performance.now(); const d = await api('/tests','POST',b); await renderTest(d); await new Promise(f => requestAnimationFrame(() => setTimeout(f))); return [performance.now()-t,d.attempt_id]; },mockBody);
        add(`${lang} mock start + render`,ms[0]);
        await u.call(null,`/tests/${ms[1]}/submit`,'POST',{answers:{}});
        // JLPT has no writing tasks.
        if (lang !== 'ja') {
          await page.evaluate(async () => { await navigate('writing'); });
          await page.getByRole('button',{name:'Mở đề'}).first().click();
          const area = page.locator('#view form textarea:visible').last();
          await area.waitFor();
          {
            await area.fill(lang === 'zh' ? '我每天早上七点起床，然后去公园跑步。' : lang === 'ja' ? '毎朝七時に起きます。' : ESSAY);
            for (const c of await page.locator('#view form input[type=checkbox][required]').all()) await c.check();
            const sub = page.getByRole('button',{name:'Nộp & nhận phản hồi offline'});
            await sub.waitFor();
            add(`${lang} writing Nộp → feedback`,await clickTimed(page,'Nộp & nhận phản hồi offline','writing'));
          }
        }
      }
      await context.close();
    }
  } finally { await browser.close(); }
  console.log(`\n## Client (Chromium, 4× CPU throttle, 390×844)\n${'step'.padEnd(46)}    n    p50    p95    max (ms)`);
  const rows = Object.entries(out).map(([k,v]) => ({k,n:v.length,p50:q(v,.5),p95:q(v,.95),max:Math.max(...v)}));
  for (const r of rows) console.log(`${r.k.padEnd(46)} ${String(r.n).padStart(4)} ${r.p50.toFixed(1).padStart(6)} ${r.p95.toFixed(1).padStart(6)} ${r.max.toFixed(1).padStart(6)}${r.p95 >= 1000 ? '  >=1s' : ''}`);
  return rows;
}

// PERF_ONLY=synth: a copy of content/ grown to PERF_SYNTH_WORDS (default 45 000) course words with
// synthetic HSK 7–9 and English words (LEVELS_PLAN.md §4.8), timing start-up, /courses, lookup and grading.
function synthContent() {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'exam-english-synth-'));
  fs.cpSync(path.join(root,'content'),dir,{recursive:true});
  const total = Number(process.env.PERF_SYNTH_WORDS || 45000);
  let have = 0;
  (function count(d) { for (const e of fs.readdirSync(d,{withFileTypes:true})) { const p = path.join(d,e.name); if (e.isDirectory()) count(p); else if (e.name.endsWith('.json')) have += (JSON.parse(fs.readFileSync(p,'utf8')).course_words || []).length; } })(dir);
  const extra = Math.max(0,total - have), zhN = Math.min(11000,Math.floor(extra / 2)), enN = extra - zhN;
  const course = (id,lang) => ({id,slug:id,title:id,goal:'perf',description:'synthetic',order:900,lang});
  const lessons = (cid,n) => Array.from({length:Math.ceil(n / 25)},(_,i) => ({id:`${cid}-l${i}`,course_id:cid,title:`L${i}`,subtitle:'',emoji:'',image_url:null,order:i}));
  // Two-character terms from the CJK block: unique, Han only, outside HSK 1–3 lists in practice.
  const han = i => String.fromCodePoint(0x4e00 + 400 + Math.floor(i / 160)) + String.fromCodePoint(0x6000 + (i % 160));
  const zh = Array.from({length:zhN},(_,i) => ({id:`zh:${han(i)}:syn${i}`,lesson_id:`perf-zh-l${Math.floor(i / 25)}`,term:han(i),meaning_vi:`nghĩa ${i}`,image_url:null,
    zh:{pinyin:`syn${i}`,hsk:7,pos:['n'],status:'draft'},src:{meaning_vi:'ai'}}));
  const en = Array.from({length:enN},(_,i) => ({id:`perf-en-${i}`,lesson_id:`perf-en-l${Math.floor(i / 25)}`,term:`synthword${i}`,meaning_vi:`nghĩa ${i}`,example_en:`The synthword${i} is here.`,example_vi:'Câu ví dụ.',image_url:null}));
  fs.writeFileSync(path.join(dir,'zh','perf-synthetic.json'),JSON.stringify({courses:[course('perf-zh','zh')],course_lessons:lessons('perf-zh',zhN),course_words:zh}));
  fs.writeFileSync(path.join(dir,'perf-synthetic-en.json'),JSON.stringify({courses:[course('perf-en','en')],course_lessons:lessons('perf-en',enN),course_words:en}));
  return {dir,words:have + zhN + enN};
}

async function synthBench() {
  const {dir,words} = synthContent();
  try {
    const t = performance.now();
    const server = await startServer({env:{CONTENT_DIR:dir}});
    const startMs = performance.now() - t;
    try {
      const ctx = await setup(server.base,server.db);
      recording = true;
      await ctx.zh.call('synth first: zh lookup','/zh/lookup?q='+encodeURIComponent('学习'));
      await ctx.zh.call('synth first: zh courses','/courses?lang=zh');
      for (let i = 0; i < Math.max(3,RUNS / 4); i++) await round(ctx);
      recording = false;
      console.log(`\n${words} course words: start-up (load + validate + first response) ${startMs.toFixed(0)} ms`);
      return {words,start_ms:startMs,rounds:table(`Server, ${words} course words`)};
    } finally { await server.stop(); stats.clear(); }
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}

async function ttsBench(server) {
  const u = user(server.base);
  await u.call(null,'/auth/register','POST',{username:'perf_tts',password:'test-password-123'});
  const st = await u.call(null,'/speech/status');
  if (!st?.available && !st?.en) { console.log('\nLocal TTS not available: skipped'); return; }
  const line = i => `Sentence number ${i}: please check the meeting time before you leave the office today.`;
  await u.call('tts en first (engine start)','/speech','POST',{text:'Warm up.'},[200]);
  for (let i = 0; i < 8; i++) await u.call('tts en uncached (1 sentence)','/speech','POST',{text:line(i)},[200]);
  for (let i = 0; i < 3; i++) await u.call('tts en uncached (4 sentences)','/speech','POST',{text:[1,2,3,4].map(k => line(100*i+k)).join(' ')},[200]);
  for (let i = 0; i < 8; i++) {
    const r = await u.call('tts en cached','/speech','POST',{text:line(i)},[200]);
    if (r?.url) await u.call('tts audio GET',r.url.replace(/^\/api/,''));
  }
  if (st?.langs?.ja) for (let i = 0; i < 5; i++) await u.call('tts ja uncached','/speech','POST',{text:`今日は${i+1}時に駅で会いましょう。`,lang:'ja'},[200]);
}

(async () => {
  const report = {};
  if (process.env.PERF_ONLY === 'synth') {
    report.synth = await synthBench();
    if (problems.size) console.log('\nUnexpected statuses:\n'+[...problems].slice(0,40).join('\n'));
    if (process.env.PERF_OUT) fs.writeFileSync(process.env.PERF_OUT,JSON.stringify(report,null,1));
    return;
  }
  const server = await startServer({localTts:process.env.LOCAL_TTS === '1'});
  try {
    const ctx = await setup(server.base,server.db);
    if (process.env.PERF_ONLY !== 'tts') {
    // First request after start (cold caches) for the heaviest reads.
    recording = true;
    await ctx.zh.call('first: zh lookup','/zh/lookup?q='+encodeURIComponent('学习'));
    await ctx.ja.call('first: ja lookup','/ja/lookup?q='+encodeURIComponent('勉強'));
    await ctx.ja.call('first: ja words','/ja/words?q=taberu');
    recording = false;
    for (let i = 0; i < WARMUP; i++) await round(ctx);
    recording = true;
    for (let i = 0; i < RUNS; i++) await round(ctx);
    report.fresh = table(`Server, ${RUNS} runs (fresh learners)`);
    stats.clear(); recording = false;
    const sizes = grow(server.db,6);
    recording = true;
    for (let i = 0; i < Math.max(5,RUNS/2); i++) await round(ctx);
    report.heavy = table(`Server, long history ${JSON.stringify(sizes)}`);
    recording = false; stats.clear();
    }
    if (process.env.LOCAL_TTS === '1') { recording = true; await ttsBench(server); report.tts = table('Local TTS'); recording = false; stats.clear(); }
    if (process.env.PERF_BROWSER) report.client = await browserBench(server,ctx);
    // Keeps the grown database for EXPLAIN QUERY PLAN / query timing.
    if (process.env.PERF_KEEP_DB) { server.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); fs.copyFileSync(path.join(server.dir,'test.sqlite'),process.env.PERF_KEEP_DB); }
  } finally { await server.stop(); }
  if (problems.size) console.log('\nUnexpected statuses:\n'+[...problems].slice(0,40).join('\n'));
  if (process.env.PERF_OUT) fs.writeFileSync(process.env.PERF_OUT,JSON.stringify(report,null,1));
})().catch(e => { console.error(e); process.exit(1); });
