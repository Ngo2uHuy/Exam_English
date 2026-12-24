const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// Chinese courses come from the Đợt 1 pipeline output; English counts must not change with them.
const zhDir=path.join(__dirname,'..','content','zh','vocab');
const zhFiles=fs.readdirSync(zhDir).filter(f=>f.endsWith('.json')).map(f=>require(path.join(zhDir,f)));
const zhCourses=zhFiles.flatMap(f=>f.courses||[]).sort((x,y)=>x.order-y.order);
const zhLesson=zhFiles.flatMap(f=>f.course_lessons||[]).find(l=>l.course_id===zhCourses[0].id&&l.order===1);
const zhWords=zhFiles.flatMap(f=>f.course_words||[]).filter(w=>w.lesson_id===zhLesson.id);
const toneless=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ü/g,'u').toLowerCase();
let server,a,b;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'zh_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'zh_b',password:'test-password-123'},201);
});
after(async()=>{await server?.stop();});
const uid=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;

test('profiles: one per exam, switching keeps each profile and its estimates',async()=>{
  assert.equal(await a.request('/profile'),null);
  assert.deepEqual(await a.request('/profiles'),{active:null,profiles:[]});
  await a.request('/profile/active','POST',{exam:'hsk'},404);
  const toeic=await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  assert.equal(toeic.lang,'en');
  server.db.prepare("UPDATE exam_profiles SET est_listening=300 WHERE user_id=? AND exam='toeic'").run(uid('zh_a'));
  await a.request('/profile','PUT',{exam:'hsk',target:3.5,daily_minutes:30},400);
  const hsk=await a.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
  assert.deepEqual([hsk.exam,hsk.lang,hsk.target],['hsk','zh',3]);
  assert.equal((await a.request('/profile')).lang,'zh');
  const list=await a.request('/profiles');
  assert.equal(list.active,'hsk');
  assert.deepEqual(list.profiles.map(p=>[p.exam,p.lang,p.target,p.daily_minutes,p.diagnostic_done]),[['toeic','en',750,45,false],['hsk','zh',3,30,false]]);
  const back=await a.request('/profile/active','POST',{exam:'toeic'});
  assert.deepEqual([back.exam,back.lang,back.daily_minutes],['toeic','en',45]);
  assert.equal(server.db.prepare('SELECT est_listening FROM profiles WHERE user_id=?').get(uid('zh_a')).est_listening,300);
  await a.request('/profile/active','POST',{exam:'ielts'},404);
  // Another learner never sees or switches into these profiles.
  assert.deepEqual(await b.request('/profiles'),{active:null,profiles:[]});
  await b.request('/profile/active','POST',{exam:'toeic'},404);
  assert.throws(()=>server.db.prepare("INSERT INTO profiles(user_id,exam,target) VALUES(1,'ielts',6)").run());
});

test('courses, notebook and ranking are filtered by the active language',async()=>{
  await a.request('/profile/active','POST',{exam:'toeic'});
  const en=await a.request('/courses');
  assert.equal(en.lang,'en');assert.equal(en.courses.length,30);
  assert.ok(en.courses.every(c=>c.course.lang==='en'));
  await a.request('/profile/active','POST',{exam:'hsk'});
  const zh=await a.request('/courses');
  // The generated handwriting deck (content/zh/writing) follows the HSK word courses.
  assert.equal(zh.lang,'zh');assert.deepEqual(zh.courses.map(c=>c.course.id),[...zhCourses.map(c=>c.id),'zh-handwriting']);
  assert.ok(zh.courses.every(c=>c.course.lang==='zh'));
  assert.equal((await a.request('/courses?exam=toeic')).courses.length,30);
  assert.equal((await a.request('/courses?lang=en')).courses.length,30);
  await a.request('/courses?lang=fr','GET',undefined,400);
  const lesson=await a.request('/course-lessons/'+encodeURIComponent(zhLesson.id));
  assert.deepEqual(lesson.words.map(w=>[w.term,w.zh.pinyin]),zhWords.map(w=>[w.term,w.zh.pinyin]));
  const session=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:zhLesson.id});
  const word=session.preview[0];
  await a.request(`/course-sessions/${session.id}/known`,'POST',{word_id:word.id});
  const card=server.db.prepare('SELECT lang FROM course_cards WHERE user_id=? AND word_id=?').get(uid('zh_a'),word.id);
  assert.equal(card.lang,'zh');
  assert.equal(server.db.prepare('SELECT lang FROM course_reviews WHERE user_id=?').get(uid('zh_a')).lang,'zh');
  assert.equal((await a.request('/courses')).learned,1);
  const found=await a.request('/courses/notebook?q='+encodeURIComponent(toneless(word.zh.pinyin)));
  assert.deepEqual(found.words.map(w=>w.id),[word.id],'pinyin without tones finds the word');
  assert.equal((await a.request('/courses/ranking')).ranking.length,1);
  await a.request('/profile/active','POST',{exam:'toeic'});
  assert.equal((await a.request('/courses')).learned,0);
  assert.equal((await a.request('/courses/notebook')).total,0);
  assert.equal((await a.request('/courses/ranking')).ranking.length,0);
  assert.equal((await a.request('/dashboard')).courses.learned,0);
});

test('HSK catalog, practice codes, legacy plan, mocks and study time stay per language',async()=>{
  await a.request('/profile/active','POST',{exam:'hsk'});
  const catalog=await a.request('/catalog?exam=hsk');
  const judge=catalog.sections.find(s=>s.section==='l_judge');
  assert.equal(judge.skill,'listening');assert.ok(judge.items>=1&&judge.questions>=judge.items);
  assert.ok(!catalog.sections.some(s=>['part1','section1'].includes(s.section)));
  const practice=await a.request('/practice','POST',{exam:'hsk',skill:'listening',section:'l_judge'});
  assert.equal(practice.item.questions[0].answer,undefined);
  assert.deepEqual(practice.item.questions[0].labels,['对','错']);
  const result=await a.request(`/practice/${practice.attempt_id}/submit`,'POST',{answers:{q1:'√'}});
  assert.ok([0,1].includes(result.correct));assert.equal(result.score.value,result.correct*100);
  assert.equal(server.db.prepare('SELECT exam FROM answers WHERE attempt_id=?').get(practice.attempt_id).exam,'hsk');
  await a.request('/plan','GET',undefined,400);
  assert.equal((await a.request('/dashboard')).plan.phase,'Lộ trình');
  await a.request('/tests','POST',{exam:'hsk',skill:'speaking',mode:'mini'},400);
  await a.request('/timer/heartbeat','POST',{seconds:20});
  const row=server.db.prepare("SELECT lang,seconds FROM study_time_lang WHERE user_id=?").get(uid('zh_a'));
  assert.equal(row.lang,'zh');assert.ok(row.seconds>0);
  const tasks=await a.request('/tasks?exam=hsk&skill=writing');
  const translation=tasks.tasks.find(t=>t.section==='t_written');
  assert.ok(translation.source_text);assert.equal(translation.references,undefined);
  assert.ok(!tasks.tasks.some(t=>t.shared),'English pronunciation tasks stay out of HSK');
});

test('every exam-scoped GET accepts ?exam=hsk and refuses a stale exam',async()=>{
  await a.request('/profile/active','POST',{exam:'hsk'});
  await a.request('/roadmap/calendar?exam=hsk','GET',undefined,404);
  // HSK mocks and diagnostics are scheduled once the library holds a full paper of the level.
  const plan=await a.request('/roadmap','POST',{weeks:6});
  const calendar=await a.request('/roadmap/calendar?exam=hsk');
  const sessions=[...plan.today,...(calendar.sessions||calendar.days?.flatMap(d=>d.sessions)||[])];
  assert.ok(sessions.filter(x=>/diagnostic|mock/.test(x.activity)).every(x=>x.action.page==='tests'),JSON.stringify(sessions.map(x=>x.activity)));
  for(const path of ['/dashboard','/progress','/roadmap','/reports/summary','/reports/weekly','/errors','/submissions','/grammar','/srs','/courses','/courses/'+zhCourses[0].id,'/courses/notebook','/courses/ranking','/course-lessons/'+encodeURIComponent(zhLesson.id)])
    await a.request(path+'?exam=hsk');
  for(const path of ['/dashboard','/reports/summary','/errors','/submissions'])await a.request(path+'?exam=toeic','GET',undefined,409);
  await a.request('/dashboard?exam=latin','GET',undefined,400);
  await a.request('/profile/active','POST',{exam:'toeic'});
  await a.request('/dashboard?exam=toeic');
  await a.request('/dashboard?exam=hsk','GET',undefined,409);
  // Without a profile there is nothing to be stale against.
  await b.request('/dashboard?exam=hsk');
});

test('zh router answers, speech status and the zh.js shell asset are wired',async()=>{
  for(const path of ['/zh/words','/zh/hanzi/%E5%96%9D','/zh/lookup?q=%E4%BD%A0%E5%A5%BD','/zh/tones'])await a.request(path);
  const status=await a.request('/speech/status');
  assert.equal(status.langs.zh,false);assert.equal(typeof status.langs.en,'boolean');
  const js=await fetch(server.base+'/zh.js');
  assert.equal(js.status,200);assert.match(js.headers.get('content-type'),/javascript/);
});
