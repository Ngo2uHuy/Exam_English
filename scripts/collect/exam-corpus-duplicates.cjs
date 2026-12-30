'use strict';
const crypto=require('node:crypto');
const normalize=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu,' ').trim();
function paperSignature(paper){
 const text=paper.parts.map(p=>p.passage||p.questionsText||p.text||(p.groups||[]).map(g=>[g.context,...g.questions.map(q=>[q.prompt,...q.options.map(o=>o.text)].join(' '))].join(' ')).join(' ')).join(' ');
 const words=normalize(text).split(' '),shingles=new Set();for(let i=0;i+7<words.length;i++)shingles.add(words.slice(i,i+8).join(' '));
 const answers=paper.answerGroups?paper.answerGroups.map(g=>({n:g.numbers,a:normalize(g.answer)})):paper.parts.flatMap(p=>p.questions.map(q=>({n:[q.number],a:normalize(q.answer)})));
 const toeicQuestions=paper.exam==='toeic'&&answers.length===200
  ? paper.parts.flatMap(p=>p.questions).sort((a,b)=>a.number-b.number).map(q=>{
    const options=q.options.map(o=>normalize(o.text));
    return {answer:q.answer, options:options.join('|'), text:[normalize(q.prompt),...options.sort()].join('|')};
  }) : [];
 const toeicQuestionText=new Set(toeicQuestions.map(q=>q.text).filter(s=>s.replaceAll('|','').length>20));
 return{shingles,answerKey:crypto.createHash('sha256').update(JSON.stringify(answers)).digest('hex'),toeicQuestions,toeicQuestionText};
}
function overlap(a,b){
 if(a.shingles.size<100||b.shingles.size<100)return 0;
 const[small,big]=a.shingles.size<b.shingles.size?[a.shingles,b.shingles]:[b.shingles,a.shingles];let common=0;for(const s of small)if(big.has(s))common++;return common/small.size;
}
function samePaper(a,b){
 const similarity=overlap(a,b);
 if(a.answerKey===b.answerKey&&similarity>=0.85)return true;
 // The same TOEIC paper can differ in whitespace, numbering or a few published keys.
 if(similarity<0.55||a.toeicQuestions?.length!==200||b.toeicQuestions?.length!==200)return false;
 let shared=0;
 for(const question of a.toeicQuestionText)if(b.toeicQuestionText.has(question))shared++;
 if(shared>=120)return true;
 if(similarity<0.80)return false;
 let keys=0,options=0;
 for(const [i,q] of a.toeicQuestions.entries()){
  const other=b.toeicQuestions[i];
  if(/^[A-D]$/.test(q.answer)&&q.answer===other.answer)keys++;
  if(q.options.replace(/\|/g,'').length>12&&q.options===other.options)options++;
 }
 return keys>=196&&options>=130;
}
module.exports={paperSignature,overlap,samePaper};
