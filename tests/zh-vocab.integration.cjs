const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
const zhDir=path.join(__dirname,'..','content','zh','vocab');
const files=fs.readdirSync(zhDir).filter(f=>f.endsWith('.json')).map(f=>require(path.join(zhDir,f)));
const words=files.flatMap(f=>f.course_words||[]);
const lessons=files.flatMap(f=>f.course_lessons||[]);
const byId=new Map(words.map(w=>[w.id,w]));
const toneless=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ü/g,'u').toLowerCase();
let server,a,b;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'zv_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'zv_b',password:'test-password-123'},201);
  await a.request('/profile','PUT',{exam:'hsk',target:3,daily_minutes:30});
});
after(async()=>{await server?.stop();});
const uid=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;
const enc=encodeURIComponent;

test('words: search by hanzi, pinyin (marked/toneless/numbered), Hán Việt and meaning; level filter',async()=>{
  const all=await a.request('/zh/words?limit=1');
  assert.equal(all.total,words.length);assert.equal(all.lang,'zh');
  assert.equal((await a.request('/zh/words?level=1&limit=1')).total,words.filter(w=>w.zh.hsk===1).length);
  await a.request('/zh/words?level=9','GET',undefined,400);
  const w=words.find(x=>x.zh.hanviet&&x.zh.pinyin.length>3&&!/[ ']/.test(x.zh.pinyin));
  for(const q of [w.term,w.zh.pinyin,toneless(w.zh.pinyin),w.zh.hanviet,toneless(w.zh.hanviet)]){
    const r=await a.request('/zh/words?q='+enc(q)+'&limit=200');
    assert.ok(r.words.some(x=>x.id===w.id),`query ${q} finds ${w.id}`);
  }
  const numbered=(await a.request('/zh/words?q=ni3hao3')).words;
  assert.ok(numbered.every(x=>toneless(x.zh.pinyin).replace(/\s/g,'')!==''),'numbered pinyin query runs');
  assert.ok(numbered.some(x=>x.term==='你好'));
  const meaning=words.find(x=>x.meaning_vi.length>4);
  assert.ok((await a.request('/zh/words?q='+enc(meaning.meaning_vi.split(';')[0].trim())+'&limit=200')).words.some(x=>x.id===meaning.id));
  assert.equal((await a.request('/zh/words?q=zzzzqq')).total,0);
});

test('words carry per-user progress and hanzi cards resolve',async()=>{
  const w=words[0];
  server.db.prepare('INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,?,?,2,0,3,0,3,0,0,0,1,\'zh\')').run(uid('zv_a'),w.id,5,5);
  const mine=(await a.request('/zh/words?q='+enc(w.term)+'&limit=200')).words.find(x=>x.id===w.id);
  assert.equal(mine.progress.reps,3);
  const other=(await b.request('/zh/words?q='+enc(w.term)+'&limit=200')).words.find(x=>x.id===w.id);
  assert.equal(other.progress,null);
  const h=await a.request('/zh/hanzi/'+enc('喝'));
  assert.equal(h.char.char,'喝');assert.ok(h.char.strokes>0);assert.ok(h.words.some(x=>x.term.includes('喝')));
  await a.request('/zh/hanzi/'+enc('喝茶'),'GET',undefined,400);
  await a.request('/zh/hanzi/'+enc('龘'),'GET',undefined,404);
});

test('lookup: max-match segments text and answers a tap',async()=>{
  const text='我爱好喝茶,abc';
  const seg=await a.request('/zh/lookup?q='+enc(text));
  assert.equal(seg.segments.map(s=>s.text).join(''),text);
  assert.ok(seg.segments.some(s=>s.text==='爱好'&&s.entries.length>0),'longest word wins over single chars');
  const tap=await a.request('/zh/lookup?q='+enc(text)+'&at=1');
  assert.equal(tap.matches[0].text,'爱好');
  assert.ok(tap.matches.every((m,i,arr)=>i===0||[...arr[i-1].text].length>[...m.text].length));
  assert.equal(tap.matches[0].entries[0].pinyin,'àihào');
  await a.request('/zh/lookup?q='+enc(text)+'&at=99','GET',undefined,400);
  await a.request('/zh/lookup','GET',undefined,400);
});

test('tones: drill covers weak combos, answers log per user, stats show confusions',async()=>{
  const d=await a.request('/zh/tones');
  assert.equal(d.mode,'listen');assert.equal(d.options.length,4);
  assert.equal(d.stats.combos.length,20);assert.equal(d.audio_text,d.term);
  await a.request('/zh/tones?mode=bogus','GET',undefined,400);
  await a.request('/zh/tones?combo=99','GET',undefined,400);
  // Every one of the 20 pairs has at least one drill word.
  for(const c of d.stats.combos.map(x=>x.combo)){
    const r=await a.request('/zh/tones?combo='+c);
    assert.equal(r.stats.combos.length,20);assert.equal(r.options.length,4);
  }
  const t=await a.request('/zh/tones?combo=44');
  const ok=await a.request('/zh/tones/answer','POST',{word_id:t.word_id,mode:'listen',answer:'44'});
  assert.equal(ok.correct,true);assert.equal(ok.expected,'44');
  const bad=await a.request('/zh/tones/answer','POST',{word_id:t.word_id,mode:'listen',answer:'4-3'});
  assert.deepEqual([bad.correct,bad.answered],[false,'43']);
  const typed=await a.request('/zh/tones/answer','POST',{word_id:t.word_id,mode:'type',answer:toneless(t.pinyin)});
  assert.deepEqual([typed.correct,typed.feedback],[false,'wrong_tone']);
  const exact=await a.request('/zh/tones/answer','POST',{word_id:t.word_id,mode:'type',answer:t.pinyin});
  assert.equal(exact.correct,true);
  const spoken=await a.request('/zh/tones/answer','POST',{word_id:t.word_id,mode:'speak',answer:t.term});
  assert.equal(spoken.correct,true);
  assert.equal(spoken.stats.total,5);assert.equal(spoken.stats.correct,3);
  assert.ok(spoken.stats.confusions.some(c=>c.expected==='44'&&c.answered==='43'));
  const rows=server.db.prepare('SELECT mode,correct FROM zh_tone_log WHERE user_id=? ORDER BY id').all(uid('zv_a'));
  assert.deepEqual(rows.map(r=>r.mode),['listen','listen','type','type','speak']);
  assert.equal((await b.request('/zh/tones')).stats.total,0);
  await b.request('/zh/tones/answer','POST',{word_id:'nope',mode:'listen',answer:'44'},404);
  await b.request('/zh/tones/answer','POST',{word_id:t.word_id,mode:'listen',answer:'9'},400);
  await b.request('/zh/tones/answer','POST',{word_id:t.word_id,mode:'dance',answer:'44'},400);
});

test('tones: listening accepts the sandhi pair the audio plays; ASR punctuation, toneless typing, ü as v',async()=>{
  const nihao=words.find(w=>w.term==='你好'),yixia=words.find(w=>w.term==='一下');
  const send=(w,mode,answer)=>b.request('/zh/tones/answer','POST',{word_id:w.id,mode,answer});
  const heard=await send(nihao,'listen','23');
  assert.deepEqual([heard.correct,heard.expected,heard.spoken],[true,'33','23'],'nǐhǎo is spoken níhǎo');
  assert.equal((await send(nihao,'listen','33')).correct,true,'citation pair still counts');
  assert.equal((await send(nihao,'listen','21')).correct,false);
  assert.deepEqual([(await send(yixia,'listen','24')).correct,(await send(yixia,'listen','24')).spoken],[true,'24']);
  assert.equal((await send(yixia,'speak','一下。')).correct,true,'ASR full stop is ignored');
  const bare=await send(yixia,'type','yixia');
  assert.deepEqual([bare.correct,bare.feedback,bare.answered],[false,'wrong_tone','?'],'toneless input is not logged as a neutral-neutral pair');
  for(const q of ['lv','nv','lu:']){
    const r=await a.request('/zh/words?q='+enc(q)+'&limit=200');
    assert.ok(r.words.some(w=>/[ǖǘǚǜü]/.test(w.zh.pinyin)),`${q} finds ü words`);
  }
});

test('course sessions: Chinese kinds, pinyin tone feedback, English cards untouched',async()=>{
  const ids=lessons.filter(l=>l.course_id==='hsk1').map(l=>l.id);
  const pool=words.filter(w=>ids.includes(w.lesson_id)&&w.zh.examples.length).slice(0,30);
  const ins=server.db.prepare('INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,10,5,2,0,3,0,3,0,0,0,1,\'zh\') ON CONFLICT DO NOTHING');
  for(const w of pool)ins.run(uid('zv_a'),w.id);
  const s=await a.request('/course-sessions','POST',{mode:'review',lang:'zh'});
  const kinds=new Set(['zh2vi','vi2zh','listen','pinyin','cloze']);
  const seen=new Set();let toneChecked=false,done=false;
  for(let step=0;step<200&&!done;step++){
    const q=(await a.request('/course-sessions/'+s.id)).question;
    if(!q)break;
    assert.ok(kinds.has(q.kind),q.kind);assert.equal(q.lang,'zh');seen.add(q.kind);
    const w=byId.get(q.word_id);
    if(q.kind==='zh2vi'||q.kind==='vi2zh'||q.kind==='listen'||q.kind==='cloze')assert.ok(q.options.length>=2);
    if(q.kind==='cloze')assert.ok(q.prompt.includes('＿＿')&&!q.prompt.includes(w.term)&&q.hint);
    const state=await a.request('/course-sessions/'+s.id);
    const turn=state.turn;
    let given={zh2vi:w.meaning_vi,vi2zh:w.term,listen:w.term,cloze:w.term,pinyin:w.zh.pinyin}[q.kind];
    if(q.kind==='pinyin'&&!toneChecked&&toneless(w.zh.pinyin)!==w.zh.pinyin.toLowerCase()){
      toneChecked=true;
      const r=await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn,answer:toneless(w.zh.pinyin)});
      assert.deepEqual([r.correct,r.feedback],[false,'wrong_tone']);continue;
    }
    const r=await a.request(`/course-sessions/${s.id}/answer`,'POST',{turn,answer:given});
    assert.equal(r.correct,true,`${q.kind} ${w.term}`);done=r.done;
  }
  assert.ok(done,'session finished');
  assert.ok(seen.size>=2);
  assert.equal(server.db.prepare("SELECT COUNT(*) n FROM course_cards WHERE user_id=? AND lang='en'").get(uid('zv_a')).n,0);
  assert.equal(server.db.prepare("SELECT COUNT(*) n FROM course_reviews WHERE user_id=? AND lang='zh'").get(uid('zv_a')).n,pool.length);
});
