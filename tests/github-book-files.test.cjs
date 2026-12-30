const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const{getFile}=require('../scripts/collect/github-book-files.cjs');
test('retain exact source bytes when a PDF header crosses Uint8Array stream chunks',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'exam-book-download-')),bytes=Buffer.from('%PDF-1.7\n'+' '.repeat(247));
 try{
  fs.mkdirSync(path.join(root,'data/exams/discovery'),{recursive:true});fs.writeFileSync(path.join(root,'data/exams/discovery/github-repos.json'),JSON.stringify([{repo:'noname1711/toeic',sha:'a'.repeat(40),tree:[{path:'source.pdf',type:'blob',size:bytes.length}]}]));
  t.mock.method(globalThis,'fetch',async url=>{assert.equal(url,'https://raw.githubusercontent.com/noname1711/toeic/'+'a'.repeat(40)+'/source.pdf');return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(bytes.subarray(0,2)));c.enqueue(new Uint8Array(bytes.subarray(2)));c.close();}}));});
  const record=await getFile('noname1711/toeic','source.pdf',{root});assert.deepEqual(fs.readFileSync(path.join(root,'data/exams/toeic',record.file)),bytes);assert.equal(record.bytes,bytes.length);assert.match(record.sha256,/^[a-f0-9]{64}$/);
 }finally{assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(root,{recursive:true,force:true});}
});
