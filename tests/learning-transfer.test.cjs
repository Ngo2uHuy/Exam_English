const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8');
const start=source.indexOf('function nextTransferTask('),end=source.indexOf('\nfunction addTransferPractice(',start);
const select=vm.runInNewContext(source.slice(start,end)+'\nnextTransferTask');
const current={id:'current',exam:'ielts',skill:'writing',section:'task2',topic:'Work'};
const candidate=(id,extra={})=>({...current,id,topic:'Travel',...extra});
test('transfer: đề khác cùng dạng, chưa làm và khác chủ đề được ưu tiên; không mutate catalog',()=>{
 const tasks=[candidate('seen'),candidate('other-section',{section:'task1'}),candidate('new-same-topic',{topic:'Work'}),candidate('new-topic')];
 const ids=tasks.map(t=>t.id);const history=[{task_id:'seen',exam:'ielts',skill:'writing'}];
 assert.equal(select(tasks,current,history).id,'new-topic');assert.deepEqual(tasks.map(t=>t.id),ids);
});
test('transfer: không lẫn exam/skill, bài chung, foundation hoặc đề vừa sửa',()=>{
 const tasks=[current,candidate('other-exam',{exam:'toeic'}),candidate('other-skill',{skill:'speaking'}),candidate('shared',{shared:true}),candidate('foundation',{foundation:true}),candidate('pronunciation-test')];
 assert.equal(select(tasks,current,[]),null);
 assert.equal(select([candidate('valid')],current,[{task_id:'valid',exam:'toeic',skill:'writing'}]).id,'valid');
});
