const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {startServer,client,privateRows}=require('./real-server.cjs');
// Japanese foundation (JAPANESE_PLAN.md J0A): profiles, courses, levels, practice, dictation, migration 016.
const root=path.join(__dirname,'..');
const jaDir=path.join(root,'content','ja');
const read=f=>JSON.parse(fs.readFileSync(path.join(jaDir,f),'utf8'));
const vocab=['vocab/n5.json','vocab/n4.json','vocab/n3.json','vocab/n2.json'].map(read);
const kanjiCourses=read('kanji/courses.json');
const kanjiTable=[...read('kanji/kanji.json').ja_kanji,...read('kanji/kanji_n3.json').ja_kanji,...read('kanji/kanji_n2.json').ja_kanji];
const jaCourses=[...vocab,kanjiCourses,read('kanji/courses_n3.json'),read('kanji/courses_n2.json')].flatMap(f=>f.courses).sort((x,y)=>x.order-y.order);
// Sample items are the only reviewed JLPT items; the other ~250 are draft, so tests name them.
const sample=id=>'jlpt-n5-'+id+'-sample-01';
const n5Lesson=vocab[0].course_lessons.find(l=>l.order===1);
let server,a,b;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'ja_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'ja_b',password:'test-password-123'},201);
});
after(async()=>{await server?.stop();});
const uid=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;

test('JLPT profile: N1–N5 only, en ↔ zh ↔ ja switching keeps every profile',async()=>{
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  server.db.prepare("UPDATE exam_profiles SET est_listening=300 WHERE user_id=? AND exam='toeic'").run(uid('ja_a'));
  await a.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
  for(const target of [0,6,2.5,'N3']){
    const r=await fetch(server.base+'/api/profile',{method:'PUT',headers:{Cookie:a.cookie,'X-Exam-Request':'1','Content-Type':'application/json'},body:JSON.stringify({exam:'jlpt',target,daily_minutes:30})});
    assert.ok(r.status===400||r.status===422,`target ${target}: ${r.status}`);
    if(typeof target==='number')assert.equal((await r.json()).error,'Mục tiêu JLPT là N1–N5');
  }
  const ja=await a.request('/profile','PUT',{exam:'jlpt',target:4,daily_minutes:20});
  assert.deepEqual([ja.exam,ja.lang,ja.target],['jlpt','ja',4]);
  const list=await a.request('/profiles');
  assert.equal(list.active,'jlpt');
  assert.deepEqual(list.profiles.map(p=>[p.exam,p.lang,p.target]),[['toeic','en',750],['hsk','zh',3],['jlpt','ja',4]]);
  for(const exam of ['toeic','hsk','jlpt','toeic','jlpt']){
    assert.equal((await a.request('/profile/active','POST',{exam})).exam,exam);
  }
  assert.equal(server.db.prepare("SELECT est_listening FROM exam_profiles WHERE user_id=? AND exam='toeic'").get(uid('ja_a')).est_listening,300);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM exam_profiles WHERE user_id=?').get(uid('ja_a')).n,3);
  // A new N level invalidates level-bound estimates like HSK.
  server.db.prepare("UPDATE exam_profiles SET est_reading=50 WHERE user_id=? AND exam='jlpt'").run(uid('ja_a'));
  await a.request('/profile','PUT',{exam:'jlpt',target:3,daily_minutes:20});
  assert.equal(server.db.prepare("SELECT est_reading FROM exam_profiles WHERE user_id=? AND exam='jlpt'").get(uid('ja_a')).est_reading,null);
  await a.request('/plan','GET',undefined,400);
  assert.deepEqual(await b.request('/profiles'),{active:null,profiles:[]});
  await b.request('/profile/active','POST',{exam:'jlpt'},404);
});

test('Japanese courses load the pipeline data; kanji cards and words stay in their language',async()=>{
  await a.request('/profile/active','POST',{exam:'jlpt'});
  const ja=await a.request('/courses');
  assert.equal(ja.lang,'ja');
  assert.deepEqual(ja.courses.map(c=>c.course).sort((x,y)=>x.order-y.order).map(c=>c.id),jaCourses.map(c=>c.id));
  for(const c of ja.courses)assert.equal(c.kind,c.course.id.includes('kanji')?'kanji':'word');
  const en=await a.request('/courses?lang=en');
  assert.equal(en.courses.length,30+privateRows('courses').length);assert.ok(en.courses.every(c=>!('kind' in c)));
  assert.ok((await a.request('/courses?lang=zh')).courses.every(c=>!('kind' in c)));
  await a.request('/courses?lang=fr','GET',undefined,400);
  const lesson=await a.request('/course-lessons/'+encodeURIComponent(n5Lesson.id));
  const want=vocab[0].course_words.filter(w=>w.lesson_id===n5Lesson.id);
  assert.deepEqual(lesson.words.map(w=>[w.id,w.ja.kana]),want.map(w=>[w.id,w.ja.kana]));
  const session=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:kanjiCourses.course_lessons[0].id});
  const q=await a.request('/course-sessions/'+session.id);
  assert.deepEqual([q.question.kind,q.question.lang],['kanji2vi','ja']);
  const word=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:n5Lesson.id});
  const wq=(await a.request('/course-sessions/'+word.id)).question;
  assert.ok(['ja2vi','listen'].includes(wq.kind),wq.kind);
  const levels=await a.request('/ja/levels');
  assert.equal(Object.keys(levels.kanji).length,kanjiTable.length);
  assert.equal(levels.kanji['日'],5);
});

test('JLPT practice, reading speed in characters, dictation and no mock yet',async()=>{
  await a.request('/profile','PUT',{exam:'jlpt',target:5,daily_minutes:30});
  const catalog=await a.request('/catalog?exam=jlpt');
  const yomi=catalog.sections.find(s=>s.section==='v_yomi');
  assert.deepEqual([yomi.skill,yomi.practice,yomi.items>=1,yomi.levels['5']>=1],['reading',true,true,true]);
  await a.request('/catalog?exam=jlpt&jlpt_level=0','GET',undefined,400);
  await a.request('/catalog?exam=toeic&jlpt_level=5','GET',undefined,400);
  const star=await a.request('/practice','POST',{exam:'jlpt',skill:'reading',section:'g_kumitate',item_id:sample('g-kumitate')});
  assert.equal(star.item.questions[0].star_order,undefined);
  assert.deepEqual(star.item.questions[0].labels,['1','2','3','4']);
  await a.request('/practice','POST',{exam:'jlpt',skill:'writing',section:'v_yomi'},400);
  const reading=await a.request('/practice','POST',{exam:'jlpt',skill:'reading',section:'r_tanbun',item_id:sample('r-tanbun')});
  const result=await a.request(`/practice/${reading.attempt_id}/submit`,'POST',{answers:{q1:'2'},evidence:{q1:'こうえんで　ごはんを　食べました。'}});
  assert.deepEqual([result.correct,result.reading_unit],[1,'char']);
  const listening=await a.request('/practice','POST',{exam:'jlpt',skill:'listening',section:'l_point',item_id:sample('l-point')});
  const line=listening.item.audio_script[1];
  assert.ok(line.voice.startsWith('ja')&&line.furigana.includes('{'));
  const dict=await a.request('/dictation','POST',{item_id:listening.item.id,line_index:1,text:'ひとつ百円です。ミッツで二百五十円です'});
  assert.deepEqual([dict.lang,dict.accuracy],['ja',1]);
  const wrong=await a.request('/dictation','POST',{item_id:listening.item.id,line_index:1,text:'ひとつ百円'});
  assert.ok(wrong.accuracy<1&&wrong.diff.some(d=>d.category==='missing'));
  const mini=await a.request('/tests','POST',{exam:'jlpt',skill:'general',mode:'mini'});
  assert.equal(mini.paper.kind,'jlpt');
  await a.request(`/tests/${mini.attempt_id}/submit`,'POST',{answers:{}});
  const summary=await a.request('/reports/summary');
  assert.match(summary.prediction.scale,/^JLPT/);
  assert.deepEqual(summary.time.by_lang.map(l=>l.lang),['en','zh','ja']);
});

test('a version 15 database upgrades to 16 without losing profiles or cards',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'exam-english-ja-v15-'));
  const dbPath=path.join(dir,'v15.sqlite');
  const db=new DatabaseSync(dbPath);
  for(const f of fs.readdirSync(path.join(root,'migrations')).filter(f=>f<'016').sort())db.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
  db.exec(`PRAGMA user_version=15;
    INSERT INTO users(id,username,display_name,password_hash,active_exam) VALUES(1,'old','Old','x','hsk');
    INSERT INTO exam_profiles(user_id,exam,target,daily_minutes,est_listening) VALUES(1,'toeic',700,60,300),(1,'hsk',3,45,55);
    INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,last_review,due_at,lang) VALUES(1,'zh:我:wo3',1,5,1,0,0,'zh');`);
  db.close();
  const old=await startServer({env:{DB_PATH:dbPath}});
  try{
    const up=new DatabaseSync(dbPath);
    assert.equal(up.prepare('PRAGMA user_version').get().user_version,fs.readdirSync(path.join(root,'migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).length);
    assert.deepEqual(up.prepare('SELECT exam,target,est_listening FROM exam_profiles ORDER BY exam').all().map(r=>({...r})),[{exam:'hsk',target:3,est_listening:55},{exam:'toeic',target:700,est_listening:300}]);
    assert.equal(up.prepare('SELECT COUNT(*) n FROM course_cards').get().n,1);
    assert.equal(up.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='ja_drill_log'").get().n,1);
    up.close();
  }finally{await old.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
