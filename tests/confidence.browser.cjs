// Chromium + real Rust API: rate "Chắc / Đoán" while answering, see the sure-but-wrong warning, the
// calibration card, the isomorphic review and the micro-lesson.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {startServer,client}=require('./real-server.cjs');
const {items,right,wrong}=require('./remediation-helper.cjs');
let server,browser,api,page,errors=[];
before(async()=>{
  server=await startServer();api=client(server.base);
  await api.request('/auth/register','POST',{username:'conf_ui',password:'test-password-123',display_name:'conf'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:700,daily_minutes:45});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  page=await context.newPage();page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
});
after(async()=>{await browser?.close();await server?.stop();});

test('practice ratings mark sure mistakes and feed reports and the notebook',async()=>{
  for(let round=0;round<3;round++){
    const attempt=await api.request('/practice','POST',{exam:'toeic',skill:'listening',section:'part3',mode:'adaptive'});
    await page.goto(`${server.base}/#/practice/${attempt.attempt_id}`);
    const fields=page.locator('#view fieldset.question');await fields.first().waitFor();
    for(const [i,q] of attempt.item.questions.entries()){
      const label=(i===1?right:wrong)(attempt.item.id,q.id);
      await fields.nth(i).locator(`input[value="${label}"]`).check();
      await fields.nth(i).getByRole('button',{name:i===1?'Đoán':'Chắc',exact:true}).click();
    }
    await page.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await page.locator('.feedback.sure-wrong').first().waitFor();
    assert.equal(await page.locator('.feedback.sure-wrong').count(),attempt.item.questions.length-1);
    await page.getByText('câu này sẽ được hỏi lại một lần',{exact:false}).waitFor();
  }
  await page.goto(`${server.base}/#/reports`);
  await page.locator('.calibration .lead').waitFor();

  // Practice served the easiest items; a mistake on a hard one has unseen isomorphs below it.
  const hard=[...items.values()].filter(i=>i.section==='part5'&&i.questions[0].skill_tag==='grammar_word_form').reduce((x,y)=>y.level>x.level?y:x);
  const user=(await api.request('/me')).id;
  const id=server.db.prepare("INSERT INTO attempts(user_id,kind,exam,skill,section,items_json,score_json) VALUES(?,'practice','toeic','reading','part5',?,'{}')").run(user,JSON.stringify([hard.id])).lastInsertRowid;
  server.db.prepare("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct) VALUES(?,?,?,?,'toeic','part5','grammar_word_form',?,'A',0)").run(id,user,hard.id,hard.questions[0].id,hard.level);
  server.db.prepare("INSERT INTO error_log(user_id,item_id,question_id,last_response,due_at) VALUES(?,?,?,'A','2000-01-01')").run(user,hard.id,hard.questions[0].id);
  server.db.prepare("UPDATE error_log SET due_at='2000-01-01'").run();
  await page.goto(`${server.base}/#/errors`);
  await page.locator('.micro-lesson > h2').waitFor();
  const micro=page.locator('.micro-question').first();
  await micro.locator('input[type=radio]').first().check();
  await micro.getByRole('button',{name:'Trả lời & đối chiếu'}).click();
  await micro.locator('.feedback').waitFor();
  const card=page.locator('#view > details.card').filter({hasText:'Câu đồng dạng'}).first();
  await card.locator('summary').first().click();
  await card.locator('input[type=radio]').first().check();
  await card.getByRole('button',{name:'Trả lời & đối chiếu'}).click();
  await card.locator('.feedback').waitFor();
  assert.ok(server.db.prepare('SELECT COUNT(*) n FROM remediation_log').get().n>=2);
  assert.deepEqual(errors,[]);
});

test('mock ratings survive a reload and are saved on submit',async()=>{
  const mock=await api.request('/tests','POST',{exam:'toeic',skill:'reading',mode:'mini'});
  await page.goto(`${server.base}/#/tests/${mock.attempt_id}`);
  const first=page.locator('#view fieldset.question').first();
  await first.locator('input[type=radio]').first().check();
  await first.getByRole('button',{name:'Chắc',exact:true}).click();
  await page.getByText('Đã lưu nháp trên server').waitFor();
  await page.reload();
  const chip=page.locator('#view fieldset.question').first().getByRole('button',{name:'Chắc',exact:true});
  assert.equal(await chip.getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Nộp bài',exact:true}).click();
  await page.getByRole('button',{name:'Nộp luôn'}).click();
  await page.locator('#view .feedback').first().waitFor();
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM answers WHERE attempt_id=? AND confidence=1').get(mock.attempt_id).n,1);
  assert.deepEqual(errors,[]);
});
