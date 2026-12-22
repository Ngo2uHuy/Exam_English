const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
test('speech API is private and disabled mode does not launch native inference',async()=>{
  const s=await startServer();try{const a=client(s.base);await a.request('/speech/status','GET',undefined,401);await a.request('/auth/register','POST',{username:'speech_off',password:'test-password-123'},201);assert.equal((await a.request('/speech/status')).engine,'browser');await a.request('/speech','POST',{text:'Hello.'},503);assert.ok(!fs.existsSync(path.join(s.dir,'tts')));}finally{await s.stop();}
});
test('real Supertonic generates audible WAV, caches by user and its owned runtime dies with the app',{skip:process.env.RUN_LOCAL_TTS!=='1',timeout:180000},async()=>{
  const s=await startServer({localTts:true});let nativePort;
  try{
    const a=client(s.base),b=client(s.base),anonymous=client(s.base);
    for(const [c,username]of [[a,'speech_real_a'],[b,'speech_real_b']])await c.request('/auth/register','POST',{username,password:'test-password-123'},201);
    const info=await a.request('/speech/status');assert.equal(info.engine,'supertonic3');assert.equal(info.available,true);
    const started=Date.now(),result=await a.request('/speech','POST',{text:'Please check the meeting time before you leave.',voice_id:'F1'});
    assert.equal(result.engine,'supertonic3');const r=await fetch(s.base+result.url,{headers:{Cookie:a.cookie}});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'audio/wav');
    const wav=Buffer.from(await r.arrayBuffer());assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.toString('ascii',8,12),'WAVE');
    let offset=12,pcm,channels,rate,bits,format;while(offset+8<=wav.length){const id=wav.toString('ascii',offset,offset+4),size=wav.readUInt32LE(offset+4),at=offset+8;if(id==='fmt '){format=wav.readUInt16LE(at);channels=wav.readUInt16LE(at+2);rate=wav.readUInt32LE(at+4);bits=wav.readUInt16LE(at+14);}if(id==='data')pcm=wav.subarray(at,at+size);offset=at+size+(size%2);}
    assert.ok(pcm&&pcm.length>rate*channels*bits/8*.8,'Must contain real speech duration');assert.ok(format===1||format===3);let peak=0;for(let i=0;i+bits/8<=pcm.length;i+=bits/8){const value=format===3?Math.abs(pcm.readFloatLE(i)):bits===16?Math.abs(pcm.readInt16LE(i))/32768:0;peak=Math.max(peak,value);}assert.ok(peak>.01,'Audio must not be silent');
    const file=path.join(s.dir,'tts','1',result.url.split('/').at(-1)+'.wav'),before=fs.statSync(file).mtimeMs;
    const repeat=await a.request('/speech','POST',{text:'Please check the meeting time before you leave.',voice_id:'F1'});assert.equal(repeat.url,result.url);assert.equal(fs.statSync(file).mtimeMs,before);
    await b.request(result.url.replace('/api',''),'GET',undefined,404);await anonymous.request(result.url.replace('/api',''),'GET',undefined,401);
    await a.request('/speech','POST',{text:'Hello.',voice_id:'../../other'},400);await a.request('/speech','POST',{text:'x'.repeat(4001)},400);
    const configs=fs.readdirSync(path.join(s.dir,'tts')).filter(f=>f.startsWith('runtime-')&&f.endsWith('.json'));assert.equal(configs.length,1);nativePort=JSON.parse(fs.readFileSync(path.join(s.dir,'tts',configs[0]),'utf8')).port;assert.ok(![18089,18090,18091].includes(nativePort));
    if(process.env.EXAM_ENGLISH_SCREENSHOT_DIR){fs.mkdirSync(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,{recursive:true});fs.writeFileSync(path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,'supertonic-sample.wav'),wav);fs.writeFileSync(path.join(process.env.EXAM_ENGLISH_SCREENSHOT_DIR,'supertonic-proof.json'),JSON.stringify({engine:info.engine,wav_bytes:wav.length,rate,channels,bits,peak,elapsed_ms:Date.now()-started,port:nativePort,cache_verified:true}));}
  }finally{await s.stop();}
  if(nativePort){let stopped=false;for(let n=0;n<20;n++){try{await fetch(`http://127.0.0.1:${nativePort}/health`,{signal:AbortSignal.timeout(300)});}catch{stopped=true;break;}await new Promise(r=>setTimeout(r,100));}assert.ok(stopped,'Only the app-owned native runtime must stop with its parent');}
});
