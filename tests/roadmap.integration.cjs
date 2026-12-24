const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
let server,a,b,anonymous,aId;
const day=offset=>{const d=new Date();d.setDate(d.getDate()+offset);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const everyDay=Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,60]));
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);anonymous=client(server.base);
  for(const [c,username,exam,target]of [[a,'roadmap_a','toeic',750],[b,'roadmap_b','ielts',7]]){
    await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
    await c.request('/profile','PUT',{exam,target,daily_minutes:45});
  }
  aId=(await a.request('/me')).id;
});
after(async()=>{await server?.stop();});

test('roadmap creation validates input and builds phases, weekly goals and sessions',async()=>{
  await anonymous.request('/roadmap','GET',undefined,401);
  const none=await a.request('/roadmap');assert.equal(none.roadmap,null);assert.equal(none.defaults.weeks,12);
  for(const bad of [{weeks:53},{weeks:0},{exam_date:day(0)},{exam_date:day(-3)},{exam_date:day(400)},{weeks:4,exam_date:day(30)},{availability:{mon:5}},{availability:{mon:0}},{availability:{funday:30}},{start_time:'7pm'},{rest_dates:[day(-1)]}])
    await a.request('/roadmap','POST',bad,400);
  assert.equal((await fetch(server.base+'/api/roadmap',{method:'POST',headers:{Cookie:a.cookie,'X-Exam-Request':'1','Content-Type':'application/json'},body:JSON.stringify({weeks:4,unknown:1})})).status,422);
  const r=await a.request('/roadmap','POST',{weeks:8,availability:everyDay,start_time:'06:30',rest_dates:[day(3)]});
  assert.equal(r.roadmap.weeks_total,8);assert.equal(r.roadmap.version,1);assert.equal(r.roadmap.availability.start_time,'06:30');
  assert.deepEqual(r.phases.map(p=>p.key),['diagnostic','foundation','skills','timed','taper']);
  assert.equal(r.phases.reduce((n,p)=>n+p.weeks,0),8);assert.ok(r.phases.every(p=>p.note_vi));
  assert.ok(r.weeks.every(w=>w.goals.length>0&&w.goals.every(g=>g.label_vi&&g.count>0)));
  assert.ok(r.method_note_vi.length>=5);
  const diagnostic=r.today.find(s=>s.activity==='diagnostic');
  assert.ok(diagnostic,'first day starts with the diagnostic');assert.equal(diagnostic.action.page,'tests');
  const cal=await a.request(`/roadmap/calendar?from=${day(0)}&to=${day(13)}`);
  assert.equal(cal.days.length,14);assert.equal(cal.days[3].rest,true);assert.equal(cal.days[3].sessions.length,0);
  assert.ok(cal.days.every(d=>d.planned_minutes<=Math.floor(d.available_minutes*1.3)));
  await a.request(`/roadmap/calendar?from=${day(0)}&to=${day(62)}`,'GET',undefined,400);
  await a.request(`/roadmap/calendar?from=${day(5)}&to=${day(1)}`,'GET',undefined,400);
  await a.request('/roadmap/calendar?from=2026-02-30','GET',undefined,400);
  await b.request('/roadmap/calendar','GET',undefined,404);
});

test('sessions auto-complete from real attempts, can be marked, moved and stay private',async()=>{
  server.db.prepare("INSERT INTO attempts(user_id,kind,exam,skill,section,started_at,finished_at,total,correct) VALUES(?,'diagnostic','toeic','general','mixed',datetime('now'),datetime('now'),20,12)").run(aId);
  const r=await a.request('/roadmap');
  const diagnostic=r.today.find(s=>s.activity==='diagnostic');
  assert.equal(diagnostic.status,'done');assert.equal(diagnostic.done_source,'auto');
  const cards=r.today.find(s=>s.activity==='flashcards');
  const url='/roadmap/sessions/'+cards.id;
  await b.request(url,'PATCH',{action:'done'},404);
  await a.request(url,'PATCH',{action:'fly'},400);
  await a.request(url,'PATCH',{action:'move',day:day(-1)},400);
  await a.request(url,'PATCH',{action:'move',day:day(60)},400);
  const done=await a.request(url,'PATCH',{action:'done'});assert.equal(done.session.done_source,'manual');
  await a.request(url,'PATCH',{action:'move',day:day(1)},400);
  await a.request(url,'PATCH',{action:'undo'});
  const moved=await a.request(url,'PATCH',{action:'move',day:day(1)});
  assert.equal(moved.session.status,'moved');assert.equal(moved.session.day,day(1));assert.equal(moved.session.original_day,day(0));
  const skipped=await a.request(url,'PATCH',{action:'skip'});assert.equal(skipped.session.status,'skipped');
  const plan=await a.request('/plan');
  assert.equal(plan.phase,'Chẩn đoán');assert.ok(plan.roadmap.sessions.length>=1);assert.ok(plan.tasks.length>=1);
  const rebalanced=await a.request('/roadmap/rebalance','POST',{});
  assert.equal(rebalanced.sync.regenerated,true);assert.ok(rebalanced.roadmap.version>r.roadmap.version);
  await b.request('/roadmap/rebalance','POST',{},404);
  const weekly=await a.request('/reports/weekly');
  assert.ok(weekly.roadmap.weeks.length>=1);assert.ok(weekly.roadmap.sessions_done>=1);
});

test('ics export is RFC 5545 shaped and recreate replaces the plan',async()=>{
  const response=await fetch(server.base+'/api/roadmap/ics',{headers:{Cookie:a.cookie}});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/^text\/calendar/);
  assert.match(response.headers.get('content-disposition'),/attachment; filename="lo-trinh-toeic.ics"/);
  const body=await response.text();
  assert.ok(body.startsWith('BEGIN:VCALENDAR\r\n')&&body.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!body.replace(/\r\n/g,'').includes('\n'));
  assert.ok(body.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
  assert.ok(body.includes('DTSTART;VALUE=DATE:'));assert.match(body,/DTSTART:\d{8}T063000/);
  const events=(body.match(/BEGIN:VEVENT/g)||[]).length;
  const uids=new Set(body.replace(/\r\n /g,'').split('\r\n').filter(l=>l.startsWith('UID:')));
  assert.equal(uids.size,events);
  assert.equal((await fetch(server.base+'/api/roadmap/ics',{headers:{Cookie:b.cookie}})).status,404);
  const again=await a.request('/roadmap','POST',{weeks:2});
  assert.ok(again.roadmap.version>2);assert.equal(again.roadmap.weeks_total,2);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM roadmaps WHERE user_id=?').get(aId).n,1);
  const ielts=await b.request('/roadmap','POST',{weeks:12});
  assert.ok(ielts.weeks.some(w=>w.goals.some(g=>g.kind==='production'&&g.min_band>=5)));
});

test('writing/speaking sessions open one concrete task; TOEIC S&W is opt-in',async()=>{
  const cal=async(c,days=40)=>(await c.request(`/roadmap/calendar?from=${day(0)}&to=${day(Math.min(days,60))}`)).days.flatMap(d=>d.sessions);
  const production=list=>list.filter(s=>['writing_task','speaking_task'].includes(s.activity));
  // IELTS: production sessions are in the main rotation and point straight at a task.
  await b.request('/roadmap','POST',{weeks:8,availability:everyDay});
  const ielts=production(await cal(b));assert.ok(ielts.length>0);
  for(const s of ielts){
    assert.ok(s.action.params.task_id,'task chosen');
    const task=await b.request(`/tasks/${s.action.params.task_id}`);
    assert.equal(task.skill,s.skill);assert.equal(task.exam,'ielts');
  }
  // TOEIC default: only Listening/Reading, no S&W.
  const off=await a.request('/roadmap','POST',{weeks:8,availability:everyDay});
  assert.equal(off.roadmap.availability.include_speaking_writing,false);
  assert.equal(production(await cal(a)).length,0);
  // Opt in: S&W sessions with TOEIC tasks, labelled as separate from L&R.
  const on=await a.request('/roadmap','POST',{weeks:8,availability:everyDay,include_speaking_writing:true});
  assert.equal(on.roadmap.availability.include_speaking_writing,true);
  const all=await cal(a);const sw=production(all);
  assert.ok(sw.some(s=>s.skill==='writing')&&sw.some(s=>s.skill==='speaking'));
  assert.ok(sw.length<all.filter(s=>s.priority===2).length/2,'S&W stays a minority of main sessions');
  for(const s of sw){const task=await a.request(`/tasks/${s.action.params.task_id}`);assert.equal(task.exam,'toeic');assert.equal(task.skill,s.skill);}
  assert.ok(on.weeks.flatMap(w=>w.goals).some(g=>g.kind==='production'&&/không tính vào điểm L&R/.test(g.label_vi)));
  // Rebalance keeps the choice.
  assert.equal((await a.request('/roadmap/rebalance','POST',{})).roadmap.availability.include_speaking_writing,true);
  // The next task prefers one the learner has not done yet.
  const first=sw.find(s=>s.skill==='writing'),id=first.action.params.task_id;
  await a.request('/submissions','POST',{task_id:id,text:'Thank you for your email. I will send the information tomorrow.',duration_sec:30});
  const again=production(await cal(a)).find(s=>s.id===first.id);
  assert.notEqual(again.action.params.task_id,id,'done task is not offered again first');
});

test('English roadmaps list recommended courses with titles in vocab_quota.courses_detail',async()=>{
  const courses=[...require('../content/englishmomo/courses.json').courses,...['ngsl','tsl','bsl'].flatMap(l=>require(`../content/wordlists/${l}.json`).courses)];
  const title=id=>courses.find(c=>c.id===id).title;
  const toeic=(await a.request('/roadmap')).vocab_quota;
  assert.deepEqual(toeic.courses_detail,toeic.courses.map(id=>({id,title:title(id)})));
  assert.ok(toeic.courses_detail.length>=1&&toeic.courses_detail.every(c=>c.id&&c.title));
  const ielts=client(server.base);
  await ielts.request('/auth/register','POST',{username:'roadmap_ielts',password:'test-password-123',display_name:'roadmap_ielts'},201);
  await ielts.request('/profile','PUT',{exam:'ielts',target:7,daily_minutes:45});
  await ielts.request('/roadmap','POST',{weeks:8,availability:everyDay});
  const q=(await ielts.request('/roadmap')).vocab_quota;
  assert.deepEqual(q.courses,['mochi-course-6','mochi-course-12','mochi-course-13']);
  assert.deepEqual(q.courses_detail,q.courses.map(id=>({id,title:title(id)})));
});

test('a low TOEIC target opens the roadmap with Khởi động weeks',async()=>{
  const low=client(server.base);
  await low.request('/auth/register','POST',{username:'roadmap_low',password:'test-password-123',display_name:'low'},201);
  await low.request('/profile','PUT',{exam:'toeic',target:245,daily_minutes:45},400);
  await low.request('/profile','PUT',{exam:'toeic',target:300,daily_minutes:45});
  const r=await low.request('/roadmap','POST',{weeks:8,availability:everyDay});
  assert.deepEqual(r.phases.map(p=>p.key),['diagnostic','starter','foundation','skills','timed','taper']);
  assert.equal(r.phases.find(p=>p.key==='starter').name_vi,'Khởi động');
  assert.equal(r.phases.reduce((n,p)=>n+p.weeks,0),8);
});

test('practice blocks complete at their dose, 45-minute days review mistakes, words open the quota courses',async()=>{
  const c=client(server.base);
  await c.request('/auth/register','POST',{username:'roadmap_dose',password:'test-password-123',display_name:'dose'},201);
  await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  const id=(await c.request('/me')).id;
  server.db.prepare('UPDATE exam_profiles SET diagnostic_done=1 WHERE user_id=?').run(id);
  const r=await c.request('/roadmap','POST',{weeks:8,availability:Object.fromEntries(Object.keys(everyDay).map(d=>[d,45]))});
  const main=r.today.find(s=>s.priority===2&&['adaptive','drill','mixed'].includes(s.activity));
  assert.ok(main,'a practice block today');
  const attempt=total=>server.db.prepare("INSERT INTO attempts(user_id,kind,exam,skill,section,started_at,finished_at,total,correct) VALUES(?,'practice','toeic',?,'part5',datetime('now'),datetime('now'),?,1)").run(id,main.skill,total);
  const status=async()=>(await c.request('/roadmap')).today.find(s=>s.id===main.id);
  attempt(3);
  assert.equal((await status()).status,'planned','one short attempt is not the block');
  attempt(main.minutes);
  const done=await status();
  assert.equal(done.status,'done');assert.equal(done.done_source,'auto');
  const days=(await c.request(`/roadmap/calendar?from=${day(0)}&to=${day(20)}`)).days;
  const sessions=days.flatMap(d=>d.sessions);
  assert.ok(days.filter(d=>d.sessions.some(s=>s.activity==='error_review')).length>=3,'error review on 45-minute days');
  const words=sessions.find(s=>s.activity==='new_words');
  assert.deepEqual(words.action.params.course_ids,['mochi-course-10','tsl','bsl']);
});
