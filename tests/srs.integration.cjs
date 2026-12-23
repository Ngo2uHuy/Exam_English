const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
const {course_words:words}=require('../content/englishmomo/course_words.json');
let server,a,b;
const DAY=86400;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'srs_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'srs_b',password:'test-password-123'},201);
});
after(async()=>{await server?.stop();});
const userId=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;
function card(user,wordId,lapses,dueAt){
  server.db.prepare("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,2,7,2,0,?,?,1,?,?,?,1,'en')")
    .run(user,wordId,lapses+2,lapses,lapses,dueAt-DAY,dueAt);
}
// A learner who forgets far more than FSRS-6 defaults expect: 120 cards x 6 reviews.
function seedReviews(user){
  const now=Math.floor(Date.now()/1000),start=now-200*DAY;let seed=7;
  const roll=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
  const gaps=[0,1,3,7,15,30];
  const sessions=gaps.map((_,i)=>server.db.prepare("INSERT INTO course_sessions(user_id,state_json,created_at) VALUES(?,'{}',?)").run(user,start+i).lastInsertRowid);
  const ins=server.db.prepare("INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at,lang) VALUES(?,?,?,?,1000,?,'en')");
  server.db.exec('BEGIN');
  for(let c=0;c<120;c++){
    let t=start+c*600;
    gaps.forEach((gap,i)=>{t+=gap*DAY;ins.run(user,words[c].id,sessions[i],i===0||roll()<0.55?3:1,t);});
  }
  server.db.exec('COMMIT');
  return 720;
}

test('a new learner schedules with defaults and cannot optimise yet',async()=>{
  const s=await a.request('/srs/status');
  assert.equal(s.params_source,'default');
  assert.equal(s.review_count,0);
  assert.equal(s.trained_at,null);
  assert.equal(s.desired_retention,0.9);
  assert.equal(s.leeches,0);
  await a.request('/srs/optimize','POST',undefined,400);
  await a.request('/srs/status?lang=xx','GET',undefined,400);
  // The SM-2 flashcard list keeps its route.
  assert.ok(Array.isArray((await a.request('/srs?exam=toeic')).cards));
});

test('leeches leave review, stay private and come back on reset',async()=>{
  const now=Math.floor(Date.now()/1000),ua=userId('srs_a'),ub=userId('srs_b');
  const leech=words[500],fine=words[501];
  card(ua,leech.id,9,now-DAY);
  card(ub,leech.id,9,now-DAY);
  const list=await a.request('/srs/leeches?lang=en');
  assert.equal(list.threshold,8);
  assert.deepEqual(list.leeches.map(l=>[l.card,l.term,l.lapses,l.lang]),[[leech.id,leech.term,9,'en']]);
  assert.equal(typeof list.leeches[0].last_review,'number');
  assert.equal((await a.request('/srs/leeches?lang=zh')).leeches.length,0);
  await a.request('/srs/leeches?lang=xx','GET',undefined,400);
  assert.equal((await a.request('/srs/status')).leeches,1);
  assert.equal((await a.request('/courses?lang=en')).due,0);
  const dash0=await a.request('/dashboard');
  assert.deepEqual([dash0.due.fsrs,dash0.courses.due,dash0.courses.learned],[0,0,1]);
  await a.request('/course-sessions','POST',{mode:'review',lang:'en'},400);
  card(ua,fine.id,2,now-DAY);
  const s=await a.request('/course-sessions','POST',{mode:'review',lang:'en'});
  assert.deepEqual(s.preview.map(w=>w.id),[fine.id]);
  const dash1=await a.request('/dashboard');
  assert.deepEqual([dash1.due.fsrs,dash1.courses.due,dash1.courses.learned],[1,1,2]);
  // B cannot reset A's card: B's own copy is reset, A's stays a leech.
  await b.request(`/srs/leeches/${encodeURIComponent(fine.id)}/reset`,'POST',{},404);
  await b.request(`/srs/leeches/${encodeURIComponent(leech.id)}/reset`,'POST',{});
  assert.equal((await b.request('/srs/leeches')).leeches.length,0);
  assert.equal((await a.request('/srs/leeches')).leeches.length,1);
  const reset=await a.request(`/srs/leeches/${encodeURIComponent(leech.id)}/reset`,'POST',{});
  assert.deepEqual(reset,{card:leech.id,reset:true});
  await a.request(`/srs/leeches/${encodeURIComponent(leech.id)}/reset`,'POST',{},404);
  assert.equal((await a.request('/srs/leeches')).leeches.length,0);
  const row=server.db.prepare('SELECT lapses,leech_base FROM course_cards WHERE user_id=? AND word_id=?').get(ua,leech.id);
  assert.deepEqual({...row},{lapses:9,leech_base:9});
  const again=await a.request('/course-sessions','POST',{mode:'review',lang:'en'});
  assert.ok(again.preview.some(w=>w.id===leech.id));
});

test('personal parameters: automatic at session start, on demand, per user',async()=>{
  const ua=userId('srs_a');
  const n=seedReviews(ua);
  // Starting a session trains in the background; the response does not wait for it.
  await a.request('/course-sessions','POST',{mode:'review',lang:'en'});
  let s;
  for(let i=0;i<300;i++){s=await a.request('/srs/status?lang=en');if(s.trained_at!==null&&!s.optimizing)break;await new Promise(r=>setTimeout(r,200));}
  assert.notEqual(s.trained_at,null);
  assert.equal(s.trained_reviews,n);
  assert.equal(s.params_source,'personal');
  const stored=JSON.parse(server.db.prepare("SELECT params_json FROM srs_params WHERE user_id=? AND lang='en'").get(ua).params_json);
  assert.equal(stored.length,21);
  assert.ok(stored.every(Number.isFinite));
  const o=await a.request('/srs/optimize?lang=en','POST');
  assert.equal(o.improved,true);
  assert.equal(o.params_source,'personal');
  assert.equal(o.review_count,n);
  // Other learners and languages keep the defaults.
  assert.equal((await b.request('/srs/status?lang=en')).params_source,'default');
  assert.equal((await a.request('/srs/status?lang=zh')).params_source,'default');
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM srs_params WHERE user_id<>?').get(ua).n,0);
});

test('exam date in two weeks raises desired retention for that language only',async()=>{
  const ua=userId('srs_a'),d=new Date(Date.now()+7*DAY*1000);
  const date=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  server.db.prepare("INSERT INTO exam_profiles(user_id,exam,target,exam_date,daily_minutes) VALUES(?,'toeic',700,?,30)").run(ua,date);
  server.db.prepare("UPDATE users SET active_exam='toeic' WHERE id=?").run(ua);
  const s=await a.request('/srs/status?lang=en');
  assert.equal(s.exam_date,date);
  assert.equal(s.days_to_exam,7);
  assert.ok(Math.abs(s.desired_retention-0.925)<1e-6);
  assert.equal((await a.request('/srs/status?lang=zh')).desired_retention,0.9);
});
