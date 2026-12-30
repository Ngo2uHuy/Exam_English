const{test}=require('node:test'),assert=require('node:assert/strict');
const{assetURL,sourceURL,lessonURL,normalizeLessons}=require('../scripts/collect/learnstreaks-corpus.cjs');
test('source reader is limited to course material and same-origin assets',()=>{
 assert.equal(assetURL('12345678-1234-1234-1234-123456789abc'),'https://learnstreaks.com/api/learnstreaks/assets/12345678-1234-1234-1234-123456789abc');
 for(const u of ['https://other.example/api/learnstreaks/items/courses','https://learnstreaks.com/api/learnstreaks/items/users','https://learnstreaks.com/api/learnstreaks/auth/login'])assert.throws(()=>sourceURL(u));assert.throws(()=>assetURL('../private'));
 const u=new URL(lessonURL('test-course'));assert.ok(u.searchParams.get('fields').includes('correct_answer'));assert.deepEqual(JSON.parse(u.searchParams.get('filter'))._and,[{course_id:{slug:{_eq:'test-course'}}},{status:{_eq:'published'}}]);
});
test('use an explicit question number from the source title when metadata omits it',()=>{
 const q={id:131,title:'Test 3 Part 6 Q131',sort:131,options:[{value:'A',text:'First'},{value:'B',text:'Second'},{value:'C',text:'Third',is_correct:true}],correct_answer:'C',metadata:{part:6}},rows=[{id:5,slug:'source-part-6-text-completion',questions:[{questions_id:q}]}];const p=normalizeLessons(rows);assert.equal(p[0].questions[0].number,131);assert.equal(p[0].questions[0].sourceMetadata.numberField,'title');q.sort=132;assert.throws(()=>normalizeLessons(rows),/Conflicting source title/);
});
test('deduplicate leaf questions linked both directly and through a shared source passage',()=>{
 const parent={id:1,question_text:'Source passage',media_file:'12345678-1234-1234-1234-123456789abc',metadata:{part:3}},q=n=>({id:n,question_text:'Original question?',metadata:{part:3,question_number:n},options:[{value:'A',text:'First',is_correct:true},{value:'B',text:'Second'},{value:'C',text:'Third'}],correct_answer:'A'}),children=[q(32),q(33)];
 const rows=[{id:8,slug:'source-part-3-conversations',questions:[{questions_id:{...parent,childs_question:children}},...children.map(c=>({questions_id:{...c,parent_question:parent}}))]}],parts=normalizeLessons(rows);assert.equal(parts[0].groups.length,1);assert.deepEqual(parts[0].questions.map(q=>q.number),[32,33]);assert.equal(parts[0].groups[0].audioUrls.length,1);
 const bad=structuredClone(rows);bad[0].questions[0].questions_id.childs_question[0].correct_answer='B';bad[0].questions=bad[0].questions.slice(0,1);assert.throws(()=>normalizeLessons(bad),/Conflicting source answer/);
 const missing=structuredClone(rows);delete missing[0].questions[0].questions_id.childs_question[0].metadata.question_number;missing[0].questions=missing[0].questions.slice(0,1);assert.throws(()=>normalizeLessons(missing),/Source question number/);
});
