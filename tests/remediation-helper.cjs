// Public content indexed by item id, so tests know the right answers (private collections are never read).
const fs=require('node:fs');
const path=require('node:path');
const items=new Map();
(function walk(dir){
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    const file=path.join(dir,entry.name);
    if(entry.isDirectory()){if(!entry.name.includes('private')&&entry.name!=='assets')walk(file);}
    else if(file.endsWith('.json'))for(const item of JSON.parse(fs.readFileSync(file,'utf8').replace(/^﻿/,'')).items||[])items.set(item.id,item);
  }
})(path.resolve(__dirname,'..','content','toeic'));
const right=(itemId,questionId)=>[items.get(itemId).questions.find(q=>q.id===questionId).answer].flat()[0];
const wrong=(itemId,questionId)=>{const q=items.get(itemId).questions.find(x=>x.id===questionId),ok=[q.answer].flat();return (q.labels||['A','B','C','D']).find(l=>!ok.includes(l));};
module.exports={items,right,wrong};
