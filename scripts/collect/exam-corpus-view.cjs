'use strict';
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.resolve(__dirname,'../..');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const style='body{max-width:1000px;margin:32px auto;padding:0 20px;font:17px/1.6 system-ui;color:#182334}pre{font:inherit;white-space:pre-wrap}img{max-width:100%}audio{display:block;width:100%;margin:16px 0}article{margin:32px 0;padding-top:16px;border-top:1px solid #ddd}details{padding:12px;background:#f2f4f7}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #aaa;padding:8px}';
function page(title,body){return'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+esc(title)+'</title><style>'+style+'</style>'+body;}
function sourceLink(value){try{const u=new URL(value);return u.protocol==='https:'?esc(u.href):'#';}catch{return'#';}}
function renderToeicPaper(paper){
 const asset=url=>{const a=paper.assets.find(a=>a.url===url);return a&&/^media\/[a-f0-9]{64}\.(?:mp3|png|jpg|gif|webp)$/.test(a.file)?'../'+a.file:null;};
 const audio=url=>asset(url)?'<audio controls preload="none" src="'+esc(asset(url))+'"></audio>':'';
 const recording=paper.listeningRecording?.url;
 const media=g=>(g.audioUrls||[]).filter(url=>url!==recording).map(audio).join('')+(g.imageUrls||[]).map(u=>asset(u)?'<img loading="lazy" src="'+esc(asset(u))+'" alt="Hình từ đề nguồn">':'').join('');
 const table=t=>'<table>'+t.map(r=>'<tr>'+r.map(c=>{const tag=c.header?'th':'td';return'<'+tag+' rowspan="'+Math.max(1,Math.min(100,Number(c.rowSpan)||1))+'" colspan="'+Math.max(1,Math.min(100,Number(c.colSpan)||1))+'">'+esc(c.text)+'</'+tag+'>';}).join('')+'</tr>').join('')+'</table>';
 const parts=paper.parts.map(p=>'<section><h2>Part '+p.part+'</h2>'+(p.groups||[{context:p.text||'',audioUrls:p.audioUrls,imageUrls:p.imageUrls,questions:p.questions}]).map(g=>'<article>'+media(g)+(g.context?'<pre>'+esc(g.context)+'</pre>':'')+((g.tables||[]).length?'<details><summary>Bảng biểu từ nguồn</summary>'+g.tables.map(table).join('')+'</details>':'')+g.questions.map(q=>'<div><h3>Câu '+q.number+'</h3><p>'+esc(q.prompt)+'</p><ul>'+q.options.map(o=>'<li>'+esc(o.label)+'. '+esc(o.text)+'</li>').join('')+'</ul>'+(q.answer?'<details><summary>Đáp án nguồn</summary>'+esc(q.answer)+'</details>':'')+'</div>').join('')+(g.transcript?'<details><summary>Transcript nguồn</summary><pre>'+esc(g.transcript)+'</pre></details>':'')+'</article>').join('')+'</section>').join('');
 const title=paper.title||paper.id;
 return page(title,'<p><a href="../index.html">Kho TOEIC</a></p><h1>'+esc(title)+'</h1><p>'+esc(paper.provider)+' · 200 câu · '+esc(paper.format)+'</p><p>Nguồn: '+paper.urls.map(u=>'<a href="'+sourceLink(u.url)+'">'+esc(new URL(u.url).hostname)+'</a>').join(' · ')+'</p>'+(paper.sourceAnswerSlots===0?'<p>Nguồn chưa cung cấp đáp án; đề này chưa có chấm tự động.</p>':'')+(recording?'<h2>Audio toàn bộ phần Nghe</h2>'+audio(recording):'')+parts);
}
function render({root=ROOT}={}){
 const dir=path.join(root,'data/exams/toeic'),catalog=read(path.join(dir,'catalog.json')),rows=catalog.papers.filter(p=>p.status==='complete');
 fs.mkdirSync(path.join(dir,'views'),{recursive:true});
 for(const row of rows){if(!/^papers\/[a-z0-9-]+\.json$/.test(row.file))throw Error('Unsafe paper path');const paper=read(path.join(dir,row.file));if(!/^[a-z0-9-]+$/.test(paper.id))throw Error('Unsafe paper ID');fs.writeFileSync(path.join(dir,'views',paper.id+'.html'),renderToeicPaper(paper));}
 const target=Number.isSafeInteger(catalog.target)&&catalog.target>0?catalog.target:80;
 fs.writeFileSync(path.join(dir,'index.html'),page('Kho TOEIC nguồn','<p><a href="../index.html">Kho IELTS</a></p><h1>TOEIC: '+rows.length+'/'+target+' đề đã tải</h1><p>Mỗi đề đủ 200 câu và bảy phần. Không có dữ liệu do AI tạo trong quá trình thu thập.</p><ol>'+rows.map(r=>'<li><a href="views/'+esc(r.id)+'.html">'+esc(r.title||r.id)+'</a> · '+esc(r.provider)+'</li>').join('')+'</ol>'));
 return{toeicViews:rows.length,path:'data/exams/toeic/index.html'};
}
module.exports={render,renderToeicPaper};
if(require.main===module)console.log(JSON.stringify(render()));
