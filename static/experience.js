// Local-only learning companion, procedural sound and account-scoped preferences.
(function(root,factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EnglishPathExperience = factory();
})(typeof globalThis === 'object' ? globalThis : this,function() {
  'use strict';
  const defaults = Object.freeze({mascot:true,music:false,sfx:false,haptics:false,focus:false,musicVolume:.15,sfxVolume:.3,focusVolume:.12,reducedMotion:false});
  function preferences(value) {
    const result = {...defaults};
    if (!value || typeof value !== 'object') return result;
    for (const key of ['mascot','music','sfx','haptics','focus','reducedMotion']) if (typeof value[key] === 'boolean') result[key] = value[key];
    if (result.focus) result.music = false;
    for (const key of ['musicVolume','sfxVolume','focusVolume']) if (typeof value[key] === 'number' && Number.isFinite(value[key])) result[key] = Math.max(0,Math.min(1,value[key]));
    return result;
  }
  function readPreferences(storage,userId) {
    try { return preferences(JSON.parse(storage?.getItem(`english-path.experience.${userId}`) || 'null')); }
    catch { return {...defaults}; }
  }
  // Learner's calendar day; toISOString() would switch days at UTC midnight (07:00 in Vietnam).
  const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

  // Brown noise = integrated white noise with a leak. The head is crossfaded with `fade` extra samples so the loop point has no click.
  function brownNoise(length,fade = 0,random = Math.random) {
    const raw = new Float32Array(length + fade);let last = 0;
    for (let i = 0; i < raw.length; i++) { last = (last + .02 * (random() * 2 - 1)) / 1.02; raw[i] = last * 3.5; }
    const out = raw.slice(0,length);
    for (let i = 0; i < fade; i++) { const w = i / fade; out[i] = raw[length + i] * (1 - w) + raw[i] * w; }
    let peak = 0;for (const v of out) peak = Math.max(peak,Math.abs(v));
    if (peak > 0) for (let i = 0; i < length; i++) out[i] *= .9 / peak;
    return out;
  }

  function createSound(options = {}) {
    const Context = options.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext;
    const timers = options.timers || globalThis;
    const report = options.onStatus || (() => {});
    let prefs = preferences(options.preferences), context, musicBus, effectBus, focusBus, noise = null, focusVoice = null, loop = null, chord = 0;
    let unlocked = false, disposed = false, unavailable = false;
    const music = new Set(), effects = new Set(), holds = new Map(), blocked = new Set(), seen = new Set();
    const busy = () => holds.size > 0 || blocked.size > 0;
    function cancel(group) { for (const voice of [...group]) voice.cancel(); }
    function stopMusic() { if (loop !== null) timers.clearInterval(loop); loop = null; cancel(music); }
    function stopFocus(fade = true) { focusVoice?.stop(fade); }
    function fail(error) {
      unavailable = true; stopMusic(); stopFocus(false); cancel(effects);
      report('Không phát được âm thanh nền/hiệu ứng. Bạn vẫn có thể học với chế độ im lặng.');
      (options.logger || console).warn('Learning sound unavailable',error);
    }
    function tone(frequency,at,duration,group,bus,ambient = false,level = .12) {
      const oscillator = context.createOscillator(), gain = context.createGain();
      let ended = false;
      function finish() {
        if (ended) return; ended = true;
        oscillator.disconnect(); gain.disconnect(); group.delete(voice);
      }
      const voice = {cancel() {
        if (ended) return;
        gain.gain.cancelScheduledValues(context.currentTime); gain.gain.setValueAtTime(0,context.currentTime);
        try { oscillator.stop(context.currentTime); } catch (error) { if (error.name !== 'InvalidStateError') (options.logger || console).warn('Sound cleanup failed',error); }
        finish();
      }};
      oscillator.type = ambient ? 'sine' : 'triangle'; oscillator.frequency.setValueAtTime(frequency,at);
      gain.gain.setValueAtTime(0,at);
      gain.gain.linearRampToValueAtTime(ambient ? .035 : level,at+(ambient ? .7 : .015));
      gain.gain.exponentialRampToValueAtTime(.0001,at+duration);
      oscillator.connect(gain); gain.connect(bus); group.add(voice);
      oscillator.onended = finish; oscillator.start(at); oscillator.stop(at+duration);
    }
    function playChord() {
      const progression = [[174.61,220,261.63],[164.81,196,246.94],[146.83,174.61,220],[196,246.94,293.66]];
      try { for (const note of progression[chord++ % progression.length]) tone(note,context.currentTime+.03,6.4,music,musicBus,true); }
      catch (error) { fail(error); }
    }
    function startFocus() {
      try {
        if (!noise) { const length = Math.round(context.sampleRate * 12), fade = Math.round(context.sampleRate * 1.5);noise = context.createBuffer(1,length,context.sampleRate);noise.getChannelData(0).set(brownNoise(length,fade)); }
        const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain(), now = context.currentTime;
        let ended = false;
        function finish() { if (ended) return; ended = true; if (focusVoice === voice) focusVoice = null; source.disconnect(); filter.disconnect(); gain.disconnect(); }
        const voice = {stop(fade) {
          if (ended || voice.stopping) return; voice.stopping = true; if (focusVoice === voice) focusVoice = null;
          try {
            gain.gain.cancelScheduledValues(context.currentTime);
            if (fade) { gain.gain.setValueAtTime(gain.gain.value,context.currentTime); gain.gain.linearRampToValueAtTime(0,context.currentTime + .8); source.stop(context.currentTime + .8); }
            else { gain.gain.setValueAtTime(0,context.currentTime); source.stop(context.currentTime); finish(); }
          } catch (error) { if (error.name !== 'InvalidStateError') (options.logger || console).warn('Sound cleanup failed',error); finish(); }
        }};
        source.buffer = noise; source.loop = true; filter.type = 'lowpass'; filter.frequency.setValueAtTime(700,now);
        gain.gain.setValueAtTime(0,now); gain.gain.linearRampToValueAtTime(.5,now + 1.5);
        source.connect(filter); filter.connect(gain); gain.connect(focusBus); source.onended = finish; source.start(now); focusVoice = voice;
      } catch (error) { fail(error); }
    }
    function sync() {
      if (disposed || busy() || unavailable || !prefs.focus || !unlocked || context?.state !== 'running') stopFocus(!disposed);
      else if (!focusVoice) startFocus();
      if (disposed || busy() || unavailable || !prefs.music || prefs.focus || !unlocked || context?.state !== 'running') stopMusic();
      else if (loop === null) { playChord(); if (!unavailable) loop = timers.setInterval(playChord,6000); }
      if (disposed || busy() || !prefs.sfx) cancel(effects);
    }
    async function unlock() {
      if (disposed) return false;
      unlocked = true;
      if (!prefs.music && !prefs.sfx && !prefs.focus) return true;
      try {
        if (!Context) throw new Error('Web Audio API is not available');
        if (!context) {
          context = new Context(); musicBus = context.createGain(); effectBus = context.createGain(); focusBus = context.createGain();
          musicBus.connect(context.destination); effectBus.connect(context.destination); focusBus.connect(context.destination);
          focusBus.gain.setValueAtTime(prefs.focusVolume,context.currentTime);
          musicBus.gain.setValueAtTime(prefs.musicVolume,context.currentTime);
          effectBus.gain.setValueAtTime(prefs.sfxVolume,context.currentTime);
        }
        if (context.state === 'suspended') await context.resume();
        if (disposed) return false;
        unavailable = context.state !== 'running';
        if (unavailable) report('Trình duyệt chưa cho phát âm thanh. Bấm Thử hiệu ứng sau khi bật âm.');
        else report('');
        sync(); return !unavailable;
      } catch (error) { fail(error); return false; }
    }
    function configure(value) {
      prefs = preferences(value);
      if (context) {
        musicBus.gain.setValueAtTime(prefs.musicVolume,context.currentTime);
        effectBus.gain.setValueAtTime(prefs.sfxVolume,context.currentTime);
        focusBus.gain.setValueAtTime(prefs.focusVolume,context.currentTime);
      }
      sync();
    }
    function hold(reason) {
      const token = Symbol(reason); holds.set(token,reason); sync();
      return () => { if (holds.delete(token)) sync(); };
    }
    function setBlocked(reason,value) { if (value) blocked.add(reason); else blocked.delete(reason); sync(); }
    // ui patterns are tiny and quiet so they never replace a grading sound that is already playing.
    const patterns = {
      correct:{notes:[659.25,880],step:.12,dur:.2},retry:{notes:[329.63,293.66],step:.12,dur:.2,level:.09},
      complete:{notes:[523.25,659.25,783.99],step:.12,dur:.2},goal:{notes:[523.25,659.25,783.99,1046.5],step:.12,dur:.2},
      levelup:{notes:[392,523.25,659.25,783.99,1046.5],step:.09,dur:.22},
      click:{notes:[620],step:0,dur:.05,level:.045,ui:true},select:{notes:[500,700],step:.045,dur:.06,level:.05,ui:true},
      flip:{notes:[330,495],step:.05,dur:.08,level:.055,ui:true},tick:{notes:[1000],step:0,dur:.04,level:.04,ui:true}
    };
    function effect(kind,key,options = {}) {
      if (disposed || busy() || unavailable || !prefs.sfx || !unlocked || context?.state !== 'running' || (key && seen.has(key))) return false;
      // Combo rises about two semitones per answer in the chain, capped so it never turns shrill.
      const ratio = 2 ** ((Math.max(3,Math.min(12,Number(options.level) || 3)) - 3) / 6);
      const pattern = kind === 'combo' ? {notes:[659.25,783.99,987.77].map(f => Math.min(2400,f * ratio)),step:.07,dur:.16} : patterns[kind];
      if (!pattern || (pattern.ui && effects.size > 8)) return false;
      if (key) { seen.add(key); if (seen.size > 200) seen.delete(seen.values().next().value); }
      if (!pattern.ui) cancel(effects);
      try { pattern.notes.forEach((note,i) => tone(note,context.currentTime+.01+i*pattern.step,pattern.dur,effects,effectBus,false,pattern.level)); return true; }
      catch (error) { fail(error); return false; }
    }
    function dispose() {
      if (disposed) return; disposed = true; stopMusic(); stopFocus(false); cancel(effects); holds.clear(); blocked.clear();
      if (context && context.state !== 'closed') Promise.resolve(context.close()).catch(error => (options.logger || console).warn('Sound context cleanup failed',error));
    }
    return {unlock,configure,hold,setBlocked,effect,dispose,state:() => ({unlocked,unavailable,musicPlaying:loop!==null,focusPlaying:focusVoice!==null,musicNodes:music.size,effectNodes:effects.size,blocked:[...blocked,...holds.values()],contextState:context?.state || null})};
  }

  // Small state machine for Pip: `state` is the persistent mood, `act` a one-shot gesture that replays on every event.
  const MOODS = ['idle','hello','thinking','cheer','encourage','complete','sleepy'];
  const EVENTS = {greet:'hello',think:'thinking',correct:'cheer',wrong:'encourage',complete:'complete',goal:'complete',calm:'idle'};
  const ACTS = {hello:'wave',cheer:'hop',encourage:'nod',complete:'dance'};
  function createMascot(options = {}) {
    const timers = options.timers || globalThis, sleepMs = options.sleepMs ?? 90000, actMs = options.actMs ?? 700;
    let state = 'idle', act = '', resume = 'idle', sleepTimer = null, actTimer = null, stopped = false;
    const emit = () => options.onChange?.({state,act});
    function arm() {
      if (sleepTimer !== null) timers.clearTimeout(sleepTimer);
      sleepTimer = stopped || !sleepMs ? null : timers.setTimeout(() => { sleepTimer = null; send('sleep'); },sleepMs);
    }
    function enter(next) {
      state = next; act = ACTS[next] || '';
      if (actTimer !== null) timers.clearTimeout(actTimer);
      actTimer = act ? timers.setTimeout(() => { actTimer = null; act = ''; emit(); },actMs) : null;
      emit(); arm();
    }
    function send(event) {
      if (stopped) return state;
      if (event === 'sleep') { if (state !== 'sleepy') { resume = state; state = 'sleepy'; act = ''; emit(); } return state; }
      if (event === 'interact') { if (state === 'sleepy') enter(resume); else arm(); return state; }
      const next = EVENTS[event] || (MOODS.includes(event) && event !== 'sleepy' ? event : null);
      if (next) enter(next);
      return state;
    }
    function dispose() {
      stopped = true;
      for (const handle of [sleepTimer,actTimer]) if (handle !== null) timers.clearTimeout(handle);
      sleepTimer = actTimer = null;
    }
    return {send,dispose,state:() => ({state,act})};
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function shaper(doc) {
    return (tag,attributes,parent) => { const node = doc.createElementNS(SVG_NS,tag);for(const [key,value]of Object.entries(attributes))node.setAttribute(key,value);parent?.append(node);return node; };
  }
  function companionSvg(doc) {
    const shape = shaper(doc);
    const svg=shape('svg',{viewBox:'0 0 180 180','aria-hidden':'true',focusable:'false'});
    shape('ellipse',{cx:90,cy:161,rx:52,ry:8,fill:'#dce7da'},svg);
    const bird=shape('g',{class:'companion-bird'},svg);
    shape('path',{d:'M64 143 58 157 79 154M105 148 105 158 123 157',fill:'#dc9d52',stroke:'#314c43','stroke-width':4,'stroke-linejoin':'round'},bird);
    shape('path',{d:'M42 100C30 59 57 28 94 30c40 1 57 32 47 76-4 29-22 45-50 45-29 0-47-19-49-51Z',fill:'#f4e7bd',stroke:'#314c43','stroke-width':4},bird);
    shape('path',{d:'M74 33Q74 12 90 18L93 31Q103 12 115 27L101 35',fill:'#77a99a',stroke:'#314c43','stroke-width':4,'stroke-linejoin':'round'},bird);
    shape('ellipse',{cx:68,cy:77,rx:16,ry:19,fill:'#fffdf4'},bird);
    shape('ellipse',{cx:111,cy:77,rx:16,ry:19,fill:'#fffdf4'},bird);
    const eyes=shape('g',{class:'companion-eyes'},bird);
    const open=shape('g',{class:'eye-open',fill:'#243e38'},eyes);
    shape('circle',{cx:72,cy:78,r:6},open);shape('circle',{cx:107,cy:78,r:6},open);
    const arcs={fill:'none',stroke:'#243e38','stroke-width':4,'stroke-linecap':'round'};
    const happy=shape('g',{class:'eye-happy'},eyes);
    shape('path',{d:'M60 82q9-13 18 0M97 82q9-13 18 0',...arcs},happy);
    const sleep=shape('g',{class:'eye-sleep'},eyes);
    shape('path',{d:'M60 79q9 8 18 0M97 79q9 8 18 0',...arcs},sleep);
    const brows=shape('g',{class:'eye-brows'},eyes);
    shape('path',{d:'M58 62l17-5M121 62l-17-5',...arcs,'stroke-width':3},brows);
    shape('path',{class:'companion-beak',d:'m82 91 9 12 10-12Z',fill:'#db9852',stroke:'#314c43','stroke-width':3,'stroke-linejoin':'round'},bird);
    shape('ellipse',{cx:57,cy:100,rx:9,ry:5,fill:'#e3a391',opacity:'.6'},bird);
    shape('ellipse',{cx:124,cy:100,rx:9,ry:5,fill:'#e3a391',opacity:'.6'},bird);
    shape('path',{d:'M51 113Q72 105 91 119q19-14 39-6l-3 30q-19-4-36 4-18-8-37-4Z',fill:'#628e7b',stroke:'#314c43','stroke-width':4,'stroke-linejoin':'round'},bird);
    shape('path',{d:'M91 119v28M64 123l16 5M102 128l16-5',fill:'none',stroke:'#dce9d9','stroke-width':3,'stroke-linecap':'round'},bird);
    shape('path',{class:'companion-wing',d:'M132 94q27-17 29 2-4 22-28 26',fill:'#77a99a',stroke:'#314c43','stroke-width':4,'stroke-linecap':'round'},bird);
    const stars=shape('g',{class:'companion-stars',fill:'#d8a54c'},svg);
    for(const [x,y,s]of [[28,44,8],[151,35,10],[158,132,7]])shape('path',{d:`M${x} ${y-s}l${s/3} ${s*2/3} ${s*2/3} ${s/3}-${s*2/3} ${s/3}-${s/3} ${s*2/3}-${s/3}-${s*2/3}-${s*2/3}-${s/3} ${s*2/3}-${s/3}Z`},stars);
    const think=shape('g',{class:'companion-think',fill:'#fffdf4',stroke:'#314c43','stroke-width':2},svg);
    shape('circle',{cx:140,cy:48,r:4},think);shape('circle',{cx:150,cy:36,r:6},think);shape('ellipse',{cx:164,cy:20,rx:13,ry:9},think);
    const dots=shape('g',{fill:'#314c43'},think);for(const x of [158,164,170])shape('circle',{cx:x,cy:20,r:1.8,stroke:'none'},dots);
    shape('path',{class:'companion-heart',d:'M150 38c-8-9-18 2-8 11l8 7 8-7c10-9 0-20-8-11Z',fill:'#e08a7b',stroke:'#314c43','stroke-width':2.5,'stroke-linejoin':'round'},svg);
    const zzz=shape('g',{class:'companion-zzz',fill:'#4f7468','font-weight':700,'font-family':'sans-serif'},svg);
    for(const [x,y,size]of [[136,48,16],[152,32,20],[170,14,24]]){const t=shape('text',{x,y,'font-size':size},zzz);t.textContent='z';}
    return svg;
  }

  // Original supporting guides, one per skill: bunny listens, fox speaks, turtle reads/writes.
  const GUIDES = {
    listen:{name:'Thỏ Tai',role:'hướng dẫn Nghe'},
    speak:{name:'Cáo Nói',role:'hướng dẫn Nói'},
    read:{name:'Rùa Chữ',role:'hướng dẫn Đọc và Viết'}
  };
  const GUIDE_PAGES = {youtube:'listen',speaking:'speak',practice:'read',study:'read',topics:'read',writing:'read',lessons:'read',vocab:'read'};
  function guideSvg(doc,kind) {
    const shape = shaper(doc), ink = '#314c43';
    const svg = shape('svg',{viewBox:'0 0 100 100','aria-hidden':'true',focusable:'false',class:`guide-art guide-${kind}`});
    shape('ellipse',{cx:50,cy:92,rx:28,ry:5,fill:'#dce7da'},svg);
    const body = shape('g',{class:'guide-body'},svg), line = {stroke:ink,'stroke-width':3,'stroke-linejoin':'round','stroke-linecap':'round'};
    const eyes = (y,spread = 11) => { const g = shape('g',{fill:'#243e38',class:'guide-eyes'},body);shape('circle',{cx:50-spread,cy:y,r:3},g);shape('circle',{cx:50+spread,cy:y,r:3},g); };
    if (kind === 'listen') {
      shape('path',{d:'M34 46C26 20 30 8 38 9c8 1 10 20 8 36ZM66 46c8-26 4-38-4-37-8 1-10 20-8 36Z',fill:'#e8d9ea',...line},body);
      shape('ellipse',{cx:50,cy:66,rx:28,ry:24,fill:'#f4efe6',...line},body);eyes(62);
      shape('path',{d:'M46 72h8l-4 5Z',fill:'#e3a391',...line,'stroke-width':2},body);
      shape('path',{d:'M21 62Q20 36 50 36t29 26',fill:'none',stroke:'#628e7b','stroke-width':5,'stroke-linecap':'round'},body);
      shape('rect',{x:16,y:56,width:9,height:16,rx:4,fill:'#77a99a',...line},body);shape('rect',{x:75,y:56,width:9,height:16,rx:4,fill:'#77a99a',...line},body);
    } else if (kind === 'speak') {
      shape('path',{d:'M26 52 22 22l22 14ZM74 52l4-30-22 14Z',fill:'#e6a15e',...line},body);
      shape('ellipse',{cx:50,cy:62,rx:30,ry:26,fill:'#eeb070',...line},body);
      shape('path',{d:'M26 68Q50 58 74 68Q62 90 50 88T26 68Z',fill:'#fffdf4',...line,'stroke-width':2},body);eyes(58,12);
      shape('path',{d:'M45 70h10l-5 6Z',fill:ink,...line,'stroke-width':2},body);
      const bubble = shape('g',{class:'guide-bubble'},svg);
      shape('path',{d:'M66 12h26a5 5 0 0 1 5 5v13a5 5 0 0 1-5 5H80l-8 8v-8h-6a5 5 0 0 1-5-5V17a5 5 0 0 1 5-5Z',fill:'#fffdf4',...line,'stroke-width':2.4},bubble);
      shape('path',{d:'M70 24h4M78 20v8M84 22v4M90 24h2',fill:'none',stroke:'#628e7b','stroke-width':2.4,'stroke-linecap':'round'},bubble);
    } else {
      shape('path',{d:'M18 66Q18 30 50 30t32 36Q66 76 50 76T18 66Z',fill:'#7fae8a',...line},body);
      shape('path',{d:'M34 40l6 12-6 12M50 34v34M66 40l-6 12 6 12',fill:'none',stroke:'#4f7468','stroke-width':2.4,'stroke-linecap':'round'},body);
      shape('ellipse',{cx:50,cy:78,rx:30,ry:8,fill:'#a6cc9d',...line},body);
      const head = shape('g',{class:'guide-head'},body);
      shape('circle',{cx:50,cy:25,r:14,fill:'#a6cc9d',...line},head);shape('circle',{cx:44,cy:23,r:2.4,fill:'#243e38'},head);shape('circle',{cx:56,cy:23,r:2.4,fill:'#243e38'},head);
      shape('path',{d:'M46 30q4 3 8 0',fill:'none',...line,'stroke-width':2},head);
      shape('path',{d:'M32 62h36v20H32ZM50 62v20',fill:'#fffdf4',...line,'stroke-width':2.4},svg);
      shape('path',{d:'M72 54l10 10-4 8-8-2Z',fill:'#e6c35c',...line,'stroke-width':2.4},svg);
    }
    return svg;
  }

  function create(options = {}) {
    const win=options.window || globalThis,doc=options.document || win.document;
    let storage=options.storage;
    if (!('storage' in options)) { try { storage=win.localStorage; } catch { storage=null; } }
    const userId=String(options.userId),key=`english-path.experience.${userId}`,rewardKey=`${key}.rewards`;
    let prefs=readPreferences(storage,userId),panel=null,statusNode=null,mountRoot=null,checks={},ranges={},testButton=null;
    let ambientRadios={},mascotShown=false,audioStatus='',storageStatus='',exam=false,disposed=false,combo=0,lastTick=-1,lastInteract=0,confetti=null,toastNode=null,toastText='';
    const systemMotion=win.matchMedia?.('(prefers-reduced-motion: reduce)');
    const playback=new Map(),seen=new Set(),animationTimers=new Set(),counters=new Map();
    const node=(tag,text,className) => {const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
    const sound=createSound({AudioContext:options.AudioContext || win.AudioContext || win.webkitAudioContext,preferences:prefs,onStatus(message){audioStatus=message;refresh();}});
    const reduced=() => prefs.reducedMotion || !!systemMotion?.matches;
    const timer=(fn,ms) => {const id=win.setTimeout(()=>{animationTimers.delete(id);fn();},ms);animationTimers.add(id);return id;};
    const mascot=createMascot({timers:{setTimeout:(fn,ms)=>win.setTimeout(fn,ms),clearTimeout:id=>win.clearTimeout(id)},onChange:paint});
    function paint({state,act}) {
      if(!panel)return;
      panel.dataset.state=state;
      panel.removeAttribute('data-act');
      if(act){void panel.offsetWidth;panel.dataset.act=act;}
      const message=panel.querySelector('.companion-message');
      if(state==='sleepy'){if(message.textContent!==sleepMessage){lastMessage=message.textContent;message.textContent=sleepMessage;}}
      else if(message.textContent===sleepMessage)message.textContent=lastMessage;
    }
    let lastMessage='';const sleepMessage='Zzz… Mình nghỉ một chút. Bấm vào bất cứ đâu khi bạn quay lại nhé.';
    function refresh() {
      if (disposed) return;
      doc.documentElement.dataset.experienceMotion=reduced()?'reduced':'full';
      if(panel)panel.hidden=!prefs.mascot || exam || !mascotShown;
      for(const [value,input]of Object.entries(ambientRadios))input.checked=value===(prefs.focus?'brown':prefs.music?'music':'off');
      if(ranges.focusVolume)ranges.focusVolume.row.hidden=!prefs.focus;
      if(ranges.musicVolume)ranges.musicVolume.row.hidden=!prefs.music;
      for(const [name,input]of Object.entries(checks)){input.checked=name==='reducedMotion'?reduced():prefs[name];input.disabled=name==='reducedMotion'&&!!systemMotion?.matches;}
      for(const [name,row]of Object.entries(ranges)){row.input.value=String(Math.round(prefs[name]*100));row.output.textContent=`${Math.round(prefs[name]*100)}%`;}
      const state=sound.state();
      if(testButton)testButton.disabled=!prefs.sfx || state.blocked.length>0;
      if(statusNode){const message=storageStatus||audioStatus||(state.blocked.length?'Âm nền và hiệu ứng đang tạm dừng để ưu tiên bài nghe, ghi âm hoặc chế độ thi.':(prefs.music||prefs.sfx||prefs.focus)&&!state.unlocked?'Âm thanh sẽ bắt đầu sau khi bạn tương tác với trang.':'Bạn có thể tắt riêng âm nền, hiệu ứng, rung và chuyển động.');if(statusNode.textContent!==message)statusNode.textContent=message;}
    }
    function save() {
      try {if(!storage)throw new Error('Storage unavailable');storage.setItem(key,JSON.stringify(prefs));storageStatus='';}
      catch {storageStatus='Chưa lưu được tùy chọn trên thiết bị; lựa chọn hiện tại vẫn dùng trong phiên này.';}
      sound.configure(prefs);if(reduced())clearEffects();refresh();
    }
    function gesture(event) {
      const state=sound.state();
      if(event.isTrusted && (!state.unlocked || ((prefs.music||prefs.sfx||prefs.focus)&&state.contextState!=='running')))void sound.unlock();
      const now=Date.now();if(event.isTrusted&&now-lastInteract>1000){lastInteract=now;mascot.send('interact');}
    }
    // Buttons that start speech or recording stay silent: their own audio must not be preceded by a UI blip.
    const quietName=/nghe|ghi âm|dừng ghi|phát/i;
    function uiClick(event) {
      if(!event.isTrusted||exam)return;
      const target=event.target?.closest?.('button,summary,input[type=radio],input[type=checkbox],[role=button]');
      if(!target||target.disabled||quietName.test(target.textContent||target.getAttribute('aria-label')||''))return;
      sound.effect(target.matches('input')?'select':'click');
    }
    function visibility() {sound.setBlocked('hidden',doc.hidden);refresh();}
    function motionChange() {if(reduced())clearEffects();refresh();}
    function hold(reason) {const release=sound.hold(reason);refresh();return()=>{release();refresh();};}
    const pauseTypes=['pause','ended','emptied','error'];
    function onPlay(event) {
      if(event.target?.tagName!=='AUDIO' || playback.has(event.target))return;
      playback.set(event.target,hold('playback'));
      // Navigation detaches the player before its async pause event fires; detached elements no longer reach the document listener.
      for(const type of pauseTypes)event.target.addEventListener(type,onPause);
    }
    function onPause(event) {const release=playback.get(event.target);if(release){playback.delete(event.target);for(const type of pauseTypes)event.target.removeEventListener(type,onPause);release();}}
    doc.addEventListener('pointerdown',gesture,true);doc.addEventListener('keydown',gesture,true);doc.addEventListener('click',uiClick,true);
    doc.addEventListener('visibilitychange',visibility);
    doc.addEventListener('play',onPlay,true);
    for(const type of ['pause','ended','emptied','error'])doc.addEventListener(type,onPause,true);
    systemMotion?.addEventListener?.('change',motionChange);visibility();

    function setState(state,message) {
      if(!panel || exam)return;
      if(message!==undefined){panel.querySelector('.companion-message').textContent=message;lastMessage=message;}
      mascot.send({hello:'greet',thinking:'think',cheer:'correct',encourage:'wrong',complete:'complete'}[state] || 'calm');
    }
    function clearEffects() {
      confetti?.remove();confetti=null;toastNode?.remove();toastNode=null;
      for(const [target,entry] of counters){win.cancelAnimationFrame?.(entry.raf);target.textContent=entry.text;}counters.clear();
    }
    // Settings are mounted separately (goals & settings page); the mascot only appears on home/onboarding and result screens.
    function mountSettings(target) {
      checks={};ranges={};ambientRadios={};
      const settings=node('section',undefined,'card experience-settings'),summary=node('h2','Trải nghiệm học');
      const body=node('div',undefined,'experience-options');settings.append(summary,body);
      function checkbox(name,label) {
        const row=node('label',undefined,'experience-choice'),input=node('input');input.type='checkbox';checks[name]=input;
        input.addEventListener('change',async()=>{prefs={...prefs,[name]:input.checked};save();await sound.unlock();refresh();});row.append(input,node('span',label));body.append(row);
      }
      checkbox('mascot','Hiện nhân vật đồng hành');
      // One ambient bed at a time: off, soft music (music) or brown noise (focus).
      const ambient=node('fieldset',undefined,'experience-ambient'),legend=node('legend','Âm nền');ambient.append(legend);
      for(const [value,label] of [['off','Tắt'],['music','Nhạc nhẹ'],['brown','Brown noise']]){
        const row=node('label',undefined,'experience-choice'),input=node('input');input.type='radio';input.name='ambient';input.value=value;ambientRadios[value]=input;
        input.addEventListener('change',async()=>{if(!input.checked)return;prefs={...prefs,music:value==='music',focus:value==='brown'};save();await sound.unlock();refresh();});row.append(input,node('span',label));ambient.append(row);
      }
      body.append(ambient);
      checkbox('sfx','Hiệu ứng âm thanh');checkbox('haptics','Rung nhẹ trên thiết bị');checkbox('reducedMotion','Giảm chuyển động');
      function volume(name,label) {
        const row=node('label',undefined,'experience-volume'),input=node('input'),output=node('output');input.type='range';input.min='0';input.max='100';input.step='1';input.setAttribute('aria-label',label);ranges[name]={input,output,row};
        input.addEventListener('input',()=>{prefs={...prefs,[name]:Number(input.value)/100};save();});row.append(node('span',label),input,output);body.append(row);
      }
      volume('focusVolume','Âm lượng brown noise');volume('musicVolume','Âm lượng nhạc nhẹ');volume('sfxVolume','Âm lượng hiệu ứng');
      testButton=node('button','Thử hiệu ứng','btn secondary');testButton.type='button';
      testButton.addEventListener('click',async()=>{if(await sound.unlock())sound.effect('correct');refresh();});
      statusNode=node('p',undefined,'footnote');statusNode.setAttribute('role','status');
      body.append(testButton,statusNode);
      target.append(settings);refresh();
    }
    function mount(target,context={}) {
      mountRoot=target;exam=!!context.exam;checks={};ranges={};ambientRadios={};testButton=null;statusNode=null;target.replaceChildren();
      mascotShown=context.page==='dashboard'||context.page==='profile';
      sound.setBlocked('exam',exam);
      panel=node('aside',undefined,'companion');panel.setAttribute('aria-label','Nhân vật đồng hành Pip');
      const art=node('div',undefined,'companion-art');art.append(companionSvg(doc));
      const copy=node('div'),name=node('p','Pip · bạn đồng hành','eyebrow'),message=node('p',undefined,'companion-message');copy.append(name,message);panel.append(art,copy);
      const guide=GUIDES[GUIDE_PAGES[context.page]];
      if(guide){const figure=node('div',undefined,'companion-guide');figure.append(guideSvg(doc,GUIDE_PAGES[context.page]),node('small',`${guide.name} · ${guide.role}`));panel.append(figure);}
      target.append(panel);
      lastMessage='';combo=0;
      const hello=context.page==='profile'?'Chọn mục tiêu vừa sức. Mình sẽ cùng bạn đi từng bước.':context.page==='dashboard'?'Chào bạn! Một lượt học nhỏ hôm nay cũng đáng ghi nhận.':'Đọc kỹ yêu cầu, thử nhớ lại rồi đối chiếu lời giải nhé.';
      setState(context.page==='profile'||context.page==='dashboard'?'hello':'thinking',hello);
      sound.setBlocked('navigation',false);refresh();
    }

    function haptic(pattern) {
      if(!prefs.haptics||exam||disposed||sound.state().blocked.length)return;
      try{win.navigator?.vibrate?.(pattern);}catch{/* vibration is optional */}
    }
    function toast(message) {
      if(exam||disposed||!message)return;
      toastNode?.remove();toastNode=node('div',undefined,'achievement-toast');toastNode.setAttribute('aria-live','polite');
      toastNode.append(node('span','★','achievement-icon'),node('span',message));toastNode.firstChild.setAttribute('aria-hidden','true');
      doc.body.append(toastNode);toastText=message;
      const mine=toastNode;timer(()=>{if(toastNode===mine){mine.remove();toastNode=null;}},4200);
    }
    function burst(count) {
      if(reduced()||exam||disposed||!doc.body)return;
      confetti?.remove();const layer=node('div',undefined,'confetti-layer');layer.setAttribute('aria-hidden','true');
      const width=win.innerWidth||800,total=Math.min(40,count);
      for(let i=0;i<total;i++){
        const piece=node('span',undefined,`confetti-piece c${i%6}`),side=Math.random()*2-1;
        piece.style.setProperty('--x',`${Math.round(50+side*18)}%`);piece.style.setProperty('--dx',`${Math.round(side*width*.42)}px`);
        piece.style.setProperty('--up',`${-Math.round(80+Math.random()*160)}px`);piece.style.setProperty('--dy',`${Math.round(240+Math.random()*320)}px`);
        piece.style.setProperty('--rot',`${Math.round(Math.random()*720-360)}deg`);piece.style.setProperty('--delay',`${Math.round(Math.random()*180)}ms`);
        layer.append(piece);
      }
      doc.body.append(layer);confetti=layer;
      timer(()=>{if(confetti===layer){layer.remove();confetti=null;}},2200);
    }
    function storeRewards(update) {
      let data={};try{data=JSON.parse(storage?.getItem(rewardKey)||'{}')||{};}catch{data={};}
      const result=update(data);try{storage?.setItem(rewardKey,JSON.stringify(data));}catch{/* rewards are cosmetic */}return result;
    }
    // Daily milestones (streak, minutes goal) repeat each day; `once` ones (first completion) are kept forever.
    function milestone(id,message,{daily=true,big=false}={}) {
      if(exam||disposed||seen.has(`m:${id}`))return false;
      const today=localDay();
      const fresh=storeRewards(data=>{const keyName=daily?`${id}@${today}`:id;if(data[keyName])return false;data[keyName]=1;return true;});
      if(!fresh)return false;
      seen.add(`m:${id}`);toast(message);if(big){burst(32);mascot.send('complete');}
      sound.effect('levelup');haptic([20,40,20]);return true;
    }
    const FIRSTS={practice:'bài luyện',submission:'bài Viết/Nói',course:'khóa từ vựng',grammar:'game ngữ pháp',srs:'flashcard'};
    function feedback(kind,message,eventId) {
      if(eventId&&seen.has(eventId))return;
      if(eventId){seen.add(eventId);if(seen.size>200)seen.delete(seen.values().next().value);}
      setState(kind==='retry'?'encourage':kind==='correct'?'cheer':'complete',message);
      const chain=kind==='correct'?++combo:(combo=0);
      if(kind==='correct'&&chain>=3&&!exam){
        sound.effect('combo',eventId,{level:chain});
        if([3,5,8,10,15,20].includes(chain))toast(`Combo ×${chain}: ${chain} đáp án đúng liên tiếp!`);
      }else sound.effect(kind,eventId);
      haptic(kind==='retry'?12:kind==='correct'?15:[20,40,20]);
      if(kind==='complete'||kind==='goal'){
        if(!mascotShown){mascotShown=true;refresh();}
        burst(kind==='goal'?40:30);
        const prefix=String(eventId||'').split(':')[0];
        if(FIRSTS[prefix]&&storeRewards(data=>{const keyName=`first:${prefix}`;if(data[keyName])return false;data[keyName]=1;return true;}))toast(`Lần đầu hoàn thành ${FIRSTS[prefix]}. Khởi đầu rất tốt!`);
      }
    }
    function animate(target,kind='reveal') {
      if(exam||!target?.isConnected)return;
      const result=kind==='correct'||kind==='wrong',className=kind==='flip'?'experience-flip':result?`experience-${kind}`:kind==='pop'?'experience-pop':'experience-reveal';
      // Right/wrong keep a static colour cue under reduced motion; only the movement is dropped by CSS.
      if(reduced()&&!result)return;
      if(kind==='flip')sound.effect('flip');
      target.classList.remove(className);void target.offsetWidth;target.classList.add(className);
      timer(()=>target.classList.remove(className),result?900:350);
    }
    function countUp(target,value) {
      const text=String(value),match=/^(\d+)(%?)$/.exec(text);target.textContent=text;
      if(!match||!win.requestAnimationFrame||reduced()||exam||disposed||Number(match[1])<1)return;
      const end=Number(match[1]),start=win.performance?.now?.()??0,entry={text,raf:0};counters.set(target,entry);target.textContent=`0${match[2]}`;
      const step=now=>{
        if(disposed||!counters.has(target))return;
        const t=Math.min(1,(now-start)/650);target.textContent=`${Math.round(end*(1-(1-t)**3))}${match[2]}`;
        if(t<1)entry.raf=win.requestAnimationFrame(step);else counters.delete(target);
      };
      entry.raf=win.requestAnimationFrame(step);
    }
    function tick(seconds) {
      const whole=Math.ceil(seconds);
      if(exam||whole<1||whole>10||whole===lastTick)return;
      lastTick=whole;sound.effect('tick');
    }
    function beginNavigation() {
      sound.setBlocked('navigation',true);
      for(const handle of animationTimers)win.clearTimeout(handle);animationTimers.clear();clearEffects();lastTick=-1;
    }
    function dispose() {
      if(disposed)return;disposed=true;
      for(const release of playback.values())release();playback.clear();
      clearEffects();mascot.dispose();
      for(const handle of animationTimers)win.clearTimeout(handle);animationTimers.clear();sound.dispose();
      doc.removeEventListener('pointerdown',gesture,true);doc.removeEventListener('keydown',gesture,true);doc.removeEventListener('click',uiClick,true);doc.removeEventListener('visibilitychange',visibility);doc.removeEventListener('play',onPlay,true);
      for(const type of ['pause','ended','emptied','error'])doc.removeEventListener(type,onPause,true);
      systemMotion?.removeEventListener?.('change',motionChange);delete doc.documentElement.dataset.experienceMotion;mountRoot?.replaceChildren();
    }
    return {mount,mountSettings,hold,feedback,animate,countUp,milestone,tick,beginNavigation,setState,dispose,setExam(value){exam=!!value;sound.setBlocked('exam',exam);if(exam)clearEffects();refresh();},state:()=>({...sound.state(),preferences:{...prefs},reducedMotion:reduced(),mascot:mascot.state(),combo,confettiPieces:confetti?.childElementCount||0,toast:toastNode?toastText:''})};
  }
  return {defaults,preferences,readPreferences,localDay,brownNoise,createSound,createMascot,create};
});
