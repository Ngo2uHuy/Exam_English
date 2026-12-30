const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// JLPT practice backend (JAPANESE_PLAN.md J2C): level filter, ★ grading, dictation by ruby unit,
// lookup with deinflection, Japanese grammar grading.
const root=path.join(__dirname,'..','content','ja');
const grammar=['n5','n4'].map(n=>JSON.parse(fs.readFileSync(path.join(root,'grammar',n+'.json'),'utf8')));
const exercises=new Map(grammar.flatMap(g=>g.grammar_exercises).map(e=>[e.id,e]));
let server,n5,n4;
before(async()=>{
  server=await startServer();n5=client(server.base);n4=client(server.base);
  await n5.request('/auth/register','POST',{username:'jp_n5',password:'test-password-123'},201);
  await n4.request('/auth/register','POST',{username:'jp_n4',password:'test-password-123'},201);
  await n5.request('/profile','PUT',{exam:'jlpt',target:5,daily_minutes:30});
  await n4.request('/profile','PUT',{exam:'jlpt',target:4,daily_minutes:30});
});
after(async()=>{await server?.stop();});
const start=(c,body)=>c.request('/practice','POST',{exam:'jlpt',mode:'adaptive',...body});
const kata=s=>[...s].map(ch=>ch>='ぁ'&&ch<='ゖ'?String.fromCharCode(ch.charCodeAt(0)+0x60):ch).join('');

test('practice by mondai stays at or below the target N; an explicit level overrides; drafts are flagged',async()=>{
  const catalog=await n4.request('/catalog?exam=jlpt');
  const sec=catalog.sections.find(s=>s.practice&&s.levels['4']>0&&s.levels['5']>0&&s.skill==='reading');
  assert.ok(sec,'a reading mondai with both N5 and N4 items');
  assert.ok(sec.drafts>0);
  const seen=new Set();
  for(let i=0;i<12;i++){
    const r=await start(n5,{skill:'reading',section:sec.section});
    assert.equal(r.item.jlpt_level,5);assert.equal(r.item.section,sec.section);seen.add(r.item.id);
  }
  assert.ok(seen.size>1,'adaptive pick rotates through N5 items');
  const levels=new Set();
  for(let i=0;i<14;i++)levels.add((await start(n4,{skill:'reading',section:sec.section})).item.jlpt_level);
  assert.ok([...levels].every(n=>n===4||n===5)&&levels.has(4));
  for(let i=0;i<3;i++)assert.equal((await start(n4,{skill:'reading',section:sec.section,jlpt_level:4})).item.jlpt_level,4);
  const only4=await n4.request('/catalog?exam=jlpt&jlpt_level=4');
  const row=only4.sections.find(s=>s.section===sec.section);
  assert.deepEqual(Object.keys(row.levels),['4']);
  const sample=await start(n5,{skill:'reading',section:'g_kumitate',item_id:'jlpt-n5-g-kumitate-sample-01'});
  assert.equal(sample.item.draft,false);
  const c=await start(n5,{skill:'reading',section:'g_kumitate',item_id:'jlpt-n5-c-g-kumitate-01'});
  assert.equal(c.item.draft,true);
});

test('★ question grades by the piece on the star and reveals star_order only after submit',async()=>{
  const body={skill:'reading',section:'g_kumitate',item_id:'jlpt-n5-c-g-kumitate-01'};
  const a=await start(n5,body);
  const q=a.item.questions[0];
  assert.deepEqual([q.star_order,q.answer],[undefined,undefined]);
  assert.match(q.prompt,/★/);
  const wrong=await n5.request(`/practice/${a.attempt_id}/submit`,'POST',{answers:{q1:'1'}});
  assert.equal(wrong.correct,0);
  assert.equal(wrong.feedback[0].star_order,'1423');
  assert.equal(wrong.feedback[0].answer,'2');
  const b=await start(n5,body);
  const right=await n5.request(`/practice/${b.attempt_id}/submit`,'POST',{answers:{q1:'2'}});
  assert.equal(right.correct,1);
});

test('errors review of a ★ question returns star_order with the feedback',async()=>{
  const a=await start(n4,{skill:'reading',section:'g_kumitate',item_id:'jlpt-n5-c-g-kumitate-01'});
  await n4.request(`/practice/${a.attempt_id}/submit`,'POST',{answers:{q1:'1'}});
  const uid=server.db.prepare("SELECT id FROM users WHERE username='jp_n4'").get().id;
  server.db.prepare("UPDATE error_log SET due_at='2000-01-01' WHERE user_id=?").run(uid);
  const row=(await n4.request('/errors')).errors.find(e=>e.item_id==='jlpt-n5-c-g-kumitate-01');
  assert.ok(row);
  assert.equal(row.item.questions[0].star_order,undefined);
  const r=await n4.request('/errors/review','POST',{item_id:row.item_id,question_id:row.question_id,response:'1',stage:row.stage});
  assert.equal(r.star_order,'1423');
  assert.equal(r.correct,false);
});

test('dictation grades per ruby unit: kana for kanji is accepted, wrong kanji is not',async()=>{
  const l=await start(n5,{skill:'listening',section:'l_point',item_id:'jlpt-n5-l-point-sample-01'});
  const post=text=>n5.request('/dictation','POST',{item_id:l.item.id,line_index:1,text});
  const kanji=await post('ひとつ百円です。みっつで二百五十円です。');
  assert.equal(kanji.accuracy,1);assert.deepEqual(kanji.kana_for_kanji,[]);
  const kana=await post('ひとつひゃくえんです みっつでにひゃくごじゅうえんです');
  assert.equal(kana.accuracy,1);
  assert.equal(kana.kana_for_kanji.length,7);
  assert.match(kana.hint_vi,/百/);
  assert.equal((await post('ヒトツひゃく円デス。ミッツで二百五十円です')).accuracy,1);
  const wrong=await post('ひとつ百門です。みっつで二百五十円です');
  assert.ok(wrong.accuracy<1&&wrong.accuracy>0.8);
  assert.ok(wrong.diff.some(d=>d.category==='substitution'&&d.expected==='円'));
  const part=await post('ひとつ百円');
  assert.ok(part.diff.some(d=>d.category==='missing'));
});

test('lookup finds the dictionary form behind an inflected surface',async()=>{
  const look=q=>n5.request('/ja/lookup?q='+encodeURIComponent(q));
  const seg=(await look('食べました')).segments;
  assert.equal(seg.length,1);assert.equal(seg[0].text,'食べました');
  const e=seg[0].entries.find(x=>x.term==='食べる');
  assert.ok(e,'食べる found');
  assert.deepEqual([e.deinflected.base,e.deinflected.rule_vi],['食べる','thể ました của 食べる']);
  const te=await n5.request('/ja/lookup?q='+encodeURIComponent('食べて、高くない')+'&at=0');
  assert.equal(te.matches[0].text,'食べて');
  assert.match(te.matches[0].entries.find(x=>x.term==='食べる').deinflected.rule_vi,/thể て/);
  const adj=(await look('高くない')).segments[0];
  assert.equal(adj.text,'高くない');assert.ok(adj.entries.some(x=>x.term==='高い'));
  const suru=(await look('勉強しました')).segments[0];
  assert.ok(suru.entries.some(x=>x.term==='勉強'));
  const direct=(await look('たべる')).segments[0].entries;
  assert.ok(direct.some(x=>x.term==='食べる'&&x.deinflected===null));
  const mixed=(await look('学校へ行きます。')).segments;
  assert.equal(mixed.map(s=>s.text).join(''),'学校へ行きます。');
  assert.deepEqual((await look('。')).segments[0].entries,[]);
  await n5.request('/ja/lookup?q=','GET',undefined,400);
  await n5.request('/ja/lookup?q=食べる&at=9','GET',undefined,400);
});

test('Japanese grammar grading folds kana script, width, spaces and the full stop',async()=>{
  const hub=await n5.request('/grammar?lang=ja');
  assert.equal(hub.topics.length,120);assert.ok(hub.topics.every(t=>t.topic.lang==='ja'&&t.topic.jlpt>=4));
  const answerFor=(q,e,variant)=>{
    if(q.kind==='choose')return e.answers[0];
    if(q.kind==='build'){const used=new Set();return e.answers[0].split(' ').map(tok=>{const i=q.tokens.findIndex((x,k)=>x===tok&&!used.has(k));used.add(i);return i;});}
    return variant(e.answers[0].replace(/。$/,''));
  };
  const variants=[s=>kata(s),s=>s.split('').join(' ')+'。',s=>s,s=>s+'。'];
  let s=await n5.request('/grammar/sessions','POST',{mode:'mix',lang:'ja'});
  assert.equal(s.total,8);
  let turns=0;
  while(s.question){
    const e=exercises.get(s.question.id);
    assert.ok(e&&s.question.id.startsWith('ja-'));
    const r=await n5.request(`/grammar/sessions/${s.id}/answer`,'POST',{turn:s.turn,answer:answerFor(s.question,e,variants[turns%variants.length])});
    assert.equal(r.correct,true,`${e.id} ${e.kind}`);
    s=r.next;turns++;
  }
  assert.equal(turns,8);
  const fix=await n5.request('/grammar/sessions','POST',{mode:'fix',topic_id:'ja-n5-desu'});
  const e=exercises.get(fix.question.id);
  const wrong=await n5.request(`/grammar/sessions/${fix.id}/answer`,'POST',{turn:fix.turn,answer:e.prompt.split(': ').pop()});
  assert.equal(wrong.correct,false);assert.equal(wrong.repeated,true);
});

test('dashboard dictation_errors follow the active language only',async()=>{
  const id=server.db.prepare('SELECT id FROM users WHERE username=?').get('jp_n5').id;
  server.db.prepare("INSERT INTO dictation_logs(user_id,item_id,line_index,text,result_json,lang) VALUES(?,'en-x',0,'t',?,'en')")
    .run(id,JSON.stringify({diff:[{category:'possible_homophone'},{category:'possible_homophone'},{category:'correct'}]}));
  const l=await start(n5,{skill:'listening',section:'l_point',item_id:'jlpt-n5-l-point-sample-01'});
  await n5.request('/dictation','POST',{item_id:l.item.id,line_index:1,text:'ひとつ百門です。みっつで二百五十円です'});
  const ja=(await n5.request('/dashboard')).dictation_errors;
  assert.ok(ja.length>0&&ja.every(e=>['substitution','missing','extra','homophone'].includes(e.category)),JSON.stringify(ja));
  assert.ok(ja.some(e=>e.category==='substitution'));
  await n5.request('/profile','PUT',{exam:'toeic',target:600,daily_minutes:30});
  const en=(await n5.request('/dashboard')).dictation_errors;
  assert.deepEqual(en,[{category:'possible_homophone',count:2}]);
  await n5.request('/profile','PUT',{exam:'jlpt',target:5,daily_minutes:30});
});
