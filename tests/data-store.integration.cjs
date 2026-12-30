// Verify the curated snapshot with the deployed binary and a disposable DB, never the live DB.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {startServer,client}=require('./real-server.cjs');
const root=path.resolve(__dirname,'..'),read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function main(){
 const dir=path.join(root,'data'),content=path.join(dir,'content'),catalog=read(path.join(dir,'catalog.json'));
 const curation=read(path.join(dir,'tooich/curation/report.json')),online=read(path.join(dir,'online/manifest.json'));
 const deployment=read(path.join(root,'local/tooich/runtime-deployment.json'));
 const binary=process.env.EXAM_ENGLISH_BINARY||deployment.binary;
 const result=spawnSync(binary,['validate'],{cwd:root,env:{...process.env,CONTENT_DIR:content},encoding:'utf8',maxBuffer:16*1024*1024});
 fs.writeFileSync(path.join(root,'local/tooich/data-content-validate.log'),result.stdout+result.stderr);assert.equal(result.status,0,'Snapshot validator failed');
 let words=0;const kept=new Set();
 for(const f of fs.readdirSync(path.join(content,'tooich-private')).filter(f=>f.endsWith('.json'))){
  const d=read(path.join(content,'tooich-private',f));words+=(d.course_words||[]).length;
  for(const w of d.course_words||[])kept.add(w.id);
 }
 assert.equal(words,curation.afterWords);assert.equal(words,catalog.tooich.afterWords);
 assert.equal(curation.beforeWords,curation.afterWords+curation.removed.length+curation.rejected.length);
 for(const r of curation.removed){assert.ok(!kept.has(r.id),'Removed word still served');assert.ok(kept.has(r.retained),'Canonical word missing');}
 const pdfs=online.documents.filter(d=>d.status==='downloaded');
 for(const pdf of pdfs){assert.match(pdf.file,/^files\/[a-f0-9]{64}\.pdf$/);const b=fs.readFileSync(path.join(dir,'online',pdf.file));assert.equal(hash(b),pdf.sha256);assert.equal(b.subarray(0,5).toString(),'%PDF-');}
 process.env.EXAM_ENGLISH_BINARY=binary;
 const server=await startServer({env:{CONTENT_DIR:content}});let assets=0;
 try{
  const api=client(server.base),anon=client(server.base);await api.request('/auth/register','POST',{username:'data_store_'+Date.now(),password:crypto.randomBytes(24).toString('hex')},201);
  const courses=(await api.request('/courses?lang=en')).courses.filter(c=>c.course.id.startsWith('tooich-'));
  assert.equal(courses.length,90);assert.equal(courses.reduce((n,c)=>n+c.words,0),words);
  const ielts=await api.request('/lessons?exam=ielts');const official=ielts.filter(l=>l.id.startsWith('official-ielts-collected-'));
  assert.equal(official.length,4);for(const l of official)assert.match(l.body_html,/https:\/\/(?:ielts\.org|ielts\.inspera\.com)/);
  const resources=await api.request('/resources?exam=ielts');
  const rows=Array.isArray(resources)?resources:resources.resources;assert.equal(rows.filter(r=>r.id.startsWith('official-ielts-')).length,22);
  const toeic=await api.request('/lessons?exam=toeic');assert.equal(toeic.filter(l=>l.id.startsWith('tooich-exam-study-')).length,catalog.tooich.examStudyLessons);
  const exam=read(path.join(content,'tooich-private/exam-study.json'));
  const clip=exam.lessons.flatMap(l=>l.audio_clips||[])[0];
  const image=exam.lessons.flatMap(l=>[...l.body_md.matchAll(/\/api\/assets\/tooich-image-[a-f0-9]{24}\.(?:png|jpg|webp|gif)/g)].map(m=>m[0]))[0];
  for(const url of [clip.url,image]){
   assert.ok(url);await anon.request(url.slice(4),'GET',undefined,401);
   const response=await fetch(server.base+url,{headers:{cookie:api.cookie}});assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/private/);
   const local=path.join(content,url.endsWith('.mp3')?'tooich-private/audio':'assets',path.basename(url));
   assert.equal(hash(Buffer.from(await response.arrayBuffer())),hash(fs.readFileSync(local)));assets++;
  }
 }finally{await server.stop();}
 const verification={checked_at:new Date().toISOString(),integrity:'passed',binary,binarySha256:hash(fs.readFileSync(binary)),
  words,courses:90,removedDuplicates:curation.removed.length,rejectedMarkers:curation.rejected.length,pdfs:pdfs.length,onlineTasks:22,guideLessons:4,examStudyLessons:catalog.tooich.examStudyLessons,privateAssetsChecked:assets,hardwareVerified:false};
 const snapshot=[];function walk(p){for(const e of fs.readdirSync(p,{withFileTypes:true})){const f=path.join(p,e.name);if(e.isDirectory())walk(f);else snapshot.push({file:path.relative(content,f).replaceAll('\\','/'),sha256:hash(fs.readFileSync(f))});}}walk(content);
 verification.snapshotSha256=hash(JSON.stringify(snapshot.sort((a,b)=>a.file.localeCompare(b.file))));
 fs.writeFileSync(path.join(dir,'tooich/verification.json'),JSON.stringify({...verification,files:snapshot},null,2)+'\n');
 catalog.content.validation='passed';catalog.content.snapshotSha256=verification.snapshotSha256;fs.writeFileSync(path.join(dir,'catalog.json'),JSON.stringify(catalog,null,2)+'\n');
 console.log(JSON.stringify(verification));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
