'use strict';
// Korean (TOPIK) shell helpers. K0 skeleton: lang marking and speech; the Hangul table, 두벌식 keyboard,
// romaja preview, pronunciation steps and drills (KOREAN_PLAN.md K1E) fill in the remaining members.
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

  window.EnglishPathKo = {LANG, composing: cjk.composing, onEnter: cjk.onEnter, hasHangul, markLang, watch, chunks, rateFor, voices, hasVoice, ready, canSpeak, speak, prefetch, stop};
})();
