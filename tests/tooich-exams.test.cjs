const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const{Client}=require('../scripts/collect/tooich.cjs');const{ExamReader,collectExams}=require('../scripts/collect/tooich-exams.cjs');
const{auditExams,mediaAliases}=require('../scripts/collect/tooich-exams-audit.cjs');
const item=p=>({itemToken:'ephemeral-'+p,position:p,totalPositions:3,kind:'question',content:{partKey:'part1',item:{id:p,options:{A:'Yes',B:'No'}}},availableActions:['navigate','answer','complete']});
test('Tooich exams: nhận alias media cùng đề như frontend, không mở rộng sang đề khác',()=>{
 const aliases=mediaAliases('de-minh-hoa-2018-test-1');assert.ok(aliases.has('2018-test-01'));assert.ok(aliases.has('de-minh-hoa-2018-test-01'));assert.ok(!aliases.has('2018-test-02'));
});
test('Tooich exams: chỉ mở/đọc, checkpoint không chứa itemToken; APP_REQUIRED được bỏ qua',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exams-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const calls=[];
 const client=new Client({dir,interval:0,cookie:'fixture',fetchImpl:async(url,options={})=>{calls.push({url,method:options.method,body:options.body});
  if(url.endsWith('/api/tests'))return new Response(JSON.stringify({tests:[{testId:'test-1'},{testId:'test-2'}]}));
  if(url.endsWith('/navigate')){const body=JSON.parse(options.body);return body.targetPosition===2?new Response(JSON.stringify({code:'APP_REQUIRED'}),{status:403}):new Response(JSON.stringify(item(body.targetPosition)));}
  if(JSON.parse(options.body).testId==='test-2')return new Response(JSON.stringify({code:'APP_REQUIRED'}),{status:403});
  return new Response(JSON.stringify({session:{id:'session-1',testId:'test-1'},item:item(1)}),{status:201});
 }});
 const state=await collectExams(client,{dir,onProgress(){}});assert.ok(state.finished_at);assert.equal(Object.keys(state.tests['test-1'].positions).length,2);assert.deepEqual(state.tests['test-1'].skippedPositions,[2]);assert.equal(state.tests['test-2'].skipCode,'APP_REQUIRED');
 assert.ok(calls.every(c=>!c.url.endsWith('/answers')&&!c.url.endsWith('/complete')));
 const archived=fs.readFileSync(path.join(dir,'exams/items/test-1/0001.json'),'utf8');assert.ok(!archived.includes('ephemeral-1'));assert.ok(!fs.readFileSync(path.join(dir,'exams/run.json'),'utf8').includes('ephemeral-1'));
 const reader=new ExamReader(client,{dir});await assert.rejects(()=>reader.request('POST','/api/learning/toeic/sessions/session-1/answers',{}),/chỉ được/);
 assert.equal(new ExamReader(client,{dir}).deviceId,reader.deviceId);assert.throws(()=>new ExamReader(client,{dir,deviceId:'device-another-client-identity'}),/Không tự đổi/);
 const audited=auditExams({dir});assert.equal(audited.accessibleScopeComplete,true);assert.equal(audited.complete,false);assert.equal(audited.appExcludedPositions,1);
 const target=path.join(dir,'exams/items/test-1/0001.json'),changed=JSON.parse(fs.readFileSync(target));changed.content.item.id=999;fs.writeFileSync(target,JSON.stringify(changed));assert.throws(()=>auditExams({dir}),/lệch checkpoint/);
});
test('Tooich exams: catalog mới không được tính hoàn tất từ checkpoint cũ',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exams-catalog-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let catalog=[{testId:'test-1'}];
 const client=new Client({dir,interval:0,fetchImpl:async(url,options)=>{const payload=JSON.parse(options.body);return new Response(JSON.stringify({session:{id:'session-'+payload.testId,testId:payload.testId},item:{...item(1),totalPositions:1}}));}});
 client.get=async()=>({tests:catalog});assert.ok((await collectExams(client,{dir,onProgress(){}})).finished_at);
 catalog=[...catalog,{testId:'test-2'}];const pending=await collectExams(client,{dir,maxTests:0,onProgress(){}});assert.equal(pending.catalog.length,2);assert.equal(pending.finished_at,undefined);
 assert.ok((await collectExams(client,{dir,onProgress(){}})).tests['test-2'].finished_at);
});
test('Tooich exams: learningPaused đợi đúng hạn và giảm nhịp, không đổi client',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exams-pause-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let clock=0,calls=0;
 const client=new Client({dir,interval:0,now:()=>clock,sleepImpl:async ms=>{clock+=ms;},fetchImpl:async(url,options)=>{
  calls++;assert.equal(options.headers['x-tooich-client'],'web');
  if(calls===1)return new Response(JSON.stringify({learningPaused:true,retryAfterSeconds:70}),{status:403});
  assert.ok(clock>=70000);return new Response('{"ok":true}');
 }});
 const reader=new ExamReader(client,{dir});assert.deepEqual(await reader.request('GET','/api/learning/toeic/sessions/session-1'),{ok:true});assert.equal(calls,2);assert.ok(client.interval>=5000);
});
test('Tooich exams: không gia hạn đè lên cookie mới đã được cấp khi request cũ đang chạy',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exams-cookie-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let calls=0;
 const client=new Client({dir,interval:0,cookie:'old-fixture',fetchImpl:async(url,options)=>{calls++;if(calls===1){client.cookie='new-fixture';return new Response('{}',{status:401});}assert.equal(options.headers.cookie,'new-fixture');return new Response('{"ok":true}');}});
 client.renewSession=async used=>{assert.equal(used,'old-fixture');assert.notEqual(used,client.cookie);};
 assert.deepEqual(await new ExamReader(client,{dir}).request('GET','/api/learning/toeic/sessions/session-1'),{ok:true});assert.equal(calls,2);
});
test('Tooich exams: đổi tài khoản mở phiên riêng, giữ nội dung/nguồn cũ và resume phần thiếu',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exams-account-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const first=new Client({dir,interval:0,fetchImpl:async url=>url.endsWith('/navigate')?new Response('{"code":"DENIED"}',{status:403}):new Response(JSON.stringify({session:{id:'session-old',testId:'test-1'},item:item(1)}))});
 first.get=async()=>({tests:[{testId:'test-1'}]});
 await assert.rejects(()=>collectExams(first,{dir,accountKey:'a'.repeat(64),onProgress(){}}),/403/);
 const file=path.join(dir,'exams/items/test-1/0001.json'),original=fs.readFileSync(file,'utf8'),device=JSON.parse(fs.readFileSync(path.join(dir,'exams/device.json'))).deviceId;
 const calls=[],second=new Client({dir,interval:0,fetchImpl:async(url,options)=>{
  calls.push(url);assert.equal(options.headers['X-Tooich-Device-Id'],device);assert.ok(!url.includes('session-old'));
  if(url.endsWith('/navigate'))return new Response(JSON.stringify(item(JSON.parse(options.body).targetPosition)));
  return new Response(JSON.stringify({session:{id:'session-new',testId:'test-1'},item:item(1)}));
 }});second.get=first.get;
 const state=await collectExams(second,{dir,accountKey:'b'.repeat(64),onProgress(){}});
 assert.ok(state.finished_at);assert.equal(fs.readFileSync(file,'utf8'),original);assert.equal(calls.length,3);
 assert.equal(state.tests['test-1'].positions[1].sourceSessionId,'session-old');
 assert.equal(state.tests['test-1'].positions[2].sourceSessionId,'session-new');assert.equal(auditExams({dir}).complete,true);
});
test('Tooich exams: resume cùng tài khoản dùng POST resume, không coi GET summary là item',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-exams-resume-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const first=new Client({dir,interval:0,fetchImpl:async url=>url.endsWith('/navigate')?new Response('{"code":"DENIED"}',{status:403}):new Response(JSON.stringify({session:{id:'session-1',testId:'test-1'},item:item(1)}))});
 first.get=async()=>({tests:[{testId:'test-1'}]});
 await assert.rejects(()=>collectExams(first,{dir,accountKey:'a'.repeat(64),onProgress(){}}),/403/);
 const old=fs.readFileSync(path.join(dir,'exams/items/test-1/0001.json'),'utf8'),calls=[];
 const denied=new Client({dir,interval:0,fetchImpl:async(url,options)=>{
  assert.equal(options.method,'GET');return new Response('{"id":"session-1","testId":"another-test","canResume":true}');
 }});denied.get=first.get;
 await assert.rejects(()=>collectExams(denied,{dir,accountKey:'a'.repeat(64),onProgress(){}}),/không khớp checkpoint/);
 const second=new Client({dir,interval:0,fetchImpl:async(url,options)=>{
  calls.push(url);
  if(options.method==='GET')return new Response('{"id":"session-1","testId":"test-1","canResume":true}');
  assert.equal(options.method,'POST');
  if(url.endsWith('/resume')){assert.deepEqual(JSON.parse(options.body),{});return new Response(JSON.stringify(item(1)));}
  assert.ok(url.endsWith('/navigate'));return new Response(JSON.stringify(item(JSON.parse(options.body).targetPosition)));
 }});second.get=first.get;
 const state=await collectExams(second,{dir,accountKey:'a'.repeat(64),onProgress(){}});
 assert.ok(state.finished_at);assert.equal(calls[0],'https://tooich.com/api/learning/toeic/sessions/session-1');assert.equal(calls[1],calls[0]+'/resume');assert.equal(calls.length,4);
 assert.equal(fs.readFileSync(path.join(dir,'exams/items/test-1/0001.json'),'utf8'),old);assert.equal(auditExams({dir}).complete,true);
});
