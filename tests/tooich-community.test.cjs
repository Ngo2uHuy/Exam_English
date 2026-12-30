const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const{Client}=require('../scripts/collect/tooich.cjs');
const{communityContent,collectCommunity,auditCommunity}=require('../scripts/collect/tooich-community.cjs');
const sets=[{id:'s1',name:'Office',words:[{id:'w1',term:'book',meaning:'đặt',example:'Book a room. (Đặt một phòng.)',pronunciation:'/bʊk/',partOfSpeech:'verb'}]},{id:'s2',name:'Books',words:[{id:'w1',term:'book',meaning:'sách'}]}];
test('Tooich community: giữ nghĩa/IPA/ví dụ và ngữ cảnh riêng, chặn từ/bộ lỗi',()=>{
 const a=communityContent(sets);assert.equal(a.courses.length,2);assert.notEqual(a.course_words[0].id,a.course_words[1].id);
 assert.equal(a.course_words[0].example_vi,'Đặt một phòng.');assert.equal(a.course_words[0].ipa,'/bʊk/');
 assert.throws(()=>communityContent([sets[0],sets[0]]),/trùng/);assert.throws(()=>communityContent([{...sets[0],words:[{id:'w',term:'test'}]}]),/meaning/);
});
test('Tooich community: tải trang, nhập ổn định, audit raw → archive → app',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tooich-community-')),dir=path.join(root,'local/tooich');t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const client=new Client({dir,interval:0,fetchImpl:async()=>new Response(JSON.stringify({sets,nextCursor:null}))});
 const result=await collectCommunity(client,{root,dir});assert.equal(result.communityWords,2);assert.equal(auditCommunity({root,dir}).communitySets,2);
 await collectCommunity(client,{root,dir});assert.equal(client.requests,1);
 const target=path.join(root,'content/tooich-private/community-vocabulary.json'),data=JSON.parse(fs.readFileSync(target));data.course_words[0].meaning_vi='Changed';fs.writeFileSync(target,JSON.stringify(data));
 assert.throws(()=>auditCommunity({root,dir}),/lệch nguồn/);
});
