// Local-only learning companion, procedural sound and account-scoped preferences.
(function(root,factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EnglishPathExperience = factory();
})(typeof globalThis === 'object' ? globalThis : this,function() {
  'use strict';
  const defaults = Object.freeze({mascot:true,music:false,sfx:false,musicVolume:.15,sfxVolume:.3,reducedMotion:false});
  function preferences(value) {
    const result = {...defaults};
    if (!value || typeof value !== 'object') return result;
    for (const key of ['mascot','music','sfx','reducedMotion']) if (typeof value[key] === 'boolean') result[key] = value[key];
    for (const key of ['musicVolume','sfxVolume']) if (typeof value[key] === 'number' && Number.isFinite(value[key])) result[key] = Math.max(0,Math.min(1,value[key]));
    return result;
  }
  function readPreferences(storage,userId) {
    try { return preferences(JSON.parse(storage?.getItem(`english-path.experience.${userId}`) || 'null')); }
    catch { return {...defaults}; }
  }

  function createSound(options = {}) {
    const Context = options.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext;
    const timers = options.timers || globalThis;
    const report = options.onStatus || (() => {});
    let prefs = preferences(options.preferences), context, musicBus, effectBus, loop = null, chord = 0;
    let unlocked = false, disposed = false, unavailable = false;
    const music = new Set(), effects = new Set(), holds = new Map(), blocked = new Set(), seen = new Set();
    const busy = () => holds.size > 0 || blocked.size > 0;
    function cancel(group) { for (const voice of [...group]) voice.cancel(); }
    function stopMusic() { if (loop !== null) timers.clearInterval(loop); loop = null; cancel(music); }
    function fail(error) {
      unavailable = true; stopMusic(); cancel(effects);
      report('Không phát được âm thanh nền/hiệu ứng. Bạn vẫn có thể học với chế độ im lặng.');
      (options.logger || console).warn('Learning sound unavailable',error);
    }
    function tone(frequency,at,duration,group,bus,ambient = false) {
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
      gain.gain.linearRampToValueAtTime(ambient ? .035 : .12,at+(ambient ? .7 : .015));
      gain.gain.exponentialRampToValueAtTime(.0001,at+duration);
      oscillator.connect(gain); gain.connect(bus); group.add(voice);
      oscillator.onended = finish; oscillator.start(at); oscillator.stop(at+duration);
    }
    function playChord() {
      const progression = [[174.61,220,261.63],[164.81,196,246.94],[146.83,174.61,220],[196,246.94,293.66]];
      try { for (const note of progression[chord++ % progression.length]) tone(note,context.currentTime+.03,6.4,music,musicBus,true); }
      catch (error) { fail(error); }
    }
    function sync() {
      if (disposed || busy() || unavailable || !prefs.music || !unlocked || context?.state !== 'running') stopMusic();
      else if (loop === null) { playChord(); if (!unavailable) loop = timers.setInterval(playChord,6000); }
      if (disposed || busy() || !prefs.sfx) cancel(effects);
    }
    async function unlock() {
      if (disposed) return false;
      unlocked = true;
      if (!prefs.music && !prefs.sfx) return true;
      try {
        if (!Context) throw new Error('Web Audio API is not available');
        if (!context) {
          context = new Context(); musicBus = context.createGain(); effectBus = context.createGain();
          musicBus.connect(context.destination); effectBus.connect(context.destination);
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
      }
      sync();
    }
    function hold(reason) {
      const token = Symbol(reason); holds.set(token,reason); sync();
      return () => { if (holds.delete(token)) sync(); };
    }
    function setBlocked(reason,value) { if (value) blocked.add(reason); else blocked.delete(reason); sync(); }
    function effect(kind,key) {
      if (disposed || busy() || unavailable || !prefs.sfx || !unlocked || context?.state !== 'running' || (key && seen.has(key))) return false;
      const melody = {correct:[659.25,880],retry:[329.63,293.66],complete:[523.25,659.25,783.99],goal:[523.25,659.25,783.99,1046.5]}[kind];
      if (!melody) return false;
      if (key) { seen.add(key); if (seen.size > 200) seen.delete(seen.values().next().value); }
      cancel(effects);
      try { melody.forEach((note,i) => tone(note,context.currentTime+.01+i*.12,.2,effects,effectBus)); return true; }
      catch (error) { fail(error); return false; }
    }
    function dispose() {
      if (disposed) return; disposed = true; stopMusic(); cancel(effects); holds.clear(); blocked.clear();
      if (context && context.state !== 'closed') Promise.resolve(context.close()).catch(error => (options.logger || console).warn('Sound context cleanup failed',error));
    }
    return {unlock,configure,hold,setBlocked,effect,dispose,state:() => ({unlocked,unavailable,musicPlaying:loop!==null,musicNodes:music.size,effectNodes:effects.size,blocked:[...blocked,...holds.values()],contextState:context?.state || null})};
  }

  function companionSvg(doc) {
    const ns = 'http://www.w3.org/2000/svg';
    const shape = (tag,attributes,parent) => { const node=doc.createElementNS(ns,tag);for(const [key,value]of Object.entries(attributes))node.setAttribute(key,value);parent?.append(node);return node; };
    const svg=shape('svg',{viewBox:'0 0 180 180','aria-hidden':'true',focusable:'false'});
    shape('ellipse',{cx:90,cy:161,rx:52,ry:8,fill:'#dce7da'},svg);
    const bird=shape('g',{class:'companion-bird'},svg);
    shape('path',{d:'M64 143 58 157 79 154M105 148 105 158 123 157',fill:'#dc9d52',stroke:'#314c43','stroke-width':4,'stroke-linejoin':'round'},bird);
    shape('path',{d:'M42 100C30 59 57 28 94 30c40 1 57 32 47 76-4 29-22 45-50 45-29 0-47-19-49-51Z',fill:'#f4e7bd',stroke:'#314c43','stroke-width':4},bird);
    shape('path',{d:'M74 33Q74 12 90 18L93 31Q103 12 115 27L101 35',fill:'#77a99a',stroke:'#314c43','stroke-width':4,'stroke-linejoin':'round'},bird);
    shape('ellipse',{cx:68,cy:77,rx:16,ry:19,fill:'#fffdf4'},bird);
    shape('ellipse',{cx:111,cy:77,rx:16,ry:19,fill:'#fffdf4'},bird);
    const eyes=shape('g',{class:'companion-eyes',fill:'#243e38'},bird);
    shape('circle',{cx:72,cy:78,r:6},eyes);shape('circle',{cx:107,cy:78,r:6},eyes);
    shape('path',{d:'m82 91 9 12 10-12Z',fill:'#db9852',stroke:'#314c43','stroke-width':3,'stroke-linejoin':'round'},bird);
    shape('ellipse',{cx:57,cy:100,rx:9,ry:5,fill:'#e3a391',opacity:'.6'},bird);
    shape('ellipse',{cx:124,cy:100,rx:9,ry:5,fill:'#e3a391',opacity:'.6'},bird);
    shape('path',{d:'M51 113Q72 105 91 119q19-14 39-6l-3 30q-19-4-36 4-18-8-37-4Z',fill:'#628e7b',stroke:'#314c43','stroke-width':4,'stroke-linejoin':'round'},bird);
    shape('path',{d:'M91 119v28M64 123l16 5M102 128l16-5',fill:'none',stroke:'#dce9d9','stroke-width':3,'stroke-linecap':'round'},bird);
    shape('path',{class:'companion-wing',d:'M132 94q27-17 29 2-4 22-28 26',fill:'#77a99a',stroke:'#314c43','stroke-width':4,'stroke-linecap':'round'},bird);
    const stars=shape('g',{class:'companion-stars',fill:'#d8a54c'},svg);
    for(const [x,y,s]of [[28,44,8],[151,35,10],[158,132,7]])shape('path',{d:`M${x} ${y-s}l${s/3} ${s*2/3} ${s*2/3} ${s/3}-${s*2/3} ${s/3}-${s/3} ${s*2/3}-${s/3}-${s*2/3}-${s*2/3}-${s/3} ${s*2/3}-${s/3}Z`},stars);
    return svg;
  }

  function create(options = {}) {
    const win=options.window || globalThis,doc=options.document || win.document;
    let storage=options.storage;
    if (!('storage' in options)) { try { storage=win.localStorage; } catch { storage=null; } }
    const userId=String(options.userId),key=`english-path.experience.${userId}`;
    let prefs=readPreferences(storage,userId),panel=null,statusNode=null,mountRoot=null,checks={},ranges={},testButton=null;
    let audioStatus='',storageStatus='',exam=false,disposed=false;
    const systemMotion=win.matchMedia?.('(prefers-reduced-motion: reduce)');
    const playback=new Map(),seen=new Set(),animationTimers=new Set();
    const node=(tag,text,className) => {const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
    const sound=createSound({AudioContext:options.AudioContext || win.AudioContext || win.webkitAudioContext,preferences:prefs,onStatus(message){audioStatus=message;refresh();}});
    const reduced=() => prefs.reducedMotion || !!systemMotion?.matches;
    function refresh() {
      if (disposed) return;
      doc.documentElement.dataset.experienceMotion=reduced()?'reduced':'full';
      if(panel)panel.hidden=!prefs.mascot || exam;
      for(const [name,input]of Object.entries(checks)){input.checked=name==='reducedMotion'?reduced():prefs[name];input.disabled=name==='reducedMotion'&&!!systemMotion?.matches;}
      for(const [name,row]of Object.entries(ranges)){row.input.value=String(Math.round(prefs[name]*100));row.output.textContent=`${Math.round(prefs[name]*100)}%`;}
      const state=sound.state();
      if(testButton)testButton.disabled=!prefs.sfx || state.blocked.length>0;
      if(statusNode){const message=storageStatus||audioStatus||(state.blocked.length?'Âm nền và hiệu ứng đang tạm dừng để ưu tiên bài nghe, ghi âm hoặc chế độ thi.':(prefs.music||prefs.sfx)&&!state.unlocked?'Âm thanh sẽ bắt đầu sau khi bạn tương tác với trang.':'Bạn có thể tắt riêng âm nền, hiệu ứng và chuyển động.');if(statusNode.textContent!==message)statusNode.textContent=message;}
    }
    function save() {
      try {if(!storage)throw new Error('Storage unavailable');storage.setItem(key,JSON.stringify(prefs));storageStatus='';}
      catch {storageStatus='Chưa lưu được tùy chọn trên thiết bị; lựa chọn hiện tại vẫn dùng trong phiên này.';}
      sound.configure(prefs);refresh();
    }
    function gesture(event) {
      const state=sound.state();
      if(event.isTrusted && (!state.unlocked || ((prefs.music||prefs.sfx)&&state.contextState!=='running')))void sound.unlock();
    }
    function visibility() {sound.setBlocked('hidden',doc.hidden);refresh();}
    function motionChange() {refresh();}
    function hold(reason) {const release=sound.hold(reason);refresh();return()=>{release();refresh();};}
    const pauseTypes=['pause','ended','emptied','error'];
    function onPlay(event) {
      if(event.target?.tagName!=='AUDIO' || playback.has(event.target))return;
      playback.set(event.target,hold('playback'));
      // Navigation detaches the player before its async pause event fires; detached elements no longer reach the document listener.
      for(const type of pauseTypes)event.target.addEventListener(type,onPause);
    }
    function onPause(event) {const release=playback.get(event.target);if(release){playback.delete(event.target);for(const type of pauseTypes)event.target.removeEventListener(type,onPause);release();}}
    doc.addEventListener('pointerdown',gesture,true);doc.addEventListener('keydown',gesture,true);
    doc.addEventListener('visibilitychange',visibility);
    doc.addEventListener('play',onPlay,true);
    for(const type of ['pause','ended','emptied','error'])doc.addEventListener(type,onPause,true);
    systemMotion?.addEventListener?.('change',motionChange);visibility();
    function setState(state,message) {
      if(!panel || exam)return;
      panel.dataset.state=state;
      panel.querySelector('.companion-message').textContent=message;
    }
    function mount(target,context={}) {
      mountRoot=target;exam=!!context.exam;checks={};ranges={};target.replaceChildren();
      sound.setBlocked('exam',exam);
      const settings=node('details',undefined,'experience-settings'),summary=node('summary','Trải nghiệm học');
      const body=node('div',undefined,'experience-options');settings.append(summary,body);
      function checkbox(name,label) {
        const row=node('label',undefined,'experience-choice'),input=node('input');input.type='checkbox';checks[name]=input;
        input.addEventListener('change',async()=>{prefs={...prefs,[name]:input.checked};save();await sound.unlock();refresh();});row.append(input,node('span',label));body.append(row);
      }
      checkbox('mascot','Hiện nhân vật đồng hành');checkbox('music','Âm thanh nền');checkbox('sfx','Hiệu ứng âm thanh');checkbox('reducedMotion','Giảm chuyển động');
      function volume(name,label) {
        const row=node('label',undefined,'experience-volume'),input=node('input'),output=node('output');input.type='range';input.min='0';input.max='100';input.step='1';input.setAttribute('aria-label',label);ranges[name]={input,output};
        input.addEventListener('input',()=>{prefs={...prefs,[name]:Number(input.value)/100};save();});row.append(node('span',label),input,output);body.append(row);
      }
      volume('musicVolume','Âm lượng nền');volume('sfxVolume','Âm lượng hiệu ứng');
      testButton=node('button','Thử hiệu ứng','btn secondary');testButton.type='button';
      testButton.addEventListener('click',async()=>{if(await sound.unlock())sound.effect('correct');refresh();});
      statusNode=node('p',undefined,'footnote');statusNode.setAttribute('role','status');
      body.append(testButton,statusNode);
      panel=node('aside',undefined,'companion');panel.setAttribute('aria-label','Nhân vật đồng hành Pip');
      const art=node('div',undefined,'companion-art');art.append(companionSvg(doc));
      const copy=node('div'),name=node('p','Pip · bạn đồng hành','eyebrow'),message=node('p',undefined,'companion-message');copy.append(name,message);panel.append(art,copy);target.append(settings,panel);
      setState(context.page==='profile'?'hello':context.page==='dashboard'?'hello':'thinking',context.page==='profile'?'Chọn mục tiêu vừa sức. Mình sẽ cùng bạn đi từng bước.':context.page==='dashboard'?'Chào bạn! Một lượt học nhỏ hôm nay cũng đáng ghi nhận.':'Đọc kỹ yêu cầu, thử nhớ lại rồi đối chiếu lời giải nhé.');
      sound.setBlocked('navigation',false);refresh();
    }
    function feedback(kind,message,eventId) {
      if(eventId&&seen.has(eventId))return;
      if(eventId){seen.add(eventId);if(seen.size>200)seen.delete(seen.values().next().value);}
      setState(kind==='retry'?'encourage':kind==='correct'?'cheer':'complete',message);
      sound.effect(kind,eventId);
    }
    function animate(target,kind='reveal') {
      if(reduced()||exam||!target?.isConnected)return;
      const className=kind==='flip'?'experience-flip':'experience-reveal';target.classList.remove(className);void target.offsetWidth;target.classList.add(className);
      const timer=win.setTimeout(()=>{target.classList.remove(className);animationTimers.delete(timer);},350);animationTimers.add(timer);
    }
    function beginNavigation() {sound.setBlocked('navigation',true);for(const timer of animationTimers)win.clearTimeout(timer);animationTimers.clear();}
    function dispose() {
      if(disposed)return;disposed=true;
      for(const release of playback.values())release();playback.clear();
      for(const timer of animationTimers)win.clearTimeout(timer);animationTimers.clear();sound.dispose();
      doc.removeEventListener('pointerdown',gesture,true);doc.removeEventListener('keydown',gesture,true);doc.removeEventListener('visibilitychange',visibility);doc.removeEventListener('play',onPlay,true);
      for(const type of ['pause','ended','emptied','error'])doc.removeEventListener(type,onPause,true);
      systemMotion?.removeEventListener?.('change',motionChange);delete doc.documentElement.dataset.experienceMotion;mountRoot?.replaceChildren();
    }
    return {mount,hold,feedback,animate,beginNavigation,setState,dispose,setExam(value){exam=!!value;sound.setBlocked('exam',exam);refresh();},state:()=>({...sound.state(),preferences:{...prefs},reducedMotion:reduced()})};
  }
  return {defaults,preferences,readPreferences,createSound,create};
});
