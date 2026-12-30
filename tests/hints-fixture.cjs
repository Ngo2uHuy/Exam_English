// Test-only content: three tiny Part 5 items, the first two with a hint ladder.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

const item=(id,options,answer)=>({id,exam:'toeic',skill:'reading',section:'part5',level:1,title:id,
  questions:[{id:'q1',type:'mcq',prompt:'Fixture ------ sentence.',options,answer,explanation_vi:'Giải thích thử.',evidence:'',skill_tag:'word_form'}]});
const ladder=id=>({item:id,src:'human',status:'draft',questions:{q1:['Xác định từ loại cần điền.','Loại (B): sai từ loại.']}});

function hintContent(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'exam-english-hints-'));
  fs.writeFileSync(path.join(dir,'items.json'),JSON.stringify({items:[
    item('fx-1',['warm','warmth','warmly','warmer'],'C'),
    item('fx-2',['resignation','resign','resigned','resigning'],'A'),
    item('fx-3',['admit','permit','commit','submit'],'D')]}));
  fs.writeFileSync(path.join(dir,'hints.json'),JSON.stringify({hints:[ladder('fx-1'),ladder('fx-2')]}));
  return dir;
}
module.exports={hintContent};
