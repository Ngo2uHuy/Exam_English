const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const{startServer,client}=require('./real-server.cjs');
async function fixture(t,{profile=true,mobile=false}={}){
 const server=await startServer({env:{CONTENT_DIR:process.env.BEGINNER_CONTENT_DIR||path.resolve('local/live/content')}});t.after(async()=>{assert.ok(path.resolve(server.dir).startsWith(path.resolve(os.tmpdir())+path.sep));await server.stop();});
 const a=client(server.base);await a.request('/auth/register','POST',{username:'beginner_'+Date.now()+'_'+Math.random().toString(36).slice(2,7),password:'test-password-123',display_name:'Người mới'},201);if(profile)await a.request('/profile','PUT',{exam:'toeic',target:450,daily_minutes:15});
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const context=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:mobile?{width:390,height:844}:{width:1366,height:900}});await context.addCookies([{name:'ee_session',value:a.cookie.split('=')[1],url:server.base}]);
 for(const file of ['app.js','style.css'])await context.route('**/'+file,route=>route.fulfill({contentType:file.endsWith('css')?'text/css':'text/javascript',body:fs.readFileSync(path.resolve('static',file),'utf8')}));
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]));page.setDefaultTimeout(12000);return{server,a,page};
}
for(const mobile of[false,true])test('four visible skill choices and grammar shortcut '+(mobile?'mobile':'desktop'),{timeout:60000},async t=>{
 const{page:p,a,server}=await fixture(t,{mobile});await p.goto(server.base+'/#/dashboard');await p.getByRole('heading',{name:'Hôm nay bạn muốn học gì?'}).waitFor();
 assert.equal(await p.locator('.skill-grid a').count(),4);for(const name of['Nghe','Nói','Đọc','Viết'])assert.equal(await p.getByRole('link',{name:'Học '+name,exact:true}).isVisible(),true);
 assert.equal(await p.locator('.home-overview').first().getAttribute('open'),null);assert.equal((await a.request('/profile')).target,450);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 if(mobile)assert.ok(await p.evaluate(()=>{const nav=document.querySelector('.primary-nav').getBoundingClientRect();return[...document.querySelectorAll('.skill-cta')].every(n=>n.getBoundingClientRect().bottom<nav.top);}), 'skill actions must remain above fixed mobile navigation');
 fs.mkdirSync('local/verification/beginner-ui',{recursive:true});await p.screenshot({path:'local/verification/beginner-ui/after-'+(mobile?'mobile':'desktop')+'.png',fullPage:true});
 await p.getByRole('link',{name:/Game ngữ pháp/}).click();await p.getByRole('heading',{name:'Game ngữ pháp',exact:true}).waitFor();assert.equal(await p.getByRole('heading',{name:'Xếp câu đúng',exact:true}).isVisible(),true);
});
test('new learner can choose a skill without filling the goal form',{timeout:60000},async t=>{
 const{page:p,a,server}=await fixture(t,{profile:false});await p.goto(server.base);await p.getByRole('heading',{name:'Bắt đầu học tiếng Anh',exact:true}).waitFor();
 assert.equal(await p.locator('.profile-form').isVisible(),false);await p.getByRole('button',{name:'Bắt đầu học Nghe',exact:true}).click();await p.getByRole('heading',{name:'Luyện Nghe',exact:true}).waitFor();const profile=await a.request('/profile');assert.equal(profile.exam,'toeic');assert.equal(profile.daily_minutes,15);assert.equal(profile.target,400);
});
for(const skill of['listening','reading'])test('short '+skill+' entry uses the selected skill and keeps filtered deep links',{timeout:60000},async t=>{
 const{page:p,server}=await fixture(t);await p.goto(server.base+'/#/learn/'+skill);await p.getByRole('heading',{name:'Luyện '+(skill==='listening'?'Nghe':'Đọc'),exact:true}).waitFor();
 await p.getByRole('button',{name:'Bắt đầu bài ngắn',exact:true}).click();await p.waitForURL(/#\/practice\/\d+$/);assert.equal(server.db.prepare('SELECT skill FROM attempts ORDER BY id DESC LIMIT 1').get().skill,skill);
 await p.goto(server.base+'/#/learn/'+skill+'/practice');await p.getByRole('heading',{name:skill==='listening'?'Nghe hiểu':'Đọc hiểu',exact:true}).waitFor();assert.equal(await p.getByRole('heading',{name:skill==='listening'?'Đọc hiểu':'Nghe hiểu',exact:true}).count(),0);
});
for(const skill of['writing','speaking'])test('beginner '+skill+' recommendation opens an existing task',{timeout:60000},async t=>{
 const{page:p,server}=await fixture(t);await p.goto(server.base+'/#/learn/'+skill);await p.getByRole('button',{name:'Bắt đầu bài gợi ý',exact:true}).click();await p.waitForURL(/#\/task\//);assert.ok((await p.locator('main h1').textContent()).trim().length>0);assert.ok(await p.locator('main textarea, main input:not([type=hidden])').count()>0);
});
