'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {network,anchors}=require('./official-materials.cjs');
const {mediaExtension}=require('./tooich-media.cjs'); // signature parser only; never contacts Tooich
const {openDom,coverage,validatePaper}=require('./exam-corpus-dom.cjs');
const {paperSignature,samePaper}=require('./exam-corpus-duplicates.cjs');
const ROOT=path.resolve(__dirname,'../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const atomic=(f,d)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f+'.tmp',JSON.stringify(d,null,2)+'\n');fs.renameSync(f+'.tmp',f);};
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu,' ').trim();
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const HOSTS=['ieltsonlinetests.com','cdn1.ieltsonlinetests.com','cdn2.ieltsonlinetests.com','ieltsonlinetests.oss-ap-southeast-1.aliyuncs.com','ielts-up.com','www.toeic-training.com'];
function trustedURL(value){const u=new URL(value);if(u.username||u.password||u.protocol!=='https:'||!HOSTS.includes(u.hostname))throw Error('Unapproved source/media origin');if(u.hostname==='tooich.com'||u.hostname.endsWith('.tooich.com'))throw Error('Tooich excluded by user');return u;}
class Store{
 constructor(dir){this.dir=path.resolve(dir);fs.mkdirSync(this.dir,{recursive:true});this.file=path.join(this.dir,'downloads.json');this.records=fs.existsSync(this.file)?read(this.file):{};this.clients=new Map();}
 async get(url,kind='html'){
  const u=trustedURL(url);const existing=this.records[u.href];
  if(existing){if(!/^(?:raw|media)\/[a-f0-9]{64}\.[a-z0-9]+$/.test(existing.file))throw Error('Unsafe cached path');const bytes=fs.readFileSync(path.join(this.dir,existing.file));if(sha(bytes)!==existing.sha256)throw Error('Cache checksum mismatch');return{...existing,bytes};}
  if(!this.clients.has(u.origin)){const base=network({origins:[u.origin],interval:1700,fetchImpl:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(120000)})});let tail=Promise.resolve();this.clients.set(u.origin,(...args)=>{const next=tail.then(()=>base(...args));tail=next.catch(()=>{});return next;});}
  const response=await this.clients.get(u.origin)(u.href,kind==='html'?10*1024*1024:120*1024*1024);
  if(response.status!==200){const error=Error('HTTP '+response.status);error.status=response.status;throw error;}
  let extension;
  if(kind==='html'){if(!/text\/html/i.test(response.type))throw Error('Expected HTML');extension='html';}
  else extension=mediaExtension(response.bytes,kind==='speech'?'speech':'image');
  const digest=sha(response.bytes),file=(kind==='html'?'raw/':'media/')+digest+'.'+extension;
  fs.mkdirSync(path.dirname(path.join(this.dir,file)),{recursive:true});fs.writeFileSync(path.join(this.dir,file),response.bytes);
  const record={url:u.href,kind,file,sha256:digest,bytes:response.bytes.length,contentType:response.type,fetched_at:new Date().toISOString()};
  this.records[u.href]=record;atomic(this.file,this.records);return{...record,bytes:response.bytes};
 }
}
function upCandidates(html,skill){
 const base='https://ielts-up.com',groups=new Map();
 for(const link of anchors(html,base)){
  const m=new URL(link.url).pathname.match(skill==='reading'?/^\/reading\/(academic|general)-reading-sample-(\d+)\.(\d+)\.html$/:/^\/listening\/ielts-listening-sample-(\d+)\.(\d+)\.html$/);
  if(!m)continue;
  const type=skill==='reading'?m[1]:'academic',test=Number(skill==='reading'?m[2]:m[1]),part=Number(skill==='reading'?m[3]:m[2]);
  const id=`ielts-up-${type}-${skill}-${test}`;
  if(!groups.has(id))groups.set(id,{id,provider:'ielts-up',publisher:'IELTS-up',exam:'ielts',skill,format:type,urls:new Map()});
  groups.get(id).urls.set(part,link.url);
 }
 return[...groups.values()].filter(c=>c.urls.size===(skill==='reading'?3:4)).map(c=>({...c,urls:[...c.urls].sort(([a],[b])=>a-b).map(([,u])=>u)}));
}
async function discover(store){
 const candidates=[];
 for(const skill of ['reading','listening']){
  const url=`https://ielts-up.com/${skill}/ielts-${skill}-practice.html`;
  const page=await store.get(url);candidates.push(...upCandidates(page.bytes.toString('utf8'),skill));
 }
 const index='https://ieltsonlinetests.com/ielts-exam-library',page=await store.get(index),links=anchors(page.bytes.toString('utf8'),index);
 const seen=new Set();
 function addSolution(link){const u=new URL(link.url);if(u.origin!=='https://ieltsonlinetests.com')return;const match=u.pathname.match(/^\/([a-z0-9-]+)-(reading|listening)-practice-test-(\d+)\/solution$/);if(!match||seen.has(u.href))return;seen.add(u.href);candidates.push({id:'iot-'+match[1]+'-'+match[2]+'-'+match[3],provider:'iot',publisher:'IELTS Online Tests',exam:'ielts',skill:match[2],format:'academic',urls:[u.href]});}
 links.forEach(addSolution);
 const collections=[...new Set(links.filter(l=>new URL(l.url).origin==='https://ieltsonlinetests.com'&&new URL(l.url).pathname.startsWith('/collection/')).map(l=>l.url))];
 for(const url of collections.slice(0,40)){
  if(candidates.length>=220)break;
  let entries;try{const collection=await store.get(url);entries=anchors(collection.bytes.toString('utf8'),url);}catch(e){if(e.status===429)throw e;console.log(JSON.stringify({discoverySkipped:url,reason:e.message}));continue;}
  const before=candidates.length;entries.forEach(addSolution);
  // Follow source-provided test links to their own public solution links; no guessed IDs/endpoints.
  for(const task of entries.filter(l=>/-(reading|listening)-practice-test-\d+\/?$/.test(new URL(l.url).pathname))){
   if(candidates.length>before+8)break;
   try{const test=await store.get(task.url);anchors(test.bytes.toString('utf8'),task.url).filter(l=>l.url.split('#')[0].startsWith(task.url.replace(/\/$/,'')+'/solution')).forEach(addSolution);}catch(e){if(e.status===429)throw e;console.log(JSON.stringify({discoverySkipped:task.url,reason:e.message}));}
  }
  atomic(path.join(store.dir,'candidates.json'),candidates);console.log(JSON.stringify({discovery:url,candidates:candidates.length}));
 }
 return[...new Map(candidates.map(c=>[c.id,c])).values()];
}
function paperFingerprint(paper){return sha(normalize(paper.parts.map(p=>p.passage+'\n'+p.questionsText).join('\n')));}
function renderViewer(dir,manifest){
 const complete=manifest.papers.filter(p=>p.status==='complete');
 const rows=complete.map(row=>{const paper=read(path.join(dir,row.file));return`<li><a href="views/${paper.id}.html">${escape(paper.title)}</a> · ${escape(paper.publisher)} · ${paper.skill} · ${paper.questionNumbers.length} câu</li>`;}).join('\n');
 fs.mkdirSync(path.join(dir,'views'),{recursive:true});
 for(const row of complete){const paper=read(path.join(dir,row.file)),asset=url=>paper.assets.find(a=>a.url===url)?.file;
  const audio=urls=>urls.map(url=>asset(url)?`<audio controls preload="none" src="../${escape(asset(url))}"></audio>`:'').join('');
  const parts=paper.parts.map(p=>`<section><h2>Phần ${p.number}</h2>${audio(p.audioUrls||[])}${(p.imageUrls||[]).map(url=>asset(url)?`<img loading="lazy" src="../${escape(asset(url))}" alt="Hình trong đề nguồn">`:'').join('')}<pre>${escape(p.questionsText)}</pre>${paper.skill==='listening'&&p.passage?`<details><summary>Transcript nguồn</summary><pre>${escape(p.passage)}</pre></details>`:''}</section>`).join('\n');
  const answers=paper.answerGroups.map(g=>`<li>${escape(g.numbers.join(', '))}: ${escape(g.answer)}</li>`).join('');
  const html=`<!doctype html><meta charset="utf-8"><title>${escape(paper.title)}</title><style>body{max-width:1000px;margin:32px auto;padding:0 20px;font:17px/1.6 system-ui}pre{font:inherit;white-space:pre-wrap}img{max-width:100%}audio{display:block;width:100%;margin:16px 0}details{padding:16px;background:#f2f4f7}</style><h1>${escape(paper.title)}</h1><p>Nguồn: <a href="${escape(paper.urls[0])}">${escape(paper.publisher)}</a>. Đề ${paper.skill} trọn kỹ năng; không phải một bộ IELTS đủ bốn kỹ năng. Không có nội dung AI tạo.</p>${paper.provider==='iot'?audio(paper.audioUrls):''}${parts}<details><summary>Đáp án được nguồn công bố</summary><ol>${answers}</ol></details>`;
  fs.writeFileSync(path.join(dir,'views',paper.id+'.html'),html);
 }
 fs.writeFileSync(path.join(dir,'index.html'),`<!doctype html><meta charset="utf-8"><title>Kho đề nguồn</title><h1>Kho đề nguồn đã tải</h1><p><a href="toeic/index.html">Mở kho TOEIC 200 câu</a></p><p>IELTS: ${complete.length}/80 đề trọn kỹ năng. TOEIC 200 câu được đếm ở mốc riêng; không tính Tooich hoặc phần lẻ.</p><ol>${rows}</ol>`);
}
function acquireLock(dir){
 const file=path.join(dir,'collector.lock.json'),id=crypto.randomUUID();
 for(let i=0;i<2;i++){try{const fd=fs.openSync(file,'wx');fs.writeFileSync(fd,JSON.stringify({pid:process.pid,id}));fs.closeSync(fd);return()=>{if(fs.existsSync(file)&&read(file).id===id)fs.unlinkSync(file);};}catch(e){if(e.code!=='EEXIST')throw e;const old=read(file);if(!Number.isInteger(old.pid)||old.pid<=0)throw Error('Invalid collector lock');try{process.kill(old.pid,0);}catch(probe){if(probe.code==='ESRCH'){fs.unlinkSync(file);continue;}throw probe;}throw Error('Exam collector already running');}}
 throw Error('Cannot acquire exam collector lock');
}
async function collect({root=ROOT,dir=path.join(root,'data/exams'),target=80}={}){
 const store=new Store(dir),manifestFile=path.join(dir,'catalog.json');
 const release=acquireLock(dir);
 try{
 const manifest=fs.existsSync(manifestFile)?read(manifestFile):{version:1,targetIELTS:target,targetTOEIC:80,excludedProviders:['Tooich'],aiGeneratedByUs:false,papers:[]};
 manifest.status='discovering';manifest.updated_at=new Date().toISOString();atomic(manifestFile,manifest);
 const candidates=await discover(store);manifest.candidates=candidates;manifest.status='collecting';atomic(manifestFile,manifest);
 const dom=await openDom();
 const signatures=manifest.papers.filter(p=>p.status==='complete').map(row=>({id:row.id,skill:row.skill,signature:paperSignature(read(path.join(dir,row.file)))}));
 const save=()=>{manifest.updated_at=new Date().toISOString();manifest.completeIELTS=manifest.papers.filter(p=>p.status==='complete'&&p.exam==='ielts').length;manifest.completeTOEIC=manifest.papers.filter(p=>p.status==='complete'&&p.exam==='toeic').length;atomic(manifestFile,manifest);};
 try{for(const c of candidates){
  if(manifest.papers.filter(p=>p.status==='complete'&&p.exam==='ielts').length>=target)break;
  if(manifest.papers.some(p=>p.id===c.id&&['complete','duplicate'].includes(p.status)))continue;
  const bySkill=manifest.papers.filter(p=>p.status==='complete'&&p.skill===c.skill&&p.exam==='ielts').length;if(bySkill>=Math.ceil(target/2))continue;
  const entry={id:c.id,exam:c.exam,provider:c.provider,skill:c.skill,status:'downloading',urls:c.urls};
  manifest.papers=manifest.papers.filter(p=>p.id!==c.id);manifest.papers.push(entry);save();
  try{
   const sections=[],raw=[];
   for(const [i,url]of c.urls.entries()){const doc=await store.get(url);raw.push({...doc,bytes:doc.bytes.length});const section=await dom.parse(c.provider,doc.bytes.toString('utf8'),url,c.skill);section.parts.forEach(p=>p.number=c.provider==='ielts-up'?i+1:p.number);if(c.provider==='ielts-up')section.parts[0].audioUrls=section.audioUrls;sections.push(section);}
   const paper={...c,title:c.publisher+' · '+c.skill+' · '+c.id,raw,parts:sections.flatMap(s=>s.parts),questionNumbers:[...new Set(sections.flatMap(s=>s.questionNumbers))].sort((a,b)=>a-b),answerGroups:sections.flatMap(s=>s.answerGroups),audioUrls:[...new Set(sections.flatMap(s=>s.audioUrls))],imageUrls:[...new Set(sections.flatMap(s=>s.imageUrls))],assets:[],fetched_at:new Date().toISOString(),aiGeneratedByUs:false,rights:'Source retains rights; private archive, no open licence asserted'};
   const errors=validatePaper(paper);if(errors.length)throw Error(errors.join(', '));
   paper.fingerprint=paperFingerprint(paper);const signature=paperSignature(paper),duplicate=manifest.papers.find(p=>p.status==='complete'&&p.fingerprint===paper.fingerprint)||signatures.find(p=>p.skill===paper.skill&&samePaper(p.signature,signature));
   if(duplicate){entry.status='duplicate';entry.duplicateOf=duplicate.id;save();continue;}
   for(const [kind,urls]of [['speech',paper.audioUrls],['image',paper.imageUrls]])for(const url of urls){const asset=await store.get(url,kind);paper.assets.push({...asset,bytes:asset.bytes.length});}
   const file='papers/'+paper.id+'.json';atomic(path.join(dir,file),paper);
   Object.assign(entry,{status:'complete',file,sha256:sha(fs.readFileSync(path.join(dir,file))),fingerprint:paper.fingerprint,questionCount:paper.questionNumbers.length,sourceAnswerSlots:coverage(paper.answerGroups).length,mediaFiles:paper.assets.length});
   signatures.push({id:paper.id,skill:paper.skill,signature});
  }catch(e){entry.status='partial';entry.reason=e.message;if(e.status===429){manifest.status='paused-rate-limit';save();break;}}
  save();console.log(JSON.stringify({paper:c.id,status:entry.status,reason:entry.reason,completeIELTS:manifest.completeIELTS,target}));
 }}finally{await dom.close();if(manifest.status!=='paused-rate-limit')manifest.status=manifest.papers.filter(p=>p.status==='complete'&&p.exam==='ielts').length>=target?'ielts-finished':'stopped';save();renderViewer(dir,manifest);}
 return{completeIELTS:manifest.completeIELTS,completeTOEIC:manifest.completeTOEIC,target,partial:manifest.papers.filter(p=>p.status==='partial').length};
 }finally{release();}
}
module.exports={Store,trustedURL,upCandidates,paperFingerprint,acquireLock,renderViewer,collect};
if(require.main===module)collect().then(r=>{console.log(JSON.stringify(r));if(r.completeIELTS<r.target)process.exitCode=2;}).catch(e=>{console.error(e.stack);process.exitCode=1;});
