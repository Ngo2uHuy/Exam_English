// Cache public illustration URLs from the migrated content. No auth, cookies or API calls.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'content/assets');
const sources=['course_words','course_lessons'].map(name=>({name,file:path.join(root,'content/englishmomo',name+'.json')}));
const manifestFile=path.join(root,'legacy/englishmomo/assets-manifest.json');
const prior=fs.existsSync(manifestFile)?JSON.parse(fs.readFileSync(manifestFile,'utf8')):{};
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function imageExtension(bytes){
  if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'png';
  if(bytes.subarray(0,2).toString('hex')==='ffd8')return 'jpg';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'webp';
  if(['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6)))return 'gif';
  throw Error('Invalid image signature');
}
// Some upstream PNG URLs/MIME headers actually contain JPEG bytes.
const renamed=new Map();
for(const record of Object.values(prior))if(record.file&&fs.existsSync(path.join(dir,record.file))){
  const ext=imageExtension(fs.readFileSync(path.join(dir,record.file)));
  if(path.extname(record.file)!=='.'+ext){const old=record.file,next=old.replace(/\.[^.]+$/,'.'+ext);fs.renameSync(path.join(dir,old),path.join(dir,next));record.file=next;renamed.set('/api/assets/'+old,'/api/assets/'+next);}
}
const urls=new Set();
const docs=sources.map(s=>({...s,data:JSON.parse(fs.readFileSync(s.file,'utf8'))}));
for(const s of docs)for(const row of s.data[s.name])if(row.image_url?.startsWith('https://'))urls.add(row.image_url);
const jobs=[...urls];let at=0,done=0;
const report={...prior};
function save(){fs.mkdirSync(path.dirname(manifestFile),{recursive:true});fs.writeFileSync(manifestFile,JSON.stringify(report,null,2)+'\n');}
async function worker(){while(at<jobs.length){const url=jobs[at++];try {
  const parsed=new URL(url);
  if(!['mochien3.1-api.mochidemy.com','mochien3-api.mochidemy.com','mochien-api.mochidemy.com','mochidemy.com','s3.ap-southeast-1.amazonaws.com'].includes(parsed.hostname))throw Error('Host requires review: '+parsed.hostname);
  if(parsed.username||parsed.password)throw Error('Credentials in URL');
  const old=report[url];
  if(old?.file&&fs.existsSync(path.join(dir,old.file))&&hash(fs.readFileSync(path.join(dir,old.file)))===old.sha256)continue;
  let response;
  for(let attempt=0;attempt<3;attempt++) {try {response=await fetch(url,{signal:AbortSignal.timeout(20000),redirect:'error',credentials:'omit'});if(response.ok)break;if(response.status<500)break;}catch(error){if(attempt===2)throw error;}}
  if(!response?.ok)throw Error('HTTP '+response?.status);
  const type=(response.headers.get('content-type')||'').split(';')[0];
  if(!['image/png','image/jpeg','image/webp','image/gif'].includes(type))throw Error('Unsupported image type '+type);
  if(Number(response.headers.get('content-length'))>32*1024*1024)throw Error('Invalid image size');
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!bytes.length||bytes.length>32*1024*1024)throw Error('Invalid image size');
  const ext=imageExtension(bytes);
  const filename='momo-'+hash(Buffer.from(url)).slice(0,24)+'.'+ext;
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,filename),bytes);
  report[url]={file:filename,bytes:bytes.length,sha256:hash(bytes)};
}catch(error){report[url]={error:error.message};}finally{done++;if(done%100===0){save();console.log(done+'/'+jobs.length);}}}}
(async()=>{await Promise.all(Array.from({length:8},worker));save();
  for(const s of docs){for(const row of s.data[s.name]){if(renamed.has(row.image_url))row.image_url=renamed.get(row.image_url);if(report[row.image_url]?.file)row.image_url='/api/assets/'+report[row.image_url].file;}fs.writeFileSync(s.file,JSON.stringify(s.data,null,2)+'\n');}
  const records=Object.values(report);console.log(JSON.stringify({urls:records.length,cached:records.filter(r=>r.file).length,failed:records.filter(r=>r.error).length,bytes:records.reduce((n,r)=>n+(r.bytes||0),0)}));
})().catch(error=>{console.error(error);process.exitCode=1;});
