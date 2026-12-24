'use strict';
// Korean (TOPIK) shell helpers: lang marking, speech, Hangul composition, 두벌식 keyboard and romaja preview.
// Grading stays on the server; the client-side conversion here is for preview and on-screen typing only.
(() => {
  const cjk = window.EnglishPathCjk, LANG = 'ko-KR';
  // Hangul syllables, compatibility jamo and conjoining jamo.
  const HANGUL = /[\uAC00-\uD7A3\u3131-\u318E\u1100-\u11FF]/u;
  const hasHangul = s => HANGUL.test(String(s || ''));

  const markLang = scope => cjk.markLang(scope, HANGUL, 'ko', '[lang^="ko"]');
  const watch = cjk.watcher(markLang, () => document.body.dataset.lang === 'ko');

  // Korean separates sentences with . ? ! like English; chunks keep a sentence whole when possible.
  const chunks = (text, max = 120) => cjk.chunks(text, max, '.?!。？！');
  // TOPIK 급 1–2 get a slower voice.
  const rateFor = level => level <= 2 ? .85 : .95;

  const voices = () => (window.speechSynthesis?.getVoices?.() || []).filter(v => /^ko([-_]KR)?$/i.test(v.lang));
  const hasVoice = () => voices().length > 0;
  const FEMALE = /sunhi|sun-hi|yuna|heami|seoyeon|jimin|female/i, MALE = /injoon|in-joon|hyunsu|minsik|male/i;
  const voiceFor = (map, line, list) => cjk.voiceFor(map, line, list, FEMALE, MALE);

  // Local engine (server side, KO_LOCAL_TTS, K1D): used only when /api/speech/status says langs.ko === true.
  let serverStatus = null, current = null;
  const serverKo = () => serverStatus ||= fetch('/api/speech/status', {credentials: 'same-origin'}).then(r => r.ok ? r.json() : null).then(s => s?.langs?.ko === true, () => false);
  function serverVoice(map, line) {
    const key = line.speaker || '';
    if (!map.has(key)) {
      const kind = line.gender === 'male' ? 'M' : 'F', used = [...map.values()].filter(v => v[0] === kind).length;
      map.set(key, `${kind}${used % 2 + 1}`);
    }
    return map.get(key);
  }
  function stop() { current?.abort(); window.speechSynthesis?.cancel?.(); }
  const post = (body, signal) => fetch('/api/speech', {method: 'POST', credentials: 'same-origin', signal, headers: {'Content-Type': 'application/json', 'X-Exam-Request': '1'}, body: JSON.stringify(body)});
  const serverBody = (map, line) => ({text: String(line.text || '').slice(0, 200), lang: 'ko', voice_id: serverVoice(map, line), gender: line.gender === 'female' ? 'female' : 'male'});

  // Pre-load the model once per page and synthesise the first lines in the background so Play hits the server cache; errors/429 stay silent.
  let warmed = false;
  async function prefetch(lines, signal) {
    if (!await serverKo()) return;
    if (!warmed) { warmed = true; fetch('/api/speech/warm', {method: 'POST', credentials: 'same-origin', signal, headers: {'Content-Type': 'application/json', 'X-Exam-Request': '1'}, body: JSON.stringify({lang: 'ko'})}).catch(() => {}); }
    const map = new Map();
    for (const line of lines.slice(0, 3)) {
      if (signal.aborted) return;
      try { const r = await post(serverBody(map, line), signal); await r.arrayBuffer(); } catch { return; }
    }
  }

  async function speakServer(lines, options) {
    const {rate = .9, onLine = () => {}, isCancelled = () => false} = options, control = new AbortController(), {signal} = control, map = new Map();
    current = control;
    const request = line => post(serverBody(map, line), signal)
      .then(r => { if (!r.ok) throw new Error('speech ' + r.status); return r.json(); }).then(d => d.url);
    let index = 0, pending = null;
    try {
      pending = lines.length ? request(lines[0]) : null;
      for (; index < lines.length; index++) {
        if (isCancelled() || signal.aborted) return {ok: true};
        const ahead = index + 1 < lines.length ? request(lines[index + 1]) : null;
        ahead?.catch(() => {});
        onLine(index);
        if (!await cjk.playServerLine(pending, signal, isCancelled, rate / .9)) return {ok: true};
        pending = ahead;
      }
      return {ok: true};
    } catch (error) {
      if (error?.name === 'AbortError' || signal.aborted || isCancelled()) return {ok: true};
      return speakBrowser(lines.slice(index), {...options, onLine: i => onLine(index + i)});
    } finally { if (current === control) current = null; }
  }
  // Browser voice is the default; the server is used only once it reports a ko engine.
  async function speak(lines, options = {}) {
    if (await serverKo() && !(options.isCancelled?.())) return speakServer(lines, options);
    return speakBrowser(lines, options);
  }
  // lines: [{text, speaker?, gender?}]. Resolves {ok:false, reason:'no-voice'|'unsupported'} so callers can show the transcript.
  function speakBrowser(lines, options = {}) {
    const {rate = .9, onLine = () => {}, isCancelled = () => false} = options;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return Promise.resolve({ok: false, reason: 'unsupported'});
    const list = voices();
    if (!list.length) return Promise.resolve({ok: false, reason: 'no-voice'});
    const map = new Map();
    return new Promise(resolve => {
      let index = 0;
      const next = () => {
        if (isCancelled() || index >= lines.length) { resolve({ok: true}); return; }
        const line = lines[index++], queue = chunks(line.text);
        onLine(index - 1);
        const one = () => {
          if (isCancelled() || !queue.length) { next(); return; }
          const u = new SpeechSynthesisUtterance(queue.shift()), choice = voiceFor(map, line, list);
          u.lang = LANG; u.voice = choice.voice; u.pitch = choice.pitch; u.rate = rate;
          u.onend = one;
          u.onerror = event => resolve({ok: ['interrupted', 'canceled'].includes(event.error), reason: event.error});
          try { window.speechSynthesis.speak(u); } catch { resolve({ok: false, reason: 'error'}); }
        };
        one();
      };
      next();
    });
  }
  const ready = () => new Promise(resolve => {
    if (!window.speechSynthesis || voices().length) return resolve(hasVoice());
    const done = () => resolve(hasVoice());
    window.speechSynthesis.addEventListener?.('voiceschanged', done, {once: true}); setTimeout(done, 1000);
  });
  // True when a ko-KR browser voice or the local ko engine can speak; timed listening needs it before the one-time audio is claimed.
  const canSpeak = async () => (await ready()) || await serverKo();

  // Unicode order of syllable parts: 0xAC00 + (lead*21 + vowel)*28 + tail.
  const LEADS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
  const VOWELS = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
  const TAILS = [...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
  const PAIRS = {ㄳ:'ㄱㅅ',ㄵ:'ㄴㅈ',ㄶ:'ㄴㅎ',ㄺ:'ㄹㄱ',ㄻ:'ㄹㅁ',ㄼ:'ㄹㅂ',ㄽ:'ㄹㅅ',ㄾ:'ㄹㅌ',ㄿ:'ㄹㅍ',ㅀ:'ㄹㅎ',ㅄ:'ㅂㅅ',ㅘ:'ㅗㅏ',ㅙ:'ㅗㅐ',ㅚ:'ㅗㅣ',ㅝ:'ㅜㅓ',ㅞ:'ㅜㅔ',ㅟ:'ㅜㅣ',ㅢ:'ㅡㅣ'};
  const join = (a, b) => Object.keys(PAIRS).find(k => PAIRS[k] === a + b);
  function compose(lead, vowel, tail) {
    const l = LEADS.indexOf(lead), v = VOWELS.indexOf(vowel), t = tail ? TAILS.indexOf(tail) + 1 : 0;
    return l < 0 || v < 0 || (tail && !t) ? null : String.fromCharCode(0xAC00 + (l * 21 + v) * 28 + t);
  }
  function decompose(ch) {
    const n = String(ch || '').charCodeAt(0) - 0xAC00;
    return n >= 0 && n < 11172 ? {lead: LEADS[Math.floor(n / 588)], vowel: VOWELS[Math.floor(n / 28) % 21], tail: n % 28 ? TAILS[n % 28 - 1] : null} : null;
  }
  // One key press of a 두벌식 keyboard applied to the text before the caret.
  function typeJamo(text, jamo) {
    const last = text.slice(-1), head = text.slice(0, -1), s = decompose(last), vowel = VOWELS.includes(jamo);
    if (s && vowel) {
      if (!s.tail) { const v = join(s.vowel, jamo); return v ? head + compose(s.lead, v) : text + jamo; }
      // The final (or its second half) moves on to start the next syllable.
      const [keep, moved] = PAIRS[s.tail] ? [...PAIRS[s.tail]] : [null, s.tail];
      return LEADS.includes(moved) ? head + compose(s.lead, s.vowel, keep) + compose(moved, jamo) : text + jamo;
    }
    if (s) {
      const t = s.tail ? join(s.tail, jamo) : jamo;
      return t && TAILS.includes(t) ? head + compose(s.lead, s.vowel, t) : text + jamo;
    }
    if (vowel && LEADS.includes(last)) return head + compose(last, jamo);
    const v = vowel && join(last, jamo);
    return v ? head + v : text + jamo;
  }
  function backspace(text) {
    const last = text.slice(-1), head = text.slice(0, -1), s = decompose(last);
    if (!s) return PAIRS[last] ? head + PAIRS[last][0] : head;
    if (s.tail) return head + compose(s.lead, s.vowel, PAIRS[s.tail]?.[0]);
    return head + (PAIRS[s.vowel] ? compose(s.lead, PAIRS[s.vowel][0]) : s.lead);
  }

  // Same spellings as src/ko/romaja.rs. Only the first reading is previewed; the standard romanisation
  // table goes first so "hakgyo" shows 학교, the letter-by-letter one covers the rest.
  const R_LEADS = ['g','kk','n','d','tt','l','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'];
  const R_VOWELS = ['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','wo','we','wi','yu','eu','ui','i'];
  const R_TAILS = ['g','kk','gs','n','nj','nh','d','l','lg','lm','lb','ls','lt','lp','lh','m','b','bs','s','ss','ng','j','ch','k','t','p','h'];
  const table = rr => ({
    leads: [...R_LEADS.map((r, i) => [r, LEADS[i]]).filter(([r]) => r), ...(rr ? [['r', 'ㄹ']] : [])],
    tails: new Map([...R_TAILS.map((r, i) => [r, TAILS[i]]), ...(rr ? [['k', 'ㄱ'], ['t', 'ㄷ'], ['p', 'ㅂ']] : [])]),
  });
  const TABLES = [table(true), table(false)];
  const VOWEL_AT = [...R_VOWELS].sort((a, b) => b.length - a.length);
  function parseChunk(chunk, {leads, tails}) {
    const runs = [''], vowels = [];
    for (let i = 0; i < chunk.length;) {
      const hit = VOWEL_AT.find(v => chunk.startsWith(v, i));
      if (hit) { vowels.push(VOWELS[R_VOWELS.indexOf(hit)]); runs.push(''); i += hit.length; }
      else runs[runs.length - 1] += chunk[i++];
    }
    const lead = run => leads.find(([r]) => r === run)?.[1];
    let next = runs[0] ? lead(runs[0]) : 'ㅇ', out = '';
    if (!vowels.length || !next) return null;
    for (let k = 0; k < vowels.length; k++) {
      const run = runs[k + 1];
      let tail = null, following = 'ㅇ';
      if (k === vowels.length - 1) { if (run && !(tail = tails.get(run))) return null; }
      else if (run) {
        // The longest initial wins.
        const split = leads.filter(([r]) => run.endsWith(r) && (r === run || tails.has(run.slice(0, -r.length)))).sort((a, b) => b[0].length - a[0].length)[0];
        if (!split) return null;
        following = split[1]; tail = split[0] === run ? null : tails.get(run.slice(0, -split[0].length));
      }
      out += compose(next, vowels[k], tail); next = following;
    }
    return out;
  }
  // "hakgyo" -> "학교"; '' when the text is not wholly romanised Korean.
  function toHangul(text) {
    const words = String(text || '').trim().toLowerCase().split(/\s+/);
    if (!words[0] || !words.every(w => /^[a-z-]+$/.test(w))) return '';
    const out = words.map(word => word.split('-').filter(Boolean).map(c => parseChunk(c, TABLES[0]) || parseChunk(c, TABLES[1])));
    return out.every(parts => parts.length && parts.every(Boolean)) ? out.map(parts => parts.join('')).join(' ') : '';
  }

  const KEY_ROWS = [['ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ', 'ㅃㅉㄸㄲㅆㅛㅕㅑㅒㅖ'], ['ㅁㄴㅇㄹㅎㅗㅓㅏㅣ'], ['ㅋㅌㅊㅍㅠㅜㅡ']];
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  // Toggle plus on-screen keyboard writing into `input` at the caret; fires `input` so previews and searches follow.
  function keyboard(input) {
    const box = make('div', 'ko-kb-box stack'), toggle = make('button', 'btn secondary ko-kb-toggle', 'Bàn phím 한글'), pad = make('div', 'ko-kb');
    toggle.type = 'button'; toggle.setAttribute('aria-expanded', 'false'); pad.hidden = true;
    pad.setAttribute('role', 'group'); pad.setAttribute('aria-label', 'Bàn phím 두벌식');
    let shift = false;
    const apply = edit => {
      if (input.disabled) return;
      const at = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? at;
      const before = input.value.slice(0, at), after = input.value.slice(end), next = at !== end && edit === backspace ? before : edit(before);
      if (input.maxLength > 0 && (next + after).length > input.maxLength) return;
      input.value = next + after; input.focus(); input.setSelectionRange(next.length, next.length);
      input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    const key = (label, action, cls) => {
      const node = make('button', `ko-key${cls ? ` ${cls}` : ''}`, label); node.type = 'button';
      // Keeps the caret in the input while pressing keys.
      node.addEventListener('pointerdown', event => event.preventDefault());
      node.addEventListener('click', action);
      return node;
    };
    const letters = [];
    for (const [plain, shifted = plain] of KEY_ROWS) {
      const row = make('div', 'ko-kb-row');
      for (let i = 0; i < [...plain].length; i++) {
        const node = key([...plain][i], () => { const jamo = node.textContent; apply(t => typeJamo(t, jamo)); if (shift) setShift(false); });
        node.lang = 'ko'; letters.push([node, [...plain][i], [...shifted][i]]); row.append(node);
      }
      pad.append(row);
    }
    const shiftKey = key('⇧', () => setShift(!shift), 'ko-key-wide'); shiftKey.setAttribute('aria-label', 'Shift (phụ âm căng)');
    const setShift = on => { shift = on; shiftKey.setAttribute('aria-pressed', String(on)); for (const [node, a, b] of letters) node.textContent = on ? b : a; };
    setShift(false);
    const erase = key('⌫', () => apply(backspace), 'ko-key-wide'); erase.setAttribute('aria-label', 'Xóa');
    const space = key('Cách', () => apply(t => t + ' '), 'ko-key-space');
    const bottom = make('div', 'ko-kb-row'); bottom.append(shiftKey, space, erase); pad.append(bottom);
    toggle.addEventListener('click', () => { pad.hidden = !pad.hidden; toggle.setAttribute('aria-expanded', String(!pad.hidden)); });
    box.append(toggle, pad);
    return box;
  }
  // Live "→ 학교" line under an input that accepts romanised typing.
  function preview(input) {
    const node = make('small', 'muted zh-preview'); node.setAttribute('aria-live', 'polite');
    input.addEventListener('input', () => { const hangul = toHangul(input.value); node.lang = 'ko'; node.textContent = hangul ? `→ ${hangul}` : ''; });
    return node;
  }

  window.EnglishPathKo = {LANG, composing: cjk.composing, onEnter: cjk.onEnter, hasHangul, markLang, watch, chunks, rateFor, voices, hasVoice, ready, canSpeak, speak, prefetch, stop,
    LEADS, VOWELS, TAILS, compose, decompose, typeJamo, backspace, toHangul, keyboard, preview};
})();
