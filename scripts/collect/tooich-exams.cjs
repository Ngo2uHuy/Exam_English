// Follow the web's practice reader. Never submit answers, complete attempts or forge a proof token.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..'),ORIGIN='https://tooich.com';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(value,null,2)+'\n');fs.renameSync(file+'.tmp',file);};
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
class ExamReader{
 constructor(client,{dir=path.join(ROOT,'local/tooich'),deviceId}={}){
  this.client=client;this.dir=dir;const file=path.join(dir,'exams/device.json'),saved=fs.existsSync(file)?read(file).deviceId:null;
  if(saved&&deviceId&&saved!==deviceId)throw Error('Không tự đổi client identity của checkpoint');
  this.deviceId=saved||deviceId||'device-'+crypto.randomUUID();if(!/^[A-Za-z0-9._:-]{16,128}$/.test(this.deviceId))throw Error('Exam device id không hợp lệ');
  if(!saved)write(file,{deviceId:this.deviceId});this.inFlight=false;
 }
 async request(method,endpoint,body,key='toeic-'+crypto.randomUUID()){
  if(!((method==='GET'&&/^\/api\/learning\/toeic\/sessions\/[\w-]+$/.test(endpoint))||(method==='POST'&&/^\/api\/learning\/toeic\/sessions(?:\/[\w-]+\/(?:navigate|resume))?$/.test(endpoint))))throw Error('Exam reader chỉ được mở/đọc/chuyển trang');
  const c=this.client,now=()=>c.now();let renewed=false;
  for(let attempt=0;attempt<3;attempt++){
   do{const slot=Math.max(now(),c.last+c.interval,c.pauseUntil);c.last=slot;await c.sleep(Math.max(0,slot-now()));}while(now()<c.pauseUntil);
   let response,data;const usedCookie=c.cookie;this.inFlight=true;c.requests++;
   try{response=await c.fetch(ORIGIN+endpoint,{method,headers:{accept:'application/json','content-type':'application/json',cookie:usedCookie,origin:ORIGIN,referer:ORIGIN+'/toeic','x-tooich-client':'web','X-Tooich-Device-Id':this.deviceId,...(method==='POST'?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});data=await response.json();}
   catch(error){if(attempt<2){await c.sleep(1000*(attempt+1));continue;}throw Error('Lỗi kết nối/schema exam reader');}
   finally{this.inFlight=false;}
   if(response.status===401&&!renewed){renewed=true;await c.renewSession(usedCookie);attempt--;continue;}
   if(response.status===429||data?.learningPaused===true){
    const header=response.headers.get('retry-after'),fromHeader=header&&/^\d+$/.test(header)?Number(header):header?(Date.parse(header)-now())/1000:NaN;
    const seconds=Math.max(1,Number.isFinite(fromHeader)?fromHeader:Number(data.retryAfterSeconds)||5);
    c.pauseUntil=Math.max(c.pauseUntil,now()+seconds*1000);c.interval=Math.min(60000,Math.max(c.interval*2,5000));write(path.join(this.dir,'pause.json'),{until:new Date(c.pauseUntil).toISOString(),status:response.status,endpoint});
    if(attempt<2&&seconds<=86400)continue;
   }
   if(response.status>=500&&attempt<2){await c.sleep(2000*(attempt+1));continue;}
   if(!response.ok){const e=new Error('Exam reader HTTP '+response.status);e.status=response.status;e.code=/^[A-Z0-9_]{1,64}$/.test(data?.code||'')?data.code:null;throw e;}
   return data;
  }
 }
}
function itemData(value){
 const item=value?.item||value;
 if(!item||typeof item.itemToken!=='string'||!Number.isInteger(item.position)||!Number.isInteger(item.totalPositions)||item.position<1||item.position>item.totalPositions||item.totalPositions>10000||!item.content||typeof item.content!=='object')throw Error('Exam item sai schema');
 return item;
}
function archiveItem(dir,testId,sessionId,value){
 const item=itemData(value),relative='items/'+testId+'/'+String(item.position).padStart(4,'0')+'.json';
 const archive={source:ORIGIN+'/api/learning/toeic/sessions/'+sessionId,testId,position:item.position,totalPositions:item.totalPositions,kind:item.kind,content:item.content,
  captured_at:new Date().toISOString(),sourceResponseSha256:hash(JSON.stringify(value)),omitted:'Ephemeral itemToken is deliberately not persisted'};
 write(path.join(dir,'exams',relative),archive);
 return {file:relative,sha256:hash(JSON.stringify(archive)),part:item.content.partKey||null,sourceSessionId:sessionId};
}
async function collectExams(client,{dir=path.join(ROOT,'local/tooich'),deviceId,accountKey=null,initialSession=null,maxTests=Infinity,onProgress=console.log}={}){
 if(accountKey!==null&&!/^[a-f0-9]{64}$/.test(accountKey))throw Error('Account key không hợp lệ');
 const reader=new ExamReader(client,{dir,deviceId}),catalog=await client.get('/api/tests');
 if(!Array.isArray(catalog.tests)||catalog.tests.some(t=>!/^\w[\w-]*$/.test(t.testId)))throw Error('Test catalog sai schema');
 const file=path.join(dir,'exams/run.json'),state=fs.existsSync(file)?read(file):{started_at:new Date().toISOString(),catalog:catalog.tests.map(t=>t.testId),tests:{}};
 if(accountKey){
 if(!state.accountKey&&Object.values(state.tests).some(t=>t.sessionId))throw Error('Checkpoint cũ cần xác định tài khoản trước khi resume');
 for(const entry of Object.values(state.tests))entry.accountKey??=state.accountKey;
 state.accountKey=accountKey;
 }
 state.catalog=catalog.tests.map(t=>t.testId);
 if(!state.catalog.every(id=>state.tests[id]?.finished_at||state.tests[id]?.skipCode==='APP_REQUIRED'))delete state.finished_at;
 state.error=null;const save=()=>{state.updated_at=new Date().toISOString();write(file,state);};
 const chosen=[...catalog.tests].sort((a,b)=>Number(b.testId===initialSession?.session?.testId)-Number(a.testId===initialSession?.session?.testId));let opened=0;
 for(const test of chosen){
  if(opened>=maxTests)break;
  let entry=state.tests[test.testId];if(entry?.finished_at||entry?.skipCode==='APP_REQUIRED')continue;
 entry??={testId:test.testId,positions:{},skippedPositions:[],idempotencyKey:'toeic-'+crypto.randomUUID()};
 if(accountKey&&entry.accountKey&&entry.accountKey!==accountKey){
 for(const record of Object.values(entry.positions))record.sourceSessionId??=entry.sessionId;
 delete entry.sessionId;entry.idempotencyKey='toeic-'+crypto.randomUUID();
 }
 if(accountKey)entry.accountKey=accountKey;
 state.tests[test.testId]=entry;save();opened++;
  try{
   let response,resumedSession;
   if(entry.sessionId){
    const summary=await reader.request('GET','/api/learning/toeic/sessions/'+entry.sessionId);
    resumedSession=summary.session||summary;
    if(resumedSession.id!==entry.sessionId||resumedSession.testId!==test.testId||resumedSession.canResume===false)throw Error('Session resume không khớp checkpoint hoặc không được phép tiếp tục');
    response=await reader.request('POST','/api/learning/toeic/sessions/'+entry.sessionId+'/resume',{});
   }
   else if(initialSession?.session?.testId===test.testId)response=initialSession;
   else response=await reader.request('POST','/api/learning/toeic/sessions',{testId:test.testId,scope:'full',mode:'practice'},entry.idempotencyKey);
   const session=response.session||resumedSession;
   if(!session||!/^\w[\w-]*$/.test(session.id)||session.testId!==test.testId)throw Error('Session không khớp catalog');
 entry.sessionId=session.id;let item=itemData(response);
 if(entry.totalPositions&&entry.totalPositions!==item.totalPositions)throw Error('Tổng vị trí đề thay đổi; giữ archive cũ để đối chiếu');
 entry.totalPositions=item.totalPositions;
 entry.positions[item.position]??=archiveItem(dir,test.testId,session.id,response);save();
   for(let position=1;position<=entry.totalPositions;position++){
    if(entry.positions[position]||entry.skippedPositions.includes(position))continue;
    try{
     if(!item.availableActions?.includes('navigate'))throw Error('Server không cho chuyển trang');
     const next=await reader.request('POST','/api/learning/toeic/sessions/'+session.id+'/navigate',{itemToken:item.itemToken,direction:position<item.position?'previous':'next',targetPosition:position,prefetch:false});
     item=itemData(next);if(item.position!==position||item.totalPositions!==entry.totalPositions)throw Error('Exam position lặp/nhảy hoặc tổng thay đổi');
     entry.positions[position]=archiveItem(dir,test.testId,session.id,next);
    }catch(error){if(error.code==='APP_REQUIRED'){entry.skippedPositions.push(position);}else throw error;}
    save();if(position%10===0)onProgress({testId:test.testId,saved:Object.keys(entry.positions).length,total:entry.totalPositions,skipped:entry.skippedPositions.length});
   }
   entry.finished_at=new Date().toISOString();save();onProgress({testId:test.testId,finished:true,saved:Object.keys(entry.positions).length,total:entry.totalPositions,skipped:entry.skippedPositions.length});
  }catch(error){
   if(error.code==='APP_REQUIRED'){entry.skipCode=error.code;save();onProgress({testId:test.testId,skipped:error.code});continue;}
   state.error={testId:test.testId,status:error.status||null,code:error.code||null,message:error.message};save();throw error;
  }
 }
 if(state.catalog.every(id=>state.tests[id]?.finished_at||state.tests[id]?.skipCode==='APP_REQUIRED'))state.finished_at=new Date().toISOString();save();return state;
}
module.exports={ExamReader,itemData,archiveItem,collectExams};
