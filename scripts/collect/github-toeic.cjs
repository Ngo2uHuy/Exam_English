'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const{acquireLock}=require('./exam-corpus.cjs'),{validateStudyPaper}=require('./study4-corpus-dom.cjs'),{paperSignature,samePaper}=require('./exam-corpus-duplicates.cjs'),{mediaExtension}=require('./tooich-media.cjs');
const ROOT=path.resolve(__dirname,'../..'),REPO='GrittingLeo/toeic-four-tests',REV='fd702a30f46918705c38057fc69db3507010f017',BASE='https://raw.githubusercontent.com/'+REPO+'/'+REV+'/';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const write=(f,d)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f+'.tmp',JSON.stringify(d,null,2)+'\n');fs.renameSync(f+'.tmp',f);};
function sourceURL(relative){if(!/^web\/(?:data\/[a-z0-9]+\.json|images\/[a-zA-Z0-9_.-]+\.(?:webp|png|jpg)|media\/(?:clips\/test[1-4]\/)?[a-zA-Z0-9_.-]+\.mp3)$/.test(relative))throw Error('Unapproved pinned repository path');return BASE+relative;}
function convert(data,audio){
 const id='github-four-tests-'+data.test,groups=new Map(data.groups.map(g=>[g.id,g]));
 if(new Set(data.questions.map(q=>q.id)).size!==data.questions.length)throw Error('Duplicate source IDs');
 const parts=Array.from({length:7},(_,i)=>{
  const part=i+1,questions=data.questions.filter(q=>q.part===part),ids=[...new Set(questions.map(q=>q.groupId))];
  const mapped=ids.map(groupId=>{const g=groups.get(groupId);if(!g)throw Error('Missing source group');const clip=audio.groups[g.start],audioUrls=part<=4&&clip?[sourceURL('web/'+clip.src)]:[];
   return{sourceId:groupId,context:g.text||'',transcript:g.transcript||'',tables:[],audioUrls,imageUrls:[...new Set(g.images.map(i=>sourceURL('web/'+i.src)))],imageRegions:g.images.map(i=>({...i,url:sourceURL('web/'+i.src)})),questions:questions.filter(q=>q.groupId===groupId).map(q=>({sourceId:q.id,number:q.number,prompt:q.stem||'',options:q.options.map(o=>({label:o.key,text:o.text})),answer:q.answer,sourcePage:q.sourcePage,explanationPage:q.explanationPage}))};
  });
  return{part,groups:mapped,questions:mapped.flatMap(g=>g.questions),audioUrls:[...new Set(mapped.flatMap(g=>g.audioUrls))],imageUrls:[...new Set(mapped.flatMap(g=>g.imageUrls))]};
 });
 return{id,provider:REPO,schema:'toeic-grouped-v1',exam:'toeic',title:data.title,sourceTitle:data.sourceTitle,parts,sourceQuestionDistribution:parts.map(p=>p.questions.length),format:'current-200-question-format',sourceAnswerSlots:parts.flatMap(p=>p.questions).filter(q=>q.answer).length,autoScoring:false,aiGeneratedByUs:false,sourceRevision:REV,urls:[{url:'https://github.com/'+REPO+'/tree/'+REV},{url:sourceURL('web/data/test'+data.test+'.json')}],raw:[],assets:[],rights:'Source retains rights; private archive, no open licence asserted'};
}
class Downloads{
 constructor(dir,{base=BASE,registry='github-downloads.json'}={}){const u=new URL(base);if(u.origin!=='https://raw.githubusercontent.com'||!/^\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/[a-f0-9]{40}\/$/.test(u.pathname)||u.search||u.hash||!/^\w[\w-]*\.json$/.test(registry))throw Error('Invalid pinned repository store');this.base=base;this.dir=dir;this.file=path.join(dir,registry);this.records=fs.existsSync(this.file)?read(this.file):{};this.next=0;}
 async get(url,kind='json'){
  const u=new URL(url);if(!u.href.startsWith(this.base)||u.href!==url||u.search||u.hash)throw Error('Repository revision/origin mismatch');
  const old=this.records[url];if(old){if(!/^(?:raw|media)\/[a-f0-9]{64}\.[a-z0-9]+$/.test(old.file))throw Error('Unsafe download cache path');if(hash(fs.readFileSync(path.join(this.dir,old.file)))!==old.sha256)throw Error('Cached file checksum mismatch');return old;}
  const slot=Math.max(Date.now(),this.next);this.next=slot+300;await new Promise(r=>setTimeout(r,Math.max(0,slot-Date.now())));
  const response=await fetch(url,{headers:{'user-agent':'exam-english-source-reader'},redirect:'manual',signal:AbortSignal.timeout(90000)});if(!response.ok){await response.body?.cancel();throw Error('PUBLIC_SOURCE_HTTP_'+response.status);}
  const chunks=[];let size=0;for await(const c of response.body){size+=c.length;if(size>40*1024*1024)throw Error('Repository file too large');chunks.push(c);}const bytes=Buffer.concat(chunks),digest=hash(bytes),ext=kind==='source'?'js':kind==='json'?'json':mediaExtension(bytes,kind==='speech'?'speech':'image');if(kind==='json')JSON.parse(bytes.toString('utf8'));
  const file=(kind==='json'||kind==='source'?'raw/':'media/')+digest+'.'+ext;fs.mkdirSync(path.dirname(path.join(this.dir,file)),{recursive:true});fs.writeFileSync(path.join(this.dir,file),bytes);
  const record={url,kind,file,sha256:digest,bytes:bytes.length,fetched_at:new Date().toISOString()};this.records[url]=record;write(this.file,this.records);return record;
 }
}
async function collect({root=ROOT}={}){
 const dir=path.join(root,'data/exams/toeic'),release=acquireLock(dir),file=path.join(dir,'catalog.json'),catalog=read(file),downloads=new Downloads(dir);
 const save=()=>{catalog.complete=catalog.papers.filter(p=>p.status==='complete').length;catalog.updated_at=new Date().toISOString();write(file,catalog);};
 const signatures=catalog.papers.filter(p=>p.status==='complete').map(r=>({id:r.id,signature:paperSignature(read(path.join(dir,r.file)))}));
 try{
  catalog.repositoryWorker={pid:process.pid,status:'running',source:REPO,revision:REV};save();const audioRecord=await downloads.get(sourceURL('web/data/audio.json')),audio=read(path.join(dir,audioRecord.file));
  for(let number=1;number<=4;number++){
   const id='github-four-tests-'+number;if(catalog.papers.some(p=>p.id===id&&['complete','duplicate'].includes(p.status)))continue;
   const record=await downloads.get(sourceURL('web/data/test'+number+'.json')),paper=convert(read(path.join(dir,record.file)),audio[number]),errors=validateStudyPaper(paper);if(errors.length)throw Error(id+': '+errors.join(', '));
   const signature=paperSignature(paper),duplicate=signatures.find(s=>samePaper(s.signature,signature)),row={id,exam:'toeic',provider:REPO,title:paper.title,status:'downloading-media',sourceRevision:REV};catalog.papers=catalog.papers.filter(p=>p.id!==id);catalog.papers.push(row);
   if(duplicate){row.status='duplicate';row.duplicateOf=duplicate.id;save();continue;}
   const jobs=[...new Map(paper.parts.flatMap(p=>[...p.audioUrls.map(u=>[u,'speech']),...p.imageUrls.map(u=>[u,'image'])])).entries()];let next=0,failure=null;row.requiredMedia=jobs.length;row.readyMedia=0;save();
   async function worker(){while(next<jobs.length&&!failure){const[u,kind]=jobs[next++];try{paper.assets.push(await downloads.get(u,kind));row.readyMedia=paper.assets.length;save();}catch(e){failure=e;}}}
   await Promise.all([worker(),worker(),worker(),worker()]);if(failure)throw failure;
   paper.raw=[record,audioRecord];paper.fingerprint=hash(JSON.stringify(paper.parts.map(p=>p.groups.map(g=>({context:g.context,questions:g.questions})))));const relative='papers/'+id+'.json';write(path.join(dir,relative),paper);
   Object.assign(row,{status:'complete',file:relative,sha256:hash(fs.readFileSync(path.join(dir,relative))),fingerprint:paper.fingerprint,questions:200,sourceAnswerSlots:paper.sourceAnswerSlots,mediaFiles:paper.assets.length,format:paper.format});signatures.push({id,signature});save();console.log(JSON.stringify({id,status:row.status,completeTOEIC:catalog.complete,target:80}));
  }
  catalog.repositoryWorker.status='finished';save();return{completeTOEIC:catalog.complete,target:80};
 }catch(e){for(const row of catalog.papers.filter(p=>p.provider===REPO&&p.status==='downloading-media')){row.status='partial';row.reason=e.message;}catalog.repositoryWorker.status='stopped';catalog.repositoryWorker.error=e.message;save();throw e;}finally{release();}
}
module.exports={sourceURL,convert,collect,Downloads};
if(require.main===module)collect().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
