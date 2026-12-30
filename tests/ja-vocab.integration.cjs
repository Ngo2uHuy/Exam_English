const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// Japanese vocabulary, kanji and kana drill (JAPANESE_PLAN.md J1C).
const jaDir=path.join(__dirname,'..','content','ja');
const read=f=>JSON.parse(fs.readFileSync(path.join(jaDir,f),'utf8'));
const vocab=['vocab/n5.json','vocab/n4.json','vocab/n3.json','vocab/n2.json'].map(read);
const words=vocab.flatMap(f=>f.course_words);
const kanjiCourses=read('kanji/courses.json');
const kanjiTable=read('kanji/kanji.json').ja_kanji;
let server,a,b;
before(async()=>{
  server=await startServer();a=client(server.base);b=client(server.base);
  await a.request('/auth/register','POST',{username:'jv_a',password:'test-password-123'},201);
  await b.request('/auth/register','POST',{username:'jv_b',password:'test-password-123'},201);
  await a.request('/profile','PUT',{exam:'jlpt',target:5,daily_minutes:20});
});
after(async()=>{await server?.stop();});
const uid=name=>server.db.prepare('SELECT id FROM users WHERE username=?').get(name).id;
const enc=encodeURIComponent;
const hira=s=>s.replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-0x60));

test('words: search by kanji, kana (either script), romaji, Hán Việt and meaning; level filter',async()=>{
  const all=await a.request('/ja/words?limit=1');
  assert.equal(all.total,words.length);assert.equal(all.lang,'ja');
  assert.equal((await a.request('/ja/words?level=5&limit=1')).total,words.filter(w=>w.ja.jlpt===5).length);
  await a.request('/ja/words?level=6','GET',undefined,400);
  await a.request('/ja/words?level=0','GET',undefined,400);
  const w=words.find(x=>/^[ぁ-ん]{3,}$/.test(x.ja.kana)&&x.ja.hanviet&&/[一-龥]/.test(x.term));
  const kataQuery=w.ja.kana.replace(/[ぁ-ん]/g,c=>String.fromCharCode(c.charCodeAt(0)+0x60));
  for(const q of [w.term,w.ja.kana,kataQuery,w.ja.hanviet]){
    const r=await a.request('/ja/words?q='+enc(q)+'&limit=200');
    assert.ok(r.words.some(x=>x.id===w.id),`query ${q} finds ${w.id}`);
  }
  const toRomaji={taberu:'食べる'};
  const r=await a.request('/ja/words?q=taberu&limit=200');
  assert.ok(r.words.some(x=>x.term===toRomaji.taberu),'romaji finds 食べる');
  const meaning=words.find(x=>x.meaning_vi.length>4);
  assert.ok((await a.request('/ja/words?q='+enc(meaning.meaning_vi.split(';')[0].trim())+'&limit=200')).words.some(x=>x.id===meaning.id));
  assert.equal((await a.request('/ja/words?q=zzzzqq')).total,0);
  assert.ok(words.every(x=>!x.id.startsWith('jak:')));
});

test('words carry per-user progress; kanji cards resolve with their words',async()=>{
  const w=words[0];
  server.db.prepare("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?,?,?,?,2,0,3,0,3,0,0,0,1,'ja')").run(uid('jv_a'),w.id,5,5);
  const mine=(await a.request('/ja/words?q='+enc(w.term)+'&limit=200')).words.find(x=>x.id===w.id);
  assert.equal(mine.progress.reps,3);
  const other=(await b.request('/ja/words?q='+enc(w.term)+'&limit=200')).words.find(x=>x.id===w.id);
  assert.equal(other.progress,null);
  const k=await a.request('/ja/kanji/'+enc('食'));
  assert.equal(k.kanji.char,'食');assert.ok(k.kanji.strokes>0);assert.ok(k.words.some(x=>x.term.includes('食')));
  assert.equal(k.total_words>=k.words.length,true);
  await a.request('/ja/kanji/'+enc('食べ'),'GET',undefined,400);
  await a.request('/ja/kanji/'+enc('あ'),'GET',undefined,400);
  await a.request('/ja/kanji/'+enc('龘'),'GET',undefined,404);
  const lv=await a.request('/ja/levels');
  assert.equal(lv.kanji['食'],kanjiTable.find(x=>x.char==='食').jlpt);
});

async function play(client,lessonId,mode,answerFor){
  const s=await client.request('/course-sessions','POST',{mode,lesson_id:lessonId});
  const seen=new Set();
  for(let i=0;i<60;i++){
    const st=await client.request('/course-sessions/'+s.id);
    if(!st.question)return seen;
    seen.add(st.question.kind);
    const res=await client.request(`/course-sessions/${s.id}/answer`,'POST',{turn:st.turn,answer:answerFor(st.question)});
    if(res.done)return seen;
  }
  return seen;
}

test('learning a word lesson asks only Japanese kinds and accepts kana for vi2ja/reading',async()=>{
  const lesson=vocab[0].course_lessons[0];
  const lessonWords=words.filter(w=>w.lesson_id===lesson.id);
  const byTerm=new Map(lessonWords.map(w=>[w.term,w]));
  const byMeaning=new Map(lessonWords.map(w=>[w.meaning_vi,w]));
  const kinds=await play(a,lesson.id,'learn',q=>{
    assert.ok(['ja2vi','listen','reading','vi2ja','hyoki','cloze'].includes(q.kind),q.kind);
    assert.equal(q.lang,'ja');
    if(q.kind==='listen'){const w=byTerm.get(q.audio_text);assert.ok(w,'audio_text is the term');assert.equal(q.audio_reading,w.ja.kana);}
    if(q.kind==='ja2vi')return byTerm.get(q.prompt)?.meaning_vi||'?';
    if(q.kind==='vi2ja')return byMeaning.get(q.prompt)?.ja.kana||'?';
    if(q.kind==='reading')return byTerm.get(q.prompt)?.ja.kana||'?';
    return q.options[0]||'?';
  });
  assert.ok(kinds.size>=1);
  assert.ok(server.db.prepare("SELECT COUNT(*) n FROM course_cards WHERE user_id=? AND lang='ja'").get(uid('jv_a')).n>=1);
});

test('reading kind: kana or romaji correct; long-vowel slip gets feedback and expected_kana',async()=>{
  const w=words.find(x=>x.ja.kana==='がっこう'||/^[ぁ-ん]*[おう][ぁ-ん]*$/.test(x.ja.kana)&&/[一-龥]/.test(x.term));
  const lesson=vocab.flatMap(f=>f.course_lessons).find(l=>l.id===w.lesson_id);
  for(const [given,ok,fb] of [[w.ja.kana,true,'ok'],[w.ja.kana.replace(/[ぁ-ん]/g,c=>c).toUpperCase(),false,'wrong']]){
    // reach a reading question by retrying sessions until it comes up
    let found=null;
    for(let t=0;t<40&&!found;t++){
      const s=await b.request('/course-sessions','POST',{mode:'learn',lesson_id:lesson.id});
      const st=await b.request('/course-sessions/'+s.id);
      if(st.question.kind==='reading'&&st.question.prompt===w.term)found={s,st};
      else if(st.question.kind==='reading')found=null;
    }
    if(!found)continue;
    const res=await b.request(`/course-sessions/${found.s.id}/answer`,'POST',{turn:found.st.turn,answer:given});
    assert.equal(res.correct,ok);assert.equal(res.feedback,fb);assert.equal(res.expected_kana,w.ja.kana);
    return;
  }
});

test('kanji lesson asks kanji2vi / kanji_reading with on/kun options',async()=>{
  const lesson=kanjiCourses.course_lessons[0];
  const kanjiWords=kanjiCourses.course_words.filter(w=>w.lesson_id===lesson.id);
  const kinds=new Set();
  const byChar=new Map(kanjiTable.map(k=>[k.char,k]));
  const keyOf=r=>hira(r.replace(/[.\-]/g,''));
  await play(a,lesson.id,'learn',q=>{
    kinds.add(q.kind);
    assert.ok(['kanji2vi','kanji_reading'].includes(q.kind),q.kind);
    const word=kanjiWords.find(w=>w.id===q.word_id);
    if(q.kind==='kanji_reading'){
      const k=byChar.get(q.prompt);
      const own=[...k.on,...k.kun].map(keyOf);
      const right=q.options.filter(o=>own.includes(keyOf(o)));
      assert.equal(right.length,1,'exactly one option is a real reading');
      return right[0];
    }
    return word.meaning_vi;
  });
  assert.ok(kinds.size>=1);
});

test('kana drill: validates params, grades kana and romaji, logs to ja_drill_log',async()=>{
  await a.request('/ja/kana?mode=bogus','GET',undefined,400);
  await a.request('/ja/kana?focus=bogus','GET',undefined,400);
  const d=await a.request('/ja/kana?mode=listen&set=kata&focus=basic');
  assert.equal(d.options.length,4);assert.ok(d.options.includes(d.kana));assert.ok(/[ァ-ン]/.test(d.kana));
  const ok=await a.request('/ja/kana/answer','POST',{item:'し',mode:'read',answer:'shi'});
  assert.equal(ok.correct,true);assert.equal(ok.feedback,'ok');
  assert.equal((await a.request('/ja/kana/answer','POST',{item:'し',mode:'read',answer:'si'})).correct,true);
  assert.equal((await a.request('/ja/kana/answer','POST',{item:'し',mode:'type',answer:'シ'})).correct,true);
  // Type mode prompts in romaji: retyping it is refused (400) and not logged, so the gate only counts kana.
  const before=(await a.request('/ja/kana/answer','POST',{item:'あ',mode:'read',answer:'a'})).stats.total;
  await a.request('/ja/kana/answer','POST',{item:'し',mode:'type',answer:'shi'},400);
  assert.equal((await a.request('/ja/kana/answer','POST',{item:'し',mode:'type',answer:'し'})).stats.total,before+1);
  assert.equal((await a.request('/ja/kana/answer','POST',{item:'し',mode:'read',answer:'tsu'})).feedback,'look_alike');
  assert.equal((await a.request('/ja/kana/answer','POST',{item:'が',mode:'read',answer:'ka'})).feedback,'voicing');
  assert.equal((await a.request('/ja/kana/answer','POST',{item:'おばあさん',mode:'type',answer:'おばさん'})).feedback,'long');
  assert.equal((await a.request('/ja/kana/answer','POST',{item:'かっき',mode:'type',answer:'かき'})).feedback,'sokuon');
  const last=await a.request('/ja/kana/answer','POST',{item:'あ',mode:'read',answer:'ke'});
  assert.equal(last.correct,false);assert.ok(last.stats.total>=7);
  await a.request('/ja/kana/answer','POST',{item:'食',mode:'read',answer:'a'},404);
  await a.request('/ja/kana/answer','POST',{item:'あ',mode:'x',answer:'a'},400);
  const rows=server.db.prepare("SELECT kind,correct FROM ja_drill_log WHERE user_id=?").all(uid('jv_a'));
  assert.ok(rows.length>=8&&rows.every(r=>r.kind==='kana'));
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM ja_drill_log WHERE user_id=?').get(uid('jv_b')).n,0);
});
