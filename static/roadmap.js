'use strict';
// Training roadmap: wizard, overview (phases, current week, past reviews) and the month/week calendar with per-session actions.
const RM_DAYS = [['mon','Thứ Hai','T2'],['tue','Thứ Ba','T3'],['wed','Thứ Tư','T4'],['thu','Thứ Năm','T5'],['fri','Thứ Sáu','T6'],['sat','Thứ Bảy','T7'],['sun','Chủ nhật','CN']];
const RM_STATUS = {planned:['Dự kiến','○'],moved:['Đã dời','↷'],done:['Đã xong','✓'],missed:['Lỡ','!'],skipped:['Bỏ qua','–']};
const RM_PRIORITY = {3:'Cao',2:'Vừa',1:'Thấp'};
const rmState = {view:'month',cursor:null,day:null,session:null};
const rmIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const rmDate = iso => new Date(`${iso}T00:00:00`);
const rmAdd = (iso, n) => { const d = rmDate(iso); d.setDate(d.getDate() + n); return rmIso(d); };
const rmToday = () => rmIso(new Date());
const rmMonday = iso => { const d = rmDate(iso); return rmAdd(iso,-((d.getDay() + 6) % 7)); };
const rmFull = iso => { const [y,m,d] = iso.split('-'); return `${d}/${m}/${y}`; };
const rmShort = iso => { const [,m,d] = iso.split('-'); return `${d}/${m}`; };
const rmLabel = iso => `${RM_DAYS[(rmDate(iso).getDay() + 6) % 7][1]} ${rmShort(iso)}`;
const rmOpen = status => status === 'planned' || status === 'moved' || status === 'missed';

async function renderRoadmap() {
  page = 'roadmap'; go('#/roadmap');
  const view = shell('Lộ trình đào tạo','Kế hoạch từng tuần và từng buổi học dẫn tới ngày thi, tự cập nhật theo những bài bạn đã làm.');
  const data = await api('/roadmap');
  if (!view.isConnected) return;
  const body = el('div'); view.append(body);
  if (!data.roadmap) rmWizard(body,data.defaults); else rmOverview(body,data);
}

// ---------------------------------------------------------------- wizard
function rmWizard(body, defaults, onCancel) {
  const form = el('form',undefined,'card stack rm-wizard'), avail = defaults.availability || {days:{},start_time:'19:00',rest_dates:[]};
  const rest = new Set(avail.rest_dates || []);
  form.append(el('h2',onCancel ? 'Tạo lại lộ trình' : 'Lập lộ trình học'),el('p','Chọn ngày thi và những ngày bạn học được. Hệ thống chia thời gian thành các giai đoạn và xếp buổi học vào lịch; bạn chỉnh lại bất cứ lúc nào.','muted'));
  const tomorrow = rmAdd(rmToday(),1), exam = el('input'), weeks = el('input');
  exam.type = 'date'; exam.min = tomorrow; exam.max = rmAdd(rmToday(),364); exam.value = defaults.exam_date || '';
  weeks.type = 'number'; weeks.min = 1; weeks.max = 52; weeks.step = 1; weeks.value = defaults.exam_date ? '' : String(defaults.weeks || 12);
  exam.addEventListener('input',() => { if (exam.value) weeks.value = ''; }); weeks.addEventListener('input',() => { if (weeks.value) exam.value = ''; });
  const when = el('div',undefined,'grid'); when.append(field('Ngày thi',exam),field('Hoặc số tuần còn lại',weeks));
  form.append(when,el('small','Điền một trong hai. Bỏ trống cả hai thì dùng ngày thi trong mục tiêu của bạn hoặc 12 tuần.','muted'));
  const days = el('fieldset',undefined,'rm-days'); days.append(el('legend','Ngày học trong tuần và số phút mỗi ngày'));
  const rows = RM_DAYS.map(([key,name]) => {
    const row = el('div',undefined,'rm-day'), tick = el('input'), minutes = el('input'), label = el('label'), cap = Number(avail.days?.[key] ?? profile.daily_minutes) || profile.daily_minutes;
    tick.type = 'checkbox'; tick.checked = cap > 0; minutes.type = 'number'; minutes.min = 10; minutes.max = 720; minutes.step = 5; minutes.value = String(cap > 0 ? cap : profile.daily_minutes);
    minutes.setAttribute('aria-label',`Số phút ${name}`); minutes.disabled = !tick.checked;
    tick.addEventListener('change',() => { minutes.disabled = !tick.checked; });
    label.append(tick,el('span',name)); row.append(label,minutes,el('small','phút','muted')); days.append(row); return {key,tick,minutes,name};
  });
  const start = el('input'); start.type = 'time'; start.value = avail.start_time || '19:00';
  const restDate = el('input'), restList = el('div',undefined,'chips rm-rests'); restDate.type = 'date'; restDate.min = tomorrow;
  const drawRest = () => {
    restList.replaceChildren(...[...rest].sort().map(date => { const chip = el('button',`${rmFull(date)} ✕`,'chip'); chip.type = 'button'; chip.setAttribute('aria-label',`Bỏ ngày nghỉ ${rmFull(date)}`); chip.addEventListener('click',() => { rest.delete(date); drawRest(); }); return chip; }));
    if (!rest.size) restList.replaceChildren(el('small','Chưa có ngày nghỉ đặc biệt.','muted'));
  };
  const addRest = el('button','Thêm ngày nghỉ','btn secondary'); addRest.type = 'button';
  addRest.addEventListener('click',() => { if (restDate.value && rest.size < 60) { rest.add(restDate.value); restDate.value = ''; drawRest(); } });
  drawRest();
  const restRow = el('div',undefined,'actions'); restRow.append(field('Ngày nghỉ đặc biệt (lễ, đi xa…)',restDate),addRest);
  const error = el('p',undefined,'banner warn'); error.setAttribute('role','alert'); error.hidden = true;
  const submit = el('button',onCancel ? 'Tạo lại lộ trình' : 'Tạo lộ trình','btn'); submit.type = 'submit';
  const actions = el('div',undefined,'actions'); actions.append(submit);
  if (onCancel) { const cancel = button('Hủy',onCancel,true); actions.append(cancel); }
  const sw = el('input'); sw.type = 'checkbox'; sw.checked = !!avail.include_speaking_writing;
  const swRow = el('label',undefined,'option'), hskk = profile.exam === 'hsk' && Math.round(profile.target) >= 3, swOffered = profile.exam === 'toeic' || hskk;
  swRow.append(sw,el('span',hskk ? 'Xếp thêm buổi luyện Nói HSKK (kỳ thi riêng, không tính vào điểm HSK)' : 'Xếp thêm buổi TOEIC Speaking/Writing (luyện riêng, không tính vào điểm Listening & Reading)'));
  // handwriting is null unless HSK2–3 (the server decides); the default comes from the roadmap or the profile defaults.
  const hw = el('input'), hwRow = el('label',undefined,'option'), hwOffered = avail.handwriting != null;
  hw.type = 'checkbox'; hw.checked = avail.handwriting !== false; hw.dataset.handwriting = '';
  hwRow.append(hw,el('span','Luyện viết tay chữ Hán (5–10 phút/ngày)'));
  // TOPIK paper format (PBT/IBT) lives with the roadmap; the goal form's choice is the default.
  const fmt = select([['pbt','PBT (thi giấy)'],['ibt','IBT (thi máy)']]), fmtOffered = profile.exam === 'topik';
  fmt.name = 'topik_format';
  try { fmt.value = avail.topik_format || (localStorage.getItem(`ep:ko:format:${user?.id ?? 0}`) === 'ibt' ? 'ibt' : 'pbt'); } catch { fmt.value = avail.topik_format || 'pbt'; }
  form.append(days,field('Giờ bắt đầu học',start));
  // The habit lives per account, not in the roadmap: fill it in once it arrives, save it with the plan.
  const cue = el('input'), weekDays = select([1,2,3,4,5,6,7].map(n => [String(n),`${n} ngày`]));
  let habit = null;
  cue.maxLength = 100; cue.name = 'intention'; cue.placeholder = '19:00, ở bàn học'; weekDays.name = 'days_per_week'; weekDays.value = '5';
  api('/habits').then(data => { habit = data; if (!cue.value) cue.value = data.intention || ''; weekDays.value = String(data.days_per_week || 5); }).catch(() => {});
  form.append(field('Khi [giờ/nơi], tôi sẽ bấm Học ngay',cue),field('Mục tiêu mỗi tuần (lỡ 1 ngày vẫn tính)',weekDays));
  if (fmtOffered) form.append(field('Dạng thi TOPIK',fmt));
  if (hwOffered) form.append(hwRow);
  if (swOffered) form.append(swRow);
  form.append(restRow,restList,error,actions);
  form.addEventListener('submit',async event => {
    event.preventDefault(); error.hidden = true;
    const chosen = rows.filter(r => r.tick.checked);
    if (!chosen.length) { error.textContent = 'Chọn ít nhất một ngày học trong tuần.'; error.hidden = false; return; }
    const availability = Object.fromEntries(rows.map(r => [r.key,r.tick.checked ? Math.min(720,Math.max(10,Math.round(Number(r.minutes.value)) || 10)) : 0]));
    const payload = {availability,start_time:start.value || '19:00',rest_dates:[...rest]};
    if (swOffered) payload.include_speaking_writing = sw.checked;
    if (hwOffered) payload.handwriting = hw.checked;
    if (fmtOffered) payload.topik_format = fmt.value;
    if (exam.value) payload.exam_date = exam.value; else if (weeks.value) payload.weeks = Math.min(52,Math.max(1,Math.round(Number(weeks.value))));
    submit.disabled = true;
    try {
      const data = await api('/roadmap','POST',payload);
      if (habit && (cue.value.trim() !== habit.intention || Number(weekDays.value) !== habit.days_per_week)) await api('/habits','PUT',{intention:cue.value,days_per_week:Number(weekDays.value)});
      if (!body.isConnected) return;
      rmState.cursor = null; rmState.day = null; rmState.session = null;
      rmOverview(body,data); experience?.feedback('complete','Lộ trình đã sẵn sàng. Buổi đầu tiên đang chờ bạn!','roadmap:created');
    } catch (failure) { error.textContent = failure.message; error.hidden = false; }
    finally { submit.disabled = false; }
  });
  body.replaceChildren(form);
}

// ---------------------------------------------------------------- overview
function rmSkillClass(skill) { return `sk-${String(skill || 'other').replace(/[^a-z]/g,'')}`; }
function rmStatusChip(session) {
  const [text,icon] = RM_STATUS[session.status] || [session.status,'•'];
  const chip = el('span',`${icon} ${text}${session.status === 'done' && session.done_source ? ` (${session.done_source === 'auto' ? 'tự động' : 'thủ công'})` : ''}`,`status-chip st-${session.status}`);
  return chip;
}
// Per-session extras the server puts in action.params: new kanji / handwriting characters.
function rmExtras(session) {
  const p = session.action?.params || {}, out = [];
  if (p.new_kanji) out.push(`+${p.new_kanji} kanji`);
  if (p.new_chars) out.push(`+${p.new_chars} chữ viết tay`);
  return out.join(' · ');
}
function rmSessionLine(session, after) {
  const row = el('div',undefined,`row rm-line ${rmSkillClass(session.skill)}`), info = el('span'), actions = el('div',undefined,'actions');
  info.append(el('span',undefined,'rm-bar'),el('strong',session.title),el('small',` ${session.skill_vi} · ${session.minutes} phút${rmExtras(session) ? ` · ${rmExtras(session)}` : ''} `,'muted'),rmStatusChip(session));
  if (rmOpen(session.status)) {
    const startBtn = button('Bắt đầu',() => runAction(session.action),true); startBtn.setAttribute('aria-label',`Bắt đầu: ${session.title}`);
    const doneBtn = button('Đánh dấu xong',async () => { await api(`/roadmap/sessions/${session.id}`,'PATCH',{action:'done'}); experience?.feedback('correct','Thêm một buổi học hoàn thành. Làm tốt lắm!',`roadmap:session:${session.id}`); await after(); },true); doneBtn.setAttribute('aria-label',`Đánh dấu xong: ${session.title}`);
    actions.append(startBtn,doneBtn);
  } else if (session.status === 'done' && session.action) {
    // Reaching the dose is a floor, not a stop: the block can always go on.
    const more = button('Học tiếp',() => runAction(session.action),true); more.setAttribute('aria-label',`Học tiếp: ${session.title}`);
    actions.append(more);
  }
  row.append(info,actions); return row;
}

function rmOverview(body, data) {
  const summary = el('div'), calendar = el('div');
  body.replaceChildren(summary,calendar);
  rmDrawSummary(summary,data,body);
  rmCalendar(calendar,data.roadmap,async () => { await rmRefresh(summary,body); });
}

// `full` also rebuilds the calendar (needed when the change came from the "today" list, not from the calendar itself).
async function rmRefresh(summary, body, full = false) {
  const before = new Set(rmDoneGoals(summary.rmData));
  const fresh = await api('/roadmap');
  if (!summary.isConnected || !fresh.roadmap) return;
  if (full) rmOverview(body,fresh); else rmDrawSummary(summary,fresh,body);
  const gained = fresh.weeks.filter(w => w.current).flatMap(w => w.goals || []).filter(g => g.done && !before.has(g.id));
  if (gained.length) experience?.feedback('goal',`Bạn đã hoàn thành chỉ tiêu: ${gained[0].label_vi}`,`roadmap:goal:${gained[0].id}`);
}
const rmDoneGoals = data => (data?.weeks || []).filter(w => w.current).flatMap(w => w.goals || []).filter(g => g.done).map(g => g.id);

// Vocabulary quota card: words/day against the cap set by the card minutes, plus kanji, handwriting or recommended courses.
function rmQuotaCard(quota) {
  const card = el('section',undefined,'card rm-quota'), target = profile.exam === 'jlpt' ? `N${quota.target_level}` : profile.exam === 'topik' ? `TOPIK cấp ${quota.target_level}` : profile.exam === 'hsk' ? `HSK ${quota.target_level}` : null;
  card.dataset.quota = ''; card.append(el('h2','Từ mới mỗi ngày'));
  const missing = quota.missing_words ?? quota.missing;
  card.append(el('p',quota.per_day > 0 ? `${quota.per_day} từ/ngày để học nốt ${missing} từ${target ? ` tới ${target}` : ''}${quota.days_remaining != null ? ` trong ${quota.days_remaining} ngày` : ''}.` : target ? `Đã mở đủ từ của kho tới ${target}; tập trung ôn thẻ.` : 'Không còn từ mới cần mở trong các khóa khuyến nghị; tập trung ôn thẻ.'));
  const facts = [];
  if (quota.needed_per_day != null) facts.push(`Cần ${quota.needed_per_day} từ/ngày`);
  if (quota.new_cap != null) facts.push(`sức gánh ${quota.new_cap} từ/ngày với ${quota.card_minutes} phút thẻ`);
  if (quota.ceiling != null) facts.push(`trần ${quota.ceiling} từ/ngày`);
  if (facts.length) card.append(el('small',facts.join(' · '),'muted'));
  if (quota.missing_kanji != null) card.append(el('p',quota.missing_kanji > 0 ? `Kanji: ${quota.kanji_per_day} chữ/ngày để học nốt ${quota.missing_kanji} chữ.` : 'Đã mở đủ kanji của kho tới cấp mục tiêu.'));
  // TOPIK: words still to open per 급, since the quota for 급 3–6 also covers 급 1–2.
  if (quota.levels?.length) card.append(el('small',quota.levels.map(l => `Cấp ${l.level}: còn ${l.missing}/${l.total} từ`).join(' · '),'muted'));
  if (quota.handwriting) card.append(el('p',quota.handwriting.missing > 0 ? `Viết tay chữ Hán: ${quota.handwriting.per_day} chữ/ngày, còn ${quota.handwriting.missing} chữ.` : 'Đã luyện viết tay hết chữ Hán của kho.'));
  if (quota.courses?.length) card.append(el('small',`Khóa khuyến nghị: ${(quota.courses_detail?.length ? quota.courses_detail.map(c => c.title || c.id) : quota.courses).join(', ')}`,'muted'));
  if (quota.warning_vi) { const warn = el('p',quota.warning_vi,'banner warn'); warn.setAttribute('role','status'); card.append(warn); }
  return card;
}

function rmDrawSummary(box, data, body) {
  box.rmData = data;
  const r = data.roadmap, st = data.stats, out = [];
  const head = el('section',undefined,'card rm-head');
  head.append(el('p',r.exam === 'hsk' ? `HSK · Mục tiêu cấp ${r.target}` : r.exam === 'jlpt' ? `JLPT · Mục tiêu N${r.target}` : r.exam === 'topik' ? `TOPIK ${r.target <= 2 ? 'I' : 'II'} · Mục tiêu cấp ${r.target}` : `${r.exam.toUpperCase()} · Mục tiêu ${r.target}`,'eyebrow'),el('h2',`Thi ngày ${rmFull(r.exam_date)} · còn ${r.days_remaining} ngày`),el('p',`${r.weeks_total} tuần · ${st.sessions_done}/${st.sessions_total} buổi đã hoàn thành (${Math.round(st.completion_pct)}%) · ${st.minutes_done}/${st.minutes_planned} phút`,'muted'));
  const total = el('progress',undefined,'goal-bar'); total.max = Math.max(1,st.sessions_total); total.value = st.sessions_done; total.setAttribute('aria-label','Tiến độ toàn lộ trình'); head.append(total);
  if (data.combined?.warning_vi) { const warn = el('p',`⚠ ${data.combined.warning_vi}`,'banner warn'); warn.setAttribute('role','status'); head.append(warn); }
  const confirm = el('div',undefined,'rm-confirm'); confirm.hidden = true;
  const again = el('button','Tạo lại lộ trình','btn secondary'); again.type = 'button';
  const message = el('p','Lộ trình hiện tại và các buổi chưa làm sẽ được thay thế bằng lộ trình mới. Các buổi đã làm vẫn nằm trong thống kê.'), yes = el('button','Đồng ý, tạo lại','btn'), no = el('button','Giữ lộ trình hiện tại','btn secondary');
  yes.type = no.type = 'button'; confirm.append(message,yes,no); confirm.setAttribute('role','alert');
  again.addEventListener('click',() => { confirm.hidden = false; yes.focus(); });
  no.addEventListener('click',() => { confirm.hidden = true; again.focus(); });
  yes.addEventListener('click',() => rmWizard(body,{exam_date:r.exam_date,weeks:r.weeks_total,availability:r.availability},() => rmOverview(body,box.rmData)));
  const ics = el('a','Tải lịch (.ics)','btn secondary'); ics.href = '/api/roadmap/ics'; ics.download = `lo-trinh-${r.exam}.ics`; ics.type = 'text/calendar';
  const actions = el('div',undefined,'actions');
  actions.append(button('Cân lại lộ trình',async () => { const fresh = await api('/roadmap/rebalance','POST',{}); if (!box.isConnected) return; platform?.say('Đã cân lại lộ trình'); rmOverview(body,fresh); },true),again,ics);
  head.append(actions,confirm,el('small','Tải file .ics rồi nhập vào Google Calendar (Cài đặt → Nhập & xuất) hoặc Outlook (Thêm lịch → Tải lên từ tệp). Lịch không tự đồng bộ: tải lại sau khi cân hoặc tạo lại lộ trình.','muted'));
  out.push(head);
  const todayCard = el('section',undefined,'card'); todayCard.append(el('h2','Hôm nay'));
  const guidance = data.guidance;
  const week = data.weeks.find(w => w.current);
  if (!data.today.length) todayCard.append(el('p','Hôm nay không có buổi học theo lộ trình.','muted'));
  else if (guidance) {
    const open = data.today.filter(s => rmOpen(s.status));
    todayCard.append(el('p',`Còn ${open.reduce((sum,s) => sum + s.minutes,0)} phút theo lịch · Quỹ hôm nay ${guidance.today_budget} phút.`,'muted'));
    const diagnostic = open.find(s => s.diagnostic);
    if (diagnostic) todayCard.append(el('p','Ưu tiên bài chẩn đoán để lấy điểm đầu vào và xác định kỹ năng cần dành thêm thời gian.'));
    else if (guidance.focus && open.some(s => s.skill === guidance.focus.skill)) {
      const focus = guidance.focus;
      todayCard.append(el('p',`Ưu tiên ${focus.label_vi} vì đây là kỹ năng có khoảng cách lớn nhất tới mốc rèn luyện (${focus.estimate} / ${focus.target}).`));
    } else if (open.length && week) todayCard.append(el('p',`Các buổi hôm nay phục vụ giai đoạn ${week.phase_vi}.`,'muted'));
  }
  for (const session of data.today) todayCard.append(rmSessionLine(session,() => rmRefresh(box,body,true)));
  out.push(todayCard);
  if (data.vocab_quota) out.push(rmQuotaCard(data.vocab_quota));
  if (data.gate_progress) out.push(gateBanner(data.gate_progress.kind === 'tone' ? 'tones' : data.gate_progress.kind === 'hangul' ? 'hangul' : 'kana',[],data.gate_progress));

  // phase strip with a "today" marker
  const strip = el('section',undefined,'card'), track = el('div',undefined,'phase-track'), list = el('ol',undefined,'phase-strip'), today = rmToday();
  strip.append(el('h2','Các giai đoạn'));
  for (const ph of data.phases) {
    const li = el('li',undefined,'phase'), now = today >= ph.start_date && today <= ph.end_date;
    li.style.flexGrow = String(ph.weeks); if (now) { li.classList.add('current'); li.setAttribute('aria-current','step'); }
    li.append(el('strong',ph.name_vi),el('small',`Tuần ${ph.start_week}${ph.end_week > ph.start_week ? `–${ph.end_week}` : ''} · ${rmShort(ph.start_date)}–${rmShort(ph.end_date)}`,'muted'),now ? el('span','Hôm nay ở đây','badge') : document.createTextNode(''));
    list.append(li);
  }
  const span = (rmDate(r.exam_date) - rmDate(r.start_date)) / 864e5, at = (rmDate(today) - rmDate(r.start_date)) / 864e5;
  track.append(list);
  if (span > 0 && at >= 0 && at <= span) { const marker = el('span','Hôm nay','phase-today'); marker.style.left = `${Math.min(100,at / span * 100)}%`; marker.setAttribute('aria-hidden','true'); track.append(marker); }
  strip.append(track);
  const notes = el('dl',undefined,'phase-notes');
  for (const ph of data.phases) notes.append(el('dt',ph.name_vi),el('dd',ph.note_vi));
  strip.append(notes); out.push(strip);

  // current week
  const weekCard = el('section',undefined,'card');
  if (!week) weekCard.append(el('h2','Tuần hiện tại'),el('p',today < r.start_date ? 'Lộ trình chưa bắt đầu.' : 'Lộ trình đã kết thúc.','muted'));
  else {
    weekCard.append(el('h2',`Tuần ${week.index}/${r.weeks_total} · ${week.phase_vi}`),el('p',`${rmFull(week.start_date)} – ${rmFull(week.end_date)} · ${week.sessions_done}/${week.sessions_total} buổi · ${week.minutes_done}/${week.minutes_planned} phút`,'muted'));
    const pace = guidance?.pace;
    if (pace) {
      const paceText = pace.minutes_behind
        ? `Chậm ${pace.minutes_behind} phút so với lịch đến hết hôm qua.${pace.extra_minutes_per_day ? ` Thêm khoảng ${pace.extra_minutes_per_day} phút mỗi ngày học còn lại của tuần để bù lịch.` : ' Có thể cân lại lộ trình để dời các buổi còn thiếu.'}`
        : pace.minutes_due ? 'Đang theo kịp lịch đến hết hôm qua.' : 'Tuần này chưa có buổi nào đến hạn.';
      weekCard.append(el('p',`${paceText} Quỹ tuần này ${pace.weekly_budget} phút.`,pace.minutes_behind ? 'banner warn' : 'muted'));
    }
    const prediction = guidance?.prediction;
    if (prediction?.value != null) {
      const fmt = value => value.toLocaleString('vi-VN',{maximumFractionDigits:1});
      weekCard.append(el('p',`Điểm hiện tại ước tính ${fmt(prediction.value)} · Mốc ${fmt(prediction.target)}${prediction.gap > 0 ? ` · Còn cách ${fmt(prediction.gap)} điểm` : ''} · Độ tin cậy ${prediction.confidence_vi.toLowerCase()}.`,'muted'));
    } else if (prediction) weekCard.append(el('p','Cần thêm kết quả luyện hoặc chẩn đoán để ước tính điểm hiện tại.','muted'));
    if (!week.goals?.length) weekCard.append(el('p','Tuần này chưa có chỉ tiêu cụ thể.','muted'));
    for (const g of week.goals || []) {
      const row = el('div',undefined,'rm-goal'), bar = el('progress',undefined,'goal-bar'); bar.max = Math.max(1,g.count); bar.value = Math.min(g.count,g.progress || 0); bar.setAttribute('aria-label',g.label_vi);
      row.append(el('span',`${g.done ? '✓' : '○'} ${g.label_vi}`,g.done ? 'done' : ''),el('small',`${g.progress || 0}/${g.count}`,'muted'),bar); weekCard.append(row);
    }
  }
  out.push(weekCard);

  // past weeks
  const past = data.weeks.filter(w => w.status === 'done' && w.review);
  const review = el('details',undefined,'card'); review.append(el('summary',`Review các tuần đã qua (${past.length})`));
  if (!past.length) review.append(el('p','Chưa có tuần nào kết thúc. Review sẽ xuất hiện khi hết tuần đầu tiên.','muted'));
  for (const w of past) {
    const rv = w.review, item = el('div',undefined,'rm-review');
    item.append(el('h3',`Tuần ${w.index} · ${w.phase_vi} · ${Math.round(rv.completion_pct)}% buổi · ${rv.goals_done}/${rv.goals_total} chỉ tiêu`));
    for (const g of rv.goals || []) item.append(el('p',`${g.done ? '✓' : '✗'} ${g.label_vi} — ${g.progress ?? 0}/${g.count}`));
    if (Array.isArray(rv.needs_more) && rv.needs_more.length) item.append(el('p',`Cần tăng thêm: ${rv.needs_more.join(', ')}`,'muted'));
    review.append(item);
  }
  out.push(review);
  const method = el('details',undefined,'card'); method.append(el('summary','Phương pháp xếp lịch'));
  const ul = el('ul'); for (const line of data.method_note_vi || []) ul.append(el('li',line)); method.append(ul); out.push(method);
  box.replaceChildren(...out);
}

// ---------------------------------------------------------------- calendar
function rmCalendar(box, roadmap, onChange) {
  const state = rmState;
  state.cursor ||= rmToday(); state.day ||= rmToday();
  let days = [], warning = '', seq = 0, budget = null;
  const range = () => {
    if (state.view === 'week') { const from = rmMonday(state.cursor); return [from,rmAdd(from,6)]; }
    const first = `${state.cursor.slice(0,7)}-01`, from = rmMonday(first), d = rmDate(first), last = rmIso(new Date(d.getFullYear(),d.getMonth() + 1,0));
    return [from,rmAdd(rmMonday(last),6)];
  };
  async function load() {
    const mine = ++seq, [from,to] = range();
    const data = await api(`/roadmap/calendar?from=${from}&to=${to}`);
    if (mine !== seq || !box.isConnected) return;
    days = data.days; budget = data.budget_minutes ?? null; draw();
  }
  const reload = () => load().catch(showError);
  const byDay = iso => days.find(d => d.date === iso);
  const find = id => days.flatMap(d => d.sessions).find(s => s.id === id);
  // Other exams' roadmaps (the second language) share the same daily budget.
  const combinedOver = d => budget != null && d.other_minutes > 0 && d.planned_minutes + d.other_minutes > budget;
  const overloaded = d => d.available_minutes > 0 && d.planned_minutes > d.available_minutes * 1.3 || (d.rest && d.planned_minutes > 0) || combinedOver(d);
  function shift(step) {
    const d = rmDate(state.cursor);
    if (state.view === 'week') state.cursor = rmAdd(state.cursor,step * 7); else { d.setDate(1); d.setMonth(d.getMonth() + step); state.cursor = rmIso(d); }
    state.session = null; reload();
  }
  function sessionButton(session) {
    const node = el('button',undefined,`rm-session ${rmSkillClass(session.skill)}${state.session === session.id ? ' selected' : ''}`); node.type = 'button';
    node.append(el('span',undefined,'rm-bar'),el('strong',session.title),el('small',`${session.skill_vi} · ${session.activity_vi} · ${session.minutes} phút${rmExtras(session) ? ` · ${rmExtras(session)}` : ''}`,'muted'),rmStatusChip(session));
    node.setAttribute('aria-pressed',String(state.session === session.id));
    node.setAttribute('aria-label',`${session.title}, ${session.skill_vi}, ${session.minutes} phút, ${(RM_STATUS[session.status] || [session.status])[0]}`);
    node.addEventListener('click',() => { state.session = session.id; state.day = session.day; warning = ''; draw(); box.querySelector('.rm-detail h3')?.focus(); });
    return node;
  }
  function monthCell(day) {
    // A grid cell (not a button): seven columns must fit a 320px screen, and WCAG 2.5.8 only asks for 24px targets.
    const node = el('div',undefined,`rm-cell${day.date === rmToday() ? ' today' : ''}${day.date.slice(0,7) !== state.cursor.slice(0,7) ? ' out' : ''}${day.date === state.day ? ' selected' : ''}${day.rest ? ' rest' : ''}`);
    node.setAttribute('role','gridcell'); node.tabIndex = 0; node.dataset.date = day.date; node.append(el('span',String(Number(day.date.slice(8))),'rm-num'));
    const dots = el('span',undefined,'rm-dots');
    for (const skill of [...new Set(day.sessions.map(s => s.skill))].slice(0,4)) dots.append(el('span',undefined,`rm-dot ${rmSkillClass(skill)}`));
    node.append(dots);
    if (day.planned_minutes) node.append(el('span',`${day.planned_minutes}'`,'rm-min'));
    const flag = day.is_exam_day ? 'Thi' : day.rest ? 'Nghỉ' : overloaded(day) ? '⚠' : day.sessions.length && day.sessions.every(s => s.status === 'done') ? '✓' : '';
    if (flag) node.append(el('span',flag,`rm-flag${overloaded(day) ? ' warn' : ''}`));
    const doneN = day.sessions.filter(s => s.status === 'done').length;
    node.setAttribute('aria-label',`${rmLabel(day.date)}: ${day.sessions.length} buổi, ${day.planned_minutes} phút${doneN ? `, ${doneN} đã xong` : ''}${day.is_exam_day ? ', ngày thi' : ''}${day.rest ? ', ngày nghỉ' : ''}${overloaded(day) ? ', quá tải' : ''}`);
    node.setAttribute('aria-selected',String(day.date === state.day));
    const choose = () => { state.day = day.date; state.session = null; draw(); box.querySelector(`.rm-cell[data-date="${day.date}"]`)?.focus(); };
    node.addEventListener('click',choose);
    node.addEventListener('keydown',event => {
      const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); }
      else if (step) { const cells = [...box.querySelectorAll('.rm-cell')], target = cells[cells.indexOf(node) + step]; if (target) { event.preventDefault(); target.focus(); } }
    });
    return node;
  }
  function dayInfo(day) {
    const bits = [`Rảnh ${day.available_minutes} phút`,`xếp ${day.planned_minutes} phút`];
    if (day.week_index) bits.push(`tuần ${day.week_index}`); if (day.phase_vi) bits.push(day.phase_vi);
    const out = [el('small',bits.join(' · '),'muted')];
    if (day.is_exam_day) out.push(el('p','Ngày thi — chúc bạn làm bài thật tốt!','banner info'));
    if (day.rest) out.push(el('p','Ngày nghỉ đã chọn.','banner info'));
    if (combinedOver(day)) out.push(el('p',`⚠ Cộng lộ trình ngôn ngữ kia (${day.other_minutes} phút) là ${day.planned_minutes + day.other_minutes} phút, vượt quỹ ${budget} phút/ngày.`,'banner warn'));
    else if (overloaded(day)) out.push(el('p',`⚠ Quá tải: xếp ${day.planned_minutes} phút trong khi bạn rảnh ${day.available_minutes} phút. Hãy dời bớt buổi sang ngày khác.`,'banner warn'));
    return out;
  }
  function detail(session) {
    const card = el('section',undefined,'card rm-detail'), title = el('h3',session.title); title.tabIndex = -1;
    card.append(title,rmStatusChip(session));
    const dl = el('dl',undefined,'rm-facts');
    for (const [k,v] of [['Ngày',`${rmLabel(session.day)}${session.original_day && session.original_day !== session.day ? ` (dời từ ${rmShort(session.original_day)})` : ''}`],['Kỹ năng',session.skill_vi],['Hoạt động',session.activity_vi],['Thời lượng',`${session.minutes} phút${session.timed ? ' · có tính giờ' : ''}`],...(rmExtras(session) ? [['Nội dung mới',rmExtras(session)]] : []),['Ưu tiên',RM_PRIORITY[session.priority] || '—'],['Giai đoạn',`Tuần ${session.week_index} · ${session.phase_vi || ''}`]]) dl.append(el('dt',k),el('dd',v));
    card.append(dl);
    if (warning) { const w = el('p',warning,'banner warn'); w.setAttribute('role','status'); card.append(w); }
    const act = async (action, extra = {}) => {
      const result = await api(`/roadmap/sessions/${session.id}`,'PATCH',{action,...extra});
      warning = result.warning_vi || ''; state.session = session.id;
      if (warning) platform?.say(warning);
      if (action === 'done') experience?.feedback('correct','Thêm một buổi học hoàn thành. Làm tốt lắm!',`roadmap:session:${session.id}`);
      if (extra.day) state.day = extra.day;
      await load(); await onChange(); box.querySelector('.rm-detail h3')?.focus();
    };
    const actions = el('div',undefined,'actions');
    if (rmOpen(session.status)) actions.append(button('Bắt đầu',() => runAction(session.action)),button('Đánh dấu xong',() => act('done'),true),button('Bỏ qua buổi này',() => act('skip'),true));
    else actions.append(...(session.status === 'done' && session.action ? [button('Học tiếp',() => runAction(session.action),true)] : []),button('Hoàn tác',() => act('undo'),true));
    card.append(actions);
    if (rmOpen(session.status)) {
      const when = el('input'), move = button('Dời buổi',() => act('move',{day:when.value}),true); when.type = 'date'; when.min = rmToday(); when.max = rmAdd(roadmap.exam_date,-1); when.value = '';
      move.disabled = true; move.dataset.keepDisabled = 'true'; when.addEventListener('input',() => { move.disabled = !when.value; move.dataset.keepDisabled = String(!when.value); });
      const row = el('div',undefined,'actions rm-move'); row.append(field('Dời sang ngày',when),move); card.append(row);
    }
    return card;
  }
  function draw() {
    const [from,to] = range(), out = [], toolbar = el('div',undefined,'rm-toolbar');
    out.push(el('h2','Lịch học'));
    const tabs = el('div',undefined,'tabs'); tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','Kiểu xem lịch');
    for (const [key,label] of [['month','Tháng'],['week','Tuần']]) {
      const tab = el('button',label,'tab'); tab.type = 'button'; tab.setAttribute('role','tab'); tab.setAttribute('aria-selected',String(state.view === key)); tab.tabIndex = state.view === key ? 0 : -1;
      tab.addEventListener('click',() => { state.view = key; state.session = null; reload(); }); tabs.append(tab);
    }
    const prev = el('button','‹ Trước','btn secondary small'), next = el('button','Sau ›','btn secondary small'), now = el('button','Hôm nay','btn secondary small');
    prev.type = next.type = now.type = 'button'; prev.addEventListener('click',() => shift(-1)); next.addEventListener('click',() => shift(1));
    now.addEventListener('click',() => { state.cursor = rmToday(); state.day = rmToday(); state.session = null; reload(); });
    const d = rmDate(state.cursor), title = el('strong',state.view === 'month' ? `Tháng ${d.getMonth() + 1}/${d.getFullYear()}` : `Tuần ${rmShort(from)} – ${rmShort(to)}`,'rm-title'); title.setAttribute('aria-live','polite');
    toolbar.append(tabs,prev,title,next,now); out.push(toolbar);
    const skills = new Map(); for (const day of days) for (const s of day.sessions) skills.set(s.skill,s.skill_vi);
    if (skills.size) { const legend = el('ul',undefined,'rm-legend'); for (const [key,label] of skills) { const li = el('li'); li.append(el('span',undefined,`rm-dot ${rmSkillClass(key)}`),el('span',label)); legend.append(li); } out.push(legend); }
    if (state.view === 'month') {
      const grid = el('div',undefined,'rm-month'), header = el('div',undefined,'rm-row');
      grid.setAttribute('role','grid'); grid.setAttribute('aria-label',`Lịch tháng ${rmDate(state.cursor).getMonth() + 1}`); header.setAttribute('role','row');
      for (const [,,short] of RM_DAYS) { const wd = el('span',short,'rm-wd'); wd.setAttribute('role','columnheader'); header.append(wd); }
      grid.append(header);
      for (let i = 0; i < days.length; i += 7) { const row = el('div',undefined,'rm-row'); row.setAttribute('role','row'); for (const day of days.slice(i,i + 7)) row.append(monthCell(day)); grid.append(row); }
      out.push(grid);
      const selected = byDay(state.day), panel = el('section',undefined,'card rm-day-panel');
      if (selected) {
        panel.append(el('h3',rmLabel(selected.date)),...dayInfo(selected));
        if (!selected.sessions.length) panel.append(el('p','Không có buổi học nào trong ngày này.','muted'));
        for (const s of selected.sessions) panel.append(sessionButton(s));
        out.push(panel);
      }
    } else {
      const week = el('div',undefined,'rm-week');
      for (const day of days) {
        const col = el('section',undefined,`rm-col${day.date === rmToday() ? ' today' : ''}`);
        col.append(el('h3',rmLabel(day.date)),...dayInfo(day));
        for (const s of day.sessions) col.append(sessionButton(s));
        if (!day.sessions.length) col.append(el('small','Trống','muted'));
        week.append(col);
      }
      out.push(week);
    }
    const session = state.session && find(state.session);
    if (session) out.push(detail(session));
    box.replaceChildren(...out);
  }
  box.className = 'rm-calendar card';
  reload();
}

// Dashboard card: today's roadmap sessions, or a call to action when no roadmap exists yet.
function roadmapDashboardCard(plan) {
  const card = el('section',undefined,'card rm-today');
  if (!plan) {
    card.append(el('h2','Lộ trình học'),el('p','Chưa có lộ trình cho hôm nay. Lập lộ trình để biết mỗi ngày nên học gì tới ngày thi.'),button('Lập lộ trình',() => navigate('roadmap')));
    return card;
  }
  card.append(el('h2','Hôm nay theo lộ trình'),el('p',`Tuần ${plan.week_index}${plan.phase_vi ? ` · ${plan.phase_vi}` : ''}`,'muted'));
  if (!plan.sessions.length) card.append(el('p','Hôm nay không có buổi nào theo lộ trình.','muted'));
  for (const session of plan.sessions) card.append(rmSessionLine(session,() => renderDashboard()));
  card.append(button('Mở lịch lộ trình',() => navigate('roadmap'),true));
  return card;
}
