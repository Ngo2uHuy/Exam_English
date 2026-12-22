'use strict';

const root = document.querySelector('#root');
const notice = document.querySelector('#notice');
let noticeTimer, user, profile, page = 'dashboard';
let cleanups = [];
let pendingSave = null;
let speechEpoch = 0;
let speechConfig = null, speechController = null, speechAudio = null, speechCancel = null;
let fieldId = 0;
let experience = null, experienceUserId = null, speechRelease = null;
const platform = globalThis.EnglishPathPlatform;
const navGroups = [['Học hôm nay',[['dashboard','Tổng quan'],['roadmap','Lộ trình'],['profile','Mục tiêu của tôi']]],['Luyện Nghe - Đọc',[['practice','Luyện tập'],['study','Đọc/nghe mở rộng'],['reading','Tin tức & sách'],['topics','Chủ đề & lĩnh vực']]],['Viết - Nói',[['writing','Luyện Viết'],['speaking','Luyện Nói']]],['Thi thử',[['tests','Thi thử & chẩn đoán'],['errors','Sổ lỗi sai']]],['Tiến độ',[['reports','Thống kê & báo cáo']]],['Từ vựng & Ngữ pháp',[['srs','Ôn flashcard'],['courses','Khóa từ vựng'],['vocab','Từ vựng'],['grammar','Game ngữ pháp']]],['YouTube',[['youtube','YouTube']]],['Tài liệu',[['lessons','Bài học'],['resources','Tài liệu web']]]];
const zh = globalThis.EnglishPathZh;
// Language is derived from the active exam profile (HSK -> zh). Pages below only exist for English content in v1.
let profiles = null, profilePreselect = null;
const isZh = (p = profile) => p?.lang === 'zh' || p?.exam === 'hsk';
const voiceTag = () => isZh() ? 'zh-CN' : 'en-US';
const enOnlyPages = new Set(['reading','topics','youtube','lessons','resources','grammar']);
const targetText = p => p.exam === 'hsk' ? `cấp ${p.target}` : p.target;
const examLabel = p => `${isZh(p) ? '中' : 'EN'} · ${p.exam === 'hsk' ? 'HSK' : p.exam.toUpperCase()} ${p.target}`;
// GET endpoints whose data depends on the exam; the service worker keys its cache on the URL, so ?exam= must always be sent.
const EXAM_SCOPED = /^\/(dashboard|progress|plan|roadmap(\/calendar)?|reports\/(summary|weekly)|courses(\/[^?]*)?|course-lessons\/[^?]*|grammar|submissions(\/\d+)?|srs|errors)(\?|$)/;
const skillNames = {listening:'Nghe',reading:'Đọc',writing:'Viết',speaking:'Nói',general:'Nghe + Đọc'};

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
      const response = await fetch('/api/timer/heartbeat', {method:'POST',credentials:'same-origin',keepalive,headers:{'Content-Type':'application/json','X-Exam-Request':'1'},body:JSON.stringify({seconds})});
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
  const pages = navGroups.flatMap(([,items]) => items.map(([key]) => key));
  try {
    if (id === undefined) return await navigate(pages.includes(head) ? head : 'dashboard');
    if (!profile) return await navigate('profile');
    if (head === 'reading' && id === 'doc' && /^\d+$/.test(parts[2] || '')) { const chapter = /^\d+$/.test(parts[3] || '') ? Number(parts[3]) : undefined; return await openReadingDoc(Number(parts[2]),chapter); }
    if (head === 'reports') return await (id === 'week' ? renderReports('week',parts[2]) : renderReports());
    if (head === 'practice') { page = 'practice'; return await openAttempt(Number(id)); }
    if (head === 'tests') { page = 'tests'; return await openTest(Number(id)); }
    if (head === 'task') { return renderTaskEditor(await api(`/tasks/${slug(id)}`).catch(error => { const kept = error.offline && platform?.recent.get('task',id); if (!kept) throw error; return kept; })); }
    if (head === 'submission') return await openSubmission(Number(id));
    if (head === 'topics') { page = 'topics'; return await openTopic(id); }
    if (head === 'lesson') { page = 'courses'; return await openCourseLesson(id); }
    if (head === 'grammar') { page = 'grammar'; return await openGrammarSession(Number(id)); }
    if (head === 'youtube') { page = 'youtube'; return await openYoutube(id); }
    if (head === 'courses') { page = 'courses'; return await (id === 'notebook' ? renderCourseNotebook() : id === 'ranking' ? renderCourseRanking() : openCourse(id)); }
    if (head === 'study') {
      page = 'study';
      for (const skill of ['reading','listening']) {
        const found = (await api(`/study?exam=${profile.exam}&skill=${skill}&level=5`)).items.find(item => item.id === id);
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
    if (response.status === 401 && user) { user = null; profile = null; profiles = null; renderAuth(); }
    const error = new Error(data?.error || (response.status === 422 ? 'Dữ liệu chưa đúng định dạng.' : `Yêu cầu thất bại (${response.status}).`));
    error.status = response.status;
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
  speechEpoch++; window.speechSynthesis?.cancel(); speechController?.abort(); speechController=null;
  speechCancel?.();speechCancel=null;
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
  root.innerHTML = `<div class="auth"><section class="auth-story"><div class="brand">english<span>path.</span></div><p class="eyebrow">Mỗi ngày một bước tiến</p><h1>Mục tiêu rõ ràng.<br>Tiến bộ từng ngày.</h1><p class="lead">Góc học TOEIC & IELTS của bạn, với bài luyện theo từng phần và giải thích bằng tiếng Việt.</p></section><section class="auth-panel"><div><p class="eyebrow">Bắt đầu hành trình</p><h2></h2><p class="muted">Lưu lại từng bài luyện, theo dõi những gì bạn đã học.</p><form class="stack"><label class="field">Tên đăng nhập<input name="username" autocomplete="username" minlength="3" maxlength="40" pattern="[A-Za-z0-9_.-]+" required></label><label class="field">Mật khẩu<input name="password" type="password" minlength="10" maxlength="128" required></label><label class="field" id="display-field">Tên hiển thị<input name="display_name" maxlength="80" autocomplete="nickname"></label><button class="btn" type="submit"></button></form><div id="auth-toggle"></div></div></section></div>`;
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
  root.innerHTML = `<header class="topbar"><div class="brand">english<span>path.</span></div><div class="topbar-end"><div class="study-timer" role="group" aria-label="Thời gian học"><span class="study-dot" aria-hidden="true"></span><span class="study-session"></span><span class="study-today"></span></div><span class="badge"></span><p id="user-name" class="user-name"></p></div></header><div class="layout"><aside class="sidebar" id="sidebar"><nav aria-label="Điều hướng chính"></nav></aside><main><p class="eyebrow">Không gian học tập</p><h1></h1><p class="lead" id="subtitle"></p><p id="speech-status" class="card muted" role="status" aria-live="polite" hidden></p><div id="view"></div></main></div>`;
  root.querySelector('#user-name').textContent = user.display_name;
  root.querySelector('main h1').textContent = title;
  root.querySelector('#subtitle').textContent = subtitle;
  if(speechConfig?.engine==='supertonic3')root.querySelector('#subtitle').after(el('small','Giọng đọc: Supertonic-3 chạy trên máy · giọng nam/nữ; accent có thể khác bài gốc.','speech-engine muted'));
  root.querySelector('.badge').textContent = profile ? `${profile.exam.toUpperCase()} · Mục tiêu ${targetText(profile)}` : 'Bước đầu tiên';
  document.body.dataset.lang = isZh() ? 'zh' : 'en';
  if (profile) root.querySelector('.topbar-end').prepend(langSwitch());
  for (const [group,items] of navGroups) {
    const visible = items.filter(([id]) => !(isZh() && enOnlyPages.has(id)));
    if (!visible.length) continue;
    root.querySelector('nav').append(el('p',group,'nav-group'));
    for (const [id,label] of visible) {
      const node = button(label, () => navigate(id));
      node.className = page === id ? 'active' : '';
      if (page === id) node.setAttribute('aria-current','page');
      node.disabled = !profile && id !== 'profile';
      root.querySelector('nav').append(node);
    }
  }
  if (isZh()) root.querySelector('nav').append(el('p','Tin tức & sách, Chủ đề, YouTube, Ngữ pháp và Tài liệu web hiện chỉ có tiếng Anh.','nav-note muted'));
  const logout = button('Đăng xuất', async () => {
    if (pendingSave) await pendingSave();
    await studyTimer.flush();
    await api('/auth/logout', 'POST', {});
    // The service worker holds this user's API cache; drop it before another account can sign in.
    await platform?.sw.clear(); platform?.clearUser();
    user = null; profile = null; profiles = null; platform?.session.clear(); history.replaceState(null,'','#/');
    renderAuth();
  },true);
  logout.classList.add('ghost'); logout.title = 'Đăng xuất'; root.querySelector('.topbar-end').append(logout);
  studyTimer.bind(root.querySelector('.study-timer'));
  const view = root.querySelector('#view'), experienceRoot = el('div'); experienceRoot.id = 'experience'; view.before(experienceRoot);
  ensureExperience(); experience?.mount(experienceRoot,{page,exam:page === 'tests'});
  platform?.keys.mountSetting(experienceRoot.querySelector('.experience-options'));
  cleanups.push(platform?.keys.register(appKeys) || (() => {}));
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
    item.dataset.exam = p.exam; item.setAttribute('aria-pressed',String(p.exam === profile.exam)); if (isZh(p)) item.lang = 'zh-CN'; list.append(item);
  }
  // A second language is offered while one side (English or Chinese) has no profile yet.
  const missing = !rows.some(p => isZh(p)) ? 'hsk' : !rows.some(p => !isZh(p)) ? 'toeic' : null;
  if (missing) list.append(button('+ Thêm ngôn ngữ',() => { wrap.classList.remove('open'); profilePreselect = missing; return navigate('profile'); },true));
  wrap.append(toggle,list); return wrap;
}
async function switchExam(exam) {
  if (pendingSave) await pendingSave();
  stopAudio();
  await api('/profile/active','POST',{exam});
  profile = await api('/profile'); await loadProfiles();
  platform?.session.save(user,profile);
  speechConfig = await api('/speech/status').catch(() => speechConfig);
  // Anything the new language lacks (English-only pages) falls back to the dashboard inside navigate().
  await navigate(page);
  document.querySelector('.lang-list [aria-pressed=true]')?.focus();
}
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
  // Local speech is optional; its failure must not keep a signed-in learner on the login form.
  speechConfig = await api('/speech/status').catch(() => null);
  studyTimer.start();
  platform?.setUser(user.id); void platform?.sw.setUser(user.id);
  platform?.queue.setRunner(runQueued);
  if (!profile) return navigate('profile');
  await applyRoute();
}

async function navigate(next) {
  if (pendingSave) await pendingSave();
  page = next;
  if (!profile && page !== 'profile') page = 'profile';
  if (isZh() && enOnlyPages.has(page)) page = 'dashboard';
  go(`#/${page}`);
  if (page === 'profile') return renderProfile();
  if (page === 'practice') return renderPracticeList();
  if (page === 'lessons') return renderLessons();
  if (page === 'resources') return renderResources();
  if (page === 'vocab') return renderVocab();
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
  const pages = navGroups.flatMap(([,items]) => items.map(([key]) => key));
  return navigate(pages.includes(target) ? target : 'dashboard');
}

function renderProfile() {
  const view = shell('Đặt mục tiêu của bạn', 'Chọn kỳ thi và nhịp học phù hợp với lịch sinh hoạt. Bạn có thể thay đổi bất cứ lúc nào.');
  view.innerHTML = `<form class="card stack profile-form"><label class="field">Kỳ thi<select name="exam"><option value="toeic">TOEIC</option><option value="ielts">IELTS Academic</option><option value="hsk">HSK 3.0 (tiếng Trung)</option></select></label><label class="field">Điểm mục tiêu<input type="number" name="target" required><select name="hsk_level" hidden>${[1,2,3,4,5,6,7,8,9].map(n => `<option value="${n}">HSK ${n}</option>`).join('')}</select></label><p class="muted hsk-note" hidden>HSK 3.0 có 9 cấp. Chọn cấp 7, 8 hay 9 đều thi chung một đề 7–9. HSKK (thi nói) là kỳ thi riêng.</p><div class="grid"><label class="field">Ngày thi (không bắt buộc)<input type="date" name="exam_date"></label><label class="field">Số phút học mỗi ngày<input type="number" name="daily_minutes" min="15" max="240" required></label></div><div><button class="btn" type="submit">Lưu mục tiêu</button></div><small>Khi chuyển kỳ thi, lịch sử bài luyện của kỳ thi trước vẫn được giữ lại.</small></form>`;
  const form = view.querySelector('form');
  const fields = form.elements;
  fields.exam.value = profilePreselect || profile?.exam || 'toeic'; profilePreselect = null;
  // The form edits the profile of the chosen exam: reuse its saved values when that exam already has one.
  const saved = exam => (profile?.exam === exam ? profile : profiles?.find(p => p.exam === exam));
  function updateTarget() {
    const kind = fields.exam.value, toeic = kind === 'toeic', hsk = kind === 'hsk', old = saved(kind);
    fields.target.hidden = hsk; fields.target.disabled = hsk; fields.hsk_level.hidden = !hsk; fields.hsk_level.disabled = !hsk;
    form.querySelector('.hsk-note').hidden = !hsk;
    fields.target.min = toeic ? 450 : 5;
    fields.target.max = toeic ? 990 : 8.5;
    fields.target.step = toeic ? 5 : .5;
    fields.target.value = old && !hsk ? old.target : (toeic ? 750 : 6.5);
    fields.hsk_level.value = old && hsk ? old.target : 3;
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
      const level = fields.exam.value === 'hsk';
      profile = await api('/profile', 'PUT', { exam: fields.exam.value, target: Number(level ? fields.hsk_level.value : fields.target.value), exam_date: fields.exam_date.value || null, daily_minutes: Number(fields.daily_minutes.value) });
      platform?.session.save(user,profile); await loadProfiles();
      await navigate('dashboard');
    } catch (error) { showError(error); }
    finally { submit.disabled = false; }
  });
}

async function renderDashboard() {
  const view = shell(`Chào ${user.display_name}!`, 'Một phiên học nhỏ hôm nay là một bước gần hơn đến mục tiêu.');
  const [data, dashboard] = await Promise.all([api('/progress'),api('/dashboard')]);
  if (!view.isConnected) return;
  const hero = el('section', undefined, 'card hero');
  hero.append(el('p','Sẵn sàng cho hôm nay?','eyebrow'),el('h2',`${profile.daily_minutes} phút cho mục tiêu ${targetText(profile)}`),el('p','Bắt đầu bằng một bài Nghe hoặc Đọc. Xem lại lời giải và ghi nhớ cách tìm đáp án.','lead'),button('Bắt đầu luyện tập →',() => navigate('practice')));
  view.append(hero,roadmapDashboardCard(dashboard.plan.roadmap));
  const study = el('section',undefined,'card study-goal'), goalMinutes = profile.daily_minutes, goalBar = el('progress',undefined,'goal-bar'), goalText = el('p',undefined,'goal-text');
  goalBar.max = goalMinutes * 60; goalBar.setAttribute('aria-label','Tiến độ học hôm nay');
  study.append(el('h2','Thời gian học hôm nay'),goalText,goalBar,el('small','Đồng hồ chỉ tính khi bạn đang hoạt động trong tab này.','muted'));
  view.append(study);
  api('/timer/today').then(data => { studyTimer.today = data.seconds; }).catch(() => {});
  cleanups.push(studyTimer.watch(seconds => { goalBar.value = Math.min(seconds,goalBar.max); goalText.textContent = `Hôm nay đã học ${Math.floor(seconds / 60)}/${goalMinutes} phút`; if (seconds >= goalBar.max) experience?.milestone('minutes','Bạn đã đạt mục tiêu phút học hôm nay!',{big:true}); }));
  if (dashboard.streak >= 2) experience?.milestone('streak',`Bạn đã học ${dashboard.streak} ngày liên tiếp. Giữ nhịp nhé!`);
  if (dashboard.courses) {
    const courses = el('section',undefined,'card');
    courses.append(el('h2','Khóa từ vựng'),el('p',`Đã học ${dashboard.courses.learned} mục từ · ${dashboard.courses.due} từ đến hạn FSRS`),button('Học / ôn từ theo khóa',() => navigate('courses'),true));view.append(courses);
  }
  const metrics = el('div', undefined, 'grid metrics');
  for (const [value,label] of [[data.attempts,'Bài đã hoàn thành'],[data.total,'Câu đã luyện'],[data.total ? `${Math.round(data.correct/data.total*100)}%` : '—','Tỷ lệ trả lời đúng']]) {
    const card = el('div',undefined,'card metric'); const figure = el('strong'); experience?.countUp(figure,value); card.append(figure,el('span',label)); metrics.append(card);
  }
  view.append(metrics,el('h2','Bài luyện gần đây'));
  const today = el('section',undefined,'card');
  today.append(el('h2',`Hôm nay · ${dashboard.plan.phase}`),el('p',`Chuỗi học ${dashboard.streak} ngày · ${dashboard.srs_due} thẻ và ${dashboard.errors_due} câu sai đến hạn`));
  for (const task of dashboard.plan.tasks) {
    const row = el('div',undefined,'row');
    row.append(el('span',`${task.done ? '✓ ' : ''}${task.title} · ${task.minutes} phút`));
    if (!task.done) {
      const actions = el('div',undefined,'actions');
      actions.append(button('Mở bài',() => navigate(task.kind === 'srs' ? 'srs' : task.kind === 'followup' ? ['writing','speaking'].includes(task.payload.skill) ? task.payload.skill : 'errors' : task.payload.mode === 'mock' ? 'tests' : ['writing','speaking'].includes(task.payload.skill) ? task.payload.skill : task.payload.mode === 'foundation' ? 'study' : 'practice'),true),button('Đánh dấu xong',async () => {
        await api(`/plan/${task.id}/done`,'POST',{}); if (!view.isConnected) return; await renderDashboard();
        const allDone = dashboard.plan.tasks.every(t => t.id === task.id || t.done);
        experience?.feedback(allDone ? 'goal' : 'correct',allDone ? 'Bạn đã hoàn thành kế hoạch hôm nay. Nghỉ một chút nhé!' : 'Thêm một bước tiến hôm nay. Làm tốt lắm!',`plan:${task.id}`);
      },true));
      row.append(actions);
    }
    today.append(row);
  }
  view.insertBefore(today,view.lastChild);
  const estimates = el('section',undefined,'card');
  estimates.append(el('h2','Ước tính đầu vào'));
  for (const [skill,label] of Object.entries(skillNames).filter(([key]) => key !== 'general')) {
    const value = dashboard.profile?.[skill];
    estimates.append(el('p',`${label}: ${value == null ? 'chưa chẩn đoán' : value}${['writing','speaking'].includes(skill) && !isZh() ? ' · thang văn bản 0–9, chưa đo phát âm' : ''}`));
  }
  if (dashboard.overall_estimate != null) estimates.append(el('p',`${profile.exam === 'ielts' ? 'IELTS overall' : 'Điểm tổng'} tham khảo: ${dashboard.overall_estimate}`),el('small',dashboard.overall_note_vi));
  estimates.append(button('Làm chẩn đoán đầu vào',() => navigate('tests'),true));
  view.insertBefore(estimates,view.lastChild);
  if (dashboard.weak_tags.length) {
    const weak = el('section',undefined,'card'); weak.append(el('h2','Kỹ năng cần luyện thêm'));
    for (const tag of dashboard.weak_tags) weak.append(el('p',`${tag.section} · ${tag.skill_tag}: ${tag.correct}/${tag.n} đúng`));
    view.insertBefore(weak,view.lastChild);
  }
  const history = el('div',undefined,'card');
  if (!data.history.length) history.append(el('p','Bài luyện đầu tiên đang chờ bạn.','empty'));
  for (const item of data.history) {
    const row = el('div',undefined,'row');
    row.append(el('span',`${item.exam.toUpperCase()} · ${item.section}`),button(`${item.correct}/${item.total} đúng · Xem lại`,() => item.section === 'mixed' ? openTest(item.id) : openAttempt(item.id),true)); history.append(row);
  }
  view.append(history);
  view.append(progressChart('Thời gian học · 14 ngày có hoạt động gần nhất',(dashboard.activity || []).slice(0,14).reverse().map(a => ({label:a.day,value:Math.round(a.seconds/60)})),'phút'));
  for (const skill of ['listening','reading']) view.append(progressChart(`${skillNames[skill]} · độ chính xác các bài gần đây`,data.history.filter(a => a.exam === profile.exam && a.skill === skill && a.total).reverse().map(a => ({label:`#${a.id}`,value:Math.round(a.correct/a.total*100)})),'%'));
  if (dashboard.error_profile?.length) {
    const errors = el('section',undefined,'card'); errors.append(el('h2','Hồ sơ lỗi viết/nói'));
    for (const error of dashboard.error_profile) errors.append(el('p',`${error.category}: ${error.count} lần nhận diện`)); view.append(errors);
  }
  if (dashboard.reflections?.length) {
    const reasons = {listening:['Chưa nghe ra âm','Nghe lại câu sai, chép chính tả rồi shadowing.','practice'],vocabulary:['Chưa hiểu từ','Ôn cụm từ bằng flashcard rồi đặt câu mới.','srs'],time:['Thiếu thời gian','Luyện skimming/scanning có đồng hồ.','study'],trap:['Mắc bẫy','Tìm bằng chứng và đối chiếu paraphrase trong lời giải.','errors'],grammar:['Ngữ pháp','Ôn quy tắc rồi sửa lại câu đã viết.','lessons'],other:['Nguyên nhân khác','Đọc lại lời giải và thử một bài mới.','practice']};
    const box = el('section',undefined,'card'); box.append(el('h2','Nguyên nhân sai tự đánh giá'));
    for (const reflection of dashboard.reflections) {
      const [label,advice,target] = reasons[reflection.reason] || reasons.other;
      const row = el('div',undefined,'row'); row.append(el('p',`${label}: ${reflection.count} lần · ${advice}`),button('Luyện cách khắc phục',() => navigate(target),true)); box.append(row);
    }
    view.append(box);
  }
  if (dashboard.dictation_errors?.length) view.append(progressChart('Lỗi đối chiếu nghe chép/shadowing · tín hiệu văn bản',dashboard.dictation_errors.map(e => ({label:({ending_spelling:'Khác âm cuối -s/-ed',possible_homophone:'Có thể nhầm đồng âm',missing_function_word:'Thiếu từ chức năng',substitution:'Thay từ',missing:'Thiếu từ',extra:'Thừa từ'})[e.category] || e.category,value:e.count})),'lần'));
  if (dashboard.study?.length) view.append(progressChart('Tốc độ đọc/nghe tự luyện · 20 phiên gần nhất',dashboard.study.slice().reverse().map(s => ({label:s.item_id,value:Math.round(s.words*60/s.seconds)})),'từ/phút'));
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

async function renderStudy() {
  go('#/study');
  const view = shell('Đọc/nghe mở rộng','Chọn bài dễ hiểu; nếu phải tra quá nhiều từ, giảm level. Skim lấy ý chính, scan tìm thông tin; không tính điểm thi.');
  const skill = select([['reading','Đọc'],['listening','Nghe']]), level = select([['1','Level 1'],['2','Level 2'],['3','Level 3'],['4','Level 4'],['5','Level 5']]);
  level.value = '3'; const list = el('div',undefined,'grid');
  view.append(field('Kỹ năng',skill),field('Độ khó tối đa',level),list);
  let loadVersion = 0;
  async function load() {
    const version = ++loadVersion, data = await api(`/study?exam=${profile.exam}&skill=${skill.value}&level=${level.value}`);
    if (!view.isConnected || version !== loadVersion) return;
    list.replaceChildren();
    for (const item of data.items) {
      const card = el('section',undefined,'card'); card.append(el('h3',item.title),el('p',`${skillNames[item.skill]} · Level ${item.level}${item.id.startsWith('extensive-') ? ' · Tiếng Anh chung' : ''}`),button('Mở bài',() => openStudy(item))); list.append(card);
    }
    if (!data.items.length) list.append(el('p','Chưa có bài ở level này.'));
  }
  skill.addEventListener('change',() => { void load().catch(showError); }); level.addEventListener('change',() => { void load().catch(showError); }); await load();
}

function openStudy(item) {
  go(`#/study/${slug(item.id)}`);
  const view = shell(item.title,'Đọc/nghe để hiểu ý chính. Bắt đầu phiên, hoàn thành bài rồi ghi nhận thời gian.');
  const mode = select(item.skill === 'reading' ? [['extensive','Đọc mở rộng'],['skim','Skimming · 60 giây'],['scan','Scanning · 30 giây']] : [['extensive','Nghe mở rộng']]);
  const status = el('p'), body = el('div'); body.hidden = true;
  const lookup = addPhraseCard(body,'','',item.id,'Tra từ hoặc lưu cụm trong bài');
  let session, started, timer, active = false, lookupVersion = 0;
  async function lookupWord(word) {
    const version = ++lookupVersion;
    lookup.box.open = true; lookup.front.value = word;
    const data = await api(`/vocab?exam=${profile.exam}&q=${encodeURIComponent(word)}`);
    // A slower earlier lookup must not pair its meaning with the word clicked later.
    if (!view.isConnected || version !== lookupVersion) return;
    const entry = data.words.find(w => w.word.toLowerCase() === word.toLowerCase());
    if (entry) {
      lookup.back.value = entry.meaning_vi;
      await api('/srs','POST',{word:entry.word,context:entry.example,source_item:item.id});
      if (view.isConnected && version === lookupVersion) lookup.status.textContent = `${entry.meaning_vi} · ${entry.example} · Đã thêm SRS.`;
    } else { lookup.back.value = ''; lookup.status.textContent = 'Chưa có nghĩa trong kho. Nhập nghĩa đã xác minh rồi lưu cụm.'; }
  }
  for (const passage of item.passages || []) {
    const text = el('p',undefined,'passage');
    for (const token of passage.text.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*)/u)) {
      if (/^[A-Za-z]/u.test(token)) { const word = el('span',token,'study-word'); word.tabIndex = 0; word.setAttribute('role','button'); word.addEventListener('click',() => { void lookupWord(token).catch(showError); }); word.addEventListener('keydown',event => { if (event.key === 'Enter') { event.preventDefault(); void lookupWord(token).catch(showError); } }); text.append(word); }
      else text.append(document.createTextNode(token));
    }
    body.append(text);
  }
  if (item.audio_script?.length) body.append(button('Nghe bài',() => speak(item.audio_script),true),details('Transcript để đối chiếu',item.audio_script.map(l => l.text).join('\n')));
  const response = el('textarea'); response.rows = 3; response.placeholder = 'Một câu tóm tắt ý chính, hoặc thông tin bạn tìm được…'; const responseField = field('Ghi nhớ sau khi đọc/nghe',response); body.append(responseField);
  keepDraft(responseField,`study:${item.id}`);
  const finish = button('Hoàn thành và lưu thời gian',async () => {
    if (!session) return;
    const result = await api(`/study/${session.id}/finish`,'POST',{seconds:Math.floor((performance.now()-started)/1000)});
    active = false; clearInterval(timer); stopAudio(); finish.disabled = true; finish.dataset.keepDisabled = 'true';
    status.textContent = `Đã lưu ${result.seconds} giây · ${result.words} từ · ${Math.round(result.wpm)} từ/phút (ước tính theo toàn bài).`;
  });
  finish.disabled = true;
  const start = button('Bắt đầu phiên',async () => {
    session = await api('/study','POST',{item_id:item.id,mode:mode.value});
    if (!view.isConnected) return;
    started = performance.now(); active = true; body.hidden = false; mode.disabled = true; start.disabled = true; start.dataset.keepDisabled = 'true'; finish.disabled = false;
    const limit = mode.value === 'skim' ? 60 : mode.value === 'scan' ? 30 : 0;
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

async function renderPracticeList() {
  const view = shell('Luyện tập từng phần', 'Chọn một dạng bài, tập trung làm và xem lời giải ngay sau khi nộp.');
  const data = await api(`/catalog?exam=${profile.exam}`);
  if (!view.isConnected) return;
  const mode = select([['adaptive','Theo điểm yếu'],['drill','Theo phần đã chọn'],['mixed','Trộn dạng trong cùng kỹ năng']]);
  view.append(field('Cách chọn bài',mode));
  for (const [skill,title] of [['listening','Nghe hiểu'],['reading','Đọc hiểu']]) {
    view.append(el('h2',title,'section-header'));
    const grid = el('div',undefined,'grid');
    const sections = data.sections.filter(s => s.skill === skill && s.items > 0);
    for (const section of sections) {
      const card = el('section',undefined,'card');
      card.append(el('p',profile.exam.toUpperCase(),'eyebrow'),el('h3',section.name_vi),el('p',`${section.items} bài · ${section.questions} câu hỏi`,'muted'),button('Luyện phần này →',async () => {
        const attempt = await api('/practice','POST',{exam:profile.exam,skill,section:section.section,mode:mode.value});
        if (view.isConnected) renderAttempt(attempt);
      })); grid.append(card);
    }
    if (!sections.length) grid.append(el('p','Nội dung đang được bổ sung.','empty'));
    view.append(grid);
  }
}

function speak(lines, rate = .9, onLine = () => {}) {
  if (isZh()) return speakZh(lines,rate,onLine);
  if (speechConfig?.engine === 'supertonic3') return speakLocal(lines,rate,onLine);
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) throw new Error('Trình duyệt chưa hỗ trợ đọc văn bản. Hãy dùng Chrome hoặc Edge.');
  const release = experience?.hold('speech');
  stopAudio();
  speechRelease = release;
  const voices = speechSynthesis.getVoices();
  const epoch = speechEpoch;
  let index = 0;
  function finish() { release?.(); if (speechRelease === release) speechRelease = null; }
  function next() {
    if (epoch !== speechEpoch || index >= lines.length) { finish(); return; }
    const line = lines[index++];
    onLine(index - 1);
    const utterance = new SpeechSynthesisUtterance(line.text);
    utterance.lang = line.voice || voiceTag();
    utterance.voice = voices.find(v => v.lang === utterance.lang) || null;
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
        const reason = result.reason === 'no-voice' || result.reason === 'unsupported' ? 'Thiết bị chưa có giọng đọc tiếng Trung (zh-CN). Cài giọng tại Settings → Time & Language → Speech (Windows) hoặc dùng Edge. Transcript:' : 'Không phát được giọng đọc tiếng Trung. Transcript:';
        status.hidden = false; status.replaceChildren(el('span',reason),el('span',lines.map(line => line.text).join('\n'),'zh-transcript'));
      } else showError(new Error('Không phát được giọng đọc tiếng Trung.'));
    } else if (status && epoch === speechEpoch) status.hidden = true;
  } finally { finish(); }
}

function speechChunks(text) {
  const parts=[];let remaining=text.trim();
  while(remaining.length>400){
    const head=remaining.slice(0,400),sentence=Math.max(head.lastIndexOf('. '),head.lastIndexOf('? '),head.lastIndexOf('! '));
    const space=head.lastIndexOf(' '),cut=sentence>=80?sentence+1:space>0?space:400;parts.push(remaining.slice(0,cut).trim());remaining=remaining.slice(cut).trim();
  }
  if(remaining)parts.push(remaining);return parts;
}
async function speakLocal(lines,rate,onLine) {
  stopAudio();const epoch=speechEpoch,controller=new AbortController(),release=experience?.hold('speech');
  speechController=controller;speechRelease=release;
  const status=document.querySelector('#speech-status');
  let pending=null;
  speechCancel=()=>{pending?.();pending=null;};
  // One distinct voice per speaker in this script, so two women in a three-way conversation never share a voice.
  const voices=new Map(),used={F:0,M:0};
  const voiceFor=line=>{
    const key=line.speaker||'';
    if(!voices.has(key)){
      const kind=line.gender==='female'?'F':line.gender==='male'?'M':key ? (Array.from(key).reduce((n,c)=>n+c.charCodeAt(0),0)%2?'F':'M') : 'F';
      voices.set(key,`${kind}${used[kind]++%5+1}`);
    }
    return voices.get(key);
  };
  try {
    for(let index=0;index<lines.length&&epoch===speechEpoch;index++) {
      const line=lines[index],voice=voiceFor(line);
      let first=true;
      for(const text of speechChunks(line.text)) {
        if(epoch!==speechEpoch)break;
        if(status){status.hidden=false;status.textContent=`Supertonic-3 đang tạo lời đọc · câu ${index+1}/${lines.length}. Lần đầu có thể cần chờ; audio được lưu cache.`;}
        const data=await api('/speech','POST',{text,voice_id:voice},{signal:controller.signal});
        if(epoch!==speechEpoch)break;
        const audio=new Audio(data.url);speechAudio=audio;audio.playbackRate=rate;audio.preservesPitch=true;
        if(status)status.textContent=`Đang đọc bằng Supertonic-3 · câu ${index+1}/${lines.length}`;
        if(first){onLine(index);first=false;}
        await new Promise((resolve,reject)=>{pending=resolve;audio.onended=resolve;audio.onerror=()=>reject(new Error('Không phát được audio từ model local.'));audio.play().catch(reject);});
        pending=null;audio.onended=null;audio.onerror=null;
      }
    }
  } catch(error) {if(!controller.signal.aborted&&epoch===speechEpoch)showError(error);}
  finally {
    release?.();
    if(epoch===speechEpoch){speechController=null;speechCancel=null;speechAudio=null;if(speechRelease===release)speechRelease=null;if(status)status.hidden=true;}
  }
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

function renderAttempt(attempt) {
  stopAudio();
  page = attempt.topic_id ? 'topics' : 'practice';
  go(`#/practice/${attempt.attempt_id}`);
  const {item,result} = attempt;
  const audioLines = [...(item.audio_script || [])];
  if (item.options_audio_only) audioLines.splice(0,audioLines.length,...practiceAudio(item));
  const view = shell(item.title,`${item.foundation ? 'Nền tảng dùng chung · không phải đề thi' : item.exam.toUpperCase() + ' · ' + item.section} · ${item.questions.length} câu`);
  // Chinese has no spaces: reading is budgeted per Han character (~100/min) and listening per spoken character (~4/s).
  const hanLength = lines => zh.countChars(lines.map(line => line.text ?? line).join(''));
  if (!result && item.skill === 'reading') addCountdown(view,isZh() ? Math.max(60,Math.round(zh.countChars(item.context) * .6) + item.questions.length * 20) : item.exam === 'ielts' ? 1200 : item.questions.length * 60,'Định mức đọc');
  else if (!result && item.skill === 'listening') addCountdown(view,isZh() ? Math.max(60,Math.round(hanLength(audioLines) * .25) + item.questions.length * 20) : Math.max(60,Math.round(audioLines.join(' ').split(/\s+/).length * .4) + item.questions.length * 15),'Định mức nghe');
  if (!result && item.skill === 'listening') view.append(el('p','Trước khi nghe: đọc câu hỏi, dự đoán loại thông tin (tên, số, thời gian, lý do) và chú ý câu tự sửa.','card'));
  view.append(button(attempt.topic_id ? '← Về chủ đề' : '← Chọn phần khác',() => attempt.topic_id ? openTopic(attempt.topic_id) : navigate('practice'),true));
  if (item.context) view.append(el('p',item.context,'passage'));
  if (item.image) appendImage(view,item.image);
  if (item.image_description && (!item.image || result)) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
  if (item.graphic) view.append(el('pre',item.graphic,'passage'));
  if (audioLines.length) {
    const audio = el('div',undefined,'audio');
    audio.append(el('p','Nghe đoạn hội thoại / bài nói'),kbMark(button('▶ Phát bài nghe',() => speak(audioLines)),'play'),document.createTextNode(' '),button('Dừng',stopAudio,true),el('p','Giọng đọc tổng hợp phụ thuộc thiết bị; transcript mở sau khi nộp.','footnote'));
    view.append(audio);
  }
  for (const passage of item.passages || []) {
    if (passage.label) view.append(el('h2',passage.label));
    view.append(el('div',passage.text,'passage'));
  }
  const form = el('form',undefined,'card');
  const inputs = new Map();
  const evidenceInputs = new Map();
  for (const [index,question] of item.questions.entries()) {
    const field = el('fieldset',undefined,'question');
    field.append(el('legend',`${index+1}. ${question.prompt || 'Chọn câu trả lời đúng'}`));
    if (question.labels.length) {
      for (const [optionIndex,label] of question.labels.entries()) {
        const option = el('label',undefined,'option');
        const input = document.createElement('input');
        input.type = 'radio'; input.name = `question-${index}`; input.value = label; input.disabled = !!result;
        if (result?.feedback[index]?.response === label) input.checked = true;
        option.append(input,el('span',item.options_audio_only && !result ? label : `${label}${question.options[optionIndex] ? `. ${question.options[optionIndex]}` : ''}`)); field.append(option);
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
    if (!result && item.skill === 'reading' && item.section !== 'part5') {
      const evidence = el('textarea'); evidence.maxLength = 4000;
      evidence.placeholder = 'Bôi đen câu trong bài đọc rồi bấm Lấy câu đã chọn, hoặc nhập trực tiếp.';
      field.append(window.document.createTextNode('Bằng chứng cho đáp án'),evidence,button('Lấy câu đã chọn',() => {
        const selection = window.getSelection();
        if (selection && view.contains(selection.anchorNode) && view.contains(selection.focusNode) && selection.toString().trim()) evidence.value = selection.toString().slice(0,4000);
      },true));
      evidenceInputs.set(question.id,evidence);
    }
    if (result) {
      const feedback = result.feedback.find(f => f.id === question.id);
      if (feedback) {
        const box = el('div',undefined,`feedback${feedback.correct ? ' correct' : ''}`);
        box.append(el('strong',`${feedback.correct ? '✓ Đúng' : 'Cần xem lại'} · Đáp án: ${feedback.answer}`),el('p',feedback.explanation_vi));
        if (feedback.evidence) box.append(el('p',`Bằng chứng: ${feedback.evidence}`));
        if (feedback.trap_vi) box.append(el('p',`Lưu ý: ${feedback.trap_vi}`));
        if (feedback.selected_evidence) box.append(el('p',`Bạn đã chọn: ${feedback.selected_evidence} · ${feedback.evidence_match ? `khớp bằng chứng · ${feedback.correct ? 'định vị và hiểu đúng' : 'đã định vị; kiểm tra cách hiểu/paraphrase'}` : 'cần luyện định vị thông tin'}`));
        if (feedback.evidence) {
          addParaphraseSuggestions(box,question.prompt || '',feedback.evidence,item.id);
          addPhraseCard(box,question.prompt || '',feedback.evidence,item.id,'Đối chiếu câu hỏi ↔ bằng chứng; chọn cụm tương đương để ôn');
        }
        field.append(box);
      }
    }
    form.append(field);
  }
  let draft = null, queued = false;
  if (!result) {
    const submit = el('button','Nộp bài & xem lời giải','btn'); submit.type = 'submit'; form.append(submit);
    form.append(el('p','Câu bỏ trống được tính là chưa đúng.','footnote'));
    form.addEventListener('submit',async event => {
      event.preventDefault(); submit.disabled = true; stopAudio();
      const data = new FormData(form);
      try {
        const answers = Object.fromEntries([...inputs].map(([id,name]) => [id,data.get(name) || '']));
        const evidence = evidenceInputs.size ? Object.fromEntries([...evidenceInputs].map(([id,input]) => [id,input.value.trim()])) : undefined;
        const graded = await submitOrQueue('practice_submit',`/practice/${attempt.attempt_id}/submit`,{answers,evidence},`Bài luyện tập #${attempt.attempt_id}`);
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
    if (result.reading_wpm != null) summary.append(el('p',`${Math.round(result.reading_wpm)} từ/phút · gồm thời gian trả lời câu hỏi`));
    view.append(summary);
  }
  view.append(form);
  if (!result) draft = keepDraft(form,`practice:${attempt.attempt_id}`);
  if (result && audioLines.length) {
    const transcript = el('details',undefined,'card'); transcript.append(el('summary','Transcript'));
    const annotations = transcriptAnnotations(item,result,audioLines);
    const paragraphs = audioLines.map((line,index) => {
      const node = el('p',undefined,'transcript-line'), tags = annotations[index], notes = [];
      node.append(el('span',`${line.speaker ? `${line.speaker}: ` : ''}${line.text}`));
      if (tags.evidence.length) { node.classList.add('transcript-evidence'); notes.push(`Bằng chứng/đáp án · Câu ${tags.evidence.join(', ')}`); }
      if (tags.distractors.length) { node.classList.add('transcript-distractor'); notes.push(`Trùng phương án nhiễu · Câu ${tags.distractors.join(', ')}`); }
      if (notes.length) node.append(el('small',notes.join(' — '),'transcript-tags'));
      return node;
    });
    transcript.append(button('▶ Nghe kèm transcript',() => {
      transcript.open = true;
      speak(audioLines,.9,index => paragraphs.forEach((node,i) => { node.classList.toggle('transcript-active',i === index); }));
    },true),el('p','Các câu khớp bằng chứng/đáp án và cụm trùng phương án nhiễu được đánh dấu để đối chiếu với lời giải.','footnote'),...paragraphs);
    view.append(transcript);
    addListeningReview(view,item);
  }
  if (result) { addReflection(view,{attempt_id:attempt.attempt_id}); addItemVocab(view,item); }
}

async function renderResources() {
  const view = shell('Tài liệu từ website','Danh mục nguồn học TOEIC/IELTS. Mở tài liệu gốc tại website; điều kiện truy cập và quyền sử dụng theo từng nguồn.');
  const results = await Promise.all(['toeic','ielts'].map(exam => api(`/resources?exam=${exam}`)));
  if (!view.isConnected) return;
  const resources = [...new Map(results.flatMap(data => data.resources).map(r => [r.id,r])).values()];
  const providers = [...new Set(resources.map(r => r.provider))].sort();
  const exam = select([['','Cả hai kỳ thi'],['toeic','TOEIC'],['ielts','IELTS']]);
  const provider = select([['','Tất cả nguồn'],...providers.map(name => [name,name])]);
  const skill = select([['','Tất cả kỹ năng'],['listening','Nghe'],['reading','Đọc'],['writing','Viết'],['speaking','Nói']]);
  const search = el('input'); search.type = 'search'; search.placeholder = 'Tìm đề mẫu, Task 2, handbook…';
  const filters = el('div',undefined,'grid'), count = el('p',undefined,'muted'), list = el('div',undefined,'grid');
  filters.append(field('Kỳ thi tài liệu',exam),field('Nguồn tài liệu',provider),field('Kỹ năng tài liệu',skill),field('Tìm tài liệu',search));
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

async function renderLessons() {
  const view = shell('Thư viện bài học','Chiến lược làm bài và phương pháp học, giải thích bằng tiếng Việt.');
  const lessons = await api(`/lessons?exam=${profile.exam}`);
  if (!view.isConnected) return;
  for (const lesson of lessons) {
    const details = el('details',undefined,'card');
    const body = el('div',undefined,'lesson');
    if (lesson.body_html) body.innerHTML = lesson.body_html; // Server escapes raw HTML and blocks active/remote image URLs.
    else body.textContent = lesson.body_md;
    details.append(el('summary',lesson.title),body); view.append(details);
  }
  if (!lessons.length) view.append(el('p','Bài học đang được bổ sung.','empty'));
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
  const box = el('div',undefined,'diff');
  box.append(el('p',`Khớp văn bản: ${Math.round(data.accuracy * 100)}%`));
  const labels = {ending_spelling:'đuôi từ',possible_homophone:'có thể đồng âm',missing_function_word:'thiếu từ chức năng',missing:'thiếu từ',extra:'thừa từ',substitution:'khác từ'};
  for (const part of data.diff) {
    const token = el('span',part.category === 'correct' ? part.expected : `${part.actual || '∅'} → ${part.expected || '∅'}`,part.category === 'correct' ? 'diff-correct' : 'diff-error');
    token.title = labels[part.category] || 'Đúng'; box.append(token,document.createTextNode(' '));
  }
  box.append(el('p',data.note_vi,'footnote')); return box;
}

// The recorder owns its tracks, recognition session and temporary playback URL.
function recorder(view, transcript, duration, limit = 0) {
  const box = el('section',undefined,'audio stack');
  const status = el('p','Bản ghi chỉ lưu trong phiên này; có thể tải về trước khi rời trang.','footnote');
  const player = el('audio'); player.controls = true; player.hidden = true;
  const download = el('a','Tải bản ghi'); download.hidden = true;
  const recognitionOption = el('input'); recognitionOption.type = 'checkbox';
  const option = el('label',undefined,'option');
  option.append(recognitionOption,el('span','Tạo transcript tự động (tùy trình duyệt; âm thanh có thể được gửi tới dịch vụ nhận dạng của trình duyệt).'));
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognitionOption.disabled = !Recognition;
  let stream, media, recognition, url, timer, started, recordingRelease, live = true, textBefore = '';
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
      media.onstop = () => {
        if (!live) return;
        if (url) URL.revokeObjectURL(url);
        const blob = new Blob(chunks,{type:media.mimeType || 'audio/webm'});
        url = URL.createObjectURL(blob); player.src = url; player.hidden = false;
        download.href = url; download.download = `english-path-${Date.now()}.${blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'}`; download.hidden = false;
        status.textContent = 'Nghe lại, tự ghi nhận chỗ ngập ngừng rồi sửa transcript trước khi nộp.';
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
          textBefore = transcript.value.trim();
          recognition.onresult = event => {
            if (!live) return;
            const words = Array.from(event.results).map(result => result[0].transcript).join(' ');
            transcript.value = `${textBefore} ${words}`.trim(); transcript.dispatchEvent(new Event('input'));
          };
          recognition.onerror = () => { status.textContent = 'Nhận dạng giọng nói bị ngắt; bản ghi vẫn tiếp tục. Hãy tự sửa transcript.'; };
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
  box.append(option,el('p',Recognition ? 'Transcript tự động có thể sai. Chấm offline dùng văn bản, không phân tích phát âm.' : 'Trình duyệt chưa có nhận dạng giọng nói; nhập transcript sau khi nghe lại.','footnote'));
  const actions = el('div',undefined,'actions'); actions.append(startButton,stopButton); box.append(actions,status,player,download); view.append(box);
  cleanups.push(() => { live = false; stop(); player.pause(); if (url) URL.revokeObjectURL(url); });
  return {stop,isRecording:() => !!started,position:() => player.currentTime};
}

function addListeningReview(view, item) {
  const lines = practiceAudio(item);
  if (!lines.length) return;
  const box = el('section',undefined,'card stack'); box.append(el('h2','Nghe lại → chép chính tả → shadowing'));
  const line = select(lines.map((part,index) => [String(index),`Câu ${index + 1}${part.speaker ? ` · ${part.speaker}` : ''}`]));
  const speed = select([['0.8','0.8×'],['1','1.0×'],['1.1','1.1×']]);
  const text = el('textarea'); text.rows = 3; text.maxLength = 4000;
  const result = el('div');
  line.dataset.kb = 'line'; speed.dataset.kb = 'speed';
  box.append(field('Chọn câu',line),field('Tốc độ',speed),kbMark(button('▶ Nghe câu này',() => speak([lines[Number(line.value)]],Number(speed.value))),'play'),field('Chép lại câu bạn nghe được',text),button('Đối chiếu',async () => {
    const data = await api('/dictation','POST',{item_id:item.id,line_index:Number(line.value),text:text.value});
    if (box.isConnected) result.replaceChildren(renderDiff(data));
  }),result);
  const transcript = el('textarea'); transcript.rows = 2;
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
    box.append(el('p',`Thẻ ${index + 1}/${data.cards.length} · ${card.direction === 'en_vi' ? 'Anh → Việt' : 'Việt → Anh'}`,'eyebrow'),el('h2',card.direction === 'en_vi' ? word.word : word.meaning_vi));
    const answer = el('div'); answer.hidden = true;
    answer.append(el('p',card.direction === 'en_vi' ? word.meaning_vi : word.word),el('p',word.ipa),el('p',card.context),el('p',word.example_vi || ''));
    answer.append(button('Nghe cụm từ',() => speak([{text:word.collocations?.[0] || word.word}]),true));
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
    box.append(button('Lật thẻ',() => { answer.hidden = false; experience?.animate(box,'flip'); }),answer);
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
      option.append(input,el('span',`${label}${!hideOptions && question.options?.[index] ? `. ${question.options[index]}` : ''}`)); fieldset.append(option);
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
  if (item.context) view.append(el('p',item.context,'passage'));
  if (item.image_description && !item.image) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
  if (item.graphic) view.append(el('pre',item.graphic,'passage'));
  for (const passage of item.passages || []) {
    if (passage.label) view.append(el('h3',passage.label));
    view.append(el('div',passage.text,'passage'));
  }
}

function appendImage(view, filename) {
  const image = el('img'); image.src = `/api/assets/${encodeURIComponent(filename)}`; image.alt = 'Tranh minh họa cho câu hỏi'; image.className = 'task-image'; view.append(image);
}

async function renderErrors() {
  page = 'errors';
  const view = shell('Sổ lỗi sai','Câu sai quay lại sau 1 ngày, rồi sau mỗi lượt đúng được hẹn thêm 3 và 7 ngày. Sai lại sẽ bắt đầu vòng ôn mới.');
  const data = await api('/errors');
  if (!view.isConnected) return;
  const rows = data.errors.filter(row => row.item?.exam === profile.exam);
  if (!rows.length) view.append(el('p','Chưa có câu sai cần ôn cho kỳ thi này.','empty'));
  for (const row of rows) {
    const item = row.item, question = item.questions.find(q => q.id === row.question_id);
    if (!question) continue;
    const box = el('details',undefined,'card');
    box.append(el('summary',`${item.title} · ${row.due ? 'Đến hạn' : `Hẹn ${row.due_at}`} · Lượt ${row.stage + 1}/3`));
    appendContext(box,item);
    if (practiceAudio(item).length) box.append(button('Nghe lại',() => speak(practiceAudio(item)),true));
    const form = el('form'); form.append(questionField(question,'response','',!row.due,item.options_audio_only));
    const submit = el('button','Trả lời & đối chiếu','btn'); submit.type = 'submit'; submit.disabled = !row.due; form.append(submit); box.append(form);
    form.addEventListener('submit',async event => {
      event.preventDefault(); submit.disabled = true;
      try {
        const result = await api('/errors/review','POST',{item_id:row.item_id,question_id:row.question_id,stage:row.stage,response:new FormData(form).get('response') || ''});
        const feedback = el('div',undefined,`feedback${result.correct ? ' correct' : ''}`);
        feedback.append(el('strong',`${result.correct ? 'Đúng' : 'Cần xem lại'} · ${result.answer}`),el('p',result.explanation_vi),el('p',result.evidence),el('p',result.resolved ? 'Đã hoàn thành vòng ôn.' : `Ôn tiếp: ${result.due_at}`));
        form.replaceChildren(feedback); box.open = true;
      } catch (error) { showError(error); submit.disabled = false; }
    });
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

async function renderTests(offset = 0) {
  page = 'tests';
  const view = shell('Thi thử & chẩn đoán','Bài thi có giờ, lưu nháp lên server và mở lời giải sau khi nộp.');
  const form = el('form',undefined,'card stack');
  const skill = select([['general','Nghe + Đọc'],['listening','Nghe'],['reading','Đọc']]);
  const mode = select([['mini','Thi thử ngắn'],['full','Đề đầy đủ Nghe/Đọc'],['diagnostic','Chẩn đoán đầu vào']]);
  const submit = el('button','Bắt đầu bài mới','btn'); submit.type = 'submit';
  form.append(field('Kỹ năng',skill),field('Chế độ',mode),el('p','Audio TTS cấp một lượt cho mỗi bài nghe. Kiểm tra loa và giọng tiếng Anh trước khi bắt đầu. Đề đầy đủ Nghe + Đọc khóa từng phần theo đồng hồ server: làm Nghe trước, sau đó chuyển sang Đọc. Bài mini/chẩn đoán dùng tổng thời gian.','footnote'),submit);
  form.addEventListener('submit',async event => {
    event.preventDefault(); submit.disabled = true;
    try {
      const data = await api('/tests','POST',{exam:profile.exam,skill:skill.value,mode:mode.value});
      testIds(ids => [...new Set([...ids,data.attempt_id])]);
      if (view.isConnected) renderTest(data);
    } catch (error) { showError(error); } finally { submit.disabled = false; }
  });
  view.append(form);
  const audio = el('section',undefined,'card'); audio.append(button('▶ Kiểm tra giọng đọc',() => speak([{text:isZh() ? '欢迎。请确认您能清楚地听到这段录音。' : 'Welcome. Please check that you can hear this recording clearly.',voice:voiceTag()}]),true)); view.append(audio);
  const diagnostic = el('section',undefined,'card');
  diagnostic.append(el('h2','Chẩn đoán đủ 4 kỹ năng'),el('p','Chẩn đoán riêng Nghe hoặc Đọc có 30 phút mỗi kỹ năng. Nghe + Đọc là bài sàng lọc ngắn chung 30 phút, không thay thế hai phiên riêng. Làm thêm một bài Viết và Nói với tùy chọn cập nhật đầu vào; điểm dựa trên văn bản, chưa đo phát âm.'),button('Chẩn đoán Viết',() => renderTasks('writing',true),true),button('Chẩn đoán Nói',() => renderTasks('speaking',true),true));
  view.append(diagnostic);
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
  const view = shell(`Bài thi #${data.attempt_id}`,`${data.exam.toUpperCase()} · ${skillNames[data.skill]} · ${data.mode} · ${clock(data.duration_sec)}`);
  const result = data.result, answers = structuredClone(data.answers || {});
  const form = el('form'), bar = el('div',undefined,'test-bar card');
  const timer = el('strong',result ? 'Đã hoàn thành' : ''), status = el('span',result ? '' : 'Nháp được lưu khi bạn đổi đáp án.','muted');
  const submit = el('button','Nộp bài','btn'); submit.type = 'submit';
  bar.append(timer,status); if (!result) bar.append(submit); form.append(bar); view.append(form);
  const startedAt = performance.now();
  let closed = !!result, submitting = false, retryAfter = 0;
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
      const graded = await api(`/tests/${data.attempt_id}/submit`,'POST',{answers:expired ? {} : answers});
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
        platform?.queue.add({kind:'test_submit',path:`/tests/${data.attempt_id}/submit`,body:{answers:expired ? {} : answers},label:`Bài thi #${data.attempt_id}`,attempt:data.attempt_id});
        closed = true; if (pendingSave === flush) pendingSave = null; disableAnswers(true);
        if (view.isConnected) { showError(new Error('Đang offline — bài thi đã lưu trong hàng đợi và sẽ tự nộp khi có mạng.')); status.textContent = 'Bài đã vào hàng đợi, sẽ tự nộp khi có mạng.'; }
        return;
      }
      retryAfter = performance.now() + 5000;
      if (view.isConnected) { showError(error); status.textContent = expired ? 'Hết giờ. Chưa tải được kết quả; sẽ thử lại.' : 'Chưa nộp được. Hãy kiểm tra kết nối rồi nộp lại.'; }
      if (!expired) disableAnswers(false);
    } finally { submitting = false; }
  }
  form.addEventListener('submit',event => { event.preventDefault(); void finish(); });
  let number = 0;
  for (const item of data.items) {
    const section = el('section',undefined,'card test-item');
    section.dataset.skill = item.skill;
    section.append(el('h2',`${skillNames[item.skill]} · ${item.section} · ${item.title}`)); appendContext(section,item);
    if (item.skill === 'listening') {
      if (result) section.append(button('Nghe lại',() => speak(practiceAudio(item)),true));
      else {
        const played = data.audio_claimed.includes(item.id);
        const play = button(played ? 'Đã cấp audio · không phát lại' : '▶ Nghe một lượt',async () => {
          if (isZh() ? !(await zh.ready()) : speechConfig?.engine !== 'supertonic3' && (!window.speechSynthesis || !window.SpeechSynthesisUtterance)) throw new Error(isZh() ? 'Chưa có giọng đọc tiếng Trung (zh-CN) nên không thể làm phần nghe có giờ. Cài giọng hoặc dùng Edge, rồi thử lại.' : 'Trình duyệt chưa có TTS. Kiểm tra giọng đọc trước khi nhận audio.');
          // tick() re-enables section buttons every 250ms; keep this one locked while the one-time claim is in flight.
          play.dataset.keepDisabled = 'true';
          let audio;
          try { audio = await api(`/tests/${data.attempt_id}/audio`,'POST',{item_id:item.id}); }
          catch (error) { play.dataset.keepDisabled = 'false'; throw error; }
          play.textContent = 'Đã cấp audio · không phát lại'; play.dataset.keepDisabled = 'true';
          if (!view.isConnected || closed) return;
          speak(practiceAudio({...item,audio_script:audio.audio_script,questions:audio.questions.length ? audio.questions : item.questions}));
        });
        play.disabled = played; play.dataset.keepDisabled = String(played); section.append(play);
      }
    }
    for (const question of item.questions) {
      const name = `answer-${++number}`;
      const feedback = result?.feedback.find(f => f.item_id === item.id && f.id === question.id);
      const fieldset = questionField({...question,prompt:`${number}. ${question.prompt || 'Chọn câu trả lời đúng'}`},name,feedback?.response || answers[item.id]?.[question.id] || '',!!result,item.options_audio_only && !result);
      if (!result) fieldset.addEventListener('input',event => {
        answers[item.id] ||= {}; answers[item.id][question.id] = event.target.value;
        void saver.update(answers).catch(error => { if (view.isConnected) showError(error); });
      });
      if (feedback) {
        const box = el('div',undefined,`feedback${feedback.correct ? ' correct' : ''}`);
        box.append(el('strong',`${feedback.correct ? 'Đúng' : 'Cần xem lại'} · ${feedback.answer}`),el('p',feedback.explanation_vi));
        if (feedback.evidence) box.append(el('p',`Bằng chứng: ${feedback.evidence}`));
        if (feedback.trap_vi) box.append(el('p',`Lưu ý: ${feedback.trap_vi}`));
        fieldset.append(box);
      }
      section.append(fieldset);
    }
    form.append(section);
    if (result && practiceAudio(item).length) {
      section.append(details('Transcript',practiceAudio(item).map(line => `${line.speaker || ''}: ${line.text}`).join('\n')));
    }
  }
  if (result) {
    const summary = el('section',undefined,'card hero');
    summary.append(el('h2',`${result.correct}/${result.total} câu đúng`));
    if (result.score.value != null) summary.append(el('p',`Điểm tham khảo: ${result.score.value}`));
    for (const [skill,score] of Object.entries(result.scores)) summary.append(el('p',`${skillNames[skill]}: ${score.correct}/${score.total} · ${score.score.value} (ước tính)`));
    summary.append(el('p',result.score.note_vi),el('small',`${result.expired ? 'Hết giờ: chấm theo nháp đã lưu. ' : ''}${result.note_vi}`)); view.insertBefore(summary,form);
    addReflection(view,{attempt_id:data.attempt_id});
    view.append(button('← Chọn bài thi',() => navigate('tests'),true)); return;
  }
  const windows = data.section_windows || [];
  const windowKey = now => windows.filter(w => now >= w.starts_at && now < w.deadline).map(w => w.skill).join(',');
  const initialWindow = windowKey(data.server_now); let transitioning = false;
  function tick() {
    if (closed) return;
    const remaining = remainingTime(data.deadline,data.server_now,startedAt);
    const now = data.deadline - remaining, current = windows.find(w => now >= w.starts_at && now < w.deadline);
    timer.textContent = current ? `${skillNames[current.skill]} còn ${clock(current.deadline-now)} · Tổng ${clock(remaining)}` : `Còn ${clock(remaining)}`;
    for (const section of form.querySelectorAll('.test-item')) {
      const window = windows.find(w => w.skill === section.dataset.skill), locked = !!window && (now < window.starts_at || now >= window.deadline);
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

async function renderTasks(skill, diagnostic = false) {
  page = skill; go(`#/${skill}`);
  const view = shell(`${diagnostic ? 'Chẩn đoán' : 'Luyện'} ${skillNames[skill]}`,'Chọn đề, thực hành, tự kiểm tra và sửa lại theo phản hồi. Khi chẩn đoán, bài mẫu chỉ mở sau khi nộp.');
  const [data,history] = await Promise.all([api(`/tasks?exam=${profile.exam}&skill=${skill}`),api('/submissions')]);
  if (!view.isConnected) return;
  const mode = el('input'); mode.type = 'checkbox'; mode.checked = diagnostic;
  const option = el('label',undefined,'option'); option.append(mode,el('span','Dùng bài này để cập nhật ước tính đầu vào (chấm văn bản tham khảo).')); view.append(option);
  if (!data.tasks.length) view.append(el('p','Chưa có đề cho kỹ năng này.','empty'));
  const grid = el('div',undefined,'grid');
  for (const task of data.tasks) {
    const card = el('section',undefined,'card');
    card.append(el('small',task.shared ? 'Phát âm tiếng Anh chung · không dùng chẩn đoán' : task.section),el('h3',task.title),el('p',task.topic || '', 'muted'),button('Mở đề',() => renderTaskEditor(task,null,task.shared ? false : mode.checked))); grid.append(card);
  }
  view.append(grid,el('h2','Bài đã nộp','section-header'));
  for (const submission of history.submissions.filter(s => s.exam === profile.exam && s.skill === skill)) {
    const row = el('div',undefined,'row');
    row.append(el('span',`${submission.section} · ${submission.created_at}${submission.parent_id ? ' · Bản sửa' : ''}`),button(`Xem bài #${submission.id}`,() => openSubmission(submission.id),true)); view.append(row);
  }
  if (skill === 'speaking') {
    const recent = history.submissions.filter(s => s.exam === profile.exam && s.skill === skill).slice().reverse();
    const byTask = new Map(); for (const s of recent) { if (!byTask.has(s.task_id)) byTask.set(s.task_id,[]); byTask.get(s.task_id).push(s); }
    for (const [taskId,rounds] of byTask) if (rounds.length >= 2) {
      const title = data.tasks.find(task => task.id === taskId)?.title || 'Bài nói đã nộp';
      view.append(progressChart(`Cùng chủ đề ${title} · tốc độ`,rounds.map(s => ({label:`#${s.id} · ${s.metrics.duration_sec}s`,value:Math.round(s.metrics.wpm)})),'từ/phút'),progressChart('Từ đệm trong các lượt (không đo khoảng dừng)',rounds.map(s => ({label:`#${s.id}`,value:s.metrics.fillers})),'lần'));
    }
  }
}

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

function renderTaskEditor(task, parent = null, diagnostic = false) {
  page = task.topic_id ? 'topics' : task.skill;
  go(`#/task/${slug(task.id)}`); platform?.recent.set('task',task.id,task);
  const view = shell(task.title,`${task.foundation ? 'Nền tảng dùng chung' : task.exam.toUpperCase()} · ${skillNames[task.skill]} · ${parent ? 'Sửa bài đã nộp' : diagnostic ? 'Chẩn đoán đầu vào' : 'Thực hành'}`);
  if (diagnostic) experience?.setExam(true);
  view.append(button(task.topic_id ? '← Về chủ đề' : '← Chọn đề',() => task.topic_id ? openTopic(task.topic_id) : renderTasks(task.skill,diagnostic),true),el('div',task.prompt,'passage'));
  if (task.image) appendImage(view,task.image);
  if (task.data && !(task.image && ['w_picture','s_describe_picture'].includes(task.section))) view.append(el('pre',task.data,'passage'));
  if (task.questions?.length) for (const question of task.questions) view.append(el('p',question));
  if (task.keywords?.length) view.append(el('p',`Từ gợi ý: ${task.keywords.join(' · ')}`));
  if (task.outline_vi) view.append(details('Gợi ý lập dàn ý',task.outline_vi));
  if (task.tips_vi) view.append(details('Chiến lược làm bài',task.tips_vi));
  if (task.useful_language?.length) view.append(details('Cụm từ hữu ích',task.useful_language.join('\n')));
  const form = el('form',undefined,'card stack'), text = el('textarea');
  text.rows = 14; text.maxLength = 30000; text.required = true; text.value = parent?.text || '';
  text.placeholder = task.skill === 'speaking' ? 'Nghe bản ghi rồi nhập hoặc sửa transcript tiếng Anh tại đây…' : 'Viết bài tiếng Anh tại đây…';
  const duration = el('input'); duration.type = 'number'; duration.min = task.skill === 'speaking' ? 1 : 0; duration.max = 14400; duration.step = 1; duration.value = parent?.metrics?.duration_sec || ''; duration.required = task.skill === 'speaking';
  const counter = el('p',undefined,'muted');
  const unit = isZh() ? 'chữ' : 'từ';
  const updateCount = () => { counter.textContent = `${isZh() ? zh.countChars(text.value) : text.value.trim() ? text.value.trim().split(/\s+/u).length : 0} ${unit}${task.min_words ? ` · Mục tiêu ${task.min_words} ${unit}` : ''}`; };
  if (isZh()) text.lang = 'zh-CN';
  text.addEventListener('input',updateCount); updateCount();
  const outline = el('textarea'); outline.rows = 3; outline.placeholder = 'Ý chính → lý do → ví dụ';
  form.append(field('Dàn ý riêng (không chấm, không lưu)',outline),field(task.skill === 'speaking' ? 'Transcript có thể chỉnh sửa' : 'Bài làm',text),counter,field('Thời lượng thực hành (giây)',duration));
  if (task.skill === 'writing') {
    const scaffold = el('details',undefined,'card'); scaffold.append(el('summary','Điền khung trước khi viết độc lập'));
    const parts = genreParts(task), fields = parts.map(label => { const input = el('textarea'); input.rows = 2; scaffold.append(field(label,input)); return input; });
    scaffold.append(button('Chuyển khung thành dàn ý',() => { outline.value = fields.map((input,i) => `${parts[i]}: ${input.value}`).join('\n'); },true)); form.prepend(scaffold);
    if (!diagnostic) {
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
    form.append(field('Lặp cùng chủ đề: chọn giới hạn rồi ghi từng lượt',limit));
    capture = recorder(form,text,duration,() => Number(limit.value));
    form.append(field('Tự nghe: đánh dấu thời điểm ngập ngừng/âm cuối và cách sửa',selfReview),button('Đánh dấu thời điểm đang nghe',() => { selfReview.value += `${selfReview.value ? '\n' : ''}${clock(capture.position())}: `; selfReview.focus(); },true));
    form.append(el('p','Mỗi lượt nói có thể nộp thành một phiên bản mới để so sánh WPM và từ đệm. Tải bản ghi trước khi nộp.','footnote'));
  } else {
    addCountdown(form,(task.time_minutes || (task.exam === 'ielts' ? (/1/.test(task.section) ? 20 : 40) : 30)) * 60,'Thời gian viết');
    // Fallback is 30 minutes for TOEIC and HSK alike; an HSK task states its own time_minutes from the blueprint.
  }
  for (const label of task.skill === 'writing' ? ['Đã trả lời đúng yêu cầu và có ý chính rõ ràng','Đã kiểm tra bố cục, từ nối và ví dụ','Đã kiểm tra từ vựng, thì và số ít/số nhiều'] : ['Đã nghe lại bản ghi và đánh dấu chỗ ngập ngừng','Đã sửa transcript theo đúng lời mình nói']) {
    const check = el('input'); check.type = 'checkbox'; check.required = true;
    const row = el('label',undefined,'option'); row.append(check,el('span',label)); form.append(row);
  }
  const submit = el('button','Nộp & nhận phản hồi offline','btn'); submit.type = 'submit'; form.append(submit);
  const pending = {};
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (capture?.isRecording()) { showError(new Error('Dừng ghi và nghe lại bản ghi trước khi nộp.')); return; }
    if (new TextEncoder().encode(text.value).length > 30000) { showError(new Error('Bài làm vượt giới hạn 30000 byte.')); return; }
    submit.disabled = true; let queued = false;
    try {
      // The server dedupes by client_id, so a resend (lost response, offline queue) can never create a second copy; same content keeps the same id.
      const signature = JSON.stringify([text.value,duration.value,selfReview.value]);
      if (pending.signature !== signature) Object.assign(pending,{signature,id:crypto.randomUUID()});
      const result = await submitOrQueue('submission','/submissions',{task_id:task.id,text:text.value,duration_sec:duration.value ? Number(duration.value) : undefined,parent_id:parent?.id,diagnostic,self_review:selfReview.value,client_id:pending.id},`Bài ${skillNames[task.skill]} «${task.title}»`);
      if (!result) { queued = true; return; }
      draft?.clear();
      if (view.isConnected) {
        if (task.topic_id) result.task.topic_id = task.topic_id;
        await renderSubmission(result);
        experience?.feedback('complete','Bạn đã hoàn thành một lượt thực hành. Đọc phản hồi rồi chọn một điểm để cải thiện nhé.',`submission:${result.id}`);
      }
    } catch (error) { showError(error); } finally { submit.disabled = queued; }
  });
  view.append(form);
  const draft = keepDraft(form,`task:${task.id}:${parent?.id || 0}`);
  const leave = event => { if (text.value.trim() !== (parent?.text || '').trim()) { event.preventDefault(); event.returnValue = ''; } };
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

async function renderSubmission(data) {
  page = data.task.topic_id ? 'topics' : data.task.skill;
  go(`#/submission/${data.id}`);
  const view = shell('Phản hồi bài làm',`${data.task.title} · Bài #${data.id}${data.parent_id ? ` · Sửa từ #${data.parent_id}` : ''}`);
  const heuristic = data.heuristic, metrics = data.metrics;
  const hero = el('section',undefined,'card hero');
  hero.append(el('h2',data.task.foundation ? 'Phản hồi luyện ngôn ngữ' : `Khoảng văn bản tham khảo: ${rangeText(heuristic.band_range)}`),el('p',data.task.foundation ? 'Bài theo chủ đề, không quy đổi thành điểm thi.' : isZh() ? 'Tín hiệu văn bản tham khảo. Không phải điểm HSK/HSKK chính thức.' : 'Thang 0–9 từ dấu hiệu văn bản. Không phải điểm thi chính thức hay điểm TOEIC Writing/Speaking.'),el('p',`${metrics.word_count} ${isZh() ? 'chữ' : 'từ'} · ${metrics.paragraphs} đoạn${data.task.skill === 'speaking' ? ` · ${Math.round(metrics.wpm)} từ/phút · ${metrics.fillers} từ đệm` : ''}`));
  for (const note of heuristic.feedback_vi) hero.append(el('p',note,'muted'));
  view.append(hero,details('Bài đã nộp',data.text));
  const names = {task_response:'Đáp ứng yêu cầu (dấu hiệu văn bản)',coherence:'Mạch lạc',lexical_resource:'Vốn từ',grammar:'Ngữ pháp',fluency_text_proxy:'Trôi chảy (ước tính văn bản)',pronunciation:'Phát âm'};
  const table = el('table'), body = el('tbody');
  for (const [name,value] of Object.entries(heuristic.criteria)) { const row = el('tr'); row.append(el('th',names[name] || name),el('td',rangeText(value))); body.append(row); }
  table.append(body); const criteria = el('section',undefined,'card'); criteria.append(el('h2','Theo tiêu chí'),table); view.append(criteria);
  const focused = heuristic.focused_errors?.length ? heuristic.focused_errors : heuristic.errors.slice(0,3);
  const errors = el('section',undefined,'card'); errors.append(el('h2','Tập trung sửa tối đa 3 nhóm lỗi'));
  if (!focused.length) errors.append(el('p','Chưa phát hiện mẫu lỗi trong bộ quy tắc; hãy tiếp tục tự kiểm tra nội dung và ngữ pháp.'));
  for (const error of focused) errors.append(el('p',`${error.original} → ${error.correction}`),el('p',error.explanation_vi,'muted'));
  for (const exercise of heuristic.next_exercises || []) errors.append(el('p',`• ${exercise}`));
  view.append(errors,details('Bản sửa theo quy tắc — cần tự kiểm tra',heuristic.corrected_text));
  if (metrics.read_aloud) view.append(renderDiff(metrics.read_aloud));
  let comparison = data.comparison;
  if (!comparison && data.parent_id) {
    try {
      const parent = await api(`/submissions/${data.parent_id}`);
      comparison = {before_metrics:parent.metrics,before_heuristic:parent.heuristic,after_metrics:metrics,after_heuristic:heuristic};
    } catch (error) { if (view.isConnected) showError(error); }
  }
  if (!view.isConnected) return;
  if (comparison) {
    const box = el('section',undefined,'card'); box.append(el('h2','So sánh trước → sau'),el('p',`Số từ: ${comparison.before_metrics.word_count} → ${metrics.word_count}`));
    if (!data.task.foundation) box.append(el('p',`Khoảng tham khảo: ${rangeText(comparison.before_heuristic.band_range)} → ${rangeText(comparison.after_heuristic.band_range)}`));
    if (data.task.skill === 'speaking') box.append(el('p',`Từ/phút: ${Math.round(comparison.before_metrics.wpm)} → ${Math.round(metrics.wpm)} · Từ đệm: ${comparison.before_metrics.fillers} → ${metrics.fillers}`));
    view.append(box);
  }
  if (heuristic.self_review) view.append(details('Tự nhận xét trước khi xem phản hồi',heuristic.self_review));
  for (const sample of data.samples || []) view.append(data.task.skill === 'writing' ? structuredModel(data.task,sample) : details(`Bài mẫu ${sample.score}`,`${sample.text}\n\n${sample.comment_vi}`));
  if (data.task.skill === 'speaking' && data.samples?.length) {
    const gap = el('section',undefined,'grid card'); gap.append(details('Lời mình nói',data.text),details('Đối chiếu bài mẫu; chọn cụm để nói lại',data.samples[0].text)); view.append(gap);
  }
  for (const phrase of data.task.useful_language || []) addPhraseCard(view,phrase,'',undefined,`Ôn cụm: ${phrase}`);
  view.append(button('Sửa bài & nộp phiên bản tiếp theo',() => renderTaskEditor(data.task,data)),button(data.task.topic_id ? '← Về chủ đề' : '← Danh sách đề',() => data.task.topic_id ? openTopic(data.task.topic_id) : renderTasks(data.task.skill),true));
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
  const card = el('section',undefined,'card stack');
  card.append(el('h2',w.term),el('p',[w.ipa,w.part_of_speech].filter(Boolean).join(' · ')),el('p',w.meaning_vi));
  const image = courseImage(w.image_url,`Minh họa: ${w.term}`); if (image) card.append(image);
  if (w.example_en) card.append(el('p',w.example_en));
  if (w.example_vi) card.append(el('p',w.example_vi,'muted'));
  card.append(button('Nghe từ & ví dụ',() => speak([{text:w.term},...(w.example_en ? [{text:w.example_en}] : [])]),true));
  if (w.progress) card.append(el('small',`Cấp ${w.progress.level}/5 · ${w.progress.reps} lượt ôn · Đến hạn ${new Date(w.progress.due_at*1000).toLocaleString('vi-VN')}`));
  return card;
}

async function renderCourses() {
  page = 'courses'; go('#/courses');
  const view = shell('Khóa từ vựng','Học theo nhóm 5 từ: xem thẻ → tự nhớ lại → nghe/chọn/gõ → ôn khi đến hạn.');
  const data = await api('/courses'); if (!view.isConnected) return;
  const actions = el('div',undefined,'actions');
  actions.append(button(`Ôn ${data.due} từ đến hạn`,() => startCourseSession('review'),true),button('Sổ tay từ đã học',() => renderCourseNotebook(),true),button('Xếp hạng từ vựng',renderCourseRanking,true));
  actions.firstChild.disabled = data.due === 0;
  view.append(el('p',`${data.courses.length} khóa · ${data.courses.reduce((n,r) => n+r.words,0).toLocaleString('vi-VN')} mục từ · Đã học ${data.learned}`,'card'),actions);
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
  const data=await api('/grammar');if(!view.isConnected)return;
  const topic=select([['','Trộn các chủ điểm'],...data.topics.map(r=>[r.topic.id,`${r.topic.name_vi} · level ${r.topic.level}`])]);topic.value=grammarTopic;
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
  ]){const card=el('section',undefined,'card stack');card.append(el('h2',name),el('p',description),button(mode==='review'?'Mở lượt ôn':'Bắt đầu chơi',async()=>{const state=await api('/grammar/sessions','POST',{mode,...(grammarTopic?{topic_id:grammarTopic}:{})});if(view.isConnected)renderGrammarSession(state);}));if(mode==='review'&&!data.mistakes&&!data.due)card.lastChild.disabled=true;modes.append(card);}
  view.append(modes,details('Cách học để nhớ lâu','Mỗi lượt tối đa 8 câu mới/ôn, câu sai quay lại cuối hàng đợi tối đa hai lần. Chỉ lần trả lời đầu của mỗi câu trong lượt được ghi vào tỷ lệ đúng. Lịch ôn 1–3–7–14–30 ngày tăng tối đa một nấc mỗi ngày; trả lời sai hẹn lại ngày mai. Xem gợi ý khi cần nhưng hãy thử tự nhớ trước. Tỷ lệ đúng phản ánh lượt luyện, không phải điểm TOEIC/IELTS hay chứng nhận thành thạo.'));
  const grid=el('div',undefined,'grid');
  for(const row of data.topics){const card=el('section',undefined,'card stack'),p=row.topic;card.append(el('h2',p.name_vi),el('small',`Level ${p.level} · Đã luyện ${row.practised}/${row.total} câu · Đúng lần đầu ${row.correct}/${row.attempts} · Lỗi cần ôn ${row.mistakes}`),el('p',p.rule_vi),button('Luyện chủ điểm này',async()=>{grammarTopic=p.id;const state=await api('/grammar/sessions','POST',{mode:'mix',topic_id:p.id});if(view.isConnected)renderGrammarSession(state);}));grid.append(card);}view.append(el('h2','Tiến độ theo chủ điểm'),grid);
}
async function openGrammarSession(id){const previous=root.firstElementChild,state=await api(`/grammar/sessions/${id}`);if(previous?.isConnected)renderGrammarSession(state);}
function renderGrammarSession(state){
  page='grammar';if(!state.complete)go(`#/grammar/${state.id}`);const view=shell(state.complete?'Hoàn thành lượt ngữ pháp':'Phòng luyện ngữ pháp','Đọc ngữ cảnh, tự thử trước khi mở gợi ý. Lượt đang làm được lưu theo tài khoản.');
  view.append(button('← Game ngữ pháp',renderGrammar,true));
  if(state.complete){const box=el('section',undefined,'card hero stack');box.append(el('h2',`Đúng lần đầu ${state.first_correct}/${state.total} câu`),el('p','Các câu cần ôn đã được lưu. Đừng chỉ học thuộc đáp án: hãy nói một câu mới dùng cùng quy tắc.'),button('Chọn lượt tiếp theo',renderGrammar));view.append(box);return;}
  const q=state.question,header=el('div',undefined,'grammar-score'),progress=el('progress',undefined,'grammar-progress');progress.max=state.total;progress.value=state.answered_first;progress.setAttribute('aria-label','Số câu đã thử lần đầu');
  header.append(el('strong',`${q.topic} · Level ${q.level}`),el('span',`Đã thử ${state.answered_first}/${state.total} câu · Còn ${state.remaining} lượt${q.retry?' · Câu luyện lại':''}`),progress);view.append(header);
  const card=el('section',undefined,'card stack grammar-question'),form=el('form',undefined,'stack');
  const prompt=el('h2',q.prompt);prompt.tabIndex=-1;card.append(el('p',({choose:'Chọn dạng đúng',build:'Xếp câu đúng',fix:'Thám tử sửa lỗi'})[q.kind],'eyebrow'),prompt,details('Gợi ý quy tắc',q.tip_vi));
  let answer=()=>'',ordered=[];const controls=[];
  if(q.kind==='choose'){
    const choices=el('div',undefined,'stack');choices.dataset.kbChoices='';for(const text of q.choices){const option=el('label',undefined,'option'),radio=el('input');radio.type='radio';radio.name='choice';radio.value=text;radio.required=true;controls.push(radio);option.append(radio,el('span',text));choices.append(option);}answer=()=>form.querySelector('input[name=choice]:checked')?.value||'';form.append(choices);
  }else if(q.kind==='fix'){
    const input=el('textarea');input.rows=3;input.required=true;input.maxLength=1000;input.autocomplete='off';input.spellcheck=false;answer=()=>input.value;controls.push(input);form.append(field('Câu đã sửa',input),el('small','Viết lại cả câu. Không chấm viết hoa và dấu chấm/phẩy; hãy giữ nghĩa và tập trung quy tắc đang luyện.'));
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
  const data = await api(`/course-lessons/${encodeURIComponent(id)}`); if (!view.isConnected) return;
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
  if (!previous?.isConnected) return;
  page = 'courses'; const view = shell(mode === 'learn' ? 'Làm quen 5 từ' : 'Ôn từ đến hạn','Trả lời sai sẽ gặp lại; mỗi từ chỉ được cập nhật lịch một lần trong lượt.');
  const box = el('div',undefined,'stack'); view.append(box);
  if (mode !== 'learn') return runCourseQuiz(data.id,view,box,mode,lessonId,topicId);
  let index = 0;
  function preview() {
    box.replaceChildren();
    if (index >= data.preview.length) { box.append(el('p','Đã xem hết thẻ. Thử nhớ lại mà không nhìn nghĩa.'),button('Bắt đầu kiểm tra',() => runCourseQuiz(data.id,view,box,mode,lessonId,topicId))); return; }
    const w = data.preview[index], card = el('section',undefined,'card flashcard stack');
    card.append(el('p',`Thẻ ${index+1}/${data.preview.length}`,'eyebrow'),el('h2',w.term),el('p',`${w.ipa} · ${w.part_of_speech}`));
    const back = el('div',undefined,'stack'); back.hidden = true;
    back.append(el('p',w.meaning_vi),el('p',w.example_en),el('p',w.example_vi));
    const image = courseImage(w.image_url,w.term);if (image) back.append(image);
    back.append(button('Thẻ tiếp',() => {index++;preview();}));
    card.append(button('Nghe từ',() => speak([{text:w.term}]),true),button('Lật thẻ',() => {back.hidden=false;experience?.animate(card,'flip');}),button('Mình đã thuộc từ này',async () => {
      await api(`/course-sessions/${data.id}/known`,'POST',{word_id:w.id});index++;preview();
    },true),back);box.append(card);
  }
  preview();
}

async function runCourseQuiz(id,view,box,mode,lessonId,topicId) {
  const state = await api(`/course-sessions/${id}`); if (!view.isConnected) return;
  box.replaceChildren();
  box.append(el('p',`Đã nhớ đúng ${state.completed}/${state.total} từ`,'eyebrow'));
  if (!state.question) {
    const complete = el('h2','Hoàn thành lượt học!'); complete.tabIndex = -1;
    box.append(complete,el('p','Các từ đã được lưu vào sổ tay và lịch ôn FSRS.'),button('Về khóa từ vựng',renderCourses)); complete.focus();
    if (topicId) box.append(button('Về chủ đề / học nhóm tiếp',() => openTopic(topicId),true));
    else if (mode === 'learn') box.append(button('Về bài học / học nhóm tiếp',() => openCourseLesson(lessonId),true));
    return;
  }
  const q = state.question, card = el('section',undefined,'card stack');
  card.append(el('p',q.kind === 'en2vi' ? 'Chọn nghĩa tiếng Việt' : q.kind === 'listen' ? 'Nghe và chọn từ đúng' : 'Gõ từ tiếng Anh','eyebrow'),el('h2',q.prompt));
  if (q.audio_text) card.append(button('Nghe lại',() => speak([{text:q.audio_text}]),true));
  const controls = el('div',undefined,'stack'),feedback = el('div',undefined,'stack'); controls.dataset.kbChoices = '';
  async function submit(answer) {
    const data = await api(`/course-sessions/${id}/answer`,'POST',{turn:state.turn,answer}); if (!view.isConnected) return;
    controls.replaceChildren();stopAudio();
    const next = button('Tiếp tục',() => runCourseQuiz(id,view,box,mode,lessonId,topicId));
    feedback.replaceChildren(el('h3',data.correct ? 'Chính xác' : 'Chưa đúng — từ này sẽ quay lại'),courseWord(data.entry),next);
    experience?.feedback(data.done ? 'complete' : data.correct ? 'correct' : 'retry',data.done ? 'Hoàn thành lượt học! Hẹn gặp lại những từ này ở lịch ôn nhé.' : data.correct ? 'Chính xác! Thử dùng từ này trong một câu của bạn nhé.' : 'Không sao, từ này sẽ quay lại để bạn thử thêm lần nữa.',`course:${id}:${state.turn}`);
    experience?.animate(feedback,data.correct ? 'correct' : 'wrong');
    next.focus();
  }
  if (q.kind === 'vi2en') {
    const form = el('form',undefined,'stack'),input = el('input'),check = el('button','Kiểm tra','btn');input.autocomplete='off';input.required=true;input.maxLength=2000;check.type='submit';
    form.append(field('Từ tiếng Anh',input),check);
    form.addEventListener('submit',async event => {event.preventDefault();check.disabled=true;try {await submit(input.value);}catch(error){check.disabled=false;showError(error);}});controls.append(form);
  } else {
    for (const option of q.options) controls.append(button(option,async () => {
      const buttons = [...controls.querySelectorAll('button')];buttons.forEach(b => {b.disabled=true;});
      try {await submit(option);}catch(error){buttons.forEach(b => {b.disabled=false;});throw error;}
    },true));
  }
  card.append(controls,feedback);box.append(card);
  controls.querySelector('input,button')?.focus();
  if (q.audio_text) speak([{text:q.audio_text}]);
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
  const view = shell('Học qua YouTube','Tìm video có phụ đề, chọn kỹ năng Nghe, Nói, Đọc, Viết hoặc Dịch rồi bắt đầu.');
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

const YT_SKILLS = [['listen','Nghe','Nghe từng đoạn rồi gõ lại đúng câu.'],['speak','Nói','Nói theo từng câu và đối chiếu bằng văn bản.'],['read','Đọc','Điền từ còn thiếu và tra từ trong bản chép lời.'],['write','Viết','Tóm tắt hoặc nêu ý kiến về video.'],['translate','Dịch','Dịch từng câu sang tiếng Việt.']];

async function openYoutube(id) {
  page = 'youtube'; go(`#/youtube/${slug(id)}`);
  const video = await api(`/youtube/videos/${id}`);
  const view = shell(video.title,'Chọn một kỹ năng rồi bấm Bắt đầu.');
  if (!view.isConnected) return;
  const lines = video.lines;
  let current = 0, tab = 'listen', stopTimer, tabDraft, playing = false, rate = 1;
  cleanups.push(() => tabDraft?.dispose());
  const frame = el('iframe',undefined,'yt-player');
  frame.title = 'Video YouTube';
  frame.setAttribute('referrerpolicy','strict-origin-when-cross-origin');
  frame.setAttribute('allow','encrypted-media; picture-in-picture');
  frame.allowFullscreen = true;
  frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.video_id)}?enablejsapi=1&rel=0`;
  const post = message => { try { frame.contentWindow?.postMessage(JSON.stringify(message),'https://www.youtube-nocookie.com'); } catch { /* player not ready */ } };
  const command = (func,args = []) => post(func === 'listening' ? {event:'listening',id:1,channel:'widget'} : {event:'command',func,args});
  // The embed only reports currentTime/playerState after a "listening" handshake; the stop timer is
  // re-anchored to the real position once playback starts, so seek/buffer delay and playback rate do not skew it.
  let activeLine, awaitStart = false, ytSeen = false;
  const stopAfter = seconds => { clearTimeout(stopTimer); stopTimer = setTimeout(() => { playing = false; awaitStart = false; command('pauseVideo'); },Math.max(.3,seconds) * 1000); };
  function playLine(index = current) {
    const line = lines[index]; activeLine = line;
    command('seekTo',[line.start,true]); command('playVideo');
    playing = true; awaitStart = true;
    stopAfter(Math.max(1,line.end - line.start) / rate);
  }
  const onYtMessage = event => {
    if (event.source !== frame.contentWindow || event.origin !== 'https://www.youtube-nocookie.com') return;
    let data; try { data = JSON.parse(event.data); } catch { return; }
    ytSeen = true;
    const info = data?.info;
    if (awaitStart && activeLine && info?.playerState === 1 && typeof info.currentTime === 'number') {
      awaitStart = false; stopAfter((activeLine.end - info.currentTime) / rate);
    }
  };
  window.addEventListener('message',onYtMessage);
  const listenTimer = setInterval(() => { if (ytSeen) clearInterval(listenTimer); else command('listening'); },500);
  cleanups.push(() => { clearTimeout(stopTimer); clearInterval(listenTimer); window.removeEventListener('message',onYtMessage); });
  const RATES = [.5,.75,1,1.25,1.5];
  const setRate = step => { rate = RATES[Math.min(RATES.length - 1,Math.max(0,RATES.indexOf(rate) + step))]; command('setPlaybackRate',[rate]); platform?.say(`Tốc độ ${rate}×`); };
  cleanups.push(platform?.keys.register([
    {keys:['Space'],help:['Video','Space','Phát / dừng video'],run:() => { clearTimeout(stopTimer); awaitStart = false; command(playing ? 'pauseVideo' : 'playVideo'); playing = !playing; }},
    {keys:['r'],help:['Video','R','Nghe lại đoạn'],run:() => playLine()},
    {keys:[','],help:['Video',',','Đoạn trước'],run:() => { goLine(current - 1); }},
    {keys:['.'],help:['Video','.','Đoạn sau'],run:() => { goLine(current + 1); }},
    {keys:['['],help:['Video','[','Chậm hơn'],run:() => setRate(-1)},
    {keys:[']'],help:['Video',']','Nhanh hơn'],run:() => setRate(1)},
  ]) || (() => {}));
  const picker = select(lines.map((line,index) => [String(index),`Câu ${index + 1} · ${ytTime(line.start)}`]));
  const panel = el('div',undefined,'card stack'), tabs = el('div',undefined,'actions yt-tabs');
  tabs.setAttribute('role','tablist');
  const tabButtons = {};
  function goLine(index) { current = Math.min(Math.max(0,index),lines.length - 1); picker.value = String(current); showTab(); }
  const nav = el('div',undefined,'actions');
  nav.append(button('← Câu trước',() => goLine(current - 1),true),field('Chọn câu',picker),button('Câu sau →',() => goLine(current + 1),true),button('▶ Phát đoạn',() => playLine()));
  picker.addEventListener('change',() => goLine(Number(picker.value)));
  for (const [key,label] of YT_SKILLS) {
    const node = button(label,() => { tab = key; showTab(); },true);
    node.setAttribute('role','tab'); tabButtons[key] = node; tabs.append(node);
  }
  async function check(mode,input) { return api(`/youtube/videos/${id}/check`,'POST',{line_index:current,mode,input}); }
  function showTab() {
    for (const [key,node] of Object.entries(tabButtons)) { node.className = `btn${key === tab ? '' : ' secondary'}`; node.setAttribute('aria-selected',String(key === tab)); }
    nav.hidden = tab === 'write'; tabDraft?.dispose(); panel.replaceChildren(); ({listen:buildListen,speak:buildSpeak,translate:buildTranslate,read:buildRead,write:buildWrite})[tab]();
    tabDraft = platform?.drafts.bind(panel,`yt:${id}:${tab}:${tab === 'write' ? 0 : current}`);
  }
  function buildListen() {
    const text = el('textarea'); text.rows = 3; text.maxLength = 2000; const result = el('div');
    panel.append(el('p','Phát đoạn video, nghe kỹ rồi gõ lại đúng câu bạn nghe được.'),button('▶ Phát đoạn',() => playLine(),true),field('Câu bạn nghe được',text),button('Đối chiếu',async () => {
      const data = await check('listen',text.value); const index = current;
      if (view.isConnected && index === current && tab === 'listen') result.replaceChildren(renderDiff(data.result));
    }),result);
  }
  function buildSpeak() {
    const transcript = el('textarea'), duration = el('input'), result = el('div');
    transcript.rows = 2; transcript.maxLength = 2000; duration.type = 'number';
    panel.append(el('p','Phát đoạn video, nói theo rồi đối chiếu transcript nhận dạng hoặc tự gõ.'),button('▶ Phát đoạn',() => playLine(),true),field('Transcript câu bạn nói',transcript));
    recorder(panel,transcript,duration);
    panel.append(button('Đối chiếu',async () => {
      const data = await check('speak',transcript.value); const index = current;
      if (view.isConnected && index === current && tab === 'speak') result.replaceChildren(renderDiff(data.result));
    }),el('small','So khớp văn bản, không đo trực tiếp âm vị, trọng âm hay ngữ điệu.'),result);
  }
  function buildTranslate() {
    const line = lines[current], text = el('textarea'), result = el('div');
    text.rows = 3; text.maxLength = 2000;
    const timerSlot = el('div'); addCountdown(timerSlot,60,'Thời gian dịch câu');
    panel.append(timerSlot,el('p','Dịch câu tiếng Anh sau sang tiếng Việt:'),el('blockquote',line.text,'yt-quote'),field('Bản dịch của bạn',text),button('Kiểm tra offline',async () => {
      const data = await check('translate',text.value); const index = current;
      if (!view.isConnected || index !== current || tab !== 'translate') return;
      const r = data.result, box = el('div',undefined,'stack');
      if (r.reference) box.append(el('p',`Tham chiếu: ${r.reference}`),el('p',`Trùng từ có dấu ${Math.round(r.overlap * 100)}% · không tính dấu ${Math.round(r.overlap_no_diacritics * 100)}%`));
      box.append(el('p',r.missing_keywords.length ? `Có thể thiếu: ${r.missing_keywords.map(k => `${k.word} (${k.meaning_vi})`).join('; ')}` : 'Không phát hiện từ khóa trong kho từ vựng bị thiếu.'),el('p',r.note_vi,'footnote'));
      const ai = el('div');
      box.append(button('Chấm AI',async () => {
        const graded = await api(`/youtube/attempts/${data.attempt_id}/ai`,'POST',{});
        if (!view.isConnected) return;
        const g = graded.grade, out = el('div',undefined,'stack');
        out.append(el('p',`Chính xác ${g.accuracy}/10 · Tự nhiên ${g.fluency}/10`));
        for (const e of g.errors) out.append(el('p',`“${e.span}”: ${e.issue_vi} → ${e.fix_vi}`));
        out.append(el('p',`Gợi ý: ${g.better_vi}`)); ai.replaceChildren(out);
      },true),ai);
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
    panel.append(field('Dạng bài viết',kind),timerSlot,prompt,el('p','Có thể phát lại video hoặc xem bản chép lời ở tab Đọc trước khi viết.','muted'),field('Bài viết của bạn',text),count,button('Chấm offline',async () => {
      const data = await api(`/youtube/videos/${id}/check`,'POST',{mode:'write',prompt_kind:kind.value,input:text.value});
      if (!view.isConnected || tab !== 'write') return;
      const r = data.result, box = el('div',undefined,'stack'), k = r.keywords;
      box.append(el('p',`${r.word_count} từ · ${{short:'chưa đủ độ dài',ok:'đủ độ dài',long:'dài hơn yêu cầu'}[r.length]} · ước lượng ${r.band_range.low}–${r.band_range.high}`));
      for (const line of r.feedback_vi) box.append(el('p',line));
      for (const e of r.errors) box.append(el('p',`“${e.original}” → ${e.correction}: ${e.explanation_vi}`));
      box.append(el('p',k.missing.length ? `Từ khóa video chưa dùng: ${k.missing.join(', ')}` : 'Bạn đã dùng hầu hết từ khóa chính của video.'),el('p',r.note_vi,'footnote'));
      const ai = el('div');
      box.append(button('Chấm AI',async () => {
        const graded = await api(`/youtube/attempts/${data.attempt_id}/ai`,'POST',{});
        if (!view.isConnected) return;
        const g = graded.grade, out = el('div',undefined,'stack');
        out.append(el('p',`Nội dung ${g.content}/10 · Ngôn ngữ ${g.language}/10`));
        for (const e of g.errors) out.append(el('p',`“${e.span}”: ${e.issue_vi} → ${e.fix_vi}`));
        out.append(el('p',g.comment_vi)); ai.replaceChildren(out);
      },true),ai);
      result.replaceChildren(box);
    }),result);
  }
  function buildRead() {
    const lookup = addPhraseCard(panel,'','',undefined,'Tra từ hoặc lưu cụm trong video');
    const full = el('div',undefined,'yt-transcript');
    lines.forEach((line,index) => {
      const row = el('p',undefined,'passage');
      row.append(button(ytTime(line.start),() => { goLine(index); playLine(index); },true),document.createTextNode(' '));
      for (const token of line.text.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*)/u)) {
        if (/^[A-Za-z]/u.test(token)) { const word = el('span',token,'study-word'); word.tabIndex = 0; word.setAttribute('role','button'); row.append(word); }
        else row.append(document.createTextNode(token));
      }
      full.append(row);
    });
    let version = 0;
    async function lookupWord(word) {
      const mine = ++version; lookup.box.open = true; lookup.front.value = word;
      const found = await api(`/vocab?exam=${profile.exam}&q=${encodeURIComponent(word)}`);
      if (!view.isConnected || mine !== version) return;
      const entry = found.words.find(w => w.word.toLowerCase() === word.toLowerCase());
      if (entry) {
        lookup.back.value = entry.meaning_vi;
        await api('/srs','POST',{word:entry.word,context:entry.example});
        if (view.isConnected && mine === version) lookup.status.textContent = `${entry.meaning_vi} · ${entry.example} · Đã thêm SRS.`;
      } else { lookup.back.value = ''; lookup.status.textContent = 'Chưa có nghĩa trong kho. Nhập nghĩa đã xác minh rồi lưu cụm.'; }
    }
    full.addEventListener('click',event => { const word = event.target.closest?.('.study-word'); if (word) void lookupWord(word.textContent).catch(showError); });
    full.addEventListener('keydown',event => { const word = event.target.closest?.('.study-word'); if (word && event.key === 'Enter') { event.preventDefault(); void lookupWord(word.textContent).catch(showError); } });
    const cloze = lines[current].cloze, quiz = el('section',undefined,'stack');
    quiz.append(el('h3','Điền từ còn thiếu'));
    if (cloze) {
      const inputs = Array.from({length:cloze.blanks},() => { const input = el('input'); input.maxLength = 60; return input; }), result = el('div');
      quiz.append(el('p',cloze.text,'yt-quote'));
      inputs.forEach((input,n) => quiz.append(field(`Chỗ trống ${n + 1}`,input)));
      quiz.append(button('Kiểm tra',async () => {
        const data = await check('read',inputs.map(i => i.value.replace('|',' ')).join('|')); const index = current;
        if (!view.isConnected || index !== current || tab !== 'read') return;
        result.replaceChildren(el('p',data.result.correct ? 'Chính xác!' : 'Chưa đúng hết.'),...data.result.blanks.map(b => el('p',`${b.correct ? '✓' : '✗'} ${b.given || '∅'}${b.correct ? '' : ` → ${b.answer}`}`)));
      }),result);
    } else quiz.append(el('p','Câu này chưa đủ từ nội dung để tạo bài điền. Chọn câu khác.','empty'));
    panel.append(quiz,el('h3','Bản chép lời đầy đủ'),el('small','Bấm vào một từ để tra nghĩa và lưu vào SRS; bấm mốc giờ để phát đoạn.'),full);
  }
  const back = el('button',ytSearch.results ? '← Kết quả tìm kiếm' : '← Danh sách video','btn secondary');
  back.type = 'button'; back.addEventListener('click',() => { void renderYoutube().catch(showError); });
  const practice = el('div'); practice.hidden = true; practice.append(nav,tabs,panel);
  const skills = el('fieldset',undefined,'card yt-skills'), chosen = {key:'listen'};
  skills.append(el('legend','Chọn kỹ năng'));
  for (const [key,label,about] of YT_SKILLS) {
    const option = el('label',undefined,'yt-skill'), radio = el('input'); radio.type = 'radio'; radio.name = 'yt-skill'; radio.checked = key === chosen.key;
    radio.addEventListener('change',() => { chosen.key = key; });
    option.append(radio,el('strong',label),el('span',about,'muted')); skills.append(option);
  }
  skills.append(button('Bắt đầu',async () => { tab = chosen.key; practice.hidden = false; showTab(); practice.scrollIntoView?.({block:'start'}); }));
  const watch = el('div',undefined,'yt-watch'); watch.append(frame,skills);
  view.append(back,watch,practice);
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
    showError(error); return 'skip';
  }
}

const KB_PRIMARY = ['Kiểm tra câu','Kiểm tra','Câu tiếp theo','Xem kết quả lượt chơi','Tiếp tục','Thẻ tiếp','Bắt đầu kiểm tra','Nộp bài & xem lời giải'];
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
const answerKeys = ['1','2','3','4'], letterKeys = ['a','b','c','d'];
const appKeys = [
  ...[...answerKeys,...letterKeys].map(key => ({keys:[key],exam:true,help:key === '1' ? ['Làm bài','1–4 hoặc A–D','Chọn đáp án'] : undefined,run: () => kbPick((answerKeys.includes(key) ? answerKeys : letterKeys).indexOf(key))})),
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

const KB_HINTS = {'Lật thẻ':'Space','Kiểm tra câu':'Enter','Câu tiếp theo':'Enter','Tiếp tục':'Enter','Thẻ tiếp':'Enter','Nộp bài & xem lời giải':'Enter','Nộp & nhận phản hồi offline':'Ctrl+Enter','● Ghi âm':'M','Dừng ghi':'M','Tạm dừng học':'T','Tiếp tục học':'T','▶ Phát bài nghe':'Space','▶ Nghe câu này':'Space','▶ Phát đoạn':'R','← Câu trước':',','Câu sau →':'.'};
let hintFrame = 0;
function annotateKeys() {
  hintFrame = 0;
  for (const node of root.querySelectorAll('button')) { const hint = KB_HINTS[node.textContent.trim()]; if (hint) platform.keys.tag(node,hint); }
  kbGrades().forEach((node,index,list) => { if (list.length === 5) platform.keys.tag(node,String(index + 1)); });
}
zh?.watch(root);
if (platform) new MutationObserver(() => { if (!hintFrame) hintFrame = requestAnimationFrame(annotateKeys); }).observe(root,{childList:true,subtree:true});

(async () => {
  try { await loadUser(); }
  catch (error) {
    renderAuth();
    if (error.message !== 'Vui lòng đăng nhập') showError(error);
  }
})();
