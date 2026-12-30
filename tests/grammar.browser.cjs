const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openPage} = require('./nav-helper.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),{startServer,client}=require('./real-server.cjs'),data=require('../content/grammar/games.json');
let server,browser,api;
before(async()=>{server=await startServer();api=client(server.base);await api.request('/auth/register','POST',{username:'grammar_browser',password:'test-password-123',display_name:'Game Learner'},201);await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});});
after(async()=>{await browser?.close();await server?.stop();});
async function session(width=1280){const context=await browser.newContext({viewport:{width,height:900}});await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));await page.goto(server.base);await page.getByRole('heading',{name:'Hôm nay bạn muốn học gì?',exact:true}).waitFor();return{page,async close(){await context.close();assert.deepEqual(errors,[]);}};}
async function hub(p){await openPage(p,'Game ngữ pháp');await p.getByLabel('Chủ điểm ngữ pháp',{exact:true}).waitFor();}
async function start(p,topic,name){await hub(p);await p.getByLabel('Chủ điểm ngữ pháp',{exact:true}).selectOption(topic);await p.locator('.grammar-modes > section').filter({has:p.getByRole('heading',{name,exact:true})}).getByRole('button',{name:'Bắt đầu chơi',exact:true}).click();await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).waitFor();}
function current(){const r=server.db.prepare('SELECT id,state_json FROM grammar_sessions ORDER BY id DESC LIMIT 1').get();return{id:r.id,...JSON.parse(r.state_json)};}
async function shot(p,name){if(process.env.EXAM_ENGLISH_SCREENSHOT_DIR){fs.mkdirSync(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,{recursive:true});await p.screenshot({path:path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,name+'.png'),fullPage:true});}}
test('grammar hub and sentence tokens fit desktop/mobile and are keyboard accessible',async()=>{
  for(const width of [1280,390]){const s=await session(width),p=s.page;try{
    await start(p,'agreement','Xếp câu đúng');const state=current(),e=data.grammar_exercises.find(e=>e.id===state.current.id),used=new Set();
    for(const token of e.tokens){const i=state.current.tokens.findIndex((v,i)=>v===token&&!used.has(i));used.add(i);const b=p.locator('.grammar-tokens > button').nth(i);await b.focus();await b.press('Enter');}
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await shot(p,`grammar-build-${width}`);
    await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).click();await p.getByRole('heading',{name:'Chính xác!',exact:true}).waitFor();await p.getByText(`Mẫu đúng: ${e.answers[0]}`,{exact:true}).waitFor();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await s.close();}}
});
test('choice game explains an error, persists on reload and retries without adding first-answer points',async()=>{
  const s=await session(),p=s.page;try{
    await start(p,'past','Chọn dạng đúng');let state=current(),e=data.grammar_exercises.find(e=>e.id===state.current.id),wrong=state.current.choices.find(v=>v!==e.answers[0]);
    await p.getByLabel(wrong,{exact:true}).check();await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).click();await p.getByRole('heading',{name:'Cùng xem lại quy tắc',exact:true}).waitFor();await p.getByText('Câu này sẽ quay lại cuối lượt để bạn thử nhớ lại.',{exact:true}).waitFor();
    await p.reload();await p.locator('main h1').waitFor();await p.evaluate(()=>{location.hash='#/dashboard';});await p.getByRole('heading',{name:'Hôm nay bạn muốn học gì?',exact:true}).waitFor();await hub(p);await p.getByRole('button',{name:'Tiếp tục lượt đang chơi',exact:true}).click();
    for(let n=0;n<5;n++){
      await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).waitFor();state=current();e=data.grammar_exercises.find(e=>e.id===state.current.id);await p.getByLabel(e.answers[0],{exact:true}).check();await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).click();
      await p.locator('.grammar-feedback').waitFor();const complete=p.getByRole('button',{name:'Xem kết quả lượt chơi',exact:true});if(await complete.count()){await complete.click();break;}await p.getByRole('button',{name:'Câu tiếp theo',exact:true}).click();
    }
    await p.getByRole('heading',{name:'Đúng lần đầu 2/3 câu',exact:true}).waitFor();await shot(p,'grammar-completion');
  }finally{await s.close();}
});
test('correction game accepts a valid authored alternative and opens review from mistakes',async()=>{
  const s=await session(390),p=s.page;try{
    await start(p,'connectors','Thám tử sửa lỗi');const state=current(),e=data.grammar_exercises.find(e=>e.id===state.current.id);
    await p.getByLabel('Câu đã sửa',{exact:true}).fill(e.answers.at(-1));await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).click();await p.getByRole('heading',{name:'Chính xác!',exact:true}).waitFor();
    await shot(p,'grammar-fix-feedback');await p.getByRole('button',{name:'← Game ngữ pháp',exact:true}).click();await p.getByLabel('Chủ điểm ngữ pháp',{exact:true}).selectOption('past');await p.getByRole('button',{name:'Mở lượt ôn',exact:true}).click();await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).waitFor();
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await s.close();}
});
