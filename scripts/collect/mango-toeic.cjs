'use strict';
// Read only the twenty plain, public source files. No Firestore or encrypted assets.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const{Downloads}=require('./github-toeic.cjs'),{acquireLock}=require('./exam-corpus.cjs'),{validateStudyPaper}=require('./study4-corpus-dom.cjs'),{paperSignature,samePaper}=require('./exam-corpus-duplicates.cjs');
const ROOT=path.resolve(__dirname,'../..'),REPO='mangomint1805/toeic',REV='c673f4e44f8259622958d03c1c425a04ede013db',BASE='https://raw.githubusercontent.com/'+REPO+'/'+REV+'/';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8')),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const write=(f,d)=>{fs.writeFileSync(f+'.tmp',JSON.stringify(d,null,2)+'\n');fs.renameSync(f+'.tmp',f);};
function parseSource(text,number){const m=text.trim().match(/^window\.ETSDATA=window\.ETSDATA\|\|\{\};window\.ETSDATA\[(\d+)\]=(\{[\s\S]*\});$/);if(!m||Number(m[1])!==number)throw Error('Unsupported source wrapper');return JSON.parse(m[2]);}
async function openDom(){
 const{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),browser=await chromium.launch({headless:true}),context=await browser.newContext({javaScriptEnabled:false});await context.route('**/*',r=>r.abort());const page=await context.newPage();
 async function convert(data,number){return page.evaluate(({data,number})=>{
  const text=html=>{const d=new DOMParser().parseFromString(String(html||''),'text/html');d.querySelectorAll('script,style,iframe,form,input,button').forEach(e=>e.remove());d.querySelectorAll('p,div,li,br,tr,h1,h2,h3').forEach(e=>e.append(document.createTextNode('\n')));return d.body.textContent.replace(/[^\S\n]+/g,' ').replace(/\n\s*\n/g,'\n\n').trim();};
  const tables=html=>{const d=new DOMParser().parseFromString(String(html||''),'text/html');return[...d.querySelectorAll('table')].map(t=>[...t.rows].map(r=>[...r.cells].map(c=>({text:c.textContent.trim(),rowSpan:c.rowSpan,colSpan:c.colSpan,header:c.tagName==='TH'}))));};
  return Array.from({length:7},(_,i)=>{const part=i+1,list=(part<=4?data.lc:data.rc)?.['p'+part];if(!Array.isArray(list))throw Error('Missing source part '+part);
   const groups=list.map(g=>{const qs=g.qs||[g],passages=g.passages||[g.passage||''];if(!passages.every(p=>typeof p==='string'))throw Error('Unsupported source passage');const html=passages.join('\n'),extraImages=[...new DOMParser().parseFromString(html,'text/html').querySelectorAll('img[src]')].map(e=>e.getAttribute('src'));
    return{context:text([g.head||'',html].join('\n')),tables:tables(html),transcript:Array.isArray(g.script)?g.script.map(r=>Array.isArray(r)?r.slice(0,2).join(': '):String(r)).join('\n'):'',audioRefs:g.a?[g.a]:[],imageRefs:[...new Set([g.img,...qs.map(q=>q.img),...extraImages].filter(Boolean))],questions:qs.map(q=>({sourceId:'mango-t'+number+'-q'+q.n,number:q.n,prompt:text(q.q),options:(q.opts||[]).map((o,j)=>({label:'ABCD'[j],text:text(o)})),answer:q.ans}))};
   });return{part,groups,questions:groups.flatMap(g=>g.questions)};
  });
 },{data,number});}
 async function cleanGroups(groups){return page.evaluate(groups=>{
  const parse=html=>{const d=new DOMParser().parseFromString(String(html||''),'text/html');d.querySelectorAll('script,style,iframe,form,input,button').forEach(e=>e.remove());const images=[...d.querySelectorAll('img[src]')].map(e=>e.getAttribute('src').trim()).filter(Boolean),tables=[...d.querySelectorAll('table')].map(t=>[...t.rows].map(r=>[...r.cells].map(c=>({text:c.textContent.trim(),rowSpan:c.rowSpan,colSpan:c.colSpan,header:c.tagName==='TH'}))));d.querySelectorAll('p,div,li,br,tr,h1,h2,h3').forEach(e=>e.append(document.createTextNode('\n')));return{text:d.body.textContent.replace(/[^\S\n]+/g,' ').replace(/\n\s*\n/g,'\n\n').trim(),images,tables};};
  return groups.map(g=>{const c=parse(g.sourceHTML);const questions=g.questions.map(q=>{const p=parse(q.prompt);c.images.push(...p.images);return{...q,prompt:p.text,options:q.options.map(o=>({...o,text:parse(o.text).text}))};});const{sourceHTML,...rest}=g;return{...rest,context:c.text,tables:c.tables,embeddedImages:[...new Set(c.images)],questions};});
 },groups);}
 return{convert,cleanGroups,close:()=>browser.close()};
}
function mediaURL(ref,number,kind,files){
 if(typeof ref!=='string'||/[\\?#]/.test(ref)||ref.includes('..'))throw Error('Unsafe source media reference');
 const relative=ref.startsWith(BASE)?ref.slice(BASE.length):/^(?:audio|img)\//.test(ref)?ref:(kind==='speech'?'audio/':'img/')+'t'+number+'/'+ref;
 if(!files.has(relative)||!new RegExp(kind==='speech'?'^audio/t'+number+'/[^/]+\\.mp3$':'^img/t'+number+'/[^/]+\\.(?:png|jpg|jpeg|webp)$','i').test(relative))throw Error('Media not in plain pinned source tree: '+relative);
 return BASE+relative.split('/').map(encodeURIComponent).join('/');
}
async function collect({root=ROOT}={}){
 const dir=path.join(root,'data/exams/toeic'),file=path.join(dir,'catalog.json'),release=acquireLock(dir);let dom;
 try{
  const catalog=read(file),tree=read(path.join(root,'data/exams/discovery/github-repos.json')).find(r=>r.repo===REPO&&r.sha===REV);if(!tree||tree.truncated)throw Error('Pinned tree required');const files=new Set(tree.tree.filter(f=>f.type==='blob').map(f=>f.path)),downloads=new Downloads(dir,{base:BASE,registry:'mango-downloads.json'});
  const save=()=>{catalog.complete=catalog.papers.filter(p=>p.status==='complete').length;catalog.updated_at=new Date().toISOString();write(file,catalog);};
  const signatures=catalog.papers.filter(p=>p.status==='complete').map(r=>({id:r.id,signature:paperSignature(read(path.join(dir,r.file)))}));
  catalog.mangoWorker={pid:process.pid,status:'running',source:REPO,revision:REV};save();dom=await openDom();
  try{for(let number=1;number<=20;number++){
   const id='mango-'+number;if(catalog.papers.some(p=>p.id===id&&['complete','duplicate'].includes(p.status)))continue;
   const row={id,exam:'toeic',provider:REPO,title:'ETS '+(number<=10?'2026':'2024')+' Test '+(number<=10?number:number-10),status:'reading-source'};catalog.papers=catalog.papers.filter(p=>p.id!==id);catalog.papers.push(row);save();
   try{
    const source=await downloads.get(BASE+'data/t'+number+'.js','source'),parts=await dom.convert(parseSource(fs.readFileSync(path.join(dir,source.file),'utf8'),number),number);
    for(const part of parts){for(const g of part.groups){g.audioUrls=g.audioRefs.map(u=>mediaURL(u,number,'speech',files));g.imageUrls=g.imageRefs.map(u=>mediaURL(u,number,'image',files));delete g.audioRefs;delete g.imageRefs;}part.audioUrls=[...new Set(part.groups.flatMap(g=>g.audioUrls))];part.imageUrls=[...new Set(part.groups.flatMap(g=>g.imageUrls))];}
    const paper={id,exam:'toeic',provider:REPO,schema:'toeic-grouped-v1',title:row.title,parts,raw:[source],assets:[],urls:[{url:BASE+'data/t'+number+'.js'}],sourceRevision:REV,aiGeneratedByUs:false,sourceAnswerSlots:parts.flatMap(p=>p.questions).filter(q=>q.answer).length,autoScoring:false,sourceQuestionDistribution:parts.map(p=>p.questions.length),format:'current-200-question-format',rights:'Source retains rights; private archive, no open licence asserted'};
    const errors=validateStudyPaper(paper);if(errors.length)throw Error('SOURCE_INCOMPLETE: '+errors.join(', '));const signature=paperSignature(paper),duplicate=signatures.find(s=>samePaper(s.signature,signature));if(duplicate){row.status='duplicate';row.duplicateOf=duplicate.id;save();continue;}
    const jobs=[...new Map(parts.flatMap(p=>[...p.audioUrls.map(u=>[u,'speech']),...p.imageUrls.map(u=>[u,'image'])])).entries()];row.status='downloading-media';row.requiredMedia=jobs.length;row.readyMedia=0;save();let next=0,failure=null;
    async function worker(){while(next<jobs.length&&!failure){const[url,kind]=jobs[next++];try{paper.assets.push(await downloads.get(url,kind));row.readyMedia=paper.assets.length;save();}catch(e){failure=e;}}}await Promise.all([worker(),worker(),worker(),worker()]);if(failure)throw failure;
    paper.fingerprint=hash(JSON.stringify(parts.map(p=>p.groups.map(g=>({context:g.context,questions:g.questions.map(q=>({number:q.number,prompt:q.prompt,options:q.options,answer:q.answer}))})))));const relative='papers/'+id+'.json';write(path.join(dir,relative),paper);Object.assign(row,{status:'complete',file:relative,sha256:hash(fs.readFileSync(path.join(dir,relative))),fingerprint:paper.fingerprint,questions:200,sourceAnswerSlots:paper.sourceAnswerSlots,mediaFiles:paper.assets.length,format:paper.format});signatures.push({id,signature});
   }catch(e){row.status='partial';row.reason=e.message;save();if(/HTTP_(?:401|403|429)/.test(e.message))throw e;}
   save();console.log(JSON.stringify({id,status:row.status,reason:row.reason,completeTOEIC:catalog.complete,target:80}));
  }catalog.mangoWorker.status='finished';save();return{completeTOEIC:catalog.complete,target:80};}catch(e){catalog.mangoWorker.status='stopped';catalog.mangoWorker.error=e.message;save();throw e;}
 }finally{await dom?.close();release();}
}
module.exports={parseSource,mediaURL,openDom,collect};
if(require.main===module)collect().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
