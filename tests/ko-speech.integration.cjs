const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {startServer,client}=require('./real-server.cjs');
// Korean local TTS is opt-in (KO_LOCAL_TTS=1, only after the listening gate). A stub stands in for
// audiocpp_server (Windows .cmd shim) with a fake Supertonic model file, so no real model is needed.
function stub(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ko-tts-stub-')),log=path.join(tmp,'requests.jsonl'),model=path.join(tmp,'models/native_tts/Supertonic3');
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

test('ko speech is off with LOCAL_TTS=0: status ko=false, lang=ko -> 503, no native process',async()=>{
  const s=await startServer({env:{LOCAL_TTS:'0',KO_LOCAL_TTS:'1'}});try{const a=client(s.base);await register(a,'ko_speech_off');
    assert.equal((await a.request('/speech/status')).langs.ko,false);
    await a.request('/speech','POST',{text:'안녕하세요.',lang:'ko'},503);
    assert.ok(!fs.existsSync(path.join(s.dir,'tts')));
  }finally{await s.stop();}
});
test('ko speech stays off without KO_LOCAL_TTS even when English TTS is available',{skip:process.platform!=='win32'},async()=>{
  const t=stub(),s=await startServer({env:{...t.env,KO_LOCAL_TTS:''}});
  try{const a=client(s.base);await register(a,'ko_speech_optin');
    const st=await a.request('/speech/status');assert.equal(st.langs.en,true);assert.equal(st.langs.ko,false);
    await a.request('/speech','POST',{text:'안녕하세요.',lang:'ko'},503);assert.equal(t.calls().length,0);
  }finally{await s.stop();fs.rmSync(t.tmp,{recursive:true,force:true});}
});
test('ko speech with stub: two genders, per-language cache, validation',{skip:process.platform!=='win32'},async()=>{
  const t=stub(),s=await startServer({env:{...t.env,KO_LOCAL_TTS:'1'}});
  try{
    const a=client(s.base),b=client(s.base);await register(a,'ko_speech_a');await register(b,'ko_speech_b');
    assert.equal((await a.request('/speech/status')).langs.ko,true);
    const f=await a.request('/speech','POST',{text:'세 시 삼 분이에요.',lang:'ko',gender:'female'}),m=await a.request('/speech','POST',{text:'세 시 삼 분이에요.',lang:'ko',gender:'male'});
    assert.equal(f.engine,'supertonic3');assert.notEqual(f.url,m.url);
    const r=await fetch(s.base+f.url,{headers:{Cookie:a.cookie}});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'audio/wav');
    assert.equal((await a.request('/speech','POST',{text:'세 시 삼 분이에요.',lang:'ko',gender:'female'})).url,f.url);
    const en=await a.request('/speech','POST',{text:'세 시 삼 분이에요.',gender:'female'});assert.notEqual(en.url,f.url,'Cache key carries the language');
    const calls=t.calls();assert.deepEqual(calls.map(c=>c.language),['ko','ko','en']);assert.deepEqual(calls.map(c=>c.options.voice_id),['F1','M1','F1']);
    await b.request(f.url.replace('/api',''),'GET',undefined,404);
    await a.request('/speech','POST',{text:'네',lang:'ko',voice_id:'vivian'},400);await a.request('/speech','POST',{text:'가'.repeat(201),lang:'ko'},400);
    await a.request('/speech/warm','POST',{lang:'ko'},202);
  }finally{await s.stop();fs.rmSync(t.tmp,{recursive:true,force:true});}
});

// Listening gate (KOREAN_PLAN.md §4): renders the samples the learner has to approve before
// turning KO_LOCAL_TTS on. Numbers are spelled in Hangul, as audio scripts are.
const GATE={
  'Câu TOPIK I':['안녕하세요? 만나서 반갑습니다.','저는 베트남에서 왔어요.','이름이 뭐예요?','지금 몇 시예요?','오늘은 날씨가 정말 좋아요.','어제 친구하고 영화를 봤어요.','주말에 보통 뭐 해요?','학교 앞에 서점이 있어요.','이 옷은 얼마예요?','물 한 병 주세요.','저는 매운 음식을 좋아해요.','아침에 빵하고 우유를 먹었어요.','화장실이 어디에 있어요?','버스를 타고 회사에 가요.','내일 시간이 있으면 같이 갑시다.','한국어를 배운 지 여섯 달이 됐어요.','머리가 아파서 병원에 갔어요.','비가 오니까 우산을 가져가세요.','도서관에서 책을 빌렸어요.','생일 축하합니다.','여기에서 사진을 찍으면 안 돼요.','방학에 고향에 돌아갈 거예요.','동생은 키가 크고 눈이 커요.','운동을 한 후에 샤워를 해요.','전화번호를 좀 가르쳐 주세요.','한국 음식을 만들 수 있어요?','겨울에는 눈이 많이 와요.','백화점에서 선물을 샀어요.','늦어서 죄송합니다.','다음 주에 시험이 있어서 바빠요.'],
  'Bộ ba âm thường, căng, bật hơi':['가, 까, 카.','기, 끼, 키.','구, 꾸, 쿠.','다, 따, 타.','도, 또, 토.','두, 뚜, 투.','바, 빠, 파.','비, 삐, 피.','불, 뿔, 풀.','자, 짜, 차.','지, 찌, 치.','조, 쪼, 초.','사, 싸.','시, 씨.','살, 쌀.'],
  '연음 và 비음화':['한국어','음악','꽃이','읽어요','밥물','국물','합니다','작년','있는','듣는'],
  'Số':['세 시예요.','삼 분 걸려요.','열두 시 삼십 분이에요.','사과 다섯 개에 오천 원이에요.','이천이십육 년 십이월 이십사 일이에요.'],
};
test('real model: ko audio for the listening gate',{skip:process.env.RUN_LOCAL_TTS!=='1',timeout:600000},async()=>{
  const out=path.resolve(__dirname,'../local/ko-listening-gate'),s=await startServer({localTts:true,env:{KO_LOCAL_TTS:'1'}});
  try{
    const a=client(s.base);await register(a,'ko_speech_real');assert.equal((await a.request('/speech/status')).langs.ko,true,'Supertonic-3 runtime and model must be installed');
    fs.mkdirSync(out,{recursive:true});
    let html='<!doctype html><meta charset="utf-8"><title>Cổng nghe tiếng Hàn</title>',n=0;
    for(const [group,lines] of Object.entries(GATE)){
      html+=`<h2>${group}</h2><ol>`;
      for(const text of lines){
        const gender=n%2?'male':'female',{url}=await a.request('/speech','POST',{text,lang:'ko',gender});
        const wav=Buffer.from(await(await fetch(s.base+url,{headers:{Cookie:a.cookie}})).arrayBuffer()),name=`${String(++n).padStart(2,'0')}.wav`;
        // Non-silence: a model without Hangul in its indexer would return near-empty audio.
        let peak=0;for(let i=44;i+1<wav.length;i+=2)peak=Math.max(peak,Math.abs(wav.readInt16LE(i)));
        assert.ok(wav.length>8000&&peak>1000,`Silent or too short audio for ${text}`);
        fs.writeFileSync(path.join(out,name),wav);html+=`<li lang="ko">${text}<br><audio controls preload="none" src="${name}"></audio>`;
      }
      html+='</ol>';
    }
    fs.writeFileSync(path.join(out,'index.html'),html);
  }finally{await s.stop();}
});
