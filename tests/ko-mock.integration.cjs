// TOPIK I mocks (KOREAN_PLAN.md K3): paper layout per format, timed windows, one audio claim per
// item, points per question, 급 boundaries, and mock sets that do not reuse practice items.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {startServer,client}=require('./real-server.cjs');
const root=path.join(__dirname,'..'),ko=path.join(root,'content','ko');
const load=dir=>fs.readdirSync(dir).filter(f=>f.endsWith('.json')).flatMap(f=>require(path.join(dir,f)).items);
const practice=load(path.join(ko,'topik1')),mocks=load(path.join(ko,'mocks','topik1'));
const items=new Map(mocks.map(i=>[i.id,i]));
const answerOf=(id,q)=>items.get(id).questions.find(x=>x.id===q).answer;
const allCorrect=ids=>Object.fromEntries(ids.map(id=>[id,Object.fromEntries(items.get(id).questions.map(q=>[q.id,q.answer]))]));
const total=parts=>parts.reduce((n,p)=>n+p.count,0);

test('mock sets: 3 × 70 draft questions, built from authoring, disjoint from practice',()=>{
  const r=spawnSync(process.execPath,['scripts/ko/build_mocks.cjs','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  for(const n of [1,2,3]){
    const set=mocks.filter(i=>i.test_id===`topik1-mock${n}`);
    for(const [skill,count] of [['listening',30],['reading',40]])assert.equal(set.filter(i=>i.skill===skill).flatMap(i=>i.questions).length,count,`${n} ${skill}`);
  }
  assert.ok(mocks.every(i=>i.status==='draft'&&Object.values(i.src).every(s=>s==='ai'||s==='template')));
  assert.equal(new Set([...mocks,...practice].map(i=>i.id)).size,mocks.length+practice.length);
  const body=i=>(i.audio_script||i.passages).map(x=>x.text).join('\n');
  assert.equal(new Set(mocks.map(body)).size,mocks.length,'no passage twice across sets');
  const used=new Set(practice.map(body));
  assert.deepEqual(mocks.filter(i=>used.has(body(i))).map(i=>i.id),[]);
});

let server,a,b;
before(async()=>{
  server=await startServer();
  [a,b]=[0,1].map(()=>client(server.base));
  for(const [cl,name,target] of [[a,'km_a',2],[b,'km_b',4]]){
    await cl.request('/auth/register','POST',{username:name,password:'test-password-123'},201);
    await cl.request('/profile','PUT',{exam:'topik',target,daily_minutes:30});
  }
});
after(async()=>{await server?.stop();});
const start=(cl,extra={},status=200)=>cl.request('/tests','POST',{exam:'topik',skill:'general',mode:'full',...extra},status);
const shift=(id,secondsLeft,draft,db=server.db)=>db.prepare(`UPDATE attempts SET deadline=unixepoch('now')+?${draft?',draft_json=?':''} WHERE id=?`).run(...(draft?[secondsLeft,JSON.stringify(draft),id]:[secondsLeft,id]));

/** Answers worth exactly `points` among the questions of one skill (subset sum over the paper). */
function worth(paper,skill,points){
  const qs=paper.parts.filter(p=>p.skill===skill).flatMap(p=>p.ids.flatMap(id=>items.get(id).questions.map(q=>[id,q.id])).map((x,i)=>[...x,p.points[i]]));
  const sums=new Map([[0,[]]]);
  for(const q of qs)for(const [s,list] of [...sums])if(!sums.has(s+q[2]))sums.set(s+q[2],[...list,q]);
  const out={};
  for(const [id,q] of sums.get(points))(out[id]||={})[q]=answerOf(id,q);
  return out;
}

test('PBT full: layout, timed windows, audio once, locked sections, per-question points',async()=>{
  const t=await start(a,{test_id:'topik1-mock1'});
  assert.equal(t.paper.kind,'topik');assert.equal(t.paper.format,'pbt');assert.equal(t.paper.paper,'I');
  assert.equal(t.duration_sec,100*60);assert.equal(t.paper.max_score,200);assert.equal(t.paper.plays,2);
  assert.deepEqual(t.section_windows.map(w=>[w.skill,w.deadline-w.starts_at]),[['listening',2400],['reading',3600]]);
  assert.deepEqual(['listening','reading'].map(s=>total(t.paper.parts.filter(p=>p.skill===s))),[30,40]);
  for(const s of ['listening','reading'])assert.equal(t.paper.parts.filter(p=>p.skill===s).flatMap(p=>p.points).reduce((x,y)=>x+y),100);
  assert.ok(t.items.every(i=>i.test_id==='topik1-mock1'&&i.play_once===(i.skill==='listening')&&!i.audio_script?.length&&i.questions.every(q=>!('answer' in q))));
  assert.equal(t.paper.unreviewed_items,t.items.length);
  const listen=t.items.filter(i=>i.skill==='listening'),read=t.items.filter(i=>i.skill==='reading');
  const d=await a.request(`/tests/${t.attempt_id}/draft`,'PUT',{answers:allCorrect([listen[0].id,read[0].id])});
  assert.deepEqual(Object.keys(d.answers),[listen[0].id]);
  assert.ok((await a.request(`/tests/${t.attempt_id}/audio`,'POST',{item_id:listen[0].id})).audio_script.length);
  await a.request(`/tests/${t.attempt_id}/audio`,'POST',{item_id:listen[0].id},409);
  // Into 읽기: listening keeps its snapshot, reading now accepts answers.
  shift(t.attempt_id,3600-5);
  await a.request(`/tests/${t.attempt_id}/audio`,'POST',{item_id:listen[1].id},409);
  const r=await a.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:allCorrect(read.map(i=>i.id))});
  assert.deepEqual(r.score.sections.map(s=>[s.skill,s.value,s.max]),[['listening',worthOf(t,listen[0].id),100],['reading',100,100]]);
  assert.equal(r.total,70);assert.equal(r.score.max,200);assert.equal(r.parts.length,16);
  assert.ok(/draft/.test(r.note_vi)&&r.score.estimated);
});
function worthOf(t,id){
  const p=t.paper.parts.find(x=>x.ids.includes(id));
  let at=0;for(const i of p.ids){const n=items.get(i).questions.length;if(i===id)return p.points.slice(at,at+n).reduce((x,y)=>x+y);at+=n;}
}

test('급 boundaries 79/80/139/140, history and reports',async()=>{
  const ids=[];
  for(const [l,rd,level] of [[40,39,null],[40,40,1],[100,39,1],[100,40,2]]){
    const t=await start(a);
    shift(t.attempt_id,3600-5,worth(t.paper,'listening',l));
    const r=await a.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:worth(t.paper,'reading',rd)});
    assert.deepEqual([r.score.value,r.score.level,r.score.passed],[l+rd,level,level!=null]);
    ids.push(t.attempt_id);
  }
  const history=await a.request('/tests?exam=topik');
  assert.ok(ids.every(id=>history.attempts.some(x=>x.id===id&&x.kind==='mock_full'&&x.finished_at)));
  const row=(await a.request('/reports/summary')).mock_timeline.find(m=>m.attempt_id===ids.at(-1));
  assert.deepEqual([row.passed,row.topik_level,row.max,row.score],[true,2,200,140]);
});

test('IBT: 26 + 26, estimated on 400; single skill gets no 급; paper II is refused',async()=>{
  const t=await start(a,{format:'ibt'});
  assert.deepEqual(['listening','reading'].map(s=>total(t.paper.parts.filter(p=>p.skill===s))),[26,26]);
  assert.equal(t.duration_sec,70*60);
  assert.deepEqual(t.section_windows.map(w=>w.deadline-w.starts_at),[1800,2400]);
  const listen=t.items.filter(i=>i.skill==='listening').map(i=>i.id);
  const r=await a.request(`/tests/${t.attempt_id}/submit`,'POST',{answers:allCorrect(listen)});
  assert.deepEqual([r.score.value,r.score.max,r.score.level,r.score.passed],[200,400,1,true]);
  assert.ok(!('points' in r.parts[0]));
  const one=await start(a,{skill:'reading'});
  assert.equal(one.duration_sec,3600);assert.ok(one.items.every(i=>i.skill==='reading'));
  const s=await a.request(`/tests/${one.attempt_id}/submit`,'POST',{answers:allCorrect(one.items.map(i=>i.id))});
  assert.deepEqual([s.score.value,s.score.max,s.score.level,s.score.passed],[100,100,null,null]);
  await start(a,{format:'cbt'},400);await start(a,{test_id:'nope'},400);
  // The library has no TOPIK II mock set yet (practice items never fill a paper).
  await start(b,{},409);await start(b,{paper:'II'},409);await start(b,{paper:'III'},400);
  assert.equal(total((await start(b,{paper:'I'})).paper.parts),70);
});

// TOPIK II (K4C) on a fixture library: one synthetic set of 50 + 50 one-question items, ①
// always right. 쓰기 waits for K5, so it stays out of the sitting and the total.
const PBT2={listening:[['l2_picture',3],['l2_next',5],['l2_action',4],['l2_detail',4],['l2_main',4],['l2_pair',16],['l2_lecture',14]],
  reading:[['r2_grammar',2],['r2_similar',2],['r2_topic',4],['r2_true',4],['r2_order',3],['r2_blank',3],['r2_pair',6],['r2_headline',3],['r2_blank_long',4],['r2_true_long',3],['r2_main',4],['r2_insert',3],['r2_novel',2],['r2_long',7]]};
function fixture(){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ko-mock2-')),out=path.join(dir,'ko','mocks','topik2');
  fs.mkdirSync(out,{recursive:true});
  const list=[];
  for(const [skill,parts] of Object.entries(PBT2))for(const [section,n] of parts)for(let k=0;k<n;k++){
    const text=`${section} ${k} ㉠ 문장 ㉡ 문장 ㉢ 문장 ㉣ 문장입니다.`;
    list.push({id:`topik2-fx-${section}-${k}`,exam:'topik',skill,section,topik_level:3+(k%2),level:3+(k%2),status:'draft',src:{questions:'ai',[skill==='listening'?'audio_script':'passages']:'ai'},
      title:`${section} ${k}`,...(skill==='listening'?{audio_script:[{speaker:'남자',gender:'male',voice:'ko-KR',text}]}:{passages:[{text}]}),
      questions:[{id:'q1',type:'mcq',prompt:'알맞은 것을 고르십시오.',options:section==='r2_insert'?['㉠','㉡','㉢','㉣']:['가','나','다','라'],option_labels:['①','②','③','④'],answer:'①',explanation_vi:'Mẫu.'}],test_id:'topik2-fx1'});
  }
  fs.writeFileSync(path.join(out,'fixture.json'),JSON.stringify({items:list}));
  return {dir,items:new Map(list.map(i=>[i.id,i]))};
}

test('TOPIK II: PBT 50 + 50 at 2 points, 60 + 70 minutes, plays 1–20 once, writing pending, 급 floor',async()=>{
  const fx=fixture(),srv=await startServer({env:{CONTENT_DIR:fx.dir}});
  try{
    const c=client(srv.base);
    await c.request('/auth/register','POST',{username:'km2',password:'test-password-123'},201);
    await c.request('/profile','PUT',{exam:'topik',target:4,daily_minutes:30});
    const go=(extra={},status=200)=>c.request('/tests','POST',{exam:'topik',skill:'general',mode:'full',...extra},status);
    const correct=(t,skill,want)=>{const ids=t.paper.parts.filter(p=>p.skill===skill).flatMap(p=>p.ids).slice(0,want);return Object.fromEntries(ids.map(id=>[id,{q1:'①'}]));};
    const t=await go();
    assert.deepEqual([t.paper.paper,t.paper.format,t.paper.max_score,t.duration_sec],['II','pbt',300,130*60]);
    assert.deepEqual(t.section_windows.map(w=>[w.skill,w.deadline-w.starts_at]),[['listening',3600],['reading',4200]]);
    assert.deepEqual(['listening','reading','writing'].map(s=>total(t.paper.parts.filter(p=>p.skill===s))),[50,50,0]);
    assert.ok(t.paper.parts.every(p=>p.points.every(x=>x===2)));
    let at=0;
    for(const p of t.paper.parts.filter(x=>x.skill==='listening')){assert.equal(p.plays,at<20?1:2,p.label_vi);at+=p.count;}
    assert.equal(t.paper.writing.status,'pending');
    assert.ok(t.items.every(i=>i.test_id==='topik2-fx1'&&i.topik_level>=3));
    // Around 120/150/190 with writing at 0: every question is 2 points, so totals are even.
    for(const [l,rd,floor] of [[30,29,null],[30,30,3],[50,24,3],[50,25,4],[50,44,4],[50,45,5]]){
      const m=await go();
      shift(m.attempt_id,4200-5,correct(m,'listening',l),srv.db);
      const r=await c.request(`/tests/${m.attempt_id}/submit`,'POST',{answers:correct(m,'reading',rd)});
      assert.deepEqual([r.score.value,r.score.max,r.score.level,r.score.passed,r.score.level_floor],[2*(l+rd),200,null,null,floor],`${l}+${rd}`);
      assert.deepEqual(r.score.sections.map(s=>s.skill),['listening','reading']);
      assert.deepEqual(r.score.pending,['writing']);assert.equal(r.score.writing.label_vi,'chưa chấm');
      assert.ok(/Viết chưa chấm/.test(r.score.note_vi)&&/0–300/.test(r.score.scale));
    }
    // IBT II: 30 + 30, 35 + 40 minutes, estimated on 600.
    const i=await go({format:'ibt'});
    assert.deepEqual(['listening','reading'].map(s=>total(i.paper.parts.filter(p=>p.skill===s))),[30,30]);
    assert.deepEqual([i.duration_sec,i.paper.max_score],[75*60,600]);
    const r=await c.request(`/tests/${i.attempt_id}/submit`,'POST',{answers:correct(i,'listening',30)});
    assert.deepEqual([r.score.value,r.score.max,r.score.level,r.score.level_floor],[200,400,null,3]);
    // Paper I has no set in this library; a test_id from another paper is refused.
    await go({paper:'I'},409);await go({test_id:'topik1-mock1'},400);
    // The roadmap schedules paper II mocks once the set fills the paper: 듣기 + 읽기, 130 minutes.
    const days=Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,180]));
    await c.request('/roadmap','POST',{weeks:8,availability:days});
    const from=new Date(),to=new Date(Date.now()+55*864e5),iso=d=>d.toISOString().slice(0,10);
    const mocks=(await c.request(`/roadmap/calendar?from=${iso(from)}&to=${iso(to)}`)).days.flatMap(d=>d.sessions).filter(s=>s.activity==='mock_full');
    assert.ok(mocks.length>0&&mocks.every(s=>s.minutes===130));
  }finally{await srv.stop();fs.rmSync(fx.dir,{recursive:true,force:true});}
});
