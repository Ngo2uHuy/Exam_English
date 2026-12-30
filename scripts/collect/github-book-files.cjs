'use strict';
// Downloads only explicitly selected source artifacts from inspected, pinned repository trees.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..'),ALLOWED=['noname1711/toeic','TastyHeadphones/TOEIC'];
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const write=(f,d)=>{fs.writeFileSync(f+'.tmp',JSON.stringify(d,null,2)+'\n');fs.renameSync(f+'.tmp',f);};
const hashFile=f=>new Promise((resolve,reject)=>{const h=crypto.createHash('sha256'),s=fs.createReadStream(f);s.on('data',b=>h.update(b));s.on('end',()=>resolve(h.digest('hex')));s.on('error',reject);});
async function getFile(repoName,sourcePath,{root=ROOT}={}){
 if(!ALLOWED.includes(repoName))throw Error('Repository not selected');
 const dir=path.join(root,'data/exams/toeic'),sources=read(path.join(root,'data/exams/discovery/github-repos.json')),repo=sources.find(r=>r.repo===repoName),source=repo?.tree.find(f=>f.type==='blob'&&f.path===sourcePath);
 if(!source||!/\.(?:pdf|mp3)$/i.test(source.path)||!Number.isInteger(source.size))throw Error('File not in inspected source tree');
 if(sourcePath.endsWith('.mp3')&&!/(?:TEST\d{2}-PART[1-4]|toeic-listening-test-\d{2})\.mp3$/i.test(sourcePath))throw Error('Not a selected exam speech track');
 const registry=path.join(dir,'github-book-files.json'),records=fs.existsSync(registry)?read(registry):{},key=repoName+'/'+repo.sha+'/'+sourcePath,old=records[key];
 if(old){if(!/^(?:raw|media)\/[a-f0-9]{64}\.(?:pdf|mp3)$/.test(old.file)||await hashFile(path.join(dir,old.file))!==old.sha256)throw Error('Source artifact cache checksum mismatch');return old;}
 const encoded=sourcePath.split('/').map(encodeURIComponent).join('/'),raw='https://raw.githubusercontent.com/'+repoName+'/'+repo.sha+'/'+encoded;
 let url=raw,lfs=null;if(source.size<200){const r=await fetch(raw,{redirect:'error',signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error('LFS_POINTER_HTTP_'+r.status);const pointer=await r.text(),match=pointer.match(/^version https:\/\/git-lfs.github.com\/spec\/v1\noid sha256:([a-f0-9]{64})\nsize (\d+)\s*$/);if(!match)throw Error('Expected pinned LFS pointer');lfs={sha256:match[1],bytes:Number(match[2])};url='https://media.githubusercontent.com/media/'+repoName+'/'+repo.sha+'/'+encoded;}
 const maximum=256*1024*1024;if((lfs?.bytes||source.size)>maximum)throw Error('Source artifact too large');
 const response=await fetch(url,{redirect:'error',headers:{'user-agent':'exam-english-source-reader'},signal:AbortSignal.timeout(180000)});if(!response.ok){await response.body?.cancel();throw Error('SOURCE_ARTIFACT_HTTP_'+response.status);}
 const kind=sourcePath.endsWith('.pdf')?'pdf':'speech',ext=kind==='pdf'?'pdf':'mp3',tmpDir=path.join(dir,'raw');fs.mkdirSync(tmpDir,{recursive:true});const tmp=path.join(tmpDir,crypto.randomUUID()+'.tmp'),fd=fs.openSync(tmp,'wx'),digest=crypto.createHash('sha256');let bytes=0,first=Buffer.alloc(0);
 try{for await(const c of response.body){if(first.length<8)first=Buffer.concat([first,Buffer.from(c.subarray(0,8-first.length))]);bytes+=c.length;if(bytes>maximum)throw Error('Source artifact too large');fs.writeSync(fd,c);digest.update(c);}}catch(e){fs.closeSync(fd);fs.unlinkSync(tmp);throw e;}fs.closeSync(fd);
 const sha256=digest.digest('hex');try{if(bytes!==(lfs?.bytes||source.size))throw Error('Artifact size differs from pinned source');if(lfs&&sha256!==lfs.sha256)throw Error('LFS source checksum mismatch');if(kind==='pdf'&&first?.subarray(0,5).toString()!=='%PDF-')throw Error('Source is not a PDF');
  const relative=(kind==='pdf'?'raw/':'media/')+sha256+'.'+ext,target=path.join(dir,relative);fs.mkdirSync(path.dirname(target),{recursive:true});if(fs.existsSync(target))fs.unlinkSync(tmp);else fs.renameSync(tmp,target);
  const record={repo:repoName,revision:repo.sha,sourcePath,url,sourcePointerURL:lfs?raw:undefined,file:relative,kind,sha256,bytes,fetched_at:new Date().toISOString()};records[key]=record;write(registry,records);return record;
 }catch(e){if(fs.existsSync(tmp))fs.unlinkSync(tmp);throw e;}
}
module.exports={getFile};
