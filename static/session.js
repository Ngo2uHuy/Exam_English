'use strict';
// "Học ngay" (EFFECTIVENESS_PLAN.md §2.3, E3): one tap builds today's queue on the server (src/session.rs) and this file runs it
// through the existing practice, course and error screens, so the learner never has to pick the next page. Like roadmap.js it
// calls the app.js globals (api, el, button, shell, go, navigate, runAction, startCourseSession, studyTimer, page).
const SS_KEY = 'ee-study-flow';
// Steps whose screens report when they are finished; the others are closed with "Xong, tiếp".
const SS_SIGNALS = {practice:'practice',exam_set:'practice',cards:'cards',new_words:'cards'};
const ssState = {run:null,flowing:false,signal:null,restoring:false,nav:0,flow:0,mark:null};

function ssSeconds() { let seconds = 0; studyTimer.watch(s => { seconds = s; })(); return seconds; }
function ssDelta() {
  const now = ssSeconds(), delta = {nav_taps:ssState.nav,flow_taps:ssState.flow,active_ms:Math.max(0,(now - (ssState.mark ?? now)) * 1000)};
  ssState.nav = 0; ssState.flow = 0; ssState.mark = now;
  return delta;
}
function ssSave() {
  const run = ssState.run;
  try {
    if (run?.status === 'active') sessionStorage.setItem(SS_KEY,JSON.stringify({id:run.id,step:run.step,hash:location.hash,flowing:ssState.flowing,nav:ssState.nav,flow:ssState.flow,mark:ssState.mark}));
    else sessionStorage.removeItem(SS_KEY);
  } catch { /* storage blocked: a reload resumes from the dashboard button instead */ }
}
function ssSaved() { try { return JSON.parse(sessionStorage.getItem(SS_KEY) || 'null'); } catch { return null; } }
const ssOffline = () => new Error('Đang offline: "Học ngay" cần mạng để xếp bài và lưu tiến độ phiên. Có mạng lại thì bấm tiếp; bài đã làm vẫn được giữ trên máy.');
const ssStep = () => ssState.run?.steps[ssState.run.step];
const ssReady = () => !!ssState.signal && ssState.signal === SS_SIGNALS[ssStep()?.kind];

async function sessionStart(again = false) {
  ssState.nav++;
  let run;
  try { run = await api('/session/today','POST',{again}); } catch (error) { throw error.offline ? ssOffline() : error; }
  ssState.run = run; ssState.mark ??= ssSeconds();
  return run.status === 'done' ? sessionSummary() : sessionRunStep();
}

async function sessionRunStep() {
  const step = ssStep();
  ssState.flowing = true; ssState.signal = null;
  try {
    if (step.kind === 'cards') await startCourseSession('review');
    else if (step.kind === 'new_words') { if (!await ssLearn(step.action?.params || {})) return sessionNext('skip'); }
    else await runAction(step.action);
  } catch (error) {
    if (error.offline) { ssState.flowing = false; return showError(ssOffline()); }
    // Nothing to do for this step today (no card due, no item at this level): keep the flow going.
    showError(new Error(`Bỏ qua "${step.title}": ${error.message}`));
    return sessionNext('skip');
  }
  ssSave();
}

// The next 5-word lesson, preferring the roadmap's recommended courses (same order as runCourseAction).
async function ssLearn(params) {
  const preferred = params.course_ids || [], rank = row => { const i = preferred.indexOf(row.course.id); return i < 0 ? preferred.length : i; };
  for (const row of (await api('/courses')).courses.sort((a,b) => rank(a) - rank(b))) {
    if (params.course_id && row.course.id !== params.course_id) continue;
    const lesson = (await api(`/courses/${encodeURIComponent(row.course.id)}`)).lessons.find(r => r.learned < r.words);
    if (lesson) { await startCourseSession('learn',lesson.lesson.id); return true; }
  }
  return false;
}

async function sessionNext(outcome) {
  const run = ssState.run, delta = ssDelta();
  let next;
  try { next = await api(`/session/${run.id}/next`,'POST',{step:run.step,outcome,...delta}); }
  catch (error) { ssState.nav += delta.nav_taps; ssState.flow += delta.flow_taps; throw error.offline ? ssOffline() : error; }
  ssState.run = next;
  if (outcome === 'pause') { ssState.flowing = false; ssSave(); return; }
  return next.status === 'done' ? sessionSummary() : sessionRunStep();
}

function ssBar(run) {
  const step = run.steps[run.step], signal = SS_SIGNALS[step.kind], bar = el('section',undefined,'card session-bar');
  bar.setAttribute('aria-label','Phiên Học ngay');
  const head = el('div',undefined,'session-head'), meter = el('progress',undefined,'goal-bar');
  head.append(el('strong',`Học ngay · Bước ${run.step + 1}/${run.steps.length}`),el('span',step.title,'muted'));
  meter.max = Math.max(1,run.total_minutes); meter.value = run.done_minutes; meter.setAttribute('aria-label','Tiến độ phiên theo phút');
  let next;
  if (!ssState.flowing) { next = button('Quay lại phiên',() => sessionRunStep()); next.dataset.flow = 'nav'; }
  else {
    next = button(signal ? 'Tiếp' : 'Xong, tiếp',() => sessionNext(signal === 'practice' ? 'item' : 'done'));
    next.dataset.flow = 'next'; next.classList.add('session-next');
    if (signal && !ssReady()) { next.disabled = true; next.dataset.keepDisabled = 'true'; }
  }
  const stop = button('Dừng',async () => { try { await sessionNext('pause'); } finally { await navigate('dashboard'); } },true);
  stop.dataset.flow = 'nav'; stop.classList.add('ghost','small'); stop.title = 'Lưu tiến độ; bấm Học ngay để học tiếp bước này';
  const actions = el('div',undefined,'actions'); actions.append(next,stop);
  bar.append(head,meter,el('small',`~${run.done_minutes}/${run.total_minutes} phút`,'muted'),actions);
  return bar;
}

function ssRefresh() {
  const view = document.querySelector('#view'); if (!view) return;
  view.querySelector(':scope > .session-bar')?.remove();
  if (ssState.run?.status === 'active' && !['dashboard','profile'].includes(page)) view.prepend(ssBar(ssState.run));
}

// A reload in the middle of a step: the page itself comes back from its route; a step without a route (cards) is reopened.
function ssRestore() {
  const saved = ssSaved(); if (!saved || ssState.restoring) return;
  ssState.restoring = true;
  api('/session').then(data => {
    const run = data?.run;
    if (!run || run.id !== saved.id || run.status !== 'active') { ssState.run = null; ssSave(); return; }
    // Taps not sent yet (the Học ngay tap itself) survive the reload.
    Object.assign(ssState,{run,nav:ssState.nav + (saved.nav || 0),flow:ssState.flow + (saved.flow || 0),mark:saved.mark ?? ssSeconds()});
    if (run.step === saved.step && saved.flowing) {
      if (saved.hash !== location.hash || /^#\/dashboard/.test(location.hash)) return sessionRunStep();
      ssState.flowing = true;
    }
    ssRefresh();
  }).catch(() => {});
}

function sessionDecorate(view) {
  if (!ssState.run) return ssRestore();
  if (ssState.run.status === 'active' && !['dashboard','profile'].includes(page)) view.prepend(ssBar(ssState.run));
}

// Called by a step's screen once it is finished (practice result, course round complete).
function sessionDone(signal) {
  ssState.signal = signal;
  if (!ssState.flowing || !ssReady()) return;
  const next = document.querySelector('#view .session-next'); if (!next) return;
  delete next.dataset.keepDisabled; next.disabled = false; next.focus({preventScroll:true});
}

function sessionCard(brief, habits) {
  const box = el('div',undefined,'session-cta'), done = brief?.status === 'done', resume = brief?.status === 'active' && brief.step > 0;
  const start = button('Học ngay',() => sessionStart(done)); start.classList.add('session-go'); start.dataset.flow = 'start';
  box.append(start,el('p',done ? 'Đã xong phiên hôm nay · bấm để học thêm' : resume ? `Tiếp tục phiên · bước ${brief.step + 1}/${brief.steps}` : 'Một chạm: ôn đến hạn → luyện phần yếu nhất → từ mới → đề ngắn đúng dạng thi','muted'));
  if (habits?.intention) box.append(el('p',`Khi ${habits.intention}, tôi sẽ bấm Học ngay.`,'intention'));
  return box;
}

const ssStreak = h => `Chuỗi ${h.weeks} tuần đạt nhịp · tuần này ${h.days_this_week}/${h.days_per_week} ngày`;

// The weekly tasks (dashboard and report), one button each.
function ssTasks(tasks) {
  const list = el('ol',undefined,'week-tasks');
  for (const task of tasks) {
    const row = el('li'), text = el('div'), go_ = button('Làm ngay',() => task.action.page === 'session' ? sessionStart(false) : runAction(task.action),true);
    go_.classList.add('small','no-print'); go_.setAttribute('aria-label',`Làm ngay: ${task.title_vi}`);
    text.append(el('strong',task.title_vi),el('small',`${task.reason_vi} · ~${task.minutes} phút`,'muted'));
    row.append(text,go_); list.append(row);
  }
  return list;
}

// The cue and the weekly goal; also offered by the roadmap wizard.
function ssHabitForm(habits, saved) {
  const box = el('details',undefined,'habit-settings'), cue = el('input'), days = select([1,2,3,4,5,6,7].map(n => [String(n),`${n} ngày`]));
  cue.maxLength = 100; cue.value = habits.intention || ''; cue.placeholder = '19:00, ở bàn học'; days.value = String(habits.days_per_week);
  const save = button('Lưu thói quen',async () => saved(await api('/habits','PUT',{intention:cue.value,days_per_week:Number(days.value)})),true);
  box.append(el('summary','Đặt thói quen'),field('Khi [giờ/nơi], tôi sẽ bấm Học ngay',cue),field('Mục tiêu mỗi tuần',days),save);
  return box;
}

// Fills the dashboard's study-time block; tasks and feedback load after the page is up.
function ssHabits(card, habits) {
  const extra = el('div',undefined,'habit-extra');
  card.append(el('p',ssStreak(habits),'streak-line'),el('small','Tuần vẫn được tính nếu lỡ 1 ngày.','muted'),extra,
    ssHabitForm(habits,() => navigate('dashboard')));
  api('/habits').then(data => {
    if (!extra.isConnected) return;
    for (const text of data.feedback || []) extra.append(el('p',text,'feedback-line'));
    if (data.tasks?.length) extra.append(el('h3','Đáng làm nhất tuần này'),ssTasks(data.tasks));
  }).catch(() => {});
}

function sessionSummary() {
  const run = ssState.run, finished = run.steps.filter(s => s.status === 'done').length;
  ssState.flowing = false; ssSave();
  page = 'dashboard'; go('#/dashboard');
  const view = shell('Xong phiên Học ngay','Bạn đã đi hết hàng việc hôm nay mà không phải tự chọn bài.');
  const hero = el('section',undefined,'card hero'), list = el('ol',undefined,'session-steps');
  hero.append(el('p','Hoàn thành phiên','eyebrow'),el('h2',`${finished}/${run.steps.length} bước · ~${run.done_minutes} phút`));
  for (const s of run.steps) list.append(el('li',`${s.status === 'done' ? '✓' : '–'} ${s.title}`));
  const actions = el('div',undefined,'actions');
  actions.append(button('Về Hôm nay',() => navigate('dashboard')),button('Học thêm',() => sessionStart(true),true));
  view.append(hero,list,actions);
}

// M5: navigation taps (menus, tabs, back buttons, Dừng) against flow taps (Tiếp), sent with each step.
document.addEventListener('click',event => {
  if (ssState.run?.status !== 'active') return;
  const node = event.target.closest?.('button,a,summary'); if (!node) return;
  const flow = node.dataset.flow;
  if (flow === 'next') ssState.flow++;
  else if (flow === 'nav') ssState.nav++;
  else if (!flow && (node.closest('.primary-nav,#more-menu,.menu-toggle,nav,.lang-switch') || /^(←|Về )/.test(node.textContent.trim()))) { ssState.nav++; ssState.flowing = false; ssSave(); }
},{capture:true,passive:true});

globalThis.EnglishPathSession = {decorate:sessionDecorate,done:sessionDone,card:sessionCard,habits:ssHabits,tasks:ssTasks,flowing:() => ssState.flowing && ssState.run?.status === 'active'};
