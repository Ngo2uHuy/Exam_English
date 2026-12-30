'use strict';
async function openStudyDom(){
 const{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
 const browser=await chromium.launch({headless:true}),context=await browser.newContext({javaScriptEnabled:false});await context.route('**/*',r=>r.abort());
 async function parse(html,url,mode,parts=[]){const page=await context.newPage();try{
  await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''),{waitUntil:'domcontentloaded'});
  return await page.evaluate(({url,mode,parts})=>{
   const flat=s=>(s||'').normalize('NFC').replace(/\s+/g,' ').trim(),abs=s=>new URL(s,url).href;
   const text=element=>{const c=element.cloneNode(true);c.querySelectorAll('script,style,button,input,textarea,select,iframe,form,nav,ins').forEach(e=>e.remove());c.querySelectorAll('p,div,li,h1,h2,h3,h4,br,tr').forEach(e=>e.append(document.createTextNode('\n')));return c.textContent.replace(/[^\S\n]+/g,' ').replace(/\n\s*\n/g,'\n\n').trim();};
   if(mode==='overview'){
    const form=[...document.forms].find(f=>/\/tests\/\d+\/practice\/$/.test(new URL(f.getAttribute('action')||'',url).pathname));
    if(!form||form.method.toLowerCase()!=='get')throw Error('Normal GET practice form unavailable');
    const selected=[...form.querySelectorAll('input[name="part"]')].map(e=>{const label=flat(e.labels?.[0]?.textContent||e.parentElement.textContent),match=label.match(/Part\s*([1-7])/i);if(!match||!/^\d+$/.test(e.value))throw Error('Source part label/id missing');return{id:e.value,part:Number(match[1]),label};});
    const solution=[...document.querySelectorAll('a[href]')].map(a=>abs(a.getAttribute('href'))).find(u=>u.startsWith(url)&&u.endsWith('/solutions/')&&!u.includes('/parts/'));
    if(!solution)throw Error('Source solution link missing');
    const practice=new URL(form.getAttribute('action'),url);selected.forEach(p=>practice.searchParams.append('part',p.id));
    return{title:flat(document.querySelector('h1')?.textContent||document.title),parts:selected,practiceUrl:practice.href,solutionUrl:solution};
   }
   if(mode==='keys'){
    return [...document.querySelectorAll('.question-wrapper[data-qid]')].map(q=>{const value=flat(q.querySelector('.question-content .text-success')?.textContent),answer=value.match(/Đáp\s*án\s*đúng\s*:\s*([A-D])\s*$/i)?.[1]?.toUpperCase();return{sourceId:q.getAttribute('data-qid'),number:Number(flat(q.querySelector('.question-number strong')?.textContent)),answer:answer||null};});
   }
   if(mode!=='paper')throw Error('Unknown parse mode');
   const nodes=[...document.querySelectorAll('.test-questions-wrapper')];
   return nodes.map(root=>{
    const partId=root.parentElement.id.match(/partcontent-(\d+)/)?.[1],definition=parts.find(p=>p.id===partId);if(!definition)throw Error('Practice part not in source form');
    const roots=[...new Set([...root.querySelectorAll('.question-wrapper[data-qid]')].map(q=>q.closest('.question-group-wrapper')||q.closest('.question-item-wrapper')||q.parentElement))];
    const groups=roots.map(g=>{
     const audios=[...new Set([...g.querySelectorAll('audio[src],source[src]')].map(e=>abs(e.getAttribute('src'))))];
     const images=[...new Set([...g.querySelectorAll('img[src]')].map(e=>abs(e.getAttribute('src'))))];
     const shared=g.cloneNode(true);shared.querySelectorAll('.question-wrapper').forEach(e=>e.remove());
     const transcript=[...shared.querySelectorAll('.context-transcript')].map(text).join('\n\n');shared.querySelectorAll('.context-transcript').forEach(e=>e.remove());
     const qs=[...g.querySelectorAll('.question-wrapper[data-qid]')].map(q=>({sourceId:q.getAttribute('data-qid'),number:Number(flat(q.querySelector('.question-number strong')?.textContent)),
      prompt:flat(q.querySelector('.question-text')?.textContent),options:[...q.querySelectorAll('input[type="radio"]')].map(e=>({label:e.value,text:flat(e.labels?.[0]?.textContent||e.parentElement.textContent)}))}));
     const tables=[...shared.querySelectorAll('table')].map(t=>[...t.rows].map(r=>[...r.cells].map(c=>({text:flat(c.textContent),rowSpan:c.rowSpan,colSpan:c.colSpan,header:c.tagName==='TH'}))));
     return{context:text(shared),tables,transcript,audioUrls:audios,imageUrls:images,questions:qs};
    });
    return{part:definition.part,sourcePartId:partId,groups,questions:groups.flatMap(g=>g.questions),audioUrls:[...new Set(groups.flatMap(g=>g.audioUrls))],imageUrls:[...new Set(groups.flatMap(g=>g.imageUrls))]};
   });
  },{url,mode,parts});
 }finally{await page.close();}}
 return{parse,close:()=>browser.close()};
}
function validateStudyPaper(paper){
 const errors=[],questions=paper.parts.flatMap(p=>p.questions),numbers=questions.map(q=>q.number);
 if(paper.parts.length!==7||paper.parts.map(p=>p.part).sort((a,b)=>a-b).join(',')!=='1,2,3,4,5,6,7')errors.push('missing-parts');
 if(numbers.length!==200||[...new Set(numbers)].sort((a,b)=>a-b).some((n,i)=>n!==i+1)||new Set(numbers).size!==200)errors.push('questions-not-1-to-200');
 if(new Set(questions.map(q=>q.sourceId)).size!==200)errors.push('duplicate-source-question-ids');
 for(const p of paper.parts)for(const g of p.groups){
  if(p.part<=4&&!g.audioUrls.length)errors.push('listening-group-missing-audio');
  if(p.part===1&&!g.imageUrls.length)errors.push('photo-group-missing-image');
  if(p.part>=6&&g.context.length<30&&!g.imageUrls.length)errors.push('reading-group-missing-passage');
  for(const q of g.questions){if(q.options.length<3||q.options.length>4||q.options.some(o=>!/^[A-D]$/.test(o.label)))errors.push('invalid-options');if([3,4,5,7].includes(p.part)&&q.prompt.length<3)errors.push('question-text-missing');if(!q.answer||!q.options.some(o=>o.label===q.answer))errors.push('source-key-missing-or-invalid');}
 }
 return[...new Set(errors)];
}
module.exports={openStudyDom,validateStudyPaper};
