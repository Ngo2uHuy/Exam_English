'use strict';
// One-shot postprocessing after the active source reader exits. No credentials required.
const fs=require('node:fs'),path=require('node:path');
const{audit}=require('./exam-corpus-audit.cjs'),{render}=require('./exam-corpus-view.cjs'),{acquireLock}=require('./exam-corpus.cjs');
const ROOT=path.resolve(__dirname,'../..'),dir=path.join(ROOT,'data/exams'),file=path.join(dir,'postprocess-status.json');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const save=data=>{fs.writeFileSync(file+'.tmp',JSON.stringify({updated_at:new Date().toISOString(),pid:process.pid,...data},null,2)+'\n');fs.renameSync(file+'.tmp',file);};
async function finish(){
 const lockDir=path.join(dir,'checks');fs.mkdirSync(lockDir,{recursive:true});const release=acquireLock(lockDir),deadline=Date.now()+3600000;
 try{
  const expected=read(path.join(dir,'toeic/catalog.json')).worker?.pid;if(!expected)throw Error('No source reader checkpoint');save({status:'waiting-for-source-reader',sourcePid:expected});
  for(;;){
   const c=read(path.join(dir,'toeic/catalog.json'));if(c.worker?.pid!==expected)throw Error('Source reader changed; review before postprocessing');
   let alive=true;try{process.kill(expected,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}
   if(!alive||(!fs.existsSync(path.join(dir,'toeic/collector.lock.json'))&&!['running','discovering'].includes(c.worker.status)))break;
   if(Date.now()>deadline)throw Error('Postprocessing wait timed out');await new Promise(r=>setTimeout(r,5000));
  }
  save({status:'auditing'});const result=await audit();const view=render();save({status:'finished',...result,...view});console.log(JSON.stringify({postprocessing:'finished',...result,...view}));
 }catch(e){save({status:'failed',error:e.message});throw e;}finally{release();}
}
module.exports={finish};
if(require.main===module)finish().catch(e=>{console.error(e.message);process.exitCode=1;});
