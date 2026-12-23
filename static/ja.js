'use strict';
// Japanese (JLPT) helpers: speech, ruby furigana, romaji to kana, IME guard. Shell only; lesson features arrive with later waves.
(() => {
  const cjk = globalThis.EnglishPathCjk, {composing, onEnter} = cjk;
  const LANG = 'ja-JP';
  const KANJI = /[\p{Script=Han}々]/u, JA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー]/u;
  const hasKanji = text => KANJI.test(String(text || ''));
  const hasJa = text => JA.test(String(text || ''));
  // Latin letters typed where Japanese is expected usually mean the IME is off.
  const looksLatin = text => { const s = String(text || '').trim(); return s.length >= 3 && !hasJa(s) && /^[\x00-\x7f]+$/.test(s); };

  const BASE = {a:'あ',i:'い',u:'う',e:'え',o:'お',ka:'か',ki:'き',ku:'く',ke:'け',ko:'こ',sa:'さ',si:'し',su:'す',se:'せ',so:'そ',ta:'た',ti:'ち',tu:'つ',te:'て',to:'と',na:'な',ni:'に',nu:'ぬ',ne:'ね',no:'の',ha:'は',hi:'ひ',hu:'ふ',he:'へ',ho:'ほ',ma:'ま',mi:'み',mu:'む',me:'め',mo:'も',ya:'や',yu:'ゆ',yo:'よ',ra:'ら',ri:'り',ru:'る',re:'れ',ro:'ろ',wa:'わ',wo:'を',ga:'が',gi:'ぎ',gu:'ぐ',ge:'げ',go:'ご',za:'ざ',zi:'じ',zu:'ず',ze:'ぜ',zo:'ぞ',da:'だ',di:'ぢ',du:'づ',de:'で',do:'ど',ba:'ば',bi:'び',bu:'ぶ',be:'べ',bo:'ぼ',pa:'ぱ',pi:'ぴ',pu:'ぷ',pe:'ぺ',po:'ぽ',
    kya:'きゃ',kyu:'きゅ',kyo:'きょ',sya:'しゃ',syu:'しゅ',syo:'しょ',tya:'ちゃ',tyu:'ちゅ',tyo:'ちょ',nya:'にゃ',nyu:'にゅ',nyo:'にょ',hya:'ひゃ',hyu:'ひゅ',hyo:'ひょ',mya:'みゃ',myu:'みゅ',myo:'みょ',rya:'りゃ',ryu:'りゅ',ryo:'りょ',gya:'ぎゃ',gyu:'ぎゅ',gyo:'ぎょ',zya:'じゃ',zyu:'じゅ',zyo:'じょ',bya:'びゃ',byu:'びゅ',byo:'びょ',pya:'ぴゃ',pyu:'ぴゅ',pyo:'ぴょ',
    xa:'ぁ',xi:'ぃ',xu:'ぅ',xe:'ぇ',xo:'ぉ',xya:'ゃ',xyu:'ゅ',xyo:'ょ',xtu:'っ',xwa:'ゎ',fa:'ふぁ',fi:'ふぃ',fe:'ふぇ',fo:'ふぉ',ja:'じゃ',ji:'じ',ju:'じゅ',jo:'じょ',
    sha:'しゃ',shi:'し',shu:'しゅ',sho:'しょ',cha:'ちゃ',chi:'ち',chu:'ちゅ',cho:'ちょ',tsu:'つ',fu:'ふ',dzu:'づ',wi:'うぃ',we:'うぇ',who:'うぉ',la:'ぁ',li:'ぃ',lu:'ぅ',le:'ぇ',lo:'ぉ',lya:'ゃ',lyu:'ゅ',lyo:'ょ',lwa:'ゎ',ltu:'っ',xtsu:'っ',ltsu:'っ',
    vu:'ゔ',va:'ゔぁ',vi:'ゔぃ',ve:'ゔぇ',vo:'ゔぉ',twu:'とぅ',dwu:'どぅ',fyu:'ふゅ',thi:'てぃ',dhi:'でぃ',wha:'うぁ',je:'じぇ',che:'ちぇ',she:'しぇ',tsa:'つぁ',tsi:'つぃ',tse:'つぇ',tso:'つぉ',cya:'ちゃ',cyu:'ちゅ',cyo:'ちょ',
    '-':'ー','.':'。',',':'、','?':'？','!':'！'};
  const KEYS = Object.keys(BASE).sort((a, b) => b.length - a.length);
  const toHira = text => String(text || '').replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  const toKata = text => toHira(text).replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60));
  // "ohayou" -> "おはよう". Hepburn, kunrei and wapuro spellings all work; "nn"/"n'" give ん, a doubled consonant gives っ.
  // Text that is not romaji (kana, kanji) passes through unchanged.
  function toKana(text, options = {}) {
    const s = String(text || '').toLowerCase().replace(/[āâ]/g, 'aa').replace(/[īî]/g, 'ii').replace(/[ūû]/g, 'uu').replace(/[ēê]/g, 'ee').replace(/[ōô]/g, 'ou');
    let out = '', i = 0;
    while (i < s.length) {
      const rest = s.slice(i), two = rest.slice(0, 2);
      if (rest[0] === 'n') {
        if (rest[1] === "'") { out += 'ん'; i += 2; continue; }
        if (rest[1] === 'n') { out += 'ん'; i += /^nn[aiueoy]/.test(rest) ? 1 : 2; continue; }
        if (!/^n[aiueoy]/.test(rest)) { out += 'ん'; i += 1; continue; }
      }
      if (rest.startsWith('tch')) { out += 'っ'; i += 1; continue; }
      if (two.length === 2 && two[0] === two[1] && /[bcdfghjklmpqrstvwxyz]/.test(two[0])) { out += 'っ'; i += 1; continue; }
      const hit = KEYS.find(k => rest.startsWith(k));
      if (hit) { out += BASE[hit]; i += hit.length; continue; }
      out += rest[0]; i += 1;
    }
    return options.kata ? toKata(out) : out;
  }

  // "{漢字|かん|じ}" -> base 漢字 with one reading per character; "{今日|きょう}" -> one reading for the whole word.
  const MARK = /\{([^|{}]+)\|([^{}]+)\}/gu;
  function parse(text) {
    const parts = [], source = String(text || '');
    let last = 0;
    for (const m of source.matchAll(MARK)) {
      if (m.index > last) parts.push({text: source.slice(last, m.index)});
      const chars = [...m[1]], reads = m[2].split('|');
      if (reads.length === chars.length && chars.length > 1) chars.forEach((c, n) => parts.push({text: c, reading: reads[n]}));
      else parts.push({text: m[1], reading: reads.join('')});
      last = m.index + m[0].length;
    }
    if (last < source.length) parts.push({text: source.slice(last)});
    return parts;
  }
  const plain = text => parse(text).map(p => p.text).join('');
  const kana = text => parse(text).map(p => p.reading || p.text).join('');

  // options.levels: {kanji: JLPT number (5 = N5)}, options.target: learner's goal number; kanji at or easier than the goal are marked
  // data-known so the "only beyond my level" furigana mode can hide them. All-visible/off modes are CSS only (rt visibility).
  function ruby(text, options = {}) {
    const wrap = document.createElement('span');
    wrap.lang = 'ja'; wrap.className = 'ja-text';
    for (const part of parse(text)) {
      if (!part.reading) { wrap.append(document.createTextNode(part.text)); continue; }
      const node = document.createElement('ruby'), rt = document.createElement('rt'), rp1 = document.createElement('rp'), rp2 = document.createElement('rp');
      rp1.textContent = '('; rp2.textContent = ')'; rt.textContent = part.reading;
      const levels = options.levels && options.target ? [...part.text].filter(c => KANJI.test(c)).map(c => options.levels[c]) : [];
      if (levels.length && levels.every(n => n != null && n >= options.target)) node.dataset.known = '1';
      node.append(document.createTextNode(part.text), rp1, rt, rp2); wrap.append(node);
    }
    return wrap;
  }
  // Like ruby(), but 「target」 pieces (vocabulary mondai) are underlined, brackets kept; options.underline switches that on.
  function rich(text, options = {}) {
    const wrap = document.createElement('span');
    wrap.lang = 'ja'; wrap.className = 'ja-text';
    for (const piece of String(text || '').split(/(「[^」]*」)/u)) {
      if (!piece) continue;
      const nodes = [...ruby(piece, options).childNodes];
      if (options.underline && piece.startsWith('「')) { const u = document.createElement('u'); u.className = 'ja-target'; u.append(...nodes); wrap.append(u); } else wrap.append(...nodes);
    }
    return wrap;
  }
  // mode: 'all' | 'over' (only kanji beyond the target level) | 'off'. rt keeps its space, so lines do not jump when it changes.
  const MODES = ['all', 'over', 'off'];
  const setFurigana = (container, mode) => { if (container) container.dataset.furigana = MODES.includes(mode) ? mode : 'all'; };
  const nextFurigana = mode => MODES[(MODES.indexOf(mode) + 1) % MODES.length] || 'all';

  const markLang = scope => cjk.markLang(scope, JA, 'ja', '[lang^="ja"]');
  const watch = cjk.watcher(markLang, () => document.body.dataset.lang === 'ja');

  // Splits on 。！？; chunks are at most `max` characters. Commas stay inside a chunk to keep the intonation.
  const chunks = (text, max = 100) => cjk.chunks(plain(text), max, '。！？!?');
  // JLPT level as a number (5 = N5). Beginners get a slower voice.
  const rateFor = level => level >= 5 ? .85 : level === 4 ? .9 : 1;

  // Browser voices: ja / ja-JP only.
  const voices = () => (window.speechSynthesis?.getVoices?.() || []).filter(v => /^ja([-_]JP)?$/i.test(v.lang));
  const hasVoice = () => voices().length > 0;
  const FEMALE = /nanami|haruka|ayumi|kyoko|female|sayaka|mizuki/i, MALE = /keita|ichiro|otoya|ichirou|male|takumi/i;
  const voiceFor = (map, line, list) => cjk.voiceFor(map, line, list, FEMALE, MALE);

  // Local Supertonic-3 (server side, JA_LOCAL_TTS): used only when /api/speech/status says langs.ja === true.
  let serverStatus = null, current = null;
  const serverJa = () => serverStatus ||= fetch('/api/speech/status', {credentials: 'same-origin'}).then(r => r.ok ? r.json() : null).then(s => s?.langs?.ja === true, () => false);
  function serverVoice(map, line) {
    const key = line.speaker || '';
    if (!map.has(key)) {
      const kind = line.gender === 'male' ? 'M' : 'F', used = [...map.values()].filter(v => v[0] === kind).length;
      map.set(key, `${kind}${used % 5 + 1}`);
    }
    return map.get(key);
  }
  // Kana for the server (JA_TTS_INPUT=kana): an explicit reading, else the furigana marks of the line (audio_script keeps them in
  // `furigana`, `text` is plain). Readings the server would refuse (「」, digits) fall back to the text instead of failing the line.
  const marked = s => /\{[^|{}]+\|[^{}]+\}/.test(String(s || ''));
  const reading = line => { const r = line.reading || [line.furigana, line.text].filter(marked).map(kana)[0] || ''; return /^[\u3041-\u30FF。、！？\s]+$/u.test(r) ? r : ''; };
  function stop() { current?.abort(); window.speechSynthesis?.cancel?.(); }

  const post = (body, signal) => fetch('/api/speech', {method: 'POST', credentials: 'same-origin', signal, headers: {'Content-Type': 'application/json', 'X-Exam-Request': '1'}, body: JSON.stringify(body)});
  const serverBody = (map, line) => ({text: plain(line.text).slice(0, 200), lang: 'ja', voice_id: serverVoice(map, line), gender: line.gender === 'female' ? 'female' : 'male', ...(reading(line) ? {reading: reading(line).slice(0, 200)} : {})});
  // Pre-load the model once per page and synthesise the first lines in the background so Play hits the server cache; errors/429 stay silent.
  let warmed = false;
  async function prefetch(lines, signal) {
    if (!await serverJa()) return;
    if (!warmed) { warmed = true; fetch('/api/speech/warm', {method: 'POST', credentials: 'same-origin', signal, headers: {'Content-Type': 'application/json', 'X-Exam-Request': '1'}, body: JSON.stringify({lang: 'ja'})}).catch(() => {}); }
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
  // Browser voice is the default; the server is used only after the listening gate switched it on.
  async function speak(lines, options = {}) {
    if (await serverJa() && !(options.isCancelled?.())) return speakServer(lines, options);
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
        const line = lines[index++], queue = chunks(line.reading || line.text);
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

  // True when a ja-JP browser voice or the local ja engine can speak; timed listening needs it before the one-time audio is claimed.
  const canSpeak = async () => (await ready()) || await serverJa();

  window.EnglishPathJa = {LANG, composing, onEnter, hasKanji, hasJa, looksLatin, toKana, toHira, toKata, parse, plain, kana, ruby, rich, setFurigana, nextFurigana, markLang, watch, chunks, rateFor, voices, hasVoice, ready, canSpeak, speak, prefetch, stop};
})();
