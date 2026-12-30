const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const{MediaStore,mediaExtension}=require('./tooich-media.cjs');
const{auditExams}=require('./tooich-exams-audit.cjs');
const ROOT=path.resolve(__dirname,'../..'),ORIGIN='https://tooich.com';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex'),read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');};
function examFetch(client,sourceDir){
 const status=new Map();let fatal=null;
 const fetchImpl=async(url,options)=>{
  if(fatal)throw fatal;
  const parsed=new URL(url);if(parsed.origin!==ORIGIN||!/^\/api\/media\/toeic\/[\w-]+\/part[1-7]\/(audio|images)\//.test(parsed.pathname)||parsed.username||parsed.password)throw Error('Exam media ngoài nguồn');
  let renewed=false;
  for(;;){
   do{const slot=Math.max(client.now(),client.last+client.interval,client.pauseUntil);client.last=slot;await client.sleep(Math.max(0,slot-client.now()));}while(client.now()<client.pauseUntil);
   client.requests++;const used=client.cookie;
   const response=await client.fetch(url,{...options,headers:{accept:'*/*',cookie:used,'x-tooich-client':'web',referer:ORIGIN+'/toeic'},redirect:'error'});
   if(response.status===401&&!renewed){renewed=true;await response.arrayBuffer();try{await client.renewSession(used);}catch(e){fatal=e;throw e;}continue;}
   if(response.status===401){fatal=new Error('Exam media cần phiên được phép đọc');fatal.status=401;fatal.code='AUTH_REQUIRED';await response.arrayBuffer();throw fatal;}
   if(!response.ok){
    let body;try{body=await response.clone().json();}catch{body=null;}
    const code=body?.learningPaused===true?'LEARNING_PAUSED':/^[A-Z0-9_]{1,64}$/.test(body?.code||'')?body.code:null;
    status.set(url,{status:response.status,code});
    if(response.status===429||code==='LEARNING_PAUSED'){
     const header=response.headers.get('retry-after'),n=header&&/^\d+$/.test(header)?Number(header):header?(Date.parse(header)-client.now())/1000:NaN;
     const seconds=Math.max(1,Number.isFinite(n)?n:Number(body?.retryAfterSeconds)||5);
     client.pauseUntil=Math.max(client.pauseUntil,client.now()+seconds*1000);client.interval=Math.min(60000,Math.max(client.interval*2,5000));
     write(path.join(sourceDir,'pause.json'),{until:new Date(client.pauseUntil).toISOString(),status:response.status,endpoint:parsed.pathname});
    }
   }else status.delete(url);
   return response;
  }
 };
 return{fetchImpl,status,fatal:()=>fatal};
}
async function collectExamMedia(client,{root=ROOT,dir=path.join(root,'local/tooich'),watch=false,readerStatus=()=>null,onProgress=console.log,signal}={}){
 const transport=examFetch(client,dir),allowed=new Map(),store=new MediaStore({dir:path.join(dir,'exams/media'),root,interval:250,fetchImpl:transport.fetchImpl,
  validateJob:job=>{if(allowed.get(job.url)!==job.kind)throw Error('Media không có trong exam checkpoint');}});
 for(;;){
 signal?.throwIfAborted();
  const source=auditExams({dir}),jobs=read(path.join(dir,'exams/media-jobs.json'));for(const job of jobs)allowed.set(job.url,job.kind);
  for(const job of jobs){
 signal?.throwIfAborted();
   const prior=store.records.get(job.url);
   if(prior?.code==='APP_REQUIRED')continue;
   if(prior?.error&&(prior.status===401||(prior.code==='LEARNING_PAUSED'&&client.now()>=client.pauseUntil)))store.records.delete(job.url);
   await store.download(job);
   const record=store.records.get(job.url),outcome=transport.status.get(job.url);
   if(record?.error&&outcome?.code)store.record({...record,code:outcome.code});
   store.save({sourcePositions:source.positions,running:true});
   if(transport.fatal()){store.save({sourcePositions:source.positions,running:false,error:{status:transport.fatal().status||null,code:transport.fatal().code||null}});throw transport.fatal();}
  }
  const pending=jobs.filter(j=>!store.records.get(j.url)?.file&&store.records.get(j.url)?.code!=='APP_REQUIRED').length;
  const running=watch&&readerStatus()==='running';onProgress(store.save({sourcePositions:source.positions,pendingKnownJobs:pending,running}));
  if(!running)break;
  await client.sleep(Math.max(30000,client.pauseUntil-client.now()));
 }
 return auditExamMedia({root,dir});
}
function auditExamMedia({root=ROOT,dir=path.join(root,'local/tooich')}={}){
 const source=auditExams({dir}),jobs=read(path.join(dir,'exams/media-jobs.json')),allowed=new Map(jobs.map(j=>[j.url,j])),records=new Map(),journal=path.join(dir,'exams/media/downloads.jsonl');
 if(fs.existsSync(journal))for(const line of fs.readFileSync(journal,'utf8').split(/\r?\n/).filter(Boolean)){const r=JSON.parse(line);if(!allowed.has(r.url)||r.kind!==allowed.get(r.url).kind)throw Error('Exam media journal ngoài nguồn');records.set(r.url,r);}
 let images=0,speech=0,excludedApp=0,failed=0;
 for(const r of records.values()){
  if(r.code==='APP_REQUIRED'){if(r.file)throw Error('APP_REQUIRED có media file');excludedApp++;continue;}
  if(r.error){failed++;continue;}
  const suffix=r.kind==='speech'?'mp3':'(?:png|jpg|webp|gif)';
  if(!new RegExp('^tooich-'+r.kind+'-[a-f0-9]{24}\\.'+suffix+'$').test(r.name||'')||!String(r.name).includes(String(r.sha256).slice(0,24)))throw Error('Exam media filename/hash sai');
  const expected=r.kind==='speech'?'content/tooich-private/audio/'+r.name:'content/assets/'+r.name;if(r.file!==expected)throw Error('Exam media ngoài root');
  const bytes=fs.readFileSync(path.join(root,r.file));if(hash(bytes)!==r.sha256||bytes.length!==r.bytes||!r.name.endsWith('.'+mediaExtension(bytes,r.kind)))throw Error('Exam media byte/hash sai');
  if(r.kind==='speech')speech++;else images++;
 }
 const pending=jobs.length-images-speech-excludedApp,report={checked_at:new Date().toISOString(),integrity:'passed',images,speech,excludedApp,failed,pendingKnownJobs:pending,sourceReaderComplete:source.accessibleScopeComplete,complete:source.accessibleScopeComplete&&pending===0&&source.media.unsupported.length===0};
 write(path.join(dir,'exams/media/audit.json'),report);return report;
}
module.exports={examFetch,collectExamMedia,auditExamMedia};
