const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// HSK roadmap and reports (Đợt 1F): per-level skills, new-word quota, combined budget across languages.
const zhDir=path.join(__dirname,'..','content','zh','vocab');
const zhWords=fs.readdirSync(zhDir).filter(f=>f.endsWith('.json')).flatMap(f=>require(path.join(zhDir,f)).course_words||[]);
const hsk1=zhWords.filter(w=>w.zh?.hsk===1).slice(0,6).map(w=>w.id);
const day=offset=>{const d=new Date();d.setDate(d.getDate()+offset);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const everyDay=m=>Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,m]));
let server,a,b,aId,bId;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  for(const [c,username] of [[a,'zhr_a'],[b,'zhr_b']])await c.request('/auth/register','POST',{username,password:'test-password-123'},201);
  aId=(await a.request('/me')).id;bId=(await b.request('/me')).id;
});
after(async()=>{await server?.stop();});

test('HSK roadmap: level skills, word quota, no English-only activities, own calendar and ICS',async()=>{
  assert.equal(hsk1.length,6);
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:60});
  await a.request('/roadmap','POST',{weeks:4,availability:everyDay(60)});
  await a.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:45});
  const none=await a.request('/roadmap');
  assert.equal(none.roadmap,null);
  // HSK3 has a full paper in the library, so a diagnostic week and mocks are scheduled.
  const diag=none.defaults.phases.includes('diagnostic');
  const r=await a.request('/roadmap','POST',{weeks:6,availability:everyDay(60),include_speaking_writing:true});
  assert.equal(r.roadmap.exam,'hsk');assert.equal(r.roadmap.availability.include_speaking_writing,true);
  assert.equal(r.phases.some(p=>p.key==='diagnostic'),diag);
  assert.ok(r.method_note_vi.some(n=>n.includes('HSKK')));
  const q=r.vocab_quota;
  assert.equal(q.target_level,3);assert.ok(q.missing>0);
  // Needed = missing ÷ days; scheduled = capped by the review load of the daily card time.
  assert.equal(q.needed_per_day,Math.ceil(q.missing/q.days_remaining));
  assert.equal(q.per_day,Math.min(q.needed_per_day,q.new_cap,q.ceiling));assert.equal(q.ceiling,20);
  if(q.needed_per_day>q.per_day)assert.match(q.warning_vi,/phút|lùi ngày thi/);
  // HSK3: handwriting on by default, at most 10 new characters a day.
  assert.equal(r.roadmap.availability.handwriting,true);
  assert.ok(q.handwriting.missing>0&&q.handwriting.per_day>0&&q.handwriting.per_day<=10);
  // Two languages at 60 + 60 minutes a day against a 60-minute budget.
  assert.deepEqual(r.combined.other_exams,['toeic']);assert.equal(r.combined.budget_minutes,60);
  assert.ok(r.combined.overloaded_days>0);assert.match(r.combined.warning_vi,/TOEIC/);
  const cal=await a.request(`/roadmap/calendar?from=${day(0)}&to=${day(41)}`);
  assert.equal(cal.budget_minutes,60);assert.ok(cal.days.some(d=>d.other_minutes>0));
  const sessions=cal.days.flatMap(d=>d.sessions);
  assert.ok(!sessions.some(s=>/youtube|extensive/.test(s.activity)),JSON.stringify([...new Set(sessions.map(s=>s.activity))]));
  assert.ok(sessions.some(s=>s.activity==='grammar'&&s.action.page==='grammar'),'HSK grammar hub is scheduled');
  assert.equal(sessions.some(s=>s.activity==='diagnostic'),diag);
  assert.ok(sessions.filter(s=>/mock|diagnostic/.test(s.activity)).every(s=>s.action.page==='tests'));
  const hw=sessions.filter(s=>s.activity==='handwriting');
  assert.ok(hw.length>0&&hw.every(s=>s.skill==='writing'&&s.minutes<=10&&s.action.params.course_id==='zh-handwriting'),'handwriting sessions');
  assert.match(hw[0].title,/chữ\)/);
  const main=new Set(sessions.filter(s=>s.priority===2).map(s=>s.skill));
  for(const skill of ['listening','reading','writing','vocabulary'])assert.ok(main.has(skill),skill);
  const words=sessions.filter(s=>s.activity==='new_words');
  assert.ok(words.length>0);assert.equal(words[0].action.page,'courses');
  assert.ok(words[0].action.params.new_words>=q.per_day);assert.match(words[0].title,/từ\)/);
  // HSK3 writing is objective practice; HSKK speaking is opt-in task practice.
  assert.ok(sessions.filter(s=>s.skill==='writing'&&s.priority===2).every(s=>s.action.page==='practice'));
  assert.ok(sessions.some(s=>s.skill==='speaking'&&s.action.page==='speaking'));
  const ics=await fetch(server.base+'/api/roadmap/ics',{headers:{Cookie:a.cookie}});
  assert.equal(ics.status,200);assert.match(ics.headers.get('content-disposition'),/lo-trinh-hsk\.ics/);
  const body=await ics.text();assert.match(body,/X-WR-CALNAME:Lộ trình HSK/);assert.match(body,/Mục tiêu: HSK 3/);
  // Switching back shows the English roadmap with the same warning from its side.
  await a.request('/profile/active','POST',{exam:'toeic'});
  const en=await a.request('/roadmap');
  assert.equal(en.roadmap.exam,'toeic');assert.deepEqual(en.vocab_quota.courses,['mochi-course-10','tsl','bsl']);
  assert.ok(en.vocab_quota.per_day<=en.vocab_quota.new_cap&&en.vocab_quota.per_day<=20);assert.deepEqual(en.combined.other_exams,['hsk']);
  await a.request('/profile/active','POST',{exam:'hsk'});
  // A learner with one roadmap has nothing to combine, and never sees another learner's plan.
  await b.request('/profile','PUT',{exam:'hsk',target:1,daily_minutes:30});
  const rb=await b.request('/roadmap','POST',{weeks:4});
  assert.equal(rb.combined,null);
  assert.ok(!(await b.request(`/roadmap/calendar?from=${day(0)}&to=${day(13)}`)).days.some(d=>d.other_minutes>0));
  const bSessions=(await b.request(`/roadmap/calendar?from=${day(0)}&to=${day(27)}`)).days.flatMap(d=>d.sessions);
  assert.ok(!bSessions.some(s=>s.skill==='writing'||s.skill==='speaking'),'HSK1 has no writing part and no HSKK');
  assert.equal(rb.roadmap.availability.handwriting,null,'handwriting is an HSK2–3 option');
  // Tone gate: no tone log yet, so each of the first 14 days opens with a tone drill.
  const gateDays=(await b.request(`/roadmap/calendar?from=${day(0)}&to=${day(13)}`)).days.filter(d=>d.sessions.length);
  assert.ok(gateDays.length>=12);
  for(const d of gateDays)assert.ok(d.sessions.some(s=>s.activity==="tones"),d.date+JSON.stringify(d.sessions.map(s=>[s.activity,s.minutes,s.phase])));
  await b.request(`/roadmap/sessions/${sessions[0].id}`,'PATCH',{action:'done'},404);
});

test('HSK reports: 0–100 parts, word coverage per level, time per language, pooled streak',async()=>{
  const db=server.db,now=Math.floor(Date.now()/1000);
  const sid=db.prepare("INSERT INTO course_sessions(user_id,state_json,created_at) VALUES(?,'{}',?)").run(aId,now).lastInsertRowid;
  hsk1.forEach((id,i)=>{
    db.prepare("INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at,lang) VALUES(?,?,?,3,1000,?,'zh')").run(aId,id,sid,now);
    // Two words are at the top review level, the rest just started.
    db.prepare("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,?,5,?,0,3,0,3,0,?,?,1,'zh')").run(aId,id,i<2?30:0.5,i<2?2:1,now,now+86400);
  });
  for(const [offset,lang,seconds] of [[-1,'en',1200],[0,'zh',600]]){
    db.prepare('INSERT INTO study_time(user_id,day,seconds) VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds').run(aId,day(offset),seconds);
    db.prepare('INSERT INTO study_time_lang(user_id,day,lang,seconds) VALUES(?,?,?,?)').run(aId,day(offset),lang,seconds);
  }
  const rm=await a.request('/roadmap');
  const goal=rm.weeks.find(w=>w.current).goals.find(g=>g.kind==='new_words');
  assert.ok(goal,'the week has a new-word goal');assert.equal(goal.progress,6);
  const s=await a.request('/reports/summary?range=7d');
  assert.equal(s.exam,'hsk');
  assert.deepEqual(s.prediction.parts.map(p=>[p.skill,p.max,p.target]),[['listening',100,60],['reading',100,60],['writing',100,60]]);
  assert.equal(s.prediction.target,180);
  const cov=s.vocab_coverage;
  assert.equal(cov.target_level,3);
  const l1=cov.levels.find(l=>l.level===1);
  assert.equal(l1.learned,6);assert.equal(l1.mastered,2);assert.equal(l1.syllabus_words,300);
  assert.equal(cov.to_target.learned,6);assert.equal(cov.to_target.missing,cov.to_target.total-6);
  assert.equal(rm.vocab_quota.missing,cov.to_target.missing);
  const vocab=s.skills.find(x=>x.skill==='vocabulary');
  assert.equal(vocab.estimate.target,100);assert.ok(vocab.estimate.value>0);
  const by=Object.fromEntries(s.time.by_lang.map(l=>[l.lang,l.minutes]));
  assert.deepEqual(by,{en:20,zh:10});
  assert.ok(s.time.streak_current>=2,'English and Chinese days share one streak');
  const w=await a.request('/reports/weekly');
  assert.equal(w.time_by_lang.length,2);
  // Other learners see none of it.
  const other=await b.request('/reports/summary?range=7d');
  assert.ok(other.time.by_lang.every(l=>l.minutes===0));
  assert.equal(other.vocab_coverage.to_target.learned,0);
  assert.deepEqual(other.prediction.parts.map(p=>p.skill),['listening','reading']);
});

test('tone gate passed: the warm-up days drop at the next rebalance',async()=>{
  const ins=server.db.prepare("INSERT INTO zh_tone_log(user_id,word_id,expected,answered,mode,correct) VALUES(?,?,?,?,?,1)");
  for(let i=0;i<100;i++)ins.run(bId,'zh:x','43','43','listen');
  for(let i=0;i<30;i++)ins.run(bId,'zh:x','43','43','type');
  await b.request('/roadmap/rebalance','POST',{});
  const week=(await b.request(`/roadmap/calendar?from=${day(1)}&to=${day(7)}`)).days.flatMap(d=>d.sessions);
  assert.ok(week.filter(s=>s.activity==='tones').length<=2,JSON.stringify(week.map(s=>s.activity)));
  const gp=(await b.request('/roadmap')).gate_progress;
  assert.equal(gp.kind,'tone');assert.equal(gp.passed,true);assert.equal(gp.window,100);
  assert.deepEqual(gp.metrics,{listen_acc:1,typing_acc:1,listen_attempts:100,typing_attempts:30});
  assert.deepEqual(gp.thresholds,{listen_acc:0.85,typing_acc:0.8,listen_min:50,typing_min:20});
  const t=await b.request('/zh/tones');
  assert.deepEqual(t.gate,gp);
  assert.ok(['vivian','serena','uncle_fu','eric','aiden','ryan'].includes(t.voice));
});

test('handwriting cards are self-rated and only come from the handwriting deck',async()=>{
  const deck=require('../content/zh/writing/handwriting.json');
  assert.equal(deck.course_words.length,250);
  assert.ok(deck.course_words.every(w=>/^zhw:/.test(w.id)&&[...w.term].length===1));
  const s=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:'zhw-l01'});
  assert.ok(s.preview.every(w=>w.id.startsWith('zhw:')&&typeof w.show_pinyin==='boolean'));
  const q=(await a.request(`/course-sessions/${s.id}`)).question;
  assert.equal(q.kind,'write');assert.equal(q.self_rated,true);assert.deepEqual(q.answers,['again','good']);
  assert.ok(q.prompt&&q.hint&&q.reveal.term);
  await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn:0,answer:q.reveal.term},400);
  const r=await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn:0,answer:'good'});
  assert.equal(r.correct,true);assert.equal(r.rating,3);
  // The deck is not HSK vocabulary: word lists stay as they were.
  const words=await a.request('/zh/words?level=1&limit=200');
  assert.ok(!words.words.some(w=>w.id.startsWith('zhw:')));
});

test('reading cards never attach English words to the HSK exam',async()=>{
  await a.request('/reading/cards','POST',{word:'neighbors',context:'My neighbors are kind.',exam:'hsk'},400);
  // Without an exam the active HSK profile is skipped for the learner's English one.
  await a.request('/reading/cards','POST',{word:'neighbors',context:'My neighbors are kind.'});
  assert.equal(server.db.prepare("SELECT exam FROM review_cards WHERE user_id=? AND word='neighbor' AND direction='en_vi'").get(aId).exam,'toeic');
  // A learner with only an HSK profile must pick an English exam.
  await b.request('/reading/cards','POST',{word:'neighbors'},400);
});
