const{test}=require('node:test'),assert=require('node:assert/strict');
const{validateToeic,candidatesFromIndex}=require('../scripts/collect/toeic-corpus.cjs');
test('a TOEIC full paper requires all 200 real slots, all seven parts and listening/photo media',()=>{
 let n=0;const paper={parts:[6,25,39,30,30,16,54].map((count,i)=>({part:i+1,audioUrls:i<4?['https://fixture/audio.mp3']:[],imageUrls:i===0?['https://fixture/photo.jpg']:[],questions:Array.from({length:count},()=>({number:++n,prompt:'Fixture only',options:['A','B','C','D']}))}))};
 assert.deepEqual(validateToeic(paper),[]);paper.parts[6].questions.pop();assert.ok(validateToeic(paper).includes('questions-not-1-to-200'));
 paper.parts[0].imageUrls=[];assert.ok(validateToeic(paper).includes('missing-part1-images'));paper.parts[1].audioUrls=[];assert.ok(validateToeic(paper).includes('missing-listening-audio'));
});
test('discover only source-linked parts; never fabricate a missing part or count another host',()=>{
 const html='<a href="/toeic-test/practice-test-2/?part=1">1</a><a href="/toeic-test/practice-test-2/?part=2">2</a><a href="https://tooich.com/toeic-test/practice-test-2/?part=3">3</a>';
 const result=candidatesFromIndex(html);assert.equal(result.length,1);assert.equal(result[0].urls.length,2);
});
