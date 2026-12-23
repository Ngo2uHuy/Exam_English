const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// Japanese local TTS is opt-in (JA_LOCAL_TTS=1, only after the listening gate). A stub stands in for
// audiocpp_server (Windows .cmd shim) with a fake Supertonic model file, so no real model is needed.
function stub(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ja-tts-stub-')),log=path.join(tmp,'requests.jsonl'),model=path.join(tmp,'models/native_tts/Supertonic3');
  fs.mkdirSync(model,{recursive:true});fs.writeFileSync(path.join(model,'supertonic-3-q8_0.gguf'),'x');
  fs.writeFileSync(path.join(tmp,'stub.cjs'),`
const http=require('http'),fs=require('fs');
const cfg=JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--config')+1],'utf8'));
const wav=Buffer.alloc(2000);wav.write('RIFF',0);wav.write('WAVE',8);
http.createServer((q,r)=>{if(q.url==='/health'){r.end('{"status":"ok"}');return;}let b='';q.on('data',d=>b+=d);q.on('end',()=>{fs.appendFileSync(${JSON.stringify(log)},b+'\\n');r.setHeader('content-type','audio/wav');r.end(wav);});}).listen(cfg.port,'127.0.0.1');
`);
  fs.writeFileSync(path.join(tmp,'audiocpp_server.cmd'),`@echo off\r\nnode "%~dp0stub.cjs" %*\r\n`);
  const calls=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse):[];
  return {tmp,calls,env:{LOCAL_TTS:'1',SUPERMOOO_MODELS:path.join(tmp,'models'),LOCAL_TTS_RUNTIME:path.join(tmp,'audiocpp_server.cmd')}};
}
const register=(c,u)=>c.request('/auth/register','POST',{username:u,password:'test-password-123'},201);

test('ja speech is off with LOCAL_TTS=0: status ja=false, lang=ja -> 503, no native process',async()=>{
  const s=await startServer({env:{LOCAL_TTS:'0',JA_LOCAL_TTS:'1'}});try{const a=client(s.base);await register(a,'ja_speech_off');
    assert.equal((await a.request('/speech/status')).langs.ja,false);
    await a.request('/speech','POST',{text:'こんにちは。',lang:'ja'},503);await a.request('/speech','POST',{text:'こんにちは。',lang:'fr'},400);
    assert.ok(!fs.existsSync(path.join(s.dir,'tts')));
  }finally{await s.stop();}
});
test('ja speech stays off without JA_LOCAL_TTS even when English TTS is available',{skip:process.platform!=='win32'},async()=>{
  const t=stub(),s=await startServer({env:t.env});
  try{const a=client(s.base);await register(a,'ja_speech_optin');
    const st=await a.request('/speech/status');assert.equal(st.langs.en,true);assert.equal(st.langs.ja,false);
    await a.request('/speech','POST',{text:'こんにちは。',lang:'ja'},503);assert.equal(t.calls().length,0);
  }finally{await s.stop();fs.rmSync(t.tmp,{recursive:true,force:true});}
});
test('ja speech with stub: voices, per-language cache, validation, reading ignored by default',{skip:process.platform!=='win32'},async()=>{
  const t=stub(),s=await startServer({env:{...t.env,JA_LOCAL_TTS:'1'}});
  try{
    const a=client(s.base),b=client(s.base);await register(a,'ja_speech_a');await register(b,'ja_speech_b');
    assert.equal((await a.request('/speech/status')).langs.ja,true);
    const f=await a.request('/speech','POST',{text:'今日は暑いです。',lang:'ja',gender:'female'}),m=await a.request('/speech','POST',{text:'今日は暑いです。',lang:'ja',voice_id:'M3'});
    assert.equal(f.engine,'supertonic3');assert.notEqual(f.url,m.url);
    const r=await fetch(s.base+f.url,{headers:{Cookie:a.cookie}});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'audio/wav');
    assert.equal((await a.request('/speech','POST',{text:'今日は暑いです。',lang:'ja',gender:'female',reading:'きょうはあついです。'})).url,f.url,'Default input mode sends the text');
    const en=await a.request('/speech','POST',{text:'今日は暑いです。',gender:'female'});assert.notEqual(en.url,f.url,'Cache key carries the language');
    const calls=t.calls();assert.deepEqual(calls.map(c=>c.language),['ja','ja','en']);assert.deepEqual(calls.map(c=>c.options.voice_id),['F1','M3','F1']);
    assert.equal(calls[0].input,'今日は暑いです。');
    await b.request(f.url.replace('/api',''),'GET',undefined,404);
    await a.request('/speech','POST',{text:'こんにちは。',lang:'ja',voice_id:'vivian'},400);await a.request('/speech','POST',{text:'あ'.repeat(201),lang:'ja'},400);
  }finally{await s.stop();fs.rmSync(t.tmp,{recursive:true,force:true});}
});
test('JA_TTS_INPUT=kana sends the kana reading, validates it, and caches apart from text mode',{skip:process.platform!=='win32'},async()=>{
  const t=stub(),s=await startServer({env:{...t.env,JA_LOCAL_TTS:'1',JA_TTS_INPUT:'kana'}});
  try{
    const a=client(s.base);await register(a,'ja_speech_kana');
    const k=await a.request('/speech','POST',{text:'今日は暑いです。',lang:'ja',reading:'きょうはあついです。'});
    const plain=await a.request('/speech','POST',{text:'今日は暑いです。',lang:'ja'});assert.notEqual(plain.url,k.url);
    assert.deepEqual(t.calls().map(c=>c.input),['きょうはあついです。','今日は暑いです。']);
    await a.request('/speech','POST',{text:'今日',lang:'ja',reading:'kyou'},400);
  }finally{await s.stop();fs.rmSync(t.tmp,{recursive:true,force:true});}
});
