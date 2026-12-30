'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const{coverage,validatePaper}=require('./exam-corpus-dom.cjs'),{validateToeic}=require('./toeic-corpus.cjs');
const{validateStudyPaper}=require('./study4-corpus-dom.cjs'),{paperSignature,overlap}=require('./exam-corpus-duplicates.cjs');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const ROOT=path.resolve(__dirname,'../..'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const write=(f,d)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f+'.tmp',JSON.stringify(d,null,2)+'\n');fs.renameSync(f+'.tmp',f);};
function checkedFile(base,record){
 assert.ok(/^(?:raw|media|papers)\/[a-zA-Z0-9_.-]+$/.test(record.file),'Unsafe corpus file path');
 const file=path.join(base,record.file),bytes=fs.readFileSync(file);assert.equal(hash(bytes),record.sha256,'Checksum '+record.file);
 if(typeof record.bytes==='number')assert.equal(bytes.length,record.bytes,'Length '+record.file);
 return file;
}
async function decodeMedia(asset){
 const options={windowsHide:true,timeout:120000,maxBuffer:1024*1024};
 const probe=await execFile(process.env.FFPROBE_PATH||'ffprobe',['-v','error','-show_entries','stream=codec_type,width,height,channels,duration:format=duration','-of','json',asset.file],options),data=JSON.parse(probe.stdout);
 await execFile(process.env.FFMPEG_PATH||'ffmpeg',['-nostdin','-v','error','-xerror','-i',asset.file,'-f','null','-'],options);
 if(asset.kind==='speech'){const stream=data.streams.find(s=>s.codec_type==='audio');assert.ok(stream,'Audio stream missing');const duration=Number(stream.duration||data.format?.duration);assert.ok(duration>0);return{duration,channels:stream.channels};}
 const stream=data.streams.find(s=>s.codec_type==='video');assert.ok(stream?.width>0&&stream?.height>0,'Invalid image');return{width:stream.width,height:stream.height};
}
async function audit({root=ROOT,decode=true}={}){
 const dir=path.join(root,'data/exams'),corpora=[{base:dir,exam:'ielts'},{base:path.join(dir,'toeic'),exam:'toeic'}];
 const papers=[],assets=new Map(),fingerprints=new Set(),report={checked_at:new Date().toISOString(),integrity:'checking',targets:{ielts:80,toeic:80},counts:{ielts:0,toeic:0},bySkill:{},publishers:{},questions:0,withSourceAnswerKeys:0,sourceKeysMissing:[],papers:[],nearDuplicates:[],media:[],needsReview:[],aiGeneratedByUs:false,excludedProviders:['Tooich']};
 for(const{base,exam}of corpora){
  const index=path.join(base,'catalog.json');if(!fs.existsSync(index))continue;
  for(const row of read(index).papers.filter(p=>p.status==='complete')){
   const file=checkedFile(base,row),paper=read(file);assert.equal(paper.id,row.id);
   const errors=paper.provider==='STUDY4'||paper.schema==='toeic-grouped-v1'?validateStudyPaper(paper):exam==='toeic'?validateToeic(paper):validatePaper(paper);assert.deepEqual(errors,[],row.id);
   assert.equal(paper.aiGeneratedByUs,false);
   const sourceURLs=exam==='toeic'?paper.urls.map(r=>r.url):paper.urls;
   for(const url of sourceURLs){const u=new URL(url);assert.ok(u.hostname!=='tooich.com'&&!u.hostname.endsWith('.tooich.com'));}
   for(const source of paper.raw||paper.sources||[])checkedFile(base,source);
   if(paper.provider==='STUDY4'&&paper.recovery){
    assert.match(paper.recovery.historicalArchiveSha256,/^[a-f0-9]{64}$/);
    const saved=read(path.join(base,'recovery/study4-57-questions.json')).items
      .filter(item=>item.test_id==='collected-'+paper.id)
      .flatMap(item=>item.questions.map(q=>[Number(q.id.slice(1)),q.answer]));
    const current=paper.parts.flatMap(part=>part.questions.map(q=>[q.number,q.answer]));
    assert.deepEqual(current.sort((a,b)=>a[0]-b[0]),saved.sort((a,b)=>a[0]-b[0]));
    assert.equal(saved.length,200);
    assert.ok(paper.raw.some(source=>sourceURLs.includes(source.url)));
   }else if(paper.provider==='STUDY4'){
    assert.equal(paper.sourceProof.length,3,'Overview, practice and solution proofs required');
    for(const source of paper.sourceProof){assert.ok(sourceURLs.includes(source.url));assert.match(source.responseSha256,/^[a-f0-9]{64}$/);assert.ok(source.bytes>0);}
   }
   for(const asset of paper.assets){const file=checkedFile(base,asset);assets.set(asset.sha256,{...asset,file,local:asset.file,base});}
   if(paper.fingerprint){assert.ok(!fingerprints.has(exam+paper.fingerprint),'Duplicate paper fingerprint');fingerprints.add(exam+paper.fingerprint);}
   const qs=exam==='toeic'?paper.parts.flatMap(p=>p.questions.map(q=>q.number)):paper.questionNumbers;
   report.counts[exam]++;report.questions+=qs.length;report.bySkill[exam==='toeic'?'toeic-listening-reading':paper.skill]=(report.bySkill[exam==='toeic'?'toeic-listening-reading':paper.skill]||0)+1;
   const publisher=paper.publisher||paper.provider;report.publishers[publisher]=(report.publishers[publisher]||0)+1;
   const slots=exam==='ielts'?coverage(paper.answerGroups).length:paper.parts.flatMap(p=>p.questions).filter(q=>q.answer).length,hasAnswers=slots===qs.length;if(hasAnswers)report.withSourceAnswerKeys++;else report.sourceKeysMissing.push(row.id);
   report.papers.push({id:row.id,exam,questions:qs.length,sourceAnswerSlots:slots,mediaFiles:paper.assets.length,format:paper.format,file:path.relative(root,file).replaceAll('\\','/')});
   papers.push({paper,exam,...paperSignature(paper)});
  }
 }
 for(let i=0;i<papers.length;i++)for(let j=i+1;j<papers.length;j++){
  const a=papers[i],b=papers[j];if(a.exam!==b.exam||a.paper.skill!==b.paper.skill)continue;
  const similarity=overlap(a,b);if(similarity>=0.85)report.nearDuplicates.push({a:a.paper.id,b:b.paper.id,overlap:Number(similarity.toFixed(4)),sameAnswerKey:a.answerKey===b.answerKey});
 }
 if(decode){
  const cacheFile=path.join(dir,'media-audit.json'),cache=fs.existsSync(cacheFile)?read(cacheFile):{},list=[...assets.values()];let next=0,done=0,failure=null;
  async function worker(){while(next<list.length&&!failure){const asset=list[next++];try{
   let record=cache[asset.sha256];if(!record||record.kind!==asset.kind||record.bytes!==asset.bytes){const meta=await decodeMedia(asset);record={sha256:asset.sha256,kind:asset.kind,bytes:asset.bytes,...meta,verified_at:new Date().toISOString(),decoder:'ffmpeg-full-decode'};cache[asset.sha256]=record;}
   report.media.push(record);if(++done%100===0){write(cacheFile,cache);console.log(JSON.stringify({verifiedMedia:done,total:assets.size}));}
  }catch(e){failure=e;}}}
  try{await Promise.all([worker(),worker(),worker(),worker()]);if(failure)throw failure;}finally{write(cacheFile,cache);}
  const metadata=new Map(report.media.map(m=>[m.sha256,m]));
  for(const{paper,exam}of papers){
   const seconds=paper.assets.filter(a=>a.kind==='speech').reduce((n,a)=>n+(metadata.get(a.sha256)?.duration||0),0);
   if((paper.skill==='listening'||exam==='toeic')&&seconds<(exam==='toeic'?900:600))report.needsReview.push({id:paper.id,reason:'short-audio-for-full-paper',durationSeconds:seconds});
  }
 }
 report.integrity='passed';report.decodedMedia=decode;report.totalPapers=report.counts.ielts+report.counts.toeic;
 report.goalComplete=decode&&report.counts.ielts>=80&&report.counts.toeic>=80&&!report.needsReview.length&&!report.nearDuplicates.some(p=>p.sameAnswerKey);
 write(path.join(dir,'audit.json'),report);
 const catalog=read(path.join(root,'data/catalog.json'));catalog.examCollection={path:'data/exams',target:160,ieltsTarget:80,toeicTarget:80,ieltsFullSkillPapers:report.counts.ielts,toeicFull200Papers:report.counts.toeic,questions:report.questions,complete:report.goalComplete,aiGeneratedByUs:false,tooichExcluded:true,audit:'data/exams/audit.json'};write(path.join(root,'data/catalog.json'),catalog);
 return{integrity:report.integrity,counts:report.counts,questions:report.questions,uniqueMedia:assets.size,decodedMedia:decode,nearDuplicates:report.nearDuplicates,needsReview:report.needsReview,complete:report.goalComplete};
}
module.exports={audit,checkedFile,decodeMedia};
if(require.main===module)audit({decode:!process.argv.includes('--no-decode')}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
