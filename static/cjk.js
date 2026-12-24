'use strict';
// Helpers shared by the Chinese, Japanese and Korean shells: IME-safe Enter, sentence chunking, lang marking, voice picking.
(() => {
  // Enter while composing picks an IME candidate; Safari reports it as keyCode 229 with isComposing already false.
  const composing = event => !!event && (event.isComposing === true || event.keyCode === 229);
  const onEnter = (node, handler) => node.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || composing(event)) return;
    handler(event);
  });

  // `stops` are the characters that end a piece; chunks are at most `max` characters.
  function chunks(text, max, stops) {
    const cut = new RegExp(`[^${stops}\\n]+[${stops}]*`, 'gu'), parts = [], pieces = String(text || '').match(cut) || [];
    let buffer = '';
    for (const piece of pieces) {
      if (buffer && [...(buffer + piece)].length > max) { parts.push(buffer.trim()); buffer = ''; }
      buffer += piece;
      while ([...buffer].length > max) { const list = [...buffer]; parts.push(list.slice(0, max).join('').trim()); buffer = list.slice(max).join(''); }
    }
    if (buffer.trim()) parts.push(buffer.trim());
    return parts;
  }

  // Tags text matching `test` that has no lang of its own, so Windows does not pick another language's glyph forms.
  function markLang(scope, test, tag, skip) {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent && !parent.hasAttribute('lang') && !parent.closest(skip) && test.test(node.nodeValue)) parent.lang = tag;
    }
  }
  // Re-marks after DOM changes; `active` tells whether the current profile language is the one this watcher serves.
  function watcher(mark, active) {
    let observer = null, frame = 0;
    return root => {
      if (observer || !root || typeof MutationObserver === 'undefined') return;
      observer = new MutationObserver(() => {
        if (frame || !active()) return;
        frame = requestAnimationFrame(() => { frame = 0; mark(root); });
      });
      observer.observe(root, {childList: true, subtree: true, characterData: true});
    };
  }

  // One voice per speaker; with a single voice available the pitch varies instead.
  function voiceFor(map, line, list, female, male) {
    const key = line.speaker || '';
    if (!map.has(key)) {
      const f = list.filter(v => female.test(v.name)), m = list.filter(v => male.test(v.name));
      const kind = line.gender === 'male' ? m : line.gender === 'female' ? f : [], pool = kind.length ? kind : list;
      const n = map.size;
      map.set(key, {voice: pool[n % pool.length] || null, pitch: list.length > 1 ? 1 : [1, .85, 1.15, .7][n % 4]});
    }
    return map.get(key);
  }

  // Plays one line from the server. Resolves true when it finished, false when cancelled; rejects when the server failed.
  async function playServerLine(fetchUrl, signal, isCancelled, rate) {
    const url = await fetchUrl;
    if (signal.aborted || isCancelled()) return false;
    const audio = new Audio(url);
    audio.playbackRate = Math.min(1.5, Math.max(.5, rate / .95));
    return new Promise((resolve, reject) => {
      const done = value => { clearInterval(timer); signal.removeEventListener('abort', onAbort); audio.pause(); resolve(value); };
      const onAbort = () => done(false);
      const timer = setInterval(() => { if (isCancelled()) done(false); }, 150);
      signal.addEventListener('abort', onAbort);
      audio.onended = () => done(true);
      audio.onerror = () => { clearInterval(timer); signal.removeEventListener('abort', onAbort); reject(new Error('audio')); };
      audio.play().catch(error => { clearInterval(timer); signal.removeEventListener('abort', onAbort); if (error?.name === 'AbortError') resolve(false); else reject(error); });
    });
  }
  // ---- Stroke-order writing (tập viết). Data from /api/strokes/{lang}/{char}: 1024 box, y down,
  // {strokes:[outline path d], medians:[[[x,y],...]]}; zh, ja and ko share the same shape.
  const SVG_NS = 'http://www.w3.org/2000/svg', BOX = 1024, STROKE_N = 24;
  // Distances in box units: loose enough for a finger on a phone, tight enough to tell neighbouring strokes apart.
  const LIMITS = {avg: 150, ends: 230, cos: .5, minLength: 12};
  const REASONS = {order: 'sai thứ tự nét', direction: 'viết ngược chiều', short: 'nét quá ngắn', shape: 'lệch hình hoặc vị trí'};
  const pdist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const plen = pts => { let s = 0; for (let i = 1; i < pts.length; i++) s += pdist(pts[i - 1], pts[i]); return s; };
  // n points evenly spaced along the polyline, so strokes drawn at different speeds compare point by point.
  function resample(pts, n) {
    const total = plen(pts);
    if (pts.length < 2 || total === 0) return Array.from({length: n}, () => pts[0] || [0, 0]);
    const out = [pts[0]]; let seg = 1, acc = 0;
    for (let k = 1; k < n - 1; k++) {
      const target = total * k / (n - 1);
      while (seg < pts.length - 1 && acc + pdist(pts[seg - 1], pts[seg]) < target) { acc += pdist(pts[seg - 1], pts[seg]); seg++; }
      const a = pts[seg - 1], b = pts[seg], t = Math.min(1, Math.max(0, (target - acc) / (pdist(a, b) || 1)));
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  // Average point-to-point distance after resampling (a discrete Fréchet-like measure), start/end gaps and direction.
  function compareStroke(user, median) {
    const u = resample(user, STROKE_N), m = resample(median, STROKE_N), last = STROKE_N - 1;
    let sum = 0;
    for (let i = 0; i < STROKE_N; i++) sum += pdist(u[i], m[i]);
    const mv = [m[last][0] - m[0][0], m[last][1] - m[0][1]], uv = [u[last][0] - u[0][0], u[last][1] - u[0][1]];
    const ml = Math.hypot(mv[0], mv[1]), ul = Math.hypot(uv[0], uv[1]), mlen = plen(median);
    // Dots and closed loops (ㅇ) have no meaningful start→end direction; the average distance still catches reversal.
    const cos = ml < 120 || ul < 1 ? 1 : (mv[0] * uv[0] + mv[1] * uv[1]) / (ml * ul);
    return {avg: sum / STROKE_N, start: pdist(u[0], m[0]), end: pdist(u[last], m[last]), cos, short: mlen > 80 && plen(user) < mlen * .35};
  }
  const fits = c => c.avg <= LIMITS.avg && c.start <= LIMITS.ends && c.end <= LIMITS.ends && c.cos >= LIMITS.cos && !c.short;
  // Grades the user's polyline against stroke `index`; a later stroke that fits clearly better means wrong order.
  function judgeStroke(user, medians, index) {
    const c = compareStroke(user, medians[index]);
    for (let j = index + 1; j < medians.length; j++) {
      const o = compareStroke(user, medians[j]);
      if (fits(o) && o.avg < c.avg * .75) return {ok: false, reason: 'order', score: c};
    }
    if (fits(c)) return {ok: true, score: c};
    if (fits(compareStroke([...user].reverse(), medians[index]))) return {ok: false, reason: 'direction', score: c};
    return {ok: false, reason: c.short ? 'short' : 'shape', score: c};
  }
  // DOM-free state of one practice run: which stroke is next, how many mistakes, when to hint.
  function strokeSession(data, {hintAfter = 3} = {}) {
    const total = data.medians.length;
    let index = 0, mistakes = 0, misses = 0;
    return {
      total,
      get index() { return index; }, get mistakes() { return mistakes; }, get done() { return index >= total; },
      attempt(points) {
        if (index >= total) return {ok: false, done: true, stroke: index, mistakes};
        const r = judgeStroke(points, data.medians, index);
        if (r.ok) { misses = 0; index++; return {ok: true, stroke: index - 1, done: index >= total, mistakes}; }
        mistakes++; misses++;
        return {ok: false, stroke: index, reason: r.reason, hint: misses >= hintAfter, done: false, mistakes};
      },
    };
  }

  const strokeCache = new Map();
  // Resolves null when the server has no data for the character (404), so callers can fall back to self-grading.
  function loadStrokes(lang, ch) {
    const key = `${lang}:${ch}`;
    if (!strokeCache.has(key)) {
      strokeCache.set(key, fetch(`/api/strokes/${lang}/${encodeURIComponent(ch)}`, {credentials: 'same-origin', headers: {'X-Exam-Request': '1'}})
        .then(r => r.status === 404 ? null : r.ok ? r.json() : Promise.reject(new Error('Không tải được dữ liệu nét chữ.')))
        .catch(error => { strokeCache.delete(key); throw error; }));
    }
    return strokeCache.get(key);
  }

  let writerSeq = 0;
  const svgEl = (tag, attrs, parent) => { const n = document.createElementNS(SVG_NS, tag); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v)); parent?.append(n); return n; };
  const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const ptsAttr = pts => pts.map(p => `${Math.round(p[0])},${Math.round(p[1])}`).join(' ');
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  // Modes: animate (strokes drawn in order with numbered starts), trace (faint outline, user draws each stroke),
  // quiz (from memory, hint after repeated misses). opts: {mode, speed, label, onStatus(text), onDone({mistakes,total,mode})}.
  function strokeWriter(host, data, opts = {}) {
    const id = `sw${++writerSeq}`, total = data.strokes.length;
    let mode = opts.mode || 'animate', speed = opts.speed || 1, session = null, run = 0, drawing = null;
    const svg = svgEl('svg', {viewBox: `0 0 ${BOX} ${BOX}`, class: 'sw-board', role: 'img', 'aria-label': opts.label || 'Bảng tập viết'});
    const grid = svgEl('g', {class: 'sw-grid'}, svg);
    for (const [x1, y1, x2, y2] of [[0, 512, BOX, 512], [512, 0, 512, BOX], [0, 0, BOX, BOX], [BOX, 0, 0, BOX]]) svgEl('line', {x1, y1, x2, y2}, grid);
    const defs = svgEl('defs', {}, svg);
    data.strokes.forEach((d, i) => svgEl('path', {d}, svgEl('clipPath', {id: `${id}-c${i}`}, defs)));
    const outline = svgEl('g', {class: 'sw-outline'}, svg), done = svgEl('g', {class: 'sw-done'}, svg), anim = svgEl('g', {class: 'sw-anim'}, svg);
    const hint = svgEl('g', {class: 'sw-hint'}, svg), nums = svgEl('g', {class: 'sw-nums'}, svg);
    for (const d of data.strokes) svgEl('path', {d}, outline);
    const ink = svgEl('polyline', {class: 'sw-ink', points: ''}, svg);
    host.append(svg);
    const status = text => opts.onStatus?.(text);
    const sync = () => { svg.dataset.mode = mode; svg.dataset.stroke = String(session ? session.index : 0); svg.dataset.mistakes = String(session ? session.mistakes : 0); svg.dataset.done = String(!!session?.done); };
    const clear = () => { run++; drawing = null; for (const g of [done, anim, hint, nums]) g.replaceChildren(); ink.setAttribute('points', ''); svg.classList.remove('sw-shake'); };
    const fill = (i, cls) => svgEl('path', {d: data.strokes[i], class: cls || 'sw-filled'}, done);
    const number = i => {
      const [x, y] = data.medians[i][0], g = svgEl('g', {class: 'sw-num'}, nums);
      svgEl('circle', {cx: x, cy: y, r: 36}, g);
      svgEl('text', {x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central'}, g).textContent = String(i + 1);
    };
    // Sweeps a thick pen along the median, clipped to the stroke outline, then leaves the filled stroke.
    function sweep(i, token) {
      const m = data.medians[i], len = Math.max(1, plen(m));
      if (reducedMotion()) { fill(i); return wait(400 / speed); }
      const pen = svgEl('polyline', {points: ptsAttr(m), class: 'sw-pen', 'clip-path': `url(#${id}-c${i})`, 'stroke-dasharray': `${len} ${len}`, 'stroke-dashoffset': len}, anim);
      const ms = (250 + len * .9) / speed;
      return new Promise(resolve => {
        const t0 = performance.now();
        const step = now => {
          if (token !== run) { resolve(false); return; }
          const k = Math.min(1, (now - t0) / ms);
          pen.setAttribute('stroke-dashoffset', String(len * (1 - k)));
          if (k < 1) requestAnimationFrame(step); else { pen.remove(); fill(i); resolve(true); }
        };
        requestAnimationFrame(step);
      });
    }
    async function animate() {
      clear(); session = null; sync();
      const token = run;
      for (let i = 0; i < total; i++) {
        number(i); status(`Nét ${i + 1}/${total}`);
        await sweep(i, token);
        if (token !== run) return;
        await wait(160 / speed);
        if (token !== run) return;
      }
      svg.dataset.done = 'true';
      status(`Đã vẽ xong ${total} nét. Bấm “Phát lại” để xem lại hoặc chuyển sang “Tô theo”.`);
    }
    const prompt = () => `${mode === 'quiz' ? 'Viết' : 'Tô'} nét ${session.index + 1}/${total}`;
    function practice() {
      clear(); session = strokeSession(data, {hintAfter: mode === 'quiz' ? 3 : 2}); sync();
      status(mode === 'quiz' ? `Tự viết theo trí nhớ. ${prompt()}` : `Tô theo viền mờ, đúng thứ tự và chiều nét. ${prompt()}`);
    }
    function showHint(i) {
      hint.replaceChildren();
      svgEl('path', {d: data.strokes[i], class: 'sw-hint-stroke'}, hint);
      const [x, y] = data.medians[i][0];
      svgEl('circle', {cx: x, cy: y, r: 30, class: 'sw-hint-start'}, hint);
    }
    function finishStroke(points) {
      const r = session.attempt(points);
      if (r.ok) {
        hint.replaceChildren(); svg.classList.remove('sw-shake'); fill(r.stroke, 'sw-filled sw-snap');
        if (r.done) {
          status(`Hoàn thành! ${r.mistakes ? `${r.mistakes} lỗi` : 'Không lỗi nào'} trên ${total} nét.`);
          sync(); opts.onDone?.({mistakes: r.mistakes, total, mode});
          return;
        }
        status(`Đúng. ${prompt()}`);
      } else {
        svg.classList.remove('sw-shake'); void svg.getBoundingClientRect(); svg.classList.add('sw-shake');
        if (r.hint) showHint(r.stroke);
        status(`Chưa đúng: ${REASONS[r.reason] || 'thử lại'}.${r.hint ? ' Gợi ý: nét cần viết đang tô màu, chấm là điểm bắt đầu.' : ''} ${prompt()} · ${r.mistakes} lỗi`);
      }
      sync();
    }
    const toBox = e => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * BOX, (e.clientY - r.top) / r.height * BOX]; };
    svg.addEventListener('pointerdown', e => {
      if (!session || session.done || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      drawing = {id: e.pointerId, pts: [toBox(e)]};
      try { svg.setPointerCapture(e.pointerId); } catch { /* synthetic pointers cannot always be captured */ }
      ink.setAttribute('points', ptsAttr(drawing.pts));
    });
    svg.addEventListener('pointermove', e => {
      if (!drawing || e.pointerId !== drawing.id) return;
      const list = e.getCoalescedEvents?.();
      for (const ev of list?.length ? list : [e]) drawing.pts.push(toBox(ev));
      ink.setAttribute('points', ptsAttr(drawing.pts));
    });
    const end = e => {
      if (!drawing || e.pointerId !== drawing.id) return;
      const pts = drawing.pts; drawing = null; ink.setAttribute('points', '');
      // A tap or a cancelled touch (scroll, palm) is not an attempt.
      if (e.type === 'pointercancel' || pts.length < 2 || plen(pts) < LIMITS.minLength) return;
      finishStroke(pts);
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('animationend', () => svg.classList.remove('sw-shake'));
    function setMode(next) {
      mode = next; svg.classList.toggle('sw-quiz', mode === 'quiz');
      if (mode === 'animate') void animate(); else practice();
    }
    setMode(mode);
    return {
      el: svg, setMode, replay: () => setMode(mode), setSpeed: v => { speed = v; },
      get mode() { return mode; }, get mistakes() { return session ? session.mistakes : 0; },
      destroy() { run++; svg.remove(); },
    };
  }

  const WRITER_MODES = [['animate', 'Xem nét'], ['trace', 'Tô theo'], ['quiz', 'Tự viết']];
  const WRITER_SPEEDS = [['0.5', 'Chậm'], ['1', 'Vừa'], ['2', 'Nhanh']];
  // Board plus controls. opts: {modes, mode, lang tag for the label, onDone}. `ready` resolves to the writer, or null without data.
  function writerPanel(lang, ch, opts = {}) {
    const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const box = make('div', 'sw-panel stack'), bar = make('div', 'actions sw-controls'), host = make('div', 'sw-host'), status = make('p', 'muted sw-status');
    status.setAttribute('role', 'status'); status.textContent = 'Đang tải nét chữ…';
    box.dataset.char = ch; box.append(host, status);
    const ready = loadStrokes(lang, ch).then(data => {
      if (!data) { status.textContent = 'Chưa có dữ liệu thứ tự nét cho chữ này.'; box.dataset.state = 'missing'; return null; }
      const modes = WRITER_MODES.filter(([m]) => !opts.modes || opts.modes.includes(m));
      const writer = strokeWriter(host, data, {mode: opts.mode || modes[0][0], label: `Tập viết chữ ${ch}`, onStatus: text => { status.textContent = text; }, onDone: opts.onDone});
      const modeButtons = modes.map(([m, label]) => {
        const b = make('button', 'btn secondary', label); b.type = 'button'; b.dataset.mode = m;
        b.addEventListener('click', () => { writer.setMode(m); sync(); });
        return b;
      });
      const sync = () => modeButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === writer.mode)));
      const replay = make('button', 'btn secondary', 'Phát lại'); replay.type = 'button'; replay.addEventListener('click', () => writer.replay());
      const speed = make('select', 'sw-speed'); speed.setAttribute('aria-label', 'Tốc độ vẽ');
      for (const [v, label] of WRITER_SPEEDS) { const o = make('option', '', label); o.value = v; speed.append(o); }
      speed.value = '1'; speed.addEventListener('change', () => writer.setSpeed(Number(speed.value)));
      if (modeButtons.length > 1) { bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Chế độ tập viết'); bar.append(...modeButtons); }
      bar.append(replay, speed); box.prepend(bar); sync(); box.dataset.state = 'ready';
      return writer;
    }, error => { status.textContent = error.message; box.dataset.state = 'error'; return null; });
    return {el: box, ready};
  }

  window.EnglishPathCjk = {composing, onEnter, chunks, markLang, watcher, voiceFor, playServerLine, strokes: {resample, compareStroke, judgeStroke, strokeSession, loadStrokes, strokeWriter, writerPanel, LIMITS}};
})();
