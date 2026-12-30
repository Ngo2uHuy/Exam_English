const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..'),ORIGIN='https://tooich.com';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function mediaAliases(testId){
 const aliases=new Set([testId]),m=testId.match(/^(?:de-minh-hoa-)?(\d{4})-test-(0?[1-9]|10)$/);
 if(m)for(const prefix of ['', 'de-minh-hoa-'])for(const number of [String(Number(m[2])),String(Number(m[2])).padStart(2,'0')])aliases.add(prefix+m[1]+'-test-'+number);
 return aliases;
}
function noCredentials(value){
 if(!value||typeof value!=='object')return;
 for(const[key,child]of Object.entries(value)){if(/^(itemToken|accessToken|refreshToken|tooich_access|tooich_refresh|cookie|authorization)$/i.test(key))throw Error('Credential/capability xuất hiện trong exam archive');noCredentials(child);}
}
function auditExams({dir=path.join(ROOT,'local/tooich')}={}){
 const folder=path.join(dir,'exams'),state=read(path.join(folder,'run.json')),jobs=new Map(),unsupported=new Set();
 if(!Array.isArray(state.catalog)||new Set(state.catalog).size!==state.catalog.length)throw Error('Exam checkpoint catalog sai/trùng');
 let positions=0,questions=0,answerFields=0,fullyReadTests=0,finishedTests=0,appExcludedTests=0,appExcludedPositions=0,missingPositions=0;
 const files=new Set();
 for(const[id,test]of Object.entries(state.tests)){
  if(!/^[\w-]+$/.test(id)||test.testId!==id||!test.positions||!Array.isArray(test.skippedPositions))throw Error('Exam checkpoint id/schema sai');
  noCredentials(test);
  if(test.skipCode==='APP_REQUIRED')appExcludedTests++;
  const skipped=new Set(test.skippedPositions);
  if(skipped.size!==test.skippedPositions.length)throw Error('Exam skip position trùng');
  const questionIds=new Set(),aliases=mediaAliases(id);
  for(const[position,record]of Object.entries(test.positions)){
   const n=Number(position),expected='items/'+id+'/'+String(n).padStart(4,'0')+'.json';
   if(!Number.isInteger(n)||n<1||n>test.totalPositions||skipped.has(n)||record.file!==expected)throw Error('Exam position/path không hợp lệ');
   const archive=read(path.join(folder,expected));files.add(expected);
 const sourceSessionId=record.sourceSessionId||test.sessionId;
 if(!/^[\w-]+$/.test(sourceSessionId||'')||hash(JSON.stringify(archive))!==record.sha256||archive.testId!==id||archive.position!==n||archive.totalPositions!==test.totalPositions||archive.source!==ORIGIN+'/api/learning/toeic/sessions/'+sourceSessionId||!/^[a-f0-9]{64}$/.test(archive.sourceResponseSha256))throw Error('Exam archive lệch checkpoint/nguồn');
   noCredentials(archive);positions++;
   const content=archive.content,unit=content?.item;
   if(!content||!unit||typeof unit!=='object')throw Error('Exam content thiếu');
   const qs=Array.isArray(unit.questions)?unit.questions:unit.options?[unit]:[];
   for(const q of qs){const key=content.partKey+':'+q.id;if(q.id===undefined||questionIds.has(key))throw Error('Exam question id thiếu/trùng');questionIds.add(key);questions++;
    if(['answer','correctAnswer'].some(k=>Object.hasOwn(q,k)&&q[k]!==null&&q[k]!==''))answerFields++;
   }
   const walk=value=>{
    if(typeof value==='string'&&value.includes('/api/media/toeic/')){
     let url;try{url=new URL(value,ORIGIN);}catch{unsupported.add(value);return;}
     if(url.origin!==ORIGIN||url.username||url.password||url.hash||![...aliases].some(alias=>url.pathname.startsWith('/api/media/toeic/'+alias+'/'))||/(?:^|\/)\.\.(?:\/|$)/.test(value)){unsupported.add(value);return;}
     const kind=/\/audio\/[^?]+\.mp3$/i.test(url.pathname)?'speech':/\/images\/[^?]+\.(png|jpe?g|webp|gif)$/i.test(url.pathname)?'image':null;
     if(!kind){unsupported.add(value);return;}
     const job=jobs.get(url.href)||{url:url.href,kind,references:[]};job.references.push({testId:id,position:n,part:content.partKey});jobs.set(url.href,job);
    }else if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')Object.values(value).forEach(walk);
   };walk(content);
  }
  for(const n of skipped)if(!Number.isInteger(n)||n<1||n>test.totalPositions)throw Error('Skipped exam position ngoài phạm vi');
  const count=Object.keys(test.positions).length;
  appExcludedPositions+=skipped.size;
  if(test.finished_at){if(count+skipped.size!==test.totalPositions)throw Error('Exam marked finished with missing positions');finishedTests++;if(!skipped.size)fullyReadTests++;}
  missingPositions+=Math.max(0,(test.totalPositions||0)-count-skipped.size);
 }
 const report={checked_at:new Date().toISOString(),integrity:'passed',scope:'Stored exam reader content/checkpoints only; omitted capability tokens prevent claiming full original-response byte verification',catalogTests:state.catalog.length,openedTests:Object.keys(state.tests).length,finishedTests,fullyReadTests,positions,questions,answerFieldsReturned:answerFields,appExcludedTests,appExcludedPositions,missingKnownPositions:missingPositions,unopenedTests:state.catalog.filter(id=>!state.tests[id]).length,
  complete:fullyReadTests===state.catalog.length&&!state.error,accessibleScopeComplete:!!state.finished_at&&!state.error&&state.catalog.every(id=>state.tests[id]?.finished_at||state.tests[id]?.skipCode==='APP_REQUIRED'),
  media:{images:[...jobs.values()].filter(j=>j.kind==='image').length,speech:[...jobs.values()].filter(j=>j.kind==='speech').length,queuedDownloads:jobs.size,downloadVerification:'URL references only; this JSON staging audit does not verify downloaded assets',unsupported:[...unsupported]},error:state.error};
 fs.writeFileSync(path.join(folder,'audit.json'),JSON.stringify(report,null,2)+'\n');fs.writeFileSync(path.join(folder,'media-jobs.json'),JSON.stringify([...jobs.values()],null,2)+'\n');return report;
}
module.exports={noCredentials,mediaAliases,auditExams};
if(require.main===module){try{console.log(JSON.stringify(auditExams()));}catch(e){console.error(e.message);process.exitCode=1;}}
