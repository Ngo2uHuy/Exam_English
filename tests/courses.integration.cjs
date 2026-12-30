const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {startServer,client,privateRows}=require('./real-server.cjs');
const root=path.resolve(__dirname,'..');
const {course_words:words}=require('../content/englishmomo/course_words.json');
const {course_lessons:lessons}=require('../content/englishmomo/course_lessons.json');
const wordMap=new Map(words.map(w=>[w.id,w]));
let server,a,b,anon;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);anon=client(server.base);
  await a.request('/auth/register','POST',{username:'course_a',password:'test-password-123',display_name:'Kiểm tra thiết bị'},201);
  await b.request('/auth/register','POST',{username:'course_b',password:'test-password-123'},201);
});
after(async()=>{await server?.stop();});
async function question(c,id){return c.request(`/course-sessions/${id}`);}
const correctAnswer=q=>{const w=wordMap.get(q.word_id);return q.kind==='en2vi'?w.meaning_vi:w.term;};
function expireTiming(id,ms=11000){const row=server.db.prepare('SELECT state_json FROM course_sessions WHERE id=?').get(id);const state=JSON.parse(row.state_json);state.question.shown_at=Date.now()-ms;server.db.prepare('UPDATE course_sessions SET state_json=? WHERE id=?').run(JSON.stringify(state),id);}

test('migration preserves every course/lesson/word field and all archived source checksums',()=>{
  const manifest=require('../legacy/englishmomo/manifest.json');
  assert.deepEqual(manifest.counts,{courses:26,lessons:1062,words:9790,users:1,progress:0});
  const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
  for(const f of manifest.files)assert.equal(sha(fs.readFileSync(path.join(root,'legacy/englishmomo/source',f.path))),f.sha256,f.path);
  const raw=JSON.parse(fs.readFileSync(path.join(root,'legacy/englishmomo/source/data/mochi/content.json'),'utf8'));
  assert.equal(raw.words.length,9730);
  const canonical=require('../legacy/englishmomo/catalog.json');
  assert.equal(sha(Buffer.from(JSON.stringify(canonical))),manifest.content_sha256);
  const snapshot=path.join(root,'legacy/englishmomo/private/prisma/dev.db');
  const db=fs.existsSync(snapshot)?new DatabaseSync(snapshot,{readOnly:true}):null;
  try {
    if(db){assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);}
    const originals=canonical.words;
    const assets=require('../legacy/englishmomo/assets-manifest.json');
    for(let i=0;i<words.length;i++) {
      const expected={...originals[i]};if(assets[expected.image_url]?.file)expected.image_url='/api/assets/'+assets[expected.image_url].file;
      // Editorial fixes to text fields are allowed (same rule as scripts/verify_englishmomo.cjs).
      assert.deepEqual(Object.keys(words[i]),Object.keys(expected),words[i].id);
      for(const k of Object.keys(expected))if(!['ipa','example_en','example_vi','meaning_vi','part_of_speech'].includes(k))assert.deepEqual(words[i][k],expected[k],`${words[i].id}.${k}`);
    }
    const courses=require('../content/englishmomo/courses.json').courses;
    assert.deepEqual(canonical.courses,courses);
    const oldLessons=canonical.lessons;
    for(let i=0;i<lessons.length;i++){const expected={...oldLessons[i]};if(assets[expected.image_url]?.file)expected.image_url='/api/assets/'+assets[expected.image_url].file;assert.deepEqual(lessons[i],expected);}
    assert.equal(new Set(words.map(w=>w.id)).size,9790);
    assert.ok(new Set(words.map(w=>w.term.toLowerCase())).size<words.length,'Different lesson senses must remain separate');
  }finally{db?.close();}
});

test('cached images match their checksums and only the upstream 404 stays uncached',()=>{
  const assets=require('../legacy/englishmomo/assets-manifest.json');
  const failures=Object.entries(assets).filter(([url,r])=>r.error);
  assert.equal(failures.length,1);assert.equal(failures[0][1].error,'HTTP 404');
  for(const r of Object.values(assets).filter(r=>r.file)) {
    const bytes=fs.readFileSync(path.join(root,'content/assets',r.file));
    assert.equal(bytes.length,r.bytes);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),r.sha256,r.file);
    const ext=path.extname(r.file);
    if(ext==='.png')assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    if(ext==='.jpg')assert.equal(bytes.subarray(0,2).toString('hex'),'ffd8');
    if(ext==='.webp')assert.equal(bytes.toString('ascii',8,12),'WEBP');
  }
});

test('course API authenticates, retains Unicode and exposes all 9790 lesson entries',async()=>{
  await anon.request('/courses','GET',undefined,401);
  assert.equal((await a.request('/me')).display_name,'Kiểm tra thiết bị');
  const all=(await a.request('/courses')).courses,data={courses:all.filter(c=>!c.course.id.startsWith('tooich-'))};
  assert.equal(data.courses.length,30);assert.equal(all.length,30+privateRows('courses').length);
  const imported=data.courses.filter(c=>c.course.id!=='topic-foundations'&&!['ngsl','tsl','bsl'].includes(c.course.id));
  assert.equal(imported.length,26);
  assert.equal(imported.reduce((n,c)=>n+c.words,0),9790);
  assert.equal(imported.reduce((n,c)=>n+c.lessons,0),1062);
  const foundation=data.courses.find(c=>c.course.id==='topic-foundations');
  assert.equal(foundation.words,1120);assert.equal(foundation.lessons,192);
  const course=await a.request('/courses/'+encodeURIComponent(data.courses[0].course.id));
  const lesson=await a.request('/course-lessons/'+encodeURIComponent(course.lessons[0].lesson.id));
  assert.ok(lesson.words.every(w=>wordMap.has(w.id)));
  assert.ok(lesson.words.every(w=>w.progress===null));
  await a.request('/course-sessions','POST',{mode:'learn',lesson_id:'missing'},404);
  await a.request('/course-sessions','POST',{mode:'invalid'},400);
});

test('learning batches five, requeues errors, rejects replays and keeps progress private',async()=>{
  const l=lessons.find(l=>words.filter(w=>w.lesson_id===l.id).length>=5);
  const s=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:l.id});
  assert.equal(s.preview.length,5);
  await b.request(`/course-sessions/${s.id}`,'GET',undefined,404);
  await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn:0,answer:'unopened'},400);
  let state=await question(a,s.id),turns=0;
  const wrong=await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn:state.turn,answer:'__wrong__'});
  assert.equal(wrong.correct,false);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM course_cards').get().n,0);
  await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn:state.turn,answer:'replay'},409);
  while((state=await question(a,s.id)).question) {
    assert.ok(++turns<=5);
    await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn:state.turn,answer:correctAnswer(state.question)});
  }
  assert.equal(state.completed,5);assert.equal(state.turn,6);
  const cards=server.db.prepare('SELECT * FROM course_cards ORDER BY word_id').all();assert.equal(cards.length,5);
  assert.ok(cards.every(c=>c.state===1&&c.learning_step===1&&c.reps===1&&c.version===1));
  assert.ok(cards.every(c=>c.due_at-c.last_review===600));
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM course_reviews').get().n,5);
  assert.equal((await b.request('/courses/notebook')).total,0);
  assert.equal((await a.request('/courses/notebook')).total,5);
  assert.equal((await a.request('/courses/notebook?level=1')).total,5);
  const next=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:l.id});
  assert.ok(next.preview.every(w=>!s.preview.some(old=>old.id===w.id)));
});

test('FSRS uses first review only, grades slow answers Hard and rejects stale parallel reviews',async()=>{
  const uid=server.db.prepare("SELECT id FROM users WHERE username='course_a'").get().id;
  server.db.prepare('UPDATE course_cards SET due_at=0,stability=22,state=2 WHERE user_id=?').run(uid);
  const first=await a.request('/course-sessions','POST',{mode:'review'});
  const parallel=await a.request('/course-sessions','POST',{mode:'review'});
  let state=await question(a,first.id),q=state.question;
  assert.ok(['listen','vi2en'].includes(q.kind));
  const expected=correctAnswer(q);
  const bad=await a.request(`/course-sessions/${first.id}/answer`,'POST',{turn:state.turn,answer:'__wrong__'});
  assert.equal(bad.rating,1);
  let card=server.db.prepare('SELECT * FROM course_cards WHERE user_id=? AND word_id=?').get(uid,q.word_id);
  assert.equal(card.state,3);assert.equal(card.lapses,1);assert.equal(card.wrong_count,1);assert.equal(card.due_at-card.last_review,600);
  const stale=await question(a,parallel.id);
  await a.request(`/course-sessions/${parallel.id}/answer`,'POST',{turn:stale.turn,answer:correctAnswer(stale.question)},409);
  // Typed answers (vi2en) get 20 s before Hard, taps 10 s (method.rs), so wait past both.
  let slow=false;
  while((state=await question(a,first.id)).question) {
    if(!slow&&state.question.word_id!==q.word_id){expireTiming(first.id,21000);slow=true;const result=await a.request(`/course-sessions/${first.id}/answer`,'POST',{turn:state.turn,answer:correctAnswer(state.question)});assert.equal(result.rating,2);}
    else {await a.request(`/course-sessions/${first.id}/answer`,'POST',{turn:state.turn,answer:correctAnswer(state.question)});}
  }
  assert.ok(slow);assert.equal(expected,wordMap.get(q.word_id).term);
  card=server.db.prepare('SELECT * FROM course_cards WHERE user_id=? AND word_id=?').get(uid,q.word_id);
  assert.equal(card.version,2);assert.equal(card.reps,2); // Retry never overwrites first-answer failure.
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM course_reviews WHERE session_id=?').get(first.id).n,5);
  const fresh=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:lessons.find(l=>l.id!==wordMap.get(q.word_id).lesson_id&&words.some(w=>w.lesson_id===l.id)).id});
  const row=JSON.parse(server.db.prepare('SELECT state_json FROM course_sessions WHERE id=?').get(fresh.id).state_json);
  assert.equal(row.question.shown_at,0,'Preview time must not count as answer latency');
});

test('known-word action skips preview cards once, schedules Easy and cannot affect another user',async()=>{
  const l=lessons.find(l=>words.filter(w=>w.lesson_id===l.id).length>=5);
  const s=await b.request('/course-sessions','POST',{mode:'learn',lesson_id:l.id});
  const word=s.preview[0];
  await a.request(`/course-sessions/${s.id}/known`,'POST',{word_id:word.id},404);
  const result=await b.request(`/course-sessions/${s.id}/known`,'POST',{word_id:word.id});
  assert.equal(result.completed,1);
  await b.request(`/course-sessions/${s.id}/known`,'POST',{word_id:word.id},400);
  const uid=server.db.prepare("SELECT id FROM users WHERE username='course_b'").get().id;
  const card=server.db.prepare('SELECT * FROM course_cards WHERE user_id=? AND word_id=?').get(uid,word.id);
  assert.equal(card.state,2);assert.equal(card.reps,1);assert.ok(card.due_at-card.last_review>=86400);
  const state=await question(b,s.id);
  assert.notEqual(state.question.word_id,word.id);
  await b.request(`/course-sessions/${s.id}/known`,'POST',{word_id:s.preview[1].id},400);
});

test('course activity joins dashboard streak, ranking shares only display names and totals',async()=>{
  const before=await a.request('/profile');
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  const data=await a.request('/dashboard');assert.equal(data.courses.learned,5);assert.ok(data.activity.length>0);assert.ok(data.streak>=1);
  assert.equal(data.due.fsrs,data.courses.due);assert.equal(data.due.total,data.due.fsrs+data.due.sm2);assert.equal(data.has_roadmap,false);
  const uid=server.db.prepare("SELECT id FROM users WHERE username='course_a'").get().id;
  await a.request('/dashboard');
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM plan_tasks WHERE user_id=?').get(uid).n,0);
  await anon.request('/courses/ranking','GET',undefined,401);
  const ranking=await a.request('/courses/ranking');assert.equal(ranking.ranking[0].display_name,'Kiểm tra thiết bị');
  assert.equal(ranking.ranking[0].mine,true);
  assert.ok(ranking.ranking.every(r=>Object.keys(r).sort().join(',')==='display_name,learned,mine'));
  assert.equal(before,null);
});
