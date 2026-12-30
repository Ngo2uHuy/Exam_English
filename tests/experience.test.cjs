const {test}=require('node:test');
const assert=require('node:assert/strict');
const {defaults,preferences,readPreferences,createSound,createMascot,brownNoise}=require('../static/experience.js');

function harness(prefs={}) {
  const contexts=[],intervals=new Map(),warnings=[],statuses=[];let id=0;
  const parameter=()=>({value:0,setValueAtTime(v){this.value=v;},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){}});
  class Context {
    constructor(){this.currentTime=0;this.sampleRate=8000;this.state='suspended';this.destination={};this.gains=[];contexts.push(this);}
    createGain(){const node={gain:parameter(),connect(){},disconnect(){}};this.gains.push(node);return node;}
    createBuffer(channels,length,rate){const data=new Float32Array(length);return {getChannelData:()=>data,length};}
    createBufferSource(){const owner=this;return {connect(){},disconnect(){},start(){},stop(at){if(at<=owner.currentTime)this.onended?.();}};}
    createBiquadFilter(){return {frequency:parameter(),connect(){},disconnect(){}};}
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

test('new effect kinds: ui sounds are light, combo rises and grading sounds still replace each other',async()=>{
  const h=harness({sfx:true});await h.sound.unlock();
  assert.equal(h.sound.effect('correct','a'),true);assert.equal(h.sound.effect('click'),true);assert.equal(h.sound.state().effectNodes,3,'ui sound must not cancel the grading sound');
  assert.equal(h.sound.effect('combo','b',{level:6}),true);assert.equal(h.sound.state().effectNodes,3,'combo replaces the previous effects with its own 3 notes');
  for(const kind of ['select','flip','tick','levelup'])assert.equal(h.sound.effect(kind),true,kind);
  for(let i=0;i<30;i++)h.sound.effect('click');assert.ok(h.sound.state().effectNodes<=14,'ui sounds are capped');
  h.sound.setBlocked('exam',true);for(const kind of ['click','combo','tick'])assert.equal(h.sound.effect(kind),false);assert.equal(h.sound.state().effectNodes,0);
  h.sound.dispose();
});

test('brown noise is low-frequency heavy and loops without a click',()=>{
  const n=44100,out=brownNoise(n,4410),mean=out.reduce((a,b)=>a+b,0)/n;
  let energy=0,diff=0,peak=0;for(let i=0;i<n;i++){energy+=(out[i]-mean)**2;if(i)diff+=(out[i]-out[i-1])**2;peak=Math.max(peak,Math.abs(out[i]));}
  assert.ok(peak<=.9001&&peak>.5);assert.ok(diff/energy<.05,'first-difference energy must be tiny: spectrum falls with frequency');
  const step=Math.sqrt(diff/(n-1));assert.ok(Math.abs(out[0]-out[n-1])<5*step,'loop seam must be as smooth as neighbouring samples');
  const white=Float32Array.from({length:n},()=>Math.random()*2-1);let wd=0,we=0;for(let i=1;i<n;i++){wd+=(white[i]-white[i-1])**2;we+=white[i]**2;}assert.ok(diff/energy<wd/we/10);
});

test('focus noise fades in on start, yields to holds and exam, and honours preferences',async()=>{
  const h=harness({focus:true,focusVolume:.2});assert.equal(h.contexts.length,0);
  await h.sound.unlock();assert.equal(h.sound.state().focusPlaying,true);assert.equal(h.contexts[0].gains[2].gain.value,.2);
  const release=h.sound.hold('speech');assert.equal(h.sound.state().focusPlaying,false);
  release();assert.equal(h.sound.state().focusPlaying,true);
  h.sound.setBlocked('exam',true);assert.equal(h.sound.state().focusPlaying,false);h.sound.setBlocked('exam',false);
  h.sound.setBlocked('hidden',true);assert.equal(h.sound.state().focusPlaying,false);h.sound.setBlocked('hidden',false);
  h.sound.configure({focus:true,music:true});assert.equal(h.sound.state().musicPlaying,false,'noise takes priority over melodic music');
  h.sound.configure({focus:false,music:true});assert.equal(h.sound.state().focusPlaying,false);assert.equal(h.sound.state().musicPlaying,true);
  h.sound.dispose();assert.deepEqual(h.warnings,[]);
});

test('mascot state machine moves between moods, replays gestures, sleeps and wakes',()=>{
  const timers=[],events=[];let id=0;
  const fake={setTimeout(fn,ms){timers.push({id:++id,fn,ms});return id;},clearTimeout(handle){const i=timers.findIndex(t=>t.id===handle);if(i>=0)timers.splice(i,1);}};
  const mascot=createMascot({timers:fake,sleepMs:1000,onChange:e=>events.push({...e})});
  assert.equal(mascot.state().state,'idle');
  assert.equal(mascot.send('greet'),'hello');assert.equal(mascot.state().act,'wave');
  assert.equal(mascot.send('correct'),'cheer');assert.equal(mascot.state().act,'hop');
  const act=timers.find(t=>t.ms===700);timers.splice(timers.indexOf(act),1);act.fn();assert.equal(mascot.state().act,'');assert.equal(mascot.state().state,'cheer');
  assert.equal(mascot.send('wrong'),'encourage');assert.equal(mascot.send('think'),'thinking');assert.equal(mascot.send('goal'),'complete');
  assert.equal(mascot.send('nonsense'),'complete');assert.equal(mascot.send('thinking'),'thinking','direct mood names are accepted');
  const sleep=timers.find(t=>t.ms===1000);timers.splice(timers.indexOf(sleep),1);sleep.fn();assert.equal(mascot.state().state,'sleepy');
  assert.equal(mascot.send('interact'),'thinking','waking restores the previous mood');
  assert.equal(timers.filter(t=>t.ms===1000).length,1,'only one sleep timer stays armed');
  mascot.dispose();assert.equal(timers.length,0);assert.equal(mascot.send('correct'),'thinking');
});

test('daily milestones use the learner\'s local day, not the UTC day',()=>{
  const {localDay}=require('../static/experience.js'),zone=process.env.TZ;
  process.env.TZ='Asia/Ho_Chi_Minh';
  try {
    // 06:30 on 23 Dec in Vietnam is still 22 Dec in UTC.
    assert.equal(localDay(new Date('2026-12-22T23:30:00Z')),'2026-12-23');
    assert.equal(localDay(new Date('2026-12-23T16:59:00Z')),'2026-12-23');
  } finally { if (zone===undefined) delete process.env.TZ; else process.env.TZ=zone; }
});
