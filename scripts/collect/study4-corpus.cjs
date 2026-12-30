'use strict';
// Authenticated, GET-only source reader. Cookie comes from process memory/environment, never a file.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const{acquireLock}=require('./exam-corpus.cjs'),{anchors}=require('./official-materials.cjs');
const{openStudyDom,validateStudyPaper}=require('./study4-corpus-dom.cjs'),{mediaExtension}=require('./tooich-media.cjs');
const ROOT=path.resolve(__dirname,'../..'),ORIGIN='https://study4.com';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const write=(f,d)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f+'.tmp',JSON.stringify(d,null,2)+'\n');fs.renameSync(f+'.tmp',f);};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function sourceURL(value){const u=new URL(value);if(u.origin!==ORIGIN||u.username||u.password||!/^\/tests\//.test(u.pathname)||/\/(?:start|submit|comment|complete|answer)\//.test(u.pathname))throw Error('Not an approved source-reading URL');return u;}
function mediaURL(value){const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||!(u.hostname==='study4.com'||/^s4-media\d*\.study4\.com$/.test(u.hostname))||!/^\/media\//.test(u.pathname)||[...u.searchParams.keys()].some(k=>/token|session|auth|signature/i.test(k)))throw Error('Unapproved media reference');return u;}
class SourceClient{
 constructor(cookie,userAgent){
  this.cookie=cookie.split(';').map(s=>s.trim()).filter(s=>/^(?:sessionid|csrftoken|cf_clearance)=/.test(s)).join('; ');
  if(!/(?:^|;)\s*sessionid=[^;\r\n]+/.test(this.cookie)||/[\r\n]/.test(this.cookie))throw Error('STUDY4_COOKIE needs a valid sessionid');
  this.userAgent=userAgent||'exam-english-reader/1.0';this.last=0;this.requests=0;
 }
 async get(value){
  const u=sourceURL(value);await delay(Math.max(0,this.last+1100-Date.now()));this.last=Date.now();this.requests++;
  const r=await fetch(u,{headers:{accept:'text/html',cookie:this.cookie,'user-agent':this.userAgent},redirect:'manual',signal:AbortSignal.timeout(45000)});
  if(r.status===429){await r.body?.cancel();const e=Error('SOURCE_RATE_LIMIT');e.pause=true;e.retryAfter=r.headers.get('retry-after');throw e;}
  if([301,302,303,307,308].includes(r.status)){const location=new URL(r.headers.get('location')||'/',u);await r.body?.cancel();if(location.origin===ORIGIN&&location.pathname.startsWith('/login'))throw Error('SOURCE_AUTH_REQUIRED');throw Error('SOURCE_REDIRECT_REQUIRES_REVIEW');}
  if(r.status===401||r.status===403){await r.body?.cancel();throw Error('SOURCE_ACCESS_DENIED_'+r.status);}
  if(!r.ok){await r.body?.cancel();throw Error('SOURCE_HTTP_'+r.status);}
  const html=await r.text();if(html.length>12*1024*1024)throw Error('Source document too large');
  if(/Just a moment|cf-chl-/.test(html))throw Error('SOURCE_BROWSER_CHALLENGE');
  return{html,source:{url:u.href,responseSha256:hash(html),bytes:Buffer.byteLength(html),captured_at:new Date().toISOString(),omitted:'Only question material is stored; account chrome, forms and credentials omitted'}};
 }
 clear(){this.cookie='';}
}
class Assets{
 constructor(dir,client){this.dir=dir;this.client=client;this.records=new Map();this.pending=new Map();this.next=new Map();this.file=path.join(dir,'study4-media.jsonl');this.downloaded=0;
  if(fs.existsSync(this.file))for(const line of fs.readFileSync(this.file,'utf8').split(/\r?\n/).filter(Boolean)){const r=JSON.parse(line);this.records.set(r.url,r);}
 }
 async get(value,kind){const u=mediaURL(value);if(this.pending.has(u.href))return this.pending.get(u.href);const promise=this.download(u,kind);this.pending.set(u.href,promise);try{return await promise;}catch(e){this.pending.delete(u.href);throw e;}}
 async download(u,kind){
  const prior=this.records.get(u.href);if(prior){if(!/^media\/[a-f0-9]{64}\.(?:mp3|png|jpg|webp|gif)$/.test(prior.file))throw Error('Unsafe media cache path');if(hash(fs.readFileSync(path.join(this.dir,prior.file)))!==prior.sha256)throw Error('Media cache checksum mismatch');return prior;}
  const slot=Math.max(Date.now(),this.next.get(u.origin)||0);this.next.set(u.origin,slot+300);await delay(Math.max(0,slot-Date.now()));
  const headers={accept:'*/*','user-agent':this.client.userAgent,referer:ORIGIN+'/tests/toeic/'};if(u.origin===ORIGIN)headers.cookie=this.client.cookie;
  const response=await fetch(u,{headers,redirect:'manual',signal:AbortSignal.timeout(90000)});
  if(response.status===429){await response.body?.cancel();const e=Error('MEDIA_RATE_LIMIT');e.pause=true;e.retryAfter=response.headers.get('retry-after');throw e;}
  if(!response.ok){await response.body?.cancel();throw Error('MEDIA_HTTP_'+response.status);}
  const size=Number(response.headers.get('content-length'));if(size>128*1024*1024){await response.body?.cancel();throw Error('Media too large');}
  const chunks=[];let total=0;for await(const chunk of response.body){total+=chunk.length;if(total>128*1024*1024)throw Error('Media too large');chunks.push(chunk);}
  const bytes=Buffer.concat(chunks),ext=mediaExtension(bytes,kind==='speech'?'speech':'image'),digest=hash(bytes),file='media/'+digest+'.'+ext,target=path.join(this.dir,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});if(!fs.existsSync(target)){const tmp=target+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(tmp,bytes);try{fs.renameSync(tmp,target);}catch(e){if(!fs.existsSync(target)||hash(fs.readFileSync(target))!==digest)throw e;fs.unlinkSync(tmp);}}
  const record={url:u.href,kind,file,sha256:digest,bytes:bytes.length,fetched_at:new Date().toISOString()};fs.appendFileSync(this.file,JSON.stringify(record)+'\n');this.records.set(u.href,record);this.downloaded++;return record;
 }
}
async function discover(client,limit=160){
 const queue=[ORIGIN+'/tests/toeic/'],seen=new Set(),papers=new Map();
 while(queue.length&&seen.size<50&&papers.size<limit){const url=queue.shift();if(seen.has(url))continue;seen.add(url);const doc=await client.get(url);
  const links=anchors(doc.html,url);for(const a of links){const u=new URL(a.url);if(u.origin!==ORIGIN)continue;
   if(u.pathname==='/tests/toeic/'&&u.searchParams.has('page')&&/^\d+$/.test(u.searchParams.get('page'))&&!seen.has(u.href))queue.push(u.href);
   const m=u.pathname.match(/^\/tests\/(\d+)\/([a-z0-9-]+)\/$/);if(m&&/200\s*câu/i.test(a.title)&&/TOEIC/i.test(a.title))papers.set(m[1],{id:'study4-'+m[1],sourceTestId:m[1],url:u.href,title:a.title.split('120 phút')[0].trim()});
  }
  console.log(JSON.stringify({study4DiscoveryPages:seen.size,candidates:papers.size}));
 }
 return[...papers.values()];
}
async function collect({root=ROOT,dir=path.join(root,'data/exams/toeic'),cookie=process.env.STUDY4_COOKIE||'',userAgent=process.env.STUDY4_USER_AGENT,target=80}={}){
 const client=new SourceClient(cookie,userAgent);delete process.env.STUDY4_COOKIE;
 fs.mkdirSync(dir,{recursive:true});const release=acquireLock(dir),file=path.join(dir,'catalog.json');
 const catalog=fs.existsSync(file)?read(file):{version:1,target,scope:'TOEIC 200 questions; no Tooich; no AI generation',papers:[]};
 const dom=await openStudyDom(),assets=new Assets(dir,client);
 const save=()=>{catalog.updated_at=new Date().toISOString();catalog.complete=catalog.papers.filter(p=>p.status==='complete').length;catalog.requests=client.requests;catalog.newMedia=assets.downloaded;write(file,catalog);};
 try{
  catalog.worker={pid:process.pid,status:'discovering',started_at:new Date().toISOString()};save();
  const candidates=await discover(client);catalog.study4Candidates=candidates;catalog.worker.status='running';save();
  for(const c of candidates){
   if(catalog.papers.filter(p=>p.status==='complete').length>=target)break;
   if(catalog.papers.some(p=>p.id===c.id&&['complete','duplicate'].includes(p.status)))continue;
   const row={id:c.id,exam:'toeic',provider:'STUDY4',title:c.title,status:'reading-source',url:c.url};catalog.papers=catalog.papers.filter(p=>p.id!==c.id);catalog.papers.push(row);save();
   try{
    const overviewDoc=await client.get(c.url),overview=await dom.parse(overviewDoc.html,c.url,'overview');
    const practiceDoc=await client.get(overview.practiceUrl),parts=await dom.parse(practiceDoc.html,overview.practiceUrl,'paper',overview.parts);
    const keysDoc=await client.get(overview.solutionUrl),keys=await dom.parse(keysDoc.html,overview.solutionUrl,'keys'),keyMap=new Map(keys.map(k=>[k.sourceId,k]));
    for(const q of parts.flatMap(p=>p.questions)){const key=keyMap.get(q.sourceId);if(key?.number===q.number)q.answer=key.answer;}
    const paper={id:c.id,provider:'STUDY4',exam:'toeic',title:overview.title,urls:[{url:c.url},{url:overview.practiceUrl},{url:overview.solutionUrl}],parts,sourceAnswerSlots:parts.flatMap(p=>p.questions).filter(q=>q.answer).length,autoScoring:false,aiGeneratedByUs:false,sourceProof:[overviewDoc.source,practiceDoc.source,keysDoc.source],assets:[]};
    const errors=validateStudyPaper(paper);if(errors.length)throw Error('SOURCE_INCOMPLETE: '+errors.join(', '));
    paper.sourceQuestionDistribution=parts.map(p=>p.questions.length);paper.format=paper.sourceQuestionDistribution.join(',')==='6,25,39,30,30,16,54'?'current-200-question-format':'source-specific-200-question-format';
    const jobs=[...new Map(parts.flatMap(p=>p.groups.flatMap(g=>[...g.audioUrls.map(url=>[url,'speech']),...g.imageUrls.map(url=>[url,'image'])]))).entries()];
    row.status='downloading-media';row.questions=200;row.sourceAnswerSlots=paper.sourceAnswerSlots;row.requiredMedia=jobs.length;row.readyMedia=0;save();
    let next=0,failure=null;const records=new Map();
    async function worker(){while(next<jobs.length&&!failure){const[url,kind]=jobs[next++];try{records.set(url,await assets.get(url,kind));row.readyMedia=records.size;save();}catch(e){failure=e;}}}
    await Promise.all([worker(),worker(),worker(),worker()]);if(failure)throw failure;
    paper.assets=[...records.values()];paper.fingerprint=hash(JSON.stringify(parts.map(p=>p.groups.map(g=>({context:g.context,questions:g.questions.map(q=>({number:q.number,prompt:q.prompt,options:q.options,answer:q.answer}))})))));
    const duplicate=catalog.papers.find(p=>p.status==='complete'&&p.fingerprint===paper.fingerprint);if(duplicate){row.status='duplicate';row.duplicateOf=duplicate.id;save();continue;}
    const relative='papers/'+c.id+'.json';write(path.join(dir,relative),paper);Object.assign(row,{status:'complete',file:relative,sha256:hash(fs.readFileSync(path.join(dir,relative))),fingerprint:paper.fingerprint,questions:200,mediaFiles:paper.assets.length,format:paper.format});
   }catch(e){row.status=e.pause?'paused':'partial';row.reason=e.message;save();if(e.pause||/SOURCE_AUTH_REQUIRED|SOURCE_ACCESS_DENIED|SOURCE_BROWSER_CHALLENGE/.test(e.message))throw e;}
   save();console.log(JSON.stringify({id:c.id,status:row.status,reason:row.reason,completeTOEIC:catalog.complete,target}));
  }
  catalog.worker.status=catalog.papers.filter(p=>p.status==='complete').length>=target?'finished':'stopped';save();
  return{completeTOEIC:catalog.complete,target};
 }catch(e){catalog.worker.status=e.pause?'paused':'stopped';catalog.worker.error=e.message;if(e.retryAfter)catalog.worker.retryAfter=e.retryAfter;save();throw e;}
 finally{client.clear();await dom.close();release();}
}
module.exports={SourceClient,sourceURL,mediaURL,collect};
if(require.main===module)collect().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
