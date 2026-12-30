// Local stand-in for youtube.com so no test ever reaches the Internet.
const http=require('node:http');
const G='AAAAAAAAAAA',NOCAP='BBBBBBBBBBB',EVIL='CCCCCCCCCCC',ASR='DDDDDDDDDDD',IOSONLY='EEEEEEEEEEE';
const video=(id,title,duration)=>({videoRenderer:{videoId:id,title:{runs:[{text:title}]},ownerText:{runs:[{text:'TED-Ed'}]},...(duration?{lengthText:{simpleText:duration}}:{}),viewCountText:{simpleText:'1,234 views'},publishedTimeText:{simpleText:'1 year ago'},thumbnail:{thumbnails:[{url:'https://evil.invalid/t.jpg'}]}}});
const page=()=>'<html><script nonce="x">var ytInitialData = '+JSON.stringify({contents:{twoColumnSearchResultsRenderer:{primaryContents:{sectionListRenderer:{contents:[{itemSectionRenderer:{contents:[
  video(G,'Great talk about budgets','4:12'),{channelRenderer:{channelId:'UC1'}},video('LIVELIVELIV','Live now',null),video(NOCAP,'No captions here','2:00'),video(EVIL,'Evil caption host','3:00'),video(ASR,'Auto captioned','5:00'),video(G,'Duplicate','4:12')]}}]}}}}})+';</script></html>';
const json3=events=>JSON.stringify({events});
async function startStub(){
  const hits={results:0,player:0,timedtext:0,evil:0,api:0},last={clients:[]};
  // Same IP, different port: a caption URL here must be refused as a foreign origin.
  const evil=http.createServer((req,res)=>{hits.evil++;res.end('{}');});
  await new Promise(r=>evil.listen(0,'127.0.0.1',r));
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://stub');
    let body='';req.on('data',c=>{body+=c;});
    req.on('end',()=>{
      if(url.pathname==='/results'){
        hits.results++;last.search=url.searchParams.get('search_query');last.sp=url.search.match(/sp=([^&]*)/)?.[1];last.cookie=req.headers.cookie||'';last.ua=req.headers['user-agent']||'';
        res.setHeader('content-type','text/html');
        return res.end(last.search==='consent-page'?'<html>Before you continue to YouTube</html>':page());
      }
      if(url.pathname==='/youtubei/v1/player'&&req.method==='POST'){
        hits.player++;const request=JSON.parse(body);last.playerClient=request.context.client.clientName;last.clients.push(last.playerClient);
        const base='http://'+req.headers.host+'/api/timedtext';
        const track=(lang,extra={})=>({baseUrl:`${base}?v=${request.videoId}&lang=${lang}`,languageCode:lang,...extra});
        const details={title:request.videoId===ASR?'Auto captioned video':'Stub title'};
        const captions=tracks=>({captions:{playerCaptionsTracklistRenderer:{captionTracks:tracks}}});
        const out={[G]:{videoDetails:details,...captions([track('en',{kind:'asr'}),track('vi'),track('en')])},
          [NOCAP]:{videoDetails:details},
          [EVIL]:{videoDetails:details,...captions([{baseUrl:'http://127.0.0.1:'+evil.address().port+'/api/timedtext?v=x',languageCode:'en'}])},
          [ASR]:{videoDetails:details,...captions([track('en',{kind:'asr'})])},
          // The ANDROID client gets no tracks for this video; only IOS does.
          [IOSONLY]:last.playerClient==='IOS'?{videoDetails:details,...captions([track('en')])}:{videoDetails:details}}[request.videoId];
        res.setHeader('content-type','application/json');return res.end(JSON.stringify(out||{}));
      }
      // Data API v3: key 'quota-key' simulates an exhausted quota, anything else works.
      if(url.pathname==='/youtube/v3/search'||url.pathname==='/youtube/v3/videos'){
        hits.api++;last.apiKey=url.searchParams.get('key');last.apiPaths=(last.apiPaths||[]).concat(url.pathname);last.apiSearch=url.pathname.endsWith('search')?url.searchParams:last.apiSearch;last.apiVideos=url.pathname.endsWith('videos')?url.searchParams:last.apiVideos;
        res.setHeader('content-type','application/json');
        if(last.apiKey==='quota-key'){res.statusCode=403;return res.end(JSON.stringify({error:{code:403,message:'quotaExceeded'}}));}
        if(url.pathname.endsWith('search'))return res.end(JSON.stringify({items:[{id:{videoId:G},snippet:{title:'Official &amp; API talk',channelTitle:'TED-Ed',publishedAt:'2024-03-05T10:00:00Z',liveBroadcastContent:'none'}},{id:{videoId:'LIVELIVELIV'},snippet:{title:'Live',liveBroadcastContent:'live'}}]}));
        return res.end(JSON.stringify({items:[{id:G,contentDetails:{duration:'PT1H2M3S'},statistics:{viewCount:'4321'}},{id:'LIVELIVELIV',contentDetails:{duration:'P0D'}}]}));
      }
      if(url.pathname==='/api/timedtext'){
        hits.timedtext++;const lang=url.searchParams.get('lang'),id=url.searchParams.get('v'),fmt=url.searchParams.get('fmt');
        if(id===ASR){res.setHeader('content-type','text/xml');return res.end('<?xml version="1.0"?><transcript>'+['so today','[Music]','we will talk about','the new budget plan and','how it helps every team'].map((t,i)=>`<text start="${i*2}" dur="2">${t.replace("'",'&amp;#39;')}</text>`).join('')+'</transcript>');}
        res.setHeader('content-type','application/json');
        if(lang==='vi')return res.end(json3([{tStartMs:0,dDurationMs:3000,segs:[{utf8:'Chào mừng đến cuộc họp ngân sách.'}]},{tStartMs:4000,dDurationMs:3000,segs:[{utf8:'Ủy ban đã phê duyệt ngân sách.'}]}]));
        return res.end(json3([{tStartMs:0,dDurationMs:500},{tStartMs:0,dDurationMs:3000,segs:[{utf8:'Welcome to the '},{utf8:'budget meeting.'}]},{tStartMs:3500,dDurationMs:500,segs:[{utf8:'[Music]'}]},{tStartMs:4000,dDurationMs:3000,segs:[{utf8:'The committee approved the budget yesterday.'}]},{tStartMs:8000,dDurationMs:3000,segs:[{utf8:'Thanks for watching everyone today.'}]}]));
      }
      res.statusCode=404;res.end('not found');
    });
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  return {base:'http://127.0.0.1:'+server.address().port,hits,last,stop:()=>Promise.all([new Promise(r=>server.close(r)),new Promise(r=>evil.close(r))])};
}
module.exports={startStub};
