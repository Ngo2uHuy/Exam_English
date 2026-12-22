'use strict';
// Helpers shared by the Chinese and Japanese shells: IME-safe Enter, sentence chunking, lang marking, voice picking.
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
  window.EnglishPathCjk = {composing, onEnter, chunks, markLang, watcher, voiceFor, playServerLine};
})();
