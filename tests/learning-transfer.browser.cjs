const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const{startServer,client}=require('./real-server.cjs');
async function fixture(t,skill){
 const server=await startServer({env:{CONTENT_DIR:process.env.TRANSFER_CONTENT_DIR||path.resolve(__dirname,'../content')}});t.after(()=>server.stop());
 const a=client(server.base);await a.request('/auth/register','POST',{username:'transfer_'+skill+'_'+Date.now(),password:'test-password-123'},201);
 await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
 const tasks=(await a.request('/tasks?exam=toeic&skill='+skill)).tasks.filter(task=>!task.shared&&!task.foundation);
 const task=tasks.find(task=>tasks.some(other=>other.id!==task.id&&other.section===task.section));assert.ok(task);
 const input={task_id:task.id,text:'I would check the details carefully and explain the main point with a clear example. This helps everyone understand the next steps and make a useful decision.',...(skill==='speaking'?{duration_sec:120}:{}),diagnostic:false};
 const first=await a.request('/submissions','POST',input),revision=await a.request('/submissions','POST',{...input,text:input.text+' I have checked this explanation and corrected the unclear detail.',parent_id:first.id});
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});t.after(()=>browser.close());
 const context=await browser.newContext({serviceWorkers:'block'});await context.addCookies([{name:'ee_session',value:a.cookie.split('=')[1],url:server.base}]);
 await context.route('**/app.js',route=>route.fulfill({contentType:'text/javascript',body:fs.readFileSync(process.env.TRANSFER_APP_JS||path.resolve(__dirname,'../static/app.js'),'utf8')}));
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 t.after(()=>assert.deepEqual(errors,[]));page.setDefaultTimeout(15000);
 return{server,a,page,task,tasks,first,revision};
}
for(const skill of ['writing','speaking'])test('transfer '+skill+': sửa trước, mở đề khác không mang bài cũ/parent sang',{timeout:60000},async t=>{
 const f=await fixture(t,skill),p=f.page;
 await p.goto(f.server.base+'/#/submission/'+f.first.id);await p.getByRole('heading',{name:'Phản hồi bài làm',exact:true}).waitFor();
 assert.equal(await p.getByRole('button',{name:'Áp dụng sang đề mới',exact:true}).count(),0);
 await p.goto(f.server.base+'/#/submission/'+f.revision.id);await p.getByRole('button',{name:'Áp dụng sang đề mới',exact:true}).waitFor();
 if(skill==='speaking'){
  await p.evaluate(async id=>{const data=await api('/submissions/'+id);fluencyPlan={taskId:data.task.id,round:1,rounds:[120,90,60]};await renderSubmission(data);},f.revision.id);
  assert.equal(await p.getByRole('button',{name:'Áp dụng sang đề mới',exact:true}).count(),0);
  await p.evaluate(async id=>{fluencyPlan.round=3;await renderSubmission(await api('/submissions/'+id));},f.revision.id);
 }
 await p.getByRole('button',{name:'Áp dụng sang đề mới',exact:true}).click();
 await p.getByLabel(skill==='writing'?'Bài làm':'Transcript có thể chỉnh sửa',{exact:true}).waitFor();
 const chosen=decodeURIComponent(new URL(p.url()).hash.split('/').at(-1));assert.notEqual(chosen,f.task.id);
 assert.equal(f.tasks.find(task=>task.id===chosen).section,f.task.section);
 assert.equal(await p.getByLabel(skill==='writing'?'Bài làm':'Transcript có thể chỉnh sửa',{exact:true}).inputValue(),'');
 assert.equal(await p.evaluate(()=>fluencyPlan),null);
 await p.getByLabel(skill==='writing'?'Bài làm':'Transcript có thể chỉnh sửa',{exact:true}).fill('This is a new response to a different task. I will apply the correction and give a clear explanation with an appropriate example.');
 if(skill==='speaking')await p.getByLabel('Thời lượng thực hành (giây)',{exact:true}).fill('90');
 for(const checkbox of await p.locator('form input[type=checkbox][required]').all())await checkbox.check();
 await p.getByRole('button',{name:'Nộp & nhận phản hồi offline',exact:true}).click();await p.getByRole('heading',{name:'Phản hồi bài làm',exact:true}).waitFor();
 const row=f.server.db.prepare('SELECT task_id,parent_id,diagnostic FROM submissions ORDER BY id DESC LIMIT 1').get();assert.equal(row.task_id,chosen);assert.equal(row.parent_id,null);assert.equal(row.diagnostic,0);
});
test('transfer: không mở editor muộn sau khi đã rời trang phản hồi',{timeout:60000},async t=>{
 const f=await fixture(t,'writing'),p=f.page;await p.goto(f.server.base+'/#/submission/'+f.revision.id);await p.getByRole('button',{name:'Áp dụng sang đề mới',exact:true}).waitFor();
 let release,seen;const pending=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{seen=resolve;});
 let held=false;t.after(()=>release());
 await p.route('**/api/tasks?**',async route=>{if(!held){held=true;seen();await pending;}await route.continue();});
 await p.getByRole('button',{name:'Áp dụng sang đề mới',exact:true}).click({noWaitAfter:true});await Promise.race([started,new Promise((_,reject)=>setTimeout(()=>reject(Error('Transfer request was not intercepted')),10000))]);
 const heading=await p.evaluate(async()=>{await runAction({page:'dashboard'});return document.querySelector('main h1').textContent;});release();
 await p.waitForLoadState('networkidle');assert.equal(await p.locator('main h1').textContent(),heading);assert.equal(new URL(p.url()).hash,'#/dashboard');
});
