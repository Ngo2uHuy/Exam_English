// Learning loops added on 2026-12-30: rewriting one's own sentences, minimal-pair listening, measured pauses.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {startServer,client} = require('./real-server.cjs');
let server,a,b;
before(async () => {
  server = await startServer(); a = client(server.base); b = client(server.base);
  for (const [c,name] of [[a,'fix_a'],[b,'fix_b']]) {
    await c.request('/auth/register','POST',{username:name,password:'test-password-123'},201);
    await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  }
});
after(async () => { await server?.stop(); });
const today = () => server.db.prepare("UPDATE corrections SET due_at=date('now','-1 day')").run();

test('own mistakes come back as sentences to rewrite and follow the 1-3-7 schedule',async () => {
  const task = (await a.request('/tasks?exam=toeic&skill=writing')).tasks.find(t => t.section === 'w_email');
  const sent = await a.request('/submissions','POST',{task_id:task.id,text:'Dear Ms. Lee,\n\nShe have a car. We discuss about prices every day.\n\nRegards'});
  assert.deepEqual(sent.corrections.map(c => c.sentence),['She have a car.','We discuss about prices every day.']);
  assert.ok(sent.corrections.every(c => !('expected' in c)));
  const [first,second] = sent.corrections;
  assert.equal((await a.request('/corrections')).corrections.length,0);
  // Practice right after the essay never moves the schedule.
  const early = await a.request(`/corrections/${first.id}/answer`,'POST',{text:'She has a car.',stage:0});
  assert.equal(early.correct,true); assert.equal(early.stage,0);
  const due = (await a.request('/dashboard')).errors_due; today();
  assert.equal((await a.request('/dashboard')).errors_due,due + 2);
  await b.request(`/corrections/${first.id}/answer`,'POST',{text:'She has a car.',stage:0},404);
  const open = await a.request(`/corrections/${first.id}/answer`,'POST',{text:'She owns a car.',stage:0});
  assert.equal(open.settled,false); assert.equal(open.expected,'She has a car.');
  const mine = await a.request(`/corrections/${first.id}/answer`,'POST',{text:'She owns a car.',stage:0,verdict:'mine_ok'});
  assert.equal(mine.correct,true); assert.equal(mine.stage,1);
  const unchanged = await a.request(`/corrections/${second.id}/answer`,'POST',{text:second.sentence,stage:0,verdict:'mine_ok'});
  assert.equal(unchanged.correct,false); assert.equal(unchanged.stage,0);
  for (const stage of [1,2]) { today(); await a.request(`/corrections/${first.id}/answer`,'POST',{text:'she has a car',stage}); }
  today(); assert.deepEqual((await a.request('/corrections')).corrections.map(c => c.id),[second.id]);
  assert.equal((await a.request(`/submissions/${sent.id}`)).corrections.length,1);
});

test('minimal pairs come from library words, are graded and logged per learner',async () => {
  const d = await a.request('/en/pairs?contrast=i');
  assert.equal(d.options.length,2); assert.ok(d.options.includes(d.audio_text));
  const other = d.options.find(o => o !== d.audio_text);
  const wrong = await a.request('/en/pairs/answer','POST',{contrast:'i',expected:d.audio_text,answered:other});
  assert.equal(wrong.correct,false); assert.ok(wrong.words.every(w => w.ipa && w.meaning_vi));
  assert.equal(wrong.stats.find(s => s.code === 'i').attempts,1);
  assert.equal((await b.request('/en/pairs')).stats.reduce((n,s) => n + s.attempts,0),0);
  await a.request('/en/pairs?contrast=nope','GET',undefined,400);
  await a.request('/en/pairs/answer','POST',{contrast:'i',expected:'ship',answered:'zzz'},400);
});

test('read-aloud is compared with the passage only and pauses are kept when plausible',async () => {
  const task = (await a.request('/tasks?exam=toeic&skill=speaking')).tasks.find(t => t.id === 'pronunciation-01');
  const text = task.prompt.split('\n\n').slice(1).join(' ');
  const ok = await a.request('/submissions','POST',{task_id:task.id,text,duration_sec:10,pauses:{count:2,pause_sec:2,speech_sec:6}});
  assert.equal(ok.metrics.read_aloud.accuracy,1);
  assert.equal(ok.metrics.pauses.per_min,15); assert.equal(ok.metrics.pauses.mean_sec,1);
  const odd = await a.request('/submissions','POST',{task_id:task.id,text,duration_sec:10,pauses:{count:2,pause_sec:20,speech_sec:60}});
  assert.equal(odd.metrics.pauses,null);
});

test('the error notebook points dictation at the missed line',async () => {
  let found = false;
  for (let n = 0; n < 12 && !found; n++) {
    const p = await a.request('/practice','POST',{exam:'toeic',skill:'listening',section:'part4'});
    await a.request(`/practice/${p.attempt_id}/submit`,'POST',{answers:{}});
    found = (await a.request('/errors')).errors.some(e => Number.isInteger(e.line_index));
  }
  assert.ok(found);
});
