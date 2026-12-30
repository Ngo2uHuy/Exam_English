'use strict';

const root = document.querySelector('#root');
const notice = document.querySelector('#notice');
let noticeTimer, user, profile, page = 'dashboard';
let cleanups = [];
let pendingSave = null;
let speechEpoch = 0;
let speechAudio = null, speechCancel = null;
let fieldId = 0;
let experience = null, experienceUserId = null, speechRelease = null;
const platform = globalThis.EnglishPathPlatform;
// Primary navigation (same five items for every language). Pages are routed through PAGES, not through the nav, so hiding a nav entry never breaks a deep link.
const NAV = [['today','Hôm nay','◉'],['words','Từ vựng','Aa'],['practice','Luyện tập','✎'],['exam','Thi thử','▣'],['progress','Tiến độ','▤']];
const NAV_HOME = {today:'dashboard',words:'courses',practice:'practice',exam:'tests',progress:'reports'};
// Every routable page key -> the primary item highlighted for it ('menu' = secondary ≡ menu, no primary highlighted).
const PAGES = {dashboard:'today',roadmap:'today',courses:'words',srs:'words',vocab:'words',kanji:'words',kana:'words',hangul:'words',tones:'words',practice:'practice',learn:'practice',relations:'practice',writing:'practice',speaking:'practice',grammar:'practice',errors:'practice',study:'practice',reading:'practice',youtube:'practice',sounds:'practice',tests:'exam',reports:'progress',lessons:'menu',topics:'menu',resources:'menu',profile:'menu'};
const MENU_ITEMS = [['Thư viện',[['lessons','Bài học & tài liệu'],['topics','Chủ đề',['en']]]],['Mục tiêu & cài đặt',[['profile','Mục tiêu & cài đặt']]]];
// Tabs of a primary item for a language: {route (hash path), label, match(page,hash)}. 'progress' keeps the tabs reports.js renders itself.
function navTabs(id,lang = langOf()) {
  const t = (route,label,pages,match) => ({route,label,match:match || (pg => pages.includes(pg))});
  const notebook = h => /^#\/courses\/notebook/.test(h);
  const all = {
    today:[t('dashboard','Hôm nay',['dashboard']),t('roadmap','Lộ trình',['roadmap'])],
    words:[t('courses','Học & ôn',[],(pg,h) => ['courses','srs'].includes(pg) && !notebook(h)),
      ...(lang === 'zh' ? [t('vocab','Từ HSK & Chữ Hán',['vocab']),t('tones','Thanh điệu',['tones'])] : lang === 'ja' ? [t('vocab','Từ JLPT',['vocab']),t('kanji','Kanji',['kanji']),t('kana','Kana',['kana'])] : lang === 'ko' ? [t('vocab','Từ TOPIK',['vocab']),t('hangul','Hangul',['hangul'])] : [t('vocab','Sổ từ vựng',['vocab'])]),
      t('courses/notebook','Sổ tay',[],(pg,h) => pg === 'courses' && notebook(h))],
    practice:[t('practice','Nghe–Đọc',['practice']),...(lang === 'ja' || lang === 'ko' ? [] : [t('writing','Viết',['writing']),t('speaking','Nói',['speaking'])]),t('grammar','Ngữ pháp',['grammar']),t('errors','Sổ lỗi sai',['errors']),t('study','Mở rộng',['study','reading','youtube'])]};
  return all[id] || [];
}
// Mở rộng is one primary tab with sub-sections: graded extensive reading (all languages), plus news/books and YouTube for English.
function extendTabs(active) {
  const items = [['study','Bài đọc/nghe theo cấp'],...(langOf() === 'en' ? [['reading','Tin tức & sách'],['youtube','YouTube']] : [])];
  if (items.length < 2) return null;
  const bar = el('nav',undefined,'tabs ext-tabs'); bar.setAttribute('aria-label','Mở rộng');
  for (const [route,label] of items) { const link = el('a',label,'tab'); link.href = `#/${route}`; link.dataset.ext = route; if (route === active) { link.setAttribute('aria-current','page'); link.classList.add('active'); } bar.append(link); }
  return bar;
}
const activeTab = (id,tabs = navTabs(id)) => tabs.find(tab => tab.match(page,location.hash)) || null;
// Tab strip of a primary item as links, so each tab is a deep-linkable #/route; `active` defaults to the tab matching the current page/hash.
function tabsNode(id,active = activeTab(id)) {
  const tabs = navTabs(id); if (tabs.length < 2) return null;
  const bar = el('nav',undefined,'tabs nav-tabs'); bar.setAttribute('aria-label','Mục con');
  for (const tab of tabs) {
    const link = el('a',tab.label,'tab'); link.href = `#/${tab.route}`; link.dataset.route = tab.route;
    if (tab.route === active?.route) { link.setAttribute('aria-current','page'); link.classList.add('active'); }
    bar.append(link);
  }
  return bar;
}
const zh = globalThis.EnglishPathZh, ja = globalThis.EnglishPathJa, ko = globalThis.EnglishPathKo, studyFlow = globalThis.EnglishPathSession;
// Language is derived from the active exam profile (HSK -> zh). Pages below only exist for English content in v1.
let profiles = null, profilePreselect = null;
const langOf = (p = profile) => p?.lang === 'ko' || p?.exam === 'topik' ? 'ko' : p?.lang === 'ja' || p?.exam === 'jlpt' ? 'ja' : p?.lang === 'zh' || p?.exam === 'hsk' ? 'zh' : 'en';
const isZh = (p = profile) => langOf(p) === 'zh';
const isJa = (p = profile) => langOf(p) === 'ja';
const isKo = (p = profile) => langOf(p) === 'ko';
const LANG_TAGS = {en:'en-US',zh:'zh-CN',ja:'ja-JP',ko:'ko-KR'};
const voiceTag = () => LANG_TAGS[langOf()];
// lang attribute for inputs that take CJK text; English keeps the browser default.
const cjkTag = p => ({zh:'zh-CN',ja:'ja',ko:'ko'})[langOf(p)];
const enOnlyPages = new Set(['reading','topics','youtube','grammar','sounds']);
const zhOnlyPages = new Set(['tones']);
const jaOnlyPages = new Set(['kana','kanji']);
const koOnlyPages = new Set(['hangul']);
// Japanese v1 has no Viết/Nói and no English-only pages.
// Grammar topics are filtered by lang on the server, so the game is shared with Chinese and Japanese.
const jaHiddenPages = new Set([...[...enOnlyPages].filter(id => id !== 'grammar'),'tones','writing','speaking',...koOnlyPages]);
// Korean: TOPIK I has no Viết and TOPIK Speaking is a separate exam; TOPIK II writing comes with its tasks.
const koHiddenPages = new Set([...[...enOnlyPages].filter(id => id !== 'grammar'),...zhOnlyPages,...jaOnlyPages,'writing','speaking']);
const zhHiddenPages = new Set([...[...enOnlyPages].filter(id => id !== 'grammar'),...jaOnlyPages,...koOnlyPages]), enHiddenPages = new Set([...zhOnlyPages,...jaOnlyPages,...koOnlyPages]);
const hiddenPages = () => ({zh:zhHiddenPages,ja:jaHiddenPages,ko:koHiddenPages,en:enHiddenPages})[langOf()];
const targetText = p => p.exam === 'hsk' || p.exam === 'topik' ? `cấp ${p.target}` : p.exam === 'jlpt' ? `N${p.target}` : p.target;
const LANG_MARK = {en:'EN',zh:'中',ja:'日',ko:'한'}, EXAM_NAME = {hsk:'HSK',jlpt:'JLPT',topik:'TOPIK'};
const examLabel = p => `${LANG_MARK[langOf(p)]} · ${EXAM_NAME[p.exam] || p.exam.toUpperCase()} ${p.exam === 'jlpt' ? 'N' : p.exam === 'topik' ? 'cấp ' : ''}${p.target}`;
// PBT/IBT is stored with the TOPIK roadmap (availability.topik_format); this keeps the choice made in the goal form until then.
const koFormatKey = () => `ep:ko:format:${user?.id ?? 0}`;
const koFormat = () => { try { return localStorage.getItem(koFormatKey()) === 'ibt' ? 'ibt' : 'pbt'; } catch { return 'pbt'; } };
// GET endpoints whose data depends on the exam; the service worker keys its cache on the URL, so ?exam= must always be sent.
const EXAM_SCOPED = /^\/(dashboard|progress|plan|roadmap(\/calendar)?|reports\/(summary|weekly)|courses(\/[^?]*)?|course-lessons\/[^?]*|grammar|submissions(\/\d+)?|srs|errors)(\?|$)/;
const skillNames = {listening:'Nghe',reading:'Đọc',writing:'Viết',speaking:'Nói',general:'Nghe + Đọc'};
const SKILL_CHOICES = [
  ['listening','Nghe','🎧','Nghe đoạn ngắn và hiểu từng câu.'],
  ['speaking','Nói','🎙','Nghe mẫu, tập nói và luyện phát âm.'],
  ['reading','Đọc','📖','Đọc câu ngắn, hiểu ý và xem lời giải.'],
  ['writing','Viết','✍','Tập viết từng câu, xem hướng dẫn và sửa lại.']
];

// Study stopwatch: counts only while the tab is visible and the learner is active; all spans use Date.now deltas.
const studyTimer = (() => {
  const IDLE_MS = 300000, BEAT_MS = 30000;
  let running = false, paused = false, tick = null, beat = null, last = 0, activity = 0;
  let session = 0, unsent = 0, base = 0, widget = null;
  const listeners = new Set();
  const seen = () => { activity = Date.now(); };
  const playing = () => [...document.querySelectorAll('audio,video')].some(m => !m.paused && !m.ended) || !!window.speechSynthesis?.speaking || (page === 'youtube' && !!document.querySelector('.yt-player'));
  const active = () => !paused && !document.hidden && (Date.now() - activity < IDLE_MS || playing());
  const total = () => Math.floor((base * 1000 + unsent) / 1000);
  function draw() {
    if (widget) {
      widget.querySelector('.study-session').textContent = `Phiên ${clock(Math.floor(session / 1000))}`;
      widget.querySelector('.study-today').textContent = `Hôm nay ${Math.floor(total() / 60)} phút`;
      widget.dataset.state = paused ? 'paused' : active() ? 'running' : 'idle';
      const toggle = widget.querySelector('button');
      if (toggle) toggle.textContent = paused ? 'Tiếp tục học' : 'Tạm dừng học';
    }
    for (const fn of listeners) fn(total());
  }
  function step() {
    const now = Date.now(), delta = now - last; last = now;
    // A sleeping laptop wakes with a huge delta; never count more than a few seconds per step.
    if (active()) { const add = Math.min(delta, 5000); session += add; unsent += add; }
    draw();
  }
  async function send(keepalive = false) {
    const seconds = Math.floor(unsent / 1000);
    // Heartbeats are never queued: skipped time stays in `unsent` and is sent once the network is back.
    if (!user || seconds < 1 || platform?.connectivity.isOffline()) return;
    unsent -= seconds * 1000;
    try {
      const response = await fetch('/api/timer/heartbeat', {method:'POST',credentials:'same-origin',keepalive,headers:{'Content-Type':'application/json','X-Exam-Request':'1'},body:JSON.stringify({seconds,page})});
      if (response.ok) { const data = await response.json(); base = data.seconds; unsent = Math.max(0,unsent); }
      else if (response.status !== 401) unsent += seconds * 1000;
    } catch { unsent += seconds * 1000; }
  }
  const onHide = () => { if (document.hidden) { step(); send(true); } else { last = Date.now(); seen(); } };
  const onPageHide = () => { step(); send(true); };
  const events = ['mousemove','keydown','touchstart','scroll','click'];
  return {
    start() {
      if (running) return;
      running = true; paused = false; session = 0; unsent = 0; last = Date.now(); seen();
      api('/timer/today').then(data => { base = data.seconds; draw(); }).catch(() => {});
      for (const name of events) window.addEventListener(name,seen,{passive:true,capture:true});
      document.addEventListener('visibilitychange',onHide); window.addEventListener('pagehide',onPageHide);
      tick = setInterval(step,1000); beat = setInterval(() => send(),BEAT_MS);
    },
    stop() {
      if (!running) return;
      running = false; clearInterval(tick); clearInterval(beat); widget = null; listeners.clear();
      for (const name of events) window.removeEventListener(name,seen,true);
      document.removeEventListener('visibilitychange',onHide); window.removeEventListener('pagehide',onPageHide);
    },
    bind(node) {
      widget = node;
      const toggle = button('Tạm dừng học',() => { step(); paused = !paused; last = Date.now(); draw(); },true);
      toggle.classList.add('ghost','small'); toggle.title = 'Tạm dừng / tiếp tục đồng hồ học'; toggle.disabled = false; node.append(toggle); draw();
    },
    async flush() { step(); await send(); },
    watch(fn) { listeners.add(fn); fn(total()); return () => listeners.delete(fn); },
    set today(seconds) { base = seconds; draw(); },
  };
})();

// M5 (EFFECTIVENESS_PLAN.md §3): taps and ms from signing in to the first question on screen, once per app open.
const firstQuestion = (() => {
  let t0 = 0, taps = 0, sent = true;
  document.addEventListener('click',() => { taps++; },{capture:true,passive:true});
  return {
    start() { t0 = performance.now(); taps = 0; sent = false; },
    shown() {
      if (sent || !user) return;
      sent = true;
      api('/metrics/event','POST',{kind:'ttfq',page,ms:Math.round(performance.now() - t0),taps}).catch(() => {});
    },
  };
})();

function cleanupView() {
  experience?.beginNavigation();
  for (const cleanup of cleanups.splice(0)) cleanup();
  delete document.body.dataset.kbMode;
  stopAudio();
}

// Each page is addressable as #/page[/id]; go() records it without re-rendering, popstate re-renders it.
function go(path) { if (location.hash !== path) history.pushState(null,'',path); }
const slug = id => encodeURIComponent(id);
async function applyRoute() {
  if (!location.hash) history.replaceState(null,'','#/dashboard');
  const parts = location.hash.replace(/^#\/?/,'').split('/').map(decodeURIComponent), [head = 'dashboard',id] = parts;
  const pages = Object.keys(PAGES);
  try {
    if (id === undefined) return await navigate(pages.includes(head) ? head : 'dashboard');
    if (!profile) return await navigate('profile');
    if (head === 'relations') return renderRelations();
    if (head === 'learn' && SKILL_CHOICES.some(([skill]) => skill === id)) return parts[2] === 'practice' && ['listening','reading'].includes(id) ? renderPracticeList(id) : renderSkillHub(id);
    if (head === 'reading' && id === 'doc' && /^\d+$/.test(parts[2] || '')) { const chapter = /^\d+$/.test(parts[3] || '') ? Number(parts[3]) : undefined; return await openReadingDoc(Number(parts[2]),chapter); }
    if (head === 'reports') return await (id === 'week' ? renderReports('week',parts[2]) : renderReports());
    if (head === 'practice') { page = 'practice'; return await openAttempt(Number(id)); }
    if (head === 'tests' && id === 'source' && ['toeic','ielts'].includes(profile.exam)) return await renderTests(0,true);
    if (head === 'tests') { page = 'tests'; return await openTest(Number(id)); }
    if (head === 'task') { return renderTaskEditor(await api(`/tasks/${slug(id)}`).catch(error => { const kept = error.offline && platform?.recent.get('task',id); if (!kept) throw error; return kept; })); }
    if (head === 'submission') return await openSubmission(Number(id));
    if (head === 'topics') { page = 'topics'; return await openTopic(id); }
    if (head === 'vocab' && id === 'hanzi' && isZh() && parts[2]) { page = 'vocab'; return await openHanzi(parts[2]); }
    if (head === 'kanji' && isJa()) { page = 'kanji'; return await openKanji(id); }
    if (head === 'lesson') { page = 'courses'; return await openCourseLesson(id); }
    if (head === 'grammar') { page = 'grammar'; return await openGrammarSession(Number(id)); }
    if (head === 'youtube') { page = 'youtube'; return await openYoutube(id); }
    if (head === 'courses') { page = 'courses'; return await (id === 'notebook' ? renderCourseNotebook() : id === 'ranking' ? renderCourseRanking() : openCourse(id)); }
    if (head === 'study') {
      page = 'study';
      for (const skill of ['reading','listening']) {
        const found = (await api(`/study?exam=${profile.exam}&skill=${skill}&${isZh() ? 'hsk_level=7' : 'level=5'}`)).items.find(item => item.id === id);
        if (found) return openStudy(found);
      }
    }
    return await navigate('dashboard');
  } catch (error) { showError(error); if (error.offline !== true) await navigate('dashboard'); }
}
window.addEventListener('popstate',() => { if (user) void (async () => { if (pendingSave) await pendingSave().catch(() => {}); await applyRoute(); })(); });

function clock(seconds) {
  const n = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(n / 60)).padStart(2,'0')}:${String(n % 60).padStart(2,'0')}`;
}

function field(label, control) {
  const node = el('div',undefined,'field'), caption = el('label',label);
  control.id ||= `study-field-${++fieldId}`;
  caption.htmlFor = control.id;
  node.append(caption,control);
  return node;
}

function select(options) {
  const node = el('select');
  for (const [value,label] of options) {
    const option = el('option',label); option.value = value; node.append(option);
  }
  return node;
}

function details(title, text) {
  const node = el('details',undefined,'card');
  node.append(el('summary',title),el('div',text,'lesson'));
  return node;
}

function showError(error) {
  notice.textContent = error.message || 'Không thể xử lý yêu cầu.';
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 7000);
}

async function api(path, method = 'GET', body, options = {}) {
  let response;
  if (method === 'GET' && profile && EXAM_SCOPED.test(path) && !/[?&]exam=/.test(path)) path += `${path.includes('?') ? '&' : '?'}exam=${profile.exam}`;
  try {
    response = await fetch(`/api${path}`, {
      method, credentials: 'same-origin',
      ...(options.signal ? {signal:options.signal} : {}),
      headers: { 'Content-Type': 'application/json', 'X-Exam-Request': '1' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause;
    // fetch only rejects without a response when the network is gone; callers may queue the write.
    platform?.connectivity.failed();
    const error = new Error('Đang offline. Kiểm tra kết nối; dữ liệu đã nhập được giữ trên máy.');
    error.offline = true;
    throw error;
  }
  platform?.connectivity.ok();
  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    if (response.status === 401) {
      // An expired or revoked session must not leave this account's offline copy for the next sign-in on this device.
      void platform?.sw.clear(); platform?.clearUser(); platform?.session.clear();
      if (user) { user = null; profile = null; profiles = null; renderAuth(); }
    }
    const error = new Error(data?.error || (response.status === 422 ? 'Dữ liệu chưa đúng định dạng.' : `Yêu cầu thất bại (${response.status}).`));
    error.status = response.status; error.applied = data?.applied === true;
    throw error;
  }
  return data;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler, secondary = false) {
  const node = el('button', text, `btn${secondary ? ' secondary' : ''}`);
  node.type = 'button';
  node.addEventListener('click', async () => {
    node.disabled = true;
    try { await handler(); } catch (error) { showError(error); }
    finally { node.disabled = node.dataset.keepDisabled === 'true'; }
  });
  return node;
}

function stopAudio() {
  speechEpoch++; window.speechSynthesis?.cancel();
  speechCancel?.();speechCancel=null; stopNoise();
  if (speechAudio) {speechAudio.pause();speechAudio.removeAttribute('src');speechAudio.load();speechAudio=null;}
  speechRelease?.(); speechRelease=null;
  const status=document.querySelector('#speech-status');if(status)status.hidden=true;
}

function ensureExperience() {
  if (!user || !globalThis.EnglishPathExperience) return;
  if (!experience || experienceUserId !== user.id) {
    experience?.dispose();
    experience = EnglishPathExperience.create({userId:user.id}); experienceUserId = user.id;
  }
}

function renderAuth(register = false) {
  cleanupView(); studyTimer.stop();
  experience?.dispose(); experience = null; experienceUserId = null; delete document.body.dataset.lang;
  root.innerHTML = `<div class="auth"><section class="auth-story"><div class="brand">english<span>path.</span></div><p class="eyebrow">Mỗi ngày một bước tiến</p><h1>Mục tiêu rõ ràng.<br>Tiến bộ từng ngày.</h1><p class="lead">Góc học TOEIC, IELTS, HSK, JLPT &amp; TOPIK của bạn, với bài luyện theo từng phần và giải thích bằng tiếng Việt.</p></section><section class="auth-panel"><div><p class="eyebrow">Bắt đầu hành trình</p><h2></h2><p class="muted">Lưu lại từng bài luyện, theo dõi những gì bạn đã học.</p><form class="stack"><label class="field">Tên đăng nhập<input name="username" autocomplete="username" minlength="3" maxlength="40" pattern="[A-Za-z0-9_.-]+" required></label><label class="field">Mật khẩu<input name="password" type="password" minlength="10" maxlength="128" required></label><label class="field" id="display-field">Tên hiển thị<input name="display_name" maxlength="80" autocomplete="nickname"></label><button class="btn" type="submit"></button></form><div id="auth-toggle"></div></div></section></div>`;
  root.querySelector('.auth-panel h2').textContent = register ? 'Tạo tài khoản' : 'Chào mừng bạn trở lại';
  root.querySelector('#display-field').hidden = !register;
  const form = root.querySelector('form');
  form.elements.password.autocomplete = register ? 'new-password' : 'current-password';
  form.querySelector('button').textContent = register ? 'Tạo tài khoản' : 'Đăng nhập';
  root.querySelector('#auth-toggle').append(button(register ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký', () => renderAuth(!register), true));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      await api(`/auth/${register ? 'register' : 'login'}`, 'POST', Object.fromEntries(new FormData(form)));
      await loadUser();
    } catch (error) { showError(error); }
    finally { submit.disabled = false; }
  });
}

function shell(title, subtitle) {
  cleanupView();
  root.innerHTML = `<header class="topbar"><div class="brand">english<span>path.</span></div><div class="topbar-end"><div class="study-timer" role="group" aria-label="Thời gian học"><span class="study-dot" aria-hidden="true"></span><span class="study-session"></span><span class="study-today"></span></div><span class="badge"></span><p id="user-name" class="user-name"></p></div></header><div class="layout"><aside class="sidebar" id="sidebar"><nav class="primary-nav" aria-label="Điều hướng chính"></nav><div class="more-menu" id="more-menu" role="group" aria-label="Menu phụ"></div></aside><main><p class="eyebrow">Không gian học tập</p><h1></h1><p class="lead" id="subtitle"></p><p id="speech-status" class="card muted" role="status" aria-live="polite" hidden></p><div id="view"></div></main></div>`;
  root.querySelector('#user-name').textContent = user.display_name;
  root.querySelector('main h1').textContent = title;
  root.querySelector('#subtitle').textContent = subtitle;
  root.querySelector('.badge').textContent = profile ? `${profile.exam.toUpperCase()} · Mục tiêu ${targetText(profile)}` : 'Bước đầu tiên';
  document.body.dataset.lang = langOf();
  document.body.dataset.page = page;
  if (isZh()) zhApplyPrefs();
  if (isJa()) jaApplyPrefs();
  if (profile) root.querySelector('.topbar-end').prepend(langSwitch());
  const primary = PAGES[page], nav = root.querySelector('.primary-nav'), more = root.querySelector('#more-menu');
  for (const [id,label,icon] of NAV) {
    const node = button('',() => { closeMore(); return navigate(NAV_HOME[id]); });
    const glyph = el('span',icon,'nav-ico'); glyph.setAttribute('aria-hidden','true'); node.append(glyph,el('span',label,'nav-label'));
    node.dataset.nav = id; node.className = primary === id ? 'active' : '';
    if (primary === id) node.setAttribute('aria-current','page');
    node.disabled = !profile;
    nav.append(node);
  }
  for (const [group,items] of MENU_ITEMS) {
    more.append(el('p',group,'nav-group'));
    for (const [id,label,langs] of items) {
      if (langs && !langs.includes(langOf())) continue;
      const node = button(label,() => { closeMore(); return navigate(id); }); node.className = page === id ? 'active' : '';
      if (page === id) node.setAttribute('aria-current','page');
      node.disabled = !profile && id !== 'profile'; more.append(node);
    }
  }
  if (isJa()) root.querySelector('#subtitle').after(jaToolbar());
  const logout = button('Đăng xuất', async () => {
    if (pendingSave) await pendingSave();
    await studyTimer.flush();
    await api('/auth/logout', 'POST', {});
    // The service worker holds this user's API cache; drop it before another account can sign in.
    await platform?.sw.clear(); platform?.clearUser();
    user = null; profile = null; profiles = null; platform?.session.clear(); history.replaceState(null,'','#/');
    renderAuth();
  },true);
  logout.classList.add('ghost'); logout.title = 'Đăng xuất'; more.append(logout);
  const toggle = button('≡',() => { const open = more.classList.toggle('open'); toggle.setAttribute('aria-expanded',String(open)); },true);
  toggle.className = 'menu-toggle'; toggle.setAttribute('aria-label','Menu'); toggle.setAttribute('aria-haspopup','true'); toggle.setAttribute('aria-expanded','false'); toggle.setAttribute('aria-controls','more-menu');
  root.querySelector('.topbar-end').append(toggle);
  if (profile && page !== 'learn') { const strip = primary && primary !== 'menu' ? tabsNode(primary) : null; if (strip) root.querySelector('main').prepend(strip); }
  studyTimer.bind(root.querySelector('.study-timer'));
  const view = root.querySelector('#view'), experienceRoot = el('div'); experienceRoot.id = 'experience'; view.before(experienceRoot);
  ensureExperience(); experience?.mount(experienceRoot,{page,exam:page === 'tests'});
  // Learning-experience options live with the goals, not on every page.
  if (page === 'profile') { const slot = el('div'); slot.id = 'settings-slot'; view.after(slot); experience?.mountSettings(slot); platform?.keys.mountSetting(slot.querySelector('.experience-options')); }
  cleanups.push(platform?.keys.register(appKeys) || (() => {}));
  studyFlow?.decorate(view);
  return view;
}

async function loadProfiles() {
  // Optional: without the list the switcher degrades to the current profile only.
  profiles = (await api('/profiles').catch(() => null))?.profiles || null;
}
function langSwitch() {
  const wrap = el('div',undefined,'lang-switch'), list = el('div',undefined,'lang-list'), rows = profiles?.length ? profiles : [profile];
  wrap.setAttribute('role','group'); wrap.setAttribute('aria-label','Ngôn ngữ học');
  const toggle = button(examLabel(profile),() => { const open = wrap.classList.toggle('open'); toggle.setAttribute('aria-expanded',String(open)); },true);
  toggle.classList.add('lang-current'); toggle.setAttribute('aria-haspopup','true'); toggle.setAttribute('aria-expanded','false');
  for (const p of rows) {
    const item = button(examLabel(p),async () => { wrap.classList.remove('open'); if (p.exam !== profile.exam) await switchExam(p.exam); },true);
    item.dataset.exam = p.exam; item.setAttribute('aria-pressed',String(p.exam === profile.exam)); if (cjkTag(p)) item.lang = cjkTag(p); list.append(item);
  }
  // Another language is offered while any of English/Chinese/Japanese/Korean has no profile yet; the goal form lists the rest.
  const missing = [['hsk','zh'],['jlpt','ja'],['topik','ko'],['toeic','en']].find(([,lang]) => !rows.some(p => langOf(p) === lang))?.[0] || null;
  if (missing) list.append(button('+ Thêm ngôn ngữ',() => { wrap.classList.remove('open'); profilePreselect = missing; return navigate('profile'); },true));
  wrap.append(toggle,list); return wrap;
}
async function switchExam(exam) {
  if (pendingSave) await pendingSave();
  stopAudio();
  await api('/profile/active','POST',{exam});
  profile = await api('/profile'); await loadProfiles();
  platform?.session.save(user,profile);
  // Anything the new language lacks (English-only pages) falls back to the dashboard inside navigate().
  await navigate(page);
  document.querySelector('.lang-list [aria-pressed=true]')?.focus();
}
function closeMore() { document.querySelector('#more-menu.open')?.classList.remove('open'); document.querySelector('.menu-toggle')?.setAttribute('aria-expanded','false'); }
function openLangMenu() {
  const wrap = document.querySelector('.lang-switch'); if (!wrap) return;
  wrap.classList.add('open'); wrap.querySelector('.lang-current')?.setAttribute('aria-expanded','true');
  (wrap.querySelector('.lang-list [aria-pressed=true]') || wrap.querySelector('.lang-list button'))?.focus();
}

async function loadUser() {
  // Without network the last known identity is reused; the session cookie is still validated by the first online call.
  try { user = await api('/me'); profile = await api('/profile'); platform?.session.save(user,profile); await loadProfiles(); }
  catch (error) {
    const saved = error.offline && platform?.session.load();
    if (!saved) throw error;
    ({user,profile} = saved);
  }
  studyTimer.start(); firstQuestion.start();
  platform?.setUser(user.id); void platform?.sw.setUser(user.id);
  platform?.queue.setRunner(runQueued);
  if (!profile) return navigate('profile');
  await applyRoute();
}

async function navigate(next) {
  if (pendingSave) await pendingSave();
  page = next;
  if (!profile && page !== 'profile') page = 'profile';
  if (hiddenPages().has(page)) page = 'dashboard';
  go(`#/${page}`);
  if (page === 'profile') return renderProfile();
  if (page === 'practice') return renderPracticeList();
  if (page === 'relations') return renderRelations();
  if (page === 'lessons') return renderLessons();
  if (page === 'resources') return renderResources();
  if (page === 'vocab') return isZh() ? renderZhVocab() : isJa() ? renderJaVocab() : isKo() ? renderKoVocab() : renderVocab();
  if (page === 'kana') return renderKana();
  if (page === 'sounds') return renderSounds();
  if (page === 'hangul') return renderHangul();
  if (page === 'kanji') return renderKanji();
  if (page === 'tones') return renderTones();
  if (page === 'srs') return renderCards();
  if (page === 'courses') return renderCourses();
  if (page === 'topics') return renderTopics();
  if (page === 'grammar') return renderGrammar();
  if (page === 'errors') return renderErrors();
  if (page === 'tests') return renderTests();
  if (page === 'study') return renderStudy();
  if (page === 'youtube') return renderYoutube();
  if (page === 'reading') return renderReading();
  if (page === 'reports') return renderReports();
  if (page === 'roadmap') return renderRoadmap();
  if (page === 'writing' || page === 'speaking') return renderTasks(page);
  return renderDashboard();
}

// Opens what a report/roadmap `action` ({page, params}) points at; falls back to the page itself when params are not enough.
async function runAction(action) {
  const target = action?.page || 'dashboard', params = action?.params || {};
  if (target === 'practice' && ['listening','reading'].includes(params.skill)) {
    let section = params.section;
    if (!section) section = (await api(`/catalog?exam=${profile.exam}`)).sections.find(s => s.skill === params.skill && s.items > 0)?.section;
    if (section) { const attempt = await api('/practice','POST',{exam:profile.exam,skill:params.skill,section,mode:params.mode || 'adaptive'}); page = 'practice'; return renderAttempt(attempt); }
  }
  if ((target === 'writing' || target === 'speaking') && params.task_id) {
    const task = await api(`/tasks/${slug(params.task_id)}`);
    return renderTaskEditor(task,null,!!params.diagnostic && !task.shared);
  }
  if (target === 'tests' && params.mode) {
    const data = await api('/tests','POST',{exam:profile.exam,skill:params.skill || 'general',mode:params.mode});
    page = 'tests'; testIds(ids => [...new Set([...ids,data.attempt_id])]); return renderTest(data);
  }
  if (target === 'courses' && params.mode) return runCourseAction(params);
  // Nothing left due (finished elsewhere) falls back to the game's own hub.
  if (target === 'grammar' && params.irregular) return startIrregular(params.irregular).catch(() => renderIrregular());
  if (target === 'errors') errorsDictation = !!params.dictation;
  if (target === 'writing') writingRevision = !!params.revision;
  if (target === 'speaking') fluencyPlan = params.fluency ? {rounds:params.rounds_sec || [120,90,60],round:0,taskId:null} : null;
  // Roadmap Hangul blocks open the drill on the planned mode (gate, triplets, 받침).
  if (target === 'hangul' && params.tab) Object.assign(hangulState,{tab:params.tab},params.mode ? {mode:params.mode} : {},params.focus ? {focus:params.focus} : {});
  const pages = Object.keys(PAGES);
  return navigate(pages.includes(target) ? target : 'dashboard');
}

// Target ranges, milestones and levels come from the server table (src/levels.rs) so the form cannot drift from validation.
let levelsTable = null;
async function loadLevels() {
  if (!levelsTable) { const data = await api('/levels'); if (Array.isArray(data?.exams)) levelsTable = data.exams; }
  return levelsTable || [];
}
const scoreText = (spec,value) => Number(value).toFixed(spec.step < 1 ? 1 : 0);
function cefrHint(spec,value) {
  if (spec?.kind !== 'score' || !Number.isFinite(value) || !spec.cefr?.length) return '';
  const band = spec.cefr.filter(c => value >= c.from).pop();
  const text = band ? `≈ ${band.label} (CEFR)` : `Dưới ${spec.cefr[0].label} (CEFR)`;
  return value <= spec.starter_below ? `${text} · lộ trình bắt đầu bằng giai đoạn Khởi động (A1–A2)` : text;
}

async function renderProfile() {
  const firstStart = !profile && !profilePreselect;
  const table = await loadLevels(), levelSpec = exam => table.find(e => e.exam === exam);
  const view = shell('Đặt mục tiêu của bạn', 'Chọn kỳ thi và nhịp học phù hợp với lịch sinh hoạt. Bạn có thể thay đổi bất cứ lúc nào.');
  view.innerHTML = `<form class="card stack profile-form"><label class="field">Kỳ thi<select name="exam"><option value="toeic">TOEIC</option><option value="ielts">IELTS Academic</option><option value="hsk">HSK 3.0 (tiếng Trung)</option><option value="jlpt">JLPT (tiếng Nhật)</option><option value="topik">TOPIK (tiếng Hàn)</option></select></label><label class="field">Điểm mục tiêu<input type="number" name="target" required><select name="hsk_level" hidden></select><select name="jlpt_level" hidden></select><select name="topik_level" hidden></select></label><div class="stack target-hints"><div class="chips target-milestones" aria-label="Mốc điểm gợi ý"></div><small class="muted target-cefr" aria-live="polite"></small></div><label class="field topik-format" hidden>Dạng thi TOPIK<select name="topik_format"><option value="pbt">PBT (thi giấy)</option><option value="ibt">IBT (thi máy)</option></select></label><p class="muted topik-note" hidden>1–2: TOPIK I (Nghe, Đọc) · 3–6: TOPIK II (Nghe, Viết, Đọc). Cấp xét theo tổng điểm. IBT tính trên thang 400/600 nên chỉ là ước tính. Đổi cấp sẽ xóa ước tính điểm cũ.</p><p class="muted jlpt-note" hidden>JLPT thi tháng 7 và tháng 12 hằng năm (chọn ngày thi gần nhất). Kỳ thi không có phần Nói/Viết. Đổi cấp N sẽ xóa ước tính điểm cũ.</p><p class="muted hsk-note" hidden>HSK 3.0 có 9 cấp. Chọn cấp 7, 8 hay 9 đều thi chung một đề 7–9. HSKK (thi nói) là kỳ thi riêng.</p><div class="grid"><label class="field">Ngày thi (không bắt buộc)<input type="date" name="exam_date"></label><label class="field">Số phút học mỗi ngày<input type="number" name="daily_minutes" min="15" max="720" required></label></div><div><button class="btn" type="submit">Lưu mục tiêu</button></div><small>Khi chuyển kỳ thi, lịch sử bài luyện của kỳ thi trước vẫn được giữ lại.</small></form>`;
  const form = view.querySelector('form');
  const fields = form.elements;
  for (const exam of ['hsk','jlpt','topik']) fields[`${exam}_level`].replaceChildren(...(levelSpec(exam)?.levels || []).map(l => new Option(l.note ? `${l.label} · ${l.note}` : l.label, l.value)));
  const hints = form.querySelector('.target-hints'), chips = form.querySelector('.target-milestones'), cefr = form.querySelector('.target-cefr');
  function showHint() {
    const spec = levelSpec(fields.exam.value), value = Number(fields.target.value);
    cefr.textContent = fields.target.value === '' ? '' : cefrHint(spec,value);
    for (const chip of chips.children) chip.setAttribute('aria-pressed',String(Number(chip.dataset.value) === value));
  }
  fields.target.addEventListener('input',showHint);
  fields.exam.value = profilePreselect || profile?.exam || 'toeic'; profilePreselect = null;
  // The form edits the profile of the chosen exam: reuse its saved values when that exam already has one.
  const saved = exam => (profile?.exam === exam ? profile : profiles?.find(p => p.exam === exam));
  function updateTarget() {
    const kind = fields.exam.value, hsk = kind === 'hsk', jlpt = kind === 'jlpt', topik = kind === 'topik', old = saved(kind), band = hsk || jlpt || topik;
    fields.target.hidden = band; fields.target.disabled = band; fields.hsk_level.hidden = !hsk; fields.hsk_level.disabled = !hsk; fields.jlpt_level.hidden = !jlpt; fields.jlpt_level.disabled = !jlpt;
    fields.topik_level.hidden = !topik; fields.topik_level.disabled = !topik; fields.topik_format.disabled = !topik;
    form.querySelector('.hsk-note').hidden = !hsk; form.querySelector('.jlpt-note').hidden = !jlpt; form.querySelector('.topik-note').hidden = !topik; form.querySelector('.topik-format').hidden = !topik;
    const spec = levelSpec(kind), score = spec?.kind === 'score' ? spec : null;
    if (score) { fields.target.min = score.min; fields.target.max = score.max; fields.target.step = score.step; }
    fields.target.value = old && !band ? old.target : (score?.default ?? '');
    chips.replaceChildren(...(score?.milestones || []).map(m => { const chip = el('button',scoreText(score,m),'chip'); chip.type = 'button'; chip.dataset.value = m; chip.addEventListener('click',() => { fields.target.value = m; showHint(); }); return chip; }));
    hints.hidden = band || !score; showHint();
    fields.hsk_level.value = old && hsk ? old.target : levelSpec('hsk')?.default;
    fields.jlpt_level.value = old && jlpt ? old.target : levelSpec('jlpt')?.default;
    fields.topik_level.value = old && topik ? old.target : levelSpec('topik')?.default;
    fields.topik_format.value = koFormat();
  }
  updateTarget();
  fields.exam.addEventListener('change', () => { updateTarget(); const old = saved(fields.exam.value); if (old) { fields.daily_minutes.value = old.daily_minutes || 45; fields.exam_date.value = old.exam_date || ''; } });
  const initial = saved(fields.exam.value);
  fields.daily_minutes.value = initial?.daily_minutes || 45;
  fields.exam_date.value = initial?.exam_date || '';
  const now = new Date();
  fields.exam_date.min = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      const picked = {hsk:fields.hsk_level,jlpt:fields.jlpt_level,topik:fields.topik_level}[fields.exam.value] || fields.target;
      if (fields.exam.value === 'topik') { try { localStorage.setItem(koFormatKey(),fields.topik_format.value); } catch { /* storage blocked: PBT stays the default */ } }
      profile = await api('/profile', 'PUT', { exam: fields.exam.value, target: Number(picked.value), exam_date: fields.exam_date.value || null, daily_minutes: Number(fields.daily_minutes.value) });
      platform?.session.save(user,profile); await loadProfiles();
      await navigate('dashboard');
    } catch (error) { showError(error); }
    finally { submit.disabled = false; }
  });
  if (firstStart) {
    root.querySelector('main h1').textContent = 'Bắt đầu học tiếng Anh';
    root.querySelector('#subtitle').textContent = 'Chọn kỹ năng bạn thích. Bắt đầu nhẹ nhàng với 15 phút mỗi ngày; bạn có thể đổi mục tiêu sau.';
    const welcome = el('section',undefined,'welcome-start');
    let starting = false;
    async function start(skill) {
      if (starting) return;
      starting = true; welcome.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        const spec = levelSpec('toeic');
        profile = await api('/profile','PUT',{exam:'toeic',target:spec?.starter_below ?? 400,exam_date:null,daily_minutes:15});
        platform?.session.save(user,profile); await loadProfiles();
        if (skill === 'grammar') await navigate('grammar'); else await renderSkillHub(skill);
      } finally { starting = false; welcome.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
    }
    welcome.append(skillTiles(start),button('Thử game ngữ pháp',() => start('grammar'),true));
    const options = el('details',undefined,'home-overview'); options.append(el('summary','Chọn ngôn ngữ hoặc mục tiêu khác'));
    form.replaceWith(welcome,options); options.append(form);
  }
}

function skillTiles(choose) {
  const grid = el('div',undefined,'skill-grid');
  for (const [skill,name,icon,description] of SKILL_CHOICES) {
    const tile = choose ? button('',() => choose(skill),true) : el('a');
    tile.className = 'skill-card'; tile.dataset.skill = skill;
    if (!choose) tile.href = `#/learn/${skill}`;
    tile.setAttribute('aria-label',`${choose ? 'Bắt đầu học' : 'Học'} ${name}`);
    const symbol = el('span',icon,'skill-icon'); symbol.setAttribute('aria-hidden','true');
    tile.append(symbol,el('strong',name,'skill-title'),el('span',description,'skill-description'),el('span','Bắt đầu →','skill-cta'));
    grid.append(tile);
  }
  return grid;
}

async function renderSkillHub(skill) {
  if (pendingSave) await pendingSave();
  if (langOf() !== 'en') return navigate(['listening','reading'].includes(skill) ? 'practice' : skill);
  page = 'learn'; go(`#/learn/${skill}`); fluencyPlan = null; writingRevision = false;
  const choice = SKILL_CHOICES.find(([id]) => id === skill);
  const view = shell(`Luyện ${choice[1]}`,'Chọn một bài ngắn để bắt đầu. Bạn có thể đổi kỹ năng bất cứ lúc nào.');
  const tabs = el('nav',undefined,'skill-tabs'); tabs.setAttribute('aria-label','Chọn kỹ năng');
  for (const [id,name] of SKILL_CHOICES) { const link = el('a',name); link.href = `#/learn/${id}`; if (id === skill) link.setAttribute('aria-current','page'); tabs.append(link); }
  view.append(tabs);
  if (['listening','reading'].includes(skill)) {
    const data = await api(`/catalog?exam=${profile.exam}`); if (!view.isConnected) return;
    const sections = data.sections.filter(s => s.skill === skill && s.practice !== false && s.items > 0);
    const first = [...sections].sort((a,b) => a.questions / a.items - b.questions / b.items)[0];
    if (!first) { view.append(el('p','Bài cho kỹ năng này đang được bổ sung. Bạn có thể chọn kỹ năng khác ở trên.','empty')); return; }
    const start = async section => { const data = await api('/practice','POST',{exam:profile.exam,skill,section:section.section,mode:'adaptive'}); if (view.isConnected) renderAttempt(data); };
    const intro = el('section',undefined,'card skill-starter'); intro.append(el('p','Bắt đầu nhẹ nhàng','eyebrow'),el('h2',skill === 'listening' ? 'Nghe một bài ngắn' : 'Đọc và hiểu một câu'),el('p',`${first.name_vi}. Làm bài rồi xem lời giải để hiểu từng bước.`),button('Bắt đầu bài ngắn',() => start(first))); view.append(intro);
    if (skill === 'listening') { const sounds = el('section',undefined,'card'); sounds.append(el('h2','Nghe phân biệt cặp âm'),el('p','5 phút luyện tai với các cặp dễ nhầm như ship/sheep, nhiều giọng khác nhau.'),button('Luyện cặp âm',() => navigate('sounds'),true)); view.append(sounds); }
    const more = el('details',undefined,'home-overview'); more.append(el('summary','Tự chọn dạng bài khác'),button('Xem các dạng bài',() => renderPracticeList(skill),true)); view.append(more);
  } else {
    const data = await api(`/tasks?exam=${profile.exam}&skill=${skill}`); if (!view.isConnected) return;
    const tasks = [...data.tasks].sort((a,b) => a.level - b.level || Number(!!b.foundation || !!b.shared) - Number(!!a.foundation || !!a.shared));
    const grid = el('div',undefined,'grid skill-task-list');
    for (const [i,task] of tasks.slice(0,6).entries()) {
      const card = el('section',undefined,'card stack');
      card.append(el('small',i === 0 ? 'Gợi ý để bắt đầu' : task.level <= 2 ? 'Làm quen' : 'Luyện thêm','muted'),el('h2',task.title),el('p',task.topic || (skill === 'speaking' ? 'Tập nói theo hướng dẫn, rồi nghe và thử lại.' : 'Viết theo hướng dẫn, kiểm tra và sửa từng bước.')),button(i === 0 ? 'Bắt đầu bài gợi ý' : 'Mở bài',() => renderTaskEditor(task,null,false))); grid.append(card);
    }
    if (!tasks.length) grid.append(el('p','Bài cho kỹ năng này đang được bổ sung. Bạn có thể chọn kỹ năng khác ở trên.','empty'));
    view.append(grid,button('Tất cả bài và bài đã nộp',() => navigate(skill),true));
  }
}

async function renderRelations() {
  page = 'relations'; go('#/relations');
  const view = shell('Cụm từ & quan hệ từ','Học các quan hệ đã có nguồn: đồng nghĩa, trái nghĩa và tục ngữ.');
  const data = await api('/relations'); if (!view.isConnected) return;
  const synonyms = data.word_relations?.records || [], proverbs = data.proverbs?.proverbs || [];
  const tabs = select([['synonyms','Đồng nghĩa'],['antonyms','Trái nghĩa'],['proverbs','Tục ngữ']]);
  const search = el('input'); search.type = 'search'; search.placeholder = 'Tìm từ hoặc câu...'; search.maxLength = 120;
  view.append(field('Nhóm nội dung',tabs),field('Tìm nhanh',search));
  const list = el('div',undefined,'relations-list'); view.append(list);
  const draw = () => { const q=search.value.trim().toLowerCase(), mode=tabs.value; list.replaceChildren();
    if (mode === 'proverbs') { for (const row of proverbs.filter(r=>!q||r.text.toLowerCase().includes(q)).slice(0,120)) list.append(el('article',row.text,'card phrase-card')); }
    else { for (const row of synonyms.filter(r=>!q||r.term.includes(q)||r.synonyms.some(x=>x.includes(q))||r.antonyms.some(x=>x.includes(q))).slice(0,120)) { const values=mode==='synonyms'?row.synonyms:row.antonyms; if(!values.length)continue; const card=el('article',undefined,'card phrase-card');card.append(el('h3',row.term),el('p',values.join(' · ')),el('small',row.meaning_vi||'','muted'));list.append(card); } }
    if(!list.children.length)list.append(el('p','Không tìm thấy nội dung phù hợp.','empty'));
  }; tabs.addEventListener('change',draw);search.addEventListener('input',draw);draw();
}

// Saving a habit redraws the dashboard; without this the block closes over the result.
let homeOverviewOpen = false;
async function renderDashboard() {
  const english = langOf() === 'en';
  const view = shell(english ? 'Hôm nay bạn muốn học gì?' : `Chào ${user.display_name}!`, english ? 'Chọn một kỹ năng bạn thích, bắt đầu bằng một bài ngắn.' : 'Một phiên học nhỏ hôm nay là một bước gần hơn đến mục tiêu.');
  let overview = view;
  if (english) {
    view.append(skillTiles());
    const tools = el('div',undefined,'home-tools');
    const shortcuts = [['grammar','Game ngữ pháp','Xếp câu, chọn đáp án và sửa lỗi'],['relations','Đồng nghĩa · trái nghĩa · tục ngữ','Tra cứu cụm từ có nguồn']];
    if (profile.exam === 'toeic') shortcuts.push(['tests/source','Đề TOEIC theo bộ','Làm đề với audio gốc và xem kết quả']);
    if (profile.exam === 'ielts') shortcuts.push(['tests/source','Đề IELTS Academic','Chọn đề Nghe hoặc Đọc trọn kỹ năng']);
    for (const [route,title,description] of shortcuts) {
      const link = el('a',undefined,'home-tool'); link.href = `#/${route}`;
      link.append(el('strong',title),el('span',description,'muted')); tools.append(link);
    }
    view.append(tools);
    overview = el('details',undefined,'home-overview'); overview.append(el('summary','Kế hoạch và tiến độ của bạn')); view.append(overview);
    overview.open = homeOverviewOpen; overview.addEventListener('toggle',() => { homeOverviewOpen = overview.open; });
  }
  const dashboard = await api('/dashboard');
  if (!view.isConnected) return;
  // Four blocks only: today's roadmap, study time + streak, due counts, predicted score. Detail lives in Tiến độ › Báo cáo.
  const block = (name,...children) => { const card = el('section',undefined,'card dash-block'); card.dataset.block = name; card.append(...children); overview.append(card); return card; };
  const roadmap = dashboard.plan?.roadmap, hasRoadmap = dashboard.has_roadmap ?? !!roadmap;
  if (!hasRoadmap) block('roadmap',el('h2','Lộ trình học'),el('p','Chưa có lộ trình. Lập lộ trình để biết mỗi ngày nên học gì tới ngày thi.'),button('Lập lộ trình',() => navigate('roadmap')));
  else if (roadmap) { const card = roadmapDashboardCard(roadmap); card.classList.add('dash-block'); card.dataset.block = 'roadmap'; overview.append(card); }
  else block('roadmap',el('h2','Hôm nay theo lộ trình'),el('p','Hôm nay không có buổi nào theo lộ trình.','muted'),button('Mở lịch lộ trình',() => navigate('roadmap'),true));
  const goalMinutes = profile.daily_minutes, goalBar = el('progress',undefined,'goal-bar'), goalText = el('p',undefined,'goal-text');
  goalBar.max = goalMinutes * 60; goalBar.setAttribute('aria-label','Tiến độ học hôm nay');
  const timeBlock = block('time',el('h2','Thời gian học hôm nay'),goalText,goalBar,el('small','Đồng hồ chỉ tính khi bạn đang hoạt động trong tab này.','muted'));
  const habits = dashboard.habits;
  if (habits && studyFlow) studyFlow.habits(timeBlock,habits);
  api('/timer/today').then(data => { studyTimer.today = data.seconds; }).catch(() => {});
  cleanups.push(studyTimer.watch(seconds => { goalBar.value = Math.min(seconds,goalBar.max); goalText.textContent = `Hôm nay đã học ${Math.floor(seconds / 60)}/${goalMinutes} phút`; if (seconds >= goalBar.max) experience?.milestone('minutes','Bạn đã đạt mục tiêu phút học hôm nay!',{big:true}); }));
  if (habits?.weeks >= 2 && habits.met_this_week) experience?.milestone('streak',`${habits.weeks} tuần liền đạt nhịp học. Giữ nhé!`);
  const due = dashboard.due || {fsrs:dashboard.courses?.due || 0,sm2:isZh() || isJa() ? 0 : dashboard.srs_due || 0};
  const dueActions = el('div',undefined,'actions');
  dueActions.append(button(`Khóa từ · ${due.fsrs} đến hạn`,() => navigate('courses'),true));
  if (langOf() === 'en') dueActions.append(button(`Thẻ tự lưu · ${due.sm2} đến hạn`,() => navigate('srs'),true));
  if (dashboard.errors_due) dueActions.append(button(`Sổ lỗi sai · ${dashboard.errors_due} đến hạn`,() => navigate('errors'),true));
  block('due',el('h2','Cần ôn hôm nay'),el('p',`${due.total ?? due.fsrs + due.sm2} mục đến hạn`),dueActions);
  const estimate = dashboard.overall_estimate;
  block('estimate',el('h2','Điểm dự đoán'),el('p',estimate == null ? 'Chưa đủ dữ liệu để dự đoán điểm.' : `${profile.exam === 'ielts' ? 'IELTS overall' : 'Điểm tổng'} tham khảo: ${estimate} · mục tiêu ${targetText(profile)}`),button(estimate == null ? 'Làm chẩn đoán đầu vào' : 'Xem báo cáo',() => navigate(estimate == null ? 'tests' : 'reports'),true));
  if (studyFlow) {
    const session = studyFlow.card(dashboard.session,habits);
    if (english) overview.before(session);
    else overview.querySelector('.dash-block h2')?.after(session);
  }
}

function paraphraseCandidates(prompt, evidence) {
  // Curated equivalents only: matching text is a suggestion, not a semantic verdict.
  const pairs = [
    ['buy tickets','purchase tickets','mua vé'],
    ['reserve a room','book a room','đặt phòng'],
    ['free of charge','at no cost','miễn phí'],
    ['every year','annually','hằng năm'],
    ['employees','staff members','nhân viên'],
    ['on weekdays','from monday to friday','từ thứ Hai đến thứ Sáu'],
    ['postponed','put off','bị hoãn'],
    ['in advance','ahead of time','trước thời điểm cần thiết'],
    ['due to','because of','do, bởi vì'],
    ['within walking distance','a short walk away','cách một quãng đi bộ ngắn'],
  ];
  const normalize = text => text.toLowerCase().replace(/['’]/gu,"'").replace(/[^a-z0-9']/gu,' ').replace(/\s+/gu,' ').trim();
  const occurs = (text, phrase) => text.split(/[.!?;\n]/u).some(sentence => {
    // Negation/conditions can reverse a relationship; leave these for manual review.
    if (/\b(?:not|never|no longer|without|cannot|unless|if)\b|\b\w+n['’]t\b/iu.test(sentence)) return false;
    return ` ${normalize(sentence)} `.includes(` ${phrase} `);
  });
  const result = [];
  for (const [left,right,meaning] of pairs) {
    if (occurs(prompt,left) && occurs(evidence,right)) result.push({phrase:left,equivalent:right,meaning_vi:meaning});
    else if (occurs(prompt,right) && occurs(evidence,left)) result.push({phrase:right,equivalent:left,meaning_vi:meaning});
  }
  return result.slice(0,5);
}

function addParaphraseSuggestions(view, prompt, evidence, sourceItem) {
  const candidates = paraphraseCandidates(prompt,evidence);
  if (candidates.length) view.append(el('p','Cặp gợi ý từ kho paraphrase đã soạn: đối chiếu hai câu, kiểm tra nghĩa trong ngữ cảnh rồi xác nhận trước khi lưu.','footnote'));
  for (const candidate of candidates) addPhraseCard(view,candidate.phrase,`${candidate.meaning_vi} ↔ ${candidate.equivalent}`,sourceItem,`Gợi ý: ${candidate.phrase} ↔ ${candidate.equivalent}`,{confirm:true,context:`Câu hỏi: ${prompt}\nBằng chứng: ${evidence}`});
}

// Synonyms from the sourced relation list (Datamuse): a word of the question answered by another word in the evidence.
function relationCandidates(records, prompt, evidence) {
  const plain = text => ` ${String(text || '').toLowerCase().replace(/[^a-z' ]/gu,' ').replace(/\s+/gu,' ').trim()} `;
  const asked = plain(prompt), found = plain(evidence), has = (text,phrase) => text.includes(` ${phrase} `), result = [];
  for (const row of records) for (const synonym of row.synonyms || []) {
    if (row.term.length < 4 || synonym.length < 4) continue;
    const forward = has(asked,row.term) && has(found,synonym), backward = has(asked,synonym) && has(found,row.term);
    // A word present on both sides is a repetition, not a paraphrase.
    if (forward === backward || (forward ? has(found,row.term) || has(asked,synonym) : has(found,synonym) || has(asked,row.term))) continue;
    result.push({phrase:forward ? row.term : synonym,equivalent:forward ? synonym : row.term,meaning_vi:row.meaning_vi || ''});
    break;
  }
  return result.slice(0,3);
}
let relationRecords = null;
function addRelationSuggestions(view, prompt, evidence, sourceItem) {
  if (langOf() !== 'en') return;
  const box = el('div'); view.append(box);
  relationRecords ||= api('/relations').then(data => data.word_relations?.records || []);
  relationRecords.then(records => {
    if (!box.isConnected) return;
    for (const c of relationCandidates(records,prompt,evidence)) addPhraseCard(box,c.phrase,`${c.meaning_vi} ↔ ${c.equivalent}`,sourceItem,`Có thể cùng nghĩa: ${c.phrase} ↔ ${c.equivalent}`,{confirm:true,context:`Câu hỏi: ${prompt}\nBằng chứng: ${evidence}`});
  }).catch(() => { relationRecords = null; });
}

function addPhraseCard(view, phrase = '', meaning = '', sourceItem, title = 'Lưu cụm từ vào SRS', options = {}) {
  const box = el('details',undefined,'card'); box.append(el('summary',title));
  const front = el('input'), back = el('textarea'); front.maxLength = 300; back.maxLength = 1000;
  front.value = phrase.slice(0,300); back.value = meaning.slice(0,1000);
  const status = el('p',undefined,'muted');
  const save = button(options.confirm ? 'Xác nhận & lưu hai chiều vào SRS' : 'Thêm hai chiều vào SRS',async () => {
    await api('/srs','POST',{word:front.value.trim(),meaning_vi:back.value.trim(),exam:profile.exam,context:(options.context ?? meaning).slice(0,2000),source_item:sourceItem});
    status.textContent = 'Đã lưu hai chiều. Ôn lại và dùng cụm trong câu mới.';
  },true);
  box.append(field('Cụm tiếng Anh',front),field('Nghĩa tiếng Việt hoặc cách diễn đạt tương đương',back));
  if (options.confirm) {
    const confirm = el('input'); confirm.type = 'checkbox'; save.disabled = true;
    box.append(field('Tôi đã đối chiếu ngữ cảnh và xác nhận hai cách diễn đạt tương đương',confirm));
    confirm.addEventListener('change',() => { save.disabled = !confirm.checked; });
    for (const input of [front,back]) input.addEventListener('input',() => { confirm.checked = false; save.disabled = true; });
  }
  box.append(save,status); view.append(box); return {front,back,box,status};
}

function sentenceAt(text, index) {
  // Line breaks end a sentence too: message headers have no punctuation.
  for (const m of text.matchAll(/[^.!?\n]+[.!?]*/g)) if (index < m.index + m[0].length) return m[0].trim().slice(0,300);
  return text.slice(0,300);
}

// Sentence mining: saves the tapped word with its source sentence; the server keeps one card per word.
async function mineWord(word, context, sourceItem) {
  const found = await api(`/reading/lookup?word=${encodeURIComponent(word)}`);
  if (!found.found) return null;
  const saved = found.saved ? found : await api('/reading/cards','POST',{word:found.base,context,exam:profile.exam,source_item:sourceItem});
  const note = saved.existing === 'course' ? 'Đã có thẻ trong khóa học.' : saved.existing ? 'Đã có thẻ ôn.' : 'Đã thêm SRS.';
  return {meaning:found.entry.meaning_vi,note:[found.frequency ? `Tần suất cao · ${found.frequency.list}.` : '',note].filter(Boolean).join(' ')};
}

// Appends `text` with every English word tappable; `onWord` gets the word and its sentence.
function appendWords(node, text, onWord) {
  let at = 0;
  for (const token of text.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*)/u)) {
    if (/^[A-Za-z]/u.test(token)) {
      const start = at, word = el('span',token,'study-word'); word.tabIndex = 0; word.setAttribute('role','button');
      const pick = () => { void onWord(token,sentenceAt(text,start)).catch(showError); };
      word.addEventListener('click',pick);
      word.addEventListener('keydown',event => { if (event.key === 'Enter') { event.preventDefault(); pick(); } });
      node.append(word);
    } else node.append(document.createTextNode(token));
    at += token.length;
  }
}

async function renderStudy() {
  go('#/study');
  const view = shell('Đọc/nghe mở rộng','Chọn bài dễ hiểu; nếu phải tra quá nhiều từ, giảm level. Skim lấy ý chính, scan tìm thông tin; không tính điểm thi.');
  const extend = extendTabs('study'); if (extend) view.append(extend);
  const skill = select([['reading','Đọc'],['listening','Nghe']]), level = isZh() ? select([1,2,3,4,5,6,7].map(n => [String(n),n === 7 ? 'HSK 7–9' : `HSK ${n}`])) : select([['1','Level 1'],['2','Level 2'],['3','Level 3'],['4','Level 4'],['5','Level 5']]);
  level.value = isZh() ? String(Math.min(7,Math.max(1,Number(profile.target) || 1))) : '3'; const list = el('div',undefined,'grid');
  view.append(field('Kỹ năng',skill),field(isZh() ? 'Cấp HSK tối đa' : 'Độ khó tối đa',level),list);
  let loadVersion = 0;
  async function load() {
    const version = ++loadVersion, data = await api(`/study?exam=${profile.exam}&skill=${skill.value}&${isZh() ? 'hsk_level' : 'level'}=${level.value}`);
    if (!view.isConnected || version !== loadVersion) return;
    list.replaceChildren();
    for (const item of data.items) {
      const card = el('section',undefined,'card'); card.append(el('h3',item.title),el('p',`${skillNames[item.skill]} · ${isZh() ? `HSK ${item.hsk_level || item.level}` : isJa() ? `JLPT N${item.jlpt_level || item.level}` : `Level ${item.level}`}${item.id.startsWith('extensive-') && !isJa() ? ' · Tiếng Anh chung' : ''}`),button('Mở bài',() => openStudy(item))); list.append(card);
    }
    if (!data.items.length) list.append(el('p','Chưa có bài ở level này.'));
  }
  skill.addEventListener('change',() => { void load().catch(showError); }); level.addEventListener('change',() => { void load().catch(showError); }); await load();
}

function openStudy(item) {
  go(`#/study/${slug(item.id)}`);
  const view = shell(item.title,'Đọc/nghe để hiểu ý chính. Bắt đầu phiên, hoàn thành bài rồi ghi nhận thời gian.');
  const studyBadge = isJa() && jaDraftBadge(item); if (studyBadge) view.append(studyBadge);
  const mode = select(item.skill === 'reading' ? [['extensive','Đọc mở rộng'],['skim','Skimming · 60 giây'],['scan','Scanning · 30 giây']] : [['extensive','Nghe mở rộng']]);
  const status = el('p'), body = el('div'); body.hidden = true;
  const zhOn = isZh(), zhLookup = zhOn ? zhLookupBox() : null, jaOn = isJa(), jaLookup = jaOn && item.skill === 'reading' ? jaLookupBox() : null;
  const lookup = zhOn || jaOn ? null : addPhraseCard(body,'','',item.id,'Tra từ hoặc lưu cụm trong bài');
  let session, started, timer, active = false, lookupVersion = 0;
  async function lookupWord(word, sentence) {
    const version = ++lookupVersion;
    lookup.box.open = true; lookup.front.value = word;
    const mined = await mineWord(word,sentence,item.id);
    // A slower earlier lookup must not pair its meaning with the word clicked later.
    if (!view.isConnected || version !== lookupVersion) return;
    lookup.back.value = mined?.meaning || '';
    lookup.status.textContent = mined ? `${mined.meaning} · ${sentence} · ${mined.note}` : 'Chưa có nghĩa trong kho. Nhập nghĩa đã xác minh rồi lưu cụm.';
  }
  if (zhOn) body.append(zhToolbar());
  for (const passage of item.passages || []) {
    if (zhOn) { body.append(zhPassage(passage,zhLookup)); continue; }
    if (jaOn) { body.append(jaPassage(passage,jaLookup)); continue; }
    const text = el('p',undefined,'passage');
    appendWords(text,passage.text,lookupWord);
    body.append(text);
  }
  if (zhLookup) body.append(zhLookup.box);
  if (jaLookup) body.append(jaLookup.box);
  if (item.audio_script?.length) body.append(kbPlayButton('Nghe bài',() => speak(item.audio_script,jaOn ? ja.rateFor(item.jlpt_level) : undefined)),details('Transcript để đối chiếu',item.audio_script.map(l => l.text).join('\n')));
  const response = el('textarea'); response.rows = 3; response.placeholder = 'Một câu tóm tắt ý chính, hoặc thông tin bạn tìm được…'; const responseField = field('Ghi nhớ sau khi đọc/nghe',response); body.append(responseField);
  keepDraft(responseField,`study:${item.id}`);
  const finish = button('Hoàn thành và lưu thời gian',async () => {
    if (!session) return;
    const result = await api(`/study/${session.id}/finish`,'POST',{seconds:Math.floor((performance.now()-started)/1000)});
    active = false; clearInterval(timer); stopAudio(); finish.disabled = true; finish.dataset.keepDisabled = 'true';
    status.textContent = result.unit === 'char' ? `Đã lưu ${result.seconds} giây · ${result.words} chữ · ${Math.round(result.cpm)} chữ/phút (ước tính theo toàn bài).` : `Đã lưu ${result.seconds} giây · ${result.words} từ · ${Math.round(result.wpm)} từ/phút (ước tính theo toàn bài).`;
  });
  finish.disabled = true;
  const start = button('Bắt đầu phiên',async () => {
    session = await api('/study','POST',{item_id:item.id,mode:mode.value});
    if (!view.isConnected) return;
    started = performance.now(); active = true; body.hidden = false; mode.disabled = true; start.disabled = true; start.dataset.keepDisabled = 'true'; finish.disabled = false;
    const limit = mode.value === 'skim' ? 60 : mode.value === 'scan' ? 30 : 0;
    if (zhOn && item.skill === 'reading' && !limit) addCountdown(body,Math.max(60,Math.round(zh.countChars((item.passages || []).map(p => p.text).join('')) * .6)),'Định mức đọc (~100 chữ/phút)');
    status.textContent = limit ? `Còn ${limit} giây; ${mode.value === 'skim' ? 'tìm ý chính' : 'chọn một tên/số/ngày trong bài để định vị'}.` : 'Đang học…';
    timer = setInterval(() => {
      const elapsed = Math.floor((performance.now()-started)/1000);
      status.textContent = limit ? `Còn ${Math.max(0,limit-elapsed)} giây` : `Đã học ${clock(elapsed)}`;
      if (limit && elapsed >= limit) { clearInterval(timer); body.querySelectorAll('.passage').forEach(p => { p.hidden = true; }); status.textContent = 'Hết giờ. Ghi ý chính/thông tin tìm được rồi hoàn thành.'; }
    },1000);
  });
  view.prepend(field('Chế độ',mode),start,status); view.append(body,finish,button('← Chọn bài',renderStudy,true));
  const leave = event => { if (active) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload',leave);
  cleanups.push(() => { clearInterval(timer); window.removeEventListener('beforeunload',leave); });
}

function progressChart(title, points, unit) {
  const box = el('section',undefined,'card'); box.append(el('h2',title));
  if (!points.length) { box.append(el('p','Chưa có dữ liệu.','muted')); return box; }
  const list = el('div',undefined,'progress-chart'), max = Math.max(1,...points.map(p => p.value));
  for (const point of points) {
    const row = el('div',undefined,'chart-row'), bar = el('span',undefined,'chart-bar'); bar.style.width = `${Math.max(1,point.value/max*100)}%`;
    const track = el('span',undefined,'chart-track'); track.append(bar);
    row.append(el('span',point.label),track,el('strong',`${point.value} ${unit}`)); list.append(row);
  }
  box.append(list); return box;
}

async function renderPracticeList(skillFilter = null) {
  if (skillFilter) { page = 'learn'; go(`#/learn/${skillFilter}/practice`); }
  const view = shell(skillFilter ? `Luyện ${skillNames[skillFilter]}` : 'Luyện tập từng phần', 'Chọn một dạng bài, tập trung làm và xem lời giải ngay sau khi nộp.');
  const data = await api(`/catalog?exam=${profile.exam}`);
  if (!view.isConnected) return;
  const mode = select([['adaptive','Theo điểm yếu'],['drill','Theo phần đã chọn'],['mixed','Trộn dạng trong cùng kỹ năng']]);
  view.append(field('Cách chọn bài',mode));
  // HSK: pick the level (default every level up to the target) and the question form; both are sent to /practice.
  const top = Math.min(7,Math.max(1,Number(profile.target) || 1));
  const level = select([['','Mọi cấp ≤ mục tiêu'],...Array.from({length:top},(_,i) => [String(i + 1),i === 6 ? 'HSK 7–9' : `HSK ${i + 1}`])]);
  const qtype = select([['','Mọi dạng câu'],['mcq','Chọn đáp án (A/B/C)'],['judge','Đúng/sai (对/错)'],['matching','Ghép A–F'],['gap','Điền chữ / pinyin'],['order','Sắp xếp câu'],['arrange','Sắp xếp từ']]);
  if (isZh()) { const filters = el('div',undefined,'zh-filters'); filters.append(field('Cấp HSK',level),field('Dạng câu',qtype)); view.append(filters,zhToolbar()); }
  // JLPT: levels run N5..N{target}; items are grouped by mondai prefix instead of by skill.
  const jaTop = Math.min(5,Math.max(1,Number(profile.target) || 5)), jaLevel = select([['','Mọi cấp ≥ mục tiêu'],...Array.from({length:6 - jaTop},(_,i) => [String(5 - i),`JLPT N${5 - i}`])]);
  if (isJa()) { void jaLoadLevels(); const filters = el('div',undefined,'zh-filters'); filters.append(field('Cấp JLPT',jaLevel)); view.append(filters); }
  const lists = el('div'); view.append(lists);
  const skills = isZh() ? [['listening','Nghe hiểu'],['reading','Đọc hiểu'],['writing','Viết (câu khách quan)']] : [['listening','Nghe hiểu'],['reading','Đọc hiểu']];
  const groups = isJa() ? JA_GROUPS.map(([title,test]) => [title,s => test(s.section)]) : skills.filter(([skill]) => !skillFilter || skill === skillFilter).map(([skill,title]) => [title,s => s.skill === skill]);
  const draw = () => {
    lists.replaceChildren();
    for (const [title,match] of groups) {
      lists.append(el('h2',title,'section-header'));
      const grid = el('div',undefined,'grid');
      const koCount = s => Object.entries(s.levels || {}).reduce((n,[l,c]) => n + (Number(l) <= Number(profile.target) ? c : 0),0);
      const sections = data.sections.map(s => ({...s,count:isKo() ? koCount(s) : isZh() && level.value ? s.levels?.[level.value] || 0 : isJa() && jaLevel.value ? s.levels?.[jaLevel.value] || 0 : s.items})).filter(s => match(s) && s.practice !== false && s.count > 0 && (!isZh() || !qtype.value || (s.qtypes || []).includes(qtype.value)));
      for (const section of sections) {
        const card = el('section',undefined,'card');
        card.append(el('p',profile.exam.toUpperCase(),'eyebrow'),el('h3',section.name_vi),el('p',(isZh() && level.value) || (isJa() && jaLevel.value) ? `${section.count} bài ở cấp này` : isKo() ? `${section.count} bài đến cấp ${profile.target}` : `${section.items} bài · ${section.questions} câu hỏi`,'muted'),...((isJa() || isKo()) && section.drafts > 0 ? [Object.assign(el('small','Bản nháp','ja-draft'),{title:'AI đã rà, chưa có người bản ngữ rà'})] : []),button('Luyện phần này →',async () => {
          const attempt = await api('/practice','POST',{exam:profile.exam,skill:section.skill,section:section.section,mode:mode.value,...(isZh() && level.value ? {hsk_level:Number(level.value)} : {}),...(isZh() && qtype.value ? {qtype:qtype.value} : {}),...(isJa() && jaLevel.value ? {jlpt_level:Number(jaLevel.value)} : {})});
          if (view.isConnected) renderAttempt(attempt);
        })); grid.append(card);
      }
      if (!sections.length) grid.append(el('p',(isZh() && (level.value || qtype.value)) || (isJa() && jaLevel.value) ? 'Chưa có bài khớp cấp/dạng câu này.' : 'Nội dung đang được bổ sung.','empty'));
      lists.append(grid);
    }
  };
  level.addEventListener('change',draw); qtype.addEventListener('change',draw); jaLevel.addEventListener('change',draw); draw();
}

const englishVoices = voices => voices.filter(v => /^en(?![a-z])/i.test(v.lang));
const FEMALE_VOICE = /\b(female|zira|jenny|aria|sonia|libby|maisie|natasha|clara|neerja|michelle|ana|ava|emma|hazel|susan|heather|linda|catherine|samantha|karen|moira|tessa|nancy)/i, MALE_VOICE = /\b(male|david|mark|guy|ryan|thomas|william|liam|george|james|richard|prabhat|ravi|daniel|brian|andrew|christopher|eric|roger|steffan|sean)/i;
// Speakers of one accent get different voices, or a different pitch when only one is installed.
function englishVoice(map, line, voices) {
  const lang = line.voice || voiceTag(), same = voices.filter(v => v.lang.replace('_','-') === lang), pick = globalThis.EnglishPathCjk?.voiceFor;
  if (line.pick != null) { const pool = englishVoices(voices); if (pool.length) return {voice:pool[line.pick % pool.length],pitch:1}; }
  if (!line.speaker || !pick) return {voice:same[0] || null,pitch:1};
  return pick(map,line,same.length ? same : englishVoices(voices),FEMALE_VOICE,MALE_VOICE);
}
// Background noise for listening practice; it stops with the speech.
let listeningNoise = null;
const listenSetup = {accent:'',speed:'0.9',noise:'0'};
function stopNoise() { const context = listeningNoise; listeningNoise = null; void context?.close?.().catch(() => {}); }
function startNoise(level) {
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext, brown = globalThis.EnglishPathExperience?.brownNoise;
  if (!level || !Context || !brown) return;
  const context = new Context(), length = Math.round(context.sampleRate * 6), buffer = context.createBuffer(1,length,context.sampleRate);
  buffer.copyToChannel(brown(length,Math.round(context.sampleRate / 2)),0);
  const source = context.createBufferSource(), gain = context.createGain();
  source.buffer = buffer; source.loop = true; gain.gain.value = level; source.connect(gain).connect(context.destination); source.start();
  listeningNoise = context;
}
function playPractice(lines) {
  speak(listenSetup.accent ? lines.map(line => ({...line,voice:listenSetup.accent})) : lines,Number(listenSetup.speed));
  startNoise(Number(listenSetup.noise));
}
function listeningConditions() {
  const box = el('details'), grid = el('div',undefined,'grid'); box.append(el('summary','Điều kiện nghe: giọng vùng, tốc độ, tiếng ồn'));
  const accent = select([['','Theo bài'],['en-US','Mỹ'],['en-GB','Anh'],['en-AU','Úc'],['en-CA','Canada'],['en-IN','Ấn Độ']]);
  const speed = select([['0.8','Chậm · 0,8×'],['0.9','Vừa · 0,9×'],['1','Chuẩn · 1×'],['1.15','Nhanh · 1,15×']]);
  const noise = select([['0','Không'],['0.08','Nhẹ'],['0.2','Vừa'],['0.4','Ồn']]);
  // An accent the device cannot speak would silently fall back to another voice.
  const mark = () => {
    const langs = new Set((window.speechSynthesis?.getVoices() || []).map(v => v.lang.replace('_','-')));
    for (const option of accent.options) { option.disabled = !!option.value && !langs.has(option.value); option.textContent = option.textContent.replace(' (máy chưa có giọng)','') + (option.disabled ? ' (máy chưa có giọng)' : ''); }
    if (accent.selectedOptions[0]?.disabled) accent.value = listenSetup.accent = '';
  };
  for (const [node,key] of [[accent,'accent'],[speed,'speed'],[noise,'noise']]) { node.value = listenSetup[key]; node.addEventListener('change',() => { listenSetup[key] = node.value; stopAudio(); }); }
  mark(); window.speechSynthesis?.addEventListener?.('voiceschanged',mark); cleanups.push(() => window.speechSynthesis?.removeEventListener?.('voiceschanged',mark));
  grid.append(field('Giọng vùng',accent),field('Tốc độ đọc',speed),field('Tiếng ồn nền',noise));
  box.append(grid,el('p','Nghe đúng từ 85% trở lên thì tăng một điều kiện: nhanh hơn, đổi giọng vùng hoặc thêm tiếng ồn. Thi thử không dùng các mục này.','footnote'));
  return box;
}
function speak(lines, rate = .9, onLine = () => {}) {
  if (isZh()) return speakZh(lines,rate,onLine);
  if (isJa()) return speakJa(lines,rate,onLine);
  if (isKo()) return speakKo(lines,rate,onLine);
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) throw new Error('Trình duyệt chưa hỗ trợ đọc văn bản. Hãy dùng Chrome hoặc Edge.');
  const release = experience?.hold('speech');
  stopAudio();
  speechRelease = release;
  const voices = speechSynthesis.getVoices();
  const epoch = speechEpoch;
  let index = 0;
  const speakers = new Map();
  function finish() { release?.(); if (speechRelease === release) speechRelease = null; if (epoch === speechEpoch) stopNoise(); }
  function next() {
    if (epoch !== speechEpoch || index >= lines.length) { finish(); return; }
    const line = lines[index++];
    onLine(index - 1);
    const utterance = new SpeechSynthesisUtterance(line.text);
    utterance.lang = line.voice || voiceTag();
    const choice = englishVoice(speakers,line,voices);
    utterance.voice = choice.voice; utterance.pitch = choice.pitch;
    if (choice.voice) utterance.lang = choice.voice.lang;
    utterance.rate = rate;
    utterance.onend = next;
    utterance.onerror = event => { finish(); if (epoch === speechEpoch && !['interrupted','canceled'].includes(event.error)) showError(new Error('Không phát được giọng đọc. Kiểm tra giọng tiếng Anh trên thiết bị.')); };
    try { speechSynthesis.speak(utterance); } catch (error) { finish(); showError(error); }
  }
  next();
}

// Chinese uses the browser's zh-CN voices; without one the transcript is shown so the lesson stays usable.
async function speakZh(lines, rate, onLine) {
  stopAudio(); const epoch = speechEpoch, release = experience?.hold('speech'), status = document.querySelector('#speech-status');
  speechRelease = release;
  const finish = () => { release?.(); if (speechRelease === release) speechRelease = null; };
  try {
    await zh.ready();
    if (epoch !== speechEpoch) return;
    const result = await zh.speak(lines,{rate,onLine,isCancelled:() => epoch !== speechEpoch});
    if (!result.ok && epoch === speechEpoch) {
      if (status) {
        const noVoice = result.reason === 'no-voice' || result.reason === 'unsupported', tail = zhHideScript ? ' Transcript chỉ hiện sau khi nộp bài.' : ' Transcript:';
        const reason = (noVoice ? 'Thiết bị chưa có giọng đọc tiếng Trung (zh-CN). Cài giọng tại Settings → Time & Language → Speech (Windows) hoặc dùng Edge.' : 'Không phát được giọng đọc tiếng Trung.') + tail;
        status.hidden = false; status.replaceChildren(el('span',reason),...(zhHideScript ? [] : [el('span',lines.map(line => line.text).join('\n'),'zh-transcript')]));
      } else showError(new Error('Không phát được giọng đọc tiếng Trung.'));
    } else if (status && epoch === speechEpoch) status.hidden = true;
  } finally { finish(); }
}

// Japanese uses the browser's ja-JP voices; without a voice the transcript is shown.
async function speakJa(lines, rate, onLine) {
  stopAudio(); const epoch = speechEpoch, release = experience?.hold('speech'), status = document.querySelector('#speech-status');
  speechRelease = release;
  const finish = () => { release?.(); if (speechRelease === release) speechRelease = null; };
  try {
    await ja.ready();
    if (epoch !== speechEpoch) return;
    const result = await ja.speak(lines,{rate,onLine,isCancelled:() => epoch !== speechEpoch});
    if (!result.ok && epoch === speechEpoch) {
      if (status) {
        const noVoice = result.reason === 'no-voice' || result.reason === 'unsupported', tail = jaHideScript ? ' Transcript chỉ hiện sau khi nộp bài.' : ' Transcript:';
        const reason = (noVoice ? 'Thiết bị chưa có giọng đọc tiếng Nhật (ja-JP). Cài giọng tại Settings → Time & Language → Speech (Windows) hoặc dùng Edge.' : 'Không phát được giọng đọc tiếng Nhật.') + tail;
        status.hidden = false; status.replaceChildren(el('span',reason),...(jaHideScript ? [] : [el('span',lines.map(line => ja.plain(line.text)).join('\n'),'zh-transcript')]));
        status.lang = 'ja';
      } else showError(new Error('Không phát được giọng đọc tiếng Nhật.'));
    } else if (status && epoch === speechEpoch) status.hidden = true;
  } finally { finish(); }
}

// Korean uses the browser's ko-KR voices; without a voice the transcript is shown.
async function speakKo(lines, rate, onLine) {
  stopAudio(); const epoch = speechEpoch, release = experience?.hold('speech'), status = document.querySelector('#speech-status');
  speechRelease = release;
  const finish = () => { release?.(); if (speechRelease === release) speechRelease = null; };
  try {
    await ko.ready();
    if (epoch !== speechEpoch) return;
    const result = await ko.speak(lines,{rate,onLine,isCancelled:() => epoch !== speechEpoch});
    if (!result.ok && epoch === speechEpoch) {
      if (status) {
        const noVoice = result.reason === 'no-voice' || result.reason === 'unsupported';
        const reason = (noVoice ? 'Thiết bị chưa có giọng đọc tiếng Hàn (ko-KR). Cài giọng tại Settings → Time & Language → Speech (Windows) hoặc dùng Edge.' : 'Không phát được giọng đọc tiếng Hàn.') + ' Transcript:';
        status.hidden = false; status.replaceChildren(el('span',reason),el('span',lines.map(line => line.text).join('\n'),'zh-transcript'));
        status.lang = 'ko';
      } else showError(new Error('Không phát được giọng đọc tiếng Hàn.'));
    } else if (status && epoch === speechEpoch) status.hidden = true;
  } finally { finish(); }
}

async function openAttempt(id) {
  const previous = root.firstElementChild, data = await api(`/practice/${id}`);
  if (previous?.isConnected) renderAttempt(data);
}

function transcriptAnnotations(item, result, lines) {
  const annotations = lines.map(() => ({evidence:[],distractors:[]}));
  if (!result) return annotations;
  const tokens = text => String(text || '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const contains = (text,phrase) => phrase.length > 0 && ` ${text.join(' ')} `.includes(` ${phrase.join(' ')} `);
  const spoken = lines.map(line => tokens(line.text));
  for (const [index,question] of item.questions.entries()) {
    const feedback = result.feedback?.find(f => f.id === question.id);
    if (!feedback) continue;
    const answers = new Set(String(feedback.answer || '').split(/\s*\/\s*/u));
    const correct = (question.options || []).filter((_,i) => answers.has(question.labels?.[i]));
    const evidence = [feedback.evidence,...correct].filter(Boolean).map(tokens);
    const distractors = correct.length ? (question.options || []).filter((_,i) => !answers.has(question.labels?.[i])).map(tokens) : [];
    spoken.forEach((line,i) => {
      if (evidence.some(phrase => contains(line,phrase) || (line.length >= 3 && contains(phrase,line)))) annotations[i].evidence.push(index+1);
      if (distractors.some(phrase => contains(line,phrase))) annotations[i].distractors.push(index+1);
    });
  }
  return annotations;
}

// Hint ladder (practice only): level 1 then 2; level 3 is the explanation shown after submitting.
function hintBox(attemptId,questionId) {
  const box = el('div',undefined,'hints'); let level = 0;
  const ask = button('Gợi ý',async () => {
    const hint = await api('/hints/reveal','POST',{attempt_id:attemptId,question_id:questionId,level:level + 1});
    level = hint.level;
    ask.before(el('p',`Gợi ý ${level}: ${hint.text}`,'muted'));
    if (level === 1) { ask.textContent = 'Gợi ý thêm'; if (hint.draft) box.prepend(el('small','Gợi ý do AI soạn, chưa được rà. Câu dùng gợi ý không tính vào năng lực ước tính.')); }
    else ask.hidden = true;
  },true);
  box.append(ask);
  return box;
}

// Free follow-up question, offered only on answered questions and only when AI is configured.
function hintAsk(box,status,attemptId,itemId,questionId) {
  void status.then(state => {
    if (!state.enabled) return;
    const wrap = el('div',undefined,'hint-ask'), input = el('textarea'), reply = el('p');
    input.maxLength = 500; input.placeholder = 'Còn chưa rõ? Hỏi AI về câu này.'; input.setAttribute('aria-label','Câu hỏi thêm cho AI');
    reply.setAttribute('aria-live','polite');
    wrap.append(input,button('Hỏi AI',async () => {
      if (input.value.trim().length < 3) { input.focus(); return; }
      reply.textContent = 'Đang hỏi AI…';
      try { reply.textContent = (await api('/hints/ask','POST',{attempt_id:attemptId,item_id:itemId,question_id:questionId,text:input.value})).answer; }
      catch (error) { reply.textContent = ''; throw error; }
    },true),reply);
    box.append(wrap);
  });
}
const hintStatus = () => api('/hints/status').catch(() => ({enabled:false}));

// The usual slip in these two formats: treating "contradicted" and "not mentioned" as the same thing.
function notGivenTip(type, feedback) {
  if (feedback.correct || !['tfng','ynng'].includes(type)) return '';
  const no = type === 'tfng' ? 'FALSE' : 'NO', short = value => ({F:no,N:no,NG:'NOT GIVEN'})[value] || value;
  const mine = short(String(feedback.response || '').trim().toUpperCase()), key = short(String(feedback.answer || '').trim().toUpperCase());
  if (mine === no && key === 'NOT GIVEN') return `Bạn chọn ${no} nhưng bài không nói tới điều này. ${no} cần một câu trong bài nói ngược lại.`;
  if (mine === 'NOT GIVEN' && key === no) return `Bạn chọn NOT GIVEN nhưng bài có câu nói ngược lại, nên đáp án là ${no}.`;
  return '';
}

// pace: target seconds per question of a timed part drill (from the pacing report).
function renderAttempt(attempt, pace = 0) {
  stopAudio();
  page = attempt.topic_id ? 'topics' : 'practice';
  go(`#/practice/${attempt.attempt_id}`);
  const {item,result} = attempt;
  const aiHints = result ? hintStatus() : null;
  const audioLines = [...(item.audio_script || [])];
  if (item.options_audio_only) audioLines.splice(0,audioLines.length,...practiceAudio(item));
  const view = shell(item.title,`${item.foundation ? 'Nền tảng dùng chung · không phải đề thi' : item.exam.toUpperCase() + (item.hsk_level ? ' ' + (item.hsk_level === 7 ? '7–9' : item.hsk_level) : item.jlpt_level ? ' N' + item.jlpt_level : item.topik_level ? ' cấp ' + item.topik_level : '') + ' · ' + item.section} · ${item.questions.length} câu`);
  // Chinese has no spaces: reading is budgeted per Han character (~100/min) and listening per spoken character (~4/s).
  const hanLength = lines => zh.countChars(lines.map(line => line.text ?? line).join(''));
  const zhReadText = [item.context,...(item.passages || []).map(p => p.text),...item.questions.flatMap(q => [q.prompt,...(q.options || [])])].join('');
  const zhOn = isZh(), shared = zhOn && zhSharedBank(item), lookup = zhOn && item.skill === 'reading' ? zhLookupBox() : null;
  const jaOn = isJa(), jaLookup = jaOn && item.skill === 'reading' && item.section.startsWith('r_') ? jaLookupBox() : null, jaRate = jaOn ? ja.rateFor(item.jlpt_level) : undefined;
  // TOPIK I plays every listening passage twice; lookup opens for listening only once the transcript does.
  const koOn = isKo(), koLookup = koOn && (item.skill === 'reading' || result) ? koLookupBox() : null, koRate = koOn ? ko.rateFor(item.topik_level) : undefined;
  if (koOn && item.draft) view.append(el('small','Chưa rà: chưa có người bản ngữ kiểm tra.','muted ko-draft'));
  if (jaOn) { jaHideScript = !result; cleanups.push(() => { jaHideScript = false; }); const badge = jaDraftBadge(item); if (badge) view.append(badge); }
  if (zhOn) { zhHideScript = !result; cleanups.push(() => { zhHideScript = false; }); view.append(zhToolbar()); }
  if (!result && pace) addCountdown(view,pace * item.questions.length,`Luyện nhịp: ${pace} giây/câu`);
  else if (!result && item.skill === 'reading') addCountdown(view,isZh() ? Math.max(60,Math.round(zh.countChars(zhReadText) * .6) + item.questions.length * 20) : item.exam === 'ielts' ? 1200 : item.questions.length * 60,'Định mức đọc (~100 chữ/phút)');
  else if (!result && item.skill === 'listening') addCountdown(view,isZh() ? Math.max(60,Math.round(hanLength(audioLines) * .25) + item.questions.length * 20) : jaOn ? Math.max(60,Math.round(audioLines.map(line => line.text || '').join('').length * .25) + item.questions.length * 20) : Math.max(60,Math.round(audioLines.map(line => line.text ?? line).join(' ').split(/\s+/).length * .4) + item.questions.length * 15),'Định mức nghe');
  if (!result && item.skill === 'listening') view.append(el('p','Trước khi nghe: đọc câu hỏi, dự đoán loại thông tin (tên, số, thời gian, lý do) và chú ý câu tự sửa.','card'));
  if (!studyFlow?.flowing()) view.append(button(attempt.topic_id ? '← Về chủ đề' : '← Chọn phần khác',() => attempt.topic_id ? openTopic(attempt.topic_id) : navigate('practice'),true));
  if (item.context) view.append(zhOn ? zhPassage({text:item.context},lookup) : koOn ? koPassage(item.context,koLookup) : el('p',item.context,'passage'));
  if (item.image) appendImage(view,item.image);
  if (item.image_description && (!item.image || result)) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
  if (item.graphic) view.append(el('pre',item.graphic,'passage'));
  if (audioLines.length) {
    const audio = el('div',undefined,'audio');
    audio.append(el('p','Nghe đoạn hội thoại / bài nói'),kbMark(button(koOn ? '▶ Phát bài nghe (2 lần)' : '▶ Phát bài nghe',() => zhOn || jaOn || koOn ? speak(koOn ? [...audioLines,...audioLines] : audioLines,koOn ? koRate : jaRate) : playPractice(audioLines)),'play'),document.createTextNode(' '),button('Dừng',stopAudio,true),el('p','Giọng đọc tổng hợp phụ thuộc thiết bị; transcript mở sau khi nộp.','footnote'));
    if (!zhOn && !jaOn && !koOn) audio.append(listeningConditions());
    view.append(audio);
  }
  const numbered = (passage,index) => shared && passage.label === String(index + 1);
  const mineStatus = el('p',undefined,'muted'); mineStatus.setAttribute('role','status');
  const mines = !!result && !zhOn && !jaOn && !koOn && langOf() === 'en';
  const mine = async (word,sentence) => {
    const mined = await mineWord(word,sentence,item.id);
    mineStatus.textContent = mined ? `${word}: ${mined.meaning} · ${mined.note}` : `${word}: chưa có trong kho từ vựng.`;
  };
  const enPassage = text => { if (!mines) return el('div',text,'passage'); const node = el('div',undefined,'passage'); appendWords(node,text,mine); return node; };
  if (shared) view.append(zhBank(item.questions[0]));
  for (const [index,passage] of (item.passages || []).entries()) {
    if (numbered(passage,index)) continue;
    if (passage.label) view.append(el('h2',passage.label));
    view.append(zhOn ? zhPassage(passage,lookup) : jaOn ? jaPassage(passage,jaLookup) : koOn ? koPassage(passage.text,koLookup) : enPassage(passage.text));
  }
  if (mines && item.passages?.length) view.append(mineStatus);
  let readAt = null;
  if (!result && item.skill === 'reading' && item.passages?.length) {
    const read = button('Đã đọc xong bài · đo tốc độ đọc',() => { readAt = performance.now(); read.dataset.keepDisabled = 'true'; read.textContent = 'Đã ghi thời gian đọc'; },true);
    view.append(read);
  }
  if (koLookup && item.skill === 'reading') view.append(koLookup.box);
  if (lookup) view.append(lookup.box);
  if (jaLookup) view.append(jaLookup.box);
  const form = el('form',undefined,'card');
  if (zhOn || jaOn) form.addEventListener('keydown',event => { if (event.key === 'Enter' && (zhOn ? zh : ja).composing(event)) event.preventDefault(); });
  const inputs = new Map();
  const evidenceInputs = new Map();
  const ratings = {};
  for (const [index,question] of item.questions.entries()) {
    const field = el('fieldset',undefined,'question');
    if (zhOn) zhFillQuestion(field,{item,question,name:`question-${index}`,number:index + 1,value:result?.feedback[index]?.response || '',disabled:!!result,shared,passage:shared ? (item.passages || []).find((p,i) => numbered(p,i)) ?? null : null,lookup});
    else if (jaOn) jaFillQuestion(field,{item,question,name:`question-${index}`,number:index + 1,value:result?.feedback[index]?.response || '',disabled:!!result});
    else field.append(el('legend',`${index+1}. ${question.prompt || 'Chọn câu trả lời đúng'}`));
    if (zhOn || jaOn) { /* rendered above */ }
    else if (question.labels.length) {
      for (const [optionIndex,label] of question.labels.entries()) {
        const option = el('label',undefined,'option');
        const input = document.createElement('input');
        input.type = 'radio'; input.name = `question-${index}`; input.value = label; input.disabled = !!result;
        if (result?.feedback[index]?.response === label) input.checked = true;
        option.append(input,el('span',item.options_audio_only && !result ? label : `${label}${question.options[optionIndex] ? `${koOn ? '' : '.'} ${question.options[optionIndex]}` : ''}`)); field.append(option);
      }
    } else {
      const input = document.createElement('input');
      input.type = 'text'; input.name = `question-${index}`; input.maxLength = 1000; input.autocomplete = 'off'; input.disabled = !!result;
      input.setAttribute('aria-label',`Đáp án câu ${index+1}`);
      input.value = result?.feedback[index]?.response || '';
      field.append(input);
      if (question.word_limit) field.append(el('small',question.word_limit));
    }
    inputs.set(question.id,`question-${index}`);
    if (!result && item.hint_questions?.includes(question.id)) field.append(hintBox(attempt.attempt_id,question.id));
    if (!result) field.append(rvRating(undefined,sure => { ratings[question.id] = sure; }));
    if (!result && item.skill === 'reading' && item.section !== 'part5' && item.section !== 'r1_blank' && (!jaOn || item.section.startsWith('r_'))) {
      const evidence = el('textarea'); evidence.maxLength = 4000; if (zhOn) evidence.lang = 'zh-CN'; if (jaOn) evidence.lang = 'ja'; if (koOn) evidence.lang = 'ko';
      evidence.placeholder = 'Bôi đen câu trong bài đọc rồi bấm Lấy câu đã chọn, hoặc nhập trực tiếp.';
      field.append(window.document.createTextNode('Bằng chứng cho đáp án'),evidence,button('Lấy câu đã chọn',() => {
        const selection = window.getSelection();
        if (selection && view.contains(selection.anchorNode) && view.contains(selection.focusNode) && selection.toString().trim()) evidence.value = (jaOn ? jaSelectedText() : selection.toString()).slice(0,4000);
      },true));
      evidenceInputs.set(question.id,evidence);
    }
    if (result) {
      const feedback = result.feedback.find(f => f.id === question.id);
      if (feedback) {
        const box = el('div',undefined,`feedback${feedback.correct ? ' correct' : ''}`);
        box.append(el('strong',`${feedback.correct ? 'Đúng' : 'Cần xem lại'} · Đáp án: ${feedback.answer}${feedback.answer_text ? ` · ${feedback.answer_text}` : ''}`),el('p',feedback.explanation_vi));
        if (feedback.answer_pinyin) box.append(zhPy(feedback.answer_pinyin));
        if (feedback.zh) box.append(zhFeedback(feedback.zh));
        const order = jaOn && feedback.star_order ? jaStarOrder(question,feedback.star_order) : null; if (order) box.append(order);
        if (feedback.evidence) box.append(el('p',`Bằng chứng: ${feedback.evidence}`));
        if (feedback.trap_vi) box.append(el('p',`Lưu ý: ${feedback.trap_vi}`));
        const notGiven = notGivenTip(question.type,feedback); if (notGiven) box.append(el('p',notGiven));
        if (feedback.selected_evidence) box.append(el('p',`Bạn đã chọn: ${feedback.selected_evidence} · ${feedback.evidence_match ? `khớp bằng chứng · ${feedback.correct ? 'định vị và hiểu đúng' : 'đã định vị; kiểm tra cách hiểu/paraphrase'}` : 'cần luyện định vị thông tin'}`));
        if (feedback.evidence && !koOn) {
          addParaphraseSuggestions(box,question.prompt || '',feedback.evidence,item.id);
          addRelationSuggestions(box,question.prompt || '',feedback.evidence,item.id);
          addPhraseCard(box,question.prompt || '',feedback.evidence,item.id,'Đối chiếu câu hỏi ↔ bằng chứng; chọn cụm tương đương để ôn');
        }
        if (feedback.hinted) box.append(el('p','Đã dùng gợi ý: câu này không tính vào năng lực ước tính.','muted'));
        hintAsk(box,aiHints,attempt.attempt_id,item.id,question.id);
        rvMarkRating(box,feedback);
        field.append(box);
      }
    }
    form.append(field);
  }
  let draft = null, queued = false;
  if (!result) {
    const shownAt = performance.now(); firstQuestion.shown();
    const submit = el('button','Nộp bài & xem lời giải','btn'); submit.type = 'submit'; form.append(submit);
    form.append(el('p','Câu bỏ trống được tính là chưa đúng.','footnote'));
    form.addEventListener('submit',async event => {
      event.preventDefault(); submit.disabled = true; stopAudio();
      const data = new FormData(form);
      try {
        const answers = Object.fromEntries([...inputs].map(([id,name]) => [id,data.get(name) || '']));
        const evidence = evidenceInputs.size ? Object.fromEntries([...evidenceInputs].map(([id,input]) => [id,input.value.trim()])) : undefined;
        const graded = await submitOrQueue('practice_submit',`/practice/${attempt.attempt_id}/submit`,{answers,evidence,confidence:ratings,elapsed_ms:Math.round(performance.now() - shownAt),...(readAt ? {reading_ms:Math.round(readAt - shownAt)} : {})},`Bài luyện tập #${attempt.attempt_id}`);
        if (!graded) { queued = true; return; }
        draft?.clear();
      if (view.isConnected) {
        renderAttempt({...attempt,result:graded});
        experience?.feedback('complete','Đã hoàn thành bài luyện. Cùng xem bằng chứng và chữa những câu còn vướng nhé.',`practice:${attempt.attempt_id}`);
        window.scrollTo({top:0,behavior:experience?.state().reducedMotion ? 'auto' : 'smooth'});
      }
      } catch (error) { showError(error); }
      finally { submit.disabled = queued; }
    });
  }
  if (result) {
    const summary = el('section',undefined,'card hero');
    summary.append(el('p','Hoàn thành bài luyện','eyebrow'),el('h2',`${result.correct}/${result.total} câu trả lời đúng`),el('small',result.score.note_vi));
    if (result.score.value != null) summary.append(el('p',`Điểm quy đổi tham khảo: ${result.score.value}`));
    if (result.reading_wpm != null) summary.append(el('p',`${Math.round(result.reading_wpm)} ${result.reading_unit === 'char' ? 'chữ' : 'từ'}/phút · ${result.reading_marked ? 'tính tới lúc bạn bấm đã đọc xong' : 'gồm thời gian trả lời câu hỏi'}`));
    view.append(summary);
  }
  view.append(form);
  if (!result) draft = keepDraft(form,`practice:${attempt.attempt_id}`);
  if (result && audioLines.length) {
    const transcript = el('details',undefined,'card'); transcript.append(el('summary','Transcript'));
    const annotations = transcriptAnnotations(item,result,audioLines);
    const paragraphs = audioLines.map((line,index) => {
      const node = el('p',undefined,'transcript-line'), tags = annotations[index], notes = [];
      if (jaOn) { const body = el('span',line.speaker ? `${line.speaker}: ` : ''); body.append(jaRich(line.furigana || line.text)); node.append(body); } else if (koOn) { const body = el('span',line.speaker ? `${line.speaker}: ` : ''); koTappable(body,line.text,koLookup); node.append(body); }
      else if (mines) { const body = el('span',line.speaker ? `${line.speaker}: ` : ''); appendWords(body,line.text,mine); node.append(body); }
      else node.append(el('span',`${line.speaker ? `${line.speaker}: ` : ''}${line.text}`));
      if (line.pinyin) node.append(zhPy(line.pinyin));
      if (tags.evidence.length) { node.classList.add('transcript-evidence'); notes.push(`Bằng chứng/đáp án · Câu ${tags.evidence.join(', ')}`); }
      if (tags.distractors.length) { node.classList.add('transcript-distractor'); notes.push(`Trùng phương án nhiễu · Câu ${tags.distractors.join(', ')}`); }
      if (notes.length) node.append(el('small',notes.join(' — '),'transcript-tags'));
      return node;
    });
    transcript.append(button('▶ Nghe kèm transcript',() => {
      transcript.open = true;
      speak(audioLines,jaOn ? jaRate : koOn ? koRate : .9,index => paragraphs.forEach((node,i) => { node.classList.toggle('transcript-active',i === index); }));
    },true),el('p','Các câu khớp bằng chứng/đáp án và cụm trùng phương án nhiễu được đánh dấu để đối chiếu với lời giải.','footnote'),...paragraphs);
    if (mines) transcript.append(mineStatus);
    view.append(transcript);
    if (koLookup && item.skill !== 'reading') view.append(koLookup.box);
    const wrong = new Set(item.questions.flatMap((q,i) => result.feedback.find(f => f.id === q.id)?.correct === false ? [i + 1] : []));
    addListeningReview(view,item,annotations.flatMap((tags,i) => tags.evidence.some(n => wrong.has(n)) ? [i] : []));
  }
  if (result) { addReflection(view,{attempt_id:attempt.attempt_id}); addItemVocab(view,item); studyFlow?.done('practice'); }
}

// Tài liệu web is a section of the lessons page; #/resources stays as an alias that scrolls to it.
async function renderResources() { return renderLessons(true); }

// Attribution required by the licences of the word data (CC BY-SA, BSD, Unicode).
function koSources() {
  const node = el('details',undefined,'card ko-sources'), list = el('div',undefined,'stack'); node.append(el('summary','Nguồn dữ liệu'),list);
  let loaded = false;
  node.addEventListener('toggle',async () => {
    if (!node.open || loaded) return;
    loaded = true;
    try {
      const rows = await api('/sources');
      list.replaceChildren(...rows.map(s => {
        const item = el('p'), link = s.url ? el('a',s.title) : el('strong',s.title);
        if (s.url) { link.href = s.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
        item.append(link,el('small',` · ${s.licence} · ${s.attribution}`,'muted')); return item;
      }));
    } catch (error) { loaded = false; showError(error); }
  });
  return node;
}

async function resourcesSection(view) {
  if (isKo()) view.append(koSources());
  const exams = isZh() ? ['hsk'] : isJa() ? ['jlpt'] : isKo() ? ['topik'] : ['toeic','ielts'], examNames = {hsk:'HSK',jlpt:'JLPT',topik:'TOPIK',toeic:'TOEIC',ielts:'IELTS'};
  view.append(el('h2','Tài liệu web'),el('p',`Danh mục nguồn học ${exams.map(e => examNames[e]).join('/')}. Mở tài liệu gốc tại website; điều kiện truy cập và quyền sử dụng theo từng nguồn.`,'muted'));
  const results = await Promise.all(exams.map(exam => api(`/resources?exam=${exam}`)));
  if (!view.isConnected) return;
  const resources = [...new Map(results.flatMap(data => data.resources).map(r => [r.id,r])).values()];
  const providers = [...new Set(resources.map(r => r.provider))].sort();
  const exam = select(exams.length > 1 ? [['','Cả hai kỳ thi'],...exams.map(e => [e,examNames[e]])] : [['',examNames[exams[0]]]]);
  const provider = select([['','Tất cả nguồn'],...providers.map(name => [name,name])]);
  const skill = select([['','Tất cả kỹ năng'],['listening','Nghe'],['reading','Đọc'],['writing','Viết'],['speaking','Nói']]);
  const search = el('input'); search.type = 'search'; search.placeholder = 'Tìm đề mẫu, Task 2, handbook…';
  const filters = el('div',undefined,'grid'), count = el('p',undefined,'muted'), list = el('div',undefined,'grid');
  filters.append(...(exams.length > 1 ? [field('Kỳ thi tài liệu',exam)] : []),field('Nguồn tài liệu',provider),field('Kỹ năng tài liệu',skill),field('Tìm tài liệu',search));
  view.append(el('p',`${resources.length} mục · ${providers.length} website`, 'card'),filters,count,list);
  const accessNames = {free:'Truy cập miễn phí',free_registration:'Cần tài khoản miễn phí',free_limited:'Có phần miễn phí / tính năng giới hạn'};
  const kindNames = {practice:'Bài luyện',mock:'Thi thử',lesson:'Bài học',reference:'Tham khảo',reader:'Bài đọc'};
  function render() {
    const q = search.value.trim().toLowerCase();
    const filtered = resources.filter(r => (!exam.value || r.exam === exam.value || r.exam === 'both')
      && (!provider.value || r.provider === provider.value)
      && (!skill.value || r.skill === skill.value || r.skill === 'general')
      && (!q || `${r.title} ${r.provider} ${r.description_vi}`.toLowerCase().includes(q)));
    count.textContent = `${filtered.length} tài liệu phù hợp`;
    list.replaceChildren();
    for (const resource of filtered) {
      const card = el('section',undefined,'card');
      card.append(el('p',`${resource.provider} · ${resource.exam.toUpperCase()} · ${kindNames[resource.kind] || resource.kind}`,'eyebrow'),el('h3',resource.title),el('p',resource.description_vi),el('strong',accessNames[resource.access] || resource.access));
      if (resource.check_note_vi) card.append(el('p',resource.check_note_vi,'muted'));
      card.append(el('small',resource.verified_at ? `Đã kiểm tra liên kết: ${resource.verified_at.split('-').reverse().join('/')}` : 'Chưa kiểm tra lại liên kết.'));
      const link = el('a','Mở nguồn ↗','btn'); link.href = resource.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
      card.append(el('p'),link,details('Quyền sử dụng',resource.license_note_vi));
      list.append(card);
    }
    if (!filtered.length) list.append(el('p','Không có tài liệu phù hợp. Thử đổi nguồn, kỳ thi hoặc từ tìm kiếm.','empty'));
  }
  for (const control of [exam,provider,skill]) control.addEventListener('change',render);
  search.addEventListener('input',render); render();
}

async function renderLessons(toResources = false) {
  const view = shell('Thư viện bài học','Chiến lược làm bài và phương pháp học, giải thích bằng tiếng Việt.');
  const lessons = await api(`/lessons?exam=${profile.exam}&html=1`);
  if (!view.isConnected) return;
  for (const lesson of lessons) {
    const details = el('details',undefined,'card');
    const body = el('div',undefined,'lesson');
    // Built on first opening: the whole library at once is thousands of elements.
    details.addEventListener('toggle',() => {
      if (lesson.body_html) body.innerHTML = lesson.body_html; // Server escapes raw HTML and blocks active/remote image URLs.
      else body.textContent = lesson.body_md;
    },{once:true});
    details.append(el('summary',lesson.title));
    if (lesson.audio_clips?.length) {
      const controls = el('div',undefined,'stack'), status = el('p','','muted');
      status.setAttribute('role','status');
      controls.append(button(`Nghe bản thu (${lesson.audio_clips.length} đoạn)`,() => playLessonRecording(lesson.audio_clips,status),true),
        button('Dừng bản thu',stopAudio,true),status);
      details.append(controls);
    }
    details.append(body); view.append(details);
  }
  if (!lessons.length) view.append(el('p','Bài học đang được bổ sung.','empty'));
  const section = el('section',undefined,'resources-section'); section.id = 'resources-section'; view.append(section);
  await resourcesSection(section);
  if (toResources && section.isConnected) section.scrollIntoView();
}

async function playLessonRecording(clips,status) {
  stopAudio(); const epoch = speechEpoch, release = experience?.hold('speech');
  speechRelease = release;
  let pending = null, audio = null;
  speechCancel = () => { pending?.(); pending = null; status.textContent = 'Đã dừng bản thu.'; };
  try {
    for (let i = 0; i < clips.length && epoch === speechEpoch; i++) {
      const clip = clips[i];
      if (!/^\/api\/assets\/tooich-speech-[a-f0-9]+\.mp3$/.test(clip.url)) throw new Error('Đường dẫn bản thu không hợp lệ.');
      audio = new Audio(clip.url); speechAudio = audio;
      status.textContent = `Đoạn ${i+1}/${clips.length}: ${clip.text}`;
      await new Promise((resolve,reject) => {
        pending = resolve; audio.onended = resolve;
        audio.onerror = () => reject(new Error('Không phát được bản thu đã lưu.'));
        audio.play().catch(reject);
      });
      pending = null; audio.onended = null; audio.onerror = null;
    }
    if (epoch === speechEpoch) status.textContent = 'Đã nghe hết các đoạn có sẵn.';
  } catch (error) { if (epoch === speechEpoch) showError(error); }
  finally {
    if (audio) { audio.onended = null; audio.onerror = null; audio.pause(); audio.removeAttribute('src'); audio.load(); }
    release?.();
    if (epoch === speechEpoch) {
      speechCancel = null; speechAudio = null;
      if (speechRelease === release) speechRelease = null;
    }
  }
}

async function renderVocab(offset = 0) {
  const view = shell('Sổ từ vựng','Đọc nghĩa, nghe phát âm và học theo cụm từ trong ngữ cảnh.');
  const data = await api(`/vocab?exam=${profile.exam}&offset=${offset}`);
  if (!view.isConnected) return;
  view.append(el('p',`${data.total} từ · Trang ${Math.floor(offset/30)+1}`,'muted'));
  const grid = el('div',undefined,'grid');
  for (const word of data.words) {
    const card = el('article',undefined,'card');
    card.append(el('div',word.word,'word'),el('small',`${word.ipa} · ${word.pos}`),el('p',word.meaning_vi),el('p',word.example,'muted'));
    if (word.collocations.length) card.append(el('p',word.collocations.join(' · '),'vocab-note'));
    if (word.note_vi) card.append(el('p',word.note_vi,'vocab-note'));
    card.append(button('Nghe phát âm',() => speak([{text:word.word,voice:voiceTag()}]),true),button('Thêm vào ôn tập',async () => {
      await api('/srs','POST',{word:word.word});
      card.append(el('p','Đã thêm thẻ hai chiều; lịch ôn cũ được giữ.','muted'));
    },true));
    grid.append(card);
  }
  view.append(grid);
  const actions = el('div',undefined,'actions section-header');
  if (offset > 0) actions.append(button('← Trang trước',() => renderVocab(offset-30),true));
  if (offset+30 < data.total) actions.append(button('Trang sau →',() => renderVocab(offset+30),true));
  view.append(actions);
}

function addReflection(view, reference) {
  const form = el('form',undefined,'card stack');
  const reason = select([['listening','Không nghe ra'],['vocabulary','Chưa hiểu từ'],['time','Hết thời gian'],['trap','Mắc bẫy'],['grammar','Ngữ pháp'],['other','Khác']]);
  const note = el('textarea'); note.maxLength = 2000; note.rows = 2;
  const submit = el('button','Lưu tự đánh giá','btn'); submit.type = 'submit';
  form.append(el('h2','Bạn muốn cải thiện điều gì?'),field('Nguyên nhân chính',reason),field('Ghi chú cho lần sau',note),submit);
  form.addEventListener('submit',async event => {
    event.preventDefault(); submit.disabled = true;
    try {
      await api('/reflections','POST',{...reference,reason:reason.value,note:note.value});
      form.replaceChildren(el('p','Đã lưu tự đánh giá.','muted'));
    } catch (error) { showError(error); submit.disabled = false; }
  });
  view.append(form);
}

function addItemVocab(view, item) {
  if (!item.vocab?.length) return;
  const box = el('section',undefined,'card'); box.append(el('h2','Ôn từ trong bài'));
  for (const hint of item.vocab) {
    box.append(button(`${hint.word} · ${hint.meaning_vi}`,async () => {
      await api('/srs','POST',{word:hint.word,source_item:item.id});
      box.append(el('small',`Đã thêm ${hint.word}. `));
    },true));
  }
  view.append(box);
}

function renderDiff(data) {
  if (data.lang === 'ja') return jaDiff(data);
  const box = el('div',undefined,'diff');
  if (data.lang === 'ko') return koDiff(data,box);
  if (data.lang === 'zh') {
    box.append(el('p',`Khớp theo chữ: ${Math.round(data.accuracy * 100)}%`),zhDiffTokens(data.diff));
    if (data.pinyin) box.append(el('p',`Pinyin: ${data.pinyin}`,'muted'));
    if (data.traditional_typed) box.append(el('p','Bạn gõ chữ phồn thể; đã quy về giản thể khi chấm.','muted'));
    box.append(el('p',data.note_vi,'footnote')); return box;
  }
  box.append(el('p',`Khớp văn bản: ${Math.round(data.accuracy * 100)}%`));
  const labels = {ending_spelling:'đuôi từ',possible_homophone:'có thể đồng âm',missing_function_word:'thiếu từ chức năng',missing:'thiếu từ',extra:'thừa từ',substitution:'khác từ'};
  for (const part of data.diff) {
    const token = el('span',part.category === 'correct' ? part.expected : `${part.actual || '∅'} → ${part.expected || '∅'}`,part.category === 'correct' ? 'diff-correct' : 'diff-error');
    token.title = labels[part.category] || 'Đúng'; box.append(token,document.createTextNode(' '));
  }
  box.append(el('p',data.note_vi,'footnote')); return box;
}

// Silences of 0.25 s or more between the first and last spoken frame (the usual threshold in fluency research).
function speechPauses(samples, rate) {
  const step = Math.round(rate * .02), levels = [];
  for (let at = 0; at + step <= samples.length; at += step) { let sum = 0; for (let i = at; i < at + step; i++) sum += samples[i] * samples[i]; levels.push(Math.sqrt(sum / step)); }
  if (!levels.length) return null;
  const sorted = [...levels].sort((a,b) => a - b), floor = sorted[Math.floor(sorted.length * .1)], peak = sorted[Math.floor(sorted.length * .95)];
  if (peak < .005) return null;
  const spoken = levels.map(level => level > Math.max(.004,floor + (peak - floor) * .15)), first = spoken.indexOf(true), last = spoken.lastIndexOf(true);
  let count = 0, silent = 0, run = 0;
  for (let i = first; i <= last; i++) {
    if (!spoken[i]) { run++; continue; }
    if (run * .02 >= .25) { count++; silent += run; }
    run = 0;
  }
  const seconds = frames => Math.round(frames * 2) / 100;
  return {count,pause_sec:seconds(silent),speech_sec:seconds(last - first + 1 - silent)};
}
// Pitch by autocorrelation, in semitones around the speaker's own median, so voices of any height compare.
function speechPitch(samples, rate) {
  const factor = Math.max(1,Math.floor(rate / 8000)), hz = rate / factor, low = new Float32Array(Math.floor(samples.length / factor));
  for (let i = 0; i < low.length; i++) { let sum = 0; for (let j = 0; j < factor; j++) sum += samples[i * factor + j]; low[i] = sum / factor; }
  const size = Math.round(hz * .04), hop = Math.round(hz * .03), from = Math.floor(hz / 400), to = Math.ceil(hz / 75), found = [];
  for (let at = 0; at + size + to < low.length; at += hop) {
    let power = 0; for (let i = at; i < at + size; i++) power += low[i] * low[i];
    if (Math.sqrt(power / size) < .01) { found.push(null); continue; }
    const score = []; let best = 0;
    for (let lag = from; lag <= to; lag++) {
      let cross = 0, other = 0; for (let i = at; i < at + size; i++) { cross += low[i] * low[i + lag]; other += low[i + lag] * low[i + lag]; }
      const r = cross / Math.sqrt(power * other || 1); score.push(r); if (r > best) best = r;
    }
    // The first strong peak is the pitch; later ones are its multiples.
    let lag = score.findIndex((r,i) => r >= best * .92 && r >= (score[i - 1] ?? -1) && r >= (score[i + 1] ?? -1));
    found.push(best > .7 && lag >= 0 ? hz / (from + lag) : null);
  }
  const voiced = found.filter(Boolean).sort((a,b) => a - b); if (voiced.length < 20) return null;
  const median = voiced[Math.floor(voiced.length / 2)], tone = f => 12 * Math.log2(f / median), at = q => tone(voiced[Math.floor((voiced.length - 1) * q)]);
  return {range_st:Math.round((at(.9) - at(.1)) * 10) / 10,contour:found.map(f => f ? tone(f) : null)};
}
function pitchView({range_st,contour}) {
  const box = el('div',undefined,'stack'), ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
  let d = '', open = false;
  contour.forEach((tone,i) => { if (tone == null || Math.abs(tone) > 12) { open = false; return; } d += `${open ? 'L' : 'M'}${(i / contour.length * 600).toFixed(1)} ${(60 - tone * 5).toFixed(1)}`; open = true; });
  svg.setAttribute('viewBox','0 0 600 120'); svg.setAttribute('role','img'); svg.setAttribute('aria-label',`Đường ngữ điệu, biên độ khoảng ${range_st} nửa cung`); svg.style.cssText = 'width:100%;height:90px';
  path.setAttribute('d',d); path.setAttribute('fill','none'); path.setAttribute('stroke','currentColor'); path.setAttribute('stroke-width','2'); svg.append(path);
  box.append(el('p',`Ngữ điệu: giọng lên xuống khoảng ${String(range_st).replace('.',',')} nửa cung${range_st < 4 ? ' · khá đều giọng, thử nhấn từ khóa và lên/xuống giọng rõ hơn' : ''}.`),svg,el('p','Đo trên máy để bạn tự so các lượt; không phải điểm phát âm.','footnote'));
  return box;
}
// Runs on the device; a browser that cannot decode its own recording simply reports nothing.
async function measureSpeech(blob) {
  try {
    const audio = await new OfflineAudioContext(1,1,16000).decodeAudioData(await blob.arrayBuffer());
    const samples = audio.getChannelData(0);
    return {pauses:speechPauses(samples,audio.sampleRate),pitch:langOf() === 'en' ? speechPitch(samples,audio.sampleRate) : null};
  } catch { return null; }
}

// The recorder owns its tracks, recognition session and temporary playback URL.
function recorder(view, transcript, duration, limit = 0, auto = false) {
  const box = el('section',undefined,'audio stack');
  const status = el('p','Bản ghi chỉ lưu trong phiên này; có thể tải về trước khi rời trang.','footnote');
  const player = el('audio'), intonation = el('div'); player.controls = true; player.hidden = true;
  const download = el('a','Tải bản ghi'); download.hidden = true;
  const recognitionOption = el('input'); recognitionOption.type = 'checkbox';
  const option = el('label',undefined,'option');
  option.append(recognitionOption,el('span',isZh() ? 'Nhận dạng giọng nói tiếng Trung (zh-CN) của trình duyệt. Cần mạng; âm thanh được gửi tới nhà cung cấp nhận dạng của trình duyệt (Chrome/Edge).' : 'Tạo transcript tự động (tùy trình duyệt; âm thanh có thể được gửi tới dịch vụ nhận dạng của trình duyệt).'));
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognitionOption.disabled = !Recognition; recognitionOption.checked = auto && !!Recognition;
  let stream, media, recognition, url, timer, started, recordingRelease, live = true, take = 0, pauses = null;
  const stop = () => {
    clearInterval(timer);
    recognition?.stop();
    if (media?.state === 'recording') media.stop();
    stream?.getTracks().forEach(track => track.stop());
    recordingRelease?.(); recordingRelease = null;
    if (started) duration.value = Math.max(1,Math.round((performance.now() - started) / 1000));
    started = null;
    startButton.dataset.keepDisabled = String(!live); startButton.disabled = !live; stopButton.disabled = true;
  };
  const startButton = button('● Ghi âm',async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Trình duyệt chưa hỗ trợ ghi âm. Bạn có thể tự nhập transcript và thời lượng.');
    recordingRelease = experience?.hold('recording');
    player.pause();
    stopAudio();
    experience?.setState('thinking','Mình đang lắng nghe. Cứ nói tự nhiên, rồi nghe lại bản ghi nhé.');
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio:true});
      if (!live) { stream.getTracks().forEach(track => track.stop()); recordingRelease?.(); recordingRelease = null; return; }
      const chunks = []; media = new MediaRecorder(stream);
      media.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      const mine = ++take; pauses = null; intonation.replaceChildren();
      media.onstop = () => {
        if (!live) return;
        if (url) URL.revokeObjectURL(url);
        const blob = new Blob(chunks,{type:media.mimeType || 'audio/webm'});
        url = URL.createObjectURL(blob); player.src = url; player.hidden = false;
        download.href = url; download.download = `english-path-${Date.now()}.${blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'}`; download.hidden = false;
        status.textContent = 'Nghe lại, tự ghi nhận chỗ ngập ngừng rồi sửa transcript trước khi nộp.';
        void measureSpeech(blob).then(found => { if (!live || mine !== take) return; pauses = found?.pauses || null; intonation.replaceChildren(...(found?.pitch ? [pitchView(found.pitch)] : [])); });
      };
      media.onerror = () => { status.textContent = 'Ghi âm bị gián đoạn. Kiểm tra micro và thử lại.'; stop(); };
      media.start(); started = performance.now();
      startButton.dataset.keepDisabled = 'true'; startButton.disabled = true; stopButton.disabled = false;
      const secondsLimit = typeof limit === 'function' ? limit() : limit;
      timer = setInterval(() => {
        const seconds = Math.max(1,Math.round((performance.now() - started) / 1000));
        duration.value = seconds; status.textContent = `Đang ghi · ${clock(seconds)}${secondsLimit ? ` / ${clock(secondsLimit)}` : ''}`;
        if (secondsLimit && seconds >= secondsLimit) stop();
      },250);
      if (Recognition && recognitionOption.checked) {
        try {
          recognition = new Recognition(); recognition.lang = voiceTag(); recognition.continuous = true; recognition.interimResults = false;
          // The duration is that of this take, so its words replace an earlier take's: adding them up would inflate words per minute.
          const gap = isZh() ? '' : ' '; let before = '', heard = '', broken = false;
          recognition.onresult = event => {
            if (!live || mine !== take) return;
            heard = [before,...Array.from(event.results).map(result => result[0].transcript.trim())].filter(Boolean).join(gap);
            transcript.value = heard; transcript.dispatchEvent(new Event('input'));
          };
          // Browsers end recognition after a silence; a hesitating speaker must not lose the rest.
          recognition.onend = () => { if (!live || mine !== take || !started || broken) return; before = heard; try { recognition.start(); } catch { broken = true; } };
          recognition.onerror = event => {
            if (event?.error === 'no-speech') return;
            broken = true; status.textContent = 'Nhận dạng giọng nói bị ngắt; bản ghi vẫn tiếp tục. Hãy tự sửa transcript.'; };
          recognition.start();
        } catch { status.textContent = 'Không bật được nhận dạng; bản ghi vẫn tiếp tục. Hãy tự nhập transcript.'; }
      }
    } catch (error) {
      stop();
      const messages = {NotAllowedError:'Chưa được phép dùng micro. Bạn có thể cấp quyền cho trang hoặc tự nhập transcript.',NotFoundError:'Không tìm thấy micro. Kiểm tra thiết bị hoặc tự nhập transcript.',NotReadableError:'Chưa mở được micro; thiết bị có thể đang được ứng dụng khác sử dụng. Hãy thử lại hoặc tự nhập transcript.',AbortError:'Ghi âm chưa khởi động được. Hãy thử lại hoặc tự nhập transcript.'};
      throw messages[error.name] ? new Error(messages[error.name]) : error;
    }
  });
  const stopButton = button('Dừng ghi',stop,true); stopButton.disabled = true;
  box.append(option,el('p',Recognition ? 'Transcript tự động có thể sai. Chấm offline dùng văn bản, không phân tích phát âm.' : isZh() ? 'Trình duyệt này không có nhận dạng giọng nói (ví dụ Firefox). Hãy ghi âm, nghe lại rồi gõ tay câu bạn đã nói vào ô transcript.' : 'Trình duyệt chưa có nhận dạng giọng nói; nhập transcript sau khi nghe lại.','footnote'));
  const actions = el('div',undefined,'actions'); actions.append(startButton,stopButton); box.append(actions,status,player,intonation,download); view.append(box);
  cleanups.push(() => { live = false; stop(); player.pause(); if (url) URL.revokeObjectURL(url); });
  return {stop,isRecording:() => !!started,position:() => player.currentTime,pauses:() => pauses};
}

function addListeningReview(view, item, missed = []) {
  const lines = practiceAudio(item);
  if (!lines.length) return;
  const box = el('section',undefined,'card stack'); box.append(el('h2',isJa() ? 'Nghe lại → chép chính tả' : 'Nghe lại → chép chính tả → shadowing'));
  const line = select(lines.map((part,index) => [String(index),`Câu ${index + 1}${part.speaker ? ` · ${part.speaker}` : ''}${missed.includes(index) ? ' · câu bạn nghe sai' : ''}`]));
  if (missed[0] != null && missed[0] < lines.length) line.value = String(missed[0]);
  const speed = select([['0.8','0.8×'],['1','1.0×'],['1.1','1.1×']]);
  const text = el('textarea'); text.rows = 3; text.maxLength = 4000; if (cjkTag()) text.lang = cjkTag();
  const result = el('div');
  line.dataset.kb = 'line'; speed.dataset.kb = 'speed';
  box.append(field('Chọn câu',line),field('Tốc độ',speed),kbMark(button('▶ Nghe câu này',() => speak([lines[Number(line.value)]],Number(speed.value))),'play'),field(isZh() ? 'Chép lại câu bạn nghe được (chữ Hán)' : isJa() ? 'Chép lại câu bạn nghe được (kana hoặc kanji đều được)' : 'Chép lại câu bạn nghe được',text),...(isKo() ? [ko.keyboard(text)] : []),button('Đối chiếu',async () => {
    const data = await api('/dictation','POST',{item_id:item.id,line_index:Number(line.value),text:text.value});
    if (box.isConnected) result.replaceChildren(renderDiff(data));
  }),result);
  if (isJa()) { view.append(box); return; }
  const transcript = el('textarea'); transcript.rows = 2; if (cjkTag()) transcript.lang = cjkTag();
  const duration = el('input'); duration.type = 'number'; duration.min = 1; duration.max = 14400;
  box.append(el('h3','Nhại lại câu vừa nghe'),field('Transcript (tùy chọn)',transcript),field('Thời lượng ghi (giây)',duration));
    view.append(box); recorder(box,transcript,duration);
    const shadowResult = el('div');
    box.append(button('Đối chiếu shadowing',async () => {
      const data = await api('/dictation','POST',{item_id:item.id,line_index:Number(line.value),text:transcript.value});
      if (box.isConnected) shadowResult.replaceChildren(renderDiff(data));
    },true),el('small','So khớp transcript nhận dạng/tự nhập; không đo trực tiếp âm vị, trọng âm hay ngữ điệu.'),shadowResult);
}

async function renderCards() {
  page = 'srs';
  const view = shell('Ôn flashcard','Nhớ lại nghĩa hoặc cụm từ trước khi lật thẻ. Chấm theo mức bạn thực sự nhớ.');
  if (langOf() !== 'en') { view.append(el('p','Thẻ tự lưu chỉ dành cho tiếng Anh. Với ngôn ngữ này, ôn từ vựng trong phần Học & ôn.','empty'),button('Về Học & ôn',() => navigate('courses'))); return; }
  const data = await api(`/srs?exam=${profile.exam}`);
  if (!view.isConnected) return;
  if (!data.cards.length) {
    view.append(el('p','Chưa có thẻ đến hạn cho kỳ thi này.','empty'),button('Thêm từ vào ôn tập',() => navigate('vocab'))); return;
  }
  const box = el('section',undefined,'card flashcard'); view.append(box);
  let index = 0;
  function next() {
    box.replaceChildren();
    if (index >= data.cards.length) { box.append(el('h2','Đã ôn hết lượt này'),button('Kiểm tra thẻ đến hạn',renderCards)); return; }
    const card = data.cards[index], word = card.entry;
    box.append(el('p',`Thẻ ${index + 1}/${data.cards.length} · ${card.direction === 'en_vi' ? 'Anh → Việt' : 'Việt → Anh'}`,'eyebrow'),el('h2',card.direction === 'en_vi' ? word.word : word.meaning_vi,'word'));
    const answer = el('div',undefined,'flash-back'), body = el('div',undefined,'flash-body'); answer.hidden = true;
    body.append(el('p',card.direction === 'en_vi' ? word.meaning_vi : word.word,'flash-meaning'));
    if (word.ipa) body.append(el('p',word.ipa,'muted'));
    if (card.context || word.example_vi) { const ex = el('div',undefined,'flash-example'); if (card.context) ex.append(el('p',card.context)); if (word.example_vi) ex.append(el('p',word.example_vi,'muted')); body.append(ex); }
    const listen = button('🔊 Nghe cụm từ',() => speak([{text:word.collocations?.[0] || word.word}]),true); listen.classList.add('small'); body.append(listen);
    answer.append(body);
    const grades = el('div',undefined,'actions');
    for (const [quality,label] of [[0,'Quên'],[2,'Cần gợi ý'],[3,'Khó'],[4,'Nhớ'],[5,'Rất dễ']]) grades.append(button(label,async () => {
      const buttons = [...grades.querySelectorAll('button')]; buttons.forEach(node => { node.disabled = true; });
      try {
        await submitOrQueue('srs_review','/srs/review',{word:card.word,direction:card.direction,version:card.version,quality},'Thẻ ôn tập',false,true); index++; next();
        experience?.feedback(quality < 3 ? 'retry' : 'correct',quality < 3 ? 'Gặp lại thêm một lần sẽ giúp nhớ lâu hơn.' : 'Bạn đã tự nhớ lại được rồi!',`srs:${card.word}:${card.direction}:${card.version}`);
      }
      catch (error) { if (error.status === 409 && view.isConnected) await renderCards(); throw error; }
      finally { buttons.forEach(node => { node.disabled = false; }); }
    },quality < 3));
    answer.append(grades);
    const flip = button('Lật thẻ',() => { answer.hidden = false; flip.hidden = true; experience?.animate(box,'flip'); });
    const row = el('div',undefined,'flash-actions'); row.append(flip);
    box.append(answer,row);
  }
  next();
}

function questionField(question, name, value = '', disabled = false, hideOptions = false) {
  const fieldset = el('fieldset',undefined,'question');
  fieldset.append(el('legend',question.prompt || 'Chọn câu trả lời đúng'));
  if (question.labels?.length) {
    for (const [index,label] of question.labels.entries()) {
      const option = el('label',undefined,'option'), input = el('input');
      input.type = 'radio'; input.name = name; input.value = label; input.checked = value === label; input.disabled = disabled;
      const text = hideOptions ? '' : question.options?.[index];
      option.append(input,el('span',text && text !== label ? `${label}. ${text}` : label)); fieldset.append(option);
    }
  } else {
    const input = el('input'); input.type = 'text'; input.name = name; input.value = value; input.maxLength = 1000; input.disabled = disabled; input.autocomplete = 'off';
    input.setAttribute('aria-label',question.prompt || 'Đáp án'); fieldset.append(input);
    if (question.word_limit) fieldset.append(el('small',question.word_limit));
  }
  return fieldset;
}

function appendContext(view, item) {
  if (item.image) appendImage(view,item.image);
  for (const filename of item.source_images || []) {
    const image = el('img',undefined,'task-image');
    image.src = sourceMediaURL(item.exam,filename); image.alt = 'Hình trong đề gốc'; image.loading = 'lazy';
    view.append(image);
  }
  if (item.context) view.append(el('p',item.context,'passage'));
  if (item.image_description && !item.image) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
  if (item.graphic) view.append(el('pre',item.graphic,'passage'));
  for (const passage of item.passages || []) {
    if (passage.label) view.append(el('h3',passage.label));
    view.append(el('div',passage.text,'passage'));
  }
}

const sourceMediaURL = (exam,filename) => `/api/${exam === 'ielts' ? 'ielts' : 'toeic'}-source/media/${encodeURIComponent(filename)}`;
async function playSourceRecording(exam,filename) {
  stopAudio();
  const audio = new Audio(sourceMediaURL(exam,filename));
  speechAudio = audio;
  speechRelease = experience?.hold('speech');
  const finish = () => { if (speechAudio === audio) stopAudio(); };
  audio.addEventListener('ended',finish,{once:true});
  try { await audio.play(); } catch (error) { finish(); throw error; }
}

function appendImage(view, filename) {
  const image = el('img'); image.src = `/api/assets/${encodeURIComponent(filename)}`; image.alt = 'Tranh minh họa cho câu hỏi'; image.className = 'task-image'; view.append(image);
}

// Optional "sure / guess" rating; unset stays unrated. Toggle buttons, not radios: blank-answer
// counting and draft saving read the radios of a question's fieldset.
function rvRating(value, onChange) {
  const row = el('div',undefined,'chips rating'); row.setAttribute('role','group'); row.setAttribute('aria-label','Độ tự tin');
  const chips = [[true,'Chắc'],[false,'Đoán']].map(([sure,label]) => {
    const chip = el('button',label,'chip'); chip.type = 'button'; chip.setAttribute('aria-pressed',String(value === sure));
    chip.addEventListener('click',() => {
      value = value === sure ? undefined : sure;
      for (const [index,other] of chips.entries()) other.setAttribute('aria-pressed',String(value === (index === 0)));
      onChange(value);
    });
    return chip;
  });
  row.append(...chips);
  return row;
}

function rvMarkRating(box, feedback) {
  if (feedback.sure === true && !feedback.correct) { box.classList.add('sure-wrong'); box.prepend(el('p','Bạn chọn "Chắc" nhưng sai. Đọc kỹ lời giải này: lỗi tự tin cao sửa được nhanh nhất.','sure-wrong-note')); }
  if (feedback.sure === false && feedback.correct) box.append(el('p','Đúng nhưng bạn chọn "Đoán": câu này sẽ được hỏi lại một lần trong sổ lỗi.','muted'));
}

// One notebook question with its context; `send` grades the response and returns the server result.
function rvForm(box, item, question, disabled, send) {
  const jaOn = isJa();
  if (jaOn) jaAppendContext(box,item); else appendContext(box,item);
  if (practiceAudio(item).length) box.append(button('Nghe lại',() => speak(practiceAudio(item)),true));
  const form = el('form');
  if (jaOn) { const fieldset = el('fieldset',undefined,'question'); jaFillQuestion(fieldset,{item:{...item,section:item.section || ''},question,name:'response',number:1,disabled,play:false}); form.append(fieldset); }
  else form.append(questionField(question,'response','',disabled,item.options_audio_only));
  const submit = el('button','Trả lời & đối chiếu','btn'); submit.type = 'submit'; submit.disabled = disabled; form.append(submit); box.append(form);
  form.addEventListener('submit',async event => {
    event.preventDefault(); submit.disabled = true;
    try {
      const result = await send(new FormData(form).get('response') || '');
      const feedback = el('div',undefined,`feedback${result.correct ? ' correct' : ''}`);
      feedback.append(el('strong',`${result.correct ? 'Đúng' : 'Cần xem lại'} · ${result.answer}`),el('p',result.explanation_vi),el('p',result.evidence));
      if (result.due_at) feedback.append(el('p',result.resolved ? 'Đã hoàn thành vòng ôn.' : `Ôn tiếp: ${result.due_at}`));
      const order = jaOn && result.star_order ? jaStarOrder(question,result.star_order) : null; if (order) feedback.append(order);
      form.replaceChildren(feedback); box.open = true;
    } catch (error) { showError(error); submit.disabled = false; }
  });
}

function rvMicro(micro) {
  const card = el('section',undefined,'card micro-lesson');
  card.append(el('h2',`Vi bài: ${tagLabel(micro.tag)}`),el('p',`Bạn sai ${micro.errors} câu dạng này trong 14 ngày. Đọc chiến lược, xem ví dụ mẫu rồi làm ${micro.questions.length} câu.`,'muted'));
  if (micro.lesson) {
    const body = el('div',undefined,'lesson'); body.innerHTML = micro.lesson.body_html; // Server-rendered and escaped, as on the lessons page.
    const lesson = el('details'); lesson.append(el('summary',micro.lesson.title),body); card.append(lesson);
  }
  const example = micro.example, worked = el('details',undefined,'worked'); worked.open = true;
  worked.append(el('summary','Ví dụ mẫu'));
  if (isJa()) jaAppendContext(worked,example.item); else appendContext(worked,example.item);
  if (practiceAudio(example.item).length) worked.append(button('Nghe lại',() => speak(practiceAudio(example.item)),true));
  worked.append(questionField(example.item.questions.find(q => q.id === example.question_id),'example','',true));
  const answer = el('div',undefined,'feedback correct'); answer.append(el('strong',`Đáp án: ${example.answer}`),el('p',example.explanation_vi),el('p',example.evidence)); worked.append(answer);
  card.append(worked);
  for (const [index,entry] of micro.questions.entries()) {
    const box = el('details',undefined,'micro-question'); box.open = index === 0;
    box.append(el('summary',`Câu ${index + 1}/${micro.questions.length} · ${entry.item.title}`));
    rvForm(box,entry.item,entry.item.questions.find(q => q.id === entry.question_id),false,response => api('/errors/micro/answer','POST',{tag:micro.tag,item_id:entry.item.id,question_id:entry.question_id,response}));
    card.append(box);
  }
  return card;
}

// The learner's own wrong sentences: they write the fix first, then compare. Several wordings can be right, so a mismatch asks for their verdict.
function selfFixes(list, title) {
  const box = el('section',undefined,'card stack self-fixes');
  box.append(el('h2',title),el('p','Mỗi câu có ít nhất một lỗi. Sửa cả câu trước khi xem đáp án; câu sẽ quay lại sau 1, 3 và 7 ngày.','muted'));
  for (const row of list) {
    const form = el('form',undefined,'stack self-fix'), input = el('textarea'), result = el('div'), check = el('button','Kiểm tra','btn');
    input.rows = 2; input.maxLength = 1000; input.value = row.sentence; input.required = true; input.spellcheck = false; check.type = 'submit'; result.setAttribute('role','status');
    const send = async verdict => {
      const r = await api(`/corrections/${row.id}/answer`,'POST',{text:input.value,stage:row.stage,...(verdict ? {verdict} : {})});
      if (!form.isConnected) return;
      const out = el('div',undefined,`feedback${r.correct ? ' correct' : ''}`);
      out.append(el('strong',r.correct ? 'Đúng' : r.settled ? 'Sẽ ôn lại câu này' : 'Khác với câu gợi ý'),el('p',r.expected),el('p',r.explanation_vi,'muted'));
      if (!r.settled) {
        const actions = el('div',undefined,'actions');
        if (input.value.trim() !== row.sentence) actions.append(button('Cách của mình cũng đúng',() => send('mine_ok'),true));
        actions.append(button('Mình sửa chưa đúng',() => send('wrong'),true)); out.append(actions);
      }
      result.replaceChildren(out); input.readOnly = true; check.disabled = true;
    };
    form.append(field(`Sửa câu · ${row.category_vi}`,input),check,result);
    form.addEventListener('submit',event => { event.preventDefault(); check.disabled = true; send().catch(error => { check.disabled = false; showError(error); }); });
    box.append(form);
  }
  return box;
}

let soundContrast = '';
async function renderSounds() {
  page = 'sounds'; go('#/sounds');
  const view = shell('Nghe phân biệt cặp âm','Nghe một từ rồi chọn đúng từ đã nghe. Giọng đọc đổi liên tục để tai quen với âm, không quen với một người. Cặp bạn hay nhầm được ưu tiên.');
  const voices = englishVoices(window.speechSynthesis?.getVoices() || []).length;
  const drill = el('section',undefined,'card stack zh-drill'), stats = el('section',undefined,'card stack'), picker = el('div');
  if (voices === 1) view.append(el('p','Thiết bị chỉ có một giọng tiếng Anh. Dùng Edge hoặc cài thêm giọng tại Settings → Time & Language → Speech (Windows) để luyện với nhiều giọng.','muted'));
  view.append(picker,drill,stats,button('Luyện nói các cặp âm',() => navigate('speaking'),true));
  let epoch = 0, done = 0;
  const say = (word,pick) => speak([{text:word,pick}]);
  function drawStats(rows) {
    const choose = select([['','Tự chọn theo điểm yếu'],...rows.map(r => [r.code,r.label_vi])]); choose.value = soundContrast;
    choose.addEventListener('change',() => { soundContrast = choose.value; void next().catch(showError); });
    picker.replaceChildren(field('Cặp âm',choose));
    const heard = rows.filter(r => r.attempts).sort((a,b) => a.correct / a.attempts - b.correct / b.attempts);
    stats.replaceChildren(el('h2',`Phiên này: ${done} câu`),el('p',heard.length ? '30 lượt gần nhất của mỗi cặp, yếu nhất ở trên.' : 'Làm khoảng 10 câu mỗi buổi.','muted'),...heard.map(r => el('p',`${r.label_vi}: ${r.correct}/${r.attempts} đúng`)));
  }
  async function next() {
    const mine = ++epoch; stopAudio();
    const d = await api(`/en/pairs?contrast=${encodeURIComponent(soundContrast)}`); if (mine !== epoch || !view.isConnected) return;
    drawStats(d.stats);
    const options = el('div',undefined,'stack zh-options'), feedback = el('div',undefined,'stack'); options.dataset.kbChoices = ''; feedback.setAttribute('role','status');
    let answered = false;
    for (const word of d.options) { const node = button(word,async () => {
      if (answered) return; answered = true;
      let r; try { r = await api('/en/pairs/answer','POST',{contrast:d.contrast,expected:d.audio_text,answered:word}); } catch (error) { answered = false; throw error; }
      if (mine !== epoch || !view.isConnected) return;
      done++; drawStats(r.stats); options.replaceChildren();
      const again = button('Câu tiếp theo',() => next());
      feedback.replaceChildren(el('h3',r.correct ? 'Chính xác' : `Chưa đúng. Từ vừa nghe là ${d.audio_text}`),...r.words.map(w => { const row = el('div',undefined,'row'); row.append(el('span',`${w.term} ${w.ipa} · ${w.meaning_vi}`),button(`▶ ${w.term}`,() => say(w.term,d.voice),true)); return row; }),again);
      experience?.animate(feedback,r.correct ? 'correct' : 'wrong'); again.focus();
    },true); node.classList.add('zh-choice'); options.append(node); }
    drill.replaceChildren(el('p',d.label_vi,'eyebrow'),kbPlayButton('▶ Nghe lại',() => say(d.audio_text,d.voice)),options,feedback);
    say(d.audio_text,d.voice);
  }
  await next();
}

// Set by a roadmap action ({page:'errors', params:{dictation:true}}) and consumed by the next renderErrors.
let errorsDictation = false;
async function renderErrors() {
  page = 'errors';
  const dictation = errorsDictation; errorsDictation = false;
  const view = shell(dictation ? 'Chép chính tả + shadowing' : 'Sổ lỗi sai',dictation ? 'Nghe lại các câu nghe bạn làm sai, chép lại rồi nhại theo (10–15 phút).' : 'Câu sai quay lại sau 1 ngày, rồi sau mỗi lượt đúng được hẹn thêm 3 và 7 ngày. Các lượt đầu dùng câu đồng dạng nếu còn, lượt cuối hỏi lại câu gốc. Sai lại sẽ bắt đầu vòng ôn mới.');
  const [data,extra,own] = await Promise.all([api('/errors'),dictation ? null : api('/errors/micro').catch(() => null),dictation || langOf() !== 'en' ? null : api('/corrections').catch(() => null)]);
  if (!view.isConnected) return;
  view.append(button(dictation ? 'Về sổ lỗi sai' : 'Chép chính tả + shadowing câu nghe sai',() => { errorsDictation = !dictation; renderErrors(); },true));
  if (dictation && langOf() === 'en') view.append(button('Luyện nghe cặp âm dễ nhầm',() => navigate('sounds'),true));
  if (extra?.micro) view.append(rvMicro(extra.micro));
  if (own?.corrections?.length) view.append(selfFixes(own.corrections,'Câu của bạn cần sửa lại'));
  const rows = data.errors.filter(row => row.item?.exam === profile.exam && (!dictation || row.item.skill === 'listening'));
  if (!rows.length && !own?.corrections?.length) view.append(el('p',dictation ? 'Chưa có câu nghe sai để chép chính tả.' : 'Chưa có câu sai cần ôn cho kỳ thi này.','empty'));
  for (const row of rows) {
    const ask = dictation ? null : row.ask;
    const item = ask ? ask.item : row.item, question = item.questions.find(q => q.id === (ask ? ask.question_id : row.question_id));
    if (!question) continue;
    const box = el('details',undefined,'card');
    box.append(el('summary',`${item.title} · ${row.due ? 'Đến hạn' : `Hẹn ${row.due_at}`} · ${row.wrong_count ? `Lượt ${row.stage + 1}/3` : 'Ôn nhẹ (đã đoán)'}${ask ? ' · Câu đồng dạng' : ''}`));
    rvForm(box,item,question,!row.due,response => api('/errors/review','POST',{item_id:row.item_id,question_id:row.question_id,stage:row.stage,response,asked_item_id:ask?.item.id,asked_question_id:ask?.question_id}));
    if (dictation) { box.open = true; addListeningReview(box,item,row.line_index == null ? [] : [row.line_index]); }
    view.append(box);
  }
}

function practiceAudio(item) {
  const lines = [...(item.audio_script || [])];
  if (item.options_audio_only) for (const question of item.questions) {
    if (question.prompt) lines.push({text:question.prompt,voice:lines[0]?.voice});
    for (const [index,text] of (question.options || []).entries()) lines.push({text:`${question.labels[index]}. ${text}`,voice:lines[0]?.voice});
  }
  return lines;
}

// Keep only attempt IDs locally; draft answers are stored by the authenticated API.
function testIds(update) {
  const key = `english-path.tests.${user.id}.${profile.exam}`;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    const ids = Array.isArray(parsed) ? parsed.filter(id => Number.isSafeInteger(id) && id > 0) : [];
    if (update) { const next = update(ids); localStorage.setItem(key,JSON.stringify(next)); return next; }
    return ids;
  } catch { return []; }
}

async function renderTests(offset = 0, sourceOnly = false) {
  page = 'tests';
  const view = shell('Thi thử & chẩn đoán','Bài thi có giờ, lưu nháp lên server và mở lời giải sau khi nộp.');
  const form = el('form',undefined,'card stack');
  const zhOn = isZh(), level = Math.min(7,Math.max(1,Number(profile.target) || 1));
  // HSK: the paper level follows the target; HSK1 has no Writing paper and HSKK mocks exist for targets 3-6 only.
  const skill = select(zhOn ? [['general',level >= 2 ? 'Nghe + Đọc + Viết' : 'Nghe + Đọc'],['listening','Nghe'],['reading','Đọc'],...(level >= 2 ? [['writing','Viết']] : []),...(level >= 3 && level <= 6 ? [['speaking','Nói · thi thử HSKK']] : [])] : [['general','Nghe + Đọc'],['listening','Nghe'],['reading','Đọc']]);
  const mode = select(zhOn ? [['full','Đề đầy đủ theo cấu trúc HSK'],['mini','Thi thử ngắn'],['diagnostic','Chẩn đoán đầu vào']] : [['mini','Thi thử ngắn'],['full',profile.exam === 'toeic' ? 'Đề đầy đủ TOEIC Listening & Reading' : 'Đề đầy đủ Nghe/Đọc'],['diagnostic','Chẩn đoán đầu vào']]);
  // JLPT: full papers are fixed sets (N5/N4 only); mini and diagnostic ignore the set and the server draws questions at random.
  const jlptOn = profile.exam === 'jlpt', jlptSets = {5:[['ja-n5-a','Đề N5 A'],['ja-n5-b','Đề N5 B']],4:[['ja-n4-mock1','Đề N4 số 1'],['ja-n4-mock2','Đề N4 số 2']]}[level] || [];
  const topikOn = profile.exam === 'topik', paperSet = select([['','Ghép ngẫu nhiên'],...(topikOn ? [['topik1-mock1','Đề số 1'],['topik1-mock2','Đề số 2'],['topik1-mock3','Đề số 3']] : jlptSets)]);
  // TOPIK: only paper I has full mocks; PBT/IBT follows the choice in the goal form.
  const format = select([['pbt','PBT (thi giấy) · 30 + 40 câu, 100 phút'],['ibt','IBT (thi máy) · 26 + 26 câu, 70 phút']]);
  if (topikOn) {
    mode.replaceChildren(...select([['mini','Thi thử ngắn'],['full','Đề đầy đủ TOPIK I (cấp 1–2)'],['diagnostic','Chẩn đoán đầu vào']]).children);
    format.value = koFormat();
    const syncSet = () => { paperSet.disabled = format.disabled = mode.value !== 'full'; }; mode.addEventListener('change',syncSet); syncSet();
  }
  if (jlptOn) {
    skill.replaceChildren(...select([['general','Đủ 3 phần: Chữ vựng, Ngữ pháp/Đọc, Nghe'],['reading','Đọc (Chữ vựng, Ngữ pháp, Đọc hiểu)'],['listening','Nghe (聴解)']]).children);
    mode.replaceChildren(...select([['full','Đề đầy đủ theo cấu trúc JLPT'],['mini','Thi thử ngắn'],['diagnostic','Chẩn đoán đầu vào']]).children);
    skill.value = 'general'; mode.value = 'full';
    const syncSet = () => { paperSet.disabled = mode.value !== 'full'; }; mode.addEventListener('change',syncSet); syncSet();
  }
  const sourceExam = ['toeic','ielts'].includes(profile.exam) ? profile.exam : null;
  const chooseSource = sourceOnly && !!sourceExam;
  const sourceSet = select([['',chooseSource ? 'Đang tải đề…' : 'Đề ghép từ ngân hàng']]);
  const submit = el('button','Bắt đầu bài mới','btn'); submit.type = 'submit';
  submit.disabled = chooseSource;
  const sourceStatus = el('small',undefined,'muted');
  sourceStatus.setAttribute('role','status');
  let sourceFilters = null;
  let sourcePicker = null;
  let syncSource = () => {};
  let starting = false;
  if (sourceExam) {
    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Tên đề hoặc nguồn';
    const source = select([['','Tất cả nguồn']]);
    const status = select([['','Tất cả đề'],['done','Đã nộp'],['new','Chưa làm'],['open','Đã mở, chưa nộp']]);
    sourceFilters = el('div',undefined,'grid');
    sourceFilters.append(field('Tìm đề',search),field('Nguồn',source),field('Trạng thái',status));
    sourcePicker = field(sourceExam === 'toeic' ? 'Bộ đề TOEIC Listening & Reading' : 'Bộ đề IELTS Academic',sourceSet);
    if (chooseSource) { mode.value = 'full'; mode.disabled = true; }
    syncSource = () => {
      sourceFilters.hidden = mode.value !== 'full';
      sourcePicker.hidden = sourceFilters.hidden;
      sourceStatus.hidden = sourceFilters.hidden;
      sourceSet.disabled = mode.value !== 'full' || (chooseSource && !sourceSet.value);
      submit.disabled = starting || (chooseSource && !sourceSet.value);
    };
    mode.addEventListener('change',syncSource); syncSource();
    sourceStatus.textContent = 'Đang tải danh sách đề…';
    api(`/tests/${sourceExam}-papers`).then(({papers}) => {
      if (!view.isConnected) return;
      for (const name of [...new Set(papers.map(p => p.provider))].sort()) source.add(new Option(name,name));
      const renderSourceOptions = () => {
        const current = sourceSet.value, query = search.value.trim().toLocaleLowerCase();
        const visible = papers.filter(p => (!p.skill || p.skill === skill.value || skill.value === 'general') &&
          (!source.value || p.provider === source.value) &&
          (!status.value || status.value === (p.last_score ? 'done' : p.latest_attempt_id ? 'open' : 'new')) &&
          `${p.title} ${p.provider}`.toLocaleLowerCase().includes(query));
        sourceSet.replaceChildren();
        if (!chooseSource) sourceSet.add(new Option('Đề ghép từ ngân hàng',''));
        for (const paper of visible) {
          const score = paper.last_score?.correct != null ? ` · ${skillNames[paper.last_score.skill] || 'Nghe + Đọc'} ${paper.last_score.correct}/${paper.last_score.total}` : '';
          const label = paper.skill ? `${skillNames[paper.skill]} · ` : '';
          const option = new Option(`${label}${paper.title} · ${paper.provider}${score}`,paper.id);
          option.dataset.skill = paper.skill || '';
          sourceSet.add(option);
        }
        if (chooseSource && !visible.length) sourceSet.add(new Option('Không tìm thấy đề',''));
        if (visible.some(p => p.id === current)) sourceSet.value = current;
        sourceStatus.textContent = `${visible.length}/${papers.length} đề nguồn.`;
        syncSource();
      };
      search.addEventListener('input',renderSourceOptions);
      source.addEventListener('change',renderSourceOptions);
      status.addEventListener('change',renderSourceOptions);
      skill.addEventListener('change',renderSourceOptions);
      renderSourceOptions();
    }).catch(() => {
      if (!view.isConnected) return;
      sourceStatus.textContent = 'Chưa tải được danh sách đề nguồn.';
      if (chooseSource) sourceSet.options[0].text = 'Chưa tải được đề';
    });
  }
  const shortage = el('section',undefined,'card zh-alert'); shortage.setAttribute('role','alert'); shortage.hidden = true;
  if (zhOn) skill.addEventListener('change',() => { if (skill.value === 'speaking') mode.value = 'full'; mode.disabled = skill.value === 'speaking'; });
  form.append(field('Kỹ năng',skill),field('Chế độ',mode),...(topikOn ? [field('Dạng thi (chỉ đề đầy đủ)',format)] : []),...(jlptOn || topikOn ? [field('Bộ đề (chỉ đề đầy đủ)',paperSet)] : []),topikOn ? el('p','Đề đầy đủ TOPIK I: Nghe trước, Đọc sau; mỗi phần có đồng hồ riêng và khóa khi hết giờ. Mỗi bài nghe phát 2 lần, chỉ được cấp một lượt, không có transcript trước khi nộp. Cấp 1 / cấp 2 xét theo tổng điểm ước tính, không phải điểm TOPIK chính thức.','footnote') : jlptOn ? el('p',`Cấp thi: N${level} (theo mục tiêu của bạn). Đề đầy đủ chia theo khối giờ: Chữ vựng, Ngữ pháp + Đọc hiểu, rồi Nghe; khối trước khóa khi hết giờ. Phần nghe chỉ phát một lượt, không có transcript trước khi nộp. Điểm quy đổi là ước tính, không phải điểm JLPT chính thức.`,'footnote') : zhOn ? el('p',`Cấp thi: ${level === 7 ? 'HSK 7–9' : `HSK ${level}`} (theo mục tiêu của bạn). Đề đầy đủ ghép đúng số câu từng phần; đồng hồ chia theo phần và khóa phần trước khi bắt đầu phần sau. HSK1–2 hiện pinyin trên đề, HSK3 trở lên không hiện. Chọn "Nói" để thi thử HSKK (chỉ đề đầy đủ). Điểm Viết/Nói là ước tính offline, không phải điểm chính thức.`,'footnote') : el('p',profile.exam === 'toeic' ? '134 đề nguồn hiện có là TOEIC Listening & Reading. Mỗi đề gồm 100 câu Nghe và 100 câu Đọc, dùng audio gốc và chấm theo đáp án nguồn. TOEIC Speaking và Writing là hai bài thi riêng, mở ở phần Chẩn đoán và luyện Nói/Viết.' : 'Mỗi bài nghe cấp một lượt. Đề ghép dùng giọng đọc của hệ thống. Đề đầy đủ Nghe + Đọc khóa từng phần theo đồng hồ server: làm Nghe trước, sau đó chuyển sang Đọc. Bài mini/chẩn đoán dùng tổng thời gian.','footnote'),submit,shortage);
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (submit.disabled) return;
    starting = submit.disabled = true; shortage.hidden = true;
    try {
      const testId = mode.value === 'full' ? (sourceExam ? sourceSet.value : (jlptOn || topikOn ? paperSet.value : '')) : '';
      const selectedSkill = testId && sourceExam === 'ielts' ? sourceSet.selectedOptions[0]?.dataset.skill : null;
      const data = await api('/tests','POST',{exam:profile.exam,skill:selectedSkill || skill.value,mode:mode.value,...(testId ? {test_id:testId} : {}),...(topikOn && mode.value === 'full' ? {format:format.value,paper:'I'} : {})});
      testIds(ids => [...new Set([...ids,data.attempt_id])]);
      if (view.isConnected) renderTest(data);
    } catch (error) {
      // 409 means the paper cannot be assembled yet (level not verified, or a part lacks questions); say what to do next.
      if ((zhOn || jlptOn || topikOn) && error.status === 409) {
        shortage.replaceChildren(el('h2','Chưa ghép được đề này'),el('p',error.message),el('p',jlptOn ? 'Đề đầy đủ hiện có cho N5 và N4. Bạn có thể làm "Thi thử ngắn", luyện từng phần ở mục Luyện tập, hoặc quay lại khi bộ đề được bổ sung.' : 'Bộ đề của cấp này chưa đủ câu hỏi hoặc chưa được đối chiếu với đề mẫu. Bạn có thể làm "Thi thử ngắn", luyện từng phần ở mục Luyện tập, hoặc quay lại sau khi bộ đề được bổ sung.','muted'));
        shortage.append(button('Chuyển sang Thi thử ngắn',() => { mode.value = 'mini'; mode.disabled = false; shortage.hidden = true; },true)); shortage.hidden = false; shortage.scrollIntoView({block:'nearest'});
      } else showError(error);
    } finally { starting = submit.disabled = false; syncSource(); }
  });
  if (sourceFilters) submit.before(sourceFilters,sourcePicker,sourceStatus);
  view.append(form);
  const audio = el('section',undefined,'card'); audio.append(button('▶ Kiểm tra giọng đọc',() => speak([{text:isKo() ? '안녕하세요. 소리가 잘 들리는지 확인하세요.' : isZh() ? '欢迎。请确认您能清楚地听到这段录音。' : 'Welcome. Please check that you can hear this recording clearly.',voice:voiceTag()}]),true)); view.append(audio);
  const diagnostic = el('section',undefined,'card');
  diagnostic.append(el('h2',profile.exam === 'toeic' ? 'TOEIC Speaking & Writing' : 'Chẩn đoán đủ 4 kỹ năng'),el('p',zhOn ? 'Chẩn đoán HSK gồm Nghe, Đọc và Viết khách quan đúng cấp trong 30 phút. Có thể làm thêm bài Viết hoặc Nói (ước tính 0–100) để bổ sung đầu vào.' : profile.exam === 'toeic' ? 'Speaking và Writing là hai bài TOEIC riêng, không nằm trong 134 đề Listening & Reading. Bài luyện dùng câu trả lời văn bản và chưa đo phát âm bằng micro.' : 'Chẩn đoán riêng Nghe hoặc Đọc có 30 phút mỗi kỹ năng. Nghe + Đọc là bài sàng lọc ngắn chung 30 phút, không thay thế hai phiên riêng. Làm thêm một bài Viết và Nói với tùy chọn cập nhật đầu vào; điểm dựa trên văn bản, chưa đo phát âm.'),button('Chẩn đoán Viết',() => renderTasks('writing',true),true),button('Chẩn đoán Nói',() => renderTasks('speaking',true),true));
  view.append(diagnostic);
  const drills = el('section',undefined,'card pacing-drills'); drills.hidden = true; view.append(drills);
  api(`/metrics/pacing?exam=${profile.exam}`).then(data => {
    if (!view.isConnected || !data.drills?.length) return;
    const actions = el('div',undefined,'actions');
    for (const part of data.drills) actions.append(button(`${part.label_vi} · ${part.target_seconds} giây/câu`,() => startDrill(part),true));
    drills.append(el('h2','Luyện nhịp theo phần'),el('p','Một bài ngắn của đúng phần đó, có đồng hồ theo nhịp mục tiêu.','muted'),actions); drills.hidden = false;
  }).catch(() => {});
  const history = el('section',undefined,'card stack'); history.append(el('h2','Lịch sử thi thử của bạn')); view.append(history);
  const loadHistory = async () => {
    const data = await api(`/tests?exam=${profile.exam}&offset=${offset}`); if (!view.isConnected) return;
    history.replaceChildren(el('h2','Lịch sử thi thử của bạn'),el('p',`${data.total} bài · lưu trên tài khoản, mở được trên thiết bị khác`));
    for (const row of data.attempts) history.append(button(`#${row.id} · ${row.kind === 'diagnostic' ? 'Chẩn đoán' : row.kind === 'mock_full' ? 'Đề đầy đủ' : 'Bài ngắn'} · ${skillNames[row.skill] || 'Nghe + Đọc'} · ${row.finished_at ? `Đã nộp ${row.correct}/${row.total}` : 'Tiếp tục'} · ${row.started_at}`,() => openTest(row.id),true));
    if (!data.attempts.length) history.append(el('p','Chưa có bài thi trong kỳ thi này.','empty'));
    const pages=el('div',undefined,'actions');
    if (offset) pages.append(button('Trang trước',() => renderTests(Math.max(0,offset-20)),true));
    if (offset+20<data.total) pages.append(button('Trang tiếp',() => renderTests(offset+20),true));history.append(pages);
  };
  loadHistory().catch(error => {if (view.isConnected) {showError(error);history.append(button('Tải lại lịch sử',loadHistory,true));}});
  const resume = el('form',undefined,'card actions'), id = el('input');
  id.type = 'number'; id.min = 1; id.step = 1; id.required = true; id.placeholder = 'Mã bài thi';
  const open = el('button','Mở bài theo mã','btn secondary'); open.type = 'submit'; resume.append(field('Tiếp tục trên thiết bị khác',id),open);
  resume.addEventListener('submit',async event => {
    event.preventDefault(); open.disabled = true;
    try { await openTest(Number(id.value)); } catch (error) { showError(error); } finally { open.disabled = false; }
  }); view.append(resume);
}

async function startDrill(part) {
  const attempt = await api('/practice','POST',{exam:profile.exam,skill:part.skill,section:part.section,mode:'adaptive'});
  page = 'practice'; renderAttempt(attempt,part.target_seconds);
}

function pacingCard(rows, title) {
  const card = el('section',undefined,'card pacing-report'), wrap = el('div',undefined,'scroll-x'), table = el('table'), head = el('tr');
  for (const label of ['Phần','Câu','Giây/câu','Mục tiêu','']) { const th = el('th',label); th.scope = 'col'; head.append(th); }
  table.append(head);
  for (const part of rows) {
    const tr = el('tr'), action = el('td'), slow = part.target_seconds && part.seconds_per_question > part.target_seconds;
    tr.append(el('td',part.label_vi),el('td',String(part.questions)),el('td',`${part.seconds_per_question}${slow ? ' (chậm)' : ''}`),el('td',part.target_seconds ? `≤ ${part.target_seconds}` : 'theo audio'),action);
    if (part.target_seconds) action.append(button('Luyện có giờ',() => startDrill(part),true));
    table.append(tr);
  }
  wrap.append(table); card.append(el('h2',title),wrap);
  return card;
}

// Shared by every exam's result page: seen-item warning and pace per part, above the questions.
function mockExtras(view, form, result) {
  if (result.novelty?.low) { const note = el('section',result.novelty.note_vi,'card novelty-warning'); note.setAttribute('role','note'); view.insertBefore(note,form); }
  if (result.pacing?.length) view.insertBefore(pacingCard(result.pacing,'Nhịp làm bài'),form);
}

async function openTest(id) {
  const previous = root.firstElementChild;
  const data = await api(`/tests/${id}`);
  if (previous?.isConnected) { testIds(ids => [...new Set([...ids,id])]); renderTest(data); }
}

// Serializing writes prevents a slow older response from replacing a newer draft.
function draftSaver(save, status = () => {}) {
  let latest, version = 0, saved = 0, running = null;
  async function flush() {
    if (running) {
      const current = running;
      await current;
      if (running === current) running = null;
      if (saved < version) return flush();
      return;
    }
    running = (async () => {
      while (saved < version) {
        const revision = version, snapshot = latest;
        status('Đang lưu nháp…');
        try { await save(snapshot); saved = revision; }
        catch (error) { status('Chưa lưu được nháp. Giữ trang mở và thử lại.'); throw error; }
      }
      status('Đã lưu nháp trên server');
    })();
    try { await running; } finally { running = null; }
  }
  return {
    update(answers) { latest = structuredClone(answers); version++; return flush(); },
    flush,
    get dirty() { return saved < version; },
  };
}

function remainingTime(deadline, serverNow, startedAt, now = performance.now()) {
  return Math.max(0,deadline - serverNow - (now - startedAt) / 1000);
}

function renderTest(data) {
  page = 'tests';
  go(`#/tests/${data.attempt_id}`);
  const zhOn = isZh() && !!data.hsk_level, hskk = data.paper?.kind === 'hskk';
  const skillLabel = zhOn && hskk ? 'HSKK' : zhOn && data.skill === 'general' && (data.tasks?.length || data.items.some(i => i.skill === 'writing')) ? 'Nghe + Đọc + Viết' : skillNames[data.skill];
  const view = shell(`Bài thi #${data.attempt_id}`,`${data.exam.toUpperCase()}${zhOn ? ' ' + (data.hsk_level === 7 ? '7–9' : data.hsk_level) : ''} · ${skillLabel} · ${{mock_mini:'Thi thử ngắn',mock_full:'Đề đầy đủ',diagnostic:'Chẩn đoán'}[data.mode] || data.mode} · ${clock(data.duration_sec)}`);
  const result = data.result, answers = structuredClone(data.answers || {}), jaOn = isJa(), jlptOn = data.paper?.kind === 'jlpt', topikPaper = data.paper?.kind === 'topik' ? data.paper : null;
  const toeicSource = data.paper?.kind === 'toeic_source';
  const ieltsSource = data.paper?.kind === 'ielts_source';
  if (toeicSource || ieltsSource) view.append(el('p',`${data.paper.title} · ${data.paper.provider}`,'card'));
  // TOPIK II plays 듣기 1–20 once and 21–50 twice: each part carries its own count.
  const topikPlays = item => topikPaper?.parts.find(part => part.ids.includes(item.id))?.plays || topikPaper?.plays || 1;
  const aiHints = result ? hintStatus() : null;
  if (!result) firstQuestion.shown();
  if (jaOn) { jaHideScript = !result; cleanups.push(() => { jaHideScript = false; }); }
  if (zhOn) { zhHideScript = !result; cleanups.push(() => { zhHideScript = false; }); }
  const form = el('form'), bar = el('div',undefined,'test-bar card');
  // The blueprint decides pinyin: HSK1-2 print it above the characters, HSK3 does not; after submitting the P toggle returns.
  if (zhOn && !result) form.classList.add(data.hsk_level <= 2 ? 'zh-py-on' : 'zh-py-off');
  if (zhOn) form.addEventListener('keydown',event => { if (event.key === 'Enter' && (zh.composing(event) || event.target.tagName === 'INPUT')) event.preventDefault(); });
  if (jaOn) form.addEventListener('keydown',event => { if (event.key === 'Enter' && (ja.composing(event) || event.target.tagName === 'INPUT')) event.preventDefault(); });
  const timer = el('strong',result ? 'Đã hoàn thành' : ''), status = el('span',result ? '' : 'Nháp được lưu khi bạn đổi đáp án.','muted');
  const submit = el('button','Nộp bài','btn'); submit.type = 'submit';
  bar.append(timer,status); if (!result) bar.append(submit); form.append(bar); view.append(form);
  if (zhOn && result) view.insertBefore(zhToolbar(),form);
  if (zhOn && data.paper?.parts?.length) {
    const overview = el('details',undefined,'card'); overview.append(el('summary',`Cấu trúc đề · ${hskk ? 'HSKK' : `HSK ${data.hsk_level}`} · ${data.paper.parts.reduce((n,part) => n + part.count,0)} câu`));
    const list = el('ul',undefined,'zh-bank-list');
    for (const part of data.paper.parts) list.append(el('li',`${skillNames[part.skill]} · phần ${part.no}: ${part.label_vi} · ${part.count} câu${part.task ? ' (bài tự luận, ước tính)' : ''}${part.substituted ? ' · dùng dạng gần nhất do bộ đề thiếu' : ''}`));
    overview.append(list); view.insertBefore(overview,form);
  }
  if (jlptOn && data.paper.parts?.length) {
    const overview = el('details',undefined,'card jlpt-paper'); overview.open = !result;
    overview.append(el('summary',`Cấu trúc đề · JLPT N${data.jlpt_level || ''} · ${data.paper.parts.reduce((n,part) => n + part.count,0)} câu${data.paper.max_score ? ` · ${data.paper.max_score} điểm, đạt ${data.paper.pass_score}` : ''}`));
    const list = el('ul',undefined,'zh-bank-list');
    for (const block of data.paper.blocks || []) list.append(el('li',`${block.label} · ${block.minutes} phút`));
    for (const part of data.paper.parts) list.append(el('li',`${part.label_vi} · ${part.count} câu`));
    overview.append(list); if (!result) overview.append(el('small','Mỗi khối có đồng hồ riêng; hết giờ khối nào thì khối đó khóa. Phần nghe chỉ phát một lượt.','muted')); view.insertBefore(overview,form);
  }
  if (topikPaper) {
    const overview = el('details',undefined,'card ko-paper'); overview.open = !result;
    overview.append(el('summary',`Cấu trúc đề · TOPIK ${topikPaper.paper || 'I'} ${topikPaper.format.toUpperCase()} · ${topikPaper.parts.reduce((n,part) => n + part.count,0)} câu · ${topikPaper.max_score} điểm`));
    const list = el('ul',undefined,'zh-bank-list');
    for (const part of topikPaper.parts) list.append(el('li',`${part.label_vi} · ${part.count} câu`));
    overview.append(list); if (!result) overview.append(el('small',`Phần Nghe và phần Đọc có đồng hồ riêng. ${topikPaper.paper === 'II' ? 'Câu nghe 1–20 phát 1 lần, 21–50 phát 2 lần.' : `Mỗi bài nghe phát ${topikPaper.plays} lần.`}${topikPaper.writing ? ` ${topikPaper.writing.note_vi}` : ''}`,'muted')); view.insertBefore(overview,form);
  }
  const startedAt = performance.now();
  let closed = !!result, submitting = false, retryAfter = 0;
  // Time since the previous answer goes to the item just answered; the server bounds it.
  const times = {}, questions = [];
  // Ratings are not part of the server draft; keep them across a reload of this tab.
  const ratingKey = `english-path.rating.${user.id}.${data.attempt_id}`;
  let ratings = {};
  try { ratings = JSON.parse(sessionStorage.getItem(ratingKey)) || {}; } catch { /* storage unavailable */ }
  let mark = startedAt;
  const saver = draftSaver(snapshot => api(`/tests/${data.attempt_id}/draft`,'PUT',{answers:snapshot}),message => { status.textContent = message; });
  const leave = event => { if (saver.dirty && !closed) { event.preventDefault(); event.returnValue = ''; } };
  const flush = async () => { if (!closed) await saver.flush(); };
  if (!result) {
    pendingSave = flush;
    document.body.dataset.kbMode = 'exam';
    window.addEventListener('beforeunload',leave);
    cleanups.push(() => { closed = true; if (pendingSave === flush) pendingSave = null; window.removeEventListener('beforeunload',leave); });
  }
  function disableAnswers(value) { for (const input of form.querySelectorAll('input,textarea,button')) input.disabled = value || input.dataset.keepDisabled === 'true' || input.closest('[data-section-locked="true"]') != null; }
  async function finish(expired = false) {
    if (closed || submitting) return;
    submitting = true; disableAnswers(true); stopAudio();
    try {
      if (!expired) await saver.flush();
      const graded = await api(`/tests/${data.attempt_id}/submit`,'POST',{answers:expired ? {} : answers,times,confidence:ratings});
      if (view.isConnected) {
        try { await openTest(graded.attempt_id); }
        catch (error) {
          // The grade is committed even if the follow-up fetch fails.
          renderTest({...data,result:graded});
          showError(new Error('Đã nộp bài. Mở lại bài theo mã để tải transcript đầy đủ.'));
        }
      }
      closed = true;
      if (pendingSave === flush) pendingSave = null;
    } catch (error) {
      if (error.offline) {
        // The deadline passed or the learner submitted offline: keep the answers and let the queue deliver them once.
        platform?.queue.add({kind:'test_submit',path:`/tests/${data.attempt_id}/submit`,body:{answers:expired ? {} : answers,times,confidence:ratings},label:`Bài thi #${data.attempt_id}`,attempt:data.attempt_id});
        closed = true; if (pendingSave === flush) pendingSave = null; disableAnswers(true);
        if (view.isConnected) { showError(new Error('Đang offline — bài thi đã lưu trong hàng đợi và sẽ tự nộp khi có mạng.')); status.textContent = 'Bài đã vào hàng đợi, sẽ tự nộp khi có mạng.'; }
        return;
      }
      retryAfter = performance.now() + 5000;
      if (view.isConnected) { showError(error); status.textContent = expired ? 'Hết giờ. Chưa tải được kết quả; sẽ thử lại.' : 'Chưa nộp được. Hãy kiểm tra kết nối rồi nộp lại.'; }
      if (!expired) disableAnswers(false);
    } finally { submitting = false; }
  }
  // No exam here deducts for a wrong answer, so a blank is warned about before submitting.
  const blankNotice = el('section',undefined,'card zh-alert blank-warning'); blankNotice.setAttribute('role','alert'); blankNotice.hidden = true; bar.after(blankNotice);
  const blanks = () => questions.filter(q => !q.fieldset.closest('[data-section-locked="true"]') && !answers[q.item]?.[q.question]?.trim());
  function warnBlanks() {
    const open = blanks();
    if (!open.length) return false;
    const choices = open.map(q => q.fieldset.querySelectorAll('input[type="radio"]')).filter(radios => radios.length > 1);
    const gain = Math.round(choices.reduce((sum,radios) => sum + 1 / radios.length,0) * 10) / 10;
    const actions = el('div',undefined,'actions');
    if (choices.length) actions.append(button(`Chọn nhanh ${choices.length} câu trống`,() => {
      for (const radios of choices) { radios[0].checked = true; radios[0].dispatchEvent(new Event('input',{bubbles:true})); }
      if (!warnBlanks()) { blankNotice.hidden = true; status.textContent = 'Đã chọn xong. Bấm Nộp bài lần nữa.'; }
    }));
    actions.append(button('Nộp luôn',() => { blankNotice.hidden = true; return finish(); },true),button('Làm tiếp',() => { blankNotice.hidden = true; open[0].fieldset.scrollIntoView({block:'center'}); },true));
    blankNotice.replaceChildren(el('h2',`Còn ${open.length} câu trống`),el('p',`Câu sai không bị trừ điểm.${gain ? ` Đoán ${choices.length} câu trắc nghiệm trống được thêm khoảng ${gain} câu đúng kỳ vọng.` : ''}`),actions);
    blankNotice.hidden = false; blankNotice.scrollIntoView({block:'nearest'});
    return true;
  }
  form.addEventListener('submit',event => { event.preventDefault(); if (!closed && !submitting && !warnBlanks()) void finish(); });
  let number = 0;
  const fullListeningItem = data.items.find(item => item.source_full_listening_sec);
  for (const item of data.items) {
    const section = el('section',undefined,'card test-item');
    section.dataset.skill = item.skill; if (item.block) section.dataset.block = item.block;
    const shared = zhOn && zhSharedBank(item);
    section.append(el('h2',toeicSource ? `Part ${item.section.match(/\d+/)?.[0]}` : `${skillNames[item.skill]} · ${item.section} · ${item.title}`)); if (zhOn) zhAppendContext(section,item,shared); else if (jaOn) jaAppendContext(section,item); else appendContext(section,item);
    const jaBadge = jaOn && jaDraftBadge(item); if (jaBadge) section.append(jaBadge);
    if (item.skill === 'listening' && (!item.source_full_listening_sec || item === fullListeningItem)) {
      if (result) section.append(button(item.source_full_listening_sec ? 'Nghe lại toàn bộ phần Nghe' : 'Nghe lại',() => item.source_recording ? playSourceRecording(item.exam,item.audio_file) : speak(practiceAudio(item)),true));
      else {
        const played = data.audio_claimed.includes(item.id);
        const listenLabel = item.source_full_listening_sec ? '▶ Phát toàn bộ phần Nghe một lượt' : '▶ Nghe một lượt';
        // play_once items never offer a replay; the server hands the audio out a single time.
        const play = button(played ? 'Đã cấp audio · không phát lại' : topikPaper ? `▶ Nghe (phát ${topikPlays(item)} lần)` : listenLabel,async () => {
          if (!item.source_recording && (isJa() ? !(await ja.canSpeak()) : isKo() ? !(await ko.canSpeak()) : isZh() ? !(await zh.canSpeak()) : !window.speechSynthesis || !window.SpeechSynthesisUtterance)) throw new Error('Thiết bị chưa có giọng đọc phù hợp với bài nghe này.');
          // tick() re-enables section buttons every 250ms; keep this one locked while the one-time claim is in flight.
          play.dataset.keepDisabled = 'true';
          let audio;
          try { audio = await api(`/tests/${data.attempt_id}/audio`,'POST',{item_id:item.id}); }
          catch (error) { play.dataset.keepDisabled = 'false'; throw error; }
          play.textContent = 'Đã cấp audio · không phát lại'; play.dataset.keepDisabled = 'true';
          if (!view.isConnected || closed) return;
          if (item.source_recording) return playSourceRecording(item.exam,audio.audio_file);
          const lines = practiceAudio({...item,audio_script:audio.audio_script,questions:audio.questions.length ? audio.questions : item.questions});
          speak(Array.from({length:topikPaper ? topikPlays(item) : 1},() => lines).flat(),jaOn ? ja.rateFor(item.jlpt_level) : topikPaper ? ko.rateFor(item.topik_level) : undefined);
        });
        play.disabled = played; play.dataset.keepDisabled = String(played); section.append(play);
      }
    }
    for (const question of item.questions) {
      const name = `answer-${++number}`;
      const labelNumber = toeicSource || ieltsSource ? question.id.slice(1) : number;
      const feedback = result?.feedback.find(f => f.item_id === item.id && f.id === question.id);
      const index = item.questions.indexOf(question);
      let fieldset;
      if (zhOn) { fieldset = el('fieldset',undefined,'question'); zhFillQuestion(fieldset,{item,question,name,number,value:feedback?.response || answers[item.id]?.[question.id] || '',disabled:!!result,shared,passage:shared ? (item.passages || []).find(p => p.label === String(index + 1)) ?? null : null}); }
      else if (jaOn) { fieldset = el('fieldset',undefined,'question'); jaFillQuestion(fieldset,{item,question,name,number,value:feedback?.response || answers[item.id]?.[question.id] || '',disabled:!!result,play:false}); }
      else fieldset = questionField({...question,prompt:ieltsSource ? `Câu ${labelNumber}` : `${labelNumber}. ${question.prompt || 'Chọn câu trả lời đúng'}`},name,feedback?.response || answers[item.id]?.[question.id] || '',!!result,item.options_audio_only && !result);
      if (!result) questions.push({fieldset,item:item.id,question:question.id});
      if (!result) fieldset.addEventListener('input',event => {
        answers[item.id] ||= {}; answers[item.id][question.id] = event.target.value;
        // Scripted picks (quick-pick) are not time spent on the item.
        if (event.isTrusted) { const now = performance.now(); times[item.id] = Math.round((times[item.id] || 0) + now - mark); mark = now; }
        void saver.update(answers).catch(error => { if (view.isConnected) showError(error); });
      });
      if (!result) fieldset.append(rvRating(ratings[item.id]?.[question.id],sure => {
        (ratings[item.id] ||= {})[question.id] = sure;
        try { sessionStorage.setItem(ratingKey,JSON.stringify(ratings)); } catch { /* storage unavailable */ }
      }));
      if (feedback) {
        const box = el('div',undefined,`feedback${feedback.correct ? ' correct' : ''}`);
        box.append(el('strong',`${feedback.correct ? 'Đúng' : 'Cần xem lại'} · ${feedback.answer}`),el('p',feedback.explanation_vi));
        if (feedback.evidence) box.append(el('p',`Bằng chứng: ${feedback.evidence}`));
        if (feedback.trap_vi) box.append(el('p',`Lưu ý: ${feedback.trap_vi}`));
        if (feedback.answer_text) box.append(el('p',`Đáp án: ${feedback.answer_text}`));
        if (feedback.zh) box.append(zhFeedback(feedback.zh));
        const order = jaOn && feedback.star_order ? jaStarOrder(question,feedback.star_order) : null; if (order) box.append(order);
        hintAsk(box,aiHints,data.attempt_id,item.id,question.id);
        rvMarkRating(box,feedback);
        fieldset.append(box);
      }
      section.append(fieldset);
    }
    form.append(section);
    if (result && practiceAudio(item).length) {
      section.append(details('Transcript',practiceAudio(item).map(line => `${line.speaker ? `${line.speaker}: ` : ''}${line.text}`).join('\n')));
      if (zhOn && item.audio_script?.some(line => line.pinyin)) section.append(details('Pinyin của transcript',item.audio_script.map(line => line.pinyin || '').join('\n')));
    }
  }
  if (zhOn) for (const task of data.tasks || []) {
    const submitted = result?.tasks?.find(t => t.task_id === task.id);
    form.append(zhMockTask(task,data,{result,submitted,hskLevel:data.hsk_level}));
  }
  if (result && zhOn && result.parts) { renderZhMockResult(view,form,data,result); mockExtras(view,form,result); return; }
  if (result && jlptOn && result.score) { renderJlptMockResult(view,form,data,result); mockExtras(view,form,result); return; }
  if (result && topikPaper && result.score) { renderKoMockResult(view,form,data,result); mockExtras(view,form,result); return; }
  if (result) {
    const summary = el('section',undefined,'card hero');
    summary.append(el('h2',`${result.correct}/${result.total} câu đúng`));
    if (result.score.value != null) summary.append(el('p',`Điểm tham khảo: ${result.score.value}`));
    for (const [skill,score] of Object.entries(result.scores)) summary.append(el('p',`${skillNames[skill]}: ${score.correct}/${score.total} · ${score.score.value} (ước tính)`));
    summary.append(el('p',result.score.note_vi),el('small',`${result.expired ? 'Hết giờ: chấm theo nháp đã lưu. ' : ''}${result.note_vi}`)); view.insertBefore(summary,form);
    mockExtras(view,form,result);
    addReflection(view,{attempt_id:data.attempt_id});
    view.append(button('← Chọn bài thi',() => navigate('tests'),true)); return;
  }
  const windows = data.section_windows || [];
  const windowKey = now => windows.filter(w => now >= w.starts_at && now < w.deadline).map(w => w.block || w.skill).join(',');
  const initialWindow = windowKey(data.server_now); let transitioning = false;
  function tick() {
    if (closed) return;
    const remaining = remainingTime(data.deadline,data.server_now,startedAt);
    // Mini/diagnostic open every section at once; naming one of them ("Nghe còn …") would mislead.
    const now = data.deadline - remaining, open = windows.filter(w => now >= w.starts_at && now < w.deadline), current = open.length === 1 ? open[0] : null;
    timer.textContent = current ? `${jlptOn && current.label ? current.label : skillNames[current.skill]} còn ${clock(current.deadline-now)} · Tổng ${clock(remaining)}` : `Còn ${clock(remaining)}`;
    for (const section of form.querySelectorAll('.test-item')) {
      const window = windows.find(w => jlptOn && section.dataset.block ? w.block === section.dataset.block : w.skill === section.dataset.skill), locked = !!window && (now < window.starts_at || now >= window.deadline);
      section.dataset.sectionLocked = String(locked); section.hidden = locked;
      for (const input of section.querySelectorAll('input,textarea,button')) input.disabled = locked || submitting || input.dataset.keepDisabled === 'true';
    }
    if (remaining && windowKey(now) !== initialWindow && !transitioning) {
      transitioning = true; stopAudio(); status.textContent = 'Đang chuyển phần; phần trước đã khóa theo đồng hồ server.';
      void saver.flush().then(() => openTest(data.attempt_id)).catch(error => { transitioning = false; showError(error); });
    }
    timer.className = remaining < 60 ? 'deadline-warning' : '';
    if (!remaining) {
      disableAnswers(true); stopAudio();
      if (performance.now() >= retryAfter) void finish(true);
    }
  }
  const interval = setInterval(tick,250);
  const retry = setInterval(() => { if (!closed && saver.dirty && remainingTime(data.deadline,data.server_now,startedAt) > 0) void saver.flush().catch(() => {}); },5000);
  cleanups.push(() => { clearInterval(interval); clearInterval(retry); }); tick();
}

// Set by roadmap actions: speaking fluency (3 timed rounds 4/3/2 style) and writing revision (rewrite a corrected submission).
let fluencyPlan = null, writingRevision = false;
async function renderTasks(skill, diagnostic = false) {
  page = skill; go(`#/${skill}`);
  const revision = skill === 'writing' && writingRevision; writingRevision = false;
  if (skill !== 'speaking') fluencyPlan = null;
  const view = shell(`${diagnostic ? 'Chẩn đoán' : 'Luyện'} ${skillNames[skill]}`,'Chọn đề, thực hành, tự kiểm tra và sửa lại theo phản hồi. Khi chẩn đoán, bài mẫu chỉ mở sau khi nộp.');
  const [data,history] = await Promise.all([api(`/tasks?exam=${profile.exam}&skill=${skill}`),api('/submissions')]);
  if (!view.isConnected) return;
  if (fluencyPlan && skill === 'speaking') view.append(el('p',`Luyện trôi chảy: chọn một đề rồi nói ${fluencyPlan.rounds.join(' → ')} giây cùng chủ đề (3 vòng, mỗi vòng ngắn hơn).`,'banner info'));
  if (revision) {
    const box = el('section',undefined,'card stack'); box.dataset.revision = ''; box.append(el('h2','Viết lại bản đã sửa'),el('p','Chọn một bài đã nộp gần đây, đọc phản hồi rồi viết lại bản tốt hơn.','muted'));
    const recent = history.submissions.filter(s => s.exam === profile.exam && s.skill === 'writing').slice(0,5);
    if (!recent.length) box.append(el('p','Chưa có bài Viết nào để viết lại. Hãy nộp một bài trước.','muted'));
    for (const s of recent) { const row = el('div',undefined,'row'); row.append(el('span',`#${s.id} · ${s.section} · ${s.created_at}`),button(`Viết lại bài #${s.id}`,async () => { const full = await api(`/submissions/${s.id}`); renderTaskEditor(full.task,full); },true)); box.append(row); }
    view.append(box);
  }
  const mode = el('input'); mode.type = 'checkbox'; mode.checked = diagnostic;
  const option = el('label',undefined,'option'); option.append(mode,el('span','Dùng bài này để cập nhật ước tính đầu vào (chấm văn bản tham khảo).')); view.append(option);
  if (!data.tasks.length) view.append(el('p','Chưa có đề cho kỹ năng này.','empty'));
  const grid = el('div',undefined,'grid');
  const zhOrder = Object.keys(ZH_TASK_NAMES);
  const tasks = isZh() ? [...data.tasks].sort((a,b) => zhOrder.indexOf(a.section) - zhOrder.indexOf(b.section)) : data.tasks;
  let lastSection = '';
  for (const task of tasks) {
    if (isZh() && task.section !== lastSection) { lastSection = task.section; grid.append(el('h3',ZH_TASK_NAMES[task.section] || task.section,'section-header zh-task-head')); }
    const card = el('section',undefined,'card');
    card.append(el('small',task.shared ? 'Phát âm tiếng Anh chung · không dùng chẩn đoán' : task.section),el('h3',task.title),el('p',task.topic || '', 'muted'),button('Mở đề',() => { if (fluencyPlan) fluencyPlan = {...fluencyPlan,taskId:task.id,round:0}; renderTaskEditor(task,null,task.shared ? false : mode.checked); })); grid.append(card);
  }
  view.append(grid,el('h2','Bài đã nộp','section-header'));
  if (!history.submissions.some(s => s.exam === profile.exam && s.skill === skill)) view.append(el('p','Chưa có bài nộp nào. Mở một đề ở trên để bắt đầu.','empty'));
  for (const submission of history.submissions.filter(s => s.exam === profile.exam && s.skill === skill)) {
    const row = el('div',undefined,'row');
    row.append(el('span',`${submission.section} · ${submission.created_at}${submission.parent_id ? ' · Bản sửa' : ''}`),button(`Xem bài #${submission.id}`,() => openSubmission(submission.id),true)); view.append(row);
  }
  if (skill === 'speaking') {
    const recent = history.submissions.filter(s => s.exam === profile.exam && s.skill === skill).slice().reverse();
    const byTask = new Map(); for (const s of recent) { if (!byTask.has(s.task_id)) byTask.set(s.task_id,[]); byTask.get(s.task_id).push(s); }
    for (const [taskId,rounds] of byTask) if (rounds.length >= 2) {
      const title = data.tasks.find(task => task.id === taskId)?.title || 'Bài nói đã nộp';
      view.append(progressChart(`Cùng chủ đề ${title} · tốc độ`,rounds.map(s => ({label:`#${s.id} · ${s.metrics.duration_sec}s`,value:Math.round(s.metrics.wpm ?? s.metrics.chars_per_min ?? 0)})),isZh() ? 'chữ/phút' : 'từ/phút'),progressChart('Từ đệm trong các lượt (không đo khoảng dừng)',rounds.map(s => ({label:`#${s.id}`,value:s.metrics.fillers})),'lần'));
      const paused = rounds.filter(s => s.metrics.pauses); if (paused.length >= 2) view.append(progressChart('Khoảng ngừng từ 0,25 giây · mỗi phút',paused.map(s => ({label:`#${s.id}`,value:Math.round(s.metrics.pauses.per_min)})),'lần'));
    }
  }
}

const ZH_TASK_NAMES = {w_sentence:'Viết một câu theo từ cho sẵn',t_written:'Dịch Việt → Trung (viết)',s_repeat:'Nghe và nhắc lại (HSKK)',s_answer:'Trả lời câu hỏi (HSKK)',s_view:'Nói theo chủ đề (HSKK)',s_picture:'Nhìn tranh nói (HSKK)',s_retell:'Nghe kể lại (HSKK)',t_oral:'Dịch Việt → Trung (nói)'};
function genreParts(task) {
  if (task.section === 'task1_academic') return ['Mở bài: diễn đạt lại dữ liệu','Overview: hai xu hướng/đặc điểm nổi bật','Chi tiết 1: so sánh kèm số liệu','Chi tiết 2: đối chiếu nhóm còn lại'];
  if (task.section.includes('email')) return ['Lời chào và mục đích','Trả lời từng yêu cầu + chi tiết','Hành động tiếp theo và lời kết'];
  if (task.section.includes('picture')) return ['Chủ thể + hành động + địa điểm; dùng đủ từ khóa'];
  return ['Mở bài: chủ đề và lập trường','Luận điểm 1 → lý do → ví dụ','Luận điểm 2/ý đối lập → bằng chứng','Kết luận: tổng hợp, không thêm ý mới'];
}

function modelParagraphRole(task, paragraph, index) {
  const text = paragraph.trim();
  if (task.section.includes('email')) {
    if (/^(dear|hello|hi)\b/iu.test(text)) return 'Lời chào';
    if (/^(sincerely|(?:best|kind|warm) regards|regards|yours|best wishes)\b/iu.test(text)) return 'Lời kết và chữ ký';
    if (/\?|\bquestions?\b/iu.test(text)) return 'Câu hỏi cần làm rõ';
    if (/\b(please|could you|would you|would (?:also )?appreciate|request)\b/iu.test(text)) return 'Yêu cầu hoặc hành động tiếp theo';
    if (/^thank/iu.test(text) && text.split(/\s+/u).length <= 15) return 'Lời cảm ơn';
    if (/\b(writing|confirm|reply|respond)\b/iu.test(text) || index <= 1) return 'Mục đích và thông tin chính';
    return 'Thông tin hoặc giải thích bổ sung';
  }
  if (task.section === 'task1_academic') {
    if (/^(overall|in summary|in general|generally)\b/iu.test(text)) return 'Overview: đặc điểm hoặc xu hướng nổi bật';
    return index === 0 ? 'Mở bài: giới thiệu dữ liệu' : 'Chi tiết: số liệu, so sánh hoặc diễn biến';
  }
  if (task.section.includes('picture')) return 'Chủ thể, hành động và địa điểm';
  if (/^(in conclusion|to conclude|to sum up|in summary|on balance|all things considered)\b/iu.test(text)) return 'Kết luận: tổng hợp ý chính';
  return index === 0 ? 'Mở bài: chủ đề và lập trường' : 'Thân bài: luận điểm, giải thích hoặc ví dụ';
}

function structuredModel(task, sample) {
  const box = el('details',undefined,'card'); box.append(el('summary',`Phân tích bài mẫu ${sample.score}`),el('p','Màu phân biệt các đoạn; nhãn chức năng là gợi ý để tự đối chiếu với nội dung.','footnote'));
  const paragraphs = sample.text.split(/\n\s*\n/u);
  paragraphs.forEach((paragraph,i) => { const part = el('div',undefined,'model-part'); part.append(el('strong',modelParagraphRole(task,paragraph,i)),el('p',paragraph)); box.append(part); });
  box.append(el('p',sample.comment_vi)); return box;
}

// The passage without the instruction paragraph; keep in step with read_aloud_text in production.rs.
const readAloudText = task => task.data || task.prompt.split('\n\n').slice(1).join('\n\n') || task.prompt;
function readAloudModel(task) {
  const box = el('section',undefined,'card'), drill = task.id.startsWith('pronunciation-'), say = rate => speak([{text:readAloudText(task)}],rate), actions = el('div',undefined,'actions');
  actions.append(button('▶ Nghe mẫu',() => say(1)),button('▶ Nghe chậm',() => say(.75),true),button('Dừng',stopAudio,true));
  box.append(el('h2','Nghe mẫu'),el('p',drill ? 'Nghe mẫu vài lần, đọc đuổi theo, rồi mới ghi âm.' : 'Tự đọc một lượt như thi thật trước, sau đó nghe mẫu để so rồi ghi lại.','muted'),actions); return box;
}

function renderTaskEditor(task, parent = null, diagnostic = false) {
  page = task.topic_id ? 'topics' : task.skill;
  go(`#/task/${slug(task.id)}`); platform?.recent.set('task',task.id,task);
  const view = shell(task.title,`${task.foundation ? 'Nền tảng dùng chung' : task.exam.toUpperCase()} · ${skillNames[task.skill]} · ${parent ? 'Sửa bài đã nộp' : diagnostic ? 'Chẩn đoán đầu vào' : 'Thực hành'}`);
  if (diagnostic) experience?.setExam(true);
  const zhOn = isZh(), repeat = zhOn && task.section === 's_repeat', translate = zhOn && ['t_written','t_oral'].includes(task.section);
  view.append(button(task.topic_id ? '← Về chủ đề' : '← Chọn đề',() => task.topic_id ? openTopic(task.topic_id) : renderTasks(task.skill,diagnostic),true));
  if (zhOn) view.append(zhToolbar());
  if (repeat) {
    view.append(el('div','Nghe câu rồi nhắc lại đúng từng chữ, giữ đúng thanh điệu. Câu gốc chỉ hiện sau khi nộp.','passage'),kbPlayButton('▶ Nghe câu',() => speak([{text:task.prompt}],zh.rateFor(task.hsk_level || 3))));
  } else view.append(zhOn ? zhLine(task.prompt,task.prompt_pinyin,'div','passage') : el('div',task.prompt,'passage'));
  if (translate && task.source_text) { const source = el('div',task.source_text,'passage zh-source'); source.lang = 'vi'; view.append(el('h2','Câu cần dịch','section-header'),source); }
  if (task.image) appendImage(view,task.image);
  if (task.data && !(task.image && ['w_picture','s_describe_picture'].includes(task.section))) view.append(el('pre',task.data,'passage'));
  if (task.questions?.length) for (const question of task.questions) view.append(el('p',question));
  if (task.keywords?.length) view.append(el('p',`Từ gợi ý: ${task.keywords.join(' · ')}`));
  if (task.outline_vi) view.append(details('Gợi ý lập dàn ý',task.outline_vi));
  if (task.tips_vi) view.append(details('Chiến lược làm bài',task.tips_vi));
  if (task.useful_language?.length) view.append(details('Cụm từ hữu ích',task.useful_language.join('\n')));
  const form = el('form',undefined,'card stack'), text = el('textarea');
  text.rows = 14; text.maxLength = 30000; text.required = true;
  // A new spoken take starts empty: the old words with the new duration would give a false speed.
  const retake = task.skill === 'speaking', initial = retake ? '' : parent?.text || ''; text.value = initial;
  text.placeholder = zhOn ? (task.skill === 'speaking' ? 'Bản nhận dạng giọng nói (ASR) hoặc gõ lại câu bạn đã nói, bằng chữ Hán…' : translate ? 'Viết bản dịch tiếng Trung tại đây…' : 'Viết bằng chữ Hán tại đây…') : task.skill === 'speaking' ? 'Nghe bản ghi rồi nhập hoặc sửa transcript tiếng Anh tại đây…' : 'Viết bài tiếng Anh tại đây…';
  const duration = el('input'); duration.type = 'number'; duration.min = task.skill === 'speaking' ? 1 : 0; duration.max = 14400; duration.step = 1; duration.value = retake ? '' : parent?.metrics?.duration_sec || ''; duration.required = task.skill === 'speaking';
  const counter = el('p',undefined,'muted');
  const unit = isZh() ? 'chữ' : 'từ';
  const minUnits = zhOn ? task.min_chars || task.min_words : task.min_words;
  const updateCount = () => { counter.textContent = `${isZh() ? zh.countChars(text.value) : text.value.trim() ? text.value.trim().split(/\s+/u).length : 0} ${unit}${minUnits ? ` · Mục tiêu ${minUnits} ${unit}` : ''}${zhOn && task.skill === 'writing' && zh.looksLatin(text.value) ? ' · Bạn đang gõ chữ Latin: hãy bật bộ gõ pinyin (IME) để gõ chữ Hán.' : ''}`; };
  if (cjkTag()) text.lang = cjkTag();
  text.addEventListener('input',updateCount); updateCount();
  if (retake && parent?.text) {
    const previous = details('Lời nói lượt trước',parent.text);
    // Recording again starts blank; a typed transcript is edited from the previous one on request.
    previous.append(button('Sửa từ lời lượt trước',() => { text.value = parent.text; text.dispatchEvent(new Event('input',{bubbles:true})); text.focus(); },true));
    view.append(previous);
  }
  if (!zhOn && !diagnostic && task.section === 's_read_aloud') view.append(readAloudModel(task));
  const outline = el('textarea'); outline.rows = 3; outline.maxLength = 2000; outline.value = parent?.heuristic?.outline || ''; outline.placeholder = 'Ý chính → lý do → ví dụ';
  form.append(field('Dàn ý riêng (lưu cùng bài, không chấm)',outline),field(task.skill === 'speaking' ? 'Transcript có thể chỉnh sửa' : 'Bài làm',text),counter,field('Thời lượng thực hành (giây)',duration));
  if (task.skill === 'writing' && !zhOn) {
    const scaffold = el('details',undefined,'card'); scaffold.append(el('summary','Điền khung trước khi viết độc lập'));
    const parts = genreParts(task), fields = parts.map(label => { const input = el('textarea'); input.rows = 2; scaffold.append(field(label,input)); return input; });
    scaffold.append(button('Chuyển khung thành dàn ý',() => { outline.value = fields.map((input,i) => `${parts[i]}: ${input.value}`).join('\n'); },true)); form.prepend(scaffold);
    if (!diagnostic && task.has_samples !== false && !translate) {
      const models = el('div'); const learn = button('Học theo mẫu trước khi viết',async () => {
        const data = await api(`/tasks/${task.id}/model`); if (!view.isConnected) return;
        models.replaceChildren(el('p',data.note_vi),...data.samples.map(sample => structuredModel(task,sample)));
      },true); form.prepend(learn,models);
    }
    addCountdown(form,300,'Lập dàn ý');
  }
  const selfReview = el('textarea'); selfReview.rows = 2; selfReview.maxLength = 2000; selfReview.value = parent?.heuristic?.self_review || '';
  let capture;
  if (task.skill === 'speaking') {
    if (task.prep_seconds) addCountdown(form,task.prep_seconds,'Chuẩn bị');
    addCountdown(form,task.response_seconds || 120,'Thời gian nói');
    const limit = select([['0','Tự dừng'],['120','Lượt 1 · 2 phút'],['90','Lượt 2 · 90 giây'],['60','Lượt 3 · 1 phút'],...(task.response_seconds ? [[String(task.response_seconds),`Theo đề · ${task.response_seconds} giây`]] : [])]);
    if (fluencyPlan?.taskId === task.id) {
      const done = fluencyPlan.round >= fluencyPlan.rounds.length, banner = el('p',done ? `Đã xong ${fluencyPlan.rounds.length} vòng luyện trôi chảy cùng chủ đề.` : `Luyện trôi chảy · vòng ${fluencyPlan.round + 1}/${fluencyPlan.rounds.length} · nói ${fluencyPlan.rounds[fluencyPlan.round]} giây`,'banner info'); banner.dataset.fluency = '';
      banner.setAttribute('role','status'); form.append(banner);
      for (const seconds of fluencyPlan.rounds) if (![...limit.options].some(o => o.value === String(seconds))) limit.append(new Option(`${seconds} giây`,String(seconds)));
      if (!done) limit.value = String(fluencyPlan.rounds[fluencyPlan.round]);
    }
    form.append(field('Lặp cùng chủ đề: chọn giới hạn rồi ghi từng lượt',limit));
    if (zhOn && task.response_seconds && !(fluencyPlan?.taskId === task.id)) limit.value = String(task.response_seconds);
    capture = recorder(form,text,duration,() => Number(limit.value),zhOn);
    form.append(field('Tự nghe: đánh dấu thời điểm ngập ngừng/âm cuối và cách sửa',selfReview),button('Đánh dấu thời điểm đang nghe',() => { selfReview.value += `${selfReview.value ? '\n' : ''}${clock(capture.position())}: `; selfReview.focus(); },true));
    form.append(el('p','Mỗi lượt nói có thể nộp thành một phiên bản mới để so sánh WPM và từ đệm. Tải bản ghi trước khi nộp.','footnote'));
  } else {
    addCountdown(form,(task.time_minutes || (translate ? 5 : task.exam === 'ielts' ? (/1/.test(task.section) ? 20 : 40) : 30)) * 60,'Thời gian viết');
    // Fallback is 30 minutes for TOEIC and HSK alike; an HSK task states its own time_minutes from the blueprint.
  }
  for (const label of task.skill === 'writing' ? (zhOn ? ['Đã làm đúng yêu cầu (từ cho sẵn hoặc đủ ý của câu cần dịch)','Đã kiểm tra chữ Hán và dấu câu 。？！','Đã đọc lại và sửa lỗi dễ thấy'] : ['Đã trả lời đúng yêu cầu và có ý chính rõ ràng','Đã kiểm tra bố cục, từ nối và ví dụ','Đã kiểm tra từ vựng, thì và số ít/số nhiều']) : ['Đã nghe lại bản ghi và đánh dấu chỗ ngập ngừng','Đã sửa transcript theo đúng lời mình nói']) {
    const check = el('input'); check.type = 'checkbox'; check.required = true;
    const row = el('label',undefined,'option'); row.append(check,el('span',label)); form.append(row);
  }
  const submit = el('button','Nộp & nhận phản hồi offline','btn'); submit.type = 'submit'; form.append(submit);
  const pending = {};
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (capture?.isRecording()) { showError(new Error('Dừng ghi và nghe lại bản ghi trước khi nộp.')); return; }
    if (zhOn && task.skill === 'speaking' && !zh.hasHan(text.value) && !/[a-zü]/i.test(text.value)) { showError(new Error('Chưa có transcript: dùng nhận dạng giọng nói hoặc gõ lại câu bạn đã nói.')); return; }
    if (new TextEncoder().encode(text.value).length > 30000) { showError(new Error('Bài làm vượt giới hạn 30000 byte.')); return; }
    submit.disabled = true; let queued = false;
    try {
      // The server dedupes by client_id, so a resend (lost response, offline queue) can never create a second copy; same content keeps the same id.
      const signature = JSON.stringify([text.value,duration.value,selfReview.value,outline.value]);
      if (pending.signature !== signature) Object.assign(pending,{signature,id:crypto.randomUUID()});
      const result = await submitOrQueue('submission','/submissions',{task_id:task.id,text:text.value,duration_sec:duration.value ? Number(duration.value) : undefined,parent_id:parent?.id,diagnostic,self_review:selfReview.value,outline:outline.value,client_id:pending.id,...(capture?.pauses() ? {pauses:capture.pauses()} : {})},`Bài ${skillNames[task.skill]} «${task.title}»`);
      if (!result) { queued = true; return; }
      draft?.clear();
      if (fluencyPlan?.taskId === task.id) fluencyPlan.round++;
      if (view.isConnected) {
        if (task.topic_id) result.task.topic_id = task.topic_id;
        await renderSubmission(result);
        experience?.feedback('complete','Bạn đã hoàn thành một lượt thực hành. Đọc phản hồi rồi chọn một điểm để cải thiện nhé.',`submission:${result.id}`);
      }
    } catch (error) { showError(error); } finally { submit.disabled = queued; }
  });
  view.append(form);
  const draft = keepDraft(form,`task:${task.id}:${parent?.id || 0}`);
  const leave = event => { if (text.value.trim() !== initial.trim()) { event.preventDefault(); event.returnValue = ''; } };
  window.addEventListener('beforeunload',leave); cleanups.push(() => window.removeEventListener('beforeunload',leave));
}

// Shared lesson timer. Absolute Date.now deadlines keep it correct when the tab sleeps; it never locks the exercise.
function addCountdown(view, seconds, title, options = {}) {
  let total = Math.max(1,Math.round(seconds)), remaining = total * 1000, end = 0, interval = null, expired = false;
  const box = el('div',undefined,'countdown'), label = el('strong',title), clockText = el('span',clock(total),'countdown-clock');
  const bar = el('progress',undefined,'countdown-bar'); bar.max = total; bar.value = total; bar.setAttribute('aria-label',`Tiến độ ${title}`);
  const note = el('p',undefined,'countdown-note'); note.setAttribute('role','status'); note.hidden = true;
  const minutes = el('input'); minutes.type = 'number'; minutes.min = 1; minutes.max = 180; minutes.value = String(Math.max(1,Math.round(total / 60))); minutes.setAttribute('aria-label',`Số phút ${title}`);
  const head = el('div',undefined,'countdown-head'); head.append(label,clockText);
  const controls = el('div',undefined,'actions');
  const left = () => running() ? Math.max(0,end - Date.now()) : remaining;
  const running = () => interval !== null;
  function draw() {
    const ms = left(); clockText.textContent = clock(ms / 1000); bar.value = Math.ceil(ms / 1000);
    box.classList.toggle('expired',expired);
  }
  function halt() { clearInterval(interval); interval = null; }
  function finish() {
    halt(); remaining = 0; expired = true; draw(); startButton.textContent = 'Bắt đầu đếm giờ';
    note.hidden = false; note.textContent = options.doneText || 'Hết giờ. Bạn vẫn có thể làm tiếp; hãy kiểm tra lại và nộp bài.';
    if (typeof navigator.vibrate === 'function') navigator.vibrate([200,100,200]);
  }
  function reset(newTotal = total) {
    halt(); total = newTotal; remaining = total * 1000; expired = false; bar.max = total; note.hidden = true; startButton.textContent = 'Bắt đầu đếm giờ'; draw();
  }
  const startButton = button('Bắt đầu đếm giờ',() => {
    if (running()) { remaining = left(); halt(); startButton.textContent = 'Tiếp tục đếm giờ'; draw(); return; }
    if (expired || remaining <= 0) reset();
    end = Date.now() + remaining; note.hidden = true; startButton.textContent = 'Tạm dừng đếm giờ';
    interval = setInterval(() => { if (!box.isConnected) halt(); else if (Date.now() >= end) finish(); else { draw(); experience?.tick(left() / 1000); } },250);
  },true);
  startButton.disabled = false;
  const resetButton = button('Đặt lại giờ',() => reset(),true);
  minutes.addEventListener('change',() => { const value = Math.min(180,Math.max(1,Math.round(Number(minutes.value)) || 1)); minutes.value = String(value); reset(value * 60); });
  const wrap = el('label',undefined,'countdown-minutes'); wrap.append(el('span','Phút'),minutes);
  controls.append(startButton,resetButton,wrap); box.append(head,bar,controls,note); view.append(box);
  cleanups.push(halt);
  return box;
}

async function openSubmission(id) {
  const previous = root.firstElementChild, data = await api(`/submissions/${id}`);
  if (previous?.isConnected) await renderSubmission(data);
}

function rangeText(range) { return range ? `${range.low}–${range.high}` : 'Chưa đo'; }

function nextTransferTask(tasks,current,submissions) {
  const attempts = new Map();
  for (const row of submissions) if (row.exam === current.exam && row.skill === current.skill) attempts.set(row.task_id,(attempts.get(row.task_id) || 0)+1);
  const topic = value => (value || '').trim().toLowerCase();
  const novelty = task => topic(current.topic) && topic(task.topic) && topic(current.topic) !== topic(task.topic) ? 1 : 0;
  return tasks.filter(task => task.id !== current.id && task.exam === current.exam && task.skill === current.skill && !task.shared && !task.foundation && !task.id.startsWith('pronunciation-'))
    .sort((a,b) => Number(b.section === current.section)-Number(a.section === current.section)
      || Number(!attempts.has(b.id))-Number(!attempts.has(a.id)) || novelty(b)-novelty(a)
      || (attempts.get(a.id) || 0)-(attempts.get(b.id) || 0) || a.id.localeCompare(b.id))[0] || null;
}

function addTransferPractice(view,data) {
  const task = data.task;
  if (!['toeic','ielts'].includes(task.exam) || !['writing','speaking'].includes(task.skill) || task.foundation || task.shared || task.id.startsWith('pronunciation-') || data.attempt_id) return;
  const box = el('section',undefined,'card stack'), status = el('p','','muted'); status.setAttribute('role','status');
  box.append(el('h2','Sửa một điểm rồi áp dụng'),el('p','Chọn một lỗi cần sửa, làm lại bài này, rồi thử một đề khác để kiểm tra điều đã học.'));
  const repeating = task.skill === 'speaking' && fluencyPlan?.taskId === task.id && fluencyPlan.round < fluencyPlan.rounds.length;
  if (data.parent_id && !repeating) {
    const next = button('Áp dụng sang đề mới',async () => {
      next.disabled = true; status.textContent = 'Đang chọn một đề khác…';
      try {
        const [available,history] = await Promise.all([api(`/tasks?exam=${task.exam}&skill=${task.skill}`),api('/submissions')]);
        if (!view.isConnected) return;
        const chosen = nextTransferTask(available.tasks,task,history.submissions);
        if (!chosen) { status.textContent = 'Chưa có đề khác phù hợp. Bạn có thể tiếp tục sửa bài này.'; return; }
        fluencyPlan = null;
        renderTaskEditor(chosen);
      } catch (error) { if (view.isConnected) { status.textContent = 'Chưa tải được đề khác. Bài hiện tại vẫn được lưu.'; showError(error); } }
      finally { if (next.isConnected) next.disabled = false; }
    },true);
    box.append(next,status);
  } else box.append(el('p',repeating ? 'Hoàn thành các vòng nói cùng chủ đề, rồi thử một đề khác.' : 'Sau khi nộp một bản sửa, bạn có thể chuyển sang đề khác.','muted'));
  view.append(box);
}

async function renderSubmission(data) {
  page = data.task.topic_id ? 'topics' : data.task.skill;
  go(`#/submission/${data.id}`);
  const view = shell('Phản hồi bài làm',`${data.task.title} · Bài #${data.id}${data.parent_id ? ` · Sửa từ #${data.parent_id}` : ''}`);
  const heuristic = data.heuristic, metrics = data.metrics, zhOn = isZh() && heuristic.scale === 'hsk_0_100';
  const hero = el('section',undefined,'card hero');
  if (zhOn) {
    hero.append(el('p','Ước tính offline · thang 0–100','eyebrow'),el('h2',`Ước tính ${heuristic.point_estimate}/100 · khoảng ${rangeText(heuristic.band_range)}`),el('p',heuristic.label_vi,'muted'),el('p',`${metrics.char_count} chữ · ${metrics.sentences} câu${data.task.skill === 'speaking' ? ` · ${Math.round(metrics.chars_per_min)} chữ/phút · ${metrics.fillers} từ đệm` : ''}`));
    if (metrics.chrf != null) hero.append(el('p',`Độ gần bản tham khảo (chrF): ${Math.round(metrics.chrf * 100)}% · phủ từ khóa: ${Math.round((metrics.term_coverage || 0) * 100)}% · tỉ lệ độ dài: ${Math.round((metrics.length_ratio || 0) * 100)}%`));
    if (metrics.repeat_accuracy != null) hero.append(el('p',`Khớp câu gốc theo chữ (ASR): ${Math.round(metrics.repeat_accuracy * 100)}%`));
  } else hero.append(el('h2',data.task.foundation ? 'Phản hồi luyện ngôn ngữ' : `Khoảng văn bản tham khảo: ${rangeText(heuristic.band_range)}`),el('p',data.task.foundation ? 'Bài theo chủ đề, không quy đổi thành điểm thi.' : isZh() ? 'Tín hiệu văn bản tham khảo. Không phải điểm HSK/HSKK chính thức.' : `Thang 0–9 từ dấu hiệu văn bản. ${data.task.exam === 'toeic' ? 'Không phải điểm thi chính thức hay điểm TOEIC Writing/Speaking.' : 'Không phải band IELTS chính thức.'}`),el('p',`${metrics.word_count} ${isZh() ? 'chữ' : 'từ'} · ${metrics.paragraphs} đoạn${data.task.skill === 'speaking' ? ` · ${Math.round(metrics.wpm)} từ/phút · ${metrics.fillers} từ đệm` : ''}`));
  for (const note of heuristic.feedback_vi) if (!(zhOn && note.startsWith('Ước tính offline'))) hero.append(el('p',note,'muted'));
  view.append(hero);
  if (zhOn) { const own = details('Bài đã nộp',data.text); own.lang = 'zh-CN'; view.append(own); } else view.append(details('Bài đã nộp',data.text));
  const names = {accuracy:'Độ khớp với câu gốc (ASR)',similarity:'Độ gần bản tham khảo (chrF)',required_terms:'Phủ từ khóa bắt buộc',length:'Độ dài',keywords:'Dùng từ cho sẵn',task_coverage:'Đủ ý theo yêu cầu',cohesion:'Từ nối và cấu trúc',vocabulary_level:'Từ vựng theo cấp',task_response:'Đáp ứng yêu cầu (dấu hiệu văn bản)',coherence:'Mạch lạc',lexical_resource:'Vốn từ',grammar:'Ngữ pháp',fluency_text_proxy:'Trôi chảy (ước tính văn bản)',pronunciation:'Phát âm'};
  const table = el('table'), body = el('tbody');
  for (const [name,value] of Object.entries(heuristic.criteria)) { const row = el('tr'); row.append(el('th',names[name] || name),el('td',rangeText(value))); body.append(row); }
  table.append(body); const criteria = el('section',undefined,'card'); criteria.append(el('h2','Theo tiêu chí'),table); view.append(criteria);
  const focused = heuristic.focused_errors?.length ? heuristic.focused_errors : heuristic.errors.slice(0,3);
  const errors = el('section',undefined,'card'); errors.append(el('h2','Tập trung sửa tối đa 3 nhóm lỗi'));
  if (!focused.length) errors.append(el('p','Chưa phát hiện mẫu lỗi trong bộ quy tắc; hãy tiếp tục tự kiểm tra nội dung và ngữ pháp.'));
  for (const error of focused) errors.append(el('p',error.correction ? `${error.original} → ${error.correction}` : error.original),el('p',error.explanation_vi,'muted'));
  for (const exercise of heuristic.next_exercises || []) errors.append(el('p',`• ${exercise}`));
  if (metrics.pauses) hero.append(el('p',`Khoảng ngừng từ 0,25 giây: ${metrics.pauses.count} lần (${Math.round(metrics.pauses.per_min)}/phút, trung bình ${metrics.pauses.mean_sec.toFixed(1)} giây) · tốc độ lúc đang nói: ${Math.round(metrics.pauses.articulation_per_min)} ${zhOn ? 'chữ' : 'từ'}/phút`));
  if (data.corrections?.length) {
    const answers = el('details',undefined,'card'); answers.append(el('summary','Xem lời giải các lỗi (tự sửa trước)'),errors);
    view.append(selfFixes(data.corrections,'Tự sửa trước khi xem đáp án'),answers);
  } else view.append(errors);
  view.append(details('Bản sửa theo quy tắc — cần tự kiểm tra',heuristic.corrected_text));
  if (metrics.read_aloud && zhOn) {
    const box = el('section',undefined,'card stack'), ra = metrics.read_aloud;
    box.append(el('h2','Đối chiếu với câu gốc'),el('p',`Khớp ${Math.round(ra.accuracy * 100)}% theo ${ra.mode === 'pinyin' ? 'pinyin' : 'chữ'} (ước tính từ văn bản ASR, không đo phát âm)`),zhAsrDiff(ra.diff));
    if (ra.tone_hint) box.append(el('p','Gợi ý thanh điệu: có chữ đúng âm nhưng sai thanh. Nghe lại câu gốc và chú ý thanh của từng chữ.','vocab-note'));
    box.append(zhLine(data.task.prompt,data.task.prompt_pinyin,'p','passage')); view.append(box);
  } else if (metrics.read_aloud) view.append(renderDiff(metrics.read_aloud));
  if (data.references?.length) view.append(details('Bản dịch tham khảo (có thể có cách dịch khác cũng đúng)',data.references.join('\n')));
  let comparison = data.comparison;
  if (!comparison && data.parent_id) {
    try {
      const parent = await api(`/submissions/${data.parent_id}`);
      comparison = {before_metrics:parent.metrics,before_heuristic:parent.heuristic,after_metrics:metrics,after_heuristic:heuristic};
    } catch (error) { if (view.isConnected) showError(error); }
  }
  if (!view.isConnected) return;
  if (comparison) {
    const box = el('section',undefined,'card'); box.append(el('h2','So sánh trước → sau'),el('p',zhOn ? `Số chữ: ${comparison.before_metrics.char_count} → ${metrics.char_count}` : `Số từ: ${comparison.before_metrics.word_count} → ${metrics.word_count}`));
    if (!data.task.foundation) box.append(el('p',`Khoảng tham khảo: ${rangeText(comparison.before_heuristic.band_range)} → ${rangeText(comparison.after_heuristic.band_range)}`));
    if (data.task.skill === 'speaking') box.append(el('p',zhOn ? `Chữ/phút: ${Math.round(comparison.before_metrics.chars_per_min)} → ${Math.round(metrics.chars_per_min)} · Từ đệm: ${comparison.before_metrics.fillers} → ${metrics.fillers}` : `Từ/phút: ${Math.round(comparison.before_metrics.wpm)} → ${Math.round(metrics.wpm)} · Từ đệm: ${comparison.before_metrics.fillers} → ${metrics.fillers}`));
    view.append(box);
  }
  if (heuristic.outline) view.append(details('Dàn ý của bạn — đối chiếu xem bài đã đủ ý chưa',heuristic.outline));
  if (heuristic.self_review) view.append(details('Tự nhận xét trước khi xem phản hồi',heuristic.self_review));
  for (const sample of data.samples || []) view.append(data.task.skill === 'writing' ? structuredModel(data.task,sample) : details(`Bài mẫu ${sample.score}`,`${sample.text}\n\n${sample.comment_vi}`));
  if (data.task.skill === 'speaking' && data.samples?.length) {
    const gap = el('section',undefined,'grid card'); gap.append(details('Lời mình nói',data.text),details('Đối chiếu bài mẫu; chọn cụm để nói lại',data.samples[0].text)); view.append(gap);
    if (!zhOn) { const listen = el('div',undefined,'actions'); listen.append(button('▶ Nghe bài mẫu',() => speak([{text:data.samples[0].text}],1),true),button('Dừng',stopAudio,true)); view.append(listen); }
  }
  for (const phrase of data.task.useful_language || []) addPhraseCard(view,phrase,'',undefined,`Ôn cụm: ${phrase}`);
  if (data.task.skill === 'speaking' && fluencyPlan?.taskId === data.task.id && fluencyPlan.round < fluencyPlan.rounds.length) view.append(button(`Nói tiếp vòng ${fluencyPlan.round + 1}/${fluencyPlan.rounds.length} · ${fluencyPlan.rounds[fluencyPlan.round]} giây`,() => renderTaskEditor(data.task,data)));
  if (data.task.section === 's_read_aloud' && !zhOn) view.append(readAloudModel(data.task));
  view.append(button('Sửa bài & nộp phiên bản tiếp theo',() => renderTaskEditor(data.task,data)),button(data.task.topic_id ? '← Về chủ đề' : '← Danh sách đề',() => data.task.topic_id ? openTopic(data.task.topic_id) : renderTasks(data.task.skill),true));
  addTransferPractice(view,data);
  addReflection(view,{submission_id:data.id});
  if (!data.task.foundation) await addAiGrading(view,data);
}

async function addAiGrading(view, data) {
  const box = el('section',undefined,'card');
  function show(result) {
    const grade = result.grade || result;
    box.replaceChildren(el('h2','Phản hồi AI (tham khảo)'));
    for (const criterion of grade.criteria || []) box.append(el('p',`${criterion.name}: ${criterion.low}–${criterion.high} · ${criterion.reason_vi}`));
    for (const error of grade.errors || []) box.append(el('p',`${error.original} → ${error.corrected}`),el('p',error.explanation_vi));
    if (grade.errors?.length && langOf() === 'en') box.append(el('p','Các câu này đã vào Sổ lỗi sai để bạn tự viết lại từ ngày mai.','muted'));
    if (grade.upgraded_text) box.append(details('Bản nâng cấp',grade.upgraded_text));
    for (const exercise of grade.exercises || []) box.append(el('p',exercise));
    box.append(el('small',grade.limitations_vi || 'Điểm tham khảo từ AI.'));
  }
  if (data.ai) { show(data.ai); view.append(box); return; }
  try {
    const status = await api('/ai/status');
    if (!view.isConnected || !status.enabled) return;
    box.append(el('h2','Chấm thêm bằng AI'),el('p',`Còn ${status.remaining}/${status.daily_limit} lượt hôm nay. Gửi bài làm tới dịch vụ AI và có thể phát sinh phí API. Lượt gọi lỗi vẫn tính vào hạn mức.`));
    const action = button('Gửi bài & chấm AI (có phí)',async () => {
      const result = await api(`/submissions/${data.id}/ai`,'POST',{});
      if (view.isConnected) show(result);
    }); action.disabled = status.remaining <= 0; box.append(action); view.append(box);
  } catch (error) { if (view.isConnected) { box.append(el('p','Không tải được trạng thái AI. Phản hồi offline vẫn xem được.','muted')); view.append(box); } }
}

function courseImage(url, label) {
  if (!url?.startsWith('/api/assets/momo-')) return null;
  const image = el('img',undefined,'course-image');
  image.src = url; image.alt = label; image.loading = 'lazy';
  image.addEventListener('error',() => image.remove(),{once:true});
  return image;
}

function courseWord(w) {
  if (w.zh) return zhWordCard(w);
  if (w.ja) return jaWordCard(w);
  if (w.ko) return koWordCard(w);
  const card = el('section',undefined,'card stack');
  card.append(el('h2',w.term),el('p',[w.ipa,w.part_of_speech].filter(Boolean).join(' · ')),el('p',w.meaning_vi));
  const image = courseImage(w.image_url,`Minh họa: ${w.term}`); if (image) card.append(image);
  if (w.example_en) card.append(el('p',w.example_en));
  if (w.example_vi) card.append(el('p',w.example_vi,'muted'));
  const enSrc = provenanceLine(w); if (enSrc) card.append(enSrc);
  if (w.status === 'draft') card.append(el('small','AI đã rà, chưa có người bản ngữ rà.','muted'));
  card.append(button('Nghe từ & ví dụ',() => speak([{text:w.term},...(w.example_en ? [{text:w.example_en}] : [])]),true));
  if (w.progress) card.append(el('small',`Cấp ${w.progress.level}/5 · ${w.progress.reps} lượt ôn · Đến hạn ${new Date(w.progress.due_at*1000).toLocaleString('vi-VN')}`));
  return card;
}

// "Lịch ôn thông minh": FSRS parameters (default vs fitted to the learner's own reviews), target retention, and leech cards sent back for relearning.
function srsPanel() {
  const box = el('section',undefined,'card stack'); box.id = 'srs-panel';
  const lang = langOf();
  async function load() {
    let status, leeches;
    try { [status,leeches] = await Promise.all([api(`/srs/status?lang=${lang}`),api(`/srs/leeches?lang=${lang}`)]); }
    catch { box.hidden = true; return; }
    if (!box.isConnected) return;
    box.hidden = false;
    const min = status.min_reviews || 400, personal = status.params_source === 'personal';
    const meter = el('progress'); meter.max = min; meter.value = Math.min(min,status.review_count); meter.setAttribute('aria-label','Số lượt ôn so với mức cần để tối ưu');
    const near = status.days_to_exam != null && status.days_to_exam >= 0 && status.days_to_exam <= 14;
    const optimize = button(status.optimizing ? 'Đang tối ưu…' : 'Tối ưu theo dữ liệu của tôi',async () => {
      const result = await api(`/srs/optimize?lang=${lang}`,'POST');
      showError(new Error(result.improved ? 'Đã cập nhật tham số ôn tập theo dữ liệu của bạn.' : 'Đã thử tối ưu nhưng chưa cải thiện hơn mặc định; giữ nguyên tham số hiện tại.'));
      await load();
    });
    optimize.id = 'srs-optimize'; optimize.dataset.keepDisabled = String(status.review_count < min || !!status.optimizing); optimize.disabled = optimize.dataset.keepDisabled === 'true';
    if (status.review_count < min) optimize.title = `Cần ít nhất ${min} lượt ôn (hiện có ${status.review_count}).`;
    const rows = [
      el('p',`Tham số: ${personal ? 'cá nhân hóa' : 'mặc định'}${personal && status.trained_at ? ` · huấn luyện từ ${status.trained_reviews || 0} lượt ôn ngày ${new Date(status.trained_at * 1000).toLocaleDateString('vi-VN')}` : ''}`),
      el('p',`Số lượt ôn: ${status.review_count} / ${min}`),meter,
      el('p',`Tỉ lệ nhớ mục tiêu: ${Math.round((status.desired_retention || 0.9) * 100)}%${near ? ` (tăng vì còn ${status.days_to_exam} ngày đến kỳ thi)` : ''}`),
      optimize,
    ];
    box.replaceChildren(el('h2','Lịch ôn thông minh'),...rows,el('h3','Thẻ hay quên'));
    if (!leeches.leeches.length) box.append(el('p',`Chưa có thẻ nào quên từ ${leeches.threshold || 8} lần trở lên.`,'empty'));
    for (const leech of leeches.leeches) {
      const row = el('div',undefined,'row leech-row');
      row.append(el('span',`${leech.term} — ${leech.meaning_vi || ''} (quên ${leech.lapses} lần)`),button('Học lại',async () => { await api(`/srs/leeches/${encodeURIComponent(leech.card)}/reset`,'POST',{}); await load(); },true));
      box.append(row);
    }
  }
  box.hidden = true; void load();
  return box;
}

async function renderCourses() {
  page = 'courses'; go('#/courses');
  const view = shell('Khóa từ vựng','Học theo nhóm 5 từ: xem thẻ → tự nhớ lại → nghe/chọn/gõ → ôn khi đến hạn.');
  const en = langOf() === 'en';
  const [data,cards] = await Promise.all([api('/courses'),en ? api(`/srs?exam=${profile.exam}`).catch(() => null) : null]); if (!view.isConnected) return;
  const actions = el('div',undefined,'actions');
  actions.append(button(`Ôn ${data.due} từ đến hạn`,() => startCourseSession('review'),true),button('Sổ tay từ đã học',() => renderCourseNotebook(),true));
  actions.firstChild.disabled = data.due === 0;
  // SM-2 flashcards (cards the learner saved) only exist for English; zh/ja review everything through the courses above.
  if (en) actions.append(button(`Thẻ tự lưu · ${cards?.cards?.length ?? 0} đến hạn`,() => navigate('srs'),true));
  view.append(el('p',`${data.courses.length} khóa · ${data.courses.reduce((n,r) => n+r.words,0).toLocaleString('vi-VN')} mục từ · Đã học ${data.learned}`,'card'),actions);
  view.append(srsPanel());
  view.append(details('Cách học và lịch ôn','Mỗi lượt học 5 từ, xem nghĩa và câu ví dụ rồi kiểm tra bằng chọn nghĩa, nghe chọn từ hoặc gõ tiếng Anh. Trả lời sai sẽ gặp lại cuối lượt. Khi ôn, chỉ lần trả lời đầu được ghi vào lịch FSRS-6 (mục tiêu nhớ 90%); đúng quá 10 giây được tính Hard. Từ mới quay lại sau 10 phút; khi nhớ ổn, khoảng ôn tăng theo độ bền trí nhớ. Cấp 1–5 thể hiện độ bền, không phải điểm thi. Lịch này độc lập với Ôn flashcard TOEIC/IELTS.'));
  const search = el('input'); search.type = 'search'; search.placeholder = 'Tên khóa hoặc mục tiêu';
  const list = el('div',undefined,'grid'); view.append(field('Tìm khóa học',search),list);
  function draw() {
    const query = search.value.trim().toLocaleLowerCase('vi'); list.replaceChildren();
    for (const row of data.courses.filter(r => `${r.course.title} ${r.course.goal}`.toLocaleLowerCase('vi').includes(query))) {
      const c = row.course, card = el('section',undefined,'card stack');
      card.append(el('h2',c.title),el('p',c.goal),el('small',`${row.lessons} bài · ${row.words} mục từ · Đã học ${row.learned} · Đến hạn ${row.due}`),button('Mở khóa',() => openCourse(c.id))); list.append(card);
    }
    if (!list.childElementCount) list.append(el('p','Không có khóa phù hợp.','empty'));
  }
  search.addEventListener('input',draw); draw();
}

const topicFilters = {q:'',domain:'',exam:'',level:'',skill:''};
let grammarTopic = '';
async function renderGrammar() {
  page='grammar';go('#/grammar');const view=shell('Game ngữ pháp','Nhớ quy tắc → thử trong câu → hiểu vì sao → gặp lại sau. Không đua tốc độ, không quy đổi thành điểm thi.');
  const data=await api(`/grammar?lang=${langOf()}`);if(!view.isConnected)return;
  // The server falls back to English topics while a language has none; Korean learners get the tool only.
  if(isKo()&&data.lang!=='ko'){view.append(el('p','Bài ngữ pháp TOPIK đang được bổ sung.','empty'),koConjugateCard());return;}
  const topic=select([['','Trộn các chủ điểm'],...data.topics.map(r=>[r.topic.id,`${r.topic.name_vi} · ${isZh()?'HSK '+r.topic.hsk:isKo()?'TOPIK cấp '+r.topic.topik:'level '+r.topic.level}`])]);topic.value=grammarTopic;
  topic.addEventListener('change',()=>{grammarTopic=topic.value;});view.append(field('Chủ điểm ngữ pháp',topic));
  if(data.resume_id)view.append(button('Tiếp tục lượt đang chơi',()=>openGrammarSession(data.resume_id),true));
  view.append(el('p',`${data.topics.length} chủ điểm · ${data.total} câu · ${data.mistakes} lỗi cần luyện lại · ${data.due} câu đến hạn ôn`,'card'));
  const modes=el('div',undefined,'grammar-modes');
  for(const [mode,name,description]of [
    ['mix','Vòng luyện phối hợp','Tối đa 8 câu: xen kẽ chọn, xếp và sửa. Ưu tiên lỗi cũ, câu đến hạn và câu chưa làm.'],
    ['build','Xếp câu đúng','Chọn các mảnh theo thứ tự. Đọc lại câu và xác định chủ ngữ, động từ, phần bổ nghĩa.'],
    ['choose','Chọn dạng đúng','Chọn cách điền theo ngữ cảnh rồi đối chiếu quy tắc và phương án nhiễu.'],
    ['fix','Thám tử sửa lỗi','Viết lại câu với lỗi đã sửa. Mẫu chấm có giới hạn; luôn xem lại ý nghĩa và cách diễn đạt.'],
    ['review','Ôn lỗi & câu đến hạn','Gặp lại câu trả lời sai lần đầu và câu đến lịch ôn. Đúng lại trong cùng ngày không đẩy nhanh lịch.']
  ]){const card=el('section',undefined,'card stack');card.append(el('h2',name),el('p',description),button(mode==='review'?'Mở lượt ôn':'Bắt đầu chơi',async()=>{const state=await api('/grammar/sessions','POST',{mode,lang:langOf(),...(grammarTopic?{topic_id:grammarTopic}:{})});if(view.isConnected)renderGrammarSession(state);}));if(mode==='review'&&!data.mistakes&&!data.due)card.lastChild.disabled=true;modes.append(card);}
  if(data.lang==='en'){const card=el('section',undefined,'card stack');card.append(el('h2','Động từ bất quy tắc'),el('p','Game riêng cho V2/V3: gõ, trắc nghiệm, nghe, điền câu, nước rút và học theo nhóm mẫu.'),button('Mở game động từ',renderIrregular));view.append(card);}
  if(isKo())view.append(koConjugateCard());
  view.append(modes,details('Cách học để nhớ lâu','Mỗi lượt tối đa 8 câu mới/ôn, câu sai quay lại cuối hàng đợi tối đa hai lần. Chỉ lần trả lời đầu của mỗi câu trong lượt được ghi vào tỷ lệ đúng. Lịch ôn 1–3–7–14–30 ngày tăng tối đa một nấc mỗi ngày; trả lời sai hẹn lại ngày mai. Xem gợi ý khi cần nhưng hãy thử tự nhớ trước. Tỷ lệ đúng phản ánh lượt luyện, không phải điểm TOEIC/IELTS hay chứng nhận thành thạo.'));
  const grid=el('div',undefined,'grid grammar-topics');
  for(const row of data.topics){const card=el('section',undefined,'card stack'),p=row.topic;card.append(el('h2',p.name_vi),el('small',`${isZh()?'HSK '+p.hsk:isKo()?'TOPIK cấp '+p.topik:'Level '+p.level} · Đã luyện ${row.practised}/${row.total} câu · Đúng lần đầu ${row.correct}/${row.attempts} · Lỗi cần ôn ${row.mistakes}`),(isJa() ? jaLines(p.rule_vi,'p') : el('p',p.rule_vi,isZh() || isKo() ? 'lesson' : undefined)),button('Luyện chủ điểm này',async()=>{grammarTopic=p.id;const state=await api('/grammar/sessions','POST',{mode:'mix',lang:langOf(),topic_id:p.id});if(view.isConnected)renderGrammarSession(state);}));grid.append(card);}view.append(el('h2','Tiến độ theo chủ điểm'),grid);
}
const IRR_MODES = [
  ['irr-type','Gõ V2 và V3','Cho động từ nguyên mẫu, tự gõ quá khứ và phân từ.'],
  ['irr-choose','Trắc nghiệm','Chọn đúng V2 hoặc V3 giữa các dạng dễ nhầm.'],
  ['irr-listen','Nghe rồi gõ','Nghe V2, V3 và viết lại đúng chính tả.'],
  ['irr-gap','Điền vào câu','Đặt đúng dạng vào câu ví dụ.'],
  ['irr-sprint','Nước rút 60 giây','Chọn nhanh trong 60 giây, đồng hồ tính ở máy chủ.'],
  ['irr-review','Ôn động từ đã sai & đến hạn','Gặp lại đúng những từ cần nhớ.']
];
async function startIrregular(mode,group) {
  const state=await api('/grammar/irregular/sessions','POST',{mode,...(group?{group}:{})});page='grammar';renderGrammarSession(state);
}
async function renderIrregular() {
  page='grammar';go('#/grammar');const view=shell('Động từ bất quy tắc','Gõ, nghe, điền câu và học theo nhóm mẫu. Từ trả lời sai được hẹn ôn lại.');
  const data=await api('/grammar/irregular');if(!view.isConnected)return;
  view.append(button('← Game ngữ pháp',renderGrammar,true));
  if(data.resume_id)view.append(button('Tiếp tục lượt đang chơi',()=>openGrammarSession(data.resume_id),true));
  view.append(el('p',`${data.total} động từ · ${data.mistakes} lỗi cần luyện lại · ${data.due} từ đến hạn ôn`,'card'));
  const modes=el('div',undefined,'grammar-modes');
  for(const [mode,name,description] of IRR_MODES){const card=el('section',undefined,'card stack');card.append(el('h2',name),el('p',description),button(mode==='irr-review'?'Mở lượt ôn':'Bắt đầu chơi',()=>startIrregular(mode)));if(mode==='irr-review'&&!data.mistakes&&!data.due)card.lastChild.disabled=true;modes.append(card);}
  const grid=el('div',undefined,'grid grammar-topics');
  for(const g of data.groups){const card=el('section',undefined,'card stack');card.append(el('h2',g.name_vi),el('small',`Đã luyện ${g.practised}/${g.total} từ · Đúng lần đầu ${g.correct}/${g.attempts} · Lỗi cần ôn ${g.mistakes} · Đến hạn ${g.due}`),button('Học nhóm này',()=>renderIrregularGroup(g)));grid.append(card);}
  view.append(modes,el('h2','Học theo nhóm mẫu'),grid);
}
function renderIrregularGroup(g) {
  page='grammar';const view=shell(g.name_vi,'Đọc quy tắc và ví dụ trước, rồi luyện đúng nhóm đó.');
  const card=el('section',undefined,'card stack'),list=el('ul',undefined,'irr-examples');for(const line of g.examples)list.append(el('li',line));
  card.append(el('p',g.rule_vi,'grammar-rule'),list,button('Bắt đầu luyện nhóm',()=>startIrregular('irr-group',g.id)));
  view.append(button('← Động từ bất quy tắc',renderIrregular,true),card);
}
function irregularSummary(view,state) {
  const box=el('section',undefined,'card hero stack');
  box.append(el('h2',`Đúng lần đầu ${state.first_correct}/${state.answered_first} từ`),el('p',state.missed.length?'Các từ dưới đây đã vào lịch ôn.':'Không có từ nào sai.'),button('Chọn lượt tiếp theo',renderIrregular));view.append(box);
  for(const v of state.missed){const card=el('section',undefined,'card stack');card.append(el('h3',`${v.base} – ${v.past.join('/')} – ${v.participle.join('/')}`),el('p',v.meaning_vi),el('small',`${v.example_en} (${v.example_vi})`,'muted'));view.append(card);}
}
function renderIrregularSession(state,last) {
  page='grammar';if(!state.complete)go(`#/grammar/${state.id}`);const view=shell(state.complete?'Hoàn thành lượt động từ':'Luyện động từ bất quy tắc','Tự nhớ trước, rồi mới xem đáp án.');
  view.append(button('← Động từ bất quy tắc',renderIrregular,true));
  if(state.complete){irregularSummary(view,state);return;}
  const q=state.question,sprint=state.deadline!==null,header=el('div',undefined,'grammar-score'),progress=el('progress',undefined,'grammar-progress');progress.max=state.total;progress.value=state.answered_first;progress.setAttribute('aria-label','Số từ đã thử lần đầu');
  const timer=el('strong',undefined,'irr-timer');
  header.append(el('strong',q.group_name),el('span',sprint?`Đúng ${state.first_correct}/${state.answered_first}`:`Đã thử ${state.answered_first}/${state.total} từ · Còn ${state.remaining} lượt${q.retry?' · Câu luyện lại':''}`),sprint?timer:progress);view.append(header);
  if(last){const note=el('p',last.correct?`Đúng: ${last.answer}`:`Sai. ${last.verb.base}: ${last.answer}`,'irr-last');note.dataset.correct=String(last.correct);note.setAttribute('role','status');view.append(note);}
  const card=el('section',undefined,'card stack grammar-question'),form=el('form',undefined,'stack irr-form'),controls=[];
  const title=el('h2',{listen:'Nghe và gõ V2, V3',gap:q.sentence,choose:`${q.base} → ${q.slot==='past'?'V2 (quá khứ)':'V3 (phân từ)'}`,forms:q.base}[q.kind]);title.tabIndex=-1;
  card.append(el('p',q.meaning_vi,'eyebrow'),title);
  if(q.kind==='gap')card.append(el('p',`${q.sentence_vi} (${q.base})`,'muted'));
  if(!sprint)card.append(details('Gợi ý quy tắc',q.tip_vi));
  const textInput=label=>{const input=el('input');input.type='text';input.required=true;input.maxLength=40;input.autocomplete='off';input.autocapitalize='off';input.spellcheck=false;controls.push(input);form.append(field(label,input));return input;};
  let answer,done=false,busy=false;
  const send=async value=>{
    if(busy||done)return;busy=true;for(const node of controls)node.disabled=true;
    try{
      const data=await api(`/grammar/sessions/${state.id}/answer`,'POST',{turn:state.turn,answer:value});if(!view.isConnected)return;
      done=true;
      if(data.expired){renderIrregularSession(data.next);return;}
      if(sprint){renderIrregularSession(data.next,data);return;}
      form.replaceChildren();const feedback=el('section',undefined,'grammar-feedback stack');feedback.dataset.correct=String(data.correct);
      const heading=el('h2',data.correct?'Chính xác!':'Chưa đúng');heading.tabIndex=-1;const v=data.verb;
      feedback.append(heading,el('p',`Đáp án: ${data.answer}`),el('p',`${v.example_en} (${v.example_vi})`),el('small',data.repeated?'Từ này sẽ quay lại cuối lượt.':data.first_attempt?'Đã ghi nhận lần thử đầu.':'Đây là lần củng cố.'));
      feedback.append(button('Nghe ba dạng',()=>speak([{text:`${v.base}. ${v.past[0]}. ${v.participle[0]}.`,voice:'en-US'}]),true),button(data.next.complete?'Xem kết quả lượt chơi':'Câu tiếp theo',()=>renderIrregularSession(data.next)));view.append(feedback);heading.focus();
      experience?.feedback(data.next.complete?'complete':data.correct?'correct':'retry',data.correct?'Đúng rồi.':'Nhìn lại ba dạng rồi thử tự nhớ.',`grammar:${state.id}:${state.turn}`);experience?.animate(feedback,data.correct?'correct':'wrong');
    }catch(error){showError(error);for(const node of controls)node.disabled=false;}
    finally{busy=false;}
  };
  if(q.kind==='choose'){
    const choices=el('div',undefined,'irr-choices');choices.dataset.kbChoices='';
    for(const text of q.choices){const option=button(text,()=>send(text),true);controls.push(option);choices.append(option);}
    form.append(choices);
  }else{
    if(q.kind==='listen'){const play=button('▶ Nghe câu này',()=>speak([{text:q.say,voice:'en-US'}]),true);form.append(play);}
    if(q.kind==='gap'){const input=textInput('Dạng còn thiếu');answer=()=>input.value;}
    else{const past=textInput('V2 (quá khứ)'),participle=textInput('V3 (phân từ)');answer=()=>[past.value,participle.value];}
    const submit=el('button','Kiểm tra câu','btn');submit.type='submit';controls.push(submit);form.append(submit);
  }
  form.addEventListener('submit',event=>{event.preventDefault();if(answer)void send(answer());});
  card.append(form);view.append(card);
  (form.querySelector('input')||title).focus();
  if(q.kind==='listen')void speak([{text:q.say,voice:'en-US'}]);
  if(sprint){
    const end=Date.now()+state.deadline-state.server_now;
    const tick=()=>{
      const left=end-Date.now();timer.textContent=`Còn ${Math.max(0,Math.ceil(left/1000))} giây`;
      // The server still accepts answers for a moment after zero, so close the round after that.
      if(left<-1600){clearInterval(interval);if(!done)void send('-');}
      else if(left<=0)for(const node of controls)node.disabled=true;
    };
    const interval=setInterval(()=>{if(!view.isConnected||done)clearInterval(interval);else tick();},200);tick();
    cleanups.push(()=>clearInterval(interval));
  }
}
async function openGrammarSession(id){const previous=root.firstElementChild,state=await api(`/grammar/sessions/${id}`);if(previous?.isConnected)renderGrammarSession(state);}
function renderGrammarSession(state){
  if(state.mode.startsWith('irr-'))return renderIrregularSession(state);
  page='grammar';if(!state.complete)go(`#/grammar/${state.id}`);const view=shell(state.complete?'Hoàn thành lượt ngữ pháp':'Phòng luyện ngữ pháp','Đọc ngữ cảnh, tự thử trước khi mở gợi ý. Lượt đang làm được lưu theo tài khoản.');
  view.append(button('← Game ngữ pháp',renderGrammar,true));
  if(state.complete){const box=el('section',undefined,'card hero stack');box.append(el('h2',`Đúng lần đầu ${state.first_correct}/${state.total} câu`),el('p','Các câu cần ôn đã được lưu. Đừng chỉ học thuộc đáp án: hãy nói một câu mới dùng cùng quy tắc.'),button('Chọn lượt tiếp theo',renderGrammar));view.append(box);return;}
  const q=state.question,header=el('div',undefined,'grammar-score'),progress=el('progress',undefined,'grammar-progress');progress.max=state.total;progress.value=state.answered_first;progress.setAttribute('aria-label','Số câu đã thử lần đầu');
  header.append(el('strong',`${q.topic} · Level ${q.level}`),el('span',`Đã thử ${state.answered_first}/${state.total} câu · Còn ${state.remaining} lượt${q.retry?' · Câu luyện lại':''}`),progress);view.append(header);
  const card=el('section',undefined,'card stack grammar-question'),form=el('form',undefined,'stack');
  const prompt=el('h2',q.prompt);prompt.tabIndex=-1;card.append(el('p',({choose:'Chọn dạng đúng',build:'Xếp câu đúng',fix:'Thám tử sửa lỗi'})[q.kind],'eyebrow'),prompt,(isJa() ? jaDetails('Gợi ý quy tắc',q.tip_vi) : details('Gợi ý quy tắc',q.tip_vi)));
  let answer=()=>'',ordered=[];const controls=[];
  if(q.kind==='choose'){
    const choices=el('div',undefined,'stack');choices.dataset.kbChoices='';for(const text of q.choices){const option=el('label',undefined,'option'),radio=el('input');radio.type='radio';radio.name='choice';radio.value=text;radio.required=true;controls.push(radio);option.append(radio,el('span',text));choices.append(option);}answer=()=>form.querySelector('input[name=choice]:checked')?.value||'';form.append(choices);
  }else if(q.kind==='fix'){
    const input=el('textarea');input.rows=3;input.required=true;input.maxLength=1000;input.autocomplete='off';input.spellcheck=false;if(cjkTag())input.lang=cjkTag();answer=()=>input.value;controls.push(input);form.append(field('Câu đã sửa',input),el('small','Viết lại cả câu. Không chấm viết hoa và dấu chấm/phẩy; hãy giữ nghĩa và tập trung quy tắc đang luyện.'));
  }else{
    const sentence=el('div',undefined,'grammar-sentence'),tokens=el('div',undefined,'grammar-tokens');sentence.setAttribute('aria-label','Câu bạn đang xếp');sentence.setAttribute('aria-live','polite');
    const tokenButtons=q.tokens.map((text,index)=>{const token=button(text,()=>{ordered.push(index);draw();},true);token.classList.add('grammar-token');tokens.append(token);controls.push(token);return token;});
    function draw(){sentence.replaceChildren();for(const index of ordered){const token=button(q.tokens[index],()=>{ordered=ordered.filter(i=>i!==index);draw();},true);token.setAttribute('aria-label',`Bỏ mảnh ${q.tokens[index]}`);sentence.append(token);}tokenButtons.forEach((node,index)=>{node.dataset.keepDisabled=String(ordered.includes(index));node.disabled=ordered.includes(index);});}
    const reset=button('Xếp lại từ đầu',()=>{ordered=[];draw();},true);controls.push(reset);form.append(sentence,tokens,reset);answer=()=>ordered;draw();
  }
  const submit=el('button','Kiểm tra câu','btn');submit.type='submit';form.append(submit);card.append(form);view.append(card);prompt.focus();
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(q.kind==='build'&&ordered.length!==q.tokens.length){showError(new Error('Hãy dùng đủ các mảnh câu.'));return;}
    submit.disabled=true;for(const node of controls)node.disabled=true;
    try{
      const data=await api(`/grammar/sessions/${state.id}/answer`,'POST',{turn:state.turn,answer:answer()});if(!view.isConnected)return;
      form.replaceChildren();const feedback=el('section',undefined,'grammar-feedback stack');feedback.dataset.correct=String(data.correct);
      const heading=el('h2',data.correct?'Chính xác!':'Cùng xem lại quy tắc');heading.tabIndex=-1;
      feedback.append(heading,el('p',`Mẫu đúng: ${data.answer}`),el('p',data.explanation_vi,'grammar-rule'),el('p',data.contrast_vi,'muted'),el('small',data.repeated?'Câu này sẽ quay lại cuối lượt để bạn thử nhớ lại.':data.first_attempt?'Đã ghi nhận lần thử đầu.':'Đây là lần củng cố; không cộng lại vào tỷ lệ đúng lần đầu.'));
      const say=q.kind==='choose'?q.prompt.replace('___',()=>data.answer):data.answer;
      feedback.append(button('Nghe câu đúng',()=>speak([{text:say,voice:'en-US'}]),true),button(data.next.complete?'Xem kết quả lượt chơi':'Câu tiếp theo',()=>renderGrammarSession(data.next)));view.append(feedback);heading.focus();
      experience?.feedback(data.next.complete?'complete':data.correct?'correct':'retry',data.correct?'Đúng rồi. Thử đặt một câu khác cùng quy tắc nhé.':'Đọc lý do rồi thử tự nhớ khi câu quay lại.',`grammar:${state.id}:${state.turn}`);experience?.animate(feedback,data.correct ? 'correct' : 'wrong');
    }catch(error){showError(error);submit.disabled=false;for(const node of controls)node.disabled=node.dataset.keepDisabled==='true';}
  });
}
function topicCoverage(row) {
  const c = row.counts, p = row.progress;
  return `${c.vocabulary} từ/cụm · Nghe ${c.listening} · Đọc ${c.reading} · Viết ${c.writing} · Nói ${c.speaking} · Đã làm ${p.completed_exercises}/${p.total_exercises} bài · Đã học ${p.learned_vocabulary}/${p.total_vocabulary} từ`;
}
async function renderTopics() {
  page = 'topics'; go('#/topics');
  const view = shell('Chủ đề & lĩnh vực','Học từ trong ngữ cảnh rồi luyện Nghe → Đọc → Viết → Nói. Tiến độ dùng lại bài và thẻ gốc.');
  const initial = await api('/topics'); if (!view.isConnected) return;
  const form = el('form',undefined,'card topic-filters'), search = el('input'); search.type = 'search'; search.value = topicFilters.q; search.maxLength = 150;
  search.placeholder = 'Ví dụ: suc khoe, ngân hàng, science';
  const controls = {q:search,domain:select([['','Tất cả lĩnh vực'],...initial.domains.map(d => [d.id,d.name_vi])]),exam:select([['','Mọi mục đích'],['toeic','TOEIC + nền tảng'],['ielts','IELTS + nền tảng']]),level:select([['','Mọi level'],...[1,2,3,4,5].map(n => [String(n),`Đến level ${n}`])]),skill:select([['','Tất cả kỹ năng'],['vocabulary','Từ vựng'],['listening','Nghe'],['reading','Đọc'],['writing','Viết'],['speaking','Nói'],['lesson','Bài học']])};
  const labels = {q:'Tìm chủ đề Việt/Anh',domain:'Lĩnh vực',exam:'Mục đích',level:'Độ khó',skill:'Kỹ năng'};
  for (const [key,control] of Object.entries(controls)) {control.value=topicFilters[key];form.append(field(labels[key],control));}
  const status = el('p',undefined,'muted'); status.setAttribute('role','status');
  const grid = el('div',undefined,'topic-grid'); view.append(form,status,grid);
  let revision = 0, timer;
  function draw(data) {
    status.textContent = `${initial.domains.length} lĩnh vực · ${data.total} chủ đề khớp · ${data.ready} có đủ gói từ vựng + 4 kỹ năng theo bộ lọc`;
    grid.replaceChildren();
    for (const d of initial.domains) {
      const topics = data.topics.filter(r => r.topic.domain_id === d.id); if (!topics.length) continue;
      const group = el('section',undefined,'topic-domain stack'); group.append(el('h2',d.name_vi),el('small',d.name_en));
      for (const row of topics) {
        const card = el('article',undefined,'card stack');
        card.append(el('h3',row.topic.title_vi),el('p',row.topic.title_en,'muted'),el('small',row.ready ? 'Đủ gói học' : 'Đang bổ sung nội dung'),el('p',topicCoverage(row),'footnote'),button('Mở chủ đề',() => openTopic(row.topic.id))); group.append(card);
      }
      grid.append(group);
    }
    if (!data.total) grid.append(el('p','Không có chủ đề phù hợp. Thử bỏ bớt bộ lọc.','empty'));
  }
  async function filter() {
    const current = ++revision;
    for (const [key,control] of Object.entries(controls)) topicFilters[key]=control.value;
    const params = new URLSearchParams(Object.entries(topicFilters).filter(([,v]) => v));
    const data = await api(`/topics?${params}`); if (view.isConnected && current === revision) draw(data);
  }
  form.addEventListener('submit',e => {e.preventDefault();clearTimeout(timer);filter().catch(showError);});
  for (const [key,control] of Object.entries(controls)) control.addEventListener(key === 'q' ? 'input' : 'change',() => {++revision;clearTimeout(timer);timer=setTimeout(() => filter().catch(showError),key === 'q' ? 200 : 0);});
  cleanups.push(() => clearTimeout(timer));
  if (Object.values(topicFilters).some(Boolean)) await filter(); else draw(initial);
}
async function openTopic(id) {
  page = 'topics'; go(`#/topics/${slug(id)}`); const view = shell('Gói học theo chủ đề','Bài nền tảng luyện ngôn ngữ, không thay thế đề thi hoặc tư vấn chuyên môn.');
  const data = await api(`/topics/${encodeURIComponent(id)}`); if (!view.isConnected) return;
  root.querySelector('main h1').textContent = data.summary.topic.title_vi;
  view.append(button('← Chủ đề & lĩnh vực',renderTopics,true),el('p',data.summary.topic.title_en,'lead'),el('p',topicCoverage(data.summary),'card'));
  if (!data.summary.ready) view.append(el('p','Chủ đề chưa đủ 15 mục từ và 4 kỹ năng. Các tài liệu dưới đây vẫn có thể học.','card'));
  const actions = el('div',undefined,'actions');
  if (data.course_word_ids.length) {
    const words=data.materials.filter(r=>r.resource_type==='course_word');
    const learn=button('Học 5 từ theo chủ đề',() => startCourseSession('learn',null,id));learn.disabled=!words.some(r=>!r.entry.progress);
    const review=button('Ôn từ đến hạn trong chủ đề',() => startCourseSession('review',null,id),true);review.disabled=!words.some(r=>r.entry.progress&&r.entry.progress.due_at<=Date.now()/1000);
    actions.append(learn,review);
  }
  view.append(actions);
  for (const skill of ['listening','reading','writing','speaking','vocabulary','lesson']) {
    const rows = data.materials.filter(r => r.skill === skill); if (!rows.length) continue;
    const section = el('section',undefined,'stack'); section.append(el('h2',({vocabulary:'Từ vựng & collocations',lesson:'Tài liệu tham khảo',...skillNames})[skill]));
    const list = el('div',undefined,skill === 'vocabulary' ? 'grid' : 'stack');
    for (const row of rows) {
      if (row.resource_type === 'course_word') {list.append(courseWord(row.entry));continue;}
      const card = el('article',undefined,'card stack');
      card.append(el('h3',row.title),el('small',`${row.exam === 'both' ? 'Dùng chung' : row.exam.toUpperCase()} · Level ${row.level}${row.completed ? ' · Đã học/làm' : ''}`));
      if (row.resource_type === 'word') {
        const w=row.entry;card.append(el('p',w.meaning_vi),el('p',w.example),button('Nghe',() => speak([{text:w.word},{text:w.example}]),true),button('Thêm vào ôn tập',async () => {await api('/srs','POST',{word:w.word});},true));
      } else if (row.resource_type === 'item') {
        const open = button('Làm bài',async () => {
          if (row.exam !== 'both' && row.exam !== profile.exam) throw new Error('Đổi kỳ thi trong mục Mục tiêu của tôi để làm bài này.');
          const attempt = await api('/practice','POST',{exam:profile.exam,skill:row.skill,section:row.entry.section,item_id:row.id,mode:'drill'});
          if (view.isConnected) renderAttempt({...attempt,topic_id:id});
        }); card.append(open);
        if (row.latest_id) card.append(button('Xem bài đã làm',async () => {const saved=await api(`/practice/${row.latest_id}`);if(view.isConnected)renderAttempt({...saved,topic_id:id});},true));
      } else if (row.resource_type === 'task') {
        card.append(button('Mở đề',() => {
          if (row.exam !== 'both' && row.exam !== profile.exam) throw new Error('Đổi kỳ thi trong mục Mục tiêu của tôi để làm bài này.');
          renderTaskEditor({...row.entry,topic_id:id});
        }));
        if (row.latest_id) card.append(button('Xem bài đã nộp',async () => {const saved=await api(`/submissions/${row.latest_id}`);if(view.isConnected){saved.task.topic_id=id;await renderSubmission(saved);}},true));
      } else if (row.resource_type === 'course_lesson') card.append(button('Mở bài từ kho gốc',() => openCourseLesson(row.id),true));
      else if (row.resource_type === 'lesson') {
        const body=el('div',undefined,'lesson');body.innerHTML=row.entry.body_html;card.append(body);
      }
      list.append(card);
    }
    section.append(list);view.append(section);
  }
}

async function openCourse(id) {
  page = 'courses'; go(`#/courses/${slug(id)}`); const view = shell('Bài học theo khóa','Mỗi nghĩa và ví dụ được giữ trong bài gốc, kể cả khi một từ xuất hiện ở nhiều khóa.');
  const data = await api(`/courses/${encodeURIComponent(id)}`); if (!view.isConnected) return;
  root.querySelector('main h1').textContent = data.course.title;
  view.append(el('p',data.course.description),button('Về khóa từ vựng',renderCourses,true));
  const search = el('input'); search.type = 'search';
  const list = el('div',undefined,'grid'); view.append(field('Tìm bài học',search),list);
  function draw() {
    list.replaceChildren(); const query = search.value.trim().toLocaleLowerCase('vi');
    for (const r of data.lessons.filter(r => `${r.lesson.title} ${r.lesson.subtitle}`.toLocaleLowerCase('vi').includes(query))) {
      const card = el('section',undefined,'card stack');
      const image = courseImage(r.lesson.image_url,r.lesson.title); if (image) card.append(image);
      card.append(el('h2',`${r.lesson.emoji} ${r.lesson.title}`),el('p',r.lesson.subtitle),el('small',`Đã học ${r.learned}/${r.words} từ`),button('Xem bài',() => openCourseLesson(r.lesson.id))); list.append(card);
    }
    if (!list.childElementCount) list.append(el('p','Không có bài phù hợp.','empty'));
  }
  search.addEventListener('input',draw); draw();
}

async function renderCourseRanking() {
  page = 'courses'; go('#/courses/ranking');const view = shell('Xếp hạng từ vựng','20 học viên có nhiều mục từ đã học nhất trong hệ thống. Tên hiển thị xuất hiện ở bảng này.');
  const data = await api('/courses/ranking');if (!view.isConnected) return;
  view.append(button('Về khóa từ vựng',renderCourses,true));
  const list = el('ol',undefined,'stack');
  for (const r of data.ranking) list.append(el('li',`${r.display_name || 'Học viên'}${r.mine ? ' (bạn)' : ''} · ${r.learned} từ`,'card'));
  view.append(list);if (!data.ranking.length) view.append(el('p','Chưa có dữ liệu học từ.','empty'));
}

async function openCourseLesson(id) {
  page = 'courses'; go(`#/lesson/${slug(id)}`); const view = shell('Từ vựng trong bài','Đọc ví dụ, nghe và tự đặt câu trước khi bắt đầu lượt học.');
  const data = await api(`/course-lessons/${encodeURIComponent(id)}`); if (isJa()) await jaLoadLevels(); if (!view.isConnected) return;
  root.querySelector('main h1').textContent = data.lesson.title;
  const actions = el('div',undefined,'actions');
  const fresh = data.words.filter(w => !w.progress).length;
  const learn = button(`Học nhóm 5 từ · còn ${fresh} từ mới`,() => startCourseSession('learn',id)); learn.disabled = fresh === 0;
  actions.append(learn,button('Về danh sách bài',() => openCourse(data.lesson.course_id),true)); view.append(actions);
  const list = el('div',undefined,'grid'); for (const w of data.words) list.append(courseWord(w)); view.append(list);
}

async function renderCourseNotebook(offset = 0, query = '', selectedLevel = '') {
  page = 'courses'; go('#/courses/notebook'); const view = shell('Sổ tay từ đã học','Tìm lại nghĩa, câu ví dụ và cấp độ ghi nhớ theo từng bài.');
  const data = await api(`/courses/notebook?offset=${offset}&q=${encodeURIComponent(query)}${selectedLevel ? `&level=${selectedLevel}` : ''}`); if (!view.isConnected) return;
  const search = el('input'); search.type = 'search'; search.value = query;
  const lv = select([['','Tất cả cấp'],...[1,2,3,4,5].map(n => [String(n),`Cấp ${n}`])]); lv.value = selectedLevel;
  const filters = el('form',undefined,'stack'),submit = el('button','Tìm trong sổ tay','btn'); submit.type = 'submit';
  filters.append(field('Tìm từ hoặc nghĩa',search),field('Cấp ghi nhớ',lv),submit);
  filters.addEventListener('submit',event => {event.preventDefault();renderCourseNotebook(0,search.value,lv.value).catch(showError);});
  view.append(button('Về khóa từ vựng',renderCourses,true),filters,el('p',`${data.total} mục từ đã học`));
  const list = el('div',undefined,'grid');for (const w of data.words) list.append(courseWord(w));view.append(list);
  if (offset) view.append(button('Trang trước',() => renderCourseNotebook(Math.max(0,offset-50),query,selectedLevel),true));
  if (offset+50<data.total) view.append(button('Trang tiếp',() => renderCourseNotebook(offset+50,query,selectedLevel),true));
}

async function startCourseSession(mode,lessonId,topicId) {
  const previous = root.firstElementChild;
  const data = await api('/course-sessions','POST',{mode,...(lessonId ? {lesson_id:lessonId} : {}),...(topicId ? {topic_id:topicId} : {})});
  if (isJa()) await jaLoadLevels();
  if (!previous?.isConnected) return;
  page = 'courses'; firstQuestion.shown(); const view = shell(mode === 'learn' ? 'Làm quen 5 từ' : 'Ôn từ đến hạn','Trả lời sai sẽ gặp lại; mỗi từ chỉ được cập nhật lịch một lần trong lượt.');
  const box = el('div',undefined,'stack'); view.append(box);
  if (mode !== 'learn') return runCourseQuiz(data.id,view,box,mode,lessonId,topicId);
  let index = 0;
  function preview() {
    box.replaceChildren();
    if (index >= data.preview.length) { box.append(el('p','Đã xem hết thẻ. Thử nhớ lại mà không nhìn nghĩa.'),button('Bắt đầu kiểm tra',() => runCourseQuiz(data.id,view,box,mode,lessonId,topicId))); return; }
    const w = data.preview[index], card = el('section',undefined,'card flashcard learn-card');
    courseReadingAids(card,w);
    const head = el('div',undefined,'flash-head'), term = el('div',undefined,'flash-term');
    if (w.zh) term.append(zhHead(w)); else if (w.ja) term.append(jaWordHead(w)); else if (w.ko) term.append(koWordHead(w)); else term.append(el('h2',w.term,'word'),el('p',[w.ipa,w.part_of_speech].filter(Boolean).join(' · '),'muted'));
    const listen = kbPlayButton('🔊',() => speak([jaTermLine(w)])); listen.classList.add('icon-btn'); listen.setAttribute('aria-label','Nghe từ'); listen.title = 'Nghe từ';
    head.append(term,listen);
    const back = el('div',undefined,'flash-back'), body = el('div',undefined,'flash-body'); back.hidden = true;
    if (w.zh) body.append(zhDetails(w)); else if (w.ja) body.append(w.ja.kind === 'kanji' ? jaKanjiEntry(w) : jaDetails(w));
    else if (w.ko) body.append(koDetails(w));
    else {
      body.append(el('p',w.meaning_vi,'flash-meaning'));
      if (w.example_en) { const ex = el('div',undefined,'flash-example'); ex.append(el('p',w.example_en),...(w.example_vi ? [el('p',w.example_vi,'muted')] : [])); body.append(ex); }
      const src = provenanceLine(w); if (src) body.append(src);
    }
    const image = courseImage(w.image_url,w.term); if (image) { back.classList.add('has-image'); back.append(image); }
    back.append(body);
    // Lật thẻ and Thẻ tiếp share the primary slot: only one of them is ever visible, so Space/Enter stay unambiguous.
    const next = button('Thẻ tiếp',() => {index++;preview();}); next.hidden = true;
    const flip = button('Lật thẻ',() => {back.hidden=false;flip.hidden=true;next.hidden=false;experience?.animate(card,'flip');});
    const row = el('div',undefined,'flash-actions');
    row.append(button('Mình đã thuộc từ này',async () => {
      await api(`/course-sessions/${data.id}/known`,'POST',{word_id:w.id});index++;preview();
    },true),flip,next);
    card.append(el('p',`Thẻ ${index+1}/${data.preview.length}`,'eyebrow'),zhToolbarIf(),head,back,row);box.append(card);
  }
  preview();
}

// Per-card reading aids from the server (furigana until stability 3, pinyin by HSK level) override the global switch.
function courseReadingAids(node, item) {
  if (typeof item.show_furigana === 'boolean') node.dataset.furigana = item.show_furigana ? 'on' : 'off';
  if (item.show_pinyin === false) node.dataset.pinyin = 'off';
}
// Handwriting card: the learner writes the character on the stroke board from memory (quiz mode); 0–1 mistakes
// grade as Nhớ, more as Quên. Characters without stroke data, or "Viết trên giấy", keep the paper + self-grade flow (keys 1/2).
function courseWriteCard(q, card, controls, submit) {
  if (q.context) {
    const ctx = el('div',undefined,'stack write-context'), text = el('p',q.context.text,'zh-prompt'); text.lang = 'zh-CN';
    ctx.append(text,el('p',q.context.pinyin,'zh-py muted'),el('p',q.context.vi,'muted')); card.append(ctx);
  }
  const r = q.reveal || {}, ch = r.term || '';
  const revealBox = () => {
    const box = el('div',undefined,'stack write-reveal'), term = el('p',ch,'zh-prompt hanzi-card'); term.lang = 'zh-CN';
    const bits = [r.strokes ? `${r.strokes} nét` : '',r.radical_vi ? `bộ ${r.radical_vi}` : '',r.hanviet ? `Hán Việt: ${r.hanviet}` : ''].filter(Boolean);
    box.append(term); if (bits.length) box.append(el('p',bits.join(' · '),'muted'));
    return box;
  };
  const rate = (label,answer) => { const node = button(label,async () => {
    const buttons = [...controls.querySelectorAll('button')]; buttons.forEach(b => { b.disabled = true; });
    try { await submit(answer); } catch (error) { buttons.forEach(b => { b.disabled = false; }); throw error; }
  },true); node.dataset.answer = answer; return node; };
  const note = el('small','Viết chữ còn thiếu lên giấy trước khi lật thẻ.','muted');
  const flip = button('Lật thẻ',() => {
    controls.replaceChildren(revealBox(),rate('Quên (1)','again'),rate('Nhớ (2)','good'));
    experience?.animate(card,'flip'); controls.querySelector('button')?.focus();
  });
  card.append(note);
  const strokes = globalThis.EnglishPathCjk?.strokes;
  if ([...ch].length !== 1 || !strokes) { controls.append(flip); return; }
  note.textContent = 'Viết chữ còn thiếu lên bảng theo đúng thứ tự nét. Sai tối đa 1 nét thì tính là Nhớ.';
  const panel = strokes.writerPanel('zh',ch,{modes:['quiz'],onDone:({mistakes}) => {
    const answer = mistakes <= 1 ? 'good' : 'again', label = answer === 'good' ? 'Nhớ' : 'Quên';
    const result = el('p',`${mistakes} lỗi → ${label}`,'write-result'); result.dataset.answer = answer;
    controls.replaceChildren(revealBox(),result,rate(`Tiếp tục (${label})`,answer));
    experience?.animate(card,'flip'); controls.querySelector('button')?.focus();
  }});
  const paper = button('Viết trên giấy, tự chấm',() => { note.textContent = 'Viết chữ còn thiếu lên giấy trước khi lật thẻ.'; controls.replaceChildren(flip); },true);
  controls.append(panel.el,paper);
  void panel.ready.then(writer => { if (!writer && panel.el.isConnected) { note.textContent = 'Viết chữ còn thiếu lên giấy trước khi lật thẻ.'; controls.replaceChildren(flip); } });
}

async function runCourseQuiz(id,view,box,mode,lessonId,topicId) {
  const state = await api(`/course-sessions/${id}`); if (!view.isConnected) return;
  box.replaceChildren();
  box.append(el('p',`Đã nhớ đúng ${state.completed}/${state.total} từ`,'eyebrow'));
  if (!state.question) {
    const complete = el('h2','Hoàn thành lượt học!'); complete.tabIndex = -1;
    box.append(complete,el('p','Các từ đã được lưu vào sổ tay và lịch ôn FSRS.')); complete.focus();
    if (studyFlow?.flowing()) return studyFlow.done('cards');
    box.append(button('Về khóa từ vựng',renderCourses));
    if (topicId) box.append(button('Về chủ đề / học nhóm tiếp',() => openTopic(topicId),true));
    else if (mode === 'learn') box.append(button('Về bài học / học nhóm tiếp',() => openCourseLesson(lessonId),true));
    return;
  }
  const q = state.question, card = el('section',undefined,'card stack'), isZhQ = q.lang === 'zh', isJaQ = q.lang === 'ja', isKoQ = q.lang === 'ko';
  if (isJaQ) await jaLoadLevels();
  const kindLabel = isKoQ ? KO_KIND_LABELS[q.kind] : isJaQ ? JA_KIND_LABELS[q.kind] : isZhQ ? ZH_KIND_LABELS[q.kind] : q.kind === 'en2vi' ? 'Chọn nghĩa tiếng Việt' : q.kind === 'listen' ? 'Nghe và chọn từ đúng' : q.kind === 'cloze' ? 'Chọn từ điền vào chỗ trống' : 'Gõ từ tiếng Anh';
  const prompt = el('h2',q.prompt); if (isZhQ && zh.hasHan(q.prompt)) { prompt.lang = 'zh-CN'; prompt.className = 'zh-prompt'; }
  else if (isJaQ && ja.hasJa(q.prompt)) { prompt.lang = 'ja'; prompt.className = 'zh-prompt'; }
  else if (isKoQ && ko.hasHangul(q.prompt)) { prompt.lang = 'ko'; prompt.className = 'zh-prompt'; }
  courseReadingAids(card,q);
  card.append(el('p',kindLabel || 'Trả lời','eyebrow'),prompt);
  if (q.hint) card.append(el('p',q.hint,'muted'));
  if (isZhQ) card.append(zhToolbar());
  const listenLine = () => [{text:q.audio_text,...(q.audio_reading ? {reading:q.audio_reading} : {})}];
  if (q.audio_text) card.append(kbPlayButton('Nghe lại',() => speak(listenLine())));
  const controls = el('div',undefined,'stack'),feedback = el('div',undefined,'stack'); controls.dataset.kbChoices = '';
  async function submit(answer) {
    const data = await api(`/course-sessions/${id}/answer`,'POST',{turn:state.turn,answer}); if (!view.isConnected) return;
    if (data.leech) showError(new Error('Thẻ này hay quên — đã chuyển sang danh sách cần học lại'));
    controls.replaceChildren();stopAudio();
    const next = button('Tiếp tục',() => runCourseQuiz(id,view,box,mode,lessonId,topicId)), wrongTone = data.feedback === 'wrong_tone';
    feedback.replaceChildren(el('h3',data.correct ? 'Chính xác' : wrongTone ? 'Đúng âm tiết nhưng sai thanh điệu — từ này sẽ quay lại' : 'Chưa đúng — từ này sẽ quay lại'));
    if (wrongTone) { const detail = el('p',`Bạn gõ: ${answer} · Đúng là: ${data.entry.zh?.pinyin || ''}`,'zh-wrongtone'); detail.setAttribute('role','alert'); feedback.append(detail); }
    if (isJaQ && !data.correct && data.expected_kana) {
      const detail = el('p',`${JA_FEEDBACK[data.feedback] ? `${JA_FEEDBACK[data.feedback]} · ` : ''}Bạn gõ: ${answer} · Đúng là: ${data.expected_kana} (${jaRomaji(data.expected_kana)})`,'zh-wrongtone'); detail.setAttribute('role','alert'); feedback.append(detail);
    }
    if (isKoQ && !data.correct) {
      const expected = q.kind === 'dictation' ? data.entry.ko?.examples?.[0]?.ko : q.kind === 'pron' ? data.entry.ko?.pron : data.entry.term;
      const note = KO_FEEDBACK[data.feedback];
      const detail = el('p',`${note ? `${note} · ` : ''}Bạn trả lời: ${answer}${q.kind === 'ko2vi' ? '' : ` · Đúng là: ${expected || data.entry.term}`}`,'zh-wrongtone'); detail.setAttribute('role','alert'); feedback.append(detail);
    }
    feedback.append(courseWord(data.entry),next);
    experience?.feedback(data.done ? 'complete' : data.correct ? 'correct' : 'retry',data.done ? 'Hoàn thành lượt học! Hẹn gặp lại những từ này ở lịch ôn nhé.' : data.correct ? 'Chính xác! Thử dùng từ này trong một câu của bạn nhé.' : 'Không sao, từ này sẽ quay lại để bạn thử thêm lần nữa.',`course:${id}:${state.turn}`);
    experience?.animate(feedback,data.correct ? 'correct' : 'wrong');
    next.focus();
  }
  if (q.kind === 'write') courseWriteCard(q,card,controls,submit);
  // Japanese kinds without options (the server falls back to typing) always get an input as well.
  else if (['vi2en','pinyin','vi2ja','reading','vi2ko','dictation'].includes(q.kind) || ((isJaQ || isKoQ) && !q.options.length)) {
    const form = el('form',undefined,'stack'),input = el('input'),check = el('button','Kiểm tra','btn');input.autocomplete='off';input.required=true;input.maxLength=2000;check.type='submit';
    if (q.kind === 'pinyin') {
      // Enter while composing pinyin only picks an IME candidate; keyCode 229 is how Safari reports it.
      input.lang = 'zh-CN'; input.spellcheck = false; input.setAttribute('autocapitalize','off'); input.placeholder = 'vd: ni3hao3 hoặc nǐhǎo';
      input.addEventListener('keydown',event => { if (event.key === 'Enter' && zh.composing(event)) event.preventDefault(); });
      const preview = el('small',undefined,'muted zh-preview'); preview.setAttribute('aria-live','polite');
      input.addEventListener('input',() => { const marked = zh.numberedToMarks(input.value); preview.textContent = marked !== input.value ? `→ ${marked}` : ''; });
      form.append(field('Pinyin',input),preview,check);
    } else if (isJaQ) {
      // Enter while composing only picks an IME candidate; romaji typed without an IME is converted in the preview and accepted by the server.
      input.lang = 'ja'; input.spellcheck = false; input.setAttribute('autocapitalize','off'); input.placeholder = q.kind === 'reading' ? 'vd: たべる hoặc taberu' : 'Gõ kana, kanji hoặc romaji';
      input.addEventListener('keydown',event => { if (event.key === 'Enter' && ja.composing(event)) event.preventDefault(); });
      const preview = el('small',undefined,'muted zh-preview'); preview.setAttribute('aria-live','polite');
      input.addEventListener('input',() => { const kana = ja.toKana(input.value); preview.textContent = kana !== input.value && ja.hasJa(kana) ? `→ ${kana}` : ''; });
      form.append(field(q.kind === 'reading' ? 'Cách đọc' : 'Từ tiếng Nhật',input),preview,check);
    } else if (isKoQ) {
      input.lang = 'ko'; input.spellcheck = false; input.setAttribute('autocapitalize','off'); input.placeholder = q.kind === 'dictation' ? 'Gõ câu vừa nghe' : 'Gõ Hangul hoặc romaja (vd: hakgyo)';
      input.addEventListener('keydown',event => { if (event.key === 'Enter' && ko.composing(event)) event.preventDefault(); });
      form.append(field(q.kind === 'dictation' ? 'Câu tiếng Hàn' : 'Từ tiếng Hàn',input),ko.preview(input),ko.keyboard(input),check);
    } else form.append(field('Từ tiếng Anh',input),check);
    form.addEventListener('submit',async event => {event.preventDefault();check.disabled=true;try {await submit(input.value);}catch(error){check.disabled=false;showError(error);}});controls.append(form);
  } else {
    for (const option of q.options) {
      const choice = button(option,async () => {
        const buttons = [...controls.querySelectorAll('button')];buttons.forEach(b => {b.disabled=true;});
        try {await submit(option);}catch(error){buttons.forEach(b => {b.disabled=false;});throw error;}
      },true);
      if (isZhQ && zh.hasHan(option)) { choice.lang = 'zh-CN'; choice.classList.add('zh-choice'); }
      else if (isJaQ && q.kind !== 'ja2vi' && q.kind !== 'kanji2vi' && ja.hasJa(option)) { choice.lang = 'ja'; choice.classList.add('zh-choice'); }
      else if (isKoQ && ko.hasHangul(option)) { choice.lang = 'ko'; choice.classList.add('zh-choice'); }
      controls.append(choice);
    }
  }
  card.append(controls,feedback);box.append(card);
  controls.querySelector('input,button')?.focus();
  if (q.audio_text) speak(listenLine());
}

// ---------------------------------------------------------------- Chinese vocabulary (HSK)
const ZH_KIND_LABELS = {write:'Viết chữ Hán ra giấy rồi lật thẻ tự chấm',zh2vi:'Chọn nghĩa tiếng Việt',vi2zh:'Chọn chữ Hán đúng',listen:'Nghe và chọn chữ Hán đúng',pinyin:'Gõ pinyin (có thể gõ số thanh, vd ma3)',cloze:'Chọn chữ điền vào chỗ trống'};
const ZH_LEVELS = [['','Tất cả cấp'],...[1,2,3,4,5,6].map(n => [String(n),`HSK ${n}`]),['7','HSK 7–9']];
const zhVocab = {level:'',q:'',offset:0};
const ZH_PAGE = 30;
let tonesMode = 'listen', toneKeys = null;
// Furigana mode (all / over / off) is stored per user so it survives a language switch.
const jaFuriganaKey = () => `ep:ja:furigana:${user?.id ?? 0}`;
const jaFurigana = () => { try { return localStorage.getItem(jaFuriganaKey()) || (Number(profile?.target) >= 4 ? 'all' : 'over'); } catch { return 'all'; } };
const jaPref = (key, fallback) => { try { return localStorage.getItem(`ep:ja:${key}:${user?.id ?? 0}`) || fallback; } catch { return fallback; } };
function jaApplyPrefs() { document.body.dataset.jaFurigana = jaFurigana(); document.body.dataset.jaHv = jaPref('hv','on'); document.body.dataset.jaRomaji = jaPref('romaji','off'); }
const zhPref = (key, fallback = 'on') => { try { return localStorage.getItem(`ep:zh:${key}`) || fallback; } catch { return fallback; } };
function zhApplyPrefs() { document.body.dataset.zhPinyin = zhPref('pinyin'); document.body.dataset.zhHv = zhPref('hv'); }
// The play button carries data-kb=play so the R key repeats it (Chinese only; English keeps its own bindings).
function kbPlayButton(text, handler) {
  const node = button(text,handler,true); if (isZh() || isJa() || isKo()) node.dataset.kb = 'play'; return node;
}
function zhToolbar() {
  const bar = el('div',undefined,'actions zh-toolbar'); bar.setAttribute('role','group'); bar.setAttribute('aria-label','Hiển thị chữ Hán');
  const items = [['pinyin','Pinyin','zhPinyin','P'],['hv','Hán Việt','zhHv','H']], nodes = [];
  const sync = () => nodes.forEach(([node,attr]) => node.setAttribute('aria-pressed',String(document.body.dataset[attr] !== 'off')));
  for (const [key,label,attr,shortcut] of items) {
    const node = button(label,() => {
      try { localStorage.setItem(`ep:zh:${key}`,document.body.dataset[attr] === 'off' ? 'on' : 'off'); } catch { /* storage blocked: toggle only for this page */ }
      document.body.dataset[attr] = document.body.dataset[attr] === 'off' ? 'on' : 'off'; document.querySelectorAll('.zh-toolbar').forEach(b => b.dispatchEvent(new Event('zh-sync')));
    },true);
    node.dataset.kb = key === 'hv' ? 'hanviet' : key; platform?.keys.tag(node,shortcut); nodes.push([node,attr]); bar.append(node);
  }
  bar.addEventListener('zh-sync',sync); sync();
  return bar;
}
// Furigana switch (all / only beyond my level / off). P cycles it, like pinyin for Chinese.
const JA_FURIGANA_LABELS = {all:'Furigana: tất cả',over:'Furigana: chỉ chữ vượt cấp',off:'Furigana: tắt'};
function jaToolbar() {
  const bar = el('div',undefined,'actions ja-toolbar'); bar.setAttribute('role','group'); bar.setAttribute('aria-label','Hiển thị furigana');
  const node = button('',() => {
    const mode = ja.nextFurigana(document.body.dataset.jaFurigana || 'all');
    try { localStorage.setItem(jaFuriganaKey(),mode); } catch { /* storage blocked: toggle only for this page */ }
    document.body.dataset.jaFurigana = mode; sync();
  },true);
  const sync = () => { const mode = document.body.dataset.jaFurigana || 'all'; node.textContent = JA_FURIGANA_LABELS[mode]; node.setAttribute('aria-pressed',String(mode !== 'off')); };
  node.dataset.kb = 'furigana'; platform?.keys.tag(node,'P'); sync(); bar.append(node);
  // Hán Việt is on by default, romaji off; both only toggle display, so they live in body data attributes like furigana.
  for (const [key,label,attr,kb,shortcut,fallback] of [['hv','Hán Việt','jaHv','ja-hanviet','H','on'],['romaji','Romaji','jaRomaji','romaji','O','off']]) {
    const toggle = button(label,() => {
      const value = (document.body.dataset[attr] || fallback) === 'on' ? 'off' : 'on';
      try { localStorage.setItem(`ep:ja:${key}:${user?.id ?? 0}`,value); } catch { /* storage blocked: toggle only for this page */ }
      document.body.dataset[attr] = value; toggle.setAttribute('aria-pressed',String(value === 'on'));
    },true);
    toggle.dataset.kb = kb; platform?.keys.tag(toggle,shortcut); toggle.setAttribute('aria-pressed',String((document.body.dataset[attr] || fallback) === 'on')); bar.append(toggle);
  }
  return bar;
}
const zhToolbarIf = () => isZh() ? zhToolbar() : document.createDocumentFragment();

// ---------------------------------------------------------------- JLPT practice (J2D)
// Mondai are grouped by section prefix: v_ moji-goi, g_ bunpo, r_ dokkai, l_ choukai.
const JA_GROUPS = [['文字・語彙 (chữ và từ vựng)',s => s.startsWith('v_')],['文法 (ngữ pháp)',s => s.startsWith('g_')],['読解 (đọc hiểu)',s => s.startsWith('r_')],['聴解 (nghe hiểu)',s => s.startsWith('l_')]];
// While a quiz is open the transcript must stay hidden even when the device has no ja-JP voice.
let jaHideScript = false;
// Same rule for Chinese: before submitting, a failed playback must not reveal the listening script.
let zhHideScript = false;
const jaRich = (text, underline = false) => ja.rich(text,{underline,levels:jaLevelMap || undefined,target:Number(profile?.target) || undefined});
const jaDraftBadge = item => item.draft === true || item.status === 'draft' ? el('small','AI đã rà, chưa có người bản ngữ rà','ja-draft') : null;
// Rule text and passages keep their line breaks; ruby comes from the {漢字|かん|じ} markup.
function jaLines(markup, tag = 'div') { const node = el(tag,undefined,'ja-lines'); node.append(jaRich(markup)); return node; }
function jaDetails(title, markup) { const node = el('details',undefined,'card'), body = el('div',undefined,'lesson'); body.append(jaLines(markup)); node.append(el('summary',title),body); return node; }
function jaSelectedText() {
  const selection = window.getSelection(); if (!selection?.rangeCount) return '';
  const box = document.createElement('div'); box.append(selection.getRangeAt(0).cloneContents());
  box.querySelectorAll('rt,rp').forEach(node => node.remove()); return box.textContent;
}

const KO_DIFF_LABELS = {batchim:'sai phụ âm cuối (받침)',laryngeal:'nhầm âm thường/căng/bật hơi',vowel:'sai nguyên âm',liaison:'viết theo âm đọc',spacing:'khoảng cách từ',other:'sai, thiếu hoặc thừa'};
// `at` counts code points of the normalised expected sentence.
function koDiff(data,box) {
  box.append(el('p',`Khớp theo âm tiết: ${Math.round(data.accuracy * 100)}%`));
  const wrong = new Set(data.diff.filter(d => d.expected.trim()).map(d => d.at)), line = el('p',undefined,'ko-diff'); line.lang = 'ko';
  for (const [index,char] of [...data.expected].entries()) line.append(wrong.has(index) ? el('span',char,'diff-error') : document.createTextNode(char));
  box.append(line);
  for (const part of data.diff) box.append(el('p',part.kind === 'spacing' ? (part.expected ? 'Thiếu dấu cách' : 'Thừa dấu cách') : `${part.got || '∅'} → ${part.expected || '∅'} · ${KO_DIFF_LABELS[part.kind]}`,'ko-diff-row'));
  box.append(el('p',data.note_vi,'footnote')); return box;
}

function koLookupBox() {
  const box = el('aside',undefined,'card zh-lookup ko-lookup stack'); box.hidden = true; box.setAttribute('role','status');
  let version = 0;
  async function show(word) {
    const mine = ++version;
    const data = await api(`/ko/lookup?q=${encodeURIComponent(word)}`);
    if (mine !== version || !box.isConnected) return;
    box.hidden = false; box.replaceChildren(koText('h3',data.surface,'zh-lookup-term'));
    if (!data.candidates.length) box.append(el('p','Chưa có từ này trong kho.','muted'));
    for (const c of data.candidates) {
      const row = el('div',undefined,'ko-candidate');
      row.append(koText('strong',c.term),el('span',` ${c.pos} · cấp ${c.level} — ${c.meaning_vi}`)); box.append(row);
      if (/동사|형용사/u.test(c.pos)) row.append(koForms(c.term));
    }
    box.append(button('Đóng',() => { box.hidden = true; },true));
  }
  return {box,show};
}
function koForms(word) {
  const node = el('details',undefined,'ko-forms'), body = el('div'); node.append(el('summary','Bảng chia'),body);
  node.addEventListener('toggle',async () => {
    if (!node.open || body.childElementCount) return;
    try { koFormRows(body,await api(`/ko/conjugate?word=${encodeURIComponent(word)}`)); } catch (error) { showError(error); }
  });
  return node;
}
function koFormRows(body,data) {
  body.replaceChildren(...data.forms.map(f => {
    const row = el('p',undefined,'ko-form');
    row.append(el('small',f.label,'muted'),koText('strong',f.result),...(f.irregular ? [el('small',f.irregular === 'ㄹ탈락' ? f.irregular : `bất quy tắc ${f.irregular}`,'ko-irregular')] : []));
    return row;
  }));
}
function koConjugateCard() {
  const card = el('section',undefined,'card stack ko-conjugate'), input = el('input'), result = el('div');
  input.type = 'text'; input.lang = 'ko'; input.maxLength = 20; input.autocomplete = 'off'; input.spellcheck = false; input.placeholder = '듣다';
  const run = async () => {
    const data = await api(`/ko/conjugate?word=${encodeURIComponent(input.value.trim())}`);
    if (!card.isConnected) return;
    koFormRows(result,data);
    result.prepend(el('p',data.known ? data.meaning_vi : 'Từ chưa có trong kho: chia theo quy tắc thường.','muted'));
  };
  ko.onEnter(input,() => run().catch(showError));
  card.append(el('h2','Chia động từ, tính từ'),field('Dạng nguyên thể (-다)',input),ko.keyboard(input),button('Chia',run),result);
  return card;
}
// Every Hangul eojeol is a lookup target; ㉠–㉣ mark the insertion points of a passage.
function koTappable(container,text,lookup) {
  for (const token of String(text).split(/(\s+|[㉠-㉣])/u)) {
    if (/^[㉠-㉣]$/u.test(token)) container.append(el('span',token,'ko-mark'));
    else if (lookup && ko.hasHangul(token)) {
      const word = el('span',token,'ko-word-tap'); word.tabIndex = 0; word.setAttribute('role','button');
      const pick = () => void lookup.show(token).catch(showError);
      word.addEventListener('click',pick);
      word.addEventListener('keydown',event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } });
      container.append(word);
    } else container.append(document.createTextNode(token));
  }
}
function koPassage(text,lookup) {
  const node = el('div',undefined,'passage'); node.lang = 'ko'; koTappable(node,text,lookup); return node;
}

// Tap-a-word lookup: /api/ja/lookup (with de-inflection) when the server has it, else /api/ja/words.
function jaLookupBox() {
  const box = el('aside',undefined,'card zh-lookup ja-lookup stack'); box.hidden = true; box.setAttribute('role','status');
  let seq = 0;
  async function viaWords(text, at) {
    const chars = [...text];
    for (let n = Math.min(4,chars.length - at); n >= 1; n--) {
      const q = chars.slice(at,at + n).join(''), data = await api(`/ja/words?q=${encodeURIComponent(q)}&limit=5`).catch(() => null);
      const words = (data?.words || []).filter(w => w.term === q);
      if (words.length) return {matches:[{text:q,entries:words.map(w => ({term:w.term,kana:w.ja?.kana ?? w.kana,hanviet:w.ja?.hanviet ?? w.hanviet,jlpt:w.ja?.jlpt ?? w.jlpt,meaning_vi:w.meaning_vi}))}]};
    }
    return {matches:[]};
  }
  async function show(text, at) {
    const mine = ++seq; box.hidden = false; box.replaceChildren(el('p','Đang tra từ…','muted'));
    const data = await api(`/ja/lookup?q=${encodeURIComponent(text)}&at=${at}`).catch(() => viaWords(text,at));
    if (mine !== seq || !box.isConnected) return;
    box.replaceChildren();
    const matches = data.matches || [];
    if (!matches.length) box.append(el('p','Không có trong từ điển JLPT của ứng dụng.','muted'));
    for (const match of matches.slice(0,3)) {
      const head = el('h3',match.text,'zh-lookup-term'); head.lang = 'ja'; box.append(head);
      const base = match.base || match.entries?.[0]?.base, rule = match.rule_vi || match.conjugation?.rule_vi || match.entries?.find(e => e.rule_vi)?.rule_vi;
      if (rule || (base && base !== match.text)) box.append(el('p',`${base && base !== match.text ? `Thể từ điển: ${base}` : ''}${rule && base && base !== match.text ? ' · ' : ''}${rule || ''}`,'ja-rule'));
      const seen = new Set();
      for (const entry of (match.entries || []).slice(0,3)) {
        const d = entry.deinflected, hint = d ? `Thể từ điển: ${d.base}${d.form ? ` (${d.form})` : ''}${d.rule_vi ? ` · ${d.rule_vi}` : ''}` : '';
        if (hint && !seen.has(hint)) { seen.add(hint); box.append(el('p',hint,'ja-rule')); }
        const line = el('p'), term = el('strong',entry.term); term.lang = 'ja';
        line.append(term,document.createTextNode(` ${entry.kana || entry.reading || ''}${entry.hanviet ? ` · ${entry.hanviet}` : ''} · ${entry.meaning_vi || ''}${entry.jlpt ? ` · N${entry.jlpt}` : ''}`)); box.append(line);
      }
    }
    box.append(button('Đóng',() => { box.hidden = true; },true));
  }
  return {box,show};
}
// A passage with furigana whose words can be tapped. Consecutive ruby parts form one target (a compound), kana are tapped one by one;
// `at` counts code points of the plain text, like /api/zh/lookup. ← → and Enter work without a pointer.
function jaTappable(container, markup, lookup) {
  const text = ja.plain(markup), taps = []; let current = -1, at = 0, group = null;
  container.lang = 'ja'; container.classList.add('ja-text','ja-lines'); container.tabIndex = 0; container.setAttribute('role','group');
  container.setAttribute('aria-label','Bài đọc. Bấm vào một từ hoặc dùng phím ← → rồi Enter để tra từ.');
  const pick = (node,pos) => { taps.forEach(n => n.classList.remove('active')); node.classList.add('active'); void lookup.show(text,pos).catch(showError); };
  const add = (node,pos) => { node.classList.add('ja-tap'); node.dataset.at = String(pos); node.addEventListener('click',() => { current = taps.indexOf(node); pick(node,pos); }); taps.push(node); container.append(node); };
  const flush = () => { if (!group) return; const node = el('span'); node.append(...group.nodes); add(node,group.at); group = null; };
  for (const part of ja.parse(markup)) {
    if (part.reading) { (group ||= {at,nodes:[]}).nodes.push(jaRich(`{${part.text}|${part.reading}}`).firstChild); at += [...part.text].length; continue; }
    flush();
    for (const ch of part.text) { if (ja.hasJa(ch)) add(el('span',ch),at); else container.append(document.createTextNode(ch)); at++; }
  }
  flush();
  container.addEventListener('keydown',event => {
    if (!taps.length || ja.composing(event)) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault(); current = Math.min(taps.length - 1,Math.max(0,current + (event.key === 'ArrowRight' ? 1 : -1)));
      taps.forEach(n => n.classList.remove('active')); taps[current].classList.add('active');
    } else if (event.key === 'Enter' && current >= 0) { event.preventDefault(); pick(taps[current],Number(taps[current].dataset.at)); }
  });
}
function jaPassage(passage, lookup) {
  const wrap = el('div',undefined,'passage'), markup = passage.furigana || passage.text;
  if (lookup) { const text = el('p'); jaTappable(text,markup,lookup); wrap.append(text); } else wrap.append(jaLines(markup,'p'));
  return wrap;
}
function jaAppendContext(view, item) {
  if (item.image) appendImage(view,item.image);
  if (item.context) view.append(el('p',item.context,'passage'));
  if (item.image_description && !item.image) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
  for (const passage of item.passages || []) { if (passage.label) view.append(el('h3',passage.label)); view.append(jaPassage(passage)); }
}
// 文の組み立て: tap the four pieces into the four blanks (tap a placed piece again to take it back); the answer is the piece in the ★ blank.
function jaKumitate(field, question, {name, value, disabled, markup}) {
  const pieces = question.options || [], labels = question.labels?.length ? question.labels : pieces.map((_,i) => String(i + 1));
  const tokens = String(question.prompt_furigana || question.prompt).split(/[\s\u3000]+/u).filter(Boolean), picked = [], slots = [];
  const sentence = el('div',undefined,'ja-sentence'); sentence.lang = 'ja';
  let starAt = -1;
  for (const token of tokens) {
    if (!token.includes('＿')) { sentence.append(jaRich(token),document.createTextNode(' ')); continue; }
    if (token.includes('★')) starAt = slots.length;
    const slot = el('span',undefined,'ja-slot'); slots.push(slot); sentence.append(slot,document.createTextNode(' '));
  }
  const input = el('input'); input.type = 'hidden'; input.name = name; input.value = value;
  const chips = pieces.map((_,i) => {
    const chip = el('button',undefined,'btn secondary ja-chip'); chip.type = 'button'; chip.disabled = disabled;
    chip.append(el('b',labels[i]),jaRich(markup(i))); chip.setAttribute('aria-label',`Mảnh ${labels[i]}: ${ja.plain(pieces[i])}`);
    chip.addEventListener('click',() => { const at = picked.indexOf(i); if (at >= 0) picked.splice(at,1); else if (picked.length < slots.length) picked.push(i); sync(true); });
    return chip;
  });
  function sync(emit) {
    slots.forEach((slot,n) => {
      const i = picked[n]; slot.dataset.star = String(n === starAt); slot.classList.toggle('filled',i != null);
      slot.replaceChildren(...(i == null ? [document.createTextNode(n === starAt ? '★' : '＿＿')] : [jaRich(markup(i))]));
    });
    chips.forEach((chip,i) => chip.setAttribute('aria-pressed',String(picked.includes(i))));
    if (!emit) return;
    input.value = picked.length === slots.length && starAt >= 0 ? labels[picked[starAt]] : '';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  sync(false);
  if (value && starAt >= 0) { const i = labels.indexOf(value); if (i >= 0) { slots[starAt].replaceChildren(jaRich(markup(i))); slots[starAt].classList.add('filled'); chips[i].setAttribute('aria-pressed','true'); } }
  const undo = el('button','Hoàn tác','btn secondary'), clear = el('button','Xóa hết','btn secondary'), actions = el('div',undefined,'actions');
  for (const node of [undo,clear]) { node.type = 'button'; node.disabled = disabled; }
  undo.addEventListener('click',() => { picked.pop(); sync(true); }); clear.addEventListener('click',() => { picked.length = 0; sync(true); });
  actions.append(undo,clear); field.classList.add('ja-kumitate'); field.append(sentence,...chips,actions,input);
}
// One mondai question: ruby prompt (「target」 underlined in vocabulary), spoken-only options for l_hatsuwa/l_sokuji, ★ builder for g_kumitate.
function jaFillQuestion(field, {item, question, name, number, value = '', disabled = false, play = true}) {
  const markup = i => question.options_furigana?.[i] || question.options?.[i] || '';
  const star = item.section === 'g_kumitate' && String(question.prompt).includes('★') && (question.options || []).length === 4;
  const legend = el('legend'); legend.append(document.createTextNode(`${number}. `));
  if (star) legend.append(el('span','Xếp 4 mảnh vào chỗ trống; đáp án là mảnh nằm ở ô ★'));
  else if (question.prompt) legend.append(jaRich(question.prompt_furigana || question.prompt,item.section.startsWith('v_')));
  else legend.append(el('span','Nghe rồi chọn câu trả lời đúng'));
  field.append(legend);
  if (star) { jaKumitate(field,question,{name,value,disabled,markup}); return; }
  if (question.labels?.length) {
    const hidden = item.options_audio_only && !disabled, group = el('div',undefined,'ja-options stack');
    for (const [i,label] of question.labels.entries()) {
      const option = el('label',undefined,'option'), radio = el('input'), text = el('span');
      radio.type = 'radio'; radio.name = name; radio.value = label; radio.checked = value === label; radio.disabled = disabled;
      text.append(document.createTextNode(hidden || !question.options?.[i] ? label : `${label}. `));
      if (!hidden && question.options?.[i]) text.append(jaRich(markup(i)));
      option.append(radio,text); group.append(option);
    }
    field.append(group);
    if (hidden && play) {
      const row = el('div',undefined,'actions ja-option-audio'), voice = item.audio_script?.[0];
      for (const [i,label] of question.labels.entries()) row.append(button(`▶ Nghe ${label}`,() => speak([{text:ja.plain(question.options[i]),gender:voice?.gender || 'female',speaker:voice?.speaker}],ja.rateFor(item.jlpt_level)),true));
      field.append(row);
    }
    return;
  }
  const input = el('input'); input.type = 'text'; input.name = name; input.value = value; input.maxLength = 1000; input.autocomplete = 'off'; input.spellcheck = false; input.disabled = disabled; input.lang = 'ja';
  input.setAttribute('aria-label',`Đáp án câu ${number}`);
  input.addEventListener('keydown',event => { if (event.key === 'Enter' && ja.composing(event)) event.preventDefault(); });
  field.append(input);
}
// After submitting, feedback.star_order (e.g. "3142") lists the option labels in the correct sentence order.
function jaStarOrder(question, order) {
  const labels = question.labels?.length ? question.labels : (question.options || []).map((_,i) => String(i + 1)), line = el('p'), parts = [...String(order)].map(ch => labels.indexOf(ch)).filter(i => i >= 0);
  if (!parts.length) return null;
  line.append(document.createTextNode('Thứ tự đúng: '));
  parts.forEach((i,n) => { if (n) line.append(document.createTextNode(' ')); line.append(jaRich(question.options_furigana?.[i] || question.options[i])); });
  return line;
}
// Dictation result: per ruby segment when the server sends them, else per character.
function jaDiff(data) {
  const box = el('div',undefined,'diff ja-diff');
  box.append(el('p',`Khớp theo chữ: ${Math.round((data.accuracy || 0) * 100)}%`));
  const ok = part => part.ok === true || part.correct === true || ['ok','correct'].includes(part.category);
  const line = el('p'); line.lang = 'ja';
  const rows = Array.isArray(data.segments) && data.segments.length ? data.segments : data.diff || [];
  for (const part of rows) {
    const expected = part.expected ?? part.text ?? '', typed = part.actual ?? part.typed ?? '';
    const token = el('span',undefined,ok(part) ? 'diff-correct' : 'diff-error');
    if (part.reading && expected && ja.hasKanji(expected)) token.append(ja.ruby(`{${expected}|${part.reading}}`)); else token.append(document.createTextNode(ok(part) ? expected : `${typed || '∅'} → ${expected || '∅'}`));
    if (!ok(part) && part.reading) token.append(document.createTextNode(` (${typed || '∅'})`));
    if (part.via === 'reading') token.title = 'Gõ kana thay kanji: vẫn tính đúng';
    token.dataset.category = part.category || (ok(part) ? 'ok' : 'wrong'); line.append(token,document.createTextNode(' '));
  }
  box.append(line);
  if (data.furigana || data.expected) { const answer = el('p'); answer.append(document.createTextNode('Câu gốc: '),jaRich(data.furigana || data.expected)); box.append(answer); }
  if (data.kana_for_kanji?.length) box.append(el('p',`Bạn gõ kana thay kanji: ${data.kana_for_kanji.map(k => `${k.base} (${k.reading})`).join(' · ')}`,'muted'));
  if (data.hint_vi) box.append(el('p',data.hint_vi,'muted'));
  if (data.note_vi) box.append(el('p',data.note_vi,'footnote'));
  return box;
}

// ---------------------------------------------------------------- HSK practice, production and mock helpers

// Item context for an HSK mock: pinyin lines follow the paper's pinyin rule; numbered passages of A–F items are shown under their question.
function zhAppendContext(view, item, shared) {
  if (item.image) appendImage(view,item.image);
  if (item.context) view.append(zhPassage({text:item.context}));
  if (item.image_description && !item.image) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
  if (item.graphic) view.append(el('pre',item.graphic,'passage'));
  if (shared) view.append(zhBank(item.questions[0]));
  for (const [index,passage] of (item.passages || []).entries()) {
    if (shared && passage.label === String(index + 1)) continue;
    if (passage.label) view.append(el('h3',passage.label));
    view.append(zhPassage(passage));
  }
}
function zhScoreBar(value, max, pass) {
  const bar = el('div',undefined,'zh-scorebar'), fill = el('span'), line = el('i');
  bar.setAttribute('role','img'); bar.setAttribute('aria-label',`Điểm ${value}/${max}, vạch đạt ${pass}`);
  fill.style.width = `${Math.min(100,Math.max(0,100 * value / max))}%`; line.style.left = `${Math.min(100,100 * pass / max)}%`;
  fill.dataset.passed = String(value >= pass); bar.append(fill,line); return bar;
}
// JLPT mock result: total /180 with the pass line, per-section bars with the 基準点 floor, and an A/B/C reference table for the sections without a scaled score.
function renderJlptMockResult(view, form, data, result) {
  const score = result.score || {}, summary = el('section',undefined,'card hero jlpt-result');
  summary.append(el('p',`Kết quả ước tính · JLPT N${result.jlpt_level || data.jlpt_level || ''}`,'eyebrow'));
  const verdict = score.passed === true ? 'Đạt' : score.passed === false ? 'Chưa đạt' : '';
  if (score.max) {
    const head = el('h2',`${score.value}/${score.max}${verdict ? ' · ' : ''}`); if (verdict) head.append(el('span',verdict,`zh-verdict ${score.passed ? 'pass' : 'fail'}`)); summary.append(head);
    if (score.pass) summary.append(zhScoreBar(score.value,score.max,score.pass),el('small',`Vạch đạt: ${score.pass}/${score.max}`,'muted'));
  } else summary.append(el('h2',`${result.correct}/${result.total} câu đúng`));
  summary.append(el('p',`${result.correct}/${result.total} câu đúng`));
  const missing = [].concat(score.missing || []).filter(Boolean);
  if (score.passed == null && missing.length) summary.append(el('p',`Chưa kết luận đạt/không đạt vì thiếu phần: ${missing.join(', ')}.`));
  if (score.passed == null && !missing.length && (result.mode || data.mode) !== 'mock_full') summary.append(el('p','Bài ngắn/chẩn đoán không kết luận đạt hay không đạt.','muted'));
  if (score.sections?.length) {
    const list = el('div',undefined,'stack'); list.append(el('h3','Điểm từng phần'));
    for (const sec of score.sections) {
      const box = el('div',undefined,'jlpt-section'), line = el('p',`${sec.label}: ${sec.value}/${sec.max} (${sec.correct}/${sec.total} câu) · điểm sàn ${sec.min}`);
      if (sec.below_min) line.append(' ',el('span','dưới điểm sàn','badge zh-verdict fail'));
      box.append(line,zhScoreBar(sec.value,sec.max,sec.min)); list.append(box);
    }
    summary.append(list);
    if (score.failed_sections?.length) summary.append(el('p',`Phần dưới điểm sàn: ${score.failed_sections.map(code => score.sections.find(x => x.code === code)?.label || code).join(', ')}. Dưới điểm sàn ở bất kỳ phần nào là chưa đạt dù tổng đủ điểm.`));
  }
  if (result.reference?.length) {
    const table = el('table'), body = el('tbody'), head = el('tr');
    for (const label of ['Phần tham khảo','Đúng/Tổng','Mức']) head.append(el('th',label));
    const thead = el('thead'); thead.append(head); table.append(el('caption','Bảng tham khảo A/B/C'),thead);
    for (const r of result.reference) { const row = el('tr'); row.append(el('td',r.label),el('td',`${r.correct}/${r.total}`),el('td',r.grade || '—')); body.append(row); }
    table.append(body); const wrap = el('div',undefined,'scroll-x'); wrap.append(table); summary.append(wrap);
  }
  if (result.parts?.length) {
    const table = el('table'), body = el('tbody'), head = el('tr');
    for (const label of ['Dạng bài','Đúng/Tổng']) head.append(el('th',label));
    const thead = el('thead'); thead.append(head); table.append(el('caption','Kết quả theo dạng bài'),thead);
    for (const part of result.parts) { const row = el('tr'); row.append(el('td',part.label_vi),el('td',`${part.correct}/${part.total}`)); body.append(row); }
    table.append(body); const wrap = el('div',undefined,'scroll-x'); wrap.append(table); summary.append(wrap);
  }
  if (score.note_vi) summary.append(el('p',score.note_vi));
  if (result.unreviewed_items) summary.append(el('p',`${result.unreviewed_items} nội dung trong đề do AI soạn chưa được người kiểm duyệt${result.note_vi ? '. ' + result.note_vi : '.'}`,'banner info'));
  else if (result.note_vi) summary.append(el('small',result.note_vi));
  if (result.expired) summary.append(el('small','Hết giờ: chấm theo nháp đã lưu.'));
  view.insertBefore(summary,form);
  addReflection(view,{attempt_id:data.attempt_id});
  view.append(button('← Chọn bài thi',() => navigate('tests'),true));
}
function renderKoMockResult(view, form, data, result) {
  const score = result.score, summary = el('section',undefined,'card hero ko-result');
  summary.append(el('p',`Kết quả ước tính · TOPIK ${data.paper?.paper || 'I'} ${(data.paper?.format || 'pbt').toUpperCase()}`,'eyebrow'));
  const verdict = score.passed == null ? '' : score.level ? `Đạt cấp ${score.level}` : 'Chưa đạt';
  const head = el('h2',`${score.value}/${score.max}${verdict ? ' · ' : ''}`); if (verdict) head.append(el('span',verdict,`zh-verdict ${score.passed ? 'pass' : 'fail'}`)); summary.append(head);
  summary.append(el('p',`${result.correct}/${result.total} câu đúng`));
  // TOPIK II: Viết (51–54) is not graded yet, so the sitting has no 급, only a floor.
  if (score.writing?.status === 'pending') summary.append(el('p',`Viết: chưa chấm (0–${score.writing.max}) nên chưa xét cấp.${score.level_floor ? ` Nghe + Đọc đã đủ tối thiểu cấp ${score.level_floor}.` : ''}`,'muted'));
  else if (score.passed == null) summary.append(el('p','Chỉ làm một phần nên chưa xét cấp; cấp tính theo tổng Nghe + Đọc.','muted'));
  for (const sec of score.sections) { const box = el('div',undefined,'jlpt-section'); const bar = el('progress',undefined,'goal-bar'); bar.max = sec.max; bar.value = sec.value; bar.setAttribute('aria-label',`${sec.label}: ${sec.value}/${sec.max}`); box.append(el('p',`${sec.label}: ${sec.value}/${sec.max} (${sec.correct}/${sec.total} câu)`),bar); summary.append(box); }
  if (result.parts?.length) {
    const table = el('table'), body = el('tbody'), head = el('tr'), pbt = result.parts[0].points_max != null;
    for (const label of ['Dạng bài','Đúng/Tổng',...(pbt ? ['Điểm'] : [])]) head.append(el('th',label));
    const thead = el('thead'); thead.append(head); table.append(el('caption','Kết quả theo dạng bài'),thead);
    for (const part of result.parts) { const row = el('tr'); row.append(el('td',part.label_vi),el('td',`${part.correct}/${part.total}`)); if (pbt) row.append(el('td',`${part.points}/${part.points_max}`)); body.append(row); }
    table.append(body); const wrap = el('div',undefined,'scroll-x'); wrap.append(table); summary.append(wrap);
  }
  summary.append(el('p',score.note_vi));
  if (result.unreviewed_items) summary.append(el('p',`${result.unreviewed_items} nội dung trong đề do AI soạn chưa được người kiểm duyệt. ${result.note_vi}`,'banner info'));
  else summary.append(el('small',result.note_vi));
  if (result.expired) summary.append(el('small','Hết giờ: chấm theo nháp đã lưu.'));
  view.insertBefore(summary,form);
  addReflection(view,{attempt_id:data.attempt_id});
  view.append(button('← Chọn bài thi',() => navigate('tests'),true));
}
// A Writing/Speaking task inside a mock: submitted through /submissions with attempt_id so it counts in the paper's score.
function zhMockTask(task, data, {result, submitted, hskLevel}) {
  const section = el('section',undefined,'card test-item stack'), speaking = task.skill === 'speaking', repeat = task.section === 's_repeat';
  section.dataset.skill = task.skill;
  const state = el('p',undefined,'task-state muted'), id = task.submission_id || submitted?.submission_id;
  section.append(el('h2',`${skillNames[task.skill]} · ${ZH_TASK_NAMES[task.section] || task.section}`));
  if (repeat && !result) section.append(el('p','Nghe câu rồi nhắc lại đúng từng chữ.','passage'),kbPlayButton('▶ Nghe câu',() => speak([{text:task.prompt}],zh.rateFor(hskLevel))));
  else section.append(zhLine(task.prompt,task.prompt_pinyin,'div','passage'));
  if (task.image) appendImage(section,task.image);
  if (task.data) section.append(el('p',task.data,'passage'));
  if (task.keywords?.length) section.append(el('p',`Từ cho sẵn: ${task.keywords.join(' · ')}`));
  if (result) {
    section.append(el('p',submitted?.submitted ? `Đã nộp · ước tính ${submitted.point_estimate}/100` : 'Chưa nộp · tính 0 điểm','muted'));
    if (id) section.append(button('Xem phản hồi',() => openSubmission(id),true));
    return section;
  }
  const text = el('textarea'), duration = el('input'), counter = el('p',undefined,'muted'), pending = {};
  text.rows = speaking ? 2 : 3; text.maxLength = 4000; text.lang = 'zh-CN'; text.setAttribute('aria-label',speaking ? 'Bản ASR hoặc câu bạn đã nói' : 'Câu trả lời');
  text.placeholder = speaking ? 'Bản nhận dạng giọng nói (ASR) hoặc gõ tay câu bạn đã nói…' : 'Viết bằng chữ Hán…';
  duration.type = 'number'; duration.min = 1; duration.max = 600; duration.step = 1;
  const update = () => { counter.textContent = `${zh.countChars(text.value)} chữ${task.min_chars ? ` · Mục tiêu ${task.min_chars} chữ` : ''}${!speaking && zh.looksLatin(text.value) ? ' · Hãy bật bộ gõ pinyin (IME) để gõ chữ Hán.' : ''}`; };
  text.addEventListener('input',update); update();
  let capture = null;
  if (speaking) {
    if (task.prep_seconds) addCountdown(section,task.prep_seconds,'Chuẩn bị');
    section.append(field('Bản ASR / transcript (có thể sửa)',text),counter);
    capture = recorder(section,text,duration,task.response_seconds || 0,true);
    section.append(field('Thời lượng nói (giây)',duration));
  } else section.append(text,counter);
  const submit = el('button','Nộp phần này','btn'); submit.type = 'button'; let busy = false;
  const lock = message => { state.textContent = message; for (const node of section.querySelectorAll('input,textarea,button')) { node.dataset.keepDisabled = 'true'; node.disabled = true; } };
  if (id) lock('Đã nộp ✓ Điểm ước tính hiện sau khi nộp cả đề.');
  submit.addEventListener('click',async () => {
    if (busy) return;
    if (capture?.isRecording()) { showError(new Error('Dừng ghi âm trước khi nộp.')); return; }
    if (!text.value.trim()) { showError(new Error('Chưa có nội dung để nộp.')); return; }
    if (speaking && !(Number(duration.value) > 0)) { showError(new Error('Nhập thời lượng nói (giây) trước khi nộp.')); return; }
    const signature = JSON.stringify([text.value,duration.value]);
    if (pending.signature !== signature) Object.assign(pending,{signature,id:crypto.randomUUID()});
    busy = true;
    try {
      const sub = await api('/submissions','POST',{task_id:task.id,text:text.value,attempt_id:data.attempt_id,client_id:pending.id,...(speaking ? {duration_sec:Number(duration.value)} : {})});
      task.submission_id = sub.id; lock('Đã nộp ✓ Điểm ước tính hiện sau khi nộp cả đề.');
    } catch (error) { showError(error); } finally { busy = false; }
  });
  section.append(submit,state);
  section.addEventListener('keydown',event => { if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault(); });
  return section;
}
function renderZhMockResult(view, form, data, result) {
  const score = result.score || {}, summary = el('section',undefined,'card hero');
  const verdict = score.passed === true ? 'Đạt' : score.passed === false ? 'Chưa đạt' : '';
  summary.append(el('p',`Kết quả ước tính · ${data.paper?.kind === 'hskk' ? 'HSKK' : `HSK ${data.hsk_level === 7 ? '7–9' : data.hsk_level}`}`,'eyebrow'));
  if (score.max) {
    const head = el('h2',`${score.value}/${score.max}${verdict ? ' · ' : ''}`); if (verdict) head.append(el('span',verdict,`zh-verdict ${score.passed ? 'pass' : 'fail'}`)); summary.append(head);
    if (score.pass) summary.append(zhScoreBar(score.value,score.max,score.pass),el('small',`Vạch đạt: ${score.pass}/${score.max}`,'muted'));
  } else summary.append(el('h2',`${result.correct}/${result.total} câu đúng`));
  const missing = [].concat(score.missing || []).filter(Boolean);
  if (score.passed == null && missing.length) summary.append(el('p',`Chưa kết luận đạt/không đạt vì thiếu phần: ${missing.map(m => skillNames[m] || m).join(', ')}.`));
  if (score.passed == null && !missing.length && data.mode !== 'mock_full') summary.append(el('p','Bài ngắn/chẩn đoán không kết luận đạt hay không đạt.','muted'));
  if (result.parts?.length) {
    const table = el('table'), body = el('tbody'), head = el('tr');
    for (const label of ['Phần','Đúng/Tổng','Điểm (0–100)']) head.append(el('th',label));
    const thead = el('thead'); thead.append(head); table.append(thead);
    for (const part of result.parts) { const row = el('tr'); row.append(el('td',`${skillNames[part.skill]} ${part.no} · ${part.label_vi}${part.substituted ? ' (dạng thay thế)' : ''}`),el('td',`${part.correct}/${part.total}`),el('td',String(part.score?.value ?? part.score ?? '—'))); body.append(row); }
    table.append(body); const wrap = el('div',undefined,'scroll-x'); wrap.append(table); summary.append(wrap);
  }
  for (const [skill,part] of Object.entries(result.scores || {})) summary.append(el('p',`${skillNames[skill]}: ${part.score?.value ?? '—'}/100${['writing','speaking'].includes(skill) ? ' (ước tính)' : ''}`));
  summary.append(el('small',`${result.expired ? 'Hết giờ: chấm theo nháp đã lưu. ' : ''}Điểm Viết/Nói là ước tính offline từ văn bản, quy đổi thang 0–100 theo số câu; không phải điểm HSK/HSKK chính thức.`));
  view.insertBefore(summary,form);
  addReflection(view,{attempt_id:data.attempt_id});
  view.append(button('← Chọn bài thi',() => navigate('tests'),true));
}
// Mastery rows are keyed "{tag}@hN" per HSK level; learners only see the plain tag.
const tagLabel = tag => String(tag || '').replace(/@h\d+$/,'');
const zhPy = text => el('span',text,'zh-py');
function zhLine(text, pinyin, tag = 'p', className) {
  const node = el(tag,undefined,className); node.lang = 'zh-CN'; node.append(document.createTextNode(text));
  if (pinyin) node.append(zhPy(pinyin));
  return node;
}
const ZH_DIFF_LABELS = {correct:'đúng',homophone:'đồng âm',tone_only:'sai thanh',substitution:'sai chữ',missing:'thiếu chữ',extra:'thừa chữ'};
function zhDiffTokens(diff) {
  const wrap = el('div',undefined,'zh-diff'), line = el('p'), counts = {};
  line.lang = 'zh-CN';
  for (const part of diff || []) {
    const ok = part.category === 'correct';
    const token = el('span',ok ? part.expected : `${part.actual || '∅'} → ${part.expected || '∅'}`,ok ? 'diff-correct' : 'diff-error');
    token.title = ZH_DIFF_LABELS[part.category] || ''; token.dataset.category = part.category;
    if (!ok) counts[part.category] = (counts[part.category] || 0) + 1;
    line.append(token,document.createTextNode(' '));
  }
  wrap.append(line);
  const summary = Object.entries(counts).map(([category,n]) => `${ZH_DIFF_LABELS[category] || category} ×${n}`).join(' · ');
  if (summary) wrap.append(el('small',`Lỗi: ${summary}`,'muted'));
  return wrap;
}
// Speech-recognition diff (read_aloud) uses op/got instead of category/actual.
const zhAsrDiff = diff => zhDiffTokens((diff || []).map(d => ({category:{same:'correct',tone:'tone_only',wrong:'substitution'}[d.op] || d.op,expected:d.expected,actual:d.got})));
function zhFeedback(z) {
  const box = el('div',undefined,'diff zh-feedback');
  if (z.kind === 'chars') { box.append(el('p',`Khớp ${Math.round((z.accuracy || 0) * 100)}% theo chữ`),zhDiffTokens(z.diff)); return box; }
  const notes = {ok:'Đúng pinyin.',wrong_tone:'Đúng âm tiết nhưng sai thanh điệu.',wrong:'Chưa đúng pinyin.'};
  box.append(el('p',notes[z.grade] || notes.wrong));
  if (z.missing_tone) box.append(el('p','Thiếu dấu/số thanh điệu ở một âm tiết.','muted'));
  if (Array.isArray(z.positions) && z.positions.length) box.append(el('p',`Âm tiết cần xem lại: ${z.positions.map(n => Number(n) + 1).join(', ')}`,'muted'));
  return box;
}

// Tap-a-character lookup through /api/zh/lookup: used by reading practice and extensive reading.
function zhLookupBox() {
  const box = el('aside',undefined,'card zh-lookup stack'); box.hidden = true; box.setAttribute('role','status');
  let seq = 0;
  async function show(text, at) {
    const mine = ++seq; box.hidden = false; box.replaceChildren(el('p','Đang tra từ…','muted'));
    const data = await api(`/zh/lookup?q=${encodeURIComponent(text)}&at=${at}`);
    if (mine !== seq || !box.isConnected) return;
    box.replaceChildren();
    const matches = data.matches || [];
    if (!matches.length) box.append(el('p','Không có trong từ điển HSK của ứng dụng.','muted'));
    for (const match of matches.slice(0,3)) {
      const head = el('h3',match.text,'zh-lookup-term'); head.lang = 'zh-CN'; box.append(head);
      for (const entry of match.entries.slice(0,3)) {
        const line = el('p'); line.append(el('strong',entry.term),document.createTextNode(` ${entry.pinyin}${entry.hanviet ? ` · ${entry.hanviet}` : ''} · ${entry.meaning_vi}${entry.hsk ? ` · HSK ${entry.hsk === 7 ? '7–9' : entry.hsk}` : ''}`)); line.firstChild.lang = 'zh-CN'; box.append(line);
      }
    }
    for (const ch of [...new Set([...(matches[0]?.text || '')].filter(c => zh.hasHan(c)))].slice(0,4)) box.append(writeToggle('zh',ch,`Tập viết ${ch}`));
    box.append(button('Đóng',() => { box.hidden = true; },true));
  }
  return {box,show};
}
// Every Han character is a tap target; the container also takes ← → and Enter so lookup works without a pointer.
function zhTappable(container, text, lookup) {
  const chars = []; let current = -1;
  container.lang = 'zh-CN'; container.tabIndex = 0; container.setAttribute('role','group');
  container.setAttribute('aria-label','Bài đọc. Bấm vào một chữ hoặc dùng phím ← → rồi Enter để tra từ.');
  const pick = (node,at) => { chars.forEach(n => n.classList.remove('active')); node.classList.add('active'); void lookup.show(text,at).catch(showError); };
  [...text].forEach((ch,at) => {
    if (!zh.hasHan(ch)) { container.append(document.createTextNode(ch)); return; }
    const node = el('span',ch,'zh-tap'); node.addEventListener('click',() => { current = chars.indexOf(node); pick(node,at); });
    node.dataset.at = String(at); chars.push(node); container.append(node);
  });
  container.addEventListener('keydown',event => {
    if (!chars.length || zh.composing(event)) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault(); current = Math.min(chars.length - 1,Math.max(0,current + (event.key === 'ArrowRight' ? 1 : -1)));
      chars.forEach(n => n.classList.remove('active')); chars[current].classList.add('active');
    } else if (event.key === 'Enter' && current >= 0) { event.preventDefault(); pick(chars[current],Number(chars[current].dataset.at)); }
  });
}
function zhPassage(passage, lookup) {
  const wrap = el('div',undefined,'passage');
  if (!zh.hasHan(passage.text)) wrap.append(el('p',passage.text));
  else if (lookup) { const text = el('p'); zhTappable(text,passage.text,lookup); wrap.append(text); } else wrap.append(zhLine(passage.text));
  if (passage.pinyin) wrap.append(zhPy(passage.pinyin));
  return wrap;
}
// Matching sections (A–F) share one option list across every question.
const zhSharedBank = item => item.questions.length > 0 && item.questions.every(q => q.type === 'matching' && JSON.stringify(q.options) === JSON.stringify(item.questions[0].options));
function zhBank(question) {
  const bank = el('section',undefined,'card zh-bank'), list = el('ul',undefined,'zh-bank-list');
  bank.append(el('h3','Các lựa chọn dùng chung (mỗi lựa chọn có thể dùng một lần)'));
  question.labels.forEach((label,i) => { const row = el('li'); row.append(el('strong',label),zhLine(question.options[i],question.options_pinyin?.[i],'span')); list.append(row); });
  bank.append(list); return bank;
}
// order/arrange without dragging: tap pieces in sequence, undo or clear; typing straight into the box also works.
function zhBuilder(question, input, disabled) {
  const order = question.type === 'order', pieces = question.options || [], labels = question.labels?.length ? question.labels : pieces.map((_,i) => String.fromCharCode(65 + i));
  const picked = [], box = el('div',undefined,'zh-builder stack'), row = el('div',undefined,'zh-options'); let syncing = false;
  if (order) { const list = el('ul',undefined,'zh-bank-list'); pieces.forEach((piece,i) => { const li = el('li'); li.append(el('strong',labels[i]),zhLine(piece,question.options_pinyin?.[i],'span')); list.append(li); }); box.append(list); }
  const chips = pieces.map((piece,i) => {
    const chip = el('button',order ? labels[i] : piece,'btn secondary zh-chip'); chip.type = 'button'; chip.disabled = disabled; chip.lang = 'zh-CN';
    chip.setAttribute('aria-label',order ? `Chọn ${labels[i]}` : `Thêm ${piece}`);
    chip.addEventListener('click',() => { picked.push(i); sync(); });
    row.append(chip); return chip;
  });
  const sync = () => {
    chips.forEach((chip,i) => { chip.disabled = disabled || picked.includes(i); chip.setAttribute('aria-pressed',String(picked.includes(i))); });
    syncing = true; input.value = order ? picked.map(i => labels[i]).join(' ') : picked.map(i => pieces[i]).join(''); input.dispatchEvent(new Event('input',{bubbles:true})); syncing = false;
  };
  input.addEventListener('input',() => { if (!syncing) { picked.length = 0; chips.forEach(chip => { chip.disabled = disabled; chip.setAttribute('aria-pressed','false'); }); } });
  const undo = el('button','Hoàn tác','btn secondary'), clear = el('button','Xóa hết','btn secondary');
  for (const node of [undo,clear]) { node.type = 'button'; node.disabled = disabled; }
  undo.addEventListener('click',() => { picked.pop(); sync(); }); clear.addEventListener('click',() => { picked.length = 0; sync(); });
  const actions = el('div',undefined,'actions'); actions.append(undo,clear);
  box.append(row,input,actions); return box;
}
// One question of an HSK item: pinyin lines (toggle-able), letter chips for A–F, tap-to-build for order/arrange, IME-aware input for gaps.
function zhFillQuestion(field, {item,question,name,number,value = '',disabled = false,shared = false,passage = null,lookup = null}) {
  const legend = el('legend',`${number}. ${question.prompt || 'Chọn câu trả lời đúng'}`);
  if (question.prompt_pinyin) legend.append(zhPy(question.prompt_pinyin));
  field.append(legend);
  if (passage) field.append(zhPassage(passage,lookup));
  if (question.type === 'order' || question.type === 'arrange') {
    const input = el('input'); input.type = 'text'; input.name = name; input.value = value; input.maxLength = 1000; input.autocomplete = 'off'; input.disabled = disabled; input.lang = 'zh-CN';
    input.setAttribute('aria-label',`Đáp án câu ${number}`);
    field.append(zhBuilder(question,input,disabled)); return;
  }
  if (question.labels?.length) {
    const group = el('div',undefined,`zh-options${shared ? ' zh-letters' : ''}${question.type === 'judge' ? ' zh-judge' : ''}`);
    for (const [i,label] of question.labels.entries()) {
      const option = el('label',undefined,'option'), input = el('input'), text = el('span');
      input.type = 'radio'; input.name = name; input.value = label; input.checked = value === label; input.disabled = disabled;
      text.append(document.createTextNode(shared || !question.options?.[i] ? label : `${label}. ${question.options[i]}`));
      if (!shared && question.options_pinyin?.[i]) text.append(zhPy(question.options_pinyin[i]));
      option.append(input,text); group.append(option);
    }
    field.append(group); return;
  }
  const input = el('input'), hint = el('small','Bạn đang gõ chữ Latin. Hãy bật bộ gõ pinyin (IME) để gõ chữ Hán.','zh-ime-hint'); hint.hidden = true;
  input.type = 'text'; input.name = name; input.value = value; input.maxLength = 1000; input.autocomplete = 'off'; input.disabled = disabled; input.lang = 'zh-CN';
  input.setAttribute('aria-label',`Đáp án câu ${number}`);
  input.addEventListener('keydown',event => { if (event.key === 'Enter' && zh.composing(event)) event.preventDefault(); });
  input.addEventListener('input',() => { hint.hidden = !(item.section === 'w_pinyin' && zh.looksLatin(input.value)); });
  field.append(input,hint);
}

function zhHead(w) {
  const head = el('div',undefined,'hanzi-card'); head.lang = 'zh-CN'; head.append(zh.ruby([[w.term,w.zh.pinyin]])); return head;
}
// Meaning, Hán Việt, notes, examples and per-character links; shared by the vocabulary list, lessons, quiz feedback and preview back.
// Provenance line of a word card (LEVELS_PLAN.md §4.2) from its `src` codes; source names load once from /api/sources.
let sourceNames = null, sourceLoad = null;
const SRC_LOCAL = {ai:'AI','ai-norm':'AI chuẩn hóa',manual:'nhập tay',auto:'tự suy',self:'tự suy',rule:'quy tắc',template:'mẫu'};
function sourceLabel(code) {
  if (SRC_LOCAL[code]) return SRC_LOCAL[code];
  if (code.endsWith('~ai')) return 'AI';
  const [id,ref] = code.split(/:(.*)/), name = (sourceNames?.[id]?.title || id).split(/ \(|: /)[0];
  return ref ? `${name} #${ref}` : name;
}
function provenanceLine(w) {
  const block = w.zh || w.ja, first = block?.examples?.[0];
  const parts = [['Nghĩa',w.src?.meaning_vi || w.ko?.src?.meaning_vi],['Ví dụ',first ? first.src : w.src?.example_en],['Dịch',first ? first.vi_src : w.src?.example_vi]].filter(([,code]) => code && code !== 'legacy');
  if (!parts.length) return null;
  const unreviewed = !w.reviewed_by, node = el('small','','muted word-src');
  const render = () => { node.textContent = parts.map(([label,code]) => `${label}: ${sourceLabel(code)}${unreviewed && (code === 'ai' || code === 'ai-norm' || code.endsWith('~ai')) ? ' (chưa rà)' : ''}`).join(' · '); };
  render();
  if (!sourceNames) {
    sourceLoad ||= api('/sources').then(list => { sourceNames = Object.fromEntries((Array.isArray(list) ? list : []).map(s => [s.id,s])); }).catch(() => { sourceLoad = null; });
    sourceLoad.then(render);
  }
  return node;
}

function zhDetails(w) {
  const z = w.zh, box = el('div',undefined,'stack zh-details');
  const meta = [z.hsk ? `HSK ${z.hsk === 7 ? '7–9' : z.hsk}` : '',...(z.pos || []),z.trad ? `phồn thể ${z.trad}` : '',z.measure ? `lượng từ ${z.measure}` : ''].filter(Boolean).join(' · ');
  if (meta) box.append(el('small',meta,'muted'));
  if (z.hanviet) box.append(el('p',`Hán Việt: ${z.hanviet}`,'zh-hv'));
  box.append(el('p',w.meaning_vi,'zh-meaning'));
  if (z.hv_trap) box.append(el('p',`Bẫy Hán Việt: ${z.hv_trap}`,'vocab-note'));
  if (z.note_vi) box.append(el('p',z.note_vi,'vocab-note'));
  for (const ex of (z.examples || []).slice(0,2)) {
    const line = el('div',undefined,'zh-example'), text = el('p',ex.zh); text.lang = 'zh-CN';
    line.append(text,el('p',ex.pinyin,'zh-py muted'),el('p',ex.vi,'muted')); box.append(line);
  }
  const chars = [...new Set([...w.term].filter(c => zh.hasHan(c)))];
  if (chars.length) {
    const row = el('div',undefined,'actions zh-chars');
    for (const ch of chars) { const node = button(ch,() => openHanzi(ch),true); node.lang = 'zh-CN'; node.classList.add('zh-char'); node.setAttribute('aria-label',`Xem chữ ${ch}: số nét, bộ thủ, các từ chứa chữ này`); row.append(node); }
    box.append(row);
  }
  const zhSrc = provenanceLine(w); if (zhSrc) box.append(zhSrc);
  if (z.status === 'draft') box.append(el('small','AI đã rà, chưa có người bản ngữ rà.','muted'));
  return box;
}
function zhWordCard(w, {list = false} = {}) {
  const card = el('section',undefined,'card stack zh-word');
  card.append(zhHead(w),zhDetails(w));
  const play = button('Nghe từ & ví dụ',() => speak([{text:w.term},...(w.zh.examples?.[0] ? [{text:w.zh.examples[0].zh}] : [])]),true);
  if (!list && isZh()) play.dataset.kb = 'play';
  card.append(play);
  if (w.progress) card.append(el('small',`Cấp ${w.progress.level}/5 · ${w.progress.reps} lượt ôn · Đến hạn ${new Date(w.progress.due_at*1000).toLocaleString('vi-VN')}`));
  return card;
}

async function renderZhVocab() {
  page = 'vocab'; go('#/vocab');
  const view = shell('Từ vựng HSK','Tra theo chữ Hán, pinyin (có hoặc không dấu, ma3), Hán Việt hoặc nghĩa tiếng Việt. Bấm một chữ để xem số nét và bộ thủ.');
  const level = select(ZH_LEVELS), search = el('input'); search.type = 'search'; search.placeholder = 'Chữ Hán, pinyin, Hán Việt, nghĩa'; search.autocomplete = 'off'; search.maxLength = 100;
  level.value = zhVocab.level; search.value = zhVocab.q;
  const filters = el('div',undefined,'zh-filters'); filters.append(field('Cấp HSK',level),field('Tìm từ',search));
  const status = el('p',undefined,'muted'), list = el('div',undefined,'grid zh-grid'), pager = el('div',undefined,'actions section-header');
  status.setAttribute('role','status');
  view.append(zhToolbar(),filters,status,list,pager);
  let seq = 0, timer = 0;
  async function load() {
    const mine = ++seq, params = new URLSearchParams({limit:String(ZH_PAGE),offset:String(zhVocab.offset)});
    if (zhVocab.level) params.set('level',zhVocab.level);
    if (zhVocab.q) params.set('q',zhVocab.q);
    const data = await api(`/zh/words?${params}`); if (mine !== seq || !view.isConnected) return;
    status.textContent = `${data.total.toLocaleString('vi-VN')} từ · Trang ${Math.floor(zhVocab.offset / ZH_PAGE) + 1}`;
    list.replaceChildren(...data.words.map(w => zhWordCard(w,{list:true})));
    if (!data.words.length) list.append(el('p','Không có từ phù hợp.','empty'));
    pager.replaceChildren();
    if (zhVocab.offset > 0) pager.append(button('← Trang trước',() => { zhVocab.offset = Math.max(0,zhVocab.offset - ZH_PAGE); return load(); },true));
    if (zhVocab.offset + ZH_PAGE < data.total) pager.append(button('Trang sau →',() => { zhVocab.offset += ZH_PAGE; return load(); },true));
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(() => { zhVocab.q = search.value.trim(); zhVocab.offset = 0; load().catch(showError); },300); };
  cleanups.push(() => clearTimeout(timer));
  // Candidates picked in a pinyin IME fire input events too; wait for compositionend before searching.
  search.addEventListener('input',event => { if (!event.isComposing) schedule(); });
  search.addEventListener('compositionend',schedule);
  level.addEventListener('change',() => { zhVocab.level = level.value; zhVocab.offset = 0; load().catch(showError); });
  await load();
}

// "Tập viết" toggle for one character; the stroke board is fetched only when opened.
function writeToggle(lang, ch, label = 'Tập viết') {
  const box = el('div',undefined,'stack sw-toggle'); let panel = null;
  const toggle = button(label,() => {
    if (panel) { panel.el.remove(); panel = null; toggle.setAttribute('aria-expanded','false'); return; }
    panel = globalThis.EnglishPathCjk.strokes.writerPanel(lang,ch); box.append(panel.el); toggle.setAttribute('aria-expanded','true');
    return panel.ready;
  },true);
  toggle.setAttribute('aria-expanded','false'); toggle.dataset.write = ch; box.append(toggle);
  return box;
}

async function openHanzi(ch) {
  page = 'vocab'; go(`#/vocab/hanzi/${slug(ch)}`);
  const view = shell('Chữ Hán','Số nét, bộ thủ, Hán Việt và các từ HSK có chứa chữ này.');
  const data = await api(`/zh/hanzi/${encodeURIComponent(ch)}`); if (!view.isConnected) return;
  const c = data.char, card = el('section',undefined,'card stack zh-hanzi'), big = el('div',c.char,'hanzi-card'); big.lang = 'zh-CN';
  const facts = el('dl',undefined,'zh-facts'), fact = (label,value) => { if (value === undefined || value === null || value === '') return; const dd = el('dd',String(value)); if (zh.hasHan(String(value))) dd.lang = 'zh-CN'; facts.append(el('dt',label),dd); };
  fact('Số nét',c.strokes); fact('Bộ thủ',`${c.radical}${c.radical_vi ? ` · ${c.radical_vi}` : ''}`);
  fact('Cách đọc',(c.readings || []).map(r => r.hanviet ? `${r.pinyin} (${r.hanviet})` : r.pinyin).join('; '));
  fact('Phồn thể',(c.trad || []).join(' '));
  fact('HSK nhận diện',c.hsk_read); fact('HSK viết',c.hsk_write);
  card.append(big,facts,button('Nghe',() => speak([{text:c.char}]),true),writeToggle('zh',c.char));
  if (c.status === 'draft') card.append(el('small','AI đã rà, chưa có người bản ngữ rà.','muted'));
  const words = el('div',undefined,'grid zh-grid'); for (const w of data.words) {
    const item = el('section',undefined,'card stack zh-entry'), head = el('div',undefined,'hanzi-card hanzi-small'); head.lang = 'zh-CN'; head.append(zh.ruby([[w.term,w.pinyin]]));
    item.append(head,el('small',[w.hsk ? `HSK ${w.hsk === 7 ? '7–9' : w.hsk}` : '',...(w.pos || [])].filter(Boolean).join(' · '),'muted'));
    if (w.hanviet) item.append(el('p',`Hán Việt: ${w.hanviet}`,'zh-hv'));
    item.append(el('p',w.meaning_vi)); words.append(item);
  }
  view.append(button('← Về từ vựng HSK',renderZhVocab,true),card,el('h2',`${data.total_words} từ chứa chữ này`),words);
  if (!data.words.length) words.append(el('p','Chưa có từ HSK nào chứa chữ này.','empty'));
}

// ---------------------------------------------------------------- Japanese vocabulary, kanji and kana (JLPT)
const JA_KIND_LABELS = {ja2vi:'Chọn nghĩa tiếng Việt',listen:'Nghe và chọn từ đúng',reading:'Gõ cách đọc (kana hoặc romaji)',vi2ja:'Gõ từ tiếng Nhật (kana, kanji hoặc romaji)',hyoki:'Chọn cách viết bằng kanji',cloze:'Chọn từ điền vào chỗ trống',kanji2vi:'Chọn nghĩa của chữ kanji',kanji_reading:'Chọn cách đọc của chữ kanji'};
const JA_FEEDBACK = {long_vowel:'Gần đúng: sai trường âm (kéo dài nguyên âm)',sokuon:'Gần đúng: thiếu hoặc thừa っ (âm ngắt)',voicing:'Gần đúng: sai âm đục / bán đục (゛ ゜)',yoon:'Gần đúng: sai âm ghép hoặc chữ nhỏ (ゃ ゅ ょ)',long:'Gần đúng: sai trường âm',small:'Gần đúng: sai chữ nhỏ (ゃ ゅ ょ ぁ…)',look_alike:'Bạn nhầm với chữ có hình giống nhau'};
const JA_LEVELS = [['','Tất cả cấp'],...[5,4,3,2,1].map(n => [String(n),`JLPT N${n}`])];
const jaVocab = {level:'',q:'',offset:0};
const JA_PAGE = 30;
let jaLevelMap = null;
const jaLoadLevels = () => jaLevelMap ? Promise.resolve(jaLevelMap) : api('/ja/levels').then(d => (jaLevelMap = d.kanji || {})).catch(() => ({}));
const jaRuby = text => ja.ruby(text,{levels:jaLevelMap || undefined,target:Number(profile?.target) || undefined});
// The data has a term and its kana but no per-kanji markup; okurigana at either end is split off so only the kanji part gets furigana.
function jaMarkup(term, kana) {
  if (!kana || !ja.hasKanji(term)) return term;
  const t = [...term], k = [...kana], same = (a,b) => ja.toHira(a) === ja.toHira(b), plain = c => !ja.hasKanji(c);
  let head = 0, tail = 0;
  while (head < t.length && head < k.length && plain(t[head]) && same(t[head],k[head])) head++;
  while (tail < t.length - head && tail < k.length - head && plain(t[t.length - 1 - tail]) && same(t[t.length - 1 - tail],k[k.length - 1 - tail])) tail++;
  const mid = t.slice(head,t.length - tail).join(''), read = k.slice(head,k.length - tail).join('');
  if (!mid || !read || !ja.hasKanji(mid)) return term;
  return `${t.slice(0,head).join('')}{${mid}|${read}}${t.slice(t.length - tail).join('')}`;
}
const JA_ROMA = {あ:'a',い:'i',う:'u',え:'e',お:'o',か:'ka',き:'ki',く:'ku',け:'ke',こ:'ko',さ:'sa',し:'shi',す:'su',せ:'se',そ:'so',た:'ta',ち:'chi',つ:'tsu',て:'te',と:'to',な:'na',に:'ni',ぬ:'nu',ね:'ne',の:'no',は:'ha',ひ:'hi',ふ:'fu',へ:'he',ほ:'ho',ま:'ma',み:'mi',む:'mu',め:'me',も:'mo',や:'ya',ゆ:'yu',よ:'yo',ら:'ra',り:'ri',る:'ru',れ:'re',ろ:'ro',わ:'wa',を:'o',ん:'n',が:'ga',ぎ:'gi',ぐ:'gu',げ:'ge',ご:'go',ざ:'za',じ:'ji',ず:'zu',ぜ:'ze',ぞ:'zo',だ:'da',ぢ:'ji',づ:'zu',で:'de',ど:'do',ば:'ba',び:'bi',ぶ:'bu',べ:'be',ぼ:'bo',ぱ:'pa',ぴ:'pi',ぷ:'pu',ぺ:'pe',ぽ:'po',ぁ:'a',ぃ:'i',ぅ:'u',ぇ:'e',ぉ:'o',ゔ:'vu'};
const JA_YOON = {ゃ:'ya',ゅ:'yu',ょ:'yo'};
// Hepburn romaji for display only (the server grades with its own tables).
function jaRomaji(text) {
  const s = [...ja.toHira(text)];
  let out = '', double = false;
  const add = syllable => { out += double ? (syllable.startsWith('ch') ? 't' : syllable[0]) + syllable : syllable; double = false; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i], base = JA_ROMA[c];
    if (c === 'っ') { double = true; continue; }
    if (c === 'ー') { out += out.slice(-1); continue; }
    // きょ -> kyo, but しょ/ちょ/じょ -> sho/cho/jo.
    if (base && JA_YOON[s[i + 1]] && base.endsWith('i') && base.length > 1) { add(base.slice(0,-1) + JA_YOON[s[i + 1]].slice(/^(sh|ch|j)/.test(base) ? 1 : 0)); i++; continue; }
    // ん before a vowel or y is n' (きんえん -> kin'en), as in the server's Hepburn.
    if (c === 'ん' && /^[aiueoy]/.test(JA_ROMA[s[i + 1]] || '')) { add("n'"); continue; }
    add(base ?? c);
  }
  return out;
}
const jaTermLine = w => ({text:w.term,...(w.ja?.kana ? {reading:w.ja.kana} : {})});
function jaWordHead(w) {
  const box = el('div',undefined,'ja-head'), big = el('div',undefined,'kanji-card'); big.lang = 'ja';
  big.append(jaRuby(jaMarkup(w.term,w.ja?.kana))); box.append(big);
  const kana = w.ja?.kana;
  if (kana && kana !== w.term) { const line = el('p',kana,'ja-kana muted'); line.lang = 'ja'; box.append(line); }
  if (kana) box.append(el('p',jaRomaji(kana),'ja-romaji muted'));
  return box;
}
// Meaning, Hán Việt, notes, examples and per-kanji links; shared by the vocabulary list, lessons, quiz feedback and preview back.
function jaDetails(w) {
  const j = w.ja, box = el('div',undefined,'stack zh-details ja-details');
  const meta = [`N${j.jlpt}`,...(j.pos || []),j.usually_kana ? 'thường viết bằng kana' : ''].filter(Boolean).join(' · ');
  box.append(el('small',meta,'muted'));
  if (j.hanviet) box.append(el('p',`Hán Việt: ${j.hanviet}`,'ja-hv'));
  box.append(el('p',w.meaning_vi,'zh-meaning'));
  if (j.hv_trap) box.append(el('p',`Bẫy Hán Việt: ${j.hv_trap}`,'vocab-note'));
  if (j.note_vi) box.append(el('p',j.note_vi,'vocab-note'));
  for (const ex of (j.examples || []).slice(0,2)) {
    const line = el('div',undefined,'ja-example'), text = el('p');
    text.append(jaRuby(ex.furigana || ex.ja));
    line.append(text,el('p',jaRomaji(ja.kana(ex.furigana || ex.ja)),'ja-romaji muted'),el('p',ex.vi,'muted')); box.append(line);
  }
  const chars = [...new Set([...w.term].filter(c => ja.hasKanji(c)))];
  if (chars.length) {
    const row = el('div',undefined,'actions zh-chars');
    for (const ch of chars) { const node = button(ch,() => openKanji(ch),true); node.lang = 'ja'; node.classList.add('zh-char'); node.setAttribute('aria-label',`Xem chữ ${ch}: on/kun, số nét, bộ, các từ chứa chữ này`); row.append(node); }
    box.append(row);
  }
  const jaSrc = provenanceLine(w); if (jaSrc) box.append(jaSrc);
  if (j.status === 'draft') box.append(el('small','AI đã rà, chưa có người bản ngữ rà.','muted'));
  return box;
}
function jaKanjiEntry(w) {
  const card = el('section',undefined,'card stack zh-word ja-word'), big = el('div',undefined,'kanji-card'); big.lang = 'ja'; big.append(jaRuby(w.term));
  card.append(big);
  if (w.ja.hanviet) card.append(el('p',`Hán Việt: ${w.ja.hanviet}`,'ja-hv'));
  card.append(el('p',w.meaning_vi,'zh-meaning'),button('Xem on/kun, số nét, bộ thủ',() => openKanji(w.term),true));
  return card;
}
function jaWordCard(w, {list = false} = {}) {
  if (w.ja.kind === 'kanji') return jaKanjiEntry(w);
  const card = el('section',undefined,'card stack zh-word ja-word');
  card.append(jaWordHead(w),jaDetails(w));
  const play = button('Nghe từ & ví dụ',() => speak([jaTermLine(w),...(w.ja.examples?.[0] ? [{text:w.ja.examples[0].furigana || w.ja.examples[0].ja}] : [])]),true);
  if (!list) play.dataset.kb = 'play';
  card.append(play);
  if (w.progress) card.append(el('small',`Cấp ${w.progress.level}/5 · ${w.progress.reps} lượt ôn · Đến hạn ${new Date(w.progress.due_at*1000).toLocaleString('vi-VN')}`));
  return card;
}

async function renderJaVocab() {
  page = 'vocab'; go('#/vocab');
  const view = shell('Từ vựng JLPT','Tra theo kanji, kana, romaji (taberu), Hán Việt hoặc nghĩa tiếng Việt. Bấm một chữ kanji để xem on/kun, số nét và bộ thủ.');
  await jaLoadLevels(); if (!view.isConnected) return;
  const level = select(JA_LEVELS), search = el('input'); search.type = 'search'; search.placeholder = 'Kanji, kana, romaji, Hán Việt, nghĩa'; search.autocomplete = 'off'; search.maxLength = 100; search.lang = 'ja';
  level.value = jaVocab.level; search.value = jaVocab.q;
  const filters = el('div',undefined,'zh-filters'); filters.append(field('Cấp JLPT',level),field('Tìm từ',search));
  const status = el('p',undefined,'muted'), list = el('div',undefined,'grid zh-grid'), pager = el('div',undefined,'actions section-header');
  status.setAttribute('role','status');
  view.append(filters,status,list,pager);
  let seq = 0, timer = 0;
  async function load() {
    const mine = ++seq, params = new URLSearchParams({limit:String(JA_PAGE),offset:String(jaVocab.offset)});
    if (jaVocab.level) params.set('level',jaVocab.level);
    if (jaVocab.q) params.set('q',jaVocab.q);
    const data = await api(`/ja/words?${params}`); if (mine !== seq || !view.isConnected) return;
    status.textContent = `${data.total.toLocaleString('vi-VN')} từ · Trang ${Math.floor(jaVocab.offset / JA_PAGE) + 1}`;
    list.replaceChildren(...data.words.map(w => jaWordCard(w,{list:true})));
    if (!data.words.length) list.append(el('p','Không có từ phù hợp.','empty'));
    pager.replaceChildren();
    if (jaVocab.offset > 0) pager.append(button('← Trang trước',() => { jaVocab.offset = Math.max(0,jaVocab.offset - JA_PAGE); return load(); },true));
    if (jaVocab.offset + JA_PAGE < data.total) pager.append(button('Trang sau →',() => { jaVocab.offset += JA_PAGE; return load(); },true));
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(() => { jaVocab.q = search.value.trim(); jaVocab.offset = 0; load().catch(showError); },300); };
  cleanups.push(() => clearTimeout(timer));
  // Candidates picked in an IME fire input events too; wait for compositionend before searching.
  search.addEventListener('input',event => { if (!event.isComposing) schedule(); });
  search.addEventListener('compositionend',schedule);
  level.addEventListener('change',() => { jaVocab.level = level.value; jaVocab.offset = 0; load().catch(showError); });
  await load();
}

const jaKanjiView = {level:'',q:''};
async function renderKanji() {
  page = 'kanji'; go('#/kanji');
  const view = shell('Kanji JLPT','On/kun, số nét, bộ thủ, Hán Việt và các từ chứa chữ. Bấm một chữ để xem thẻ kanji.');
  const [levels,courses] = await Promise.all([jaLoadLevels(),api('/courses').catch(() => ({courses:[]}))]); if (!view.isConnected) return;
  const mine = (courses.courses || []).filter(r => r.kind === 'kanji').sort((a,b) => (a.course.order ?? 0) - (b.course.order ?? 0));
  if (mine.length) {
    const row = el('div',undefined,'grid zh-grid');
    for (const r of mine) { const card = el('section',undefined,'card stack'); card.append(el('h2',r.course.title),el('small',`${r.words} chữ · Đã học ${r.learned} · Đến hạn ${r.due}`),button('Mở khóa',() => openCourse(r.course.id))); row.append(card); }
    view.append(row);
  }
  const level = select(JA_LEVELS), search = el('input'); search.type = 'search'; search.placeholder = 'Gõ một chữ kanji'; search.autocomplete = 'off'; search.maxLength = 10; search.lang = 'ja';
  level.value = jaKanjiView.level; search.value = jaKanjiView.q;
  const filters = el('div',undefined,'zh-filters'); filters.append(field('Cấp JLPT',level),field('Tìm kanji',search));
  const status = el('p',undefined,'muted'), grid = el('div',undefined,'ja-kanji-grid'); status.setAttribute('role','status');
  view.append(filters,status,grid);
  const all = Object.entries(levels).sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0],'ja'));
  function draw() {
    const rows = all.filter(([ch,n]) => (!jaKanjiView.level || String(n) === jaKanjiView.level) && (!jaKanjiView.q || [...jaKanjiView.q].includes(ch)));
    status.textContent = `${rows.length} chữ`;
    grid.replaceChildren(...rows.map(([ch,n]) => { const node = button(ch,() => openKanji(ch),true); node.lang = 'ja'; node.classList.add('ja-tile'); node.setAttribute('aria-label',`Chữ ${ch}, N${n}`); return node; }));
    if (!rows.length) grid.append(el('p','Không có chữ phù hợp.','empty'));
  }
  search.addEventListener('input',event => { if (!event.isComposing) { jaKanjiView.q = search.value.trim(); draw(); } });
  search.addEventListener('compositionend',() => { jaKanjiView.q = search.value.trim(); draw(); });
  level.addEventListener('change',() => { jaKanjiView.level = level.value; draw(); });
  draw();
}

async function openKanji(ch) {
  page = 'kanji'; go(`#/kanji/${slug(ch)}`);
  const view = shell('Kanji','On/kun, số nét, bộ thủ, Hán Việt và các từ chứa chữ này.');
  const [data] = await Promise.all([api(`/ja/kanji/${encodeURIComponent(ch)}`),jaLoadLevels()]); if (!view.isConnected) return;
  const k = data.kanji, card = el('section',undefined,'card stack ja-kanji'), big = el('div',k.char,'kanji-card'); big.lang = 'ja';
  const facts = el('dl',undefined,'zh-facts'), fact = (label,value,cls) => { if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return; const dd = el('dd',Array.isArray(value) ? value.join('、') : String(value),cls); if (ja.hasJa(dd.textContent)) dd.lang = 'ja'; facts.append(el('dt',label),dd); };
  fact('Cấp JLPT',`N${k.jlpt}`); fact('Số nét',k.strokes); fact('Bộ thủ',`${k.radical}${k.radical_vi ? ` · ${k.radical_vi}` : ''}`);
  fact('Âm On',k.on); fact('Âm Kun',k.kun);
  fact('Hán Việt',k.hanviet,'ja-hv');
  fact('Hán Việt theo âm On',Object.entries(k.on_hv || {}).map(([on,hv]) => `${on} → ${hv}`),'ja-hv');
  fact('Nghĩa',k.meaning_vi);
  card.append(big,facts,button('Nghe',() => speak([{text:k.char,...(k.on?.[0] || k.kun?.[0] ? {reading:ja.toHira([...(k.kun?.[0] || k.on[0])].filter(c => c !== '.' && c !== '-').join(''))} : {})}]),true),writeToggle('ja',k.char));
  if (k.status === 'draft') card.append(el('small','AI đã rà, chưa có người bản ngữ rà.','muted'));
  const words = el('div',undefined,'grid zh-grid');
  for (const w of data.words) {
    const item = el('section',undefined,'card stack zh-entry'), head = el('div',undefined,'kanji-card kanji-small'); head.lang = 'ja'; head.append(jaRuby(jaMarkup(w.term,w.kana)));
    item.append(head,el('small',[`N${w.jlpt}`,...(w.pos || [])].join(' · '),'muted'));
    if (w.kana && w.kana !== w.term) { const kana = el('p',w.kana,'ja-kana'); kana.lang = 'ja'; item.append(kana,el('p',jaRomaji(w.kana),'ja-romaji muted')); }
    if (w.hanviet) item.append(el('p',`Hán Việt: ${w.hanviet}`,'ja-hv'));
    item.append(el('p',w.meaning_vi)); words.append(item);
  }
  view.append(button('← Về danh sách kanji',renderKanji,true),card,el('h2',`${data.total_words} từ chứa chữ này`),words);
  if (!data.words.length) words.append(el('p','Chưa có từ nào chứa chữ này.','empty'));
}

// Kana tables: space-separated cells, "_" is a gap.
const KANA_BASIC = ['あ い う え お','か き く け こ','さ し す せ そ','た ち つ て と','な に ぬ ね の','は ひ ふ へ ほ','ま み む め も','や _ ゆ _ よ','ら り る れ ろ','わ _ _ _ を','ん _ _ _ _'];
const KANA_DAKU = ['が ぎ ぐ げ ご','ざ じ ず ぜ ぞ','だ ぢ づ で ど','ば び ぶ べ ぼ','ぱ ぴ ぷ ぺ ぽ'];
const KANA_YOON = ['きゃ きゅ きょ','しゃ しゅ しょ','ちゃ ちゅ ちょ','にゃ にゅ にょ','ひゃ ひゅ ひょ','みゃ みゅ みょ','りゃ りゅ りょ','ぎゃ ぎゅ ぎょ','じゃ じゅ じょ','びゃ びゅ びょ','ぴゃ ぴゅ ぴょ'];
const KANA_FOCUS = [['basic','Cơ bản (46 âm)'],['dakuten','Đục & bán đục'],['yoon','Âm ghép (ゃ ゅ ょ)'],['sokuon','Âm ngắt っ'],['choon','Trường âm'],['special','Âm đặc biệt']];
const KANA_GROUPS = {basic:'Cơ bản',dakuten:'Đục & bán đục',yoon:'Âm ghép',sokuon:'Âm ngắt っ',choon:'Trường âm'};
// Gate thresholds mirror src/method.rs (KANA_GATE / TONE_GATE); the kana banner uses overall accuracy since the server exposes no windowed gate state.
const GATE_TEXT = {kana:'Cổng kana: đạt ≥ 90% tổng thể (tối thiểu 50 lượt) và ≥ 85% ở âm đặc biệt (tối thiểu 10 lượt) thì mở thêm bài thi thử.',tones:'Cổng thanh điệu: đạt ≥ 85% khi nghe (tối thiểu 50 lượt) và ≥ 80% khi gõ pinyin (tối thiểu 20 lượt) thì mở thêm bài thi thử.',hangul:'Cổng Hangul: đúng ≥ 90% trong 100 lượt gần nhất (tối thiểu 50 lượt) và ≥ 75% riêng ở âm căng/bật hơi và 받침 (tối thiểu 20 lượt).'};
// One accuracy bar: fill = recent accuracy over the gate window, tick = required accuracy; the attempts count shows whether the minimum sample is reached.
function gateBar(label, acc, need, attempts, minAttempts) {
  const row = el('div',undefined,'gate-row'), bar = el('div',undefined,'zh-scorebar'), fill = el('span'), tick = el('i'), pct = acc == null ? 0 : Math.round(acc * 100);
  bar.setAttribute('role','img'); bar.setAttribute('aria-label',`${label}: ${acc == null ? 'chưa có dữ liệu' : pct + '%'}, cần ≥ ${Math.round(need * 100)}%`);
  fill.style.width = `${pct}%`; fill.dataset.passed = String(acc != null && acc >= need && attempts >= minAttempts); tick.style.left = `${Math.round(need * 100)}%`; bar.append(fill,tick);
  row.append(el('small',`${label}: ${acc == null ? '—' : pct + '%'} (cần ≥ ${Math.round(need * 100)}%) · ${attempts}/${minAttempts} lượt`),bar); return row;
}
function gateBanner(kind, lines, gate) {
  const box = el('section',undefined,'banner info gate-banner'); box.dataset.gate = kind; box.setAttribute('role','status');
  box.append(el('strong',kind === 'kana' ? 'Cổng kana' : kind === 'hangul' ? 'Cổng Hangul' : 'Cổng thanh điệu'),el('p',GATE_TEXT[kind]));
  const m = gate?.metrics, t = gate?.thresholds;
  if (m && t) {
    box.dataset.passed = String(!!gate.passed);
    box.append(el('p',`Tiến độ ${gate.window || ''} lượt gần nhất${gate.passed ? (kind === 'hangul' ? ' · đã đạt' : ' · đã đạt, bài thi thử đã mở') : ''}`,'muted'));
    if (gate.kind === 'tone') box.append(gateBar('Nghe & chọn',m.listen_acc,t.listen_acc,m.listen_attempts,t.listen_min),gateBar('Gõ pinyin',m.typing_acc,t.typing_acc,m.typing_attempts,t.typing_min));
    else box.append(gateBar('Tổng thể',m.overall_acc,t.overall_acc,m.attempts,t.min),gateBar('Âm đặc biệt',m.special_acc,t.special_acc,m.special_attempts,t.special_min));
  } else for (const line of lines) box.append(el('p',line,'muted'));
  return box;
}
const KANA_SETS = [['hira','Hiragana'],['kata','Katakana'],['both','Cả hai']];
const KANA_MODES = [['listen','Nghe & chọn'],['type','Gõ kana từ romaji'],['read','Đọc kana ra romaji'],['write','Tập viết']];
const KANA_FEEDBACK = {voicing:'Sai âm đục / bán đục (゛ ゜)',small:'Sai chữ nhỏ (ゃ ゅ ょ ぁ…)',long:'Sai trường âm',sokuon:'Sai っ (âm ngắt)',look_alike:'Nhầm với chữ có hình giống nhau',wrong:'Chưa đúng'};
const kanaState = {mode:'listen',focus:'basic',set:'hira',script:'hira'};
function kanaTable(name, rows, cols, script) {
  const table = el('table',undefined,'ja-kana-table'), body = el('tbody'); table.setAttribute('aria-label',name); table.dataset.cols = String(cols);
  for (const row of rows) {
    const tr = el('tr');
    for (const c of row.split(' ')) {
      const td = el('td');
      if (c !== '_') {
        const text = script === 'kata' ? ja.toKata(c) : c, roma = c === 'を' ? 'wo' : jaRomaji(c), cell = el('button',undefined,'ja-kana-cell');
        cell.type = 'button'; cell.setAttribute('aria-label',`${text} (${roma}), bấm để nghe`);
        const glyph = el('span',text,'ja-kana-char'); glyph.lang = 'ja'; cell.append(glyph,el('small',roma));
        cell.addEventListener('click',() => { void speak([{text}]); }); td.append(cell);
      }
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body); return table;
}
async function renderKana() {
  page = 'kana'; go('#/kana');
  const view = shell('Kana','Bảng hiragana/katakana, rồi luyện nhận mặt chữ: nghe–chọn, gõ kana từ romaji, đọc kana ra romaji.');
  const tablesBox = el('section',undefined,'card stack ja-kana-tables'), scriptTabs = el('div',undefined,'actions ja-modes');
  scriptTabs.setAttribute('role','group'); scriptTabs.setAttribute('aria-label','Bảng chữ');
  function drawTables() {
    for (const node of scriptTabs.children) node.setAttribute('aria-pressed',String(node.dataset.script === kanaState.script));
    tablesBox.querySelectorAll('.ja-kana-group').forEach(n => n.remove());
    for (const [name,rows,cols,open] of [['Âm cơ bản',KANA_BASIC,5,true],['Âm đục & bán đục',KANA_DAKU,5,false],['Âm ghép',KANA_YOON,3,false]]) {
      const group = el('details',undefined,'ja-kana-group'); group.open = open; group.append(el('summary',name),kanaTable(name,rows,cols,kanaState.script)); tablesBox.append(group);
    }
  }
  for (const [id,label] of [['hira','Hiragana'],['kata','Katakana']]) { const node = button(label,() => { kanaState.script = id; drawTables(); },true); node.dataset.script = id; scriptTabs.append(node); }
  tablesBox.append(el('h2','Bảng chữ'),scriptTabs); drawTables();

  const modes = el('div',undefined,'actions zh-modes ja-modes'); modes.setAttribute('role','group'); modes.setAttribute('aria-label','Chế độ luyện kana');
  const drill = el('section',undefined,'card stack zh-drill'), statsBox = el('section',undefined,'card stack');
  const modeNodes = KANA_MODES.map(([id,label]) => { const node = button(label,async () => { kanaState.mode = id; syncModes(); await next(); },true); node.dataset.mode = id; return node; });
  const syncModes = () => modeNodes.forEach(node => node.setAttribute('aria-pressed',String(node.dataset.mode === kanaState.mode)));
  modes.append(...modeNodes); syncModes();
  const focus = select(KANA_FOCUS), set = select(KANA_SETS), filters = el('div',undefined,'zh-filters');
  focus.value = kanaState.focus; set.value = kanaState.set;
  focus.addEventListener('change',() => { kanaState.focus = focus.value; next().catch(showError); });
  set.addEventListener('change',() => { kanaState.set = set.value; next().catch(showError); });
  filters.append(field('Nhóm âm',focus),field('Bảng chữ khi luyện',set));
  let kanaGate = null; const gate = el('div'); view.append(tablesBox,el('h2','Luyện kana'),gate,modes,filters,drill,statsBox);
  let epoch = 0;

  function drawStats(stats) {
    statsBox.replaceChildren(el('h2','Thống kê kana'),el('p',`${stats.total} lượt · đúng ${stats.correct}`,'muted'));
    const types = Object.entries(stats.by_type || {}), pct = t => t.total ? Math.round(t.correct / t.total * 100) : 0;
    if (types.length) {
      const chart = el('div',undefined,'kana-types'); chart.setAttribute('role','list'); chart.setAttribute('aria-label','Độ chính xác theo loại âm');
      for (const [key,t] of types) {
        const row = el('div',undefined,'chart-row'), track = el('span',undefined,'chart-track'), bar = el('span',undefined,'chart-bar'); row.setAttribute('role','listitem'); row.dataset.type = key;
        bar.style.width = `${pct(t)}%`; track.append(bar); row.append(el('span',KANA_GROUPS[key] || key),track,el('span',t.total ? `${pct(t)}% (${t.correct}/${t.total})` : 'chưa luyện')); chart.append(row);
      }
      statsBox.append(chart);
    }
    const special = types.filter(([key]) => key !== 'basic').reduce((s,[,t]) => [s[0] + t.total,s[1] + t.correct],[0,0]);
    gate.replaceChildren(gateBanner('kana',[`Hiện tại: tổng thể ${stats.total ? Math.round(stats.correct / stats.total * 100) : 0}% (${stats.total} lượt) · âm đặc biệt ${special[0] ? Math.round(special[1] / special[0] * 100) : 0}% (${special[0]} lượt)`],kanaGate));
    statsBox.append(el('h3','Các cặp hay nhầm'));
    if (!stats.confusions.length) { statsBox.append(el('p','Chưa có cặp nào hay nhầm.','muted')); return; }
    const ul = el('ul',undefined,'zh-confusions');
    for (const x of stats.confusions) { const li = el('li',`${x.item} → bạn trả lời ${x.answered} · ${x.count} lần`); li.lang = 'ja'; ul.append(li); }
    statsBox.append(ul);
  }
  async function next() {
    const mine = ++epoch; stopAudio();
    if (kanaState.mode === 'write') { drawWrite(); return; }
    drill.replaceChildren(el('p','Đang tải…','muted'));
    const data = await api(`/ja/kana?mode=${kanaState.mode}&set=${kanaState.set}&focus=${kanaState.focus}`); if (mine !== epoch || !view.isConnected) return;
    kanaGate = data.gate || kanaGate; drawStats(data.stats); drawDrill(data);
  }
  // Writing practice is client-side only: a random kana from the chosen group and script on the stroke board.
  function drawWrite() {
    const pool = (kanaState.focus === 'dakuten' ? KANA_DAKU : KANA_BASIC).flatMap(row => row.split(' ')).filter(c => c !== '_');
    const base = pool[Math.floor(Math.random() * pool.length)], script = kanaState.set === 'both' ? (Math.random() < .5 ? 'hira' : 'kata') : kanaState.set;
    const ch = script === 'kata' ? ja.toKata(base) : base, prompt = el('h2',`${ch} · ${base === 'を' ? 'wo' : jaRomaji(base)}`,'zh-prompt'); prompt.lang = 'ja';
    const panel = globalThis.EnglishPathCjk.strokes.writerPanel('ja',ch);
    drill.replaceChildren(el('p','Xem thứ tự nét, tô theo viền rồi tự viết lại bằng chuột, ngón tay hoặc bút.','eyebrow'),prompt,panel.el,button('Chữ tiếp theo',() => next()));
  }
  function drawDrill(d) {
    drill.replaceChildren();
    const controls = el('div',undefined,'stack'), feedback = el('div',undefined,'stack'); feedback.setAttribute('role','status');
    let answered = false;
    async function submit(answer) {
      if (answered) return; answered = true;
      let r; try { r = await api('/ja/kana/answer','POST',{item:d.item,mode:d.mode,answer}); } catch (error) { answered = false; throw error; }
      if (!view.isConnected) return;
      controls.replaceChildren(); kanaGate = r.gate || kanaGate; drawStats(r.stats);
      const nextBtn = button('Chữ tiếp theo',() => next()), info = el('p',`${d.kana} = ${jaRomaji(r.expected)}`,'ja-kana-answer'); info.lang = 'ja';
      feedback.replaceChildren(el('h3',r.correct ? 'Chính xác' : KANA_FEEDBACK[r.feedback] || 'Chưa đúng'),info);
      if (!r.correct) feedback.append(el('p',`Bạn trả lời: ${answer}`));
      if (d.pair) { const pair = el('p',`Dễ nhầm với ${d.pair}`,'vocab-note'); pair.lang = 'ja'; feedback.append(pair); }
      feedback.append(nextBtn); experience?.animate(feedback,r.correct ? 'correct' : 'wrong'); nextBtn.focus();
    }
    drill.append(el('p',{listen:'Nghe rồi chọn kana đúng',type:'Gõ kana của âm này bằng bộ gõ tiếng Nhật (IME)',read:'Đọc kana, gõ cách đọc bằng romaji hoặc kana'}[d.mode],'eyebrow'));
    if (d.mode === 'listen') {
      drill.append(kbPlayButton('▶ Nghe lại',() => speak([{text:d.audio_text}])),el('p','Bấm một chữ hoặc nhấn phím 1–4.','muted'));
      controls.classList.add('zh-options'); controls.dataset.kbChoices = '';
      for (const option of d.options) { const node = button(option,() => submit(option),true); node.lang = 'ja'; node.classList.add('zh-choice'); controls.append(node); }
      drill.append(controls,feedback); void speak([{text:d.audio_text}]);
    } else {
      const prompt = d.mode === 'type' ? el('h2',d.romaji,'zh-prompt') : el('h2',d.kana,'zh-prompt'); if (d.mode === 'read') prompt.lang = 'ja';
      drill.append(prompt);
      const form = el('form',undefined,'stack'), input = el('input'), check = el('button','Kiểm tra','btn'), preview = el('small',undefined,'muted zh-preview'); check.type = 'submit';
      input.autocomplete = 'off'; input.required = true; input.maxLength = 40; input.lang = 'ja'; input.spellcheck = false; input.setAttribute('autocapitalize','off'); input.placeholder = d.mode === 'type' ? 'Gõ kana (bật IME tiếng Nhật)' : 'vd: ka hoặc か';
      input.addEventListener('keydown',event => { if (event.key === 'Enter' && ja.composing(event)) event.preventDefault(); });
      if (d.mode !== 'type') input.addEventListener('input',() => { const kana = ja.toKana(input.value); preview.textContent = kana !== input.value && ja.hasJa(kana) ? `→ ${kana}` : ''; });
      form.append(field(d.mode === 'type' ? 'Kana' : 'Cách đọc',input),preview,check);
      form.addEventListener('submit',event => { event.preventDefault(); check.disabled = true; submit(input.value).catch(error => { check.disabled = false; showError(error); }); });
      controls.append(form); drill.append(controls,feedback); setTimeout(() => input.focus(),0);
    }
  }
  await next();
}

// ---------------------------------------------------------------- Korean (TOPIK) words and Hangul
const KO_KIND_LABELS = {ko2vi:'Chọn nghĩa tiếng Việt',listen:'Nghe và chọn từ đúng',vi2ko:'Gõ từ tiếng Hàn (Hangul hoặc romaja)',cloze:'Chọn từ điền vào chỗ trống',hv2ko:'Từ Hán Việt, chọn từ tiếng Hàn',pron:'Chọn cách phát âm đúng',dictation:'Nghe và gõ lại câu'};
const KO_FEEDBACK = {laryngeal:'Nhầm âm thường / căng / bật hơi',batchim:'Sai phụ âm cuối (받침)',vowel:'Nhầm nguyên âm gần nhau',liaison:'Đã viết theo cách đọc (nối âm)',spacing:'Chỉ khác khoảng trắng'};
const KO_LEVELS = [['','Tất cả cấp'],...[1,2,3,4,5,6].map(n => [String(n),`TOPIK ${n}`])];
const KO_PAGE = 30;
const koVocab = {level:'',q:'',offset:0};
const koText = (tag, text, cls) => { const node = el(tag,text,cls); node.lang = 'ko'; return node; };
function koPlay(label, text) {
  const node = button(label,() => speak([{text}]),true); node.classList.add('ko-play'); node.setAttribute('aria-label',`Nghe ${text}`); return node;
}
function koWordHead(w) {
  const box = el('div',undefined,'ko-head'); box.append(koText('div',w.term,'kanji-card'));
  if (w.ko.pron && w.ko.pron !== w.term) box.append(koText('p',`[${w.ko.pron}]`,'ko-pron muted'));
  return box;
}
// Rule-by-rule reading, loaded only when opened.
function koPronSteps(term) {
  const node = el('details',undefined,'ko-steps'), body = el('div',undefined,'stack'); node.append(el('summary','Các bước phát âm'),body);
  let loaded = false;
  node.addEventListener('toggle',async () => {
    if (!node.open || loaded) return;
    loaded = true; body.replaceChildren(el('p','Đang tải…','muted'));
    try {
      const data = await api(`/ko/pron?text=${encodeURIComponent(term)}`);
      body.replaceChildren(koText('p',`[${data.pron}] · ${data.rr}`));
      for (const step of data.steps) body.append(koText('p',`${step.from} → ${step.to} · ${step.name_vi || step.rule}${step.name_ko ? ` (${step.name_ko})` : ''}`));
      if (!data.steps.length) body.append(el('p',data.exception ? 'Cách đọc theo từ điển (ngoại lệ so với quy tắc chung).' : 'Đọc đúng như mặt chữ.','muted'));
    } catch (error) { loaded = false; body.replaceChildren(el('p',error.message,'muted')); }
  });
  return node;
}
function koHanjaRow(hanja) {
  const box = el('div',undefined,'stack'), row = el('div',undefined,'actions zh-chars'), info = el('div',undefined,'ko-hanja'); info.hidden = true;
  let shown = '';
  for (const ch of [...new Set([...hanja])]) {
    const node = button(ch,async () => {
      if (shown === ch) { shown = ''; info.hidden = true; return; }
      shown = ch; info.hidden = false; info.replaceChildren(el('p','Đang tải…','muted'));
      try {
        const d = await api(`/ko/hanja/${encodeURIComponent(ch)}`); if (shown !== ch) return;
        info.replaceChildren(koText('p',`${d.ch} · ${[d.hun,d.readings.join(', ')].filter(Boolean).join(' ')}${d.hanviet ? ` · Hán Việt: ${[].concat(d.hanviet).join(', ')}` : ''}`));
        for (const w of d.words.slice(0,8)) info.append(koText('p',`${w.term}: ${w.meaning_vi}`,'muted'));
      } catch (error) { if (shown === ch) info.replaceChildren(el('p',error.message,'muted')); }
    },true);
    node.lang = 'ko'; node.classList.add('zh-char'); node.setAttribute('aria-label',`Xem chữ Hán ${ch}`); row.append(node);
  }
  box.append(row,info);
  return box;
}
function koDetails(w) {
  const k = w.ko, box = el('div',undefined,'stack ko-details');
  box.append(el('small',[`TOPIK ${k.topik}`,w.part_of_speech || k.pos].filter(Boolean).join(' · '),'muted'));
  if (k.hanja) box.append(koText('p',`${k.hanja}${k.hanviet ? ` · Hán Việt: ${k.hanviet}` : ''}`,'zh-hv'),koHanjaRow(k.hanja));
  box.append(el('p',w.meaning_vi,'zh-meaning'));
  if (k.hv_trap) box.append(el('p',`Bẫy Hán Việt: ${k.hv_trap}`,'vocab-note'));
  for (const ex of (k.examples || []).slice(0,2)) {
    const line = el('div',undefined,'ko-example'), text = el('div'); text.append(koText('p',ex.ko));
    if (ex.vi) text.append(el('p',ex.vi,'muted'));
    line.append(text,koPlay('🔊',ex.ko)); box.append(line);
  }
  box.append(koPronSteps(w.term));
  const syllables = [...new Set([...w.term].filter(c => ko.decompose(c)))];
  if (syllables.length) {
    const row = el('div',undefined,'actions ko-write');
    for (const ch of syllables) { const toggle = writeToggle('ko',ch,`Tập viết ${ch}`); toggle.lang = 'ko'; row.append(toggle); }
    box.append(row);
  }
  const src = provenanceLine(w); if (src) box.append(src);
  if (k.status === 'draft') box.append(el('small','Chưa rà: chưa có người bản ngữ kiểm tra.','muted ko-draft'));
  return box;
}
function koWordCard(w) {
  const card = el('section',undefined,'card stack zh-word ko-word');
  card.append(koWordHead(w),koDetails(w),button('Nghe từ & ví dụ',() => speak([{text:w.term},...(w.ko.examples?.[0] ? [{text:w.ko.examples[0].ko}] : [])]),true));
  if (w.progress) card.append(el('small',`Cấp ${w.progress.level}/5 · ${w.progress.reps} lượt ôn · Đến hạn ${new Date(w.progress.due_at*1000).toLocaleString('vi-VN')}`));
  return card;
}

async function renderKoVocab() {
  page = 'vocab'; go('#/vocab');
  const view = shell('Từ vựng TOPIK','Tra theo Hangul, romaja (hakgyo), Hán Hàn, Hán Việt hoặc nghĩa tiếng Việt.');
  const level = select(KO_LEVELS), search = el('input'); search.type = 'search'; search.placeholder = 'Hangul, romaja, Hán Việt, nghĩa'; search.autocomplete = 'off'; search.maxLength = 100; search.lang = 'ko';
  level.value = koVocab.level; search.value = koVocab.q;
  const filters = el('div',undefined,'zh-filters'); filters.append(field('Cấp TOPIK',level),field('Tìm từ',search));
  const status = el('p',undefined,'muted'), list = el('div',undefined,'grid zh-grid'), pager = el('div',undefined,'actions section-header');
  status.setAttribute('role','status');
  view.append(filters,ko.preview(search),ko.keyboard(search),status,list,pager);
  let seq = 0, timer = 0;
  async function load() {
    const mine = ++seq, params = new URLSearchParams({limit:String(KO_PAGE),offset:String(koVocab.offset)});
    if (koVocab.level) params.set('level',koVocab.level);
    if (koVocab.q) params.set('q',koVocab.q);
    const data = await api(`/ko/words?${params}`); if (mine !== seq || !view.isConnected) return;
    status.textContent = `${data.total.toLocaleString('vi-VN')} từ · Trang ${Math.floor(koVocab.offset / KO_PAGE) + 1}`;
    list.replaceChildren(...data.words.map(koWordCard));
    if (!data.words.length) list.append(el('p','Không có từ phù hợp.','empty'));
    pager.replaceChildren();
    if (koVocab.offset > 0) pager.append(button('← Trang trước',() => { koVocab.offset = Math.max(0,koVocab.offset - KO_PAGE); return load(); },true));
    if (koVocab.offset + KO_PAGE < data.total) pager.append(button('Trang sau →',() => { koVocab.offset += KO_PAGE; return load(); },true));
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(() => { koVocab.q = search.value.trim(); koVocab.offset = 0; load().catch(showError); },300); };
  cleanups.push(() => clearTimeout(timer));
  search.addEventListener('input',event => { if (!event.isComposing) schedule(); });
  search.addEventListener('compositionend',schedule);
  level.addEventListener('change',() => { koVocab.level = level.value; koVocab.offset = 0; load().catch(showError); });
  await load();
}

const HANGUL_TABS = [['table','Bảng chữ'],['build','Ghép âm tiết'],['batchim','받침'],['drill','Luyện']];
const HANGUL_GROUPS = [['vowel','Nguyên âm cơ bản'],['basic','Phụ âm cơ bản'],['aspirated','Phụ âm bật hơi'],['tense','Phụ âm căng'],['compound_vowel','Nguyên âm ghép'],['double_final','겹받침 (phụ âm cuối kép)']];
const HANGUL_MODES = [['read','Đọc chữ'],['listen','Nghe & chọn'],['triplet','Bộ ba 가·까·카'],['build','Nghe & ghép'],['batchim','받침'],['write','Viết nét']];
const HANGUL_SETS = [['basic','Cơ bản'],['triplet','Căng / bật hơi'],['compound','Nguyên âm ghép'],['batchim','7 받침'],['double','겹받침'],['all','Tất cả']];
const HANGUL_FOCUS = [['mixed','Theo lỗi sai'],['laryngeal','Âm căng / bật hơi'],['batchim','받침'],['vowel','Nguyên âm']];
const hangulState = {tab:'table',mode:'read',set:'basic',focus:'mixed'};
const KO_DOUBLE = {ㄳ:'ㄱㅅ',ㄵ:'ㄴㅈ',ㄶ:'ㄴㅎ',ㄺ:'ㄹㄱ',ㄻ:'ㄹㅁ',ㄼ:'ㄹㅂ',ㄽ:'ㄹㅅ',ㄾ:'ㄹㅌ',ㄿ:'ㄹㅍ',ㅀ:'ㄹㅎ',ㅄ:'ㅂㅅ'};

// Stroke board for one letter or syllable; 겹받침 have no glyph data, so their two letters get a board each.
function koWriter(ch) {
  const box = el('div',undefined,'stack ko-writer'), strokes = globalThis.EnglishPathCjk.strokes;
  if (!KO_DOUBLE[ch]) { box.append(strokes.writerPanel('ko',ch).el); return box; }
  const row = el('div',undefined,'actions');
  for (const part of KO_DOUBLE[ch]) { const toggle = writeToggle('ko',part,`Tập viết ${part}`); toggle.lang = 'ko'; row.append(toggle); }
  box.append(row);
  return box;
}

async function renderHangul() {
  page = 'hangul'; go('#/hangul');
  const view = shell('Hangul','Bảng chữ cái, ghép âm tiết, phụ âm cuối 받침 và luyện nhận mặt chữ.');
  const table = await api('/ko/hangul'); if (!view.isConnected) return;
  const tabs = el('div',undefined,'actions zh-modes'), body = el('div',undefined,'stack ko-hangul'); tabs.setAttribute('role','group'); tabs.setAttribute('aria-label','Phần học Hangul');
  const nodes = HANGUL_TABS.map(([id,label]) => { const node = button(label,() => { hangulState.tab = id; return draw(); },true); node.dataset.tab = id; if (id === 'batchim') node.lang = 'ko'; return node; });
  tabs.append(...nodes); view.append(tabs,body);
  let epoch = 0;
  cleanups.push(() => { epoch++; });
  async function draw() {
    const mine = ++epoch; stopAudio();
    for (const node of nodes) node.setAttribute('aria-pressed',String(node.dataset.tab === hangulState.tab));
    body.replaceChildren();
    const live = () => mine === epoch && view.isConnected;
    const renderTab = {
      table: () => koTableTab(body, table),
      build: () => koBuildTab(body, live),
      batchim: () => koBatchimTab(body, table, live),
      drill: () => koDrillTab(body, live),
    }[hangulState.tab];
    await renderTab();
  }
  await draw();
}

function koTableTab(body, table) {
  const detail = el('section',undefined,'card stack ko-jamo-detail'); detail.hidden = true;
  function open(j) {
    detail.hidden = false;
    const sounds = [j.rr.initial && `đầu âm tiết: ${j.rr.initial}`,j.rr.final && `cuối âm tiết: ${j.rr.final}`].filter(Boolean).join(' · ');
    const example = el('div',undefined,'actions'); example.append(koPlay(`🔊 ${j.example.syllable}`,j.example.syllable),koPlay(`🔊 ${j.example.word}`,j.example.word),koPlay(`🔊 ${j.name}`,j.name));
    for (const node of example.children) node.lang = 'ko';
    detail.replaceChildren(koText('div',j.jamo,'kanji-card'),koText('h3',j.name),el('p',sounds || 'Không đứng một mình ở đầu âm tiết.'),example);
    if (j.look_alike.length) detail.append(koText('p',`Dễ nhầm với: ${j.look_alike.join(' ')}`,'vocab-note'));
    detail.append(koWriter(j.jamo));
    detail.scrollIntoView({block:'nearest'});
  }
  body.append(el('p','Bấm một chữ để nghe, xem cách đọc và tập viết.','muted'),detail);
  for (const [group,title] of HANGUL_GROUPS) {
    const rows = table.filter(j => j.group === group); if (!rows.length) continue;
    const box = el('section',undefined,'card stack'), grid = el('div',undefined,'ko-jamo-grid'); box.dataset.group = group;
    for (const j of rows) {
      const node = el('button',undefined,'ko-jamo'); node.type = 'button'; node.dataset.jamo = j.jamo;
      node.append(koText('span',j.jamo,'ko-jamo-char'),el('small',j.rr.initial || j.rr.final || '∅'));
      node.addEventListener('click',() => { open(j); void speak([{text:j.example.syllable}]); });
      grid.append(node);
    }
    box.append(koText('h2',title),grid); body.append(box);
  }
}

function koBuildTab(body, live) {
  const pick = (list,empty) => select([...(empty ? [['',empty]] : []),...list.map(c => [c,c])]);
  const lead = pick(ko.LEADS), vowel = pick(ko.VOWELS), tail = pick(ko.TAILS,'(không)');
  for (const node of [lead,vowel,tail]) node.lang = 'ko';
  const selects = el('div',undefined,'ko-build'); selects.append(field('Phụ âm đầu',lead),field('Nguyên âm',vowel),field('Phụ âm cuối',tail));
  const input = el('input'); input.type = 'text'; input.lang = 'ko'; input.autocomplete = 'off'; input.maxLength = 40; input.spellcheck = false; input.setAttribute('autocapitalize','off'); input.placeholder = 'han hoặc 한';
  const result = el('section',undefined,'card stack ko-syllable');
  let shown = '';
  async function show(ch) {
    if (ch === shown) return; shown = ch;
    const info = el('p',undefined,'muted');
    result.replaceChildren(koText('div',ch,'kanji-card'),info,koPlay('🔊 Nghe',ch),koWriter(ch));
    try { const d = await api(`/ko/pron?text=${encodeURIComponent(ch)}`); if (live() && shown === ch) { info.textContent = `[${d.pron}] · ${d.rr}`; info.lang = 'ko'; } } catch (error) { info.textContent = error.message; }
  }
  const fromSelects = () => show(ko.compose(lead.value,vowel.value,tail.value || null));
  for (const node of [lead,vowel,tail]) node.addEventListener('change',fromSelects);
  input.addEventListener('input',() => {
    const last = [...(ko.toHangul(input.value) || input.value)].filter(c => ko.decompose(c)).pop(), parts = last && ko.decompose(last);
    if (!parts) return;
    lead.value = parts.lead; vowel.value = parts.vowel; tail.value = parts.tail || ''; void show(last);
  });
  lead.value = 'ㅎ'; vowel.value = 'ㅏ'; tail.value = 'ㄴ';
  body.append(el('p','Chọn từng phần, hoặc gõ Hangul / romaja để xem âm tiết và thứ tự nét.','muted'),selects,field('Hoặc gõ',input),ko.preview(input),ko.keyboard(input),result);
  return fromSelects();
}

const KO_LIAISON = ['음악','한국어','옷이','값이','읽어요'];
async function koBatchimTab(body, table, live) {
  const reps = el('section',undefined,'card stack'); reps.append(el('h2','7 âm cuối đại diện'),el('p','Ở cuối âm tiết, mọi phụ âm chỉ đọc thành một trong 7 âm này.','muted'));
  for (const rep of 'ㄱㄴㄷㄹㅁㅂㅇ') {
    const letters = table.filter(j => j.rep_final === rep && j.group !== 'double_final'), own = letters.find(j => j.jamo === rep);
    const row = el('div',undefined,'ko-rep'); row.dataset.rep = rep;
    row.append(koText('strong',rep),koText('span',`${letters.map(j => j.jamo).join(' ')} → [${rep}] ${own?.rr.final || ''}`));
    reps.append(row);
  }
  const doubles = el('section',undefined,'card stack'), grid = el('div',undefined,'ko-jamo-grid'); doubles.append(koText('h2','겹받침'),el('p','Phụ âm cuối kép chỉ đọc một âm khi đứng cuối; bấm để nghe ví dụ.','muted'),grid);
  for (const j of table.filter(j => j.group === 'double_final')) {
    const node = el('button',undefined,'ko-jamo'); node.type = 'button'; node.append(koText('span',j.jamo,'ko-jamo-char'),koText('small',`[${j.rep_final}] ${j.example.word}`));
    node.addEventListener('click',() => { void speak([{text:j.example.word}]); }); grid.append(node);
  }
  const liaison = el('section',undefined,'card stack'); liaison.append(el('h2','Nối âm (연음)'),el('p','받침 đứng trước ㅇ được đọc sang âm tiết sau.','muted'));
  body.append(reps,doubles,liaison);
  const rows = await Promise.all(KO_LIAISON.map(word => api(`/ko/pron?text=${encodeURIComponent(word)}`))); if (!live()) return;
  for (const d of rows) { const row = el('div',undefined,'ko-example'); row.append(koText('p',`${d.text} → [${d.pron}]`),koPlay('🔊',d.text)); liaison.append(row); }
}

function koDrillTab(body, live) {
  const modes = el('div',undefined,'actions zh-modes'); modes.setAttribute('role','group'); modes.setAttribute('aria-label','Chế độ luyện Hangul');
  const modeNodes = HANGUL_MODES.map(([id,label]) => { const node = button(label,() => { hangulState.mode = id; return start(); },true); node.dataset.mode = id; node.lang = ko.hasHangul(label) ? 'ko' : 'vi'; return node; });
  modes.append(...modeNodes);
  const set = select(HANGUL_SETS), focus = select(HANGUL_FOCUS), filters = el('div',undefined,'zh-filters ko-drill-filters');
  set.value = hangulState.set; focus.value = hangulState.focus;
  set.addEventListener('change',() => { hangulState.set = set.value; start().catch(showError); });
  focus.addEventListener('change',() => { hangulState.focus = focus.value; start().catch(showError); });
  filters.append(field('Nhóm chữ',set),field('Trọng tâm',focus));
  const gate = el('div'), drill = el('section',undefined,'card stack zh-drill');
  body.append(gate,modes,filters,drill);
  const drawGate = data => gate.replaceChildren(gateBanner('hangul',[],data));
  let round = 0, data = null, index = 0, right = 0;
  async function start() {
    const mine = ++round; stopAudio();
    for (const node of modeNodes) node.setAttribute('aria-pressed',String(node.dataset.mode === hangulState.mode));
    drill.replaceChildren(el('p','Đang tải…','muted'));
    const next = await api(`/ko/drill?mode=${hangulState.mode}&set=${hangulState.set}&focus=${hangulState.focus}`); if (mine !== round || !live()) return;
    data = next; index = 0; right = 0; drawGate(data.gate); question();
  }
  function question() {
    stopAudio();
    const q = data.questions[index];
    if (!q) {
      const done = el('h3',`Hoàn thành: đúng ${right}/${data.questions.length}`), again = button('Lượt mới',start); done.tabIndex = -1;
      drill.replaceChildren(done,again); again.focus(); return;
    }
    const controls = el('div',undefined,'stack'), feedback = el('div',undefined,'stack'); feedback.setAttribute('role','status');
    const progress = el('progress'); progress.max = data.questions.length; progress.value = index; progress.setAttribute('aria-label','Tiến độ lượt luyện');
    let answered = false;
    async function submit(payload) {
      if (answered) return; answered = true;
      const mine = round;
      let r; try { r = await api('/ko/drill/answer','POST',{mode:q.mode,item:q.item,...payload}); } catch (error) { answered = false; throw error; }
      if (mine !== round || !live()) return;
      if (r.correct) right++;
      progress.value = index + 1; drawGate(r.gate);
      controls.querySelectorAll('button').forEach(b => { if (!b.closest('.sw-panel')) { b.dataset.keepDisabled = 'true'; b.disabled = true; } });
      const nextBtn = button('Câu tiếp theo',() => { index++; question(); });
      feedback.replaceChildren(el('h3',r.correct ? '✓ Chính xác' : '✕ Chưa đúng'),el('p',r.feedback.note_vi),nextBtn);
      if (q.audio_text) feedback.append(koText('p',q.item,'zh-prompt'));
      experience?.animate(feedback,r.correct ? 'correct' : 'wrong'); nextBtn.focus();
    }
    drill.replaceChildren(progress,el('p',`Câu ${index + 1}/${data.questions.length}`,'eyebrow'));
    const prompt = koText(ko.hasHangul(q.prompt) ? 'h2' : 'h3',q.prompt,ko.hasHangul(q.prompt) ? 'zh-prompt' : undefined);
    drill.append(prompt);
    const listen = q.audio_text ? kbPlayButton('▶ Nghe lại',() => speak([{text:q.audio_text}])) : null;
    if (listen) drill.append(listen);
    if (q.mode === 'write') {
      const skip = button('Bỏ qua chữ này',() => { index++; question(); },true);
      const panel = globalThis.EnglishPathCjk.strokes.writerPanel('ko',q.item,{modes:['quiz'],onDone:({mistakes}) => { skip.remove(); submit({mistakes}).catch(showError); }});
      controls.append(el('p','Viết chữ có tên trên theo đúng thứ tự nét.','muted'),panel.el,skip);
    } else if (q.mode === 'build') {
      const chosen = {}, out = koText('p','?','zh-prompt ko-built'), check = button('Kiểm tra',() => submit({answered:out.textContent}));
      check.disabled = true;
      for (const [part,label] of [['lead','Phụ âm đầu'],['vowel','Nguyên âm'],['tail','Phụ âm cuối']]) {
        if (!q.tiles[part]) continue;
        const row = el('div',undefined,'actions ko-tiles'); row.dataset.part = part; row.setAttribute('role','group'); row.setAttribute('aria-label',label);
        for (const tile of q.tiles[part]) {
          const node = button(tile,() => {},true); node.lang = 'ko'; node.classList.add('zh-choice'); node.setAttribute('aria-pressed','false');
          node.addEventListener('click',() => {
            chosen[part] = tile; row.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',String(b === node)));
            const full = chosen.lead && chosen.vowel && (!q.tiles.tail || chosen.tail);
            out.textContent = chosen.lead && chosen.vowel ? ko.compose(chosen.lead,chosen.vowel,chosen.tail || null) : chosen.lead || chosen.vowel || chosen.tail;
            // button() re-enables itself after its own handler, so the check button is set here.
            check.disabled = !full;
          });
          row.append(node);
        }
        controls.append(row);
      }
      controls.append(out,check);
    } else {
      const choices = el('div',undefined,'zh-options'); choices.dataset.kbChoices = '';
      for (const option of q.options) {
        const node = button(option,() => submit({answered:option}),true); node.classList.add('zh-choice'); if (ko.hasHangul(option)) node.lang = 'ko';
        node.addEventListener('click',() => node.setAttribute('aria-pressed','true'));
        choices.append(node);
      }
      controls.append(choices);
    }
    drill.append(controls,feedback);
    if (q.audio_text && q.mode !== 'write') void speak([{text:q.audio_text}]);
  }
  return start();
}

// ---------------------------------------------------------------- Tone drill
function recognizeZh() {
  return new Promise((resolve,reject) => {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition, rec = new R();
    rec.lang = 'zh-CN'; rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = event => resolve(event.results[0][0].transcript);
    rec.onerror = event => reject(new Error(event.error === 'no-speech' ? 'Không nghe thấy giọng nói. Thử lại.' : event.error === 'not-allowed' ? 'Trình duyệt chưa được cấp quyền dùng micro.' : `Không nhận được giọng nói (${event.error}).`));
    rec.onend = () => reject(new Error('Không nhận được kết quả. Thử lại.'));
    rec.start();
  });
}
const comboLabel = combo => `${combo[0]} + ${combo[1] === '5' ? 'nhẹ' : combo[1]}`;

async function renderTones() {
  page = 'tones'; go('#/tones');
  const view = shell('Luyện thanh điệu','Hai âm tiết, 20 cặp thanh (thanh đầu 1–4, thanh sau 1–5; 5 là thanh nhẹ). Cặp bạn hay sai được ưu tiên.');
  const canSpeak = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  const modes = [['listen','Nghe & chọn thanh'],['type','Gõ pinyin'],...(canSpeak ? [['speak','Nói (zh-CN)']] : [])];
  if (!modes.some(([id]) => id === tonesMode)) tonesMode = 'listen';
  const tabs = el('div',undefined,'actions zh-modes'); tabs.setAttribute('role','group'); tabs.setAttribute('aria-label','Chế độ luyện thanh');
  const drill = el('section',undefined,'card stack zh-drill'), statsBox = el('section',undefined,'card stack zh-stats');
  const tabNodes = modes.map(([id,label]) => { const node = button(label,async () => { tonesMode = id; syncTabs(); await next(); },true); node.dataset.mode = id; return node; });
  const syncTabs = () => tabNodes.forEach(node => node.setAttribute('aria-pressed',String(node.dataset.mode === tonesMode)));
  tabs.append(...tabNodes); syncTabs();
  const toneGate = el('div'); toneGate.append(gateBanner('tones',[]));
  view.append(zhToolbar(),toneGate,tabs,drill,statsBox);
  cleanups.push(() => { toneKeys = null; });
  let epoch = 0;

  function drawStats(stats) {
    statsBox.replaceChildren(el('h2','Thống kê thanh điệu'),el('p',`${stats.total} lượt · đúng ${stats.correct} · đã luyện ${stats.covered}/20 cặp`,'muted'));
    const byCombo = new Map(stats.combos.map(c => [c.combo,c])), table = el('table',undefined,'zh-tone-table'), head = el('tr');
    table.append(el('caption','Đúng/tổng theo cặp thanh. Hàng: thanh âm tiết đầu; cột: thanh âm tiết sau. Bấm một ô để luyện cặp đó.'));
    head.append(el('th','đầu \\ sau'));
    for (let n = 1; n <= 5; n++) { const th = el('th',n === 5 ? 'nhẹ' : String(n)); th.scope = 'col'; head.append(th); }
    const thead = el('thead'); thead.append(head); table.append(thead);
    const body = el('tbody');
    for (let a = 1; a <= 4; a++) {
      const row = el('tr'), th = el('th',String(a)); th.scope = 'row'; row.append(th);
      for (let b = 1; b <= 5; b++) {
        const combo = `${a}${b}`, c = byCombo.get(combo) || {attempts:0,correct:0}, td = el('td'), rate = c.attempts ? c.correct / c.attempts : null;
        const cell = el('button',c.attempts ? `${c.correct}/${c.attempts}` : '–','zh-tone-cell'); cell.type = 'button';
        cell.dataset.combo = combo; cell.dataset.level = rate === null ? 'none' : rate >= .8 ? 'good' : rate >= .5 ? 'mid' : 'bad';
        cell.setAttribute('aria-label',`Thanh ${comboLabel(combo)}: ${c.attempts ? `đúng ${c.correct} trên ${c.attempts}` : 'chưa luyện'}. Bấm để luyện.`);
        cell.addEventListener('click',() => { next(combo).catch(showError); });
        td.append(cell); row.append(td);
      }
      body.append(row);
    }
    table.append(body); statsBox.append(table);
    statsBox.append(el('h3','Các cặp hay nhầm'));
    if (stats.confusions.length) { const ul = el('ul',undefined,'zh-confusions'); for (const x of stats.confusions) ul.append(el('li',`Cần thanh ${comboLabel(x.expected)} nhưng chọn ${x.answered.length === 2 ? comboLabel(x.answered) : x.answered} · ${x.count} lần`)); statsBox.append(ul); }
    else statsBox.append(el('p','Chưa có cặp nào hay nhầm.','muted'));
  }

  async function next(combo) {
    const mine = ++epoch; toneKeys = null; stopAudio();
    drill.replaceChildren(el('p','Đang tải…','muted'));
    const data = await api(`/zh/tones?mode=${tonesMode}${combo ? `&combo=${combo}` : ''}`); if (mine !== epoch || !view.isConnected) return;
    if (data.gate) toneGate.replaceChildren(gateBanner('tones',[],data.gate));
    drawStats(data.stats); drawDrill(data);
  }

  function drawDrill(d) {
    drill.replaceChildren();
    const controls = el('div',undefined,'stack'), feedback = el('div',undefined,'stack'); feedback.setAttribute('role','status');
    const term = (tag = 'h2') => { const h = el(tag,d.term,'zh-prompt'); h.lang = 'zh-CN'; return h; };
    let answered = false;
    async function submit(answer) {
      if (answered) return; answered = true; toneKeys = null;
      let result;
      try { result = await api('/zh/tones/answer','POST',{word_id:d.word_id,mode:d.mode,answer}); } catch (error) { answered = false; throw error; }
      if (!view.isConnected) return;
      controls.replaceChildren(); if (result.gate) toneGate.replaceChildren(gateBanner('tones',[],result.gate)); drawStats(result.stats);
      const w = result.word, nextBtn = button('Từ tiếp theo',() => next());
      const title = result.correct ? 'Chính xác' : result.feedback === 'wrong_tone' ? 'Sai thanh điệu' : 'Chưa đúng';
      const info = el('p',undefined,'zh-wordinfo'); info.lang = 'zh-CN'; info.textContent = `${w.term} · ${w.pinyin || ''}`;
      feedback.replaceChildren(el('h3',title),info,el('p',`Hán Việt: ${w.hanviet || '—'} · ${w.meaning_vi}`,'zh-hv'),el('p',`Cặp thanh đúng: ${comboLabel(result.expected)}${result.spoken ? ` (khi đọc biến điệu thành ${comboLabel(result.spoken)})` : ''}${result.correct ? '' : ` · bạn trả lời: ${result.answered.length === 2 ? comboLabel(result.answered) : result.answered}`}`));
      if (d.pair) { const pair = el('p',`Dễ nhầm với ${d.pair.word.term} (${d.pair.word.pinyin}) · thanh ${comboLabel(d.pair.combo)}`,'vocab-note'); feedback.append(pair); }
      feedback.append(nextBtn); experience?.animate(feedback,result.correct ? 'correct' : 'wrong'); nextBtn.focus();
    }
    drill.append(el('p',{listen:'Nghe từ hai âm tiết rồi chọn cặp thanh',type:'Gõ pinyin của từ (có thể gõ số thanh, vd ma3)',speak:'Đọc to từ này'}[d.mode],'eyebrow'));
    if (d.mode === 'listen') {
      const play = kbPlayButton('▶ Nghe lại',() => speak([{text:d.audio_text,pick:d.pick}])); drill.append(play);
      const hint = el('p','Bấm cặp thanh bên dưới hoặc nhấn hai phím 1–5 (5 là thanh nhẹ).','muted'), buffer = el('p',undefined,'zh-buffer'); buffer.setAttribute('aria-live','polite');
      for (const combo of d.options) { const node = button(comboLabel(combo),() => submit(combo),true); node.dataset.combo = combo; node.setAttribute('aria-label',`Thanh ${combo[0]} và thanh ${combo[1] === '5' ? 'nhẹ' : combo[1]}`); controls.append(node); }
      controls.classList.add('zh-options'); controls.before?.call; drill.append(hint,controls,buffer);
      let first = '';
      toneKeys = digit => {
        if (answered) return false;
        if (!first) { first = digit; buffer.textContent = `Thanh đầu: ${digit} · chọn thanh sau (1–5)`; return true; }
        const combo = first + digit; first = ''; buffer.textContent = ''; void submit(combo).catch(showError); return true;
      };
      void speak([{text:d.audio_text,pick:d.pick}]);
    } else if (d.mode === 'type') {
      drill.append(term(),el('p',d.meaning_vi,'muted'));
      const form = el('form',undefined,'stack'), input = el('input'), check = el('button','Kiểm tra','btn'), preview = el('small',undefined,'muted zh-preview'); check.type = 'submit';
      input.autocomplete = 'off'; input.required = true; input.maxLength = 100; input.lang = 'zh-CN'; input.spellcheck = false; input.setAttribute('autocapitalize','off'); input.placeholder = 'vd: ni3hao3 hoặc nǐhǎo';
      input.addEventListener('keydown',event => { if (event.key === 'Enter' && zh.composing(event)) event.preventDefault(); });
      input.addEventListener('input',() => { const marked = zh.numberedToMarks(input.value); preview.textContent = marked !== input.value ? `→ ${marked}` : ''; });
      form.append(field('Pinyin',input),preview,check);
      form.addEventListener('submit',event => { event.preventDefault(); check.disabled = true; submit(input.value).catch(error => { check.disabled = false; showError(error); }); });
      controls.append(form); drill.append(controls); setTimeout(() => input.focus(),0);
    } else {
      drill.append(term(),el('p',d.meaning_vi,'muted'),el('small','Nhận giọng nói dùng dịch vụ của trình duyệt (Chrome/Edge): âm thanh được gửi tới nhà cung cấp của trình duyệt.','muted'));
      const say = button('🎤 Bắt đầu nói',async () => { say.textContent = '… Đang nghe'; try { const text = await recognizeZh(); await submit(text); } finally { say.textContent = '🎤 Bắt đầu nói'; } });
      controls.append(say); drill.append(controls);
    }
    drill.append(feedback);
  }
  await next();
}

// Roadmap sessions open the vocabulary course pages with params.mode: learn (next lesson with new words), review or tones.
async function runCourseAction(params) {
  if (params.mode === 'tones') return navigate('tones');
  if (params.mode === 'review') return startCourseSession('review');
  if (params.mode === 'learn') {
    // The roadmap's word quota counts its recommended courses (course_ids), so they go first.
    const preferred = params.course_ids || [];
    const rank = row => { const i = preferred.indexOf(row.course.id); return i < 0 ? preferred.length : i; };
    for (const row of (await api('/courses')).courses.sort((a,b) => rank(a) - rank(b))) {
      if (params.course_id && row.course.id !== params.course_id) continue;
      const lesson = (await api(`/courses/${encodeURIComponent(row.course.id)}`)).lessons.find(r => r.learned < r.words);
      if (lesson) return startCourseSession('learn',lesson.lesson.id);
    }
    showError(new Error(params.course_id ? 'Đã học hết chữ Hán viết tay trong khóa này (hoặc khóa chưa được mở).' : 'Đã học hết từ mới trong các khóa hiện có.'));
  }
  return renderCourses();
}

// ---------------------------------------------------------------- YouTube
function ytTime(seconds) {
  const n = Math.max(0,Math.floor(seconds));
  return n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor(n % 3600 / 60)).padStart(2,'0')}:${String(n % 60).padStart(2,'0')}` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2,'0')}`;
}

// The server reads YouTube's search page and captions; the browser only loads thumbnails and the embedded player iframe.
let ytSearch = {q:'',results:null}, ytSearchSeq = 0;
const YT_SUGGESTIONS = ['TED-Ed','BBC Learning English','IELTS speaking','TOEIC listening','English conversation'];
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function ytCard(video, onOpen, onDelete) {
  const card = el('article',undefined,'yt-card');
  const open = el('button',undefined,'yt-open'); open.type = 'button';
  open.setAttribute('aria-label',`Mở video ${video.title}`);
  const thumb = el('div',undefined,'yt-thumb');
  if (YT_ID.test(video.video_id)) {
    const image = el('img'); image.src = `https://i.ytimg.com/vi/${video.video_id}/mqdefault.jpg`; image.alt = ''; image.loading = 'lazy';
    thumb.append(image);
  }
  if (video.duration) thumb.append(el('span',video.duration,'yt-duration'));
  const meta = [video.views,video.published].filter(Boolean).join(' · ');
  open.append(thumb,el('span',video.title,'yt-title'),el('span',video.channel || '','yt-channel'),el('span',meta,'yt-meta'));
  open.addEventListener('click',() => { void onOpen(card).catch(showError); });
  card.append(open);
  if (onDelete) card.append(button('Xóa',onDelete,true));
  return card;
}

async function renderYoutube() {
  page = 'youtube'; go('#/youtube');
  const view = shell('Học qua YouTube','Tìm video có phụ đề rồi luyện Nghe, Đọc, Nói, Dịch, Viết trên cùng một nội dung.');
  view.append(extendTabs('youtube'));
  const form = el('form',undefined,'yt-search'); form.setAttribute('role','search');
  const query = el('input'); query.type = 'search'; query.maxLength = 100; query.value = ytSearch.q; query.placeholder = 'Tìm video tiếng Anh: TED-Ed, IELTS speaking…';
  const submit = el('button','Tìm','btn'); submit.type = 'submit';
  const label = field('Tìm video YouTube',query);
  form.append(label,submit);
  const chips = el('div',undefined,'actions yt-chips');
  const manual = el('details',undefined,'card yt-manual'), status = el('p',undefined,'muted'), results = el('div');
  status.setAttribute('role','status');
  let mine;
  async function search(text) {
    text = text.trim(); if (!text) return;
    query.value = text; const mineSeq = ++ytSearchSeq; status.textContent = 'Đang tìm video…';
    try {
      const data = await api(`/youtube/search?q=${encodeURIComponent(text)}`);
      if (!view.isConnected || mineSeq !== ytSearchSeq) return;
      ytSearch = {q:text,results:data.results}; status.textContent = ''; showResults();
    } catch (error) { if (view.isConnected && mineSeq === ytSearchSeq) { status.textContent = ''; showError(error); } }
  }
  form.addEventListener('submit',event => { event.preventDefault(); void search(query.value); });
  for (const text of YT_SUGGESTIONS) chips.append(button(text,() => search(text),true));
  function openManual(prefill = {}) {
    manual.replaceChildren(el('summary','Dán link/phụ đề thủ công'));
    const paste = el('form',undefined,'stack');
    const url = el('input'); url.type = 'url'; url.placeholder = 'https://www.youtube.com/watch?v=…'; url.required = true; url.value = prefill.url || '';
    const title = el('input'); title.maxLength = 120; title.value = prefill.title || '';
    const transcript = el('textarea'); transcript.rows = 8; transcript.required = true; transcript.placeholder = '0:05\nHello everyone…\n0:09\nToday we will…';
    const translation = el('textarea'); translation.rows = 5; translation.placeholder = 'Tùy chọn: phụ đề tiếng Việt cùng định dạng, dùng làm bản dịch tham chiếu';
    const add = el('button','Thêm video','btn'); add.type = 'submit';
    paste.append(el('p','Mở video trên YouTube, bấm "…Thêm" dưới video rồi chọn "Hiện bản chép lời". Chọn toàn bộ bản chép lời, copy và dán vào ô bên dưới. File SRT hoặc WebVTT cũng được.','muted'),field('Link YouTube',url),field('Tiêu đề (tùy chọn)',title),field('Phụ đề tiếng Anh (có mốc giờ)',transcript),field('Phụ đề tiếng Việt (tùy chọn)',translation),add);
    paste.addEventListener('submit',async event => {
      event.preventDefault(); add.disabled = true;
      try {
        const saved = await api('/youtube/videos','POST',{url:url.value,title:title.value,transcript:transcript.value,translation:translation.value || null});
        if (view.isConnected) await openYoutube(saved.id);
      } catch (error) { showError(error); }
      finally { add.disabled = false; }
    });
    manual.append(paste); manual.open = true;
  }
  manual.append(el('summary','Dán link/phụ đề thủ công'));
  manual.addEventListener('toggle',() => { if (manual.open && manual.children.length < 2) openManual(); });
  async function importVideo(video) {
    status.textContent = 'Đang tải phụ đề…';
    try {
      const saved = await api('/youtube/import','POST',{video_id:video.video_id,title:video.title});
      if (view.isConnected) await openYoutube(saved.id);
    } catch (error) {
      if (!view.isConnected) return;
      if (error.status === 422) {
        status.textContent = `${error.message} Dán phụ đề vào form bên dưới.`;
        openManual({url:`https://www.youtube.com/watch?v=${video.video_id}`,title:video.title});
        manual.scrollIntoView?.({block:'center'});
      } else { status.textContent = ''; showError(error); }
    }
  }
  function showResults() {
    results.replaceChildren();
    if (ytSearch.results) {
      const back = button('← Video của tôi',async () => { ytSearch = {q:'',results:null}; await renderYoutube(); },true);
      results.append(el('h2',`Kết quả cho “${ytSearch.q}”`),back);
      const grid = el('div',undefined,'yt-grid');
      for (const video of ytSearch.results) grid.append(ytCard(video,() => importVideo(video)));
      results.append(grid);
      if (!ytSearch.results.length) results.append(el('p','Không tìm thấy video có phụ đề. Thử từ khóa khác.','empty'));
    } else if (mine) {
      results.append(el('h2','Video của tôi'));
      const grid = el('div',undefined,'yt-grid');
      for (const video of mine) {
        const c = video.attempts;
        const card = ytCard(video,() => openYoutube(video.id),async () => {
          if (!confirm('Xóa video này và các lượt làm bài?')) return;
          await api(`/youtube/videos/${video.id}`,'DELETE');
          if (view.isConnected) await renderYoutube();
        });
        card.querySelector('.yt-meta').textContent = `${video.line_count} câu · nghe ${c.listen}, nói ${c.speak}, đọc ${c.read}, viết ${c.write}, dịch ${c.translate}`;
        grid.append(card);
      }
      results.append(grid);
      if (!mine.length) results.append(el('p','Chưa có video nào. Tìm một video ở trên hoặc dán link thủ công.','empty'));
    }
  }
  view.append(form,chips,status,manual,results);
  if (ytSearch.results) showResults();
  else {
    const data = await api('/youtube/videos');
    if (!view.isConnected) return;
    mine = data.videos; showResults();
  }
}

// In the order one sentence is practised; writing uses the whole video, so it closes the round.
const YT_SKILLS = [['listen','Nghe','Nghe khi chưa thấy chữ rồi gõ lại câu.'],['read','Đọc','Xem lại câu, điền từ còn thiếu và tra từ.'],['speak','Nói','Nói theo người trong video rồi đối chiếu.'],['translate','Dịch','Dịch câu sang tiếng Việt để chắc nghĩa.'],['write','Viết','Cuối lượt: tóm tắt hoặc nêu ý kiến về video.']];
const YT_NAME = Object.fromEntries(YT_SKILLS.map(([key,label]) => [key,label]));
const ytPrefsKey = () => `ep:yt:skills:${user?.id ?? 0}`;
function ytPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(ytPrefsKey()) || 'null');
    const skills = YT_SKILLS.map(s => s[0]).filter(key => saved?.skills?.includes(key));
    if (skills.length) return {skills,count:[5,10,20].includes(saved.count) ? saved.count : 5};
  } catch { /* storage blocked: the default mix stays */ }
  return {skills:['listen','read','speak'],count:5};
}

async function openYoutube(id) {
  page = 'youtube'; go(`#/youtube/${slug(id)}`);
  const video = await api(`/youtube/videos/${id}`);
  const view = shell(video.title,'Kết hợp nhiều kỹ năng trên cùng một câu, hoặc chỉ chọn một kỹ năng.');
  if (!view.isConnected) return;
  const segs = video.segments, prefs = ytPrefs();
  // A round is a queue of steps {index,mode}; every way of moving around only changes the queue or the position in it.
  let queue = [], pos = 0, current = 0, stopTimer, tabDraft, playing = false, rate = 1;
  const scores = new Map(), missed = new Map();
  // The recorder and countdown of a step must stop when the step is left, not when the page is.
  let stepCleanups = [];
  const leaveStep = () => { pause(); tabDraft?.dispose(); tabDraft = null; for (const run of stepCleanups.splice(0)) run(); };
  cleanups.push(() => leaveStep());
  const frame = el('iframe',undefined,'yt-player');
  frame.title = 'Video YouTube';
  frame.setAttribute('referrerpolicy','strict-origin-when-cross-origin');
  // Without autoplay the browser ignores "Phát câu" until the learner has clicked inside the player once.
  frame.setAttribute('allow','autoplay; encrypted-media; picture-in-picture');
  frame.allowFullscreen = true;
  frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.video_id)}?enablejsapi=1&rel=0`;
  const post = message => { try { frame.contentWindow?.postMessage(JSON.stringify(message),'https://www.youtube-nocookie.com'); } catch { /* player not ready */ } };
  const command = (func,args = []) => post(func === 'listening' ? {event:'listening',id:1,channel:'widget'} : {event:'command',func,args});
  // The embed only reports currentTime/playerState after a "listening" handshake; the stop timer is
  // re-anchored to the real position once playback starts, so seek/buffer delay and playback rate do not skew it.
  let activeLine, awaitStart = false, ytSeen = false;
  const pause = () => { clearTimeout(stopTimer); playing = false; awaitStart = false; command('pauseVideo'); };
  const stopAfter = seconds => { clearTimeout(stopTimer); stopTimer = setTimeout(pause,Math.max(.3,seconds) * 1000); };
  // YouTube's own captions would give the dictation away. The module loads with the video, so this is repeated once it plays.
  const hideCaptions = () => { if (queue[pos]?.mode === 'listen') command('unloadModule',['captions']); };
  function playSeg(index = current) {
    const seg = segs[index]; activeLine = seg;
    command('seekTo',[seg.start,true]); command('playVideo');
    hideCaptions(); playing = true; awaitStart = true;
    stopAfter(Math.max(1,seg.end - seg.start) / rate);
  }
  const onYtMessage = event => {
    if (event.source !== frame.contentWindow || event.origin !== 'https://www.youtube-nocookie.com') return;
    let data; try { data = JSON.parse(event.data); } catch { return; }
    ytSeen = true;
    const info = data?.info;
    if (awaitStart && activeLine && info?.playerState === 1 && typeof info.currentTime === 'number') {
      awaitStart = false; hideCaptions(); stopAfter((activeLine.end - info.currentTime) / rate);
    }
  };
  window.addEventListener('message',onYtMessage);
  const listenTimer = setInterval(() => { if (ytSeen) clearInterval(listenTimer); else command('listening'); },500);
  cleanups.push(() => { clearTimeout(stopTimer); clearInterval(listenTimer); window.removeEventListener('message',onYtMessage); });
  const RATES = [.5,.75,1,1.25,1.5], speed = select(RATES.map(r => [String(r),`${r}×`])); speed.value = '1';
  const applyRate = value => { rate = value; speed.value = String(value); command('setPlaybackRate',[value]); };
  speed.addEventListener('change',() => applyRate(Number(speed.value)));
  const setRate = step => { applyRate(RATES[Math.min(RATES.length - 1,Math.max(0,RATES.indexOf(rate) + step))]); platform?.say(`Tốc độ ${rate}×`); };
  cleanups.push(platform?.keys.register([
    {keys:['Space'],help:['Video','Space','Phát / dừng video'],run:() => { if (playing) pause(); else { command('playVideo'); playing = true; } }},
    {keys:['r'],help:['Video','R','Nghe lại câu'],run:() => playSeg()},
    {keys:[','],help:['Video',',','Câu trước'],run:() => jump(current - 1)},
    {keys:['.'],help:['Video','.','Câu sau'],run:() => jump(current + 1)},
    {keys:['['],help:['Video','[','Chậm hơn'],run:() => setRate(-1)},
    {keys:[']'],help:['Video',']','Nhanh hơn'],run:() => setRate(1)},
  ]) || (() => {}));

  const options = () => segs.map((seg,index) => [String(index),`Câu ${index + 1} · ${ytTime(seg.start)}`]);
  const picker = select(options()), panel = el('section',undefined,'card stack yt-panel'), tabs = el('div',undefined,'yt-tabs');
  tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','Các kỹ năng của câu này');
  const nav = el('div',undefined,'yt-nav');
  nav.append(button('← Câu trước',() => jump(current - 1),true),button('▶ Phát câu',() => playSeg()),button('Câu sau →',() => jump(current + 1),true),field('Chọn câu',picker),field('Tốc độ',speed));
  picker.addEventListener('change',() => jump(Number(picker.value)));
  const heading = el('h2'), bar = el('progress'), body = el('div',undefined,'stack'), next = button('',() => step(pos + 1));
  bar.setAttribute('aria-label','Tiến độ lượt học'); next.classList.add('yt-next');
  const head = el('div',undefined,'yt-head'); head.append(heading,button('Đổi kỹ năng',() => showSetup(),true));
  panel.append(head,bar,tabs,body,next);

  // ---- The round
  const chosen = () => prefs.skills, perSentence = () => chosen().filter(key => key !== 'write');
  function modesOf(index) {
    // A sentence without content words has nothing to blank out; skip reading unless it is all the learner asked for.
    const modes = perSentence().filter(key => key !== 'read' || segs[index].cloze);
    return modes.length ? modes : perSentence();
  }
  function start(from) {
    queue = [];
    if (perSentence().length) for (let index = from; index < Math.min(segs.length,from + prefs.count); index++) for (const mode of modesOf(index)) queue.push({index,mode});
    if (chosen().includes('write')) queue.push({index:queue.at(-1)?.index ?? from,mode:'write'});
    setup.hidden = true; panel.hidden = nav.hidden = false; step(0);
  }
  function jump(index) {
    if (!queue.length) return;
    index = Math.min(Math.max(0,index),segs.length - 1);
    const at = queue.findIndex(item => item.index === index && item.mode !== 'write');
    if (at >= 0) step(at); else if (perSentence().length) start(index);
  }
  function step(at) {
    if (at >= queue.length) return showSummary();
    pos = at; const {index,mode} = queue[pos];
    current = index; picker.value = String(index);
    const sentences = [...new Set(queue.filter(item => item.mode !== 'write').map(item => item.index))];
    heading.textContent = mode === 'write' ? 'Viết về video' : `Câu ${sentences.indexOf(index) + 1}/${sentences.length}`;
    bar.hidden = tabs.hidden = queue.length < 2; bar.max = queue.length; bar.value = pos;
    tabs.replaceChildren();
    queue.forEach((item,n) => {
      if (item.index !== index && item.mode !== 'write') return;
      const node = button(YT_NAME[item.mode],() => step(n),true); node.setAttribute('role','tab');
      node.classList.add('small'); node.classList.toggle('done',scores.has(`${item.index}:${item.mode}`));
      node.setAttribute('aria-selected',String(n === pos)); tabs.append(node);
    });
    leaveStep(); body.replaceChildren(); next.hidden = false; labelNext(false);
    const mark = cleanups.length;
    ({listen:buildListen,speak:buildSpeak,translate:buildTranslate,read:buildRead,write:buildWrite})[mode]();
    stepCleanups = cleanups.splice(mark);
    tabDraft = platform?.drafts.bind(body,`yt:${id}:${mode}:${mode === 'write' ? 0 : segs[index].line_index}`);
    transcript.hidden = mode !== 'read' && mode !== 'write'; markTranscript();
    if (mode === 'listen') playSeg();
    panel.scrollIntoView?.({block:'nearest'});
  }
  function labelNext(done) {
    const after = queue[pos + 1];
    const to = !after ? 'Xem kết quả' : after.mode === 'write' || after.index === current ? `Tiếp: ${YT_NAME[after.mode]} →` : 'Câu tiếp theo →';
    next.textContent = done ? to : after ? 'Bỏ qua bước này →' : 'Kết thúc lượt'; next.className = `btn yt-next${done ? '' : ' secondary'}`;
  }
  // Sends the answer; null when the learner has moved on before the reply.
  async function check(input) {
    const item = queue[pos], seg = segs[item.index];
    const data = await api(`/youtube/videos/${id}/check`,'POST',{line_index:seg.line_index,line_count:seg.line_count,mode:item.mode,input});
    return view.isConnected && queue[pos] === item && !panel.hidden ? data : null;
  }
  function record(score = null) {
    const {index,mode} = queue[pos]; scores.set(`${index}:${mode}`,score);
    if (mode !== 'write' && !segs[index].done.includes(mode)) segs[index].done.push(mode);
    tabs.querySelector('[aria-selected=true]')?.classList.add('done'); labelNext(true);
  }
  const diffScore = data => {
    const words = data.result.diff.filter(part => part.category !== 'correct' && part.expected).map(part => part.expected);
    if (queue[pos].mode === 'listen') missed.set(current,words);
    record(data.result.accuracy); return renderDiff(data.result);
  };
  // Beside the exercise on a phone, where the player has scrolled away.
  const replay = () => { const node = button('▶ Phát câu',() => playSeg(),true); node.classList.add('yt-replay'); return node; };
  // What the ear missed comes back in the next skills of the same sentence.
  function missedNote() {
    const words = missed.get(current);
    if (words?.length) body.append(el('p',`Bạn vừa nghe sót: ${[...new Set(words)].join(', ')}. Để ý những từ này.`,'yt-missed'));
  }

  function buildListen() {
    const text = el('textarea'), result = el('div'); text.rows = 3; text.maxLength = 2000;
    body.append(el('p','Nghe câu, chưa xem phụ đề, rồi gõ lại đúng những gì bạn nghe được. Nghe lại bao nhiêu lần cũng được.'),replay(),field('Câu bạn nghe được',text),button('Đối chiếu',async () => {
      const data = await check(text.value); if (data) result.replaceChildren(diffScore(data));
    }),result);
  }
  function buildSpeak() {
    const seg = segs[current], said = el('textarea'), duration = el('input'), result = el('div');
    said.rows = 2; said.maxLength = 2000; duration.type = 'number';
    const sentence = el('details'); sentence.append(el('summary','Xem câu gốc'),el('blockquote',seg.text,'yt-quote')); sentence.open = seg.done.length > 0;
    body.append(el('p','Phát câu, nói theo đúng nhịp và ngữ điệu, rồi đối chiếu lời nhận dạng hoặc tự gõ lại.')); missedNote();
    body.append(replay(),sentence,field('Transcript câu bạn nói',said));
    recorder(body,said,duration);
    body.append(button('Đối chiếu',async () => {
      const data = await check(said.value); if (data) result.replaceChildren(diffScore(data));
    }),el('small','So khớp văn bản, không đo trực tiếp âm vị, trọng âm hay ngữ điệu.'),result);
  }
  function aiGrade(data, draw) {
    const out = el('div',undefined,'stack'), box = el('div',undefined,'stack');
    box.append(button('Chấm AI',async () => {
      const graded = await api(`/youtube/attempts/${data.attempt_id}/ai`,'POST',{});
      if (view.isConnected) out.replaceChildren(...draw(graded.grade).map(text => el('p',text)));
    },true),out);
    return box;
  }
  function buildTranslate() {
    const text = el('textarea'), result = el('div'), timerSlot = el('div'); text.rows = 3; text.maxLength = 2000;
    addCountdown(timerSlot,60,'Thời gian dịch câu');
    body.append(el('p','Dịch câu sau sang tiếng Việt:'),el('blockquote',segs[current].text,'yt-quote'),timerSlot,field('Bản dịch của bạn',text),button('Kiểm tra offline',async () => {
      const data = await check(text.value); if (!data) return;
      const r = data.result, box = el('div',undefined,'stack'); record();
      if (r.reference) box.append(el('p',`Tham chiếu: ${r.reference}`),el('p',`Trùng từ có dấu ${Math.round(r.overlap * 100)}% · không tính dấu ${Math.round(r.overlap_no_diacritics * 100)}%`));
      box.append(el('p',r.missing_keywords.length ? `Có thể thiếu: ${r.missing_keywords.map(k => `${k.word} (${k.meaning_vi})`).join('; ')}` : 'Không phát hiện từ khóa trong kho từ vựng bị thiếu.'),el('p',r.note_vi,'footnote'),
        aiGrade(data,g => [`Chính xác ${g.accuracy}/10 · Tự nhiên ${g.fluency}/10`,...g.errors.map(e => `“${e.span}”: ${e.issue_vi} → ${e.fix_vi}`),`Gợi ý: ${g.better_vi}`]));
      result.replaceChildren(box);
    }),result);
  }
  function buildWrite() {
    const kinds = {summary:['Tóm tắt nội dung video trong 80–150 từ',80,150],opinion:['Nêu ý kiến của bạn về chủ đề video (120–200 từ)',120,200]};
    const kind = select([['summary','Tóm tắt'],['opinion','Ý kiến']]), text = el('textarea'), count = el('small'), prompt = el('p'), result = el('div');
    text.rows = 10; text.maxLength = 5000;
    function update() {
      const [label,min,max] = kinds[kind.value], words = text.value.trim().split(/\s+/).filter(Boolean).length;
      prompt.textContent = label; count.textContent = `${words} từ (yêu cầu ${min}–${max})`;
    }
    const timerSlot = el('div'), mountTimer = () => { timerSlot.replaceChildren(); addCountdown(timerSlot,kind.value === 'summary' ? 900 : 1200,'Thời gian viết'); };
    kind.addEventListener('change',() => { update(); mountTimer(); }); text.addEventListener('input',update); update(); mountTimer();
    body.append(field('Dạng bài viết',kind),prompt,el('p','Có thể phát lại video hoặc xem bản chép lời bên dưới trước khi viết.','muted'));
    const reuse = [...new Set([...missed.values()].flat().map(w => w.toLowerCase()))].filter(w => w.length > 3).slice(0,8);
    if (reuse.length) body.append(el('p',`Thử dùng lại những từ vừa nghe sót: ${reuse.join(', ')}.`,'yt-missed'));
    body.append(timerSlot,field('Bài viết của bạn',text),count,button('Chấm offline',async () => {
      const item = queue[pos];
      const data = await api(`/youtube/videos/${id}/check`,'POST',{mode:'write',prompt_kind:kind.value,input:text.value});
      if (!view.isConnected || queue[pos] !== item) return;
      const r = data.result, box = el('div',undefined,'stack'), k = r.keywords; record();
      box.append(el('p',`${r.word_count} từ · ${{short:'chưa đủ độ dài',ok:'đủ độ dài',long:'dài hơn yêu cầu'}[r.length]} · ước lượng ${r.band_range.low}–${r.band_range.high}`));
      for (const line of r.feedback_vi) box.append(el('p',line));
      for (const e of r.errors) box.append(el('p',`“${e.original}” → ${e.correction}: ${e.explanation_vi}`));
      box.append(el('p',k.missing.length ? `Từ khóa video chưa dùng: ${k.missing.join(', ')}` : 'Bạn đã dùng hầu hết từ khóa chính của video.'),el('p',r.note_vi,'footnote'),
        aiGrade(data,g => [`Nội dung ${g.content}/10 · Ngôn ngữ ${g.language}/10`,...g.errors.map(e => `“${e.span}”: ${e.issue_vi} → ${e.fix_vi}`),g.comment_vi]));
      result.replaceChildren(box);
    }),result);
  }
  function buildRead() {
    const cloze = segs[current].cloze;
    missedNote();
    if (!cloze) { body.append(el('p','Câu này chưa đủ từ nội dung để tạo bài điền. Chọn câu khác.','empty')); return; }
    const inputs = Array.from({length:cloze.blanks},() => { const input = el('input'); input.maxLength = 60; return input; }), result = el('div');
    body.append(el('p','Điền từ còn thiếu. Bấm vào từ trong bản chép lời bên dưới để tra nghĩa.'),el('p',cloze.text,'yt-quote'));
    inputs.forEach((input,n) => body.append(field(`Chỗ trống ${n + 1}`,input)));
    body.append(button('Kiểm tra',async () => {
      const data = await check(inputs.map(i => i.value.replace('|',' ')).join('|')); if (!data) return;
      const blanks = data.result.blanks; record(blanks.filter(b => b.correct).length / blanks.length);
      result.replaceChildren(el('p',data.result.correct ? 'Chính xác!' : 'Chưa đúng hết.'),...blanks.map(b => el('p',`${b.correct ? '✓' : '✗'} ${b.given || '∅'}${b.correct ? '' : ` → ${b.answer}`}`)));
    }),result);
  }

  // ---- Result of the round
  function showSummary() {
    leaveStep();
    const done = queue.filter(item => scores.has(`${item.index}:${item.mode}`)), last = Math.max(...queue.map(item => item.index));
    heading.textContent = 'Kết quả lượt học'; pos = queue.length; bar.hidden = false; bar.max = queue.length; bar.value = done.length; tabs.hidden = true; transcript.hidden = true;
    body.replaceChildren(el('p',`Đã làm ${done.length}/${queue.length} bước.`));
    const list = el('ul',undefined,'yt-scores');
    for (const [key,label] of YT_SKILLS) {
      const items = done.filter(item => item.mode === key); if (!items.length) continue;
      const known = items.map(item => scores.get(`${item.index}:${key}`)).filter(n => n != null);
      const row = el('li'); row.append(el('strong',label),el('span',known.length ? `đúng ${Math.round(known.reduce((a,b) => a + b,0) / known.length * 100)}% · ${items.length} câu` : key === 'write' ? 'đã nộp 1 bài' : `đã làm ${items.length} câu`)); list.append(row);
    }
    body.append(list);
    const weak = done.filter(item => (scores.get(`${item.index}:${item.mode}`) ?? 1) < .8);
    if (weak.length) body.append(el('p',`${weak.length} bước còn dưới 80%. Làm lại ngay lúc còn nhớ sẽ chắc hơn.`),button('Luyện lại chỗ yếu',() => { queue = weak; step(0); }));
    if (perSentence().length && last + 1 < segs.length) body.append(button(`Học tiếp ${Math.min(prefs.count,segs.length - last - 1)} câu →`,() => start(last + 1),weak.length > 0));
    next.hidden = true; panel.scrollIntoView?.({block:'nearest'});
  }

  // ---- Choosing the skills
  const setup = el('fieldset',undefined,'card yt-skills'), plan = el('p',undefined,'muted'), begin = select(options()), size = select([['5','5 câu'],['10','10 câu'],['20','20 câu']]);
  const boxes = new Map(), startButton = button('Bắt đầu',async () => {
    try { localStorage.setItem(ytPrefsKey(),JSON.stringify(prefs)); } catch { /* storage blocked: only this visit remembers the choice */ }
    start(Number(begin.value));
  });
  setup.append(el('legend','Chọn kỹ năng (chọn được nhiều)'));
  for (const [key,label,about] of YT_SKILLS) {
    const option = el('label',undefined,'yt-skill'), box = el('input'); box.type = 'checkbox'; boxes.set(key,box);
    box.addEventListener('change',() => { prefs.skills = YT_SKILLS.map(s => s[0]).filter(k => boxes.get(k).checked); drawSetup(); });
    option.append(box,el('strong',label),el('span',about,'muted')); setup.append(option);
  }
  size.value = String(prefs.count); size.addEventListener('change',() => { prefs.count = Number(size.value); });
  const perSentenceFields = el('div',undefined,'yt-nav'); perSentenceFields.append(field('Bắt đầu từ',begin),field('Mỗi lượt',size));
  setup.append(perSentenceFields,plan,startButton);
  const isDone = index => modesOf(index).every(key => segs[index].done.includes(key));
  function drawSetup() {
    for (const [key,box] of boxes) box.checked = prefs.skills.includes(key);
    const each = perSentence().map(key => YT_NAME[key]), writes = prefs.skills.includes('write');
    startButton.disabled = !prefs.skills.length; startButton.dataset.keepDisabled = String(!prefs.skills.length);
    perSentenceFields.hidden = !each.length;
    const finished = each.length ? segs.filter((_,index) => isDone(index)).length : 0;
    plan.textContent = !prefs.skills.length ? 'Chọn ít nhất một kỹ năng.' : [each.length ? `Mỗi câu: ${each.join(' → ')}.` : '',writes ? `${each.length ? 'Cuối lượt: ' : ''}Viết về cả video.` : '',each.length ? `Đã học ${finished}/${segs.length} câu.` : ''].filter(Boolean).join(' ');
    // Continue where these skills were left off.
    if (each.length) begin.value = String(Math.max(0,segs.findIndex((_,index) => !isDone(index))));
  }
  function showSetup() { leaveStep(); queue = []; setup.hidden = false; panel.hidden = nav.hidden = transcript.hidden = true; drawSetup(); }

  // ---- Transcript: hidden while listening, speaking and translating so it does not give the sentence away
  const transcript = el('section',undefined,'card stack'), rows = [];
  transcript.append(el('h2','Bản chép lời đầy đủ'),el('small','Bấm vào một từ để tra nghĩa và lưu vào SRS; bấm mốc giờ để phát câu.'));
  const lookup = addPhraseCard(transcript,'','',undefined,'Tra từ hoặc lưu cụm trong video'), full = el('div',undefined,'yt-transcript');
  segs.forEach((seg,index) => {
    const row = el('p',undefined,'passage'), time = button(ytTime(seg.start),() => playSeg(index),true); time.setAttribute('aria-label',`Phát câu ${index + 1}, ${ytTime(seg.start)}`);
    row.append(time,document.createTextNode(' ')); appendWords(row,seg.text,word => lookupWord(word,seg.text)); rows.push(row); full.append(row);
  });
  transcript.append(full);
  function markTranscript() {
    rows.forEach((row,index) => row.classList.toggle('current',index === current));
    // Only the box scrolls: scrollIntoView would drag the whole page away from the exercise.
    if (!transcript.hidden) full.scrollTop = rows[current].offsetTop - full.offsetTop - full.clientHeight / 3;
  }
  let version = 0;
  async function lookupWord(word, sentence) {
    const mine = ++version; lookup.box.open = true; lookup.front.value = word;
    const mined = await mineWord(word,sentence);
    if (!view.isConnected || mine !== version) return;
    lookup.back.value = mined?.meaning || '';
    lookup.status.textContent = mined ? `${mined.meaning} · ${sentence} · ${mined.note}` : 'Chưa có nghĩa trong kho. Nhập nghĩa đã xác minh rồi lưu cụm.';
  }

  const back = el('button',ytSearch.results ? '← Kết quả tìm kiếm' : '← Danh sách video','btn secondary');
  back.type = 'button'; back.addEventListener('click',() => { void renderYoutube().catch(showError); });
  const stage = el('div',undefined,'yt-stage'), watch = el('div',undefined,'yt-watch');
  stage.append(frame,nav); watch.append(stage,setup,panel); view.append(back,watch,transcript);
  showSetup();
}

// ---------------------------------------------------------------- Drafts, offline queue, keyboard
function keepDraft(container, key) {
  const draft = platform?.drafts.bind(container,key);
  if (draft) cleanups.push(() => draft.dispose());
  return draft;
}
function kbMark(node, name) { node.dataset.kb = name; return node; }

async function submitOrQueue(kind, path, body, label, confirm = false, quiet = false) {
  try { return await api(path,'POST',body); }
  catch (error) {
    if (!error.offline || !platform) throw error;
    platform.queue.add({kind,path,body,label,confirm});
    if (!quiet) showError(new Error(confirm ? `Đang offline — ${label} đã lưu trên máy. Bấm "Gửi bài đã lưu" khi có mạng.` : `Đang offline — ${label} đã lưu trong hàng đợi và sẽ tự gửi khi có mạng.`));
    return null;
  }
}

// Replays one queued write. 'keep' stops the loop (still offline / signed out); anything else removes the item.
async function runQueued(item) {
  try {
    const base = item.path.replace(/\/submit$/,'');
    if (item.kind === 'practice_submit' || item.kind === 'test_submit') {
      // Re-check server state first so a request that actually landed before the connection dropped is never repeated.
      if ((await api(base)).result) { platform.say(`${item.label} đã được nộp trước đó.`); return 'skip'; }
      await api(item.path,'POST',item.body);
    } else if (item.kind === 'submission') {
      // Items queued before client_id existed get one now; from here every retry carries the same key.
      if (!item.body.client_id) { item.body.client_id = crypto.randomUUID(); platform.queue.update(item.id,{body:item.body}); }
      await api(item.path,'POST',item.body);
    } else await api(item.path,'POST',item.body);
    if (item.kind === 'submission') platform.drafts.discard(`task:${item.body.task_id}:${item.body.parent_id || 0}`);
    if (item.kind === 'practice_submit') platform.drafts.discard(`practice:${item.path.split('/')[2]}`);
    if (item.kind !== 'srs_review') platform.say(`Đã gửi ${item.label}.`);
    if (item.kind === 'practice_submit' || item.kind === 'test_submit') { if (location.hash.startsWith(`#/${item.kind === 'test_submit' ? 'tests' : 'practice'}/${item.path.split('/')[2]}`)) void applyRoute(); }
    return 'sent';
  } catch (error) {
    if (error.offline || error.status === 401) return 'keep';
    // The server already applied this review (its first response was lost): nothing to report.
    if (item.kind === 'srs_review' && error.status === 409 && error.applied) return 'sent';
    showError(error); return 'skip';
  }
}

const KB_PRIMARY = ['Kiểm tra câu','Kiểm tra','Câu tiếp theo','Xem kết quả lượt chơi','Tiếp tục','Tiếp','Thẻ tiếp','Bắt đầu kiểm tra','Nộp bài & xem lời giải'];
const kbVisible = node => node.offsetParent !== null && !node.closest('[hidden]');
const kbButton = (...labels) => [...document.querySelectorAll('#view button, .study-timer button')].find(node => kbVisible(node) && !node.disabled && labels.includes(node.textContent.trim()));
const kbClick = node => { if (!node) return false; node.click(); return true; };
const kbGroups = () => [...document.querySelectorAll('#view .question, #view [data-kb-choices]')].filter(kbVisible);
const kbChoices = group => { const radios = [...group.querySelectorAll('input[type=radio]')].filter(node => !node.disabled); return radios.length ? radios : [...group.querySelectorAll(':scope > button')].filter(node => !node.disabled); };
function kbCurrent(groups) {
  const focused = groups.find(group => group.contains(document.activeElement)) || groups.find(group => group.classList.contains('kb-current'));
  return focused || groups.find(group => !kbChoices(group).some(node => node.checked)) || groups[0];
}
function kbMarkGroup(group) {
  document.querySelectorAll('.kb-current').forEach(node => node.classList.remove('kb-current'));
  group.classList.add('kb-current'); group.scrollIntoView({block:'nearest'});
}
function kbPick(index) {
  const groups = kbGroups(); if (!groups.length) return false;
  const group = kbCurrent(groups), choice = kbChoices(group)[index];
  if (!choice) return false;
  kbMarkGroup(group); choice.click();
  if (choice.tagName === 'INPUT') choice.focus({preventScroll:true});
  return true;
}
function kbMove(step) {
  const groups = kbGroups().filter(group => group.classList.contains('question'));
  if (groups.length < 2) return false;
  const index = groups.indexOf(kbCurrent(groups)), target = groups[Math.min(groups.length - 1,Math.max(0,index + step))];
  kbMarkGroup(target); (kbChoices(target).find(node => node.checked) || kbChoices(target)[0])?.focus({preventScroll:true});
  return true;
}
const kbPlay = () => [...document.querySelectorAll('#view [data-kb=play]')].filter(kbVisible).pop();
function kbStep(select, step) {
  const node = document.querySelector(`#view select[data-kb=${select}]`); if (!node) return false;
  const next = Math.min(node.options.length - 1,Math.max(0,node.selectedIndex + step));
  node.selectedIndex = next; node.dispatchEvent(new Event('change',{bubbles:true})); return true;
}
const kbGrades = () => [...document.querySelectorAll('#view .flashcard .actions button')].filter(node => kbVisible(node) && !node.disabled);
const answerKeys = ['1','2','3','4'], letterKeys = ['a','b','c','d','e','f'];
const appKeys = [
  ...[...answerKeys,...letterKeys].map(key => ({keys:[key],exam:true,help:key === '1' ? ['Làm bài','1–4 hoặc A–D','Chọn đáp án'] : undefined,run: () => kbPick((answerKeys.includes(key) ? answerKeys : letterKeys).indexOf(key))})),
  {keys:['1','2','3','4','5'],run: event => toneKeys ? toneKeys(event.key) : false},
  {keys:['p'],run: () => kbClick(document.querySelector('#view [data-kb=pinyin]') || document.querySelector('[data-kb=furigana]'))},
  {keys:['h'],run: () => kbClick(document.querySelector('#view [data-kb=hanviet]') || document.querySelector('[data-kb=ja-hanviet]'))},
  {keys:['o'],run: () => kbClick(document.querySelector('[data-kb=romaji]'))},
  {keys:['1','2','3','4','5'],help:['Flashcard','1–5','Chấm mức nhớ'],run: event => { const grades = kbGrades(); return grades.length === 5 ? kbClick(grades[Number(event.key) - 1]) : false; }},
  {keys:['ArrowRight'],exam:true,help:['Làm bài','← →','Chuyển câu'],run: () => kbMove(1)},
  {keys:['ArrowLeft'],exam:true,run: () => kbMove(-1)},
  {keys:['Enter'],exam:true,help:['Làm bài','Enter','Kiểm tra / câu tiếp theo'],run: () => {
    const groups = kbGroups().filter(group => group.classList.contains('question'));
    if (document.body.dataset.kbMode === 'exam') return kbMove(1);
    if (groups.length > 1 && groups.indexOf(kbCurrent(groups)) < groups.length - 1) return kbMove(1);
    return kbClick(kbButton(...KB_PRIMARY));
  }},
  {keys:['Space'],help:['Nghe & thẻ','Space','Phát / dừng · lật thẻ'],run: () => {
    if (kbButton('Lật thẻ')) return kbClick(kbButton('Lật thẻ'));
    const audio = [...document.querySelectorAll('#view audio')].find(kbVisible);
    if (audio) { if (audio.paused) void audio.play(); else audio.pause(); return true; }
    if (window.speechSynthesis?.speaking || (speechAudio && !speechAudio.paused)) { stopAudio(); return true; }
    return kbClick(kbPlay());
  }},
  {keys:['r'],help:['Nghe & thẻ','R','Nghe lại'],run: () => kbClick(kbPlay())},
  {keys:[','],help:['Nghe & thẻ',', .','Câu trước / sau'],run: () => kbStep('line',-1)},
  {keys:['.'],run: () => kbStep('line',1)},
  {keys:['['],help:['Nghe & thẻ','[ ]','Chậm / nhanh'],run: () => kbStep('speed',-1)},
  {keys:[']'],run: () => kbStep('speed',1)},
  {keys:['m'],help:['Viết & Nói','M','Bật / tắt ghi âm'],run: () => kbClick(kbButton('Dừng ghi') || kbButton('● Ghi âm'))},
  {keys:['Enter'],ctrl:true,help:['Viết & Nói','Ctrl+Enter','Nộp bài'],run: () => {
    const form = document.activeElement?.closest?.('#view form');
    if (form) { form.requestSubmit(); return true; }
    return kbClick(kbButton('Đối chiếu','Chấm offline','Kiểm tra offline','Nộp & nhận phản hồi offline'));
  }},
  {keys:['s'],ctrl:true,help:['Viết & Nói','Ctrl+S','Lưu nháp ngay'],run: () => platform?.drafts.saveNow() || false},
  {keys:['t'],help:['Chung','T','Tạm dừng / tiếp tục đồng hồ'],run: () => {
    const study = document.querySelector('.study-timer button'), count = document.querySelector('#view .countdown .actions button');
    kbClick(study); kbClick(count); return !!(study || count);
  }},
];
platform?.keys.onNavigate(id => { if (!profile) return; if (id === 'lang') openLangMenu(); else void navigate(id).catch(showError); });
document.addEventListener('click',event => { if (!event.target.closest?.('.lang-switch')) document.querySelector('.lang-switch.open')?.classList.remove('open'); });
document.addEventListener('keydown',event => { if (event.key === 'Escape') document.querySelector('.lang-switch.open')?.classList.remove('open'); });

const KB_HINTS = {'Lật thẻ':'Space','Kiểm tra câu':'Enter','Câu tiếp theo':'Enter','Tiếp tục':'Enter','Tiếp':'Enter','Thẻ tiếp':'Enter','Nộp bài & xem lời giải':'Enter','Nộp & nhận phản hồi offline':'Ctrl+Enter','● Ghi âm':'M','Dừng ghi':'M','Tạm dừng học':'T','Tiếp tục học':'T','▶ Phát bài nghe':'Space','▶ Nghe câu này':'Space','▶ Phát đoạn':'R','← Câu trước':',','Câu sau →':'.'};
let hintFrame = 0;
function annotateKeys() {
  hintFrame = 0;
  for (const node of root.querySelectorAll('button')) { const hint = KB_HINTS[node.textContent.trim()]; if (hint) platform.keys.tag(node,hint); }
  kbGrades().forEach((node,index,list) => { if (list.length === 5) platform.keys.tag(node,String(index + 1)); });
}
zh?.watch(root); ja?.watch(root); ko?.watch(root);
if (platform) new MutationObserver(() => { if (!hintFrame) hintFrame = requestAnimationFrame(annotateKeys); }).observe(root,{childList:true,subtree:true});

(async () => {
  try { await loadUser(); }
  catch (error) {
    renderAuth();
    if (error.message !== 'Vui lòng đăng nhập') showError(error);
  }
})();
