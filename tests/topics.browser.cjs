// Chromium + actual Rust API + isolated SQLite; no physical audio claims.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const catalog=require('../content/topics/catalog.json'),content=require('../content/topics/foundation.json');
let server,browser,api;
before(async()=>{
  server=await startServer();api=client(server.base);
  await api.request('/auth/register','POST',{username:'topics_browser',password:'test-password-123',display_name:'Topic Learner'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();});
async function session(width=1280){
  const context=await browser.newContext({viewport:{width,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.base);await page.getByRole('heading',{name:'Chào Topic Learner!',exact:true}).waitFor();
  return {page,async close(){await context.close();assert.deepEqual(errors,[]);}};
}
async function searchTopic(p,term){
  await p.getByRole('button',{name:'Chủ đề & lĩnh vực',exact:true}).click();
  await p.getByLabel('Tìm chủ đề Việt/Anh',{exact:true}).fill(term);
  await p.getByRole('status').filter({hasText:'1 chủ đề khớp'}).waitFor();
  await p.getByRole('button',{name:'Mở chủ đề',exact:true}).click();
  await p.getByRole('button',{name:'Học 5 từ theo chủ đề',exact:true}).waitFor();
}
async function shot(p,name){if(process.env.EXAM_ENGLISH_SCREENSHOT_DIR){fs.mkdirSync(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,{recursive:true});await p.screenshot({path:path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,name+'.png'),fullPage:true});}}
test('topics search, combined filters, keyboard dropdowns and mobile spacing',async()=>{
  for(const width of [1280,390]){
    const s=await session(width),p=s.page;
    try{
      await p.getByRole('button',{name:'Chủ đề & lĩnh vực',exact:true}).click();
      await p.getByRole('status').filter({hasText:'160 chủ đề khớp'}).waitFor();
      await p.getByLabel('Tìm chủ đề Việt/Anh',{exact:true}).fill('suc khoe');
      await p.getByRole('status').filter({hasText:'5 chủ đề khớp'}).waitFor();
      assert.equal(await p.locator('.topic-domain').count(),1);
      const search=p.getByLabel('Tìm chủ đề Việt/Anh',{exact:true});await search.fill('');
      await p.getByLabel('Lĩnh vực',{exact:true}).selectOption('science');
      await p.getByLabel('Mục đích',{exact:true}).selectOption('ielts');
      await p.getByLabel('Kỹ năng',{exact:true}).selectOption('reading');
      await p.getByLabel('Độ khó',{exact:true}).selectOption('3');
      await p.getByRole('status').filter({hasText:'5 có đủ gói từ vựng'}).waitFor();
      const level=p.getByLabel('Độ khó',{exact:true});await level.focus();await level.press('Home');await level.press('Enter');
      await p.getByLabel('Độ khó',{exact:true}).selectOption('1');
      await p.getByRole('status').filter({hasText:'0 chủ đề khớp'}).waitFor();
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(width===390){const boxes=await p.locator('.topic-filters .field').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{top:r.top,bottom:r.bottom};}));for(let i=1;i<boxes.length;i++)assert.ok(boxes[i].top-boxes[i-1].bottom>=12);}
      await shot(p,`topics-filters-${width}`);
      for(const label of ['Lĩnh vực','Mục đích','Kỹ năng','Độ khó'])await p.getByLabel(label,{exact:true}).selectOption('');
      await search.fill('basic contracts');await p.getByRole('status').filter({hasText:'1 chủ đề khớp'}).waitFor();
      await p.getByRole('button',{name:'Mở chủ đề',exact:true}).click();await p.getByRole('heading',{name:'Hợp đồng cơ bản',exact:true,level:1}).waitFor();
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await shot(p,`topic-detail-${width}`);
    }finally{await s.close();}
  }
});
test('topic opens the exact reading and returns with feedback and saved progress',async()=>{
  const s=await session(),p=s.page;
  try{
    await searchTopic(p,'privacy notice');const t=catalog.topics.find(t=>t.title_en==='Privacy'),item=content.items.find(i=>i.topic===t.id&&i.skill==='reading');
    await p.locator('article').filter({has:p.getByRole('heading',{name:`${t.title_vi} · Đọc`,exact:true})}).getByRole('button',{name:'Làm bài',exact:true}).click();
    await p.getByRole('heading',{name:item.title,exact:true}).waitFor();
    await p.getByLabel('Đáp án câu 1',{exact:true}).fill(item.questions[0].answer);
    const fields=p.locator('#view form fieldset');
    for(let i=0;i<2;i++)await fields.nth(i).locator('textarea').fill(item.questions[i].evidence);
    await fields.nth(1).locator(`input[value="${item.questions[1].answer}"]`).check();
    await p.getByRole('button',{name:'Nộp bài & xem lời giải',exact:true}).click();
    await p.getByRole('heading',{name:'2/2 câu trả lời đúng',exact:true}).waitFor();
    assert.equal(await p.getByText(/Điểm quy đổi tham khảo:/).count(),0);
    await p.getByRole('button',{name:'← Về chủ đề',exact:true}).click();await p.getByRole('button',{name:'Xem bài đã làm',exact:true}).waitFor();
    await p.getByText(/Đã làm 1\/4 bài/).waitFor();
    await p.getByRole('button',{name:'Xem bài đã làm',exact:true}).click();await p.getByRole('heading',{name:'2/2 câu trả lời đúng',exact:true}).waitFor();
    await shot(p,'topic-reading-feedback');
  }finally{await s.close();}
});
test('topic SRS can complete five shared words and return to the same topic',async()=>{
  const s=await session(),p=s.page;
  try{
    await searchTopic(p,'friends');await p.getByRole('button',{name:'Học 5 từ theo chủ đề',exact:true}).click();
    for(let n=0;n<5;n++){await p.getByRole('button',{name:'Mình đã thuộc từ này',exact:true}).click();}
    await p.getByRole('button',{name:'Bắt đầu kiểm tra',exact:true}).click();
    await p.getByRole('heading',{name:'Hoàn thành lượt học!',exact:true}).waitFor();
    await p.getByRole('button',{name:'Về chủ đề / học nhóm tiếp',exact:true}).click();
    await p.getByRole('heading',{name:'Bạn bè',exact:true,level:1}).waitFor();await p.getByText(/Đã học 5\/15 từ/).waitFor();
    await shot(p,'topic-srs-progress');
  }finally{await s.close();}
});
test('mock history survives empty localStorage in a new browser context and resumes its draft',async()=>{
  const draft=await api.request('/tests','POST',{exam:'toeic',skill:'reading',mode:'mini'});
  const s=await session(),p=s.page;
  try{
    assert.equal(await p.evaluate(()=>Object.keys(localStorage).filter(k=>!/^ep:(session|recent:)/.test(k)).length),0);
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click();
    await p.getByRole('button',{name:new RegExp(`^#${draft.attempt_id} ·`)}).click();
    await p.getByRole('button',{name:'Nộp bài',exact:true}).waitFor();
    const row=server.db.prepare('SELECT user_id FROM attempts WHERE id=?').get(draft.attempt_id);assert.ok(row.user_id);
    await shot(p,'server-test-history-resume');
  }finally{await s.close();}
});
