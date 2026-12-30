// Builds content/hints/en.json from hand-written lines in scripts/hints/data/*.txt (E8):
// `@item-id`, then `question|distractor|level 1: where to look|why the distractor is out`.
// Level 3 is the question's own explanation_vi.
// `node scripts/hints/build_hints.cjs [--check]`
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..','..');
const out=path.join(root,'content','hints','en.json');

const items=new Map();
for(const dir of ['content/toeic/reading','content/ielts/reading'])
  for(const file of fs.readdirSync(path.join(root,dir)).filter(f=>f.endsWith('.json')))
    for(const item of JSON.parse(fs.readFileSync(path.join(root,dir,file),'utf8')).items||[])items.set(item.id,item);

const fixed={tfng:['TRUE','FALSE','NOT GIVEN'],ynng:['YES','NO','NOT GIVEN']};
// "Loại X": X is an option label when the question has options, otherwise the tempting wrong word itself.
function eliminate(question,distractor){
  const answers=[].concat(question.answer);
  if(answers.includes(distractor))throw new Error('distractor is the key');
  if(fixed[question.type])return fixed[question.type].includes(distractor)?`Loại ${distractor}`:null;
  if(!question.options?.length)return `Loại “${distractor}”`;
  const labels=question.option_labels||question.options.map((_,i)=>String.fromCharCode(65+i));
  const index=labels.indexOf(distractor);
  return index<0?null:`Loại (${distractor}) “${question.options[index].replace(/[.;]$/,'')}”`;
}

const hints=new Map();
const data=path.join(__dirname,'data');
for(const file of fs.existsSync(data)?fs.readdirSync(data).filter(f=>f.endsWith('.txt')).sort():[]){
  let item;
  for(const line of fs.readFileSync(path.join(data,file),'utf8').split(/\r?\n/)){
    if(!line||line.startsWith('#'))continue;
    if(line.startsWith('@')){
      item=items.get(line.slice(1));
      if(!item)throw new Error(`${file}: unknown item ${line}`);
      if(hints.has(item.id))throw new Error(`${file}: ${item.id} listed twice`);
      hints.set(item.id,{item:item.id,src:'ai',status:'draft',questions:{}});
      continue;
    }
    const [qid,distractor,first,reason]=line.split('|');
    const where=`${file}: ${item?.id}/${qid}`;
    const question=item?.questions.find(q=>q.id===qid);
    if(!question||!reason)throw new Error(`${where}: bad line`);
    const lead=eliminate(question,distractor);
    if(!lead)throw new Error(`${where}: unknown distractor ${distractor}`);
    hints.get(item.id).questions[qid]=[first,`${lead}: ${reason}`];
  }
}
const text=JSON.stringify({hints:[...hints.values()]},null,1)+'\n';
const count=[...hints.values()].reduce((n,h)=>n+Object.keys(h.questions).length,0);
// No authored lines yet: nothing to write, and nothing may be left over.
if(!hints.size){
  if(fs.existsSync(out)){console.error('content/hints/en.json has no source in scripts/hints/data');process.exit(1);}
}else if(process.argv.includes('--check')){
  const current=fs.existsSync(out)?fs.readFileSync(out,'utf8').replace(/\r\n/g,'\n'):'';
  if(current!==text){console.error('content/hints/en.json is out of date: run node scripts/hints/build_hints.cjs');process.exit(1);}
}else{fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,text);}
console.log(`${count} questions with hints, ${hints.size} items`);
