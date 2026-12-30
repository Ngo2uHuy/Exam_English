const{test}=require('node:test'),assert=require('node:assert/strict');
const{parseSource,mediaURL,openDom}=require('../scripts/collect/mango-toeic.cjs');
test('parse only the source JSON assignment without evaluating JavaScript',()=>{
 const src='window.ETSDATA=window.ETSDATA||{};window.ETSDATA[1]={"lc":null,"rc":{}};';assert.deepEqual(parseSource(src,1),{lc:null,rc:{}});assert.throws(()=>parseSource(src,2));assert.throws(()=>parseSource(src+'globalThis.compromised=true;',1));assert.throws(()=>parseSource(src.replace('null','(()=>{})()'),1));
});
test('only inspected plain media for the same test is accepted',()=>{
 const files=new Set(['audio/t1/a.mp3','img/t1/q1.jpg','audio/t2/a.mp3','audio/t1/a.enc']);assert.match(mediaURL('a.mp3',1,'speech',files),/audio\/t1\/a.mp3$/);assert.throws(()=>mediaURL('../t2/a.mp3',1,'speech',files));assert.throws(()=>mediaURL('audio/t2/a.mp3',1,'speech',files));assert.throws(()=>mediaURL('a.enc',1,'speech',files));
});
test('extract source tables and question text while keeping source HTML inert',async()=>{
 const dom=await openDom();try{const q={n:1,q:'<b>Original?</b><script>throw Error("executed")</script>',opts:['A','B','C'],ans:'C'},data={lc:{p1:[q],p2:[],p3:[],p4:[]},rc:{p5:[],p6:[{head:'Source passage',passage:'<table><tr><td>Original cell</td></tr></table>',qs:[{...q,n:131}]}],p7:[]}};const parts=await dom.convert(data,1);assert.equal(parts[0].questions[0].prompt,'Original?');assert.equal(parts[5].groups[0].tables[0][0][0].text,'Original cell');assert.equal(parts[5].questions[0].answer,'C');}finally{await dom.close();}
});
test('an empty img src is not a required external asset',async()=>{const dom=await openDom();try{const groups=await dom.cleanGroups([{sourceHTML:'<p>Original passage</p><img src="">',questions:[]}]);assert.deepEqual(groups[0].embeddedImages,[]);assert.equal(groups[0].context,'Original passage');}finally{await dom.close();}});
