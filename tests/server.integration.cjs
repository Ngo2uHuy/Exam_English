// Every migration bumps user_version by one, so the expected version tracks the folder.
const MIGRATION_COUNT = require('node:fs').readdirSync(require('node:path').join(__dirname,'..','migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).length;
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {startServer,client} = require('./real-server.cjs');
let server,a,b,anon;
before(async () => {
  server = await startServer(); a = client(server.base); b = client(server.base); anon = client(server.base);
  await a.request('/auth/register','POST',{username:'integration_a',password:'test-password-123',display_name:'Learner'},201);
  await b.request('/auth/register','POST',{username:'integration_b',password:'test-password-123'},201);
  for (const c of [a,b]) await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
});
after(async () => { await server?.stop(); });

test('website resources are authenticated and filter correctly across every provider',async () => {
  await anon.request('/resources?exam=toeic','GET',undefined,401);
  const toeic=await a.request('/resources?exam=toeic');
  const ielts=await a.request('/resources?exam=ielts');
  const official=require('../content/resources/official-collected.json').resources.length;
  const websites=[...toeic.resources,...ielts.resources].filter(r=>!r.id.startsWith('official-ielts-'));
  assert.equal(toeic.total,35);assert.equal(ielts.total,39+official);
  assert.equal(new Set(websites.map(r=>r.provider)).size,24);
  const liz=await a.request('/resources?exam=ielts&skill=writing&kind=lesson&q=Liz');
  assert.equal(liz.total,2);
  assert.ok(liz.resources.every(r=>r.provider==='IELTS Liz'&&r.skill==='writing'));
  const training=await a.request('/resources?exam=toeic&q=TOEIC%20Training');
  assert.equal(training.total,3);
  assert.ok(training.resources.every(r=>new URL(r.url).hostname==='www.toeic-training.com'));
});

test('real picture assets require a session and picture descriptions stay hidden',async () => {
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  const practice=await a.request('/practice','POST',{exam:'toeic',skill:'listening',section:'part1'});
  assert.match(practice.item.image,/^toeic-p1-.*\.png$/);
  assert.equal(practice.item.image_description ?? null,null);
  const url=server.base+'/api/assets/'+practice.item.image;
  assert.equal((await fetch(url)).status,401);
  const photo=await fetch(url,{headers:{Cookie:a.cookie}});
  assert.equal(photo.status,200);
  assert.equal(photo.headers.get('content-type'),'image/png');
  assert.equal(Buffer.from(await photo.arrayBuffer()).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  for(const name of ['..%5csecret.png','.hidden.png','missing.png','not-an-image.txt']){
    assert.equal((await fetch(server.base+'/api/assets/'+name,{headers:{Cookie:a.cookie}})).status,404);
  }
  const picture=await a.request('/tasks/toeic-w-pic-001');
  assert.ok(picture.image); assert.equal(picture.data ?? null,null); assert.equal(picture.samples,undefined);
  const chart=await a.request('/tasks/ielts-w1-001');
  assert.equal(chart.image,'ielts-w1-001.png'); assert.match(chart.data,/94/);
});

test('migration 002 to 014 preserves existing users and review schedules',async () => {
  const old=await startServer({legacyDatabase:true});
  try {
    assert.equal(old.db.prepare('PRAGMA user_version').get().user_version,MIGRATION_COUNT);
    assert.equal(old.db.prepare('SELECT display_name FROM users').get().display_name,'Existing learner');
    const card=old.db.prepare('SELECT context,due_at,entry_json,exam FROM review_cards').get();
    assert.equal(card.context,'existing context'); assert.equal(card.due_at,'2026-01-01');
    assert.equal(card.entry_json,null); assert.equal(card.exam,null);
    assert.deepEqual(old.db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally { await old.stop(); }
});

test('real sessions, CSRF header, login/logout and migrated SQLite schema',async () => {
  await anon.request('/me','GET',undefined,401);
  await anon.request('/auth/login','POST',{username:'integration_a',password:'test-password-123'},403,{'X-Exam-Request':''});
  await anon.request('/auth/login','POST',{username:'integration_a',password:'incorrect-password'},401);
  await anon.request('/auth/login','POST',{username:'integration_a',password:'test-password-123'});
  assert.equal((await anon.request('/me')).display_name,'Learner');
  await anon.request('/auth/logout','POST',{},204);
  await anon.request('/me','GET',undefined,401);
  assert.equal(server.db.prepare('PRAGMA user_version').get().user_version,MIGRATION_COUNT);
  assert.equal(server.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(server.db.prepare('PRAGMA foreign_key_check').all(),[]);
  const session = server.db.prepare('SELECT token_hash FROM sessions LIMIT 1').get();
  assert.notEqual(session.token_hash,a.cookie.split('=')[1]);
});

test('reading evidence, ownership, persisted result, error review and reflection',async () => {
  const p = await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part7_single'});
  const url = `/practice/${p.attempt_id}`;
  await b.request(url,'GET',undefined,404);
  await b.request(url+'/submit','POST',{answers:{}},404);
  await a.request(url+'/submit','POST',{answers:{}},400);
  const evidence = Object.fromEntries(p.item.questions.map(q => [q.id,p.item.passages.map(p => p.text).join(' ').slice(0,1000)]));
  const result = await a.request(url+'/submit','POST',{answers:{},evidence});
  assert.equal(result.total,p.item.questions.length);
  assert.deepEqual(await a.request(url+'/submit','POST',{answers:{},evidence}),result);
  assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM answers WHERE attempt_id=?').get(p.attempt_id).n,result.total);
  assert.equal((await a.request(url)).result.total,result.total);
  await b.request('/reflections','POST',{attempt_id:p.attempt_id,reason:'vocabulary'},404);
  await a.request('/reflections','POST',{attempt_id:p.attempt_id,reason:'vocabulary'});
  const error = (await a.request('/errors?exam=toeic')).errors.find(e => e.item_id === p.item.id);
  assert.ok(error);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate()+1);
  assert.equal(error.due_at,`${tomorrow.getFullYear()}-${String(tomorrow.getMonth()+1).padStart(2,'0')}-${String(tomorrow.getDate()).padStart(2,'0')}`);
  server.db.prepare("UPDATE error_log SET due_at='2000-01-01' WHERE user_id=1").run();
  await b.request('/errors/review','POST',{item_id:error.item_id,question_id:error.question_id,response:'A',stage:0},400);
  assert.equal((await a.request('/errors/review','POST',{item_id:error.item_id,question_id:error.question_id,response:result.feedback.find(q=>q.id===error.question_id).answer,stage:0})).correct,true);
});

test('custom phrase SRS: bidirectional, exam filter, ownership and stale review',async () => {
  await a.request('/srs','POST',{word:'take a measured approach',meaning_vi:'tiếp cận thận trọng',exam:'toeic',context:'We take a measured approach.'});
  const cards = (await a.request('/srs?exam=toeic')).cards.filter(c=>c.word === 'take a measured approach');
  assert.equal(cards.length,2);
  assert.equal((await a.request('/srs?exam=ielts')).cards.length,0);
  assert.equal((await b.request('/srs?exam=toeic')).cards.length,0);
  const review = {word:cards[0].word,direction:cards[0].direction,quality:5,version:cards[0].version};
  await b.request('/srs/review','POST',review,404);
  assert.equal((await a.request('/srs/review','POST',review)).interval_days,1);
  await a.request('/srs/review','POST',review,409);
});

test('study clock is server bounded, persisted once, and private',async () => {
  const item = (await a.request('/study?exam=toeic&skill=reading&level=2')).items[0];
  assert.ok(item.passages.length);
  const study = await a.request('/study','POST',{item_id:item.id,mode:'scan'});
  await b.request(`/study/${study.id}/finish`,'POST',{seconds:100},404);
  await a.request(`/study/${study.id}/finish`,'POST',{seconds:0},400);
  server.db.prepare('UPDATE study_sessions SET started_at=unixepoch()-12 WHERE id=?').run(study.id);
  const result = await a.request(`/study/${study.id}/finish`,'POST',{seconds:7200});
  assert.ok(result.seconds >= 12 && result.seconds <= 15);
  assert.ok(result.words > 0 && result.wpm > 0);
  const activity = server.db.prepare('SELECT SUM(seconds) AS n FROM activity WHERE user_id=1').get().n;
  assert.deepEqual(await a.request(`/study/${study.id}/finish`,'POST',{seconds:1}),result);
  assert.equal(server.db.prepare('SELECT SUM(seconds) AS n FROM activity WHERE user_id=1').get().n,activity);
  assert.ok((await a.request('/dashboard')).study.some(s=>s.item_id===item.id));
});

test('submission client_id makes resends idempotent per user',async () => {
  const task = (await a.request('/tasks?exam=toeic&skill=writing')).tasks.find(t=>t.section==='w_email');
  const input = {task_id:task.id,text:'Thank you for your message. I will reply with the details tomorrow morning.',duration_sec:30,client_id:'11111111-aaaa-bbbb-cccc-123456789012'};
  const count = () => server.db.prepare('SELECT COUNT(*) n FROM submissions WHERE user_id=1').get().n;
  const activity = () => server.db.prepare('SELECT COALESCE(SUM(seconds),0) n FROM activity WHERE user_id=1').get().n;
  const before = count();
  const first = await a.request('/submissions','POST',input);
  const seconds = activity();
  const [second,third] = await Promise.all([a.request('/submissions','POST',input),a.request('/submissions','POST',input)]);
  assert.equal(count(),before + 1);
  assert.equal(activity(),seconds,'no second activity credit');
  for (const again of [second,third]) { assert.equal(again.id,first.id); assert.deepEqual(again.heuristic,first.heuristic); assert.equal(again.duplicate,true); }
  await a.request('/submissions','POST',{...input,client_id:'bad id!'},400);
  await a.request('/submissions','POST',{...input,client_id:'short'},400);
  const c = client(server.base);
  await c.request('/auth/register','POST',{username:'integration_idem',password:'test-password-123'},201);
  await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  const theirs = await c.request('/submissions','POST',input);
  assert.notEqual(theirs.id,first.id,'another user is not affected by the same key');
  assert.equal(theirs.duplicate,undefined);
  assert.equal(count(),before + 1);
});

test('writing models, revisions, speaking self-review and private feedback',async () => {
  const tasks = (await a.request('/tasks?exam=toeic&skill=writing')).tasks;
  const task = tasks.find(t=>t.section==='w_email');
  assert.ok((await a.request(`/tasks/${task.id}/model`)).samples.length);
  const input = {task_id:task.id,text:'Thank you for your email. I will send the requested information tomorrow because our team needs time to check the details.',duration_sec:60};
  const original = await a.request('/submissions','POST',input);
  const revision = await a.request('/submissions','POST',{...input,text:input.text+' Please contact me if you have any questions.',parent_id:original.id});
  assert.equal(revision.parent_id,original.id); assert.ok(revision.comparison);
  await b.request(`/submissions/${original.id}`,'GET',undefined,404);
  await b.request('/submissions','POST',{...input,parent_id:original.id},404);
  const speaking = (await a.request('/tasks?exam=toeic&skill=speaking')).tasks.find(t=>t.section==='s_read_aloud');
  const speech = await a.request('/submissions','POST',{task_id:speaking.id,text:speaking.data||speaking.prompt,duration_sec:40,self_review:'00:10: cần rõ âm cuối'});
  assert.equal(speech.heuristic.self_review,'00:10: cần rõ âm cuối');
  assert.equal(speech.heuristic.criteria.pronunciation,null);
  assert.ok(speech.metrics.read_aloud);
  assert.equal((await b.request('/submissions')).submissions.length,0);
});

test('dictation/shadowing text comparison stores only the current user log',async () => {
  const item = (await a.request('/study?exam=toeic&skill=listening&level=2')).items[0];
  const result = await a.request('/dictation','POST',{item_id:item.id,line_index:0,text:item.audio_script[0].text});
  assert.equal(result.accuracy,1);
  await a.request('/dictation','POST',{item_id:item.id,line_index:99999,text:'test'},404);
  assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM dictation_logs WHERE user_id=1').get().n,1);
  assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM dictation_logs WHERE user_id=2').get().n,0);
});

test('mixed practice rotates sections and dashboard due counts follow the active exam',async () => {
  const sections=[];
  for (let i=0;i<4;i++) sections.push((await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'mixed',mode:'mixed'})).item.section);
  assert.equal(new Set(sections).size,4);
  server.db.prepare("UPDATE error_log SET due_at='2000-01-01' WHERE user_id=1").run();
  const toeic=await a.request('/dashboard');
  assert.equal(toeic.srs_due,(await a.request('/srs?exam=toeic')).cards.length);
  assert.ok(toeic.errors_due>0);
  await a.request('/profile','PUT',{exam:'ielts',target:7,daily_minutes:45});
  const ielts=await a.request('/dashboard');
  assert.equal(ielts.srs_due,0); assert.equal(ielts.errors_due,0);
  assert.equal((await a.request('/progress')).errors_due,0);
  assert.equal((await a.request('/errors')).errors.length,0);
  await a.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
});

test('Part 1 options-only and Part 2 response lines support dictation/shadowing',async () => {
  for (const section of ['part1','part2']) {
    const {item}=await a.request('/practice','POST',{exam:'toeic',skill:'listening',section});
    const lines=[...item.audio_script.map(l=>l.text)];
    for (const q of item.questions) {
      if (q.prompt) lines.push(q.prompt);
      q.options.forEach((option,index)=>lines.push(`${q.labels[index]}. ${option}`));
    }
    assert.ok(lines.length>item.audio_script.length);
    const result=await a.request('/dictation','POST',{item_id:item.id,line_index:lines.length-1,text:lines.at(-1)});
    assert.equal(result.accuracy,1);
  }
});

test('selected listening/reading diagnostics allow 30 minutes; combined is a short 30-minute screening',async () => {
  for (const exam of ['toeic','ielts']) {
    await a.request('/profile','PUT',{exam,target:exam==='toeic'?750:7,daily_minutes:45});
    for (const skill of ['listening','reading','general']) {
      const diagnostic=await a.request('/tests','POST',{exam,skill,mode:'diagnostic'});
      assert.equal(diagnostic.duration_sec,1800);
      assert.ok(diagnostic.deadline-diagnostic.server_now>=1799 && diagnostic.deadline-diagnostic.server_now<=1800);
    }
  }
});

for (const exam of ['toeic','ielts']) for (const mode of ['mini','full']) test(`${exam} ${mode}: real content, saved section locks, audio once and idempotent grading`,async () => {
  await a.request('/profile','PUT',{exam,target:exam==='toeic'?750:7,daily_minutes:45});
  const test = await a.request('/tests','POST',{exam,mode,skill:'general'});
  const url = `/tests/${test.attempt_id}`;
  const count = test.items.reduce((n,item)=>n+item.questions.length,0);
  if (mode === 'full') assert.equal(count,exam === 'toeic'?200:80); else if (exam === 'toeic') assert.ok(count >= 40);
  // IELTS mini: one section + one passage (each a whole IELTS part), never the 80-question paper in 40 minutes.
  else { assert.deepEqual(test.items.map(i=>i.skill),['listening','reading']); assert.ok(count >= 20 && count < 40,`IELTS mini has ${count} questions`); }
  assert.ok(test.items.every(i=>i.questions.every(q=>q.answer===undefined) && i.audio_script.length===0));
  await b.request(url,'GET',undefined,404);
  const listening = test.items.find(i=>i.skill==='listening'), reading = test.items.find(i=>i.skill==='reading');
  const audio = await a.request(url+'/audio','POST',{item_id:listening.id});
  assert.ok(audio.audio_script.length || audio.questions.length);
  await a.request(url+'/audio','POST',{item_id:listening.id},409);
  const answers = {[reading.id]:{[reading.questions[0].id]:'A'},[listening.id]:{[listening.questions[0].id]:'A'}};
  const saved = await a.request(url+'/draft','PUT',{answers});
  if (mode === 'full') {
    assert.equal(saved.answers[reading.id],undefined);
    assert.ok(saved.answers[listening.id]);
    const readingDuration = exam==='toeic'?4500:3600;
    server.db.prepare('UPDATE attempts SET deadline=unixepoch()+? WHERE id=?').run(readingDuration-1,test.attempt_id);
    const next = await a.request(url+'/draft','PUT',{answers:{[reading.id]:answers[reading.id],[listening.id]:{[listening.questions[0].id]:'B'}}});
    assert.equal(next.answers[listening.id][listening.questions[0].id],'A');
    assert.equal(next.answers[reading.id][reading.questions[0].id],'A');
    await a.request(url+'/audio','POST',{item_id:listening.id},409);
  }
  server.db.prepare('UPDATE attempts SET deadline=unixepoch()-1 WHERE id=?').run(test.attempt_id);
  const resumed = await a.request(url);
  assert.equal(resumed.result.expired,true); assert.equal(resumed.result.total,count);
  assert.deepEqual(await a.request(url+'/submit','POST',{answers:{}}),resumed.result);
  assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM answers WHERE attempt_id=?').get(test.attempt_id).n,count);
  await a.request(url+'/draft','PUT',{answers:{}},409);
});

test('without any Claude credential AI is hidden and grading never spends quota',async () => {
  // Client::from_env builds without a credential; an empty profile dir keeps machines logged in with `ant` honest.
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'no-ai-'));
  const bare = await startServer({env:{ANTHROPIC_CONFIG_DIR:dir,ANTHROPIC_PROFILE:'',ANTHROPIC_AUTH_TOKEN:'',ANTHROPIC_BASE_URL:''}});
  try {
    const c = client(bare.base);
    await c.request('/auth/register','POST',{username:'no_ai_user',password:'test-password-123'},201);
    await c.request('/profile','PUT',{exam:'ielts',target:6.5,daily_minutes:45});
    assert.equal((await c.request('/ai/status')).enabled,false);
    const task = (await c.request('/tasks?exam=ielts&skill=writing')).tasks[0];
    const sub = await c.request('/submissions','POST',{task_id:task.id,text:'The chart shows a clear rise in sales over the period.',duration_sec:300});
    await c.request(`/submissions/${sub.id}/ai`,'POST',{},503);
    assert.equal(bare.db.prepare('SELECT COUNT(*) AS n FROM ai_usage').get().n,0);
  } finally { await bare.stop(); require('node:fs').rmSync(dir,{recursive:true,force:true}); }
});
