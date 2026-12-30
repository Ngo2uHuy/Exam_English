'use strict';
// Offline-first helpers shared by app.js: drafts, retry queue, connectivity banner, keyboard manager, service worker bridge.
// Everything here is keyed by user id so accounts sharing a browser never see each other's data.
(() => {
  const win = window, doc = document;
  let uid = null;
  const ls = {
    get(k) { try { return win.localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { win.localStorage.setItem(k, v); return true; } catch { return false; } },
    del(k) { try { win.localStorage.removeItem(k); } catch { /* storage unavailable */ } },
    keys() { try { return Object.keys(win.localStorage); } catch { return []; } },
  };
  const mk = (tag, text, cls) => { const n = doc.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  const uuid = () => win.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

  // ---- bottom bars: offline banner, queue, transient status -------------------------------------------------
  let bars, banner, queueBar, status, statusTimer;
  function ensureBars() {
    if (bars?.isConnected) return;
    bars = mk('div', undefined, 'platform-bars'); bars.id = 'platform-bars';
    banner = mk('div', undefined, 'offline-banner'); banner.id = 'offline-banner'; banner.setAttribute('role', 'status'); banner.hidden = true;
    queueBar = mk('div', undefined, 'queue-bar'); queueBar.id = 'queue-bar'; queueBar.setAttribute('role', 'status'); queueBar.hidden = true;
    status = mk('div', undefined, 'platform-status'); status.id = 'platform-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.hidden = true;
    bars.append(banner, queueBar, status); doc.body.append(bars);
  }
  function say(text) {
    ensureBars(); status.textContent = text; status.hidden = false;
    clearTimeout(statusTimer); statusTimer = setTimeout(() => { status.hidden = true; }, 3000);
  }

  // ---- drafts -------------------------------------------------------------------------------------------------
  const DRAFT = 'ep:draft:', MAX_ONE = 200000, MAX_TOTAL = 1500000, MAX_AGE = 14 * 864e5;
  const dkey = key => `${DRAFT}${uid ?? 'anon'}:${key}`;
  const skipField = n => n.closest('.countdown,.audio,[data-no-draft]') || ['password', 'file', 'hidden', 'submit', 'button', 'reset'].includes(n.type);
  const fieldsOf = c => [...c.querySelectorAll('input,textarea,select')].filter(n => !skipField(n));
  const snapshot = c => fieldsOf(c).map(n => (n.type === 'checkbox' || n.type === 'radio') ? n.checked : n.value);
  const sameValues = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const active = new Set();
  function readDraft(key) {
    const raw = ls.get(dkey(key)); if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      if (!data || Date.now() - data.t > MAX_AGE) { ls.del(dkey(key)); return null; }
      return data;
    } catch { ls.del(dkey(key)); return null; }
  }
  function sweep() {
    const rows = [];
    for (const k of ls.keys().filter(k => k.startsWith(DRAFT))) {
      const raw = ls.get(k);
      try { const t = JSON.parse(raw).t; if (Date.now() - t > MAX_AGE) ls.del(k); else rows.push({k, t, size: raw.length}); } catch { ls.del(k); }
    }
    rows.sort((a, b) => a.t - b.t);
    let total = rows.reduce((s, r) => s + r.size, 0);
    for (const r of rows) { if (total <= MAX_TOTAL) break; ls.del(r.k); total -= r.size; }
  }
  function writeDraft(key, values) {
    const text = JSON.stringify({v: values, t: Date.now()});
    if (text.length > MAX_ONE) return false;
    if (ls.set(dkey(key), text)) return true;
    sweep(); return ls.set(dkey(key), text);
  }
  function apply(container, values) {
    fieldsOf(container).forEach((n, i) => {
      if (i >= values.length) return;
      if (n.type === 'checkbox' || n.type === 'radio') n.checked = !!values[i]; else n.value = values[i];
      if (n.tagName === 'TEXTAREA' || n.type === 'text' || n.type === 'number') n.dispatchEvent(new Event('input', {bubbles: true}));
    });
  }
  // Binds every field under `container` to one stored draft; restores it on bind and offers to discard it.
  function bind(container, key) {
    const initial = snapshot(container);
    let timer = null, dirty = false, note = null;
    const found = readDraft(key);
    if (found && Array.isArray(found.v) && found.v.length === initial.length && !sameValues(found.v, initial)) {
      apply(container, found.v);
      note = mk('div', undefined, 'draft-note'); note.setAttribute('role', 'status');
      const discard = mk('button', 'Bỏ nháp', 'btn secondary small'); discard.type = 'button';
      discard.addEventListener('click', () => { apply(container, initial); ls.del(dkey(key)); dirty = false; note?.remove(); note = null; say('Đã bỏ bản nháp'); });
      note.append(mk('span', 'Đã khôi phục bản nháp'), discard);
      container.before(note);
    }
    const save = (force = false) => {
      clearTimeout(timer); timer = null;
      if (!dirty && !force) return false;
      dirty = false;
      const now = snapshot(container);
      if (sameValues(now, initial)) { ls.del(dkey(key)); return true; }
      return writeDraft(key, now);
    };
    const onInput = () => { dirty = true; clearTimeout(timer); timer = setTimeout(save, 500); };
    container.addEventListener('input', onInput); container.addEventListener('change', onInput);
    const handle = {
      key,
      save,
      clear() { dirty = false; clearTimeout(timer); ls.del(dkey(key)); note?.remove(); note = null; },
      dispose() { save(); container.removeEventListener('input', onInput); container.removeEventListener('change', onInput); active.delete(handle); note?.remove(); },
    };
    active.add(handle);
    return handle;
  }
  const flushDrafts = () => { for (const h of active) h.save(); };
  win.addEventListener('pagehide', flushDrafts);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) flushDrafts(); });
  win.addEventListener('beforeunload', flushDrafts);
  const drafts = {
    bind,
    // Called when a queued write finally succeeds: its draft must not come back.
    discard(key) { for (const h of active) if (h.key === key) h.clear(); ls.del(dkey(key)); },
    saveNow() { if (!active.size) return false; for (const h of active) h.save(true); say('Đã lưu nháp trên máy'); return true; },
    sweep,
  };

  // ---- connectivity + retry queue -------------------------------------------------------------------------------
  let offline = typeof navigator !== 'undefined' && navigator.onLine === false, probe = null, runner = null, flushing = false;
  const qkey = () => `ep:queue:${uid}`;
  const qread = () => { if (uid == null) return []; try { return JSON.parse(ls.get(qkey()) || '[]'); } catch { return []; } };
  function qwrite(rows) { if (uid == null) return; if (rows.length) ls.set(qkey(), JSON.stringify(rows)); else ls.del(qkey()); drawQueue(); }
  function drawBanner() { ensureBars(); banner.textContent = 'Đang offline — bài làm được lưu trên máy'; banner.hidden = !offline; }
  function drawQueue() {
    ensureBars();
    const rows = qread();
    queueBar.replaceChildren(); queueBar.hidden = rows.length === 0;
    if (!rows.length) return;
    const auto = rows.filter(r => !r.confirm);
    if (auto.length) queueBar.append(mk('p', `${auto.length} bài đang chờ gửi${offline ? ' · sẽ tự gửi khi có mạng' : ''}`));
    for (const row of rows) {
      const line = mk('div', undefined, 'queue-row');
      const drop = mk('button', 'Bỏ bài đã lưu', 'btn secondary small');
      drop.type = 'button';
      drop.setAttribute('aria-label', `Bỏ bài đã lưu: ${row.label || 'Bài làm'}`);
      drop.addEventListener('click', () => qwrite(qread().filter(r => r.id !== row.id)));
      if (row.confirm) {
        // Older saved items wait for the learner; new ones are safe to resend automatically.
        const send = mk('button', 'Gửi bài đã lưu', 'btn small');
        send.type = 'button';
        send.addEventListener('click', () => { void flush(row.id); });
        line.append(mk('span', `${row.label || 'Bài làm'} đang chờ bạn xác nhận gửi`), send, drop);
      } else line.append(mk('span', `${row.label || 'Bài làm'} đang chờ gửi`), drop);
      queueBar.append(line);
    }
  }
  function setOffline(value) {
    if (value === offline) return;
    offline = value; drawBanner(); drawQueue();
    if (offline) startProbe(); else { stopProbe(); void flush(); }
  }
  function startProbe() {
    if (probe) return;
    probe = setInterval(async () => { try { await fetch('/api/me', {cache: 'no-store', credentials: 'same-origin'}); setOffline(false); } catch { /* still offline */ } }, 10000);
  }
  function stopProbe() { clearInterval(probe); probe = null; }
  win.addEventListener('online', () => setOffline(false));
  win.addEventListener('offline', () => setOffline(true));
  async function flush(onlyId) {
    if (!runner || uid == null || flushing || (offline && !onlyId)) return;
    flushing = true;
    const body = async () => {
      for (const item of qread().filter(r => onlyId ? r.id === onlyId : !r.confirm)) {
        let outcome = 'keep';
        try { outcome = await runner(item); } catch { outcome = 'keep'; }
        if (outcome === 'keep') break;
        qwrite(qread().filter(r => r.id !== item.id));
      }
    };
    try { if (navigator.locks?.request) await navigator.locks.request(`ep-queue-${uid}`, body); else await body(); }
    finally { flushing = false; }
  }
  const queue = {
    add(item) { const entry = {id: uuid(), at: Date.now(), ...item}; qwrite([...qread(), entry]); return entry; },
    list: qread,
    update(id, patch) { qwrite(qread().map(r => r.id === id ? {...r, ...patch} : r)); },
    flush,
    setRunner(fn) { runner = fn; },
  };
  const connectivity = {
    isOffline: () => offline,
    failed() { setOffline(true); },
    ok() { if (offline && navigator.onLine !== false) setOffline(false); },
  };

  // ---- service worker bridge -----------------------------------------------------------------------------------
  const withTimeout = (promise, ms) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(null), ms))]);
  async function swPost(message, wait = false) {
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await withTimeout(navigator.serviceWorker.ready, 1500), worker = reg?.active;
      if (!worker) return;
      if (!wait) { worker.postMessage(message); return; }
      await new Promise(resolve => { const ch = new MessageChannel(); ch.port1.onmessage = () => resolve(); worker.postMessage(message, [ch.port2]); setTimeout(resolve, 1500); });
    } catch { /* worker unavailable */ }
  }
  const sw = {
    register() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', {scope: '/'}).catch(() => {}); },
    setUser: id => swPost({type: 'set-user', id}),
    clear: () => swPost({type: 'clear-user'}, true),
  };

  // ---- keyboard manager ---------------------------------------------------------------------------------------
  const keys = (() => {
    let enabled = true, chord = null, chordTimer = null, dialog = null, opener = null, nav = () => {};
    const lists = new Set();
    const norm = e => e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const typing = n => !!n && (n.isContentEditable || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || (n.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file|image)$/.test(n.type)));
    const examMode = () => doc.body.dataset.kbMode === 'exam';
    // g + letter jumps to one of the five primary items; d and v stay as aliases of the old Tổng quan / Từ vựng shortcuts.
    const NAV = {h: 'dashboard', d: 'dashboard', t: 'courses', v: 'vocab', l: 'practice', e: 'tests', p: 'reports', n: 'lang'};
    const isZh = () => doc.body.dataset.lang === 'zh', isJa = () => doc.body.dataset.lang === 'ja', isKo = () => doc.body.dataset.lang === 'ko';
    const GLOBAL_HELP = [
      ['Chung', '?', 'Mở bảng phím tắt'], ['Chung', '/', 'Tìm kiếm trong trang'], ['Chung', 'g rồi h / t / l / e / p', 'Hôm nay / Từ vựng / Luyện tập / Thi thử / Tiến độ'],
      ['Chung', 'g rồi n', 'Chuyển ngôn ngữ học'], ['Chung', 'Esc', 'Đóng hộp thoại / bỏ chọn ô đang gõ'],
    ];
    // Shown only while studying Chinese; the vocabulary/tone handlers that use these keys arrive with their own waves.
    const ZH_HELP = [['Tiếng Trung', 'P', 'Bật / tắt pinyin'], ['Tiếng Trung', 'H', 'Bật / tắt Hán Việt'], ['Tiếng Trung', 'R', 'Nghe lại'], ['Tiếng Trung', 'A–F', 'Chọn đáp án câu ghép (câu hiện tại)'], ['Tiếng Trung', '1–5', 'Chọn thanh điệu khi luyện thanh']];
    const JA_HELP = [['Tiếng Nhật', 'P', 'Đổi chế độ furigana (tất cả / chỉ chữ vượt cấp / tắt)'], ['Tiếng Nhật', 'H', 'Bật / tắt Hán Việt'], ['Tiếng Nhật', 'O', 'Bật / tắt romaji'], ['Tiếng Nhật', 'R', 'Nghe lại'], ['Tiếng Nhật', '1–4', 'Chọn đáp án hoặc chọn kana']];
    const KO_HELP = [['Tiếng Hàn', '1–4', 'Chọn đáp án ①–④']];
    function register(list) { lists.add(list); return () => lists.delete(list); }
    function closeHelp() { if (dialog?.open) dialog.close(); }
    function openHelp() {
      closeHelp(); dialog?.remove();
      dialog = mk('dialog', undefined, 'shortcut-dialog'); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-labelledby', 'shortcut-title');
      const title = mk('h2', 'Phím tắt', undefined); title.id = 'shortcut-title';
      const rows = [...GLOBAL_HELP, ...(isZh() ? ZH_HELP : []), ...(isJa() ? JA_HELP : []), ...(isKo() ? KO_HELP : [])];
      for (const list of lists) for (const entry of list) if (entry.help) rows.push(entry.help);
      const groups = new Map();
      for (const [group, keysText, text] of rows) { if (!groups.has(group)) groups.set(group, new Map()); groups.get(group).set(`${keysText}|${text}`, [keysText, text]); }
      const body = mk('div', undefined, 'shortcut-groups');
      for (const [group, map] of groups) {
        const section = mk('section'), dl = mk('dl'); section.append(mk('h3', group));
        for (const [keysText, text] of map.values()) { const dt = mk('dt'), kbd = mk('kbd', keysText); dt.append(kbd); dl.append(dt, mk('dd', text)); }
        section.append(dl); body.append(section);
      }
      const close = mk('button', 'Đóng', 'btn'); close.type = 'button'; close.addEventListener('click', closeHelp);
      dialog.append(title, body, mk('p', 'Khi đang gõ trong ô nhập, chỉ Esc và tổ hợp Ctrl hoạt động. Tắt phím tắt tại "Mục tiêu & cài đặt".', 'footnote'), close);
      dialog.addEventListener('close', () => { dialog?.remove(); opener?.focus?.(); });
      doc.body.append(dialog); opener = doc.activeElement; dialog.showModal(); close.focus();
    }
    function focusSearch() {
      const box = [...doc.querySelectorAll('#view input[type=search],#view .yt-search input,#view [data-kb-search]')].find(n => n.offsetParent !== null && !n.disabled);
      if (!box) return false;
      box.focus(); box.select?.(); return true;
    }
    doc.addEventListener('keydown', e => {
      // keyCode 229 is how Safari reports Enter inside an IME composition.
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || !e.key) return;
      const t = e.target, isTyping = typing(t), k = norm(e), ctrl = e.ctrlKey || e.metaKey;
      if (k === 'Escape') {
        if (dialog?.open) return;
        if (isTyping) t.blur();
        for (const list of lists) for (const entry of list) if (entry.keys.includes('Escape') && entry.run(e) !== false) return;
        return;
      }
      if (!enabled || (isTyping && !ctrl) || t.closest?.('dialog[open]')) return;
      // Space/Enter already activate focused controls natively; radios and checkboxes only keep Space.
      const native = t.closest?.('button,a[href],summary,[role=button],[role=tab],select');
      if (!ctrl && ((k === 'Enter' && native) || (k === 'Space' && (native || t.matches?.('input'))))) return;
      if (['Shift', 'Control', 'Meta', 'CapsLock'].includes(k)) return;
      const exam = examMode();
      if (chord && !ctrl) {
        clearTimeout(chordTimer); chord = null;
        if (NAV[k] && !exam) { e.preventDefault(); nav(NAV[k]); return; }
      }
      for (const list of lists) for (const entry of list) {
        if (!entry.keys.includes(k) || !!entry.ctrl !== ctrl || (exam && !entry.exam)) continue;
        if (entry.run(e) !== false) { e.preventDefault(); return; }
      }
      if (ctrl || exam) return;
      if (k === '?') { e.preventDefault(); openHelp(); }
      else if (k === '/') { if (focusSearch()) e.preventDefault(); }
      else if (k === 'g') { chord = 'g'; clearTimeout(chordTimer); chordTimer = setTimeout(() => { chord = null; }, 1500); }
    });
    const tag = (node, shortcut) => {
      if (!enabled || !node || node.dataset.kbHint === shortcut) return;
      node.dataset.kbHint = shortcut;
      const base = (node.getAttribute('title') || '').replace(/\s*·?\s*Phím tắt: .*$/, '');
      node.title = `${base}${base ? ' · ' : ''}Phím tắt: ${shortcut}`;
      node.setAttribute('aria-keyshortcuts', shortcut.replace(/Ctrl/g, 'Control').replace(/\s*\/\s*/g, ' '));
    };
    return {
      register, tag, openHelp,
      onNavigate(fn) { nav = fn; },
      get enabled() { return enabled; },
      setUser(id) { enabled = ls.get(`ep:keys:${id}`) !== '0'; },
      mountSetting(container) {
        if (!container) return;
        const row = mk('label', undefined, 'experience-choice'), input = mk('input');
        input.type = 'checkbox'; input.checked = enabled;
        input.addEventListener('change', () => { enabled = input.checked; ls.set(`ep:keys:${uid}`, enabled ? '1' : '0'); say(enabled ? 'Đã bật phím tắt' : 'Đã tắt phím tắt'); });
        row.append(input, mk('span', 'Bật phím tắt bàn phím')); container.append(row);
        const help = mk('button', 'Xem bảng phím tắt (?)', 'btn secondary'); help.type = 'button'; help.addEventListener('click', openHelp); container.append(help);
      },
    };
  })();

  // Last signed-in identity and a few opened tasks, so a reload without network can still open the editor.
  const session = {
    save(user, profile) { ls.set('ep:session', JSON.stringify({user, profile})); },
    load() { try { return JSON.parse(ls.get('ep:session') || 'null'); } catch { return null; } },
    clear() { ls.del('ep:session'); },
  };
  const recent = {
    set(kind, id, value) {
      if (uid == null) return;
      let all = {}; try { all = JSON.parse(ls.get(`ep:recent:${uid}`) || '{}'); } catch { all = {}; }
      all[`${kind}:${id}`] = {t: Date.now(), value};
      const rows = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, 8);
      ls.set(`ep:recent:${uid}`, JSON.stringify(Object.fromEntries(rows)));
    },
    get(kind, id) { try { return JSON.parse(ls.get(`ep:recent:${uid}`) || '{}')[`${kind}:${id}`]?.value ?? null; } catch { return null; } },
  };

  win.EnglishPathPlatform = {
    drafts, queue, connectivity, sw, keys, say, session, recent,
    setUser(id) { uid = id; keys.setUser(id); drafts.sweep(); drawQueue(); void flush(); },
    clearUser() { uid = null; drawQueue(); },
  };
  doc.addEventListener('DOMContentLoaded', () => { ensureBars(); drawBanner(); });
  if (doc.readyState !== 'loading') { ensureBars(); drawBanner(); }
  sw.register();
})();
