const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// Chinese local TTS is opt-in (ZH_LOCAL_TTS=1). Off: status says zh:false and lang=zh gets 503 without launching a runtime.
// On: a stub stands in for audiocpp_server (Windows .cmd shim) so no 2.7 GB model is needed.
test('zh speech is off by default: status zh=false, lang=zh -> 503, no native process',async()=>{
  const s=await startServer();try{const a=client(s.base);await a.request('/auth/register','POST',{username:'zh_speech_off',password:'test-password-123'},201);
    const st=await a.request('/speech/status');assert.equal(st.langs.zh,false);
    await a.request('/speech','POST',{text:'你好。',lang:'zh'},503);await a.request('/speech','POST',{text:'你好。',lang:'fr'},400);
    assert.ok(!fs.existsSync(path.join(s.dir,'tts')));
  }finally{await s.stop();}
});
test('zh speech with stub runtime: speaker voices, cache by text+voice, validation',{skip:process.platform!=='win32'},async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'zh-tts-stub-')),log=path.join(tmp,'requests.jsonl');
  fs.writeFileSync(path.join(tmp,'stub.cjs'),`
const http=require('http'),fs=require('fs');
const cfg=JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--config')+1],'utf8'));
const wav=Buffer.alloc(2000);wav.write('RIFF',0);wav.write('WAVE',8);
http.createServer((q,r)=>{if(q.url==='/health'){r.end('{"status":"ok"}');return;}let b='';q.on('data',d=>b+=d);q.on('end',()=>{fs.appendFileSync(${JSON.stringify(log)},b+'\\n');r.setHeader('content-type','audio/wav');r.end(wav);});}).listen(cfg.port,'127.0.0.1');
`);
  fs.writeFileSync(path.join(tmp,'audiocpp_server.cmd'),`@echo off\r\nnode "%~dp0stub.cjs" %*\r\n`);
  fs.writeFileSync(path.join(tmp,'model.gguf'),'x');
  const s=await startServer({env:{ZH_LOCAL_TTS:'1',ZH_TTS_MODEL:path.join(tmp,'model.gguf'),LOCAL_TTS_RUNTIME:path.join(tmp,'audiocpp_server.cmd')}});
  try{
    const a=client(s.base),b=client(s.base);
    for(const [c,u] of [[a,'zh_speech_a'],[b,'zh_speech_b']])await c.request('/auth/register','POST',{username:u,password:'test-password-123'},201);
    const st=await a.request('/speech/status');assert.equal(st.langs.zh,true);assert.equal(st.langs.en,false);
    const f=await a.request('/speech','POST',{text:'你好，很高兴认识你。',lang:'zh',gender:'female'}),m=await a.request('/speech','POST',{text:'你好，很高兴认识你。',lang:'zh',gender:'male'});
    assert.equal(f.engine,'qwen3tts');assert.notEqual(f.url,m.url);
    const r=await fetch(s.base+f.url,{headers:{Cookie:a.cookie}});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'audio/wav');
    const again=await a.request('/speech','POST',{text:'你好，很高兴认识你。',lang:'zh',gender:'female'});assert.equal(again.url,f.url);
    const calls=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(calls.length,2,'Repeat must be served from cache');
    assert.deepEqual(calls.map(c=>c.options.voice_id),['vivian','uncle_fu']);assert.equal(calls[0].model,'qwen3tts');
    await b.request(f.url.replace('/api',''),'GET',undefined,404);
    await a.request('/speech','POST',{text:'你好。',lang:'zh',voice_id:'F1'},400);await a.request('/speech','POST',{text:'好'.repeat(201),lang:'zh'},400);
    await a.request('/speech','POST',{text:'Hello.'},503);
  }finally{await s.stop();fs.rmSync(tmp,{recursive:true,force:true});}
});
