const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {startServer,client}=require('./real-server.cjs');
// Korean foundation (KOREAN_PLAN.md K0A): profiles 1–6, switching, levels, practice, ko.js served, migration 019.
const root=path.join(__dirname,'..');
const sample=JSON.parse(fs.readFileSync(path.join(root,'content','ko','sample','items.json'),'utf8')).items;
let server,a,b;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'ko_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'ko_b',password:'test-password-123'},201);
});
after(async()=>{await server?.stop();});
const uid=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;

test('TOPIK profile: 급 1–6 only, en ↔ zh ↔ ja ↔ ko switching keeps every profile',async()=>{
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  server.db.prepare("UPDATE exam_profiles SET est_listening=300 WHERE user_id=? AND exam='toeic'").run(uid('ko_a'));
  await a.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
  await a.request('/profile','PUT',{exam:'jlpt',target:4,daily_minutes:20});
  for(const target of [0,7,2.5,'3급']){
    const r=await fetch(server.base+'/api/profile',{method:'PUT',headers:{Cookie:a.cookie,'X-Exam-Request':'1','Content-Type':'application/json'},body:JSON.stringify({exam:'topik',target,daily_minutes:30})});
    assert.ok(r.status===400||r.status===422,`target ${target}: ${r.status}`);
    if(typeof target==='number')assert.equal((await r.json()).error,'Mục tiêu TOPIK là cấp 1–6');
  }
  for(const target of [1,6]){
    const ko=await a.request('/profile','PUT',{exam:'topik',target,daily_minutes:25});
    assert.deepEqual([ko.exam,ko.lang,ko.target],['topik','ko',target]);
  }
  const list=await a.request('/profiles');
  assert.equal(list.active,'topik');
  assert.deepEqual(list.profiles.map(p=>[p.exam,p.lang,p.target]),[['toeic','en',750],['hsk','zh',3],['jlpt','ja',4],['topik','ko',6]]);
  for(const exam of ['toeic','topik','hsk','topik','jlpt','topik'])assert.equal((await a.request('/profile/active','POST',{exam})).exam,exam);
  assert.equal(server.db.prepare("SELECT est_listening FROM exam_profiles WHERE user_id=? AND exam='toeic'").get(uid('ko_a')).est_listening,300);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM exam_profiles WHERE user_id=?').get(uid('ko_a')).n,4);
  // TOPIK I and II are different papers, so a new 급 invalidates level-bound estimates.
  server.db.prepare("UPDATE exam_profiles SET est_reading=50 WHERE user_id=? AND exam='topik'").run(uid('ko_a'));
  await a.request('/profile','PUT',{exam:'topik',target:2,daily_minutes:25});
  assert.equal(server.db.prepare("SELECT est_reading FROM exam_profiles WHERE user_id=? AND exam='topik'").get(uid('ko_a')).est_reading,null);
  // Study days may run up to 12 hours.
  await a.request('/profile','PUT',{exam:'topik',target:2,daily_minutes:721},400);
  assert.equal((await a.request('/profile','PUT',{exam:'topik',target:2,daily_minutes:720})).daily_minutes,720);
  await a.request('/plan','GET',undefined,400);
  assert.deepEqual(await b.request('/profiles'),{active:null,profiles:[]});
  await b.request('/profile/active','POST',{exam:'topik'},404);
});

test('ko levels, catalog, practice capped by the target and zh/ja unchanged',async()=>{
  await a.request('/profile/active','POST',{exam:'topik'});
  const levels=await a.request('/ko/levels');
  assert.deepEqual(levels.map(l=>[l.level,l.paper]),[[1,'I'],[2,'I'],[3,'II'],[4,'II'],[5,'II'],[6,'II']]);
  const practice=path.join(__dirname,'..','content','ko','topik1');
  const all=sample.concat([practice,path.join(practice,'..','mocks','topik1')].flatMap(d=>fs.readdirSync(d).flatMap(f=>JSON.parse(fs.readFileSync(path.join(d,f),'utf8')).items)));
  for(const l of levels)assert.equal(l.items,all.filter(s=>s.topik_level===l.level).length);
  assert.ok(levels.every(l=>['words','grammar','reviewed'].every(k=>Number.isInteger(l[k]))));
  const catalog=await a.request('/catalog?exam=topik');
  const codes=catalog.sections.map(s=>s.section);
  assert.ok(codes.includes('l1_answer')&&codes.includes('r2_insert')&&codes.includes('w_54'));
  assert.equal(catalog.sections.find(s=>s.section==='w_54').practice,false);
  assert.equal((await a.request('/courses')).lang,'ko');
  const item=sample.find(s=>s.section==='r1_topic');
  const p=await a.request('/practice','POST',{exam:'topik',skill:'reading',section:'r1_topic',item_id:item.id});
  assert.deepEqual(p.item.questions[0].labels,['①','②','③','④']);
  const res=await a.request(`/practice/${p.attempt_id}/submit`,'POST',{answers:{q1:'①'},evidence:{q1:item.questions[0].evidence}});
  assert.equal(res.correct,1);
  // Target 급 2 never draws TOPIK II items.
  await a.request('/practice','POST',{exam:'topik',skill:'reading',section:'r2_insert'},409);
  await a.request('/practice','POST',{exam:'topik',skill:'writing',section:'w_51'},400);
  await a.request('/catalog?exam=hsk');await a.request('/catalog?exam=jlpt');
  assert.equal((await a.request('/ja/levels')).kanji['日'],5);
  const summary=await a.request('/reports/summary');
  assert.match(summary.prediction.scale,/^TOPIK I /);
  assert.deepEqual(summary.time.by_lang.map(l=>l.lang),['en','zh','ja','ko']);
  const js=await fetch(server.base+'/ko.js');
  assert.equal(js.status,200);assert.match(await js.text(),/EnglishPathKo/);
});

test('a version 18 database upgrades to 19 without losing profiles or cards',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'exam-english-ko-v18-'));
  const dbPath=path.join(dir,'v18.sqlite');
  const db=new DatabaseSync(dbPath);
  for(const f of fs.readdirSync(path.join(root,'migrations')).filter(f=>f<'019').sort())db.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
  db.exec(`PRAGMA user_version=18;
    INSERT INTO users(id,username,display_name,password_hash,active_exam) VALUES(1,'old','Old','x','jlpt');
    INSERT INTO exam_profiles(user_id,exam,target,daily_minutes,est_listening) VALUES(1,'toeic',700,60,300),(1,'jlpt',4,45,30);
    INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,last_review,due_at,lang) VALUES(1,'ja:水:みず',1,5,1,0,0,'ja');
    INSERT INTO ja_drill_log(user_id,kind,item,mode,expected,answered,correct) VALUES(1,'kana','あ','read','a','a',1);`);
  db.close();
  const old=await startServer({env:{DB_PATH:dbPath}});
  try{
    const up=new DatabaseSync(dbPath);
    assert.equal(up.prepare('PRAGMA user_version').get().user_version,fs.readdirSync(path.join(root,'migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).length);
    assert.deepEqual(up.prepare('SELECT exam,target,est_listening FROM exam_profiles ORDER BY exam').all().map(r=>({...r})),[{exam:'jlpt',target:4,est_listening:30},{exam:'toeic',target:700,est_listening:300}]);
    assert.equal(up.prepare('SELECT COUNT(*) n FROM course_cards').get().n,1);
    assert.equal(up.prepare('SELECT COUNT(*) n FROM ja_drill_log').get().n,1);
    const cols=up.prepare('PRAGMA table_info(ko_drill_log)').all().map(c=>c.name);
    assert.deepEqual(cols,['id','user_id','created_at','kind','item','mode','focus','expected','answered','correct','feedback']);
    up.close();
  }finally{await old.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
