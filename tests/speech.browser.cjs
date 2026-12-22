const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),{startServer,client}=require('./real-server.cjs');
let server,browser,api;
before(async()=>{if(process.env.RUN_LOCAL_TTS!=='1')return;server=await startServer({localTts:true});api=client(server.base);await api.request('/auth/register','POST',{username:'model_browser',password:'test-password-123',display_name:'Voice Learner'},201);await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});});
after(async()=>{await browser?.close();await server?.stop();});
test('browser plays model WAV and cancellation prevents delayed audio after navigation',{skip:process.env.RUN_LOCAL_TTS!=='1',timeout:120000},async()=>{
  const context=await browser.newContext();await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  await context.addInitScript(()=>{window.modelPlays=[];window.browserSpeechCalls=0;const original=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){window.modelPlays.push(this.src);return original.call(this);};speechSynthesis.speak=()=>window.browserSpeechCalls++;});
  const p=await context.newPage(),errors=[];p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));
  try{
    await p.goto(server.base);await p.getByRole('heading',{name:'Chào Voice Learner!',exact:true}).waitFor();await p.getByRole('button',{name:'Từ vựng',exact:true}).click();
    const response=p.waitForResponse(r=>r.url().endsWith('/api/speech')&&r.request().method()==='POST');await p.getByRole('button',{name:'Nghe phát âm',exact:true}).first().click({noWaitAfter:true});const r=await response;assert.equal(r.status(),200);const audio=await r.json();assert.equal(audio.engine,'supertonic3');
    await p.waitForFunction(()=>window.modelPlays.length>=1);assert.equal(await p.evaluate(()=>window.browserSpeechCalls),0);assert.ok((await p.evaluate(()=>window.modelPlays))[0].includes('/api/speech/'));
    await p.getByRole('button',{name:'Tổng quan',exact:true}).click();const count=await p.evaluate(()=>window.modelPlays.length);
    let release;const waiting=new Promise(r=>release=r);await p.route('**/api/speech',async route=>{await waiting;try{await route.fulfill({json:audio});}catch{}});
    await p.getByRole('button',{name:'Từ vựng',exact:true}).click();await p.getByRole('button',{name:'Nghe phát âm',exact:true}).first().click({noWaitAfter:true});await p.getByRole('status').filter({hasText:'đang tạo lời đọc'}).waitFor();
    await p.getByRole('button',{name:'Tổng quan',exact:true}).click();release();await p.waitForTimeout(200);assert.equal(await p.evaluate(()=>window.modelPlays.length),count);assert.equal(await p.evaluate(()=>window.browserSpeechCalls),0);assert.deepEqual(errors,[]);
  }finally{await context.close();}
});
