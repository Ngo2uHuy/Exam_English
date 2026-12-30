const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openPage}=require('./nav-helper.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),{startServer,client}=require('./real-server.cjs'),data=require('../content/grammar/irregular_verbs.json');
let server,browser,api;
before(async()=>{server=await startServer();api=client(server.base);await api.request('/auth/register','POST',{username:'irr_browser',password:'test-password-123',display_name:'Verb Learner'},201);await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});});
after(async()=>{await browser?.close();await server?.stop();});
async function open(width){const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));await page.goto(server.base);await page.getByRole('heading',{name:'Hôm nay bạn muốn học gì?',exact:true}).waitFor();await openPage(page,'Game ngữ pháp');await page.getByRole('button',{name:'Mở game động từ',exact:true}).click();await page.getByRole('heading',{name:'Động từ bất quy tắc',exact:true}).waitFor();return{page,async close(){await context.close();assert.deepEqual(errors,[]);}};}
const mode=(p,name)=>p.locator('.grammar-modes > section').filter({has:p.getByRole('heading',{name,exact:true})}).getByRole('button').click();
const current=()=>{const state=JSON.parse(server.db.prepare('SELECT state_json FROM grammar_sessions ORDER BY id DESC LIMIT 1').get().state_json);return{state,verb:data.irregular_verbs.find(v=>v.id===state.current.id)};};
const fits=async p=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
async function shot(p,name){if(process.env.EXAM_ENGLISH_SCREENSHOT_DIR){fs.mkdirSync(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,{recursive:true});await p.screenshot({path:path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,name+'.png'),fullPage:true});}}

test('learn a group, type V2/V3 with Enter on desktop and mobile',async()=>{
  for(const width of [1280,390]){const s=await open(width),p=s.page;try{
    await fits(p);await shot(p,`irregular-hub-${width}`);
    await p.locator('.grammar-topics > section').filter({has:p.getByRole('heading',{name:/^ABC · i/})}).getByRole('button',{name:'Học nhóm này',exact:true}).click();
    await p.locator('.irr-examples li').first().waitFor();await p.getByRole('button',{name:'Bắt đầu luyện nhóm',exact:true}).click();
    await p.getByRole('button',{name:'Kiểm tra câu',exact:true}).waitFor();const {verb}=current();
    await p.getByLabel('V2 (quá khứ)',{exact:true}).fill(verb.past[0]);await p.getByLabel('V3 (phân từ)',{exact:true}).fill(verb.participle[0]);await p.keyboard.press('Enter');
    await p.getByRole('heading',{name:'Chính xác!',exact:true}).waitFor();await fits(p);await shot(p,`irregular-type-${width}`);
    await p.getByRole('button',{name:'Câu tiếp theo',exact:true}).click();await p.getByLabel('V2 (quá khứ)',{exact:true}).waitFor();
  }finally{await s.close();}}
});
test('multiple choice, gap, listening and the sprint run on a phone',async()=>{
  const s=await open(390),p=s.page;try{
    await mode(p,'Trắc nghiệm');await p.locator('.irr-choices').waitFor();let {state,verb}=current();
    await p.locator('.irr-choices').getByRole('button',{name:verb[state.current.participle?'participle':'past'][0],exact:true}).click();await p.getByRole('heading',{name:'Chính xác!',exact:true}).waitFor();
    for(const [name,label] of [['Điền vào câu','Dạng còn thiếu'],['Nghe rồi gõ','V2 (quá khứ)']]){
      await p.getByRole('button',{name:'← Động từ bất quy tắc',exact:true}).click();await mode(p,name);await p.getByLabel(label,{exact:true}).waitFor();await fits(p);
    }
    await p.getByRole('button',{name:'← Động từ bất quy tắc',exact:true}).click();await mode(p,'Nước rút 60 giây');await p.locator('.irr-timer').filter({hasText:/Còn \d+ giây/}).waitFor();
    await p.locator('.irr-choices button').first().click();await p.locator('.irr-last').waitFor();await fits(p);await shot(p,'irregular-sprint');
    // Ending the clock on the server closes the round with the next answer.
    const row=server.db.prepare('SELECT id,state_json FROM grammar_sessions ORDER BY id DESC LIMIT 1').get(),ended=JSON.parse(row.state_json);ended.deadline=Date.now()-10000;server.db.prepare('UPDATE grammar_sessions SET state_json=? WHERE id=?').run(JSON.stringify(ended),row.id);
    await p.locator('.irr-choices button').first().click();await p.getByRole('heading',{name:/^Đúng lần đầu \d+\/\d+ từ$/}).waitFor();
  }finally{await s.close();}
});
