'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const{Store,acquireLock}=require('./exam-corpus.cjs'),{openDom}=require('./exam-corpus-dom.cjs'),{anchors}=require('./official-materials.cjs');
const ROOT=path.resolve(__dirname,'../..'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const write=(f,d)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f+'.tmp',JSON.stringify(d,null,2)+'\n');fs.renameSync(f+'.tmp',f);};
function validateToeic(paper){
 const errors=[],ids=paper.parts.flatMap(p=>p.questions.map(q=>q.number));
 if(paper.parts.length!==7||paper.parts.map(p=>p.part).sort((a,b)=>a-b).join(',')!=='1,2,3,4,5,6,7')errors.push('missing-parts');
 if(ids.length!==200||[...new Set(ids)].sort((a,b)=>a-b).some((n,i)=>n!==i+1)||new Set(ids).size!==200)errors.push('questions-not-1-to-200');
 if(paper.parts.some(p=>p.questions.some(q=>q.options.length<3||q.options.length>4||!q.prompt)))errors.push('invalid-question-options');
 if(paper.parts.some(p=>p.part<=4&&!p.audioUrls.length))errors.push('missing-listening-audio');
 if(paper.parts.some(p=>p.part===1&&!p.imageUrls.length))errors.push('missing-part1-images');
 return errors;
}
function candidatesFromIndex(html){
 const grouped=new Map();for(const l of anchors(html,'https://www.toeic-training.com')){
  const u=new URL(l.url);if(u.origin!=='https://www.toeic-training.com')continue;
  const m=u.pathname.match(/^\/toeic-test\/(practice-test(?:-\d+)?|sample-test)\/$/),part=Number(u.searchParams.get('part'));
  if(!m||part<1||part>7)continue;if(!grouped.has(m[1]))grouped.set(m[1],new Map());grouped.get(m[1]).set(part,u.href);
 }
 return[...grouped].map(([id,parts])=>({id:'training-'+id,provider:'TOEIC Training',urls:[...parts].sort(([a],[b])=>a-b).map(([part,url])=>({part,url}))}));
}
async function collectTraining({root=ROOT,dir=path.join(root,'data/exams/toeic')}={}){
 const store=new Store(dir),file=path.join(dir,'catalog.json'),catalog=fs.existsSync(file)?read(file):{version:1,target:80,scope:'TOEIC Listening & Reading 200 questions; no Tooich; no AI-generated additions',papers:[]};
 const release=acquireLock(dir);try{
 const indexURL='https://www.toeic-training.com/toeic-test/',index=await store.get(indexURL),candidates=candidatesFromIndex(index.bytes.toString('utf8'));
 const dom=await openDom();try{for(const c of candidates){
  if(catalog.papers.some(p=>p.id===c.id&&p.status==='complete'))continue;
  const row={id:c.id,provider:c.provider,status:'downloading',urls:c.urls};catalog.papers=catalog.papers.filter(p=>p.id!==c.id);catalog.papers.push(row);write(file,catalog);
  try{
   const parts=[],sources=[];
   for(const {url,part}of c.urls){const doc=await store.get(url);sources.push({...doc,bytes:doc.bytes.length});parts.push(await dom.parseToeicSection(doc.bytes.toString('utf8'),url,part));}
   const paper={...c,exam:'toeic',parts,sources,assets:[],sourceAnswerSlots:0,autoScoring:false,aiGeneratedByUs:false};
   const errors=validateToeic(paper);if(errors.length)throw Error(errors.join(', '));
   const urls=new Map();for(const p of parts){for(const u of p.audioUrls)urls.set(u,'speech');for(const u of p.imageUrls)urls.set(u,'image');}
   for(const[url,kind]of urls){const asset=await store.get(url,kind);paper.assets.push({...asset,bytes:asset.bytes.length});}
   const distribution=parts.map(p=>p.questions.length);paper.format=distribution.join(',')==='6,25,39,30,30,16,54'?'current-200-question-format':'legacy-or-source-specific-200-question-format';
   paper.sourceQuestionDistribution=distribution;paper.fingerprint=hash(JSON.stringify(parts.map(p=>p.questions)));
   const target='papers/'+c.id+'.json';write(path.join(dir,target),paper);Object.assign(row,{status:'complete',file:target,sha256:hash(fs.readFileSync(path.join(dir,target))),questions:200,mediaFiles:paper.assets.length,format:paper.format,sourceAnswerSlots:0});
  }catch(e){row.status='partial';row.reason=e.message;}
  catalog.updated_at=new Date().toISOString();catalog.complete=catalog.papers.filter(p=>p.status==='complete').length;write(file,catalog);console.log(JSON.stringify({id:c.id,status:row.status,reason:row.reason,completeTOEIC:catalog.complete,target:80}));
 }}finally{await dom.close();}return catalog;
 }finally{release();}
}
module.exports={validateToeic,candidatesFromIndex,collectTraining};
if(require.main===module)collectTraining().then(c=>console.log(JSON.stringify({completeTOEIC:c.complete,target:80}))).catch(e=>{console.error(e.stack);process.exitCode=1;});
