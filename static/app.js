'use strict';

const root = document.querySelector('#root');
const notice = document.querySelector('#notice');
let noticeTimer, user, profile, page = 'dashboard';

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
    throw new Error(data?.error || (response.status === 422 ? 'Dữ liệu chưa đúng định dạng.' : `Yêu cầu thất bại (${response.status}).`));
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
    finally { node.disabled = false; }
  });
  return node;
}

function stopAudio() { window.speechSynthesis?.cancel(); }

function renderAuth(register = false) {
  stopAudio();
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
  root.innerHTML = `<div class="layout"><aside class="sidebar"><div><div class="brand">english<span>path.</span></div><small>Luyện tập có định hướng</small></div><nav aria-label="Điều hướng chính"></nav><div class="user-box"><div><p id="user-name"></p><small>Từng bước đến mục tiêu</small></div></div></aside><main><div class="topline"><p class="eyebrow">Không gian học tập</p><span class="badge"></span></div><h1></h1><p class="lead" id="subtitle"></p><div id="view"></div></main></div>`;
  root.querySelector('#user-name').textContent = user.display_name;
  root.querySelector('main h1').textContent = title;
  root.querySelector('#subtitle').textContent = subtitle;
  root.querySelector('.badge').textContent = profile ? `${profile.exam.toUpperCase()} · Mục tiêu ${profile.target}` : 'Bước đầu tiên';
  for (const [id, label] of [['dashboard','Tổng quan'],['practice','Luyện tập'],['lessons','Bài học'],['vocab','Từ vựng'],['profile','Mục tiêu của tôi']]) {
    const node = button(label, () => navigate(id));
    node.className = page === id ? 'active' : '';
    node.disabled = !profile && id !== 'profile';
    root.querySelector('nav').append(node);
  }
  const logout = button('Đăng xuất', async () => {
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
  stopAudio();
  page = next;
  if (!profile && page !== 'profile') page = 'profile';
  if (page === 'profile') return renderProfile();
  if (page === 'practice') return renderPracticeList();
  if (page === 'lessons') return renderLessons();
  if (page === 'vocab') return renderVocab();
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
  const data = await api('/progress');
  if (!view.isConnected) return;
  const hero = el('section', undefined, 'card hero');
  hero.append(el('p','Sẵn sàng cho hôm nay?','eyebrow'),el('h2',`${profile.daily_minutes} phút cho mục tiêu ${profile.target}`),el('p','Bắt đầu bằng một bài Nghe hoặc Đọc. Xem lại lời giải và ghi nhớ cách tìm đáp án.','lead'),button('Bắt đầu luyện tập →',() => navigate('practice')));
  view.append(hero);
  const metrics = el('div', undefined, 'grid metrics');
  for (const [value,label] of [[data.attempts,'Bài đã hoàn thành'],[data.total,'Câu đã luyện'],[data.total ? `${Math.round(data.correct/data.total*100)}%` : '—','Tỷ lệ trả lời đúng']]) {
    const card = el('div',undefined,'card metric'); card.append(el('strong',String(value)),el('span',label)); metrics.append(card);
  }
  view.append(metrics,el('h2','Bài luyện gần đây'));
  const history = el('div',undefined,'card');
  if (!data.history.length) history.append(el('p','Bài luyện đầu tiên đang chờ bạn.','empty'));
  for (const item of data.history) {
    const row = el('div',undefined,'row');
    row.append(el('span',`${item.exam.toUpperCase()} · ${item.section}`),button(`${item.correct}/${item.total} đúng · Xem lại`,() => openAttempt(item.id),true)); history.append(row);
  }
  view.append(history);
}

async function renderPracticeList() {
  const view = shell('Luyện tập từng phần', 'Chọn một dạng bài, tập trung làm và xem lời giải ngay sau khi nộp.');
  const data = await api(`/catalog?exam=${profile.exam}`);
  if (!view.isConnected) return;
  for (const [skill,title] of [['listening','Nghe hiểu'],['reading','Đọc hiểu']]) {
    view.append(el('h2',title,'section-header'));
    const grid = el('div',undefined,'grid');
    const sections = data.sections.filter(s => s.skill === skill && s.items > 0);
    for (const section of sections) {
      const card = el('section',undefined,'card');
      card.append(el('p',profile.exam.toUpperCase(),'eyebrow'),el('h3',section.name_vi),el('p',`${section.items} bài · ${section.questions} câu hỏi`,'muted'),button('Luyện phần này →',async () => {
        const attempt = await api('/practice','POST',{exam:profile.exam,skill,section:section.section});
        renderAttempt(attempt);
      })); grid.append(card);
    }
    if (!sections.length) grid.append(el('p','Nội dung đang được bổ sung.','empty'));
    view.append(grid);
  }
}

function speak(lines) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) throw new Error('Trình duyệt chưa hỗ trợ đọc văn bản. Hãy dùng Chrome hoặc Edge.');
  stopAudio();
  const voices = speechSynthesis.getVoices();
  let index = 0;
  function next() {
    if (index >= lines.length) return;
    const line = lines[index++];
    const utterance = new SpeechSynthesisUtterance(line.text);
    utterance.lang = line.voice || 'en-US';
    utterance.voice = voices.find(v => v.lang === utterance.lang) || null;
    utterance.rate = .9;
    utterance.onend = next;
    utterance.onerror = event => { if (!['interrupted','canceled'].includes(event.error)) showError(new Error('Không phát được giọng đọc. Kiểm tra giọng tiếng Anh trên thiết bị.')); };
    speechSynthesis.speak(utterance);
  }
  next();
}

async function openAttempt(id) { renderAttempt(await api(`/practice/${id}`)); }

function renderAttempt(attempt) {
  stopAudio();
  page = 'practice';
  const {item,result} = attempt;
  const audioLines = [...(item.audio_script || [])];
  if (item.options_audio_only) {
    for (const question of item.questions) {
      for (const [index, text] of question.options.entries()) {
        audioLines.push({text:`${question.labels[index]}. ${text}`,voice:item.audio_script?.[0]?.voice || 'en-US'});
      }
    }
  }
  const view = shell(item.title,`${item.exam.toUpperCase()} · ${item.section} · ${item.questions.length} câu`);
  view.append(button('← Chọn phần khác',() => navigate('practice'),true));
  if (item.context) view.append(el('p',item.context,'passage'));
  if (item.image_description) view.append(el('p',`Mô tả tranh: ${item.image_description}`,'passage'));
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
    if (result) {
      const feedback = result.feedback.find(f => f.id === question.id);
      if (feedback) {
        const box = el('div',undefined,`feedback${feedback.correct ? ' correct' : ''}`);
        box.append(el('strong',`${feedback.correct ? '✓ Đúng' : 'Cần xem lại'} · Đáp án: ${feedback.answer}`),el('p',feedback.explanation_vi));
        if (feedback.evidence) box.append(el('p',`Bằng chứng: ${feedback.evidence}`));
        if (feedback.trap_vi) box.append(el('p',`Lưu ý: ${feedback.trap_vi}`));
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
        const graded = await api(`/practice/${attempt.attempt_id}/submit`,'POST',{answers});
        renderAttempt({...attempt,result:graded}); window.scrollTo({top:0,behavior:'smooth'});
      } catch (error) { showError(error); }
      finally { submit.disabled = false; }
    });
  }
  if (result) {
    const summary = el('section',undefined,'card hero');
    summary.append(el('p','Hoàn thành bài luyện','eyebrow'),el('h2',`${result.correct}/${result.total} câu trả lời đúng`),el('p',`Điểm quy đổi tham khảo: ${result.score.value}`),el('small',result.score.note_vi));
    view.append(summary);
  }
  view.append(form);
  if (result && audioLines.length) {
    const transcript = el('details',undefined,'card'); transcript.append(el('summary','Transcript'));
    for (const line of audioLines) transcript.append(el('p',`${line.speaker ? `${line.speaker}: ` : ''}${line.text}`));
    view.append(transcript);
  }
}

async function renderLessons() {
  const view = shell('Thư viện bài học','Chiến lược làm bài và phương pháp học, giải thích bằng tiếng Việt.');
  const lessons = await api(`/lessons?exam=${profile.exam}`);
  if (!view.isConnected) return;
  for (const lesson of lessons) {
    const details = el('details',undefined,'card');
    details.append(el('summary',lesson.title),el('div',lesson.body_md,'lesson')); view.append(details);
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
    card.append(button('Nghe phát âm',() => speak([{text:word.word,voice:'en-US'}]),true));
    grid.append(card);
  }
  view.append(grid);
  const actions = el('div',undefined,'actions section-header');
  if (offset > 0) actions.append(button('← Trang trước',() => renderVocab(offset-30),true));
  if (offset+30 < data.total) actions.append(button('Trang sau →',() => renderVocab(offset+30),true));
  view.append(actions);
}

(async () => {
  try { await loadUser(); }
  catch (error) {
    renderAuth();
    if (error.message !== 'Vui lòng đăng nhập') showError(error);
  }
})();
