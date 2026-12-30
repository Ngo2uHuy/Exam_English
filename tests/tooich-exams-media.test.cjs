const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const{Client}=require('../scripts/collect/tooich.cjs'),{collectExams}=require('../scripts/collect/tooich-exams.cjs');
const{examFetch,collectExamMedia,auditExamMedia}=require('../scripts/collect/tooich-exams-media.cjs');
test('Tooich exam media: chỉ tải link trong checkpoint, giữ hash và không đưa cookie vào journal',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exam-media-')),dir=path.join(root,'local/tooich');t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const client=new Client({dir,interval:0,cookie:'fixture-cookie',fetchImpl:async(url,options={})=>{
  if(url.endsWith('/api/tests'))return new Response('{"tests":[{"testId":"test-1"}]}');
  if(url.endsWith('/sessions'))return new Response(JSON.stringify({session:{id:'session-1',testId:'test-1'},item:{itemToken:'not-on-disk',position:1,totalPositions:1,kind:'question',availableActions:[],content:{partKey:'part1',item:{id:1,options:{A:'One'},image:'/api/media/toeic/test-1/part1/images/1.gif',audio:'/api/media/toeic/test-1/part1/audio/1.mp3'}}}}));
  assert.equal(options.headers.cookie,'fixture-cookie');return new Response(Buffer.from(url.endsWith('.mp3')?'ID3 fixture audio':'GIF89a fixture image'));
 }});
 await collectExams(client,{root,dir,onProgress(){}});const report=await collectExamMedia(client,{root,dir,onProgress(){}});
 assert.equal(report.images,1);assert.equal(report.speech,1);assert.equal(report.pendingKnownJobs,0);assert.equal(report.complete,true);
 const journal=fs.readFileSync(path.join(dir,'exams/media/downloads.jsonl'),'utf8');assert.ok(!journal.includes('fixture-cookie'));
 const row=JSON.parse(journal.split('\n')[0]);fs.writeFileSync(path.join(root,row.file),'changed');assert.throws(()=>auditExamMedia({root,dir}),/byte\/hash/);
});
test('Tooich exam media: không đổi host, và dừng khi gia hạn không được',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exam-auth-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let calls=0;
 const client=new Client({dir,interval:0,cookie:'fixture',fetchImpl:async()=>{calls++;return new Response('{}',{status:401});}});
 client.renewSession=async()=>{const e=new Error('Need session device');e.status=400;throw e;};
 const transport=examFetch(client,dir);
 await assert.rejects(()=>transport.fetchImpl('https://other.test/api/media/toeic/test-1/part1/audio/1.mp3',{}),/ngoài nguồn/);assert.equal(calls,0);
 await assert.rejects(()=>transport.fetchImpl('https://tooich.com/api/media/toeic/test-1/part1/audio/1.mp3',{}),/Need session/);assert.equal(calls,1);
 await assert.rejects(()=>transport.fetchImpl('https://tooich.com/api/media/toeic/test-1/part1/audio/1.mp3',{}),/Need session/);assert.equal(calls,1);
});
