// Real Rust/SQLite + Chromium. Web Audio, mic and speech are deterministic fakes:
// this suite verifies coordination/UI, not physical audibility or microphone input.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {course_words:words}=require('../content/englishmomo/course_words.json');
let server,browser,a,b;
const wav=Buffer.alloc(1644);wav.write('RIFF');wav.writeUInt32LE(1636,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(1600,40);
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'experience_a',password:'test-password-123',display_name:'Pip Learner'},201);
  await b.request('/auth/register','POST',{username:'experience_b',password:'test-password-123',display_name:'Other Learner'},201);
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();});
async function pageFor(api=a,width=1280,reducedMotion='no-preference') {
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  await context.addInitScript(bytes=>{
    window.__contexts=[];window.__stoppedTracks=0;window.__pendingSpeech=[];
    const parameter=()=>({setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){}});
    window.AudioContext=class {
      constructor(){this.currentTime=0;this.state='suspended';this.destination={};window.__contexts.push(this);}
      createGain(){return {gain:parameter(),connect(){},disconnect(){}};}
      createOscillator(){const owner=this;return {frequency:parameter(),connect(){},disconnect(){},start(){},stop(at){if(at<=owner.currentTime)this.onended?.();}};}
      async resume(){this.state='running';}async close(){this.state='closed';}
    };
    speechSynthesis.getVoices=()=>[];speechSynthesis.cancel=()=>{window.__pendingSpeech=[];};speechSynthesis.speak=u=>window.__pendingSpeech.push(u);
    navigator.mediaDevices.getUserMedia=async()=>({getTracks:()=>[{stop(){window.__stoppedTracks++;}}]});
    window.MediaRecorder=class {
      constructor(){this.state='inactive';this.mimeType='audio/wav';}
      start(){this.state='recording';}
      stop(){this.state='inactive';this.ondataavailable?.({data:new Blob([new Uint8Array(bytes)],{type:'audio/wav'})});queueMicrotask(()=>this.onstop?.());}
    };
  },Array.from(wav));
  const page=await context.newPage(),errors=[];page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.base);await page.locator('#experience > details').waitFor();
  return {page,context,async close(){await context.close();assert.deepEqual(errors,[]);}};
}
async function settings(p){const panel=p.locator('.experience-settings');if(!await panel.evaluate(n=>n.open))await panel.locator('summary').click();}
async function screenshot(p,name){if(process.env.EXAM_ENGLISH_SCREENSHOT_DIR){fs.mkdirSync(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,{recursive:true});await p.screenshot({path:path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,name+'.png'),fullPage:true});}}

test('companion appears on onboarding/mobile, is silent by default and respects system reduced motion',async()=>{
  const s=await pageFor(b,390,'reduce'),p=s.page;
  try {
    await p.getByRole('heading',{name:'Đặt mục tiêu của bạn',exact:true}).waitFor();
    await p.getByRole('complementary',{name:'Nhân vật đồng hành Pip'}).waitFor();
    assert.equal(await p.locator('.companion svg').count(),1);assert.equal(await p.locator('.companion').getAttribute('data-state'),'hello');
    await settings(p);assert.equal(await p.getByLabel('Âm thanh nền',{exact:true}).isChecked(),false);assert.equal(await p.getByLabel('Hiệu ứng âm thanh',{exact:true}).isChecked(),false);
    assert.equal(await p.getByLabel('Giảm chuyển động',{exact:true}).isChecked(),true);assert.equal(await p.getByLabel('Giảm chuyển động',{exact:true}).isDisabled(),true);
    assert.equal(await p.locator('.companion-wing').evaluate(n=>getComputedStyle(n).animationName),'none');
    assert.equal(await p.evaluate(()=>window.__contexts.length),0);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await screenshot(p,'experience-mobile-onboarding');
  }finally{await s.close();}
  await b.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
});

test('sound, volume, mascot and motion choices persist per account without autoplay on reload',async()=>{
  const s=await pageFor(),p=s.page;
  try {
    const me=await a.request('/me');await settings(p);
    await p.getByLabel('Âm thanh nền',{exact:true}).check();await p.waitForFunction(()=>experience.state().musicPlaying);
    await p.getByLabel('Hiệu ứng âm thanh',{exact:true}).check();await p.getByLabel('Giảm chuyển động',{exact:true}).check();
    const volume=p.getByLabel('Âm lượng nền',{exact:true});await volume.focus();await volume.press('Home');await volume.press('ArrowRight');
    await p.getByLabel('Hiện nhân vật đồng hành',{exact:true}).uncheck();assert.equal(await p.locator('.companion').isVisible(),false);
    assert.equal(await p.evaluate(()=>experience.state().preferences.musicVolume),.01);
    await p.reload();await p.locator('.experience-settings').waitFor();assert.equal(await p.evaluate(()=>window.__contexts.length),0);
    assert.equal(await p.evaluate(()=>experience.state().musicPlaying),false);await settings(p);
    assert.equal(await p.getByLabel('Âm thanh nền',{exact:true}).isChecked(),true);assert.equal(await volume.inputValue(),'1');
    assert.equal(await p.locator('.companion').isVisible(),false);assert.equal(await p.evaluate(()=>document.documentElement.dataset.experienceMotion),'reduced');
    await s.context.addCookies([{name:'ee_session',value:b.cookie.split('=')[1],url:server.base}]);await p.reload();await p.getByRole('heading',{name:'Chào Other Learner!'}).waitFor();await settings(p);
    assert.equal(await p.getByLabel('Âm thanh nền',{exact:true}).isChecked(),false);assert.equal(await p.locator('.companion').isVisible(),true);
    assert.equal(await p.evaluate(id=>JSON.parse(localStorage.getItem(`english-path.experience.${id}`)).music,me.id),true);
    await screenshot(p,'experience-desktop-settings');
  }finally{await s.close();}
});

test('music yields to real app speech, recorder, playback, hidden tab and navigation',async()=>{
  const s=await pageFor(),p=s.page;
  try {
    await settings(p);await p.getByLabel('Âm thanh nền',{exact:true}).check();await p.waitForFunction(()=>experience.state().musicPlaying);
    await p.getByRole('button',{name:'Từ vựng',exact:true}).click();await p.getByRole('button',{name:'Nghe phát âm',exact:true}).first().click();
    assert.ok(await p.evaluate(()=>experience.state().blocked.includes('speech')));assert.equal(await p.evaluate(()=>experience.state().musicPlaying),false);
    await p.evaluate(()=>window.__pendingSpeech.at(-1).onend());await p.waitForFunction(()=>experience.state().musicPlaying);
    await p.getByRole('button',{name:'Luyện Nói',exact:true}).click();await p.getByRole('button',{name:'Mở đề',exact:true}).first().click();await p.getByRole('button',{name:'● Ghi âm',exact:true}).click();
    await p.waitForFunction(()=>experience.state().blocked.includes('recording'));assert.equal(await p.evaluate(()=>experience.state().musicNodes),0);
    await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
    await p.getByRole('button',{name:'Dừng ghi',exact:true}).click();assert.equal(await p.evaluate(()=>experience.state().musicPlaying),false);
    await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});await p.waitForFunction(()=>experience.state().musicPlaying);
    await p.locator('audio').evaluate(async n=>{n.loop=true;await n.play();});await p.waitForFunction(()=>experience.state().blocked.includes('playback'));assert.equal(await p.evaluate(()=>experience.state().musicPlaying),false);
    await p.locator('audio').evaluate(n=>n.pause());await p.waitForFunction(()=>experience.state().musicPlaying);
    await p.getByRole('button',{name:'Tổng quan',exact:true}).click();await p.getByRole('heading',{name:'Chào Pip Learner!'}).waitFor();assert.ok(await p.evaluate(()=>window.__stoppedTracks>0));
    assert.deepEqual(await p.evaluate(()=>experience.state().blocked),[]);
  }finally{await s.close();}
});

test('exam pages suppress companion and all optional sound, then restore only the selected music',async()=>{
  const isolated=client(server.base);await isolated.request('/auth/login','POST',{username:'experience_a',password:'test-password-123'});
  const s=await pageFor(isolated),p=s.page;
  try {
    await settings(p);await p.getByLabel('Âm thanh nền',{exact:true}).check();await p.getByLabel('Hiệu ứng âm thanh',{exact:true}).check();
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click();await p.waitForFunction(()=>experience.state().blocked.includes('exam'));
    assert.equal(await p.locator('.companion').isVisible(),false);assert.equal(await p.evaluate(()=>experience.state().musicNodes),0);
    await p.evaluate(()=>experience.feedback('goal','Must remain hidden','exam-feedback'));
    assert.equal(await p.evaluate(()=>experience.state().effectNodes),0);await settings(p);assert.equal(await p.getByRole('button',{name:'Thử hiệu ứng',exact:true}).isDisabled(),true);
    await p.getByLabel('Âm thanh nền',{exact:true}).uncheck();await p.getByRole('button',{name:'Tổng quan',exact:true}).click();await p.getByRole('heading',{name:'Chào Pip Learner!'}).waitFor();
    assert.equal(await p.evaluate(()=>experience.state().musicPlaying),false);assert.equal(await p.locator('.companion').isVisible(),true);
    await p.getByRole('button',{name:'Đăng xuất',exact:true}).click();await p.getByRole('button',{name:'Đăng nhập',exact:true}).waitFor();assert.ok(await p.evaluate(()=>window.__contexts.every(c=>c.state==='closed')));
  }finally{await s.close();}
});

test('quiz feedback changes companion states and completes a learning batch without replaying effects',async()=>{
  const s=await pageFor(),p=s.page;
  try {
    await settings(p);await p.getByLabel('Hiệu ứng âm thanh',{exact:true}).check();
    await p.getByRole('button',{name:'Khóa từ vựng',exact:true}).click();await p.getByRole('button',{name:'Mở khóa',exact:true}).first().click();await p.getByRole('button',{name:'Xem bài',exact:true}).first().click();await p.getByRole('button',{name:/Học nhóm 5 từ/}).click();
    for(let i=0;i<5;i++){await p.getByRole('button',{name:'Lật thẻ',exact:true}).click();await p.getByRole('button',{name:'Thẻ tiếp',exact:true}).click();}
    await p.getByRole('button',{name:'Bắt đầu kiểm tra',exact:true}).click();let first=true,lastKey;
    for(let turn=0;turn<6;turn++){
      await p.locator('#view > .stack > .card').waitFor();const row=server.db.prepare('SELECT id,state_json FROM course_sessions ORDER BY id DESC LIMIT 1').get(),state=JSON.parse(row.state_json),q=state.question,w=words.find(w=>w.id===q.word_id),correct=q.kind==='en2vi'?w.meaning_vi:w.term;
      if(q.kind==='vi2en'){await p.getByLabel('Từ tiếng Anh',{exact:true}).fill(first?'__wrong__':correct);await p.getByRole('button',{name:'Kiểm tra',exact:true}).click();}
      else await p.getByRole('button',{name:first?q.options.find(v=>v!==correct):correct,exact:true}).click();
      await p.getByRole('button',{name:'Tiếp tục',exact:true}).waitFor();lastKey=`course:${row.id}:${state.turn}`;
      assert.equal(await p.getByRole('button',{name:'Tiếp tục',exact:true}).evaluate(n=>document.activeElement===n),true);
      if(first){assert.equal(await p.locator('.companion').getAttribute('data-state'),'encourage');first=false;}
      else assert.ok(['cheer','complete'].includes(await p.locator('.companion').getAttribute('data-state')));
      assert.ok(await p.evaluate(()=>experience.state().effectNodes>0));await p.getByRole('button',{name:'Tiếp tục',exact:true}).click();
    }
    await p.getByRole('heading',{name:'Hoàn thành lượt học!',exact:true}).waitFor();assert.equal(await p.locator('.companion').getAttribute('data-state'),'complete');
    const message=await p.locator('.companion-message').textContent();await p.evaluate(key=>experience.feedback('complete','Must not repeat',key),lastKey);assert.equal(await p.locator('.companion-message').textContent(),message);
    await screenshot(p,'experience-completed-batch');
  }finally{await s.close();}
});

test('procedural audio renders real samples offline and recording priority renders silence',async()=>{
  const s=await pageFor(),p=s.page;
  try {
    const results=await p.evaluate(async()=>{
      async function render(prefs,recording=false){
        const offline=new OfflineAudioContext(1,44100,44100),intervals=new Map();let id=0;
        class OfflineSink {
          constructor(){this.destination=offline.destination;this.closed=false;}
          get state(){return this.closed?'closed':'running';}get currentTime(){return offline.currentTime;}
          createGain(){return offline.createGain();}createOscillator(){return offline.createOscillator();}
          async resume(){}async close(){this.closed=true;}
        }
        const sound=EnglishPathExperience.createSound({AudioContext:OfflineSink,preferences:prefs,timers:{setInterval(fn){intervals.set(++id,fn);return id;},clearInterval(key){intervals.delete(key);}}});
        await sound.unlock();if(prefs.sfx)sound.effect('complete','offline');if(recording)sound.hold('recording');
        const buffer=await offline.startRendering(),samples=buffer.getChannelData(0);let energy=0,peak=0;for(const sample of samples){energy+=Math.abs(sample);peak=Math.max(peak,Math.abs(sample));}
        sound.dispose();return {energy,peak,samples:samples.length,loopsAfterDispose:intervals.size};
      }
      return {off:await render({}),music:await render({music:true}),effect:await render({sfx:true}),recording:await render({music:true,sfx:true},true)};
    });
    assert.equal(results.off.energy,0);assert.equal(results.recording.energy,0);
    assert.ok(results.music.energy>1);assert.ok(results.effect.energy>1);
    for(const result of Object.values(results)){assert.equal(result.samples,44100);assert.ok(result.peak<1);assert.equal(result.loopsAfterDispose,0);}
  }finally{await s.close();}
});

test('a denied microphone request releases music and offers the transcript fallback',async()=>{
  const s=await pageFor(),p=s.page;
  try {
    await settings(p);await p.getByLabel('Âm thanh nền',{exact:true}).check();await p.waitForFunction(()=>experience.state().musicPlaying);
    await p.getByRole('button',{name:'Luyện Nói',exact:true}).click();await p.getByRole('button',{name:'Mở đề',exact:true}).first().click();
    await p.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied by test','NotAllowedError');};});
    await p.getByRole('button',{name:'● Ghi âm',exact:true}).click();
    await p.getByText('Chưa được phép dùng micro. Bạn có thể cấp quyền cho trang hoặc tự nhập transcript.',{exact:true}).waitFor();
    assert.equal(await p.evaluate(()=>experience.state().blocked.includes('recording')),false);assert.equal(await p.evaluate(()=>experience.state().musicPlaying),true);
    assert.equal(await p.getByRole('button',{name:'● Ghi âm',exact:true}).isDisabled(),false);
    await p.getByLabel('Transcript có thể chỉnh sửa',{exact:true}).fill('I can still practise using text.');
  }finally{await s.close();}
});
