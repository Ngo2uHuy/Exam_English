const {test,before,after}=require('node:test');
const {openPage} = require('./nav-helper.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {course_words:words}=require('../content/englishmomo/course_words.json');
let server,browser,api;
before(async()=>{
  server=await startServer();api=client(server.base);
  await api.request('/auth/register','POST',{username:'course_browser',password:'test-password-123',display_name:'Kiểm tra thiết bị'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();});
async function pageFor(width=1280){
  const context=await browser.newContext({viewport:{width,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.base);await page.getByRole('heading',{name:'Hôm nay bạn muốn học gì?'}).waitFor();
  return {page,async close(){await context.close();assert.deepEqual(errors,[]);}};
}
async function screenshot(p,name){if(process.env.EXAM_ENGLISH_SCREENSHOT_DIR){fs.mkdirSync(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,{recursive:true});await p.screenshot({path:path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,name+'.png'),fullPage:true});}}

test('course catalog, native dropdown keyboard, input/button spacing and mobile layout',async()=>{
  for(const width of [1280,390]){
    const s=await pageFor(width),p=s.page;
    try{
      await openPage(p,'Đọc/nghe mở rộng');
      const fields=p.locator('#view > .field');assert.ok(await fields.count()>=2);
      const first=await fields.nth(0).boundingBox(),second=await fields.nth(1).boundingBox();assert.ok(second.y-first.y-first.height>=12);
      const select=fields.nth(0).locator('select');await select.focus();await select.press('ArrowDown');await select.press('Enter');
      assert.ok(await select.evaluate(n=>getComputedStyle(n).backgroundImage!=='none'));
      await openPage(p,'Khóa từ vựng');
      const total=(await api.request('/courses')).courses.length;
      await p.locator('#view > p.card').filter({hasText:`${total} khóa`}).waitFor();
      assert.equal(await p.locator('#view > .grid > section').count(),total);
      await p.getByLabel('Tìm khóa học',{exact:true}).fill('1000 TỪ CƠ BẢN');
      assert.equal(await p.locator('#view > .grid > section').count(),1);
      await p.getByRole('button',{name:'Mở khóa',exact:true}).click();await p.getByLabel('Tìm bài học').waitFor();
      const image=p.locator('img.course-image').first();await image.scrollIntoViewIfNeeded();await p.waitForFunction(()=>document.querySelector('img.course-image')?.naturalWidth>0);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await screenshot(p,`courses-${width}`);
      await p.getByRole('button',{name:'Xem bài',exact:true}).first().click();
      await p.getByRole('button',{name:/Học nhóm 5 từ/}).waitFor();
      const spacing=await p.locator('#view .card.stack').first().evaluate(n=>{
        const btn=n.querySelector('button'),prev=btn.previousElementSibling;return btn.getBoundingClientRect().top-prev.getBoundingClientRect().bottom;
      });assert.ok(spacing>=12);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await screenshot(p,`course-lesson-${width}`);
    }finally{await s.close();}
  }
});

test('real browser previews five words, marks known, retries a mistake and saves to notebook',async()=>{
  const s=await pageFor(),p=s.page;
  try{
    await openPage(p,'Khóa từ vựng');await p.getByRole('button',{name:'Mở khóa',exact:true}).first().click();
    await p.getByRole('button',{name:'Xem bài',exact:true}).first().click();await p.getByRole('button',{name:/Học nhóm 5 từ/}).click();
    await p.getByRole('button',{name:'Mình đã thuộc từ này',exact:true}).click();
    for(let i=0;i<4;i++){await p.getByRole('button',{name:'Lật thẻ',exact:true}).click();await p.getByRole('button',{name:'Thẻ tiếp',exact:true}).click();}
    await p.getByRole('button',{name:'Bắt đầu kiểm tra',exact:true}).click();
    let deliberatelyWrong=false;
    for(let turn=0;turn<6;turn++){
      const complete=p.getByRole('heading',{name:'Hoàn thành lượt học!',exact:true});
      if(await complete.count())break;
      await p.locator('#view > .stack > .card').waitFor();
      const row=server.db.prepare('SELECT state_json FROM course_sessions ORDER BY id DESC LIMIT 1').get();
      const state=JSON.parse(row.state_json),q=state.question,w=words.find(w=>w.id===q.word_id),answer=q.kind==='en2vi'?w.meaning_vi:w.term;
      if(q.kind==='vi2en'){
        await p.getByLabel('Từ tiếng Anh',{exact:true}).fill(deliberatelyWrong?answer:'__wrong__');await p.getByRole('button',{name:'Kiểm tra',exact:true}).click();
      }else{
        const choice=!deliberatelyWrong?q.options.find(v=>v!==answer):answer;await p.getByRole('button',{name:choice,exact:true}).click();
      }
      if(!deliberatelyWrong){await p.getByRole('heading',{name:'Chưa đúng — từ này sẽ quay lại',exact:true}).waitFor();deliberatelyWrong=true;}
      await p.getByRole('button',{name:'Tiếp tục',exact:true}).click();
      await p.waitForFunction(()=>document.querySelector('#view')?.textContent.includes('Hoàn thành lượt học!')||!document.querySelector('#view')?.textContent.includes('Tiếp tục'));
    }
    await p.getByRole('heading',{name:'Hoàn thành lượt học!',exact:true}).waitFor();assert.ok(deliberatelyWrong);
    await screenshot(p,'course-quiz-complete');
    await p.getByRole('button',{name:'Về khóa từ vựng',exact:true}).click();await p.getByRole('button',{name:'Sổ tay từ đã học',exact:true}).click();
    await p.getByText('5 mục từ đã học',{exact:true}).waitFor();assert.equal(await p.locator('#view > .grid > section').count(),5);
    const term=words.find(w=>server.db.prepare('SELECT 1 FROM course_cards WHERE word_id=?').get(w.id)).term;
    const search=p.getByLabel('Tìm từ hoặc nghĩa',{exact:true});await search.fill(term);
    const response=p.waitForResponse(r=>{const url=new URL(r.url());return url.pathname==='/api/courses/notebook'&&url.searchParams.get('q')===term;});
    await p.getByRole('button',{name:'Tìm trong sổ tay',exact:true}).click();
    const result=await response;assert.equal(result.status(),200);const data=await result.json();assert.ok(data.total>=1,term);
    await p.getByRole('heading',{name:data.words[0].term,exact:true}).first().waitFor();
    assert.equal(await p.locator('#view > .grid > section').count(),data.words.length);
  }finally{await s.close();}
});
