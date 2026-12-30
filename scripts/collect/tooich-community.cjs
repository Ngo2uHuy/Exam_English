const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {buildContent,pagedList}=require('./tooich.cjs');
const ROOT=path.resolve(__dirname,'../..'),ENDPOINT='/api/vocab/community-sets';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(file,data)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');};
function communityContent(sets){
 const output={source:'Tooich (https://tooich.com/api/vocab/community-sets). Bộ từ cộng đồng theo quyền truy cập người dùng; bản nhập riêng, chưa rà soát/không xác nhận giấy phép phân phối. Dữ liệu gốc/checksum ở local/tooich/raw và community/.',courses:[],course_lessons:[],course_words:[]},seen=new Set();
 sets.forEach((set,index)=>{
  if(!/^[\w-]+$/.test(set.id)||seen.has(set.id)||typeof set.name!=='string'||!set.name.trim()||!Array.isArray(set.words))throw Error('Community set sai/trùng');
  seen.add(set.id);const sid='community-'+set.id;
  const declared={id:sid,name:set.name,wordCount:set.words.length};
  const built=buildContent({path:{slug:sid,name:set.name,category:'Community'},wordSets:[declared]},[{set:declared,items:set.words.map(w=>({...w,meaningVi:w.meaning}))}],2000+index).content;
  built.courses[0].title='Tooich · Cộng đồng · '+set.name;
  built.courses[0].description=`${set.words.length} mục từ cộng đồng; chưa rà soát. Nguồn: https://tooich.com${ENDPOINT}, set ${set.id}.`;
  output.courses.push(...built.courses);output.course_lessons.push(...built.course_lessons);output.course_words.push(...built.course_words);
 });return output;
}
async function collectCommunity(client,{root=ROOT,dir=path.join(root,'local/tooich'),importContent=true}={}){
 const archive=await pagedList(client,ENDPOINT,'sets'),content=communityContent(archive.items);
 write(path.join(dir,'community/sets.json'),archive);
 if(importContent)write(path.join(root,'content/tooich-private/community-vocabulary.json'),content);
 return {communitySets:content.courses.length,communityWords:content.course_words.length,pages:archive.pages,imported:importContent};
}
function auditCommunity({root=ROOT,dir=path.join(root,'local/tooich')}={}){
 const target=path.join(root,'content/tooich-private/community-vocabulary.json');
 if(!fs.existsSync(target))return {communitySets:0,communityWords:0};
 const sets=[],ids=new Set(),cursors=new Set();let cursor,pages=0;
 do{
  const endpoint=ENDPOINT+(cursor?'?cursor='+encodeURIComponent(cursor):''),raw=read(path.join(dir,'raw',hash(endpoint)+'.json'));
  if(raw.endpoint!==endpoint||raw.sha256!==hash(JSON.stringify(raw.data))||!Array.isArray(raw.data.sets))throw Error('Community raw lệch hash/schema');
  for(const set of raw.data.sets){if(ids.has(set.id))throw Error('Community raw trùng set');ids.add(set.id);sets.push(set);}
  cursor=raw.data.nextCursor;pages++;
  if(cursor){if(typeof cursor!=='string'||cursors.has(cursor))throw Error('Community cursor sai/trùng');cursors.add(cursor);}
 }while(cursor);
 const archive=read(path.join(dir,'community/sets.json'));
 if(archive.endpoint!==ENDPOINT||archive.pages!==pages||JSON.stringify(archive.items)!==JSON.stringify(sets))throw Error('Community archive lệch raw');
 const expected=communityContent(sets);
 if(JSON.stringify(read(target))!==JSON.stringify(expected))throw Error('Community import lệch nguồn');
 return {communitySets:expected.courses.length,communityWords:expected.course_words.length};
}
module.exports={communityContent,collectCommunity,auditCommunity};
if(require.main===module){try{console.log(JSON.stringify(auditCommunity()));}catch(e){console.error(e.message);process.exitCode=1;}}
