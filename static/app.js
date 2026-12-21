'use strict';

const root = document.querySelector('#root');
const notice = document.querySelector('#notice');
let noticeTimer, user, profile, page = 'dashboard';
let cleanups = [];
let pendingSave = null;
let speechEpoch = 0;
let fieldId = 0;
const skillNames = {listening:'Nghe',reading:'Đọc',writing:'Viết',speaking:'Nói',general:'Nghe + Đọc'};

function cleanupView() {
  for (const cleanup of cleanups.splice(0)) cleanup();
  stopAudio();
}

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

async function api(path, method = 'GET', body) {
  const response = await fetch(`/api${path}`, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Exam-Request': '1' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    if (response.status === 401 && user) { user = null; profile = null; renderAuth(); }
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

function stopAudio() { speechEpoch++; window.speechSynthesis?.cancel(); }

function renderAuth(register = false) {
  cleanupView();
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
  root.innerHTML = `<div class="layout"><aside class="sidebar"><div><div class="brand">english<span>path.</span></div><small>Luyện tập có định hướng</small></div><nav aria-label="Điều hướng chính"></nav><div class="user-box"><div><p id="user-name"></p><small>Từng bước đến mục tiêu</small></div></div></aside><main><div class="topline"><p class="eyebrow">Không gian học tập</p><span class="badge"></span></div><h1></h1><p class="lead" id="subtitle"></p><div id="view"></div></main></div>`;
  root.querySelector('#user-name').textContent = user.display_name;
  root.querySelector('main h1').textContent = title;
  root.querySelector('#subtitle').textContent = subtitle;
  root.querySelector('.badge').textContent = profile ? `${profile.exam.toUpperCase()} · Mục tiêu ${profile.target}` : 'Bước đầu tiên';
  for (const [id, label] of [['dashboard','Tổng quan'],['practice','Luyện tập'],['study','Đọc/nghe mở rộng'],['tests','Thi thử & chẩn đoán'],['writing','Luyện Viết'],['speaking','Luyện Nói'],['srs','Ôn flashcard'],['errors','Sổ lỗi sai'],['lessons','Bài học'],['vocab','Từ vựng'],['profile','Mục tiêu của tôi']]) {
    const node = button(label, () => navigate(id));
    node.className = page === id ? 'active' : '';
    node.disabled = !profile && id !== 'profile';
    root.querySelector('nav').append(node);
  }
  const logout = button('Đăng xuất', async () => {
    if (pendingSave) await pendingSave();
    await api('/auth/logout', 'POST', {});
    user = null; profile = null; renderAuth();
  });
  root.querySelector('.user-box').append(logout);
  return root.querySelector('#view');
}

async function loadUser() {
  user = await api('/me');
  profile = await api('/profile');
  await navigate(profile ? 'dashboard' : 'profile');
}

async function navigate(next) {
  if (pendingSave) await pendingSave();
  page = next;
  if (!profile && page !== 'profile') page = 'profile';
  if (page === 'profile') return renderProfile();
  if (page === 'practice') return renderPracticeList();
  if (page === 'lessons') return renderLessons();
  if (page === 'vocab') return renderVocab();
  if (page === 'srs') return renderCards();
  if (page === 'errors') return renderErrors();
  if (page === 'tests') return renderTests();
  if (page === 'study') return renderStudy();
  if (page === 'writing' || page === 'speaking') return renderTasks(page);
  return renderDashboard();
}

function renderProfile() {
  const view = shell('Đặt mục tiêu của bạn', 'Chọn kỳ thi và nhịp học phù hợp với lịch sinh hoạt. Bạn có thể thay đổi bất cứ lúc nào.');
  view.innerHTML = `<form class="card stack profile-form"><label class="field">Kỳ thi<select name="exam"><option value="toeic">TOEIC</option><option value="ielts">IELTS Academic</option></select></label><label class="field">Điểm mục tiêu<input type="number" name="target" required></label><div class="grid"><label class="field">Ngày thi (không bắt buộc)<input type="date" name="exam_date"></label><label class="field">Số phút học mỗi ngày<input type="number" name="daily_minutes" min="15" max="240" required></label></div><div><button class="btn" type="submit">Lưu mục tiêu</button></div><small>Khi chuyển kỳ thi, lịch sử bài luyện của kỳ thi trước vẫn được giữ lại.</small></form>`;
  const form = view.querySelector('form');
  const fields = form.elements;
  fields.exam.value = profile?.exam || 'toeic';
  function updateTarget() {
    const toeic = fields.exam.value === 'toeic';
    fields.target.min = toeic ? 450 : 5;
    fields.target.max = toeic ? 990 : 8.5;
    fields.target.step = toeic ? 5 : .5;
    fields.target.value = profile?.exam === fields.exam.value ? profile.target : (toeic ? 750 : 6.5);
  }
  updateTarget();
  fields.exam.addEventListener('change', updateTarget);
  fields.daily_minutes.value = profile?.daily_minutes || 45;
  fields.exam_date.value = profile?.exam_date || '';
  const now = new Date();
  fields.exam_date.min = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      profile = await api('/profile', 'PUT', { exam: fields.exam.value, target: Number(fields.target.value), exam_date: fields.exam_date.value || null, daily_minutes: Number(fields.daily_minutes.value) });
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
  hero.append(el('p','Sẵn sàng cho hôm nay?','eyebrow'),el('h2',`${profile.daily_minutes} phút cho mục tiêu ${profile.target}`),el('p','Bắt đầu bằng một bài Nghe hoặc Đọc. Xem lại lời giải và ghi nhớ cách tìm đáp án.','lead'),button('Bắt đầu luyện tập →',() => navigate('practice')));
  view.append(hero);
  const metrics = el('div', undefined, 'grid metrics');
  for (const [value,label] of [[data.attempts,'Bài đã hoàn thành'],[data.total,'Câu đã luyện'],[data.total ? `${Math.round(data.correct/data.total*100)}%` : '—','Tỷ lệ trả lời đúng']]) {
    const card = el('div',undefined,'card metric'); card.append(el('strong',String(value)),el('span',label)); metrics.append(card);
  }
  view.append(metrics,el('h2','Bài luyện gần đây'));
  const today = el('section',undefined,'card');
  today.append(el('h2',`Hôm nay · ${dashboard.plan.phase}`),el('p',`Chuỗi học ${dashboard.streak} ngày · ${dashboard.srs_due} thẻ và ${dashboard.errors_due} câu sai đến hạn`));
  for (const task of dashboard.plan.tasks) {
    const row = el('div',undefined,'row');
    row.append(el('span',`${task.done ? '✓ ' : ''}${task.title} · ${task.minutes} phút`));
    if (!task.done) {
      const actions = el('div',undefined,'actions');
      actions.append(button('Mở bài',() => navigate(task.kind === 'srs' ? 'srs' : task.kind === 'followup' ? ['writing','speaking'].includes(task.payload.skill) ? task.payload.skill : 'errors' : task.payload.mode === 'mock' ? 'tests' : ['writing','speaking'].includes(task.payload.skill) ? task.payload.skill : task.payload.mode === 'foundation' ? 'study' : 'practice'),true),button('Đánh dấu xong',async () => { await api(`/plan/${task.id}/done`,'POST',{}); await renderDashboard(); },true));
      row.append(actions);
    }
    today.append(row);
  }
  view.insertBefore(today,view.lastChild);
  const estimates = el('section',undefined,'card');
  estimates.append(el('h2','Ước tính đầu vào'));
  for (const [skill,label] of Object.entries(skillNames).filter(([key]) => key !== 'general')) {
    const value = dashboard.profile?.[skill];
    estimates.append(el('p',`${label}: ${value == null ? 'chưa chẩn đoán' : value}${['writing','speaking'].includes(skill) ? ' · thang văn bản 0–9, chưa đo phát âm' : ''}`));
  }
  if (dashboard.overall_estimate != null) estimates.append(el('p',`IELTS overall tham khảo: ${dashboard.overall_estimate}`),el('small',dashboard.overall_note_vi));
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

function addPhraseCard(view, phrase = '', meaning = '', sourceItem, title = 'Lưu cụm từ vào SRS') {
  const box = el('details',undefined,'card'); box.append(el('summary',title));
  const front = el('input'), back = el('textarea'); front.maxLength = 300; back.maxLength = 1000;
  front.value = phrase.slice(0,300); back.value = meaning.slice(0,1000);
  const status = el('p',undefined,'muted');
  box.append(field('Cụm tiếng Anh',front),field('Nghĩa tiếng Việt hoặc cách diễn đạt tương đương',back),button('Thêm hai chiều vào SRS',async () => {
    await api('/srs','POST',{word:front.value.trim(),meaning_vi:back.value.trim(),exam:profile.exam,context:meaning.slice(0,2000),source_item:sourceItem});
    status.textContent = 'Đã lưu hai chiều. Ôn lại và dùng cụm trong câu mới.';
  },true),status); view.append(box); return {front,back,box,status};
}

async function renderStudy() {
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
  const view = shell(item.title,'Đọc/nghe để hiểu ý chính. Bắt đầu phiên, hoàn thành bài rồi ghi nhận thời gian.');
  const mode = select(item.skill === 'reading' ? [['extensive','Đọc mở rộng'],['skim','Skimming · 60 giây'],['scan','Scanning · 30 giây']] : [['extensive','Nghe mở rộng']]);
  const status = el('p'), body = el('div'); body.hidden = true;
  const lookup = addPhraseCard(body,'','',item.id,'Tra từ hoặc lưu cụm trong bài');
  let session, started, timer, active = false;
  async function lookupWord(word) {
    lookup.box.open = true; lookup.front.value = word;
    const data = await api(`/vocab?exam=${profile.exam}&q=${encodeURIComponent(word)}`);
    if (!view.isConnected) return;
    const entry = data.words.find(w => w.word.toLowerCase() === word.toLowerCase());
    if (entry) {
      lookup.back.value = entry.meaning_vi;
      await api('/srs','POST',{word:entry.word,context:entry.example,source_item:item.id});
      if (view.isConnected) lookup.status.textContent = `${entry.meaning_vi} · ${entry.example} · Đã thêm SRS.`;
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
  const response = el('textarea'); response.rows = 3; response.placeholder = 'Một câu tóm tắt ý chính, hoặc thông tin bạn tìm được…'; body.append(field('Ghi nhớ sau khi đọc/nghe',response));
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
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) throw new Error('Trình duyệt chưa hỗ trợ đọc văn bản. Hãy dùng Chrome hoặc Edge.');
  stopAudio();
  const voices = speechSynthesis.getVoices();
  const epoch = speechEpoch;
  let index = 0;
  function next() {
    if (epoch !== speechEpoch || index >= lines.length) return;
    const line = lines[index++];
    onLine(index - 1);
    const utterance = new SpeechSynthesisUtterance(line.text);
    utterance.lang = line.voice || 'en-US';
    utterance.voice = voices.find(v => v.lang === utterance.lang) || null;
    utterance.rate = rate;
    utterance.onend = next;
    utterance.onerror = event => { if (!['interrupted','canceled'].includes(event.error)) showError(new Error('Không phát được giọng đọc. Kiểm tra giọng tiếng Anh trên thiết bị.')); };
    speechSynthesis.speak(utterance);
  }
  next();
}

async function openAttempt(id) {
  const previous = root.firstElementChild, data = await api(`/practice/${id}`);
  if (previous?.isConnected) renderAttempt(data);
}

function renderAttempt(attempt) {
  stopAudio();
  page = 'practice';
  const {item,result} = attempt;
  const audioLines = [...(item.audio_script || [])];
  if (item.options_audio_only) audioLines.splice(0,audioLines.length,...practiceAudio(item));
  const view = shell(item.title,`${item.exam.toUpperCase()} · ${item.section} · ${item.questions.length} câu`);
  if (!result && item.skill === 'reading') addCountdown(view,item.exam === 'ielts' ? 1200 : item.questions.length * 60,'Định mức đọc');
  if (!result && item.skill === 'listening') view.append(el('p','Trước khi nghe: đọc câu hỏi, dự đoán loại thông tin (tên, số, thời gian, lý do) và chú ý câu tự sửa.','card'));
  view.append(button('← Chọn phần khác',() => navigate('practice'),true));
  if (item.context) view.append(el('p',item.context,'passage'));
  if (item.image) appendImage(view,item.image);
  if (item.image_description && (!item.image || result)) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
  if (item.graphic) view.append(el('pre',item.graphic,'passage'));
  if (audioLines.length) {
    const audio = el('div',undefined,'audio');
    audio.append(el('p','Nghe đoạn hội thoại / bài nói'),button('▶ Phát bài nghe',() => speak(audioLines)),document.createTextNode(' '),button('Dừng',stopAudio,true),el('p','Giọng đọc tổng hợp phụ thuộc thiết bị; transcript mở sau khi nộp.','footnote'));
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
        if (feedback.evidence) addPhraseCard(box,question.prompt || '',feedback.evidence,item.id,'Đối chiếu câu hỏi ↔ bằng chứng; chọn cụm tương đương để ôn');
        field.append(box);
      }
    }
    form.append(field);
  }
  if (!result) {
    const submit = el('button','Nộp bài & xem lời giải','btn'); submit.type = 'submit'; form.append(submit);
    form.append(el('p','Câu bỏ trống được tính là chưa đúng.','footnote'));
    form.addEventListener('submit',async event => {
      event.preventDefault(); submit.disabled = true; stopAudio();
      const data = new FormData(form);
      try {
        const answers = Object.fromEntries([...inputs].map(([id,name]) => [id,data.get(name) || '']));
        const evidence = evidenceInputs.size ? Object.fromEntries([...evidenceInputs].map(([id,input]) => [id,input.value.trim()])) : undefined;
        const graded = await api(`/practice/${attempt.attempt_id}/submit`,'POST',{answers,evidence});
        if (view.isConnected) { renderAttempt({...attempt,result:graded}); window.scrollTo({top:0,behavior:'smooth'}); }
      } catch (error) { showError(error); }
      finally { submit.disabled = false; }
    });
  }
  if (result) {
    const summary = el('section',undefined,'card hero');
    summary.append(el('p','Hoàn thành bài luyện','eyebrow'),el('h2',`${result.correct}/${result.total} câu trả lời đúng`),el('p',`Điểm quy đổi tham khảo: ${result.score.value}`),el('small',result.score.note_vi));
    if (result.reading_wpm != null) summary.append(el('p',`${Math.round(result.reading_wpm)} từ/phút · gồm thời gian trả lời câu hỏi`));
    view.append(summary);
  }
  view.append(form);
  if (result && audioLines.length) {
    const transcript = el('details',undefined,'card'); transcript.append(el('summary','Transcript'));
    const paragraphs = audioLines.map(line => el('p',`${line.speaker ? `${line.speaker}: ` : ''}${line.text}`));
    transcript.append(button('▶ Nghe kèm transcript',() => {
      transcript.open = true;
      speak(audioLines,.9,index => paragraphs.forEach((node,i) => { node.className = i === index ? 'transcript-active' : ''; }));
    },true),...paragraphs);
    view.append(transcript);
    addListeningReview(view,item);
  }
  if (result) { addReflection(view,{attempt_id:attempt.attempt_id}); addItemVocab(view,item); }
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
    card.append(button('Nghe phát âm',() => speak([{text:word.word,voice:'en-US'}]),true),button('Thêm vào ôn tập',async () => {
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
  let stream, media, recognition, url, timer, started, live = true, textBefore = '';
  const stop = () => {
    clearInterval(timer);
    recognition?.stop();
    if (media?.state === 'recording') media.stop();
    stream?.getTracks().forEach(track => track.stop());
    if (started) duration.value = Math.max(1,Math.round((performance.now() - started) / 1000));
    started = null;
    startButton.dataset.keepDisabled = String(!live); startButton.disabled = !live; stopButton.disabled = true;
  };
  const startButton = button('● Ghi âm',async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Trình duyệt chưa hỗ trợ ghi âm. Bạn có thể tự nhập transcript và thời lượng.');
    stopAudio();
    stream = await navigator.mediaDevices.getUserMedia({audio:true});
    if (!live) { stream.getTracks().forEach(track => track.stop()); return; }
    try {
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
          recognition = new Recognition(); recognition.lang = 'en-US'; recognition.continuous = true; recognition.interimResults = false;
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
    } catch (error) { stop(); throw error; }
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
  box.append(field('Chọn câu',line),field('Tốc độ',speed),button('▶ Nghe câu này',() => speak([lines[Number(line.value)]],Number(speed.value))),field('Chép lại câu bạn nghe được',text),button('Đối chiếu',async () => {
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
      try { await api('/srs/review','POST',{word:card.word,direction:card.direction,version:card.version,quality}); index++; next(); }
      catch (error) { if (error.status === 409) await renderCards(); throw error; }
      finally { buttons.forEach(node => { node.disabled = false; }); }
    },quality < 3));
    answer.append(grades);
    box.append(button('Lật thẻ',() => { answer.hidden = false; }),answer);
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

async function renderTests() {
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
  const audio = el('section',undefined,'card'); audio.append(button('▶ Kiểm tra giọng đọc',() => speak([{text:'Welcome. Please check that you can hear this recording clearly.',voice:'en-US'}]),true)); view.append(audio);
  const diagnostic = el('section',undefined,'card');
  diagnostic.append(el('h2','Chẩn đoán đủ 4 kỹ năng'),el('p','Chọn chế độ chẩn đoán Nghe + Đọc ở trên; làm thêm một bài Viết và Nói với tùy chọn cập nhật đầu vào. Điểm Viết/Nói chỉ dựa trên văn bản, chưa đo phát âm.'),button('Chẩn đoán Viết',() => renderTasks('writing',true),true),button('Chẩn đoán Nói',() => renderTasks('speaking',true),true));
  view.append(diagnostic);
  const ids = testIds();
  if (ids.length) {
    const active = el('section',undefined,'card'); active.append(el('h2','Bài đã mở trên thiết bị này'));
    for (const id of [...ids].reverse()) active.append(button(`Tiếp tục / xem bài #${id}`,() => openTest(id),true));
    view.append(active);
  }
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
          if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) throw new Error('Trình duyệt chưa có TTS. Kiểm tra giọng đọc trước khi nhận audio.');
          const audio = await api(`/tests/${data.attempt_id}/audio`,'POST',{item_id:item.id});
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
  page = skill;
  const view = shell(`${diagnostic ? 'Chẩn đoán' : 'Luyện'} ${skillNames[skill]}`,'Chọn đề, thực hành, tự kiểm tra và sửa lại theo phản hồi. Bài mẫu mở sau khi nộp.');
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
      view.append(progressChart(`Cùng chủ đề ${taskId} · tốc độ`,rounds.map(s => ({label:`#${s.id} · ${s.metrics.duration_sec}s`,value:Math.round(s.metrics.wpm)})),'từ/phút'),progressChart('Từ đệm trong các lượt (không đo khoảng dừng)',rounds.map(s => ({label:`#${s.id}`,value:s.metrics.fillers})),'lần'));
    }
  }
}

function genreParts(task) {
  if (task.section === 'task1_academic') return ['Mở bài: diễn đạt lại dữ liệu','Overview: hai xu hướng/đặc điểm nổi bật','Chi tiết 1: so sánh kèm số liệu','Chi tiết 2: đối chiếu nhóm còn lại'];
  if (task.section.includes('email')) return ['Lời chào và mục đích','Trả lời từng yêu cầu + chi tiết','Hành động tiếp theo và lời kết'];
  if (task.section.includes('picture')) return ['Chủ thể + hành động + địa điểm; dùng đủ từ khóa'];
  return ['Mở bài: chủ đề và lập trường','Luận điểm 1 → lý do → ví dụ','Luận điểm 2/ý đối lập → bằng chứng','Kết luận: tổng hợp, không thêm ý mới'];
}

function structuredModel(task, sample) {
  const box = el('details',undefined,'card'); box.append(el('summary',`Phân tích bài mẫu ${sample.score}`),el('p','Màu phân biệt các đoạn; nhãn chức năng là gợi ý để tự đối chiếu với nội dung.','footnote'));
  const parts = genreParts(task), paragraphs = sample.text.split(/\n\s*\n/u);
  paragraphs.forEach((paragraph,i) => { const part = el('div',undefined,'model-part'); part.append(el('strong',parts[Math.min(i,parts.length-1)]),el('p',paragraph)); box.append(part); });
  box.append(el('p',sample.comment_vi)); return box;
}

function renderTaskEditor(task, parent = null, diagnostic = false) {
  page = task.skill;
  const view = shell(task.title,`${task.exam.toUpperCase()} · ${skillNames[task.skill]} · ${parent ? 'Sửa bài đã nộp' : diagnostic ? 'Chẩn đoán đầu vào' : 'Thực hành'}`);
  view.append(button('← Chọn đề',() => renderTasks(task.skill,diagnostic),true),el('div',task.prompt,'passage'));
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
  const updateCount = () => { counter.textContent = `${text.value.trim() ? text.value.trim().split(/\s+/u).length : 0} từ${task.min_words ? ` · Mục tiêu ${task.min_words} từ` : ''}`; };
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
    const limit = select([['0','Tự dừng'],['120','Lượt 1 · 2 phút'],['90','Lượt 2 · 90 giây'],['60','Lượt 3 · 1 phút'],...(task.response_seconds ? [[String(task.response_seconds),`Theo đề · ${task.response_seconds} giây`]] : [])]);
    form.append(field('Lặp cùng chủ đề: chọn giới hạn rồi ghi từng lượt',limit));
    capture = recorder(form,text,duration,() => Number(limit.value));
    form.append(field('Tự nghe: đánh dấu thời điểm ngập ngừng/âm cuối và cách sửa',selfReview),button('Đánh dấu thời điểm đang nghe',() => { selfReview.value += `${selfReview.value ? '\n' : ''}${clock(capture.position())}: `; selfReview.focus(); },true));
    form.append(el('p','Mỗi lượt nói có thể nộp thành một phiên bản mới để so sánh WPM và từ đệm. Tải bản ghi trước khi nộp.','footnote'));
  } else {
    addCountdown(form,(task.time_minutes || 20) * 60,'Thời gian viết');
  }
  for (const label of task.skill === 'writing' ? ['Đã trả lời đúng yêu cầu và có ý chính rõ ràng','Đã kiểm tra bố cục, từ nối và ví dụ','Đã kiểm tra từ vựng, thì và số ít/số nhiều'] : ['Đã nghe lại bản ghi và đánh dấu chỗ ngập ngừng','Đã sửa transcript theo đúng lời mình nói']) {
    const check = el('input'); check.type = 'checkbox'; check.required = true;
    const row = el('label',undefined,'option'); row.append(check,el('span',label)); form.append(row);
  }
  const submit = el('button','Nộp & nhận phản hồi offline','btn'); submit.type = 'submit'; form.append(submit);
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (capture?.isRecording()) { showError(new Error('Dừng ghi và nghe lại bản ghi trước khi nộp.')); return; }
    if (new TextEncoder().encode(text.value).length > 30000) { showError(new Error('Bài làm vượt giới hạn 30000 byte.')); return; }
    submit.disabled = true;
    try {
      const result = await api('/submissions','POST',{task_id:task.id,text:text.value,duration_sec:duration.value ? Number(duration.value) : undefined,parent_id:parent?.id,diagnostic,self_review:selfReview.value});
      if (view.isConnected) await renderSubmission(result);
    } catch (error) { showError(error); } finally { submit.disabled = false; }
  });
  view.append(form);
  const leave = event => { if (text.value.trim() !== (parent?.text || '').trim()) { event.preventDefault(); event.returnValue = ''; } };
  window.addEventListener('beforeunload',leave); cleanups.push(() => window.removeEventListener('beforeunload',leave));
}

function addCountdown(view, seconds, title) {
  const box = el('div',undefined,'actions'), timer = el('strong',`${title}: ${clock(seconds)}`);
  let end, interval;
  const start = button('Bắt đầu đếm giờ',() => {
    clearInterval(interval); end = performance.now() + seconds * 1000;
    interval = setInterval(() => {
      const remaining = Math.max(0,(end - performance.now()) / 1000);
      timer.textContent = `${title}: ${clock(remaining)}`;
      if (!remaining) { clearInterval(interval); timer.textContent = `${title}: hết giờ, kiểm tra và nộp bài.`; }
    },250);
  },true);
  box.append(timer,start); view.append(box); cleanups.push(() => clearInterval(interval));
}

async function openSubmission(id) {
  const previous = root.firstElementChild, data = await api(`/submissions/${id}`);
  if (previous?.isConnected) await renderSubmission(data);
}

function rangeText(range) { return range ? `${range.low}–${range.high}` : 'Chưa đo'; }

async function renderSubmission(data) {
  page = data.task.skill;
  const view = shell('Phản hồi bài làm',`${data.task.title} · Bài #${data.id}${data.parent_id ? ` · Sửa từ #${data.parent_id}` : ''}`);
  const heuristic = data.heuristic, metrics = data.metrics;
  const hero = el('section',undefined,'card hero');
  hero.append(el('h2',`Khoảng văn bản tham khảo: ${rangeText(heuristic.band_range)}`),el('p','Thang 0–9 từ dấu hiệu văn bản. Không phải điểm thi chính thức hay điểm TOEIC Writing/Speaking.'),el('p',`${metrics.word_count} từ · ${metrics.paragraphs} đoạn${data.task.skill === 'speaking' ? ` · ${Math.round(metrics.wpm)} từ/phút · ${metrics.fillers} từ đệm` : ''}`));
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
    const box = el('section',undefined,'card'); box.append(el('h2','So sánh trước → sau'),el('p',`Khoảng tham khảo: ${rangeText(comparison.before_heuristic.band_range)} → ${rangeText(comparison.after_heuristic.band_range)}`),el('p',`Số từ: ${comparison.before_metrics.word_count} → ${metrics.word_count}`));
    if (data.task.skill === 'speaking') box.append(el('p',`Từ/phút: ${Math.round(comparison.before_metrics.wpm)} → ${Math.round(metrics.wpm)} · Từ đệm: ${comparison.before_metrics.fillers} → ${metrics.fillers}`));
    view.append(box);
  }
  if (heuristic.self_review) view.append(details('Tự nhận xét trước khi xem phản hồi',heuristic.self_review));
  for (const sample of data.samples || []) view.append(data.task.skill === 'writing' ? structuredModel(data.task,sample) : details(`Bài mẫu ${sample.score}`,`${sample.text}\n\n${sample.comment_vi}`));
  if (data.task.skill === 'speaking' && data.samples?.length) {
    const gap = el('section',undefined,'grid card'); gap.append(details('Lời mình nói',data.text),details('Đối chiếu bài mẫu; chọn cụm để nói lại',data.samples[0].text)); view.append(gap);
  }
  for (const phrase of data.task.useful_language || []) addPhraseCard(view,phrase,'',undefined,`Ôn cụm: ${phrase}`);
  view.append(button('Sửa bài & nộp phiên bản tiếp theo',() => renderTaskEditor(data.task,data)),button('← Danh sách đề',() => renderTasks(data.task.skill),true));
  addReflection(view,{submission_id:data.id});
  await addAiGrading(view,data);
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

(async () => {
  try { await loadUser(); }
  catch (error) {
    renderAuth();
    if (error.message !== 'Vui lòng đăng nhập') showError(error);
  }
})();
