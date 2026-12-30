'use strict';
// Chinese (HSK) helpers shared by the shell and later waves: speech, ruby pinyin, IME guard, character counting.
(() => {
  const HAN = /\p{Script=Han}/u, HAN_ALL = /\p{Script=Han}/gu;
  const TONE_MARKS = {a:'āáǎàa',e:'ēéěèe',i:'īíǐìi',o:'ōóǒòo',u:'ūúǔùu',v:'ǖǘǚǜü'};
  const LANG = 'zh-CN';

  const cjk = globalThis.EnglishPathCjk, {composing, onEnter} = cjk;

  const countChars = text => (String(text || '').match(HAN_ALL) || []).length;
  const hasHan = text => HAN.test(String(text || ''));
  // Latin letters typed where Chinese is expected usually mean the IME is off.
  const looksLatin = text => { const s = String(text || '').trim(); return s.length >= 3 && !hasHan(s) && /^[\x00-\x7f]+$/.test(s); };

  // "ma3" -> "mǎ"; the mark goes on a/e, on the o of "ou", otherwise on the last vowel.
  function toneMark(syllable) {
    const m = /^([a-zü]+?)([1-5])$/i.exec(syllable.replace(/u:/gi, 'v').replace(/ü/gi, 'v'));
    if (!m) return syllable;
    const [, base, tone] = m, t = Number(tone), umlaut = s => s.replace(/v/g, 'ü').replace(/V/g, 'Ü');
    if (t === 5) return umlaut(base);
    // Case-insensitive so "NI3" or "Ai4" keep their tone instead of silently losing it.
    const low = base.toLowerCase();
    let at = low.search(/[ae]/);
    if (at < 0 && low.includes('ou')) at = low.indexOf('o');
    if (at < 0) for (let i = low.length - 1; i >= 0; i--) if (/[aeiouv]/.test(low[i])) { at = i; break; }
    if (at < 0) return umlaut(base);
    const mark = TONE_MARKS[low[at]][t - 1];
    return umlaut(base.slice(0, at) + (base[at] === low[at] ? mark : mark.toUpperCase()) + base.slice(at + 1));
  }
  const numberedToMarks = text => String(text || '').replace(/[a-züv:]+[1-5]/gi, toneMark);

  // pairs: [[hanzi, pinyin], ...] -> <ruby>. Characters without pinyin (punctuation) stay plain text.
  function ruby(pairs, options = {}) {
    const wrap = document.createElement('span');
    wrap.lang = LANG; wrap.className = 'zh-text';
    if (options.pinyin === false) wrap.dataset.pinyin = 'off';
    for (const [text, pinyin] of pairs) {
      if (!pinyin) { wrap.append(document.createTextNode(text)); continue; }
      const node = document.createElement('ruby'), rt = document.createElement('rt'), rp1 = document.createElement('rp'), rp2 = document.createElement('rp');
      rp1.textContent = '('; rp2.textContent = ')'; rt.textContent = numberedToMarks(pinyin);
      node.append(document.createTextNode(text), rp1, rt, rp2); wrap.append(node);
    }
    return wrap;
  }
  const setPinyin = (container, visible) => { if (container) container.dataset.pinyin = visible ? 'on' : 'off'; };

  // Marks Han-containing text with lang="zh-CN" so Windows does not pick Japanese glyph forms.
  const markLang = scope => cjk.markLang(scope, HAN, LANG, '[lang^="zh"]');
  const watch = cjk.watcher(markLang, () => document.body.dataset.lang === 'zh');

  // Splits on 。！？；，; chunks are at most `max` characters.
  const chunks = (text, max = 100) => cjk.chunks(text, max, '。！？；，!?;,');
  const rateFor = level => level <= 2 ? .85 : level <= 6 ? .95 : 1;

  // Browser voices: zh-CN / cmn-Hans first, zh-TW only when nothing else exists, never zh-HK (Cantonese).
  function voices() {
    const all = window.speechSynthesis?.getVoices?.() || [];
    const simplified = all.filter(v => /^(zh[-_]CN|zh[-_]Hans|cmn[-_]Hans)/i.test(v.lang) || /^zh$/i.test(v.lang));
    return simplified.length ? simplified : all.filter(v => /^zh[-_]TW/i.test(v.lang));
  }
  const hasVoice = () => voices().length > 0;
  const voiceFor = (map, line, list) => cjk.voiceFor(map, line, list, /xiaoxiao|xiaoyi|huihui|yaoyao|female|tingting|meijia|sinji/i, /yunxi|yunyang|yunjian|kangkang|male|zhiwei/i);

  const stop = () => window.speechSynthesis?.cancel?.();
  // lines: [{text, speaker?, gender?}]. Resolves {ok:false, reason:'no-voice'|'unsupported'} so callers can show the transcript.
  async function speak(lines, options = {}) {
    const {rate = .95, onLine = () => {}, isCancelled = () => false} = options;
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
  // Voices load asynchronously in Chrome; wait briefly so hasVoice() is meaningful right after load.
  const ready = () => new Promise(resolve => {
    if (!window.speechSynthesis || voices().length) return resolve(hasVoice());
    const done = () => resolve(hasVoice());
    window.speechSynthesis.addEventListener?.('voiceschanged', done, {once: true}); setTimeout(done, 1000);
  });

  // Timed listening checks for a zh-CN browser voice before the one-time audio is claimed.
  const canSpeak = ready;

  window.EnglishPathZh = {LANG, composing, onEnter, countChars, hasHan, looksLatin, toneMark, numberedToMarks, ruby, setPinyin, markLang, watch, chunks, rateFor, voices, hasVoice, ready, canSpeak, speak, stop};
})();
