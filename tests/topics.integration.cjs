const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {startServer,client}=require('./real-server.cjs');
const catalog=require('../content/topics/catalog.json');
const content=require('../content/topics/foundation.json');
const legacy=require('../content/englishmomo/course_words.json').course_words;
const allWords=new Map([...legacy,...content.course_words].map(w=>[w.id,w]));
const topic=(domain,n=0)=>catalog.topics.filter(t=>t.domain_id===domain)[n].id;
let server,a,b,anonymous;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);anonymous=client(server.base);
  for(const [c,username,exam,target]of [[a,'topic_a','toeic',750],[b,'topic_b','ielts',7]]){
    await c.request('/auth/register','POST',{username,password:'test-password-123',display_name:username},201);
    await c.request('/profile','PUT',{exam,target,daily_minutes:45});
  }
});
after(async()=>{await server?.stop();});
test('authored content is reproducible, distinct, contextual and complete for all 160 topics',()=>{
  execFileSync(process.execPath,['scripts/topics_content.cjs','--check'],{cwd:require('node:path').resolve(__dirname,'..')});
  execFileSync(process.execPath,['scripts/topics_catalog.cjs','--check'],{cwd:require('node:path').resolve(__dirname,'..')});
  execFileSync(process.execPath,['scripts/topics_report.cjs','--check'],{cwd:require('node:path').resolve(__dirname,'..')});
  assert.equal(catalog.topic_domains.length,32);assert.equal(catalog.topics.length,160);
  assert.equal(content.course_words.length,1120);assert.equal(content.items.length,320);assert.equal(content.tasks.length,320);
  assert.equal(new Set(content.items.map(i=>i.id)).size,320);
  assert.equal(new Set(content.items.map(i=>JSON.stringify([i.passages,i.audio_script]))).size,320);
  const counts={A:0,B:0,C:0};
  for(const i of content.items){
    assert.equal(i.foundation,true);assert.equal(i.section,'topic');assert.ok(!i.test_id);
    const text=[...(i.passages||[]),...(i.audio_script||[])].map(p=>p.text).join(' ');
    for(const q of i.questions){assert.ok(text.includes(q.evidence),`${i.id}/${q.id} evidence`);assert.ok(q.explanation_vi&&q.trap_vi);if(q.type==='mcq'){assert.equal(new Set(q.options).size,3);assert.ok(q.options[q.answer.charCodeAt(0)-65]);counts[q.answer]++;}}
  }
  assert.ok(Object.values(counts).every(n=>n>100),'Answer positions must vary');
  for(const w of content.course_words){assert.ok(w.meaning_vi&&w.part_of_speech);assert.ok(w.example_en.toLowerCase().includes(w.term.toLowerCase()),w.id);}
  for(const t of catalog.topics){
    const links=content.topic_links.filter(l=>l.topic_id===t.id),words=links.filter(l=>l.resource_type==='course_word').map(l=>allWords.get(l.resource_id));
    assert.ok(words.length>=15&&words.length<=25,t.id);assert.ok(words.every(Boolean));
    for(const skill of ['reading','listening'])assert.equal(content.items.filter(i=>i.topic===t.id&&i.skill===skill).length,1);
    for(const skill of ['writing','speaking']){const tasks=content.tasks.filter(i=>i.topic===t.id&&i.skill===skill);assert.equal(tasks.length,1);assert.ok(tasks[0].outline_vi&&tasks[0].useful_language.length>=5&&tasks[0].samples.length);}
  }
});
test('catalog separates real coverage, filters bilingual accents and enforces authentication',async()=>{
  await anonymous.request('/topics','GET',undefined,401);await anonymous.request('/topics/coverage','GET',undefined,401);
  const c=await a.request('/topics');assert.equal(c.domains.length,32);assert.equal(c.total,160);assert.equal(c.ready,160);
  const coverage=await a.request('/topics/coverage');assert.equal(coverage.ready,160);assert.equal(coverage.linked_resources,3431);
  assert.ok(c.topics.every(t=>t.counts.vocabulary>=15&&t.progress.completed_exercises===0));
  for(const q of ['sức khỏe','suc khoe','SỨC KHỎE'])assert.ok((await a.request('/topics?q='+encodeURIComponent(q))).total>=5);
  const science=await a.request('/topics?domain=science&exam=ielts&skill=reading&level=3');assert.equal(science.total,5);assert.equal(science.ready,5);
  const ai=await a.request('/topics?q=AI%20everyday');assert.equal(ai.total,1);
  const keyword=await a.request('/topics?q=verification%20code');assert.equal(keyword.total,1);assert.equal(keyword.topics[0].topic.id,topic('finance',4));
  assert.equal((await a.request('/topics?q=not-a-real-topic')).total,0);
  await a.request('/topics?level=6','GET',undefined,400);await a.request('/topics?skill=invalid','GET',undefined,400);
  await a.request('/topics/missing','GET',undefined,404);
  const low=await a.request('/topics/'+topic('science')+'?level=1');assert.equal(low.materials.length,0);assert.equal(low.summary.ready,false);
});
test('exact item launch matches requested source and foundation progress is private without exam scoring',async()=>{
  const id=topic('daily-life',0),detail=await a.request('/topics/'+id),r=detail.materials.find(r=>r.resource_type==='item'&&r.skill==='reading');
  assert.ok(r.entry.foundation);assert.equal(r.entry.questions[0].answer,undefined);
  const attempt=await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'topic',item_id:r.id,mode:'drill'});
  assert.equal(attempt.item.id,r.id);await b.request('/practice/'+attempt.attempt_id,'GET',undefined,404);
  const source=content.items.find(i=>i.id===r.id),answers=Object.fromEntries(source.questions.map(q=>[q.id,q.answer]));
  const evidence=Object.fromEntries(source.questions.map(q=>[q.id,q.evidence]));
  const grade=await a.request('/practice/'+attempt.attempt_id+'/submit','POST',{answers,evidence});assert.equal(grade.correct,2);assert.equal(grade.score.value,null);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM mastery WHERE section=?').get('topic').n,0);
  assert.equal(server.db.prepare('SELECT exam FROM attempts WHERE id=?').get(attempt.attempt_id).exam,'foundation');
  assert.equal((await a.request('/topics/'+id)).summary.progress.completed_exercises,1);
  assert.equal((await b.request('/topics/'+id)).summary.progress.completed_exercises,0);
  const saved=(await a.request('/topics/'+id)).materials.find(m=>m.id===r.id);assert.equal(saved.latest_id,attempt.attempt_id);
  await a.request('/practice','POST',{exam:'toeic',skill:'listening',section:'topic',item_id:r.id},400);
  await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'topic',item_id:r.id,mode:'mixed'},400);
  await a.request('/practice','POST',{exam:'toeic',skill:'reading',section:'part5',item_id:'missing'},404);
  const native=await a.request('/practice','POST',{exam:'toeic',skill:'listening',section:'part3',item_id:'toeic-l-p3-006',mode:'drill'});assert.equal(native.item.id,'toeic-l-p3-006');
  await b.request('/practice','POST',{exam:'ielts',skill:'listening',section:'part3',item_id:'toeic-l-p3-006'},400);
  const shared=await b.request('/practice','POST',{exam:'ielts',skill:'reading',section:'topic',item_id:r.id});assert.equal(shared.item.id,r.id);
});
test('foundation errors reach the existing error notebook and remain account-owned',async()=>{
  const source=content.items.find(i=>i.skill==='listening'&&i.topic===topic('science'));
  const attempt=await a.request('/practice','POST',{exam:'toeic',skill:'listening',section:'topic',item_id:source.id});
  await a.request('/practice/'+attempt.attempt_id+'/submit','POST',{answers:{l1:'__wrong__',l2:'__wrong__'}});
  assert.ok((await a.request('/errors')).errors.some(e=>e.item_id===source.id));
  assert.ok(!(await b.request('/errors')).errors.some(e=>e.item_id===source.id));
});
test('topic SRS shares one source card across topics and imported lessons without resets',async()=>{
  const id=topic('family',1),session=await a.request('/course-sessions','POST',{mode:'learn',topic_id:id});
  assert.equal(session.preview.length,5);const ids=session.preview.map(w=>w.id);assert.ok(ids.every(id=>id.startsWith('topic-core-family-')));
  for(const word_id of ids)await a.request(`/course-sessions/${session.id}/known`,'POST',{word_id});
  const before=server.db.prepare('SELECT * FROM course_cards WHERE user_id=1 ORDER BY word_id').all();assert.equal(before.length,5);
  const another=await a.request('/course-sessions','POST',{mode:'learn',topic_id:topic('family',2)});assert.ok(another.preview.every(w=>!ids.includes(w.id)));
  const p=await a.request('/topics/'+topic('family',0));assert.equal(p.summary.progress.learned_vocabulary,5);
  assert.equal((await b.request('/topics/'+id)).summary.progress.learned_vocabulary,0);
  assert.deepEqual(server.db.prepare('SELECT * FROM course_cards WHERE user_id=1 ORDER BY word_id').all(),before);
  const imported=legacy.find(w=>w.lesson_id==='mochi-lesson-436'&&w.term==='transaction');
  const sourceSession=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:imported.lesson_id});assert.ok(sourceSession.preview.some(w=>w.id===imported.id));
  await a.request(`/course-sessions/${sourceSession.id}/known`,'POST',{word_id:imported.id});
  const old=server.db.prepare('SELECT * FROM course_cards WHERE user_id=1 AND word_id=?').get(imported.id);
  const linked=(await a.request('/topics/'+topic('finance'))).materials.find(m=>m.id===imported.id);assert.equal(linked.completed,true);assert.equal(linked.entry.id,imported.id);
  await a.request('/course-sessions','POST',{mode:'learn',topic_id:topic('finance')});
  assert.deepEqual(server.db.prepare('SELECT * FROM course_cards WHERE user_id=1 AND word_id=?').get(imported.id),old);
  await a.request('/course-sessions','POST',{mode:'learn',topic_id:id,lesson_id:imported.lesson_id},400);
  await a.request('/course-sessions','POST',{mode:'learn',topic_id:'missing'},404);
  await b.request(`/course-sessions/${session.id}`,'GET',undefined,404);
});
test('foundation writing and speaking keep revisions, samples and privacy without diagnostic or AI exam grades',async()=>{
  for(const [skill,duration]of [['writing',60],['speaking',75]]){
    const t=content.tasks.find(t=>t.topic===topic('law',4)&&t.skill===skill),text=t.samples[0].text;
    const submitted=await b.request('/submissions','POST',{task_id:t.id,text,duration_sec:duration});
    assert.equal(submitted.task.foundation,true);assert.equal(submitted.heuristic.band_range,null);assert.equal(submitted.heuristic.point_estimate,null);assert.equal(submitted.heuristic.scale,'language_practice');assert.deepEqual(submitted.heuristic.criteria,{});assert.ok(submitted.samples.length);
    await a.request('/submissions/'+submitted.id,'GET',undefined,404);
    await b.request('/submissions/'+submitted.id+'/ai','POST',{},400);
    await b.request('/submissions','POST',{task_id:t.id,text,duration_sec:duration,diagnostic:true},400);
    const revised=await b.request('/submissions','POST',{task_id:t.id,text:text+' I would also check the relevant official information.',duration_sec:duration,parent_id:submitted.id});assert.equal(revised.parent_id,submitted.id);
    assert.equal((await b.request('/topics/'+t.topic)).materials.find(m=>m.id===t.id).latest_id,revised.id);
  }
  const profile=server.db.prepare("SELECT diagnostic_done,est_writing,est_speaking FROM profiles WHERE user_id=(SELECT id FROM users WHERE username='topic_b')").get();
  assert.equal(profile.diagnostic_done,0);assert.equal(profile.est_writing,null);assert.equal(profile.est_speaking,null);
  const tasks=await a.request('/tasks?exam=toeic&skill=writing');assert.ok(tasks.tasks.every(t=>!t.foundation));
  for(const exam of ['toeic','ielts']){const api=exam==='toeic'?a:b,mock=await api.request('/tests','POST',{exam,skill:'reading',mode:'full'});assert.ok(mock.items.every(i=>!i.foundation));}
});
test('server-backed test history paginates, excludes practice and isolates exam and owner',async()=>{
  await anonymous.request('/tests?exam=toeic','GET',undefined,401);
  const userId=server.db.prepare("SELECT id FROM users WHERE username='topic_a'").get().id;
  const baseline=(await a.request('/tests?exam=toeic')).total;
  const insert=server.db.prepare("INSERT INTO attempts(user_id,kind,exam,skill,section,items_json) VALUES(?,'mock_mini','toeic','reading','mixed','[]')");
  for(let n=0;n<22;n++)insert.run(userId);
  const first=await a.request('/tests?exam=toeic&offset=0'),next=await a.request('/tests?exam=toeic&offset=20');
  assert.equal(first.attempts.length,20);assert.ok(next.attempts.length>=2);assert.equal(first.total,baseline+22);assert.ok(first.attempts[0].id>next.attempts[0].id);
  assert.ok(first.attempts.every(r=>r.kind.startsWith('mock_')));assert.equal((await a.request('/tests?exam=ielts')).total,0);
  assert.equal((await b.request('/tests?exam=toeic')).total,0);assert.equal((await b.request('/tests?exam=ielts')).total,1);
  const invalid=await fetch(server.base+'/api/tests?exam=toeic&offset=-1',{headers:{Cookie:a.cookie}});assert.equal(invalid.status,400);
});
