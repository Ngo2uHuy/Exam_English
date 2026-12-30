// E8 in Chromium: two hint levels appear while practising, the follow-up box shows only after submitting.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {hintContent}=require('./hints-fixture.cjs');
const fs=require('node:fs');
let server,stub,browser,api,content;
before(async()=>{
  stub=http.createServer((req,res)=>{req.resume();req.on('end',()=>{
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({id:'msg_test',type:'message',role:'assistant',model:'claude-opus-5-5',content:[{type:'text',text:JSON.stringify({answer_vi:'Vì đứng trước phân từ.'})}],stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}));
  });});
  await new Promise(resolve=>stub.listen(0,'127.0.0.1',resolve));
  content=hintContent();
  server=await startServer({env:{CONTENT_DIR:content,ANTHROPIC_API_KEY:'test-not-a-secret',ANTHROPIC_BASE_URL:`http://127.0.0.1:${stub.address().port}`}});
  api=client(server.base);
  await api.request('/auth/register','POST',{username:'hint_ui',password:'test-password-123',display_name:'Hint'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async()=>{await browser?.close();await server?.stop();fs.rmSync(content,{recursive:true,force:true});await new Promise(resolve=>stub.close(resolve));});

test('hint ladder then follow-up question',async()=>{
  const attempt=await api.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5',item_id:'fx-1'});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const page=await context.newPage();page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${server.base}/#/practice/${attempt.attempt_id}`);
  await page.getByRole('button',{name:'Gợi ý',exact:true}).click();
  await page.getByText(/^Gợi ý 1:/).waitFor();
  assert.equal(await page.getByRole('button',{name:'Hỏi AI'}).count(),0);
  await page.getByRole('button',{name:'Gợi ý thêm'}).click();
  await page.getByText(/^Gợi ý 2: Loại/).waitFor();
  assert.equal(await page.getByRole('button',{name:/^Gợi ý/}).isVisible().catch(()=>false),false);
  await page.locator('input[type=radio][value=C]').check();
  await page.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
  await page.getByText('Hoàn thành bài luyện',{exact:true}).waitFor();
  await page.getByText(/Đã dùng gợi ý/).waitFor();
  await page.getByLabel('Câu hỏi thêm cho AI').fill('Vì sao chọn trạng từ?');
  await page.getByRole('button',{name:'Hỏi AI'}).click();
  await page.getByText('Vì đứng trước phân từ.').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  const plain=await api.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5',item_id:'fx-3'});
  await page.goto(`${server.base}/#/practice/${plain.attempt_id}`);
  await page.getByRole('button',{name:'Nộp bài & xem lời giải'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Gợi ý',exact:true}).count(),0,'no button without hints');
  assert.deepEqual(errors,[]);
  await context.close();
});
