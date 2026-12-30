'use strict';
// Reading hub (VOA news + Gutenberg books) and the reader. Shares helpers (api, el, button, shell, go, ...) with app.js.
// Everything coming from news/books (titles, paragraphs, notes) is untrusted: only textContent is ever used.
const RD_LEVELS = ['A2','B1','B2','C1'];
const RD_AUDIO_HOST = 'voa-audio.voanews.eu';
const RD_SOURCE_HOSTS = ['learningenglish.voanews.com','www.gutenberg.org','gutenberg.org'];
let rdTab = 'news', rdFeed = 'science';

function rdPrefs() {
  const base = {size:18,lh:1.75,theme:matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'};
  try { return {...base,...JSON.parse(localStorage.getItem(`ep:reader:${user.id}`) || '{}')}; } catch { return base; }
}
function rdSavePrefs(prefs) { try { localStorage.setItem(`ep:reader:${user.id}`,JSON.stringify(prefs)); } catch { /* storage unavailable */ } }
const rdDate = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? String(value || '') : d.toLocaleDateString('vi-VN'); };
const rdHue = text => [...String(text || '')].reduce((h,c) => (h * 31 + c.charCodeAt(0)) % 360,7);
const rdWords = text => (text.match(/\S+/g) || []).length;
function rdSafeUrl(url, hosts) { try { const u = new URL(url); return u.protocol === 'https:' && hosts.includes(u.hostname) ? u.href : null; } catch { return null; } }
function rdNote(text, kind = 'warn') { const node = el('p',text,`banner ${kind}`); node.setAttribute('role','status'); return node; }

// Images are only ever loaded through our own proxy (CSP img-src 'self').
function rdImage(image, width, height, onFail) {
  const img = el('img');
  img.loading = 'lazy'; img.decoding = 'async'; img.width = width; img.height = height; img.alt = image.alt || '';
  img.addEventListener('error',() => { img.remove(); onFail?.(); });
  img.src = `/api/reading/image?u=${encodeURIComponent(image.url)}`;
  return img;
}
function rdFigure(image, className) {
  const figure = el('figure',undefined,className);
  figure.append(rdImage(image,650,366,() => figure.remove()));
  if (image.caption) figure.append(el('figcaption',image.caption));
  return figure;
}
function rdCover(node, image) {
  if (!image) return;
  node.classList.add('has-img');
  // The CSS tile underneath already names the book, so the cover itself is decorative here.
  node.append(rdImage({url:image.url},200,300,() => node.classList.remove('has-img')));
}

function rdImportMessage(error) {
  const text = error.message || '';
  if (error.status === 422) {
    if (/AP|Reuters/.test(text)) return 'Bài này có nội dung AP/Reuters nên không thuộc phạm vi công cộng và không được lưu. Hãy chọn bài khác.';
    if (/video|trích/.test(text)) return 'Bài này chủ yếu là video hoặc không có phần chữ để đọc. Hãy chọn một bài khác.';
    if (/dài/.test(text)) return 'Cuốn sách này quá dài để lưu (tối đa 3 MB văn bản). Hãy chọn cuốn khác.';
    return `Không lưu được: ${text}`;
  }
  if (error.status === 502) return 'Nguồn bên ngoài đang gặp lỗi nên chưa tải được. Hãy thử lại sau hoặc mở một bài đã lưu bên dưới.';
  if (error.status === 404) return 'Nguồn không còn bài/sách này. Hãy chọn mục khác.';
  return error.message || 'Không tải được nội dung.';
}

async function rdOpen(kind, item, status, trigger, idleText) {
  if (item.saved && item.doc_id) return openReadingDoc(item.doc_id);
  status.textContent = 'Đang tải…'; trigger.disabled = true; if (idleText) trigger.textContent = 'Đang tải…';
  try { const created = await api('/reading/docs/import','POST',{kind,source_id:item.source_id}); await openReadingDoc(created.id); }
  catch (error) { if (status.isConnected) status.textContent = rdImportMessage(error); }
  finally { trigger.disabled = false; if (idleText) trigger.textContent = idleText; }
}

async function renderReading(tab = rdTab) {
  rdTab = tab; page = 'reading'; go('#/reading');
  const view = shell('Tin tức & sách','Đọc tin VOA Learning English và sách miễn phí bản quyền. Bấm một từ để tra nghĩa, lưu thẻ ôn và tiếp tục đúng chỗ đã dừng.');
  const tabs = el('div',undefined,'tabs'), body = el('div',undefined,'reading-body');
  tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','Nguồn đọc');
  const buttons = [['news','Tin tức'],['books','Sách']].map(([key,label]) => {
    const tabButton = el('button',label,'tab'); tabButton.type = 'button'; tabButton.setAttribute('role','tab');
    tabButton.addEventListener('click',() => show(key)); tabs.append(tabButton); return [key,tabButton];
  });
  function show(key) {
    rdTab = key;
    for (const [name,node] of buttons) { node.setAttribute('aria-selected',String(name === key)); node.tabIndex = name === key ? 0 : -1; }
    void (key === 'news' ? rdNews(body) : rdBooks(body)).catch(error => { if (body.isConnected) { body.replaceChildren(rdNote(error.message || 'Không tải được.')); showError(error); } });
  }
  view.append(extendTabs('reading'),tabs,body); show(tab);
}

async function rdNews(body, refresh = false) {
  body.replaceChildren(el('p','Đang tải tin…','muted'));
  let data;
  try { data = await api(`/reading/news?feed=${encodeURIComponent(rdFeed)}${refresh ? '&refresh=1' : ''}`); }
  catch (error) {
    if (!body.isConnected) return;
    const box = el('div',undefined,'card stack');
    box.append(rdNote(error.status === 502 ? 'Nguồn tin VOA đang lỗi và chưa có bài lưu tạm. Hãy thử lại sau, hoặc đọc sách/bài đã lưu ở tab Sách.' : error.message),button('Thử lại',() => rdNews(body),true),button('Mở tab Sách',() => rdBooks(body),true));
    body.replaceChildren(box); return;
  }
  if (!body.isConnected) return;
  const out = [];
  const chips = el('div',undefined,'chips'); chips.setAttribute('role','group'); chips.setAttribute('aria-label','Chuyên mục tin');
  for (const feed of data.feeds) {
    const chip = el('button',feed.label,'chip'); chip.type = 'button'; chip.setAttribute('aria-pressed',String(feed.key === data.feed));
    chip.addEventListener('click',() => { rdFeed = feed.key; void rdNews(body).catch(showError); }); chips.append(chip);
  }
  const bar = el('div',undefined,'actions'); bar.append(chips,button('Làm mới',() => rdNews(body,true),true));
  out.push(bar);
  if (data.offline) out.push(rdNote('Không kết nối được nguồn tin. Đang hiện các bài bạn đã lưu — vẫn đọc bình thường.'));
  else if (data.stale) out.push(rdNote('Nguồn tin đang chậm hoặc lỗi; đây là danh sách lưu tạm lần gần nhất.'));
  const status = el('p',undefined,'muted'); status.setAttribute('role','status'); status.setAttribute('aria-live','polite'); out.push(status);
  if (!data.items.length) out.push(el('p','Chưa có bài nào trong chuyên mục này. Thử chuyên mục khác hoặc bấm Làm mới.','empty'));
  const list = el('div',undefined,'news-list');
  for (const item of data.items) {
    const card = el('article',undefined,'card news-card'), head = el('div',undefined,'news-head');
    if (item.image) { const thumb = rdImage(item.image,400,225,() => thumb.remove()); thumb.className = 'news-thumb'; card.append(thumb); }
    head.append(el('h3',item.title));
    if (item.saved) head.append(el('span','Đã lưu','badge'));
    const read = el('button',item.saved ? 'Mở bài đã lưu' : 'Đọc bài','btn secondary'); read.type = 'button';
    read.setAttribute('aria-label',`${item.saved ? 'Mở bài đã lưu' : 'Đọc bài'}: ${item.title}`);
    read.addEventListener('click',() => { void rdOpen('news',item,status,read,item.saved ? 'Mở bài đã lưu' : 'Đọc bài'); });
    card.append(head,el('p',item.summary || '','news-summary'),el('small',rdDate(item.published),'muted'),el('div'));
    card.lastChild.append(read); list.append(card);
  }
  out.push(list,el('small',data.source_note || '','muted'));
  body.replaceChildren(...out);
}

async function rdBooks(body) {
  body.replaceChildren(el('p','Đang tải kệ sách…','muted'));
  const [shelf,progress,docs,sessions] = await Promise.all([api('/reading/books/shelf'),api('/reading/progress').catch(() => ({items:[]})),api('/reading/docs').catch(() => ({docs:[]})),api('/reading/sessions').catch(() => null)]);
  if (!body.isConnected) return;
  const out = [], status = el('p',undefined,'muted');
  status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
  const reading = progress.items.filter(item => !item.finished);
  if (reading.length || sessions?.sessions) {
    const box = el('section',undefined,'card'); box.append(el('h2','Đang đọc'));
    if (sessions?.sessions) box.append(el('p',`Đã đọc ${sessions.total_seconds < 60 ? `${sessions.total_seconds} giây` : `${Math.round(sessions.total_seconds / 60)} phút`} · ${sessions.sessions} phiên · tốc độ trung bình ${Math.round(sessions.avg_wpm)} từ/phút`,'muted'));
    if (!reading.length) box.append(el('p','Chưa có sách nào đang đọc dở.','muted'));
    for (const item of reading) {
      const row = el('div',undefined,'row'), info = el('span'), bar = el('progress',undefined,'goal-bar');
      bar.max = 100; bar.value = Math.round(item.percent); bar.setAttribute('aria-label',`Tiến độ ${item.title}`);
      info.append(el('strong',item.title),el('small',` · ${item.kind === 'news' ? 'Tin' : item.author || 'Sách'} · ${Math.round(item.percent)}%`,'muted'),bar);
      const actions = el('div',undefined,'actions'); actions.append(button('Tiếp tục đọc',() => openReadingDoc(item.doc_id),true)); actions.lastChild.setAttribute('aria-label',`Tiếp tục đọc: ${item.title}`);
      row.append(info,actions); box.append(row);
    }
    out.push(box);
  }
  const search = el('form',undefined,'card rd-search'), q = el('input'), results = el('div');
  q.type = 'search'; q.minLength = 2; q.maxLength = 100; q.placeholder = 'Ví dụ: Sherlock Holmes'; q.setAttribute('data-kb-search','');
  const go_ = el('button','Tìm sách','btn'); go_.type = 'submit';
  search.append(field('Tìm sách tiếng Anh (Project Gutenberg)',q),go_);
  search.addEventListener('submit',async event => {
    event.preventDefault();
    const term = q.value.trim();
    if (term.length < 2) { results.replaceChildren(rdNote('Nhập ít nhất 2 ký tự để tìm sách.','info')); return; }
    go_.disabled = true; results.replaceChildren(el('p','Đang tìm…','muted'));
    try {
      const found = await api(`/reading/books/search?q=${encodeURIComponent(term)}`);
      if (!results.isConnected) return;
      if (!found.results.length) { results.replaceChildren(el('p','Không thấy sách phù hợp. Thử từ khóa khác hoặc chọn từ kệ sách bên dưới.','empty')); return; }
      const rows = found.results.map(book => {
        const row = el('div',undefined,'row'), info = el('span'), actions = el('div',undefined,'actions');
        info.append(el('strong',book.title),el('small',` · ${book.author || 'Không rõ tác giả'} · ${book.downloads} lượt tải`,'muted'));
        if (book.saved) info.append(el('span','Đã lưu','badge'));
        const open = el('button',book.saved ? 'Mở sách' : 'Đọc sách','btn secondary'); open.type = 'button'; open.setAttribute('aria-label',`${book.saved ? 'Mở sách' : 'Đọc sách'}: ${book.title}`);
        open.addEventListener('click',() => { void rdOpen('book',book,status,open,book.saved ? 'Mở sách' : 'Đọc sách'); });
        const thumb = el('span',undefined,'rd-thumb'); rdCover(thumb,book.image);
        actions.append(open); row.append(thumb,info,actions); return row;
      });
      results.replaceChildren(...rows);
    } catch (error) {
      if (results.isConnected) results.replaceChildren(rdNote(error.status === 502 ? 'Không tìm được sách lúc này vì nguồn tìm sách đang lỗi. Hãy chọn một cuốn ở kệ sách bên dưới.' : error.message));
    } finally { go_.disabled = false; }
  });
  search.append(results); out.push(search,status);
  out.push(el('h2','Kệ sách theo cấp độ'),el('p',shelf.level_note_vi || '','muted'));
  for (const level of RD_LEVELS) {
    const books = shelf.books.filter(book => book.level === level); if (!books.length) continue;
    const group = el('section',undefined,'shelf'); group.append(el('h3',`Cấp ${level}`));
    const grid = el('div',undefined,'book-shelf');
    for (const book of books) {
      const cover = el('button',undefined,'book-cover'); cover.type = 'button'; cover.style.setProperty('--hue',String(rdHue(book.genre)));
      cover.setAttribute('aria-label',`${book.title} — ${book.author}, cấp ${level}${book.saved ? ', đã lưu' : ''}`);
      cover.append(el('span',book.genre,'cover-genre'),el('span',book.title,'cover-title'),el('span',book.author,'cover-author'));
      if (book.saved) cover.append(el('span','✓ Đã lưu','cover-saved'));
      rdCover(cover,book.image);
      cover.addEventListener('click',() => { void rdOpen('book',book,status,cover); });
      grid.append(cover);
    }
    group.append(grid); out.push(group);
  }
  out.push(el('small',shelf.source_note || '','muted'));
  const library = el('section',undefined,'card'); library.append(el('h2','Thư viện đã lưu'));
  if (!docs.docs.length) library.append(el('p','Bạn chưa lưu bài hay sách nào. Mở một bài tin hoặc cuốn sách để lưu vào thư viện (đọc lại được cả khi mất mạng).','empty'));
  for (const item of docs.docs) {
    const row = el('div',undefined,'row'), info = el('span'), actions = el('div',undefined,'actions');
    info.append(el('span',item.kind === 'news' ? 'Tin' : 'Sách','badge'),el('strong',` ${item.title}`),el('small',` · ${item.level || ''} · ${item.words} từ · ${item.chapter_count} chương${item.progress?.finished ? ' · đã đọc xong' : item.progress ? ' · đang đọc' : ''}`,'muted'));
    const open = button('Mở',() => openReadingDoc(item.id),true); open.setAttribute('aria-label',`Mở: ${item.title}`); actions.append(open); row.append(info,actions); library.append(row);
  }
  out.push(library);
  body.replaceChildren(...out);
}

// ---------------------------------------------------------------- Reader
async function openReadingDoc(id, chapterParam, paragraphParam) {
  const previous = root.firstElementChild;
  const doc = await api(`/reading/docs/${id}`);
  if (previous && !previous.isConnected) return;
  page = 'reading';
  const local = platform?.recent.get('readpos',id);
  let start = {chapter:doc.progress?.chapter ?? 0,paragraph:doc.progress?.paragraph ?? 0};
  if (local && local.synced === false) start = {chapter:local.chapter,paragraph:local.paragraph};
  const last = doc.chapter_count - 1;
  const first = Math.min(last,Math.max(0,Number.isInteger(chapterParam) ? chapterParam : start.chapter));
  const firstParagraph = paragraphParam ?? (chapterParam === undefined || first === start.chapter ? start.paragraph : 0);
  go(`#/reading/doc/${id}${Number.isInteger(chapterParam) ? `/${first}` : ''}`);
  const [data,markData] = await Promise.all([api(`/reading/docs/${id}/chapters/${first}`),api(`/reading/marks?doc_id=${id}`).catch(() => ({marks:[]}))]);
  if (previous && !previous.isConnected) return;
  const view = shell(doc.title,`${doc.author ? `${doc.author} · ` : ''}Cấp độ ${doc.level}${doc.level_estimated ? ' (ước lượng)' : ''} · ${doc.words} từ`);
  const s = {chapter:first,data,marks:markData.marks,para:firstParagraph,seen:new Set(),session:null,saveTimer:0,finished:!!doc.progress?.finished,lookupSeq:0,sel:null,browse:null,returnTo:null,disposed:false};
  const prefs = rdPrefs();
  const reader = el('section',undefined,'reader'), toolbar = el('div',undefined,'reader-toolbar');
  toolbar.setAttribute('role','toolbar'); toolbar.setAttribute('aria-label','Tùy chỉnh trang đọc');
  const article = el('article',undefined,'reader-text'), status = el('p',undefined,'muted reader-status');
  article.lang = 'en'; status.setAttribute('role','status'); status.setAttribute('aria-live','polite');

  function applyPrefs() {
    reader.dataset.theme = prefs.theme; reader.style.setProperty('--reader-size',`${prefs.size}px`); reader.style.setProperty('--reader-lh',String(prefs.lh)); rdSavePrefs(prefs);
    smaller.disabled = prefs.size <= 14; larger.disabled = prefs.size >= 30;
  }
  const smaller = el('button','A−','btn secondary small'), larger = el('button','A+','btn secondary small');
  smaller.type = larger.type = 'button'; smaller.setAttribute('aria-label','Giảm cỡ chữ'); larger.setAttribute('aria-label','Tăng cỡ chữ');
  const resize = step => { prefs.size = Math.min(30,Math.max(14,prefs.size + step)); applyPrefs(); };
  smaller.addEventListener('click',() => resize(-2)); larger.addEventListener('click',() => resize(2));
  const theme = select([['light','Nền sáng'],['sepia','Nền sepia'],['dark','Nền tối']]), spacing = select([['1.5','Dòng gọn'],['1.75','Dòng vừa'],['2','Dòng thoáng']]);
  theme.value = prefs.theme; spacing.value = String(prefs.lh);
  theme.setAttribute('aria-label','Nền trang đọc'); spacing.setAttribute('aria-label','Giãn dòng');
  theme.addEventListener('change',() => { prefs.theme = theme.value; applyPrefs(); });
  spacing.addEventListener('change',() => { prefs.lh = Number(spacing.value); applyPrefs(); });
  const tocButton = button('Mục lục',() => { toc.open = true; toc.scrollIntoView({block:'nearest'}); toc.querySelector('summary').focus(); },true);
  const marksButton = button('Đánh dấu',() => { marksBox.open = true; marksBox.scrollIntoView({block:'nearest'}); marksBox.querySelector('summary').focus(); },true);
  tocButton.classList.add('small'); marksButton.classList.add('small'); tocButton.hidden = doc.chapter_count < 2;
  toolbar.append(smaller,larger,field('Nền',theme),field('Giãn dòng',spacing),tocButton,marksButton);

  // ---- progress bar + sticky chapter navigation
  const nav = el('nav',undefined,'reader-nav'); nav.setAttribute('aria-label','Chuyển chương');
  const prevButton = button('← Chương trước',() => goChapter(s.chapter - 1),true), nextButton = button('Chương sau →',() => goChapter(s.chapter + 1),true);
  const meter = el('progress',undefined,'goal-bar'), meterText = el('span',undefined,'reader-meter-text'), timeText = el('small',undefined,'muted');
  meter.max = 100; meter.setAttribute('aria-label','Tiến độ đọc'); meter.value = 0;
  const mid = el('div',undefined,'reader-meter'); mid.append(meterText,meter,timeText);
  nav.append(prevButton,mid,nextButton);

  // ---- side panels
  const toc = el('details',undefined,'card'), marksBox = el('details',undefined,'card');
  toc.append(el('summary','Mục lục')); marksBox.append(el('summary','Đánh dấu của tôi')); marksBox.open = true; toc.hidden = doc.chapter_count < 2;
  const tocList = el('div',undefined,'reader-toc'), marksList = el('div'); toc.append(tocList); marksBox.append(marksList);
  doc.chapters.forEach(chapter => {
    const item = el('button',`${chapter.index + 1}. ${chapter.title || `Chương ${chapter.index + 1}`}`,'toc-item'); item.type = 'button';
    item.addEventListener('click',() => goChapter(chapter.index)); item.dataset.index = String(chapter.index); tocList.append(item);
  });

  // ---- lookup popover + selection menu
  const pop = el('div',undefined,'reader-pop reader-lookup'), menu = el('div',undefined,'reader-pop reader-selmenu');
  pop.setAttribute('role','dialog'); pop.setAttribute('aria-label','Tra từ'); pop.hidden = true;
  menu.setAttribute('role','toolbar'); menu.setAttribute('aria-label','Hành động với đoạn đã chọn'); menu.hidden = true;
  const place = (node, rect) => {
    node.hidden = false;
    const w = node.offsetWidth, h = node.offsetHeight;
    node.style.left = `${Math.max(8,Math.min(innerWidth - w - 8,rect.left + rect.width / 2 - w / 2))}px`;
    const below = rect.bottom + 8, top = below + h < innerHeight ? below : Math.max(8,rect.top - h - 8);
    node.style.top = `${top}px`;
  };
  const closePop = () => {
    const had = pop.contains(document.activeElement); s.lookupSeq++; pop.hidden = true;
    if (had) (s.returnTo?.isConnected ? s.returnTo : article.querySelector('.reader-p[tabindex="0"]'))?.focus({preventScroll:true});
  };
  const closeMenu = () => { menu.hidden = true; s.sel = null; };

  async function showLookup(word, context, rect, focus = false) {
    const seq = ++s.lookupSeq;
    pop.replaceChildren(el('strong',word),el('p','Đang tra…','muted')); place(pop,rect);
    let data;
    try { data = await api(`/reading/lookup?word=${encodeURIComponent(word)}`); } catch (error) { if (seq === s.lookupSeq) { pop.replaceChildren(el('strong',word),el('p',error.message,'muted'),button('Đóng',closePop,true)); } return; }
    if (seq !== s.lookupSeq || s.disposed) return;
    const out = [el('strong',data.entry?.word || word)];
    if (!data.found || !data.entry) out.push(el('p','Từ này chưa có trong kho từ vựng của ứng dụng. Bạn vẫn có thể bấm Nghe để nghe cách đọc.','muted'));
    else {
      const entry = data.entry;
      out.push(el('small',[entry.ipa,entry.pos,data.frequency ? `Tần suất cao · ${data.frequency.list}` : ''].filter(Boolean).join(' · '),'muted'),el('p',entry.meaning_vi));
      if (entry.example) out.push(el('p',`${entry.example}${entry.example_vi ? ` — ${entry.example_vi}` : ''}`,'muted'));
    }
    const actions = el('div',undefined,'actions');
    if (data.found && data.entry) {
      const save = button(data.existing === 'course' ? 'Đã có trong khóa học' : data.saved ? 'Đã lưu thẻ ôn' : 'Lưu thẻ ôn',async () => {
        await api('/reading/cards','POST',{word:data.entry.word,context});
        save.textContent = 'Đã lưu thẻ ôn'; save.dataset.keepDisabled = 'true'; platform?.say('Đã thêm vào thẻ ôn'); experience?.animate(save,'pop');
      });
      if (data.saved) { save.disabled = true; save.dataset.keepDisabled = 'true'; }
      actions.append(save);
    }
    actions.append(button('Nghe',() => speak([{text:word,voice:'en-US'}]),true),button('Đóng',closePop,true));
    pop.replaceChildren(...out,actions); place(pop,rect);
    if (focus) actions.querySelector('button:not(:disabled)')?.focus();
  }
  function wordAt(x, y) {
    let node, offset;
    if (document.caretRangeFromPoint) { const range = document.caretRangeFromPoint(x,y); node = range?.startContainer; offset = range?.startOffset; }
    else if (document.caretPositionFromPoint) { const position = document.caretPositionFromPoint(x,y); node = position?.offsetNode; offset = position?.offset; }
    if (!node || node.nodeType !== 3 || !article.contains(node)) return null;
    const text = node.data, isWord = ch => /[A-Za-z'’]/.test(ch || '');
    let a = offset, b = offset;
    if (!isWord(text[a]) && isWord(text[a - 1])) { a--; b--; }
    while (a > 0 && isWord(text[a - 1])) a--;
    while (b < text.length && isWord(text[b])) b++;
    const word = text.slice(a,b).replace(/^['’]+|['’]+$/g,'');
    if (!/[A-Za-z]/.test(word)) return null;
    const range = document.createRange(); range.setStart(node,a); range.setEnd(node,b);
    if (![...range.getClientRects()].some(r => x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3)) return null;
    const paragraph = node.parentElement.closest('.reader-p'); if (!paragraph) return null;
    const upto = document.createRange(); upto.selectNodeContents(paragraph); upto.setEnd(node,a);
    return {word,paragraph,index:upto.toString().length,rect:range.getBoundingClientRect()};
  }
  function sentenceAround(text, index) {
    let position = 0;
    for (const part of text.match(/[^.!?]+[.!?]*\s*/g) || [text]) { if (index < position + part.length) return part.trim().slice(0,300); position += part.length; }
    return text.slice(0,300);
  }
  article.addEventListener('click',event => {
    if (event.target.closest('button,a') || !getSelection().isCollapsed) return;
    const hit = wordAt(event.clientX,event.clientY);
    if (!hit) { closePop(); return; }
    void showLookup(hit.word,sentenceAround(hit.paragraph.textContent,hit.index),hit.rect);
  });

  // ---- keyboard-only lookup: L opens a word box; Tab to a paragraph, Alt+←/→ walks its words, Enter looks one up
  const WORD = /[A-Za-z][A-Za-z'’-]*/g, IS_WORD = /^[A-Za-z][A-Za-z'’-]*$/;
  function wordsOf(p) {
    const out = [];
    for (const m of p.textContent.matchAll(WORD)) { const trail = m[0].match(/['’-]*$/)[0].length; out.push({word:m[0].slice(0,m[0].length - trail),start:m.index,end:m.index + m[0].length - trail}); }
    return out;
  }
  function rangeAt(p, start, end) {
    const walker = document.createTreeWalker(p,NodeFilter.SHOW_TEXT), range = document.createRange(); let pos = 0, started = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!started && start < pos + node.data.length) { range.setStart(node,start - pos); started = true; }
      if (started && end <= pos + node.data.length) { range.setEnd(node,end - pos); return range; }
      pos += node.data.length;
    }
    return null;
  }
  function browseTo(p, index) {
    const words = wordsOf(p); if (!words.length) return false;
    const i = Math.min(words.length - 1,Math.max(0,index)), w = words[i], range = rangeAt(p,w.start,w.end); if (!range) return false;
    s.browse = {p,i,word:w.word,range,start:w.start};
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    const box = range.getBoundingClientRect(); if (box.top < 90 || box.bottom > innerHeight - 90) window.scrollBy(0,box.top - innerHeight / 3);
    platform?.say(w.word); return true;
  }
  function stepWord(p, delta) {
    const count = wordsOf(p).length, at = s.browse?.p === p ? s.browse.i : (delta > 0 ? -1 : count);
    if (at + delta >= 0 && at + delta < count) return browseTo(p,at + delta);
    const all = [...article.querySelectorAll('.reader-p')], next = all[all.indexOf(p) + delta];
    if (!next) return false;
    next.focus({preventScroll:true});
    return browseTo(next,delta > 0 ? 0 : wordsOf(next).length - 1);
  }
  function contextFor(word) {
    const re = new RegExp(`(^|[^A-Za-z])${word.replace(/[^A-Za-z'’-]/g,'')}(?![A-Za-z])`,'i');
    for (const p of [article.querySelector(`.reader-p[data-p="${s.para}"]`),...article.querySelectorAll('.reader-p')]) {
      const m = p && re.exec(p.textContent); if (m) return sentenceAround(p.textContent,m.index + m[1].length);
    }
    return '';
  }
  function openLookupBox() {
    s.returnTo = document.activeElement?.closest?.('.reader-p') || article.querySelector('.reader-p[tabindex="0"]');
    const chosen = getSelection().toString().trim(), prefill = IS_WORD.test(chosen) ? chosen : (s.browse?.word || '');
    const rect = {left:innerWidth / 2,width:0,top:innerHeight / 3,bottom:innerHeight / 3};
    const form = el('form',undefined,'actions'), input = el('input'), go = el('button','Tra','btn small'), warn = el('p',undefined,'muted');
    input.type = 'text'; input.maxLength = 40; input.required = true; input.autocomplete = 'off'; input.spellcheck = false; input.value = prefill;
    input.setAttribute('aria-label','Từ tiếng Anh cần tra'); input.placeholder = 'Gõ một từ tiếng Anh…'; go.type = 'submit'; warn.setAttribute('role','status');
    form.addEventListener('submit',event => {
      event.preventDefault();
      const word = input.value.trim().replace(/^['’-]+|['’-]+$/g,'');
      if (!IS_WORD.test(word)) { warn.textContent = 'Nhập một từ tiếng Anh (chỉ gồm chữ cái).'; input.focus(); return; }
      void showLookup(word,contextFor(word),rect,true);
    });
    form.addEventListener('keydown',event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePop(); } });
    form.append(input,go); s.lookupSeq++; pop.replaceChildren(el('strong','Tra từ'),form,warn); place(pop,rect); input.focus(); input.select();
  }
  article.addEventListener('pointerdown',() => { s.browse = null; });
  article.addEventListener('keydown',event => {
    const p = event.target.closest?.('.reader-p'); if (!p) return;
    if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) { event.preventDefault(); stepWord(p,event.key === 'ArrowRight' ? 1 : -1); return; }
    if (event.key === 'Enter' && !event.altKey && s.browse?.p === p) {
      event.preventDefault(); s.returnTo = p;
      void showLookup(s.browse.word,sentenceAround(p.textContent,s.browse.start),s.browse.range.getBoundingClientRect(),true);
    }
  });
  article.addEventListener('focusin',event => {
    const p = event.target.closest?.('.reader-p'); if (!p) return;
    for (const other of article.querySelectorAll('.reader-p[tabindex="0"]')) other.tabIndex = -1;
    p.tabIndex = 0;
  });

  function readSelection() {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const a = range.startContainer.parentElement?.closest('.reader-p'), b = range.endContainer.parentElement?.closest('.reader-p');
    if (!a || a !== b || !article.contains(a)) return null;
    const quote = selection.toString().replace(/\s+/g,' ').trim();
    if (!quote || quote.length > 500) return null;
    return {paragraph:Number(a.dataset.p),quote,rect:range.getBoundingClientRect()};
  }
  let selTimer = 0;
  const onSelection = () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(() => {
      if (s.disposed || menu.contains(document.activeElement)) return;
      const sel = readSelection();
      if (!sel) { closeMenu(); return; }
      if (s.browse && sel.quote === s.browse.word) return;
      s.sel = sel; drawMenu(); place(menu,sel.rect);
    },220);
  };
  document.addEventListener('selectionchange',onSelection);
  menu.addEventListener('mousedown',event => { if (!event.target.closest('input')) event.preventDefault(); });
  function drawMenu() {
    const sel = s.sel, buttons = [
      button('Highlight',() => addMark('highlight',sel.paragraph,sel.quote),true),
      button('Ghi chú',() => { askNote(sel); },true),
      button('Bookmark',() => addMark('bookmark',sel.paragraph),true),
    ];
    if (/^[A-Za-z][A-Za-z'’-]*$/.test(sel.quote)) buttons.push(button('Tra từ',() => { const context = sentenceAround(article.querySelector(`[data-p="${sel.paragraph}"]`)?.textContent || '',0); closeMenu(); return showLookup(sel.quote,context,sel.rect); },true));
    buttons.forEach(node => node.classList.add('small')); menu.replaceChildren(...buttons);
  }
  function askNote(sel) {
    const input = el('input'), form = el('form',undefined,'actions'), save = el('button','Lưu ghi chú','btn small'), cancel = el('button','Hủy','btn secondary small');
    input.type = 'text'; input.maxLength = 500; input.required = true; input.setAttribute('aria-label','Nội dung ghi chú'); input.placeholder = 'Ghi chú của bạn…';
    save.type = 'submit'; cancel.type = 'button';
    cancel.addEventListener('click',() => { menu.hidden = true; s.sel = null; });
    form.addEventListener('submit',async event => { event.preventDefault(); save.disabled = true; try { await addMark('note',sel.paragraph,sel.quote,input.value.trim()); } catch (error) { showError(error); save.disabled = false; } });
    form.append(input,save,cancel); menu.replaceChildren(form); input.focus();
  }

  // ---- marks
  const markLabel = {highlight:'Highlight',note:'Ghi chú',bookmark:'Đánh dấu'};
  function paragraphNode(text, index) {
    // Figures keep their position in the list but carry no .reader-p, so they are never a reading position.
    if (typeof text !== 'string') return rdFigure(text,'reader-figure');
    const wrap = el('div',undefined,'reader-block'), p = el('p',undefined,'reader-p'); p.dataset.p = String(index); p.tabIndex = index === s.para ? 0 : -1;
    const here = s.marks.filter(m => m.chapter === s.chapter && m.paragraph === index);
    if (here.some(m => m.kind === 'bookmark')) { p.classList.add('has-bookmark'); }
    const spans = here.filter(m => m.quote && m.kind !== 'bookmark').map(m => ({m,at:text.indexOf(m.quote)})).filter(x => x.at >= 0).sort((a,b) => a.at - b.at);
    let cursor = 0;
    for (const {m,at} of spans) {
      if (at < cursor) continue;
      p.append(text.slice(cursor,at)); const mark = el('mark',m.quote,`reader-hl${m.kind === 'note' ? ' is-note' : ''}`); mark.dataset.mark = String(m.id); p.append(mark); cursor = at + m.quote.length;
    }
    p.append(text.slice(cursor)); wrap.append(p);
    for (const m of here.filter(x => x.note)) wrap.append(el('p',`Ghi chú: ${m.note}`,'reader-note'));
    return wrap;
  }
  function redrawParagraph(index) {
    const old = article.querySelector(`.reader-p[data-p="${index}"]`)?.parentElement; if (!old) return;
    old.replaceWith(paragraphNode(s.data.paragraphs[index],index));
  }
  function drawMarks() {
    marksBox.querySelector('summary').textContent = `Đánh dấu của tôi (${s.marks.length})`;
    if (!s.marks.length) { marksList.replaceChildren(el('p','Chưa có đánh dấu. Bôi đen một đoạn chữ để highlight/ghi chú, hoặc nhấn B để đánh dấu đoạn đang xem.','muted')); return; }
    marksList.replaceChildren(...s.marks.map(m => {
      const row = el('div',undefined,'row'), info = el('span'), actions = el('div',undefined,'actions');
      info.append(el('strong',markLabel[m.kind] || m.kind),el('small',` · Chương ${m.chapter + 1} · đoạn ${m.paragraph + 1}`,'muted'));
      if (m.quote) info.append(el('q',m.quote,'reader-quote')); if (m.note) info.append(el('em',` ${m.note}`));
      const go_ = button('Đi tới',() => goChapter(m.chapter,m.paragraph),true), del = button('Xoá',async () => {
        await api(`/reading/marks/${m.id}`,'DELETE'); s.marks = s.marks.filter(x => x.id !== m.id); if (m.chapter === s.chapter) redrawParagraph(m.paragraph); drawMarks();
      },true);
      go_.setAttribute('aria-label',`Đi tới ${markLabel[m.kind] || m.kind} chương ${m.chapter + 1} đoạn ${m.paragraph + 1}`); del.setAttribute('aria-label',`Xoá ${markLabel[m.kind] || m.kind} chương ${m.chapter + 1} đoạn ${m.paragraph + 1}`);
      actions.append(go_,del); row.append(info,actions); return row;
    }));
  }
  async function addMark(kind, paragraph, quote, note) {
    const mark = await api('/reading/marks','POST',{doc_id:id,chapter:s.chapter,paragraph,kind,...(quote ? {quote} : {}),...(note ? {note} : {})});
    if (!s.marks.some(m => m.id === mark.id)) s.marks.push(mark);
    s.marks.sort((a,b) => a.chapter - b.chapter || a.paragraph - b.paragraph || a.id - b.id);
    redrawParagraph(paragraph); drawMarks(); menu.hidden = true; s.sel = null; getSelection().removeAllRanges(); platform?.say(`Đã lưu ${markLabel[kind].toLowerCase()}`);
  }
  async function toggleBookmark() {
    const existing = s.marks.find(m => m.kind === 'bookmark' && m.chapter === s.chapter && m.paragraph === s.para);
    if (!existing) { await addMark('bookmark',s.para); return; }
    await api(`/reading/marks/${existing.id}`,'DELETE'); s.marks = s.marks.filter(m => m.id !== existing.id); redrawParagraph(s.para); drawMarks(); platform?.say('Đã bỏ đánh dấu đoạn');
  }

  // ---- chapter rendering, progress and reading sessions
  function drawChapter() {
    const title = el('h2',s.data.title || `Chương ${s.chapter + 1}`,'reader-chapter'); title.tabIndex = -1;
    const lead = s.chapter === 0 && doc.image ? [rdFigure(doc.image,doc.kind === 'book' ? 'reader-cover' : 'reader-figure')] : [];
    article.replaceChildren(title,...lead,...s.data.paragraphs.map(paragraphNode));
    prevButton.disabled = !s.data.has_prev; nextButton.disabled = !s.data.has_next;
    for (const item of tocList.children) { if (Number(item.dataset.index) === s.chapter) item.setAttribute('aria-current','true'); else item.removeAttribute('aria-current'); }
    drawMeter(); observe();
  }
  const percent = () => Math.min(100,Math.round(((s.chapter + (s.para + 1) / Math.max(1,s.data.paragraphs.length)) / doc.chapter_count) * 100));
  function drawMeter() {
    meter.value = percent();
    meterText.textContent = `Chương ${s.chapter + 1}/${doc.chapter_count} · ${percent()}%`;
    finishButton.textContent = s.finished ? 'Bỏ đánh dấu đã đọc xong' : 'Đánh dấu đã đọc xong';
  }
  let io = null;
  function observe() {
    io?.disconnect();
    if (!('IntersectionObserver' in window)) return;
    io = new IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) s.seen.add(Number(entry.target.dataset.p)); },{threshold:.3});
    article.querySelectorAll('.reader-p').forEach(node => io.observe(node));
  }
  const currentParagraph = () => {
    const list = [...article.querySelectorAll('.reader-p')], top = 150;
    return Math.max(0,Number((list.find(node => node.getBoundingClientRect().bottom > top) || list[list.length - 1])?.dataset.p ?? 0));
  };
  function putProgress(keepalive = false, finished) {
    clearTimeout(s.saveTimer); s.saveTimer = 0;
    return rdPutProgress(id,s.chapter,s.para,finished,keepalive);
  }
  let frame = 0;
  const onScroll = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0; const now = currentParagraph(); if (now === s.para) return;
      s.para = now; drawMeter(); clearTimeout(s.saveTimer); s.saveTimer = setTimeout(() => { void putProgress(); },1200);
    });
  };
  window.addEventListener('scroll',onScroll,{passive:true});

  async function startSession() {
    s.seen = new Set(); s.session = null;
    try { const created = await api('/reading/sessions','POST',{doc_id:id}); s.session = {id:created.id,seconds:0}; } catch { /* offline: reading still works, only the timing is skipped */ }
  }
  async function finishSession(keepalive = false) {
    const session = s.session; s.session = null;
    if (!session || session.seconds < 5) return;
    const words = Math.min(Math.round([...s.seen].reduce((sum,index) => sum + rdWords(String(s.data.paragraphs[index] || '')),0)),session.seconds * 20,doc.words);
    const body = {seconds:session.seconds,words};
    try {
      if (keepalive) { await fetch(`/api/reading/sessions/${session.id}/finish`,{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json','X-Exam-Request':'1'},body:JSON.stringify(body)}); return; }
      const result = await api(`/reading/sessions/${session.id}/finish`,'POST',body);
      if (status.isConnected) status.textContent = `Phiên đọc vừa rồi: ${Math.max(1,Math.round(result.seconds / 60))} phút · khoảng ${Math.round(result.wpm)} từ/phút`;
    } catch { /* timing is best effort */ }
  }
  const ticker = setInterval(() => { if (document.hidden || !s.session) return; s.session.seconds++; timeText.textContent = `Phiên này ${clock(s.session.seconds)}`; },1000);

  async function goChapter(next, paragraph = 0) {
    if (next < 0 || next > last) return;
    closePop(); closeMenu();
    await finishSession(); await putProgress();
    const data = await api(`/reading/docs/${id}/chapters/${next}`);
    if (s.disposed) return;
    s.chapter = next; s.data = data; s.para = paragraph; go(`#/reading/doc/${id}/${next}`);
    drawChapter(); void putProgress(); void startSession();
    requestAnimationFrame(() => { if (paragraph > 0) article.querySelector(`.reader-p[data-p="${paragraph}"]`)?.scrollIntoView({block:'start'}); else { window.scrollTo(0,0); article.querySelector('.reader-chapter')?.focus({preventScroll:true}); } });
  }

  const finishButton = button('Đánh dấu đã đọc xong',async () => {
    s.finished = !s.finished;
    try { await api('/reading/progress','PUT',{doc_id:id,chapter:s.chapter,paragraph:s.para,finished:s.finished}); }
    catch (error) { s.finished = !s.finished; throw error; }
    drawMeter();
    if (s.finished) experience?.feedback('goal',`Bạn đã đọc xong "${doc.title}". Tuyệt vời!`,`reading:${id}`);
  },true);

  // ---- assemble
  const side = el('div',undefined,'reader-side'); side.append(toc,marksBox);
  const layout = el('div',undefined,'reader-layout'), main = el('div',undefined,'reader-main');
  const hint = el('p','Bấm vào một từ để tra nghĩa, hoặc nhấn L để gõ từ cần tra (Tab tới đoạn rồi Alt + ← / → để chọn từng từ). Bôi đen đoạn chữ để highlight, ghi chú hoặc bookmark.','muted reader-hint');
  if (doc.resplit?.approximate) main.append(rdNote('Mục lục sách vừa được cập nhật. Vị trí đọc hoặc đánh dấu của bạn đã được chuyển tới đoạn gần nhất.','info'));
  main.append(hint);
  if (doc.audio_url) {
    const safe = rdSafeUrl(doc.audio_url,[RD_AUDIO_HOST]);
    if (safe) {
      const box = el('div',undefined,'reader-audio'), audio = el('audio'); audio.controls = true; audio.preload = 'none'; audio.src = safe; audio.setAttribute('aria-label','Nghe bài đọc (VOA Learning English)');
      let release = null;
      const drop = () => { release?.(); release = null; };
      audio.addEventListener('play',() => { release ||= experience?.hold('speech'); }); audio.addEventListener('pause',drop); audio.addEventListener('ended',drop);
      cleanups.push(() => { audio.pause(); drop(); });
      box.append(el('strong','Nghe bài này'),audio); main.append(box);
    }
  }
  main.append(article);
  const source = el('footer',undefined,'reader-source'), link = rdSafeUrl(doc.url,RD_SOURCE_HOSTS);
  source.append(el('small',doc.source_note || '','muted'));
  if (link) { const a = el('a','Xem bản gốc'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; source.append(el('small',' · '),a); }
  if (doc.estimate?.note_vi) source.append(el('p',doc.estimate.note_vi,'muted'));
  main.append(status,finishButton,source);
  layout.append(main,side); reader.append(toolbar,layout,nav,pop,menu);
  view.append(button('← Tin tức & sách',() => renderReading(),true),reader);
  applyPrefs(); drawChapter(); drawMarks();
  if (s.para > 0) requestAnimationFrame(() => article.querySelector(`.reader-p[data-p="${s.para}"]`)?.scrollIntoView({block:'start'}));
  void startSession(); void putProgress();

  // ---- shortcuts and teardown
  const keys = [
    {keys:['ArrowRight'],help:['Đọc','← →','Chương trước / sau'],run: () => { if (!s.data.has_next) return false; void goChapter(s.chapter + 1); return true; }},
    {keys:['ArrowLeft'],run: () => { if (!s.data.has_prev) return false; void goChapter(s.chapter - 1); return true; }},
    {keys:['b'],help:['Đọc','B','Đánh dấu / bỏ đánh dấu đoạn đang xem'],run: () => { void toggleBookmark().catch(showError); return true; }},
    {keys:['+','='],help:['Đọc','+ / -','Tăng / giảm cỡ chữ'],run: () => { resize(2); return true; }},
    {keys:['-'],run: () => { resize(-2); return true; }},
    {keys:['Space'],help:['Đọc','Space','Phát / dừng audio VOA'],run: () => { const audio = document.querySelector('#view .reader-audio audio'); if (!audio) return false; if (audio.paused) void audio.play(); else audio.pause(); return true; }},
    {keys:['l'],help:['Đọc','L','Mở ô Tra từ (gõ từ cần tra, không cần bôi chọn)'],run: () => { openLookupBox(); return true; }},
    {keys:[],help:['Đọc','Tab, rồi Alt + ← / →','Chọn từ trước / sau trong đoạn; Enter để tra từ'],run: () => false},
    {keys:['Escape'],run: () => { if (pop.hidden && menu.hidden) return false; closePop(); closeMenu(); return true; }},
  ];
  const unregister = platform?.keys.register(keys);
  const onHide = () => { if (document.hidden) void putProgress(); };
  const onPageHide = () => { void putProgress(true); void finishSession(true); };
  document.addEventListener('visibilitychange',onHide); window.addEventListener('pagehide',onPageHide);
  const outside = event => { if (!pop.hidden && !pop.contains(event.target) && !article.contains(event.target)) closePop(); };
  document.addEventListener('pointerdown',outside);
  cleanups.push(() => {
    s.disposed = true; clearInterval(ticker); clearTimeout(s.saveTimer); clearTimeout(selTimer); io?.disconnect(); cancelAnimationFrame(frame); unregister?.();
    window.removeEventListener('scroll',onScroll); document.removeEventListener('selectionchange',onSelection); document.removeEventListener('visibilitychange',onHide);
    window.removeEventListener('pagehide',onPageHide); document.removeEventListener('pointerdown',outside);
    void rdPutProgress(id,s.chapter,s.para,undefined,true); void finishSession(true);
  });
}

async function rdPutProgress(docId, chapter, paragraph, finished, keepalive = false) {
  platform?.recent.set('readpos',docId,{chapter,paragraph,synced:false});
  const body = {doc_id:docId,chapter,paragraph,...(finished === undefined ? {} : {finished})};
  try {
    if (keepalive) { const response = await fetch('/api/reading/progress',{method:'PUT',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json','X-Exam-Request':'1'},body:JSON.stringify(body)}); if (!response.ok) return; }
    else await api('/reading/progress','PUT',body);
    platform?.recent.set('readpos',docId,{chapter,paragraph,synced:true});
  } catch { /* offline or rejected: the unsynced local position is reused the next time this document opens */ }
}
