// Deterministic IELTS Task 1 figures. Reads the authored task data and renders SVG with Chromium.
// Usage: node scripts/assets_charts.cjs (set PLAYWRIGHT_MODULE if needed).
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || path.join(process.env.TEMP,'exam-english-verification','node_modules','playwright-core'));
const tasks=JSON.parse(fs.readFileSync(path.join(__dirname,'..','content','ielts','writing','task1.json'),'utf8')).tasks;
const out=path.join(__dirname,'..','content','assets');
fs.mkdirSync(out,{recursive:true});
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const txt=(x,y,s,size=23,anchor='start',fill='#17263a',weight=400)=>`<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" fill="${fill}" font-weight="${weight}">${esc(s)}</text>`;
const line=(x1,y1,x2,y2,color='#d7dfe9',width=2,dash='')=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" ${dash?`stroke-dasharray="${dash}"`:''}/>`;
const rect=(x,y,w,h,fill,rx=0,stroke='none')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}"/>`;
const colors=['#1665a5','#e3882e','#3a9b7a','#a4589d','#c95055'];
const wrap=(title,subtitle,body)=>`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760" viewBox="0 0 1200 760"><rect width="1200" height="760" fill="white"/>${txt(55,63,title,34,'start','#132841',700)}${txt(55,98,subtitle,21,'start','#4a5b6d')}${body}</svg>`;
const rows=data=>data.split('\n').filter(s=>s.trim().startsWith('|')).filter(s=>!/^\|[\s-]+\|/.test(s)).map(s=>s.split('|').slice(1,-1).map(x=>x.trim()));
function graph1(t){const r=rows(t.data), years=r.slice(1).map(x=>+x[0]), cols=r[0].slice(1),x=i=>125+i*225,y=v=>635-v*4.7;let b='';for(let n=0;n<=100;n+=20){b+=line(125,y(n),1025,y(n),'#dce4ed',1)+txt(105,y(n)+7,n+'%',20,'end')};years.forEach((v,i)=>b+=txt(x(i),680,v,22,'middle'));cols.forEach((c,j)=>{let p=r.slice(1).map((row,i)=>`${x(i)},${y(+row[j+1])}`).join(' ');b+=`<polyline points="${p}" fill="none" stroke="${colors[j]}" stroke-width="5" stroke-linejoin="round"/>`;r.slice(1).forEach((row,i)=>b+=`<circle cx="${x(i)}" cy="${y(+row[j+1])}" r="7" fill="${colors[j]}"/>`);b+=rect(150+j*235,132,22,8,colors[j],3)+txt(181+j*235,143,c,21)});return wrap('Household internet access','Percentage of households, 2000–2020',b)}
function graph2(t){const r=rows(t.data);const labels=['Watching television','Internet / social media','Exercise and sport','Reading'];let b='';for(let n=0;n<=30;n+=5){const x=435+n*19;b+=line(x,165,x,662,'#dce4ed',1)+txt(x,690,n,19,'middle')};r.slice(1).forEach((row,i)=>{let cy=187+i*121;b+=txt(55,cy+42,labels[i],20);row.slice(1).forEach((v,j)=>{let y=cy+j*29;b+=rect(435,y,+v*19,23,colors[j],3)+txt(445+(+v*19),y+19,v,18,'start',colors[j],700)})});r[0].slice(1).forEach((v,j)=>b+=rect(350+j*260,129,19,10,colors[j])+txt(379+j*260,142,v,19));b+=txt(1080,720,'hours per week',19,'end');return wrap('Weekly leisure time by age group','Average hours per week, 2022',b)}
function pie(cx,cy,r,values){let a=-Math.PI/2,b='';values.forEach((v,i)=>{const end=a+2*Math.PI*v/100,ex=cx+r*Math.cos(end),ey=cy+r*Math.sin(end),sx=cx+r*Math.cos(a),sy=cy+r*Math.sin(a);b+=`<path d="M ${cx} ${cy} L ${sx} ${sy} A ${r} ${r} 0 ${v>50?1:0} 1 ${ex} ${ey} Z" fill="${colors[i]}" stroke="white" stroke-width="3"/>`;const mid=(a+end)/2;b+=v<6?txt(cx+(r+26)*Math.cos(mid)-34,cy+(r+26)*Math.sin(mid)+16,v+'%',21,'middle','#17263a',700):txt(cx+r*.67*Math.cos(mid),cy+r*.67*Math.sin(mid)+7,v+'%',21,'middle','white',700);a=end});return b}
function graph3(t){const r=rows(t.data).slice(1,-1),v0=r.map(x=>+x[1]),v1=r.map(x=>+x[2]);let b=pie(330,375,205,v0)+pie(870,375,205,v1)+txt(330,150,'2000',28,'middle','#17263a',700)+txt(870,150,'2020',28,'middle','#17263a',700);r.forEach((row,i)=>{b+=rect(92+i*223,655,20,18,colors[i],2)+txt(121+i*223,671,row[0],19)});return wrap('Sources of electricity generation','Share of total generation (%)',b)}
function graph4(t){const r=rows(t.data);const widths=[230,230,235,385],starts=[72,302,532,767],headers=['City','Visitors (millions)','Average stay (nights)','Daily spending per visitor (US$)'];let b='';headers.forEach((h,j)=>b+=rect(starts[j],145,widths[j],69,'#174c76')+txt(starts[j]+14,188,h,20,'start','white',700));r.slice(1).forEach((row,i)=>{row.forEach((v,j)=>b+=rect(starts[j],214+i*86,widths[j],86,i%2?'#f1f5f9':'#e5eef5')+txt(starts[j]+14,267+i*86,v,23));});return wrap('Tourism in five cities','2023',b)}
function graph5(t){const r=rows(t.data).slice(1),x=i=>155+i*220,y1=v=>635-v*35,y2=v=>635-(v-1.5)*175;let b='';for(let n=0;n<=14;n+=2)b+=line(125,y1(n),1060,y1(n),'#dce4ed',1)+txt(105,y1(n)+7,n,19,'end');for(let n=1.5;n<=4.0;n+=.5)b+=txt(1085,y2(n)+7,n.toFixed(1),19);b+=txt(105,120,'million bags',20)+txt(1090,146,'US$ / kg',20,'end');r.forEach((row,i)=>{b+=rect(x(i)-37,y1(+row[1]),74,635-y1(+row[1]),colors[0],4)+txt(x(i),680,row[0],22,'middle')});b+=`<polyline points="${r.map((row,i)=>x(i)+','+y2(+row[2])).join(' ')}" fill="none" stroke="${colors[1]}" stroke-width="5"/>`;r.forEach((row,i)=>{b+=`<circle cx="${x(i)}" cy="${y2(+row[2])}" r="8" fill="${colors[1]}"/>`+txt(x(i),y2(+row[2])-17,row[2],20,'middle',colors[1],700)});b+=rect(330,128,24,14,colors[0])+txt(365,143,'Exports',20)+line(560,135,590,135,colors[1],5)+txt(600,143,'Average export price',20);return wrap('Coffee exports and average price','One country, 2012–2020',b)}
function graph6(){const stages=[['1','Collect waste paper','Homes, offices & bins; lorry'],['2','Sort paper','Remove plastic & metal'],['3','Shred and pulp','Mix with water & chemicals'],['4','Screen and filter','Remove glue & staples'],['5','Heat and de-ink','Separate ink from fibres'],['6','Optional bleaching','Whiten the pulp if required'],['7','Press on rollers','Squeeze out water'],['8','Dry, roll and deliver','Heated cylinders; cut rolls']];let b='';stages.forEach((s,i)=>{let row=Math.floor(i/4),col=row?7-i:i,x=70+col*280,y=180+row*270;b+=rect(x,y,240,150,row?'#e7f4ef':'#e6f0f9',15,'#bdd1dc')+`<circle cx="${x+28}" cy="${y+29}" r="19" fill="${row?colors[2]:colors[0]}"/>`+txt(x+28,y+36,s[0],20,'middle','white',700)+txt(x+20,y+81,s[1],21,'start','#17263a',700)+txt(x+20,y+114,s[2],16);if(i<7){let nx=i===3?x+120:row?x-20:x+260,ny=i===3?y+184:y+75;b+=txt(nx,ny,i===3?'↓':row?'←':'→',32,'middle',colors[0],700)}});return wrap('How waste paper becomes new paper','Eight stages; bleaching is optional',b)}
function graph7(){
 let b='';
 for(const [x,label,now] of [[70,'1995',false],[630,'At present',true]]){
  b+=rect(x,150,500,505,'#f7fbf8',8,'#a9bdc4')+txt(x+250,190,label,27,'middle','#17263a',700);
  b+=rect(x+18,590,464,46,'#afd9e8')+txt(x+250,619,'River',20,'middle');
  b+=rect(x+32,222,15,330,'#555b66');
  b+='<text transform="translate('+(x+23)+' 435) rotate(-90)" font-size="16" fill="#17263a">Railway</text>';
  b+=rect(x+65,213,112,42,'#dbe3ec',5)+txt(x+121,240,'Rail station',16,'middle');
  b+=rect(x+50,391,420,15,'#858d94')+txt(x+248,384,'Main Street',16,'middle');
  b+=rect(x+465,400,14,245,'#858d94');
  b+=rect(x+82,262,100,57,'#e6c3a1',5)+txt(x+132,296,'Houses',17,'middle');
  b+=rect(x+324,now?215:225,134,now?63:53,'#a8cf98',5)+txt(x+391,255,now?'Larger park':'Park',17,'middle');
  b+=rect(x+324,283,134,31,'#e3e8ed',4)+txt(x+391,304,'Primary school',14,'middle');
  if(now){
   b+=rect(x+182,323,116,50,'#d7d0ac',5)+txt(x+240,354,'Pedestrian zone',14,'middle');
   b+=rect(x+185,423,120,52,'#d6c8b2',5)+txt(x+245,444,'Shopping centre',14,'middle')+txt(x+245,464,'Car park',13,'middle');
   b+=rect(x+335,319,126,48,'#e6c3a1',5)+txt(x+398,348,'Housing estate',15,'middle')+rect(x+391,367,14,25,'#858d94');
   b+=rect(x+332,476,128,50,'#e1d7ad',5)+txt(x+396,506,'Secondary school',14,'middle');
   b+=rect(x+75,480,180,77,'#c7d5e7',5)+txt(x+165,523,'Apartments',17,'middle');
   b+=line(x+75,578,x+380,578,'#9a805f',3,'6 4')+txt(x+250,574,'Walking path',15,'middle');
   b+=rect(x+82,581,22,64,'#9a805f')+txt(x+114,650,'Footbridge',14);
   b+=rect(x+186,210,90,45,'#d4e4ee',5)+txt(x+231,239,'Bus station',14,'middle');
  }else{
   b+=rect(x+170,322,120,52,'#d7d0ac',5)+txt(x+230,353,'Market square',15,'middle');
   b+=rect(x+185,424,128,52,'#e9d5bd',5)+txt(x+249,456,'Small shops',17,'middle');
   b+=rect(x+325,322,136,49,'#d6e9b6',5)+txt(x+393,352,'Farmland',17,'middle');
   b+=rect(x+325,423,136,110,'#d6e9b6',5)+txt(x+393,482,'Farmland',17,'middle');
   b+=rect(x+80,480,177,77,'#b7c5cf',5)+txt(x+168,524,'Factory',17,'middle');
  }
 }
 b+=txt(1110,698,'N ↑',22,'end','#17263a',700);
 return wrap('Changes to Harbourton','Two maps show the town in 1995 and at present',b);
}

const render=[graph1,graph2,graph3,graph4,graph5,graph6,graph7];
(async()=>{const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});const page=await browser.newPage({viewport:{width:1200,height:760},deviceScaleFactor:1});for(let i=0;i<7;i++){const name=`ielts-w1-${String(i+1).padStart(3,'0')}.png`;const svg=render[i](tasks[i]);await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);await page.locator('svg').screenshot({path:path.join(out,name)});console.log(name,fs.statSync(path.join(out,name)).size)}await browser.close()})().catch(e=>{console.error(e);process.exit(1)});
