const {test}=require('node:test');
const assert=require('node:assert/strict');
const {defaults,preferences,readPreferences,createSound}=require('../static/experience.js');

function harness(prefs={}) {
  const contexts=[],intervals=new Map(),warnings=[],statuses=[];let id=0;
  const parameter=()=>({value:0,setValueAtTime(v){this.value=v;},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){}});
  class Context {
    constructor(){this.currentTime=0;this.state='suspended';this.destination={};this.gains=[];contexts.push(this);}
    createGain(){const node={gain:parameter(),connect(){},disconnect(){}};this.gains.push(node);return node;}
    createOscillator(){const owner=this;return {frequency:parameter(),connect(){},disconnect(){},start(){},stop(at){if(at<=owner.currentTime)this.onended?.();}};}
    async resume(){this.state='running';}
    async close(){this.state='closed';}
  }
  const timers={setInterval(fn){intervals.set(++id,fn);return id;},clearInterval(key){intervals.delete(key);}};
  const sound=createSound({AudioContext:Context,preferences:prefs,timers,logger:{warn:(...args)=>warnings.push(args)},onStatus:message=>statuses.push(message)});
  return {sound,contexts,intervals,warnings,statuses};
}

test('experience defaults are silent and persisted settings are validated per account',()=>{
  assert.equal(defaults.music,false);assert.equal(defaults.sfx,false);
  const map=new Map([['english-path.experience.1',JSON.stringify({music:true,musicVolume:5,sfxVolume:-2,mascot:'false',reducedMotion:true})],['english-path.experience.3','broken JSON']]);
  const storage={getItem:key=>map.get(key)};
  assert.deepEqual(readPreferences(storage,1),{...defaults,music:true,musicVolume:1,sfxVolume:0,reducedMotion:true});
  assert.deepEqual(readPreferences(storage,2),defaults);
  assert.deepEqual(readPreferences(storage,3),defaults);
  assert.deepEqual(readPreferences({getItem(){throw Error('denied');}},1),defaults);
  assert.equal(preferences({musicVolume:NaN,sfxVolume:'0.8'}).musicVolume,.15);
  assert.equal(preferences({musicVolume:Infinity}).musicVolume,.15);
});

test('saved music waits for user interaction and keeps only one ambient loop',async()=>{
  const h=harness({music:true});
  assert.equal(h.contexts.length,0);assert.equal(h.sound.state().musicPlaying,false);
  await h.sound.unlock();await h.sound.unlock();h.sound.configure({music:true,musicVolume:.4});
  assert.equal(h.contexts.length,1);assert.equal(h.intervals.size,1);assert.equal(h.sound.state().musicNodes,3);
  assert.equal(h.contexts[0].gains[0].gain.value,.4);
  h.contexts[0].currentTime=6;for(const tick of h.intervals.values())tick();assert.equal(h.intervals.size,1);
  h.sound.dispose();assert.equal(h.intervals.size,0);assert.equal(h.sound.state().musicNodes,0);
  assert.equal(h.contexts[0].state,'closed');assert.deepEqual(h.warnings,[]);
});

test('speech, microphone and playback holds overlap without unmuting early',async()=>{
  const h=harness({music:true,sfx:true});await h.sound.unlock();
  const speech=h.sound.hold('speech');assert.equal(h.sound.state().musicNodes,0);assert.equal(h.intervals.size,0);
  const mic=h.sound.hold('recording'),playback=h.sound.hold('playback');
  speech();speech();assert.equal(h.sound.state().musicPlaying,false);
  mic();assert.equal(h.sound.state().musicPlaying,false);
  assert.equal(h.sound.effect('correct','answer:1'),false);
  playback();assert.equal(h.sound.state().musicPlaying,true);assert.equal(h.intervals.size,1);
  h.sound.dispose();
});

test('exam, hidden tab and navigation silence all sound and respect a manual mute',async()=>{
  const h=harness({music:true,sfx:true});await h.sound.unlock();
  assert.equal(h.sound.effect('goal','goal:1'),true);assert.ok(h.sound.state().effectNodes>0);
  h.sound.setBlocked('exam',true);assert.equal(h.sound.state().effectNodes,0);assert.equal(h.sound.state().musicNodes,0);
  h.sound.setBlocked('hidden',true);h.sound.setBlocked('exam',false);assert.equal(h.sound.state().musicPlaying,false);
  h.sound.configure({music:false,sfx:false});h.sound.setBlocked('hidden',false);assert.equal(h.sound.state().musicPlaying,false);
  h.sound.configure({music:true,sfx:true});assert.equal(h.intervals.size,1);
  h.sound.setBlocked('navigation',true);assert.equal(h.intervals.size,0);
  h.sound.setBlocked('navigation',false);assert.equal(h.intervals.size,1);h.sound.dispose();
});

test('effects are opt-in, deduplicate grading events and are cancelled before speech',async()=>{
  const h=harness();await h.sound.unlock();assert.equal(h.contexts.length,0);assert.equal(h.sound.effect('correct','turn:1'),false);
  h.sound.configure({sfx:true});await h.sound.unlock();assert.equal(h.sound.effect('correct','turn:1'),true);
  assert.equal(h.sound.effect('correct','turn:1'),false);assert.equal(h.sound.effect('unknown'),false);
  assert.equal(h.sound.state().effectNodes,2);
  assert.equal(h.sound.effect('complete','turn:next'),true);assert.equal(h.sound.state().effectNodes,3,'New feedback must replace the previous sound');
  const release=h.sound.hold('speech');assert.equal(h.sound.state().effectNodes,0);
  release();assert.equal(h.sound.effect('retry','turn:2'),true);
  h.sound.configure({sfx:false});assert.equal(h.sound.state().effectNodes,0);h.sound.dispose();
});

test('sound failures show a silent fallback and disposal cannot restart an old loop',async()=>{
  const statuses=[];
  const sound=createSound({AudioContext:class {constructor(){throw Error('device unavailable');}},preferences:{music:true},onStatus:m=>statuses.push(m),logger:{warn(){}}});
  assert.equal(await sound.unlock(),false);assert.equal(sound.state().unavailable,true);assert.ok(statuses.some(m=>m.includes('im lặng')));
  sound.dispose();assert.equal(await sound.unlock(),false);
  const h=harness({music:true});await h.sound.unlock();const release=h.sound.hold('recording');h.sound.dispose();release();
  assert.equal(h.intervals.size,0);assert.equal(h.sound.state().musicNodes,0);assert.equal(await h.sound.unlock(),false);
});
