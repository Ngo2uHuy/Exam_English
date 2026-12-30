const{test}=require('node:test'),assert=require('node:assert/strict');
const{trustedURL,upCandidates,paperFingerprint}=require('../scripts/collect/exam-corpus.cjs');
const{openDom,coverage,validatePaper}=require('../scripts/collect/exam-corpus-dom.cjs');
const{paperSignature,samePaper}=require('../scripts/collect/exam-corpus-duplicates.cjs');
test('detect renamed near duplicates without confusing shared passages with different answer keys',()=>{
 const passage=Array.from({length:200},(_,i)=>'word'+i).join(' '),paper={parts:[{passage}],answerGroups:[{numbers:[1],answer:'A'}]};
 const original=paperSignature(paper),renamed=paperSignature({...paper,title:'New title',parts:[{passage:passage+' minor editorial change'}]});
 assert.equal(samePaper(original,renamed),true);
 assert.equal(samePaper(original,paperSignature({...paper,answerGroups:[{numbers:[1],answer:'B'}]})),false);
});
test('exclude Tooich and unapproved media; do not build full papers from incomplete section links',()=>{
 assert.throws(()=>trustedURL('https://tooich.com/api/tests'),/Unapproved|excluded/);
 assert.throws(()=>trustedURL('https://user:secret@ielts-up.com/a'),/Unapproved/);
 assert.throws(()=>trustedURL('https://youtube.com/a.mp3'),/Unapproved/);
 const first='<a href="/reading/academic-reading-sample-1.1.html">1</a>',second='<a href="/reading/academic-reading-sample-1.2.html">2</a>',third='<a href="/reading/academic-reading-sample-1.3.html">3</a>';
 assert.equal(upCandidates(first+second,'reading').length,0);
 assert.equal(upCandidates(first+second+third+first,'reading')[0].urls.length,3);
});
test('only 40 question slots, complete source answers and every section qualify',()=>{
 const paper={skill:'reading',parts:Array.from({length:3},()=>({passage:'Reading text '.repeat(100),questionsText:'Question content '.repeat(10)})),questionNumbers:Array.from({length:40},(_,i)=>i+1),answerGroups:Array.from({length:40},(_,i)=>({numbers:[i+1],answer:'A'})),audioUrls:[]};
 assert.deepEqual(validatePaper(paper),[]);paper.questionNumbers.pop();assert.ok(validatePaper(paper).includes('questions-not-1-to-40'));
 paper.questionNumbers.push(40);paper.answerGroups.pop();assert.ok(validatePaper(paper).includes('source-answers-not-1-to-40'));
 paper.parts.pop();assert.ok(validatePaper(paper).includes('missing-sections'));
 const one={parts:[{passage:'A sentence.',questionsText:'One question?'}]},two={parts:[{passage:'a sentence!',questionsText:'ONE QUESTION.'}]};assert.equal(paperFingerprint(one),paperFingerprint(two));
});
test('parse grouped source answer ranges, refuse conflicting desktop/mobile keys; never run source scripts',async()=>{
 const dom=await openDom();try{
  const body='<div class="passage-content">Passage</div><div class="tab-section-question-reading"><h3>Questions 18-22</h3></div><li class="list-answer-item compound-sentence"><span class="number">18<em></em>22</span><span class="sys-answer">A,B,C,F,G</span></li>';
  const parsed=await dom.parse('iot',body+'<script>document.body.innerHTML="altered"</script>','https://ieltsonlinetests.com/sample','reading');
  assert.deepEqual(coverage(parsed.answerGroups),[18,19,20,21,22]);assert.deepEqual(parsed.questionNumbers,[18,19,20,21,22]);
  await assert.rejects(dom.parse('iot',body+'<li class="list-answer-item compound-sentence"><span class="number">18<em></em>22</span><span class="sys-answer">D,E</span></li>','https://ieltsonlinetests.com/sample','reading'),/Conflicting/);
  await assert.rejects(dom.parse('iot','<li class="list-answer-item"><span class="number">1</span><span class="sys-answer">A</span></li>','https://ieltsonlinetests.com/key-only','reading'),/sections/);
 }finally{await dom.close();}
});
