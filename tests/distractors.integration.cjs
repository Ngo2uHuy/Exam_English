// E7: competitive vocabulary distractors, typed recall after two "Good", mining dedupe and the metric.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startServer,client}=require('./real-server.cjs');
const lists=['ngsl','tsl'].map(f=>require(`../content/wordlists/${f}.json`));
const words=lists.flatMap(l=>l.course_words);
const byId=new Map(words.map(w=>[w.id,w]));
const ngsl=lists[0];
let server,a,b,uid;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  for(const [c,name] of [[a,'e7_a'],[b,'e7_b']]){
    await c.request('/auth/register','POST',{username:name,password:'test-password-123'},201);
    await c.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  }
  uid=server.db.prepare("SELECT id FROM users WHERE username='e7_a'").get().id;
});
after(async()=>{await server?.stop();});
const state=id=>JSON.parse(server.db.prepare('SELECT state_json FROM course_sessions WHERE id=?').get(id).state_json);

test('multiple-choice distractors share the part of speech',async()=>{
  let same=0,total=0;
  for(const lesson of ngsl.course_lessons.slice(0,30)){
    const s=await a.request('/course-sessions','POST',{mode:'learn',lesson_id:lesson.id});
    const q=state(s.id).question,w=byId.get(q.word_id);
    assert.ok(['en2vi','listen'].includes(q.kind),q.kind);
    const key=q.kind==='en2vi'?'meaning_vi':'term';
    assert.equal(q.options.length,4);assert.equal(new Set(q.options).size,4);
    for(const option of q.options.filter(o=>o!==w[key])){
      total++;
      if(ngsl.course_words.some(p=>p[key]===option&&p.part_of_speech===w.part_of_speech))same++;
    }
  }
  assert.ok(same/total>=.9,`${same}/${total}`);
});

async function round(c,mode,lesson){
  const s=await c.request('/course-sessions','POST',mode==='learn'?{mode,lesson_id:lesson}:{mode,lang:'en'});
  const kinds=new Map();
  for(;;){
    const {question:q,turn}=await c.request(`/course-sessions/${s.id}`);
    if(!q)return kinds;
    kinds.set(q.word_id,q.kind);
    const w=byId.get(q.word_id);
    await c.request(`/course-sessions/${s.id}/answer`,'POST',{turn,answer:q.kind==='en2vi'?w.meaning_vi:w.term});
  }
}
const due=()=>server.db.prepare('UPDATE course_cards SET due_at=0 WHERE user_id=?').run(uid);

test('a card rated Good twice is recalled by typing',async()=>{
  const lesson=ngsl.course_lessons[40].id;
  await round(a,'learn',lesson);due();
  const second=await round(a,'review');
  assert.equal(second.size,5);assert.ok([...second.values()].every(k=>k!=='vi2en'),[...second.values()].join());
  due();
  const third=await round(a,'review');
  assert.ok([...third.values()].every(k=>k==='vi2en'),[...third.values()].join());
});

test('mining reports frequency, keeps the first sentence and never duplicates a card',async()=>{
  const studied=byId.get(server.db.prepare('SELECT word_id FROM course_cards WHERE user_id=? LIMIT 1').get(uid).word_id).term;
  if(/^[A-Za-z]+$/.test(studied)){
    const hit=await a.request('/reading/lookup?word='+studied);
    if(hit.base.toLowerCase()===studied.toLowerCase()){
      assert.equal(hit.saved,true);
      const again=await a.request('/reading/cards','POST',{word:studied,context:'A new sentence.'});
      assert.ok(again.existing);
      assert.equal(server.db.prepare('SELECT COUNT(*) n FROM review_cards WHERE user_id=? AND word=?').get(uid,hit.base).n,0);
    }
  }
  const word=ngsl.course_words.slice(600).find(w=>/^[a-z]{6,}$/.test(w.term)).term;
  const hit=await b.request('/reading/lookup?word='+word);
  assert.equal(hit.frequency.list,'NGSL');assert.ok(hit.frequency.rank>0);assert.equal(hit.saved,false);
  const first=await b.request('/reading/cards','POST',{word,context:'The first sentence.'});
  assert.equal(first.existing,undefined);
  const second=await b.request('/reading/cards','POST',{word,context:'The second sentence.'});
  assert.equal(second.existing,'srs');
  const rows=server.db.prepare("SELECT context FROM review_cards r JOIN users u ON u.id=r.user_id WHERE u.username='e7_b' AND word=?").all(hit.base);
  assert.deepEqual(rows.map(r=>r.context),['The first sentence.','The first sentence.']);
});

test('metrics compare first-time Good with 7-day recall; the flag splits words into two arms',async()=>{
  const m=await a.request('/metrics?days=28');
  assert.ok(m.m2.n_first>=5);assert.ok(m.m2.first_good_rate>0);assert.equal(m.m2.e7_arms,null);
  server.db.prepare("INSERT INTO user_flags(user_id,flag,value) VALUES(?,'e7_ab',1)").run(uid);
  const split=await a.request('/metrics?days=28&x=1');
  assert.equal(split.m2.e7_arms.length,2);
});
