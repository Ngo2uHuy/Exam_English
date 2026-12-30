const{test}=require('node:test'),assert=require('node:assert/strict');
const{sourceURL,convert}=require('../scripts/collect/github-toeic.cjs'),{validateStudyPaper}=require('../scripts/collect/study4-corpus-dom.cjs');
test('repository downloads stay on the pinned revision and approved source files',()=>{
 assert.match(sourceURL('web/media/clips/test1/q001.mp3'),/raw\.githubusercontent\.com\/GrittingLeo\/toeic-four-tests\/[a-f0-9]{40}\//);
 for(const p of ['https://evil.example/a.mp3','web/images/../../secret.png','web/images/a.webp?token=secret','web/data/test1.json/other','web/media/clips/test5/q001.mp3'])assert.throws(()=>sourceURL(p));
});
test('preserve source keys and shared groups, refuse an incomplete exam instead of filling missing questions',()=>{
 const data={test:1,title:'Source test',sourceTitle:'Source book',questions:[{id:'q1',number:1,part:1,groupId:'g1',stem:'',options:[{key:'A',text:'First'},{key:'B',text:'Second'},{key:'C',text:'Third'}],answer:'B'}],groups:[{id:'g1',start:1,end:1,text:'',images:[{src:'images/p001.webp',box:[1,2,3,4]}]}]};
 const paper=convert(data,{groups:{1:{src:'media/clips/test1/q001.mp3'}}});assert.equal(paper.parts[0].questions[0].answer,'B');assert.equal(paper.parts[0].groups[0].audioUrls.length,1);assert.deepEqual(paper.parts[0].groups[0].imageRegions[0].box,[1,2,3,4]);assert.ok(validateStudyPaper(paper).includes('questions-not-1-to-200'));
 assert.throws(()=>convert({...data,groups:[]},{groups:{}}),/Missing source group/);assert.throws(()=>convert({...data,questions:[data.questions[0],data.questions[0]]},{groups:{}}),/Duplicate source IDs/);
});
