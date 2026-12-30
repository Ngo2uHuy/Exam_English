const{test}=require('node:test'),assert=require('node:assert/strict');
const{SourceClient,sourceURL,mediaURL}=require('../scripts/collect/study4-corpus.cjs');
const{openStudyDom,validateStudyPaper}=require('../scripts/collect/study4-corpus-dom.cjs');
const{renderToeicPaper}=require('../scripts/collect/exam-corpus-view.cjs');
test('offline pages escape source markup and only embed validated local media',()=>{
 const paper={id:'fixture',title:'<script>alert(1)</script>',provider:'fixture',urls:[{url:'https://study4.com/tests/1/'}],assets:[{url:'https://study4.com/media/a.jpg',file:'../../outside.jpg'}],parts:[{part:1,groups:[{context:'<img src=x onerror=alert(1)>',imageUrls:['https://study4.com/media/a.jpg'],questions:[{number:1,prompt:'<b>Source</b>',options:[{label:'A',text:'<iframe>'}],answer:'A'}]}]}]};
 const html=renderToeicPaper(paper);assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('&lt;iframe&gt;'));assert.ok(!html.includes('<script>'));assert.ok(!html.includes('src="https://'));assert.ok(!html.includes('../../outside'));
});
test('only reading URLs and owned media; no login/submit/comment replay or foreign hosts',()=>{
 assert.equal(sourceURL('https://study4.com/tests/1/practice/?part=2').hostname,'study4.com');
 for(const u of ['https://study4.com/tests/1/start/','https://study4.com/tests/1/submit/','https://study4.com/tests/1/comment/','https://evil.example/tests/1/'])assert.throws(()=>sourceURL(u));
 assert.equal(mediaURL('https://s4-media1.study4.com/media/q.mp3').hostname,'s4-media1.study4.com');
 assert.throws(()=>mediaURL('https://evil.example/media/q.mp3'));assert.throws(()=>mediaURL('https://study4.com/media/x.jpg?sessionid=secret'));
 assert.throws(()=>new SourceClient('csrftoken=fixture','fixture'),/sessionid/);
 const client=new SourceClient('sessionid=fixture; csrftoken=fixture; analytics_id=do-not-send','fixture');assert.ok(!client.cookie.includes('analytics_id'));client.clear();assert.equal(client.cookie,'');
});
test('extract only source questions, join keys by source ID/number, omit account chrome and form secrets',async()=>{
 const dom=await openStudyDom();try{
  const html='<nav>PRIVATE_ACCOUNT_SENTINEL</nav><form><input name="csrfmiddlewaretoken" value="PRIVATE_TOKEN_SENTINEL"></form><div id="partcontent-12"><div class="test-questions-wrapper"><div class="question-item-wrapper"><div class="context-wrapper"><audio><source src="https://s4-media1.study4.com/media/a.mp3"></audio><img src="/media/photo.jpg"></div><div class="question-wrapper" data-qid="99"><div class="question-number"><strong>1</strong></div><div class="question-content"><label><input type="radio" name="question-99" value="A">A. First</label><label><input type="radio" name="question-99" value="B">B. Second</label><label><input type="radio" name="question-99" value="C">C. Third</label><label><input type="radio" name="question-99" value="D">D. Fourth</label></div></div></div></div></div>';
  const parts=await dom.parse(html,'https://study4.com/tests/1/practice/?part=12','paper',[{id:'12',part:1}]);
  assert.equal(parts[0].questions[0].sourceId,'99');assert.equal(parts[0].questions[0].options.length,4);assert.equal(parts[0].audioUrls.length,1);
  assert.ok(!JSON.stringify(parts).includes('PRIVATE_'));assert.ok(validateStudyPaper({parts}).includes('questions-not-1-to-200'));
  const keys=await dom.parse('<div class="question-wrapper" data-qid="99"><div class="question-number"><strong>1</strong></div><div class="question-content"><div class="text-success">Đáp án đúng:A</div></div></div>','https://study4.com/tests/1/test/solutions/','keys');
  assert.deepEqual(keys,[{sourceId:'99',number:1,answer:'A'}]);
 }finally{await dom.close();}
});
