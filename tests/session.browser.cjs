// Chromium + real Rust API: "Học ngay" runs today's queue from one dashboard tap to the summary (TOEIC and HSK), survives a
// reload and an offline tap, and M5 counts one tap to the first question and at most 3 navigation taps for the whole run.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
let server,browser;const users={};
before(async()=>{
  server=await startServer();
  for(const [key,exam,target,daily_minutes] of [['en','toeic',750,45],['zh','hsk',3,15],['old','toeic',750,45]]){
    const c=client(server.base);
    await c.request('/auth/register','POST',{username:`ss_ui_${key}`,password:'test-password-123',display_name:key},201);
    await c.request('/profile','PUT',{exam,target,daily_minutes});
    users[key]={api:c,id:(await c.request('/me')).id};
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();});

async function open(key){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:users[key].api.cookie.split('=')[1],url:server.base}]);
  const page=await context.newPage();page.setDefaultTimeout(15000);
  // Words shown before a course quiz, so the quiz can be answered right (a wrong word comes back).
  const words=new Map();
  page.on('response',async r=>{if(r.request().method()==='POST'&&r.url().endsWith('/api/course-sessions')){try{for(const w of (await r.json()).preview||[])words.set(w.id,w);}catch{/* not JSON */}}});
  await page.goto(server.base+'/#/dashboard');await page.locator('main h1').waitFor();
  return {context,page,words};
}
const lastTtfq=async id=>{for(let i=0;i<50;i++){const row=server.db.prepare("SELECT ms,taps FROM ux_events WHERE user_id=? AND kind='ttfq' ORDER BY id DESC LIMIT 1").get(id);if(row)return row;await new Promise(r=>setTimeout(r,100));}return null;};
const visible=async locator=>(await locator.count())>0&&await locator.first().isVisible();
// Clicks and waits until the app has drawn a new screen (shell() replaces #view).
async function advance(page,action){
  await page.evaluate(()=>{window.__ssView=document.querySelector('#view');});
  await action();
  await page.waitForFunction(()=>!window.__ssView?.isConnected);
  await page.locator('main h1').waitFor();
}

// Clicks a button whose handler loads the next screen part, and waits until that button is gone: a poll in between
// would still see the old, disabled control (and the next question already stored on the server).
async function clickGone(locator){const handle=await locator.first().elementHandle();await handle.click();await handle.waitForElementState('hidden');}

async function answerCourse(page,words){
  const state=JSON.parse(server.db.prepare('SELECT state_json FROM course_sessions ORDER BY id DESC LIMIT 1').get().state_json),q=state.question,w=words.get(q.word_id)||{};
  if(q.kind==='write'){
    if(await visible(page.getByRole('button',{name:'Viết trên giấy, tự chấm'})))await page.getByRole('button',{name:'Viết trên giấy, tự chấm'}).click();
    await page.getByRole('button',{name:'Lật thẻ',exact:true}).click();await page.getByRole('button',{name:'Nhớ (2)'}).click();
  }else{
    const answer=['en2vi','zh2vi'].includes(q.kind)?w.meaning_vi:q.kind==='pinyin'?(w.zh?.pinyin||w.term):w.term;
    const input=page.locator('#view form input:not([type=radio])');
    if(await visible(input)){await input.first().fill(String(answer||'x'));await page.getByRole('button',{name:'Kiểm tra',exact:true}).click();}
    else await page.locator('#view [data-kb-choices]').getByRole('button',{name:q.options.includes(answer)?answer:q.options[0],exact:true}).first().click();
  }
  // Every answer ends on its feedback; only then does the card show the server's next question.
  await clickGone(page.getByRole('button',{name:'Tiếp tục',exact:true}));
}

// Drives the run like a learner: answer what is on screen, then the session's own Tiếp. Never touches menus or back buttons.
async function drive(page,words,{context,reload=false,offline=false}={}){
  const seen={items:0,course:false,keyboard:0,reloaded:false,offline:false};
  for(let guard=0;guard<300;guard++){
    if(await page.locator('main h1').textContent()==='Xong phiên Học ngay')return seen;
    const bar=page.locator('#view > .session-bar'),next=bar.locator('.session-next');
    await bar.waitFor();
    const submit=page.getByRole('button',{name:'Nộp bài & xem lời giải'});
    if(await visible(submit)){
      assert.equal(await page.getByRole('button',{name:'← Chọn phần khác'}).count(),0,'no way back to the section list inside the flow');
      for(const area of await page.locator('#view form textarea').all())await area.fill('evidence');
      await advance(page,()=>submit.click());
      await page.getByText('Hoàn thành bài luyện',{exact:true}).waitFor();
      await page.waitForFunction(()=>{const b=document.querySelector('#view .session-next');return b&&!b.disabled;});
      seen.items++;
      if(reload&&!seen.reloaded){
        seen.reloaded=true;await page.reload();await page.getByText('Hoàn thành bài luyện',{exact:true}).waitFor();
        await page.waitForFunction(()=>{const b=document.querySelector('#view .session-next');return b&&!b.disabled;});
      }
      if(offline&&!seen.offline&&seen.items===2){
        seen.offline=true;await context.setOffline(true);
        await next.click();await page.locator('#notice').getByText(/Đang offline: "Học ngay"/).waitFor();
        assert.equal(await page.getByText('Hoàn thành bài luyện',{exact:true}).count(),1,'the result stays on screen');
        await context.setOffline(false);await page.waitForFunction(()=>{const b=document.querySelector('#view .session-next');return b&&!b.disabled;});
      }
      if(seen.items%2){seen.keyboard++;await advance(page,()=>page.keyboard.press('Enter'));}
      else await advance(page,()=>next.click());
      continue;
    }
    if(await visible(page.getByRole('heading',{name:'Hoàn thành lượt học!'}))){
      seen.course=true;assert.equal(await page.getByRole('button',{name:'Về khóa từ vựng'}).count(),0);
      await page.waitForFunction(()=>document.activeElement?.classList.contains('session-next'));
      await advance(page,()=>next.click());continue;
    }
    if(await visible(page.getByRole('button',{name:'Lật thẻ',exact:true}))&&await visible(page.getByRole('button',{name:'Mình đã thuộc từ này'}))){
      await page.getByRole('button',{name:'Lật thẻ',exact:true}).click();await page.getByRole('button',{name:'Thẻ tiếp',exact:true}).click();continue;
    }
    if(await visible(page.getByRole('button',{name:'Bắt đầu kiểm tra'}))){await clickGone(page.getByRole('button',{name:'Bắt đầu kiểm tra'}));continue;}
    if(await visible(page.locator('#view > .stack > .card [data-kb-choices] button:enabled, #view > .stack > .card form input:enabled'))){await answerCourse(page,words);continue;}
    if(await visible(bar.getByRole('button',{name:'Xong, tiếp'}))){await advance(page,()=>bar.getByRole('button',{name:'Xong, tiếp'}).click());continue;}
    await page.waitForTimeout(100);
  }
  throw new Error('run did not finish');
}

test('before: the section list needs two taps to the first question and two per item',async()=>{
  const {context,page}=await open('old');
  try{
    await page.locator('.primary-nav [data-nav="practice"]').click();
    await page.getByRole('button',{name:'Luyện phần này →'}).first().click();
    await page.locator('#view .question').first().waitFor();
    const row=await lastTtfq(users.old.id);
    assert.equal(row.taps,2);
    await page.getByRole('button',{name:'← Chọn phần khác'}).waitFor();
  }finally{await context.close();}
});

test('TOEIC: from the dashboard to the first question, the whole 45-minute day without navigating',async()=>{
  const {context,page,words}=await open('en');
  try{
    const start=page.getByRole('button',{name:'Học ngay',exact:true});
    await start.waitFor();
    assert.equal(await page.locator('#view .home-overview').evaluate(node=>node.open),false);
    const ms=await page.evaluate(()=>new Promise(resolve=>{
      const t=performance.now(),ob=new MutationObserver(()=>{if(document.querySelector('#view .question,#view [data-kb-choices]')){ob.disconnect();resolve(performance.now()-t);}});
      ob.observe(document.body,{subtree:true,childList:true});
      [...document.querySelectorAll('#view button')].find(b=>b.textContent.trim()==='Học ngay').click();
    }));
    assert.ok(ms<1500,`tap → first question ${Math.round(ms)} ms`);
    // The one-tap action is visible without opening the collapsed plan.
    const ttfq=await lastTtfq(users.en.id);assert.equal(ttfq.taps,1);
    await page.locator('#view > .session-bar').getByText(/Học ngay · Bước 1\//).waitFor();
    const seen=await drive(page,words,{context,reload:true,offline:true});
    assert.ok(seen.items>=4&&seen.course&&seen.reloaded&&seen.offline&&seen.keyboard>=1,JSON.stringify(seen));
    const run=server.db.prepare("SELECT status,nav_taps,flow_taps,steps_json FROM study_runs WHERE user_id=?").get(users.en.id);
    assert.equal(run.status,'done');
    assert.ok(run.nav_taps>=1&&run.nav_taps<=3,`navigation taps ${run.nav_taps}`);
    assert.ok(JSON.parse(run.steps_json).reduce((n,s)=>n+s.minutes,0)>=40,'a full day was queued');
    const event=server.db.prepare("SELECT taps FROM ux_events WHERE user_id=? AND kind='session'").get(users.en.id);
    assert.equal(event.taps,run.nav_taps);
    console.log(`# en: tap→question ${Math.round(ms)} ms, app open→question ${ttfq.ms} ms / ${ttfq.taps} tap; run nav ${run.nav_taps}, flow ${run.flow_taps}, items ${seen.items}`);
    // The dashboard offers more once the day is done.
    await advance(page,()=>page.getByRole('button',{name:'Về Hôm nay'}).click());
    await page.getByText('Đã xong phiên hôm nay · bấm để học thêm').waitFor();
  }finally{await context.close();}
});

test('HSK: the same one-tap run with Chinese items and course words',async()=>{
  const {context,page,words}=await open('zh');
  try{
    await advance(page,()=>page.getByRole('button',{name:'Học ngay'}).click());
    const ttfq=await lastTtfq(users.zh.id);assert.equal(ttfq.taps,1);
    // Stop keeps the step; the dashboard resumes it.
    const step=server.db.prepare('SELECT step FROM study_runs WHERE user_id=?').get(users.zh.id).step;
    await advance(page,()=>page.locator('#view > .session-bar').getByRole('button',{name:'Dừng'}).click());
    await advance(page,()=>page.getByRole('button',{name:'Học ngay'}).click());
    assert.equal(server.db.prepare('SELECT step FROM study_runs WHERE user_id=?').get(users.zh.id).step,step);
    const seen=await drive(page,words);
    assert.ok(seen.items>=2&&seen.course,JSON.stringify(seen));
    const run=server.db.prepare("SELECT status,nav_taps,flow_taps FROM study_runs WHERE user_id=?").get(users.zh.id);
    assert.equal(run.status,'done');
    // Học ngay twice and Dừng once.
    assert.ok(run.nav_taps<=3,`navigation taps ${run.nav_taps}`);
    console.log(`# zh: run nav ${run.nav_taps}, flow ${run.flow_taps}, items ${seen.items}`);
  }finally{await context.close();}
});
