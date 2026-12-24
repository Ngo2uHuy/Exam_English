// Local stand-in for VOA Learning English, Gutendex and Project Gutenberg so no test reaches the Internet.
const http=require('node:http');
const PARA=n=>`Paragraph ${n} explains how two brothers built a small flying machine and tested it on the beach near their home.`;
const body=(n,extra='')=>Array.from({length:8},(_,i)=>`<p>${PARA(i+1)}</p>`).join('')+extra;
const article=(title,extra='')=>`<html><head><title>${title} - VOA</title></head><body><h1 class="title pg-title">${title}</h1><div id="article-content"><div class="wsw"><div class="wsw__embed"><audio class="video-js"><source src="https://voa-audio.voanews.eu/vle/2025/a.mp3" type="audio/mp3" label="64 kbps" /></audio><p class="ta-c">No media source currently available</p></div><script>var x="<p>script text must not appear</p>";</script><figure><figcaption><p>Photo caption must not appear</p></figcaption></figure>${body(0,extra)}<p>______________________________</p><h2>Words in This Story</h2><p><strong>glider</strong> glossary entry must not appear</p></div><div class="footer-toolbar"><p>Share footer must not appear here</p></div></div></body></html>`;
const item=(id,title)=>`<item><title>${title}</title><description>Summary of ${title}</description><link>https://learningenglish.voanews.com/a/${id}.html</link><guid>https://learningenglish.voanews.com/a/${id}.html</guid><pubDate>Mon, 17 Mar 2025 22:05:00 +0000</pubDate></item>`;
// 1x1 PNG, enough for the proxy's magic-byte check and for the browser to decode.
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
const rss=items=>`<?xml version="1.0"?><rss version="2.0"><channel><title>Stub</title>${items.join('')}</channel></rss>`;
const chapterText=(name,n)=>Array.from({length:n},(_,i)=>`${name} sentence ${i} is short. The old man had a good day and walked home.`).join(' ');
const book=(title,chapters=3)=>`The Project Gutenberg eBook of ${title}\r\n\r\nThis eBook is for the use of anyone anywhere.\r\n\r\n*** START OF THE PROJECT GUTENBERG EBOOK ${title.toUpperCase()} ***\r\n\r\nProduced by Volunteers\r\n\r\nCONTENTS\r\n\r\nCHAPTER I. One\r\nCHAPTER II. Two\r\nCHAPTER III. Three\r\n\r\n`+Array.from({length:chapters},(_,i)=>`CHAPTER ${['I','II','III','IV'][i]}.\r\n\r\nTitle ${i+1}\r\n\r\n${chapterText('Alice',12)}\r\n\r\nSee the Project Gutenberg license online.\r\n\r\n${chapterText('Bob',12)}\r\n\r\n`).join('')+`*** END OF THE PROJECT GUTENBERG EBOOK ${title.toUpperCase()} ***\r\n\r\nSection 1. Project Gutenberg-tm electronic works\r\n`;
// Official Project Gutenberg OPDS: search feed (no language/copyright flags) and one entry per book with Rights.
const OPDS_BOOKS={9101:{rights:'Public domain in the USA.',lang:'English'},9102:{rights:'Copyrighted. Read the copyright notice inside this book for details.',lang:'English'},9103:{rights:'Public domain in the USA.',lang:'French'},9104:{rights:'Public domain in the USA.',lang:'English'}};
const opdsSearch=q=>'<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>http://www.gutenberg.org/ebooks/search.opds/?query='+q+'</id><title>Books: '+q+'</title>'
  +'<entry><id>https://www.gutenberg.org/ebooks/authors/search.opds/?query='+q+'</id><title>Authors</title><content type="text">2 author names match your search.</content></entry>'
  +(q==='nothing'?'':[[9101,'Stub OPDS 9101','Arthur Conan Doyle'],[9102,'Copyrighted Watson','Someone Modern'],[9103,'Le Watson (French)','Auteur'],[9101,'Stub OPDS 9101','Arthur Conan Doyle']].map(([id,t,a])=>'<entry><id>https://www.gutenberg.org/ebooks/'+id+'.opds</id><title>'+t+'</title><content type="text">'+a+'</content></entry>').join(''))+'</feed>';
const opdsBook=id=>'<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Stub OPDS '+id+' by Arthur Conan Doyle</title><entry><title>Stub OPDS '+id+'</title><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Author: Doyle, Arthur Conan, 1859-1930</p><p>EBook No.: '+id+'</p><p>Language: '+OPDS_BOOKS[id].lang+'</p><p>Category: Text</p><p>Rights: '+OPDS_BOOKS[id].rights+'</p></div></content><id>urn:gutenberg:'+id+':2</id></entry></feed>';
async function startStub(){
  const hits={image:0,rss:0,article:0,search:0,single:0,text:0,evil:0,opds:0,opdsBook:0},state={fail:false,gutendexDown:false};
  const evil=http.createServer((req,res)=>{hits.evil++;res.end('evil');});
  await new Promise(r=>evil.listen(0,'127.0.0.1',r));
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://stub'),host='http://'+req.headers.host;
    const send=(code,type,text)=>{res.statusCode=code;res.setHeader('content-type',type);res.end(text);};
    if(state.fail)return send(503,'text/plain','down');
    const p=url.pathname;
    if(p.startsWith('/img/')||p.endsWith('.cover.medium.jpg')){
      hits.image++;
      if(p==='/img/away.png'){res.statusCode=302;res.setHeader('location','http://127.0.0.1:'+evil.address().port+'/a.png');return res.end();}
      if(p==='/img/fake.png')return send(200,'image/png','<html>not an image</html>');
      if(p==='/img/huge.png')return send(200,'image/png',Buffer.concat([PNG,Buffer.alloc(2*1024*1024)]));
      return send(200,'image/png',PNG);
    }
    if(p==='/api/zmg_pl-vomx-tpeymtm'){hits.rss++;return send(200,'application/rss+xml',rss([item(1001,'Brothers &amp; Planes').replace('</item>','<enclosure url="'+host+'/img/lead.png" type="image/png"/></item>'),item(1002,'Wire story'),item(1005,'Redirected story'),item(1006,'Evil redirect')]));}
    if(p==='/api/zmmpql-vomx-tpey-_q'){hits.rss++;return send(200,'application/rss+xml','<rss><channel></channel></rss>');}
    var m=p.match(/^\/a\/(\d+)\.html$/);
    if(m){
      hits.article++;
      if(m[1]==='1001')return send(200,'text/html',article('Brothers & Planes','<figure><img src="'+host+'/img/fig.png" alt="Glider"/><figcaption>The first glider</figcaption></figure>'));
      if(m[1]==='1002')return send(200,'text/html',article('Wire story','<p>WASHINGTON (AP) — Officials said the plan would go ahead on Monday.</p>'));
      if(m[1]==='1005'){res.statusCode=302;res.setHeader('location','/a/slug/1005.html');return res.end();}
      if(m[1]==='1006'){res.statusCode=302;res.setHeader('location','http://127.0.0.1:'+evil.address().port+'/a/1006.html');return res.end();}
      return send(404,'text/plain','missing');
    }
    if(p==='/a/slug/1005.html')return send(200,'text/html',article('Redirected story'));
    if(state.gutendexDown&&(p==='/books'||p.startsWith('/books/')))return send(503,'text/plain','gutendex down');
    if(p==='/ebooks/search.opds/'){hits.opds++;return send(200,'application/atom+xml',opdsSearch(url.searchParams.get('query')||''));}
    m=p.match(/^\/ebooks\/(\d+)\.opds$/);
    if(m){hits.opdsBook++;return OPDS_BOOKS[m[1]]?send(200,'application/atom+xml',opdsBook(m[1])):send(404,'text/plain','missing');}
    if(p==='/books'){
      hits.search++;
      const q=url.searchParams.get('search')||'';
      const file=id=>`${host}/cache/epub/${id}/pg${id}.txt`;
      const entry=(id,title,extra={})=>({id,title,authors:[{name:'Doyle, Arthur Conan'}],languages:['en'],copyright:false,download_count:100+id%7,formats:{'text/plain; charset=utf-8':file(id)},...extra});
      return send(200,'application/json',JSON.stringify({count:5,results:q==='nothing'?[]:[entry(9001,'Stub Holmes'),entry(9002,'Copyrighted Holmes',{copyright:true}),entry(9003,'Evil Holmes',{formats:{'text/plain; charset=utf-8':'http://127.0.0.1:'+evil.address().port+'/x.txt'}}),entry(9004,'Huge Holmes'),entry(1661,'Adventures of Stub Holmes')]}));
    }
    m=p.match(/^\/books\/(\d+)$/);
    if(m){
      hits.single++;
      const id=Number(m[1]);if(![9001,9003,9004].includes(id))return send(404,'application/json','{}');
      const file=id===9003?'http://127.0.0.1:'+evil.address().port+'/x.txt':`${host}/cache/epub/${id}/pg${id}.txt`;
      return send(200,'application/json',JSON.stringify({id,title:'Stub Holmes '+id,authors:[{name:'Doyle, Arthur Conan'}],languages:['en'],copyright:false,formats:{'text/plain; charset=utf-8':file}}));
    }
    m=p.match(/^\/cache\/epub\/(\d+)\/pg\d+\.txt$/);
    if(m){
      hits.text++;
      if(m[1]==='9004')return send(200,'text/plain','x'.repeat(3*1024*1024+10));
      const text=book(m[1]==='11'?"Alice's Adventures":'Stub Book '+m[1]);
      return send(200,'text/plain; charset=utf-8',m[1]==='9104'?text.replace('\r\n\r\nThis eBook','\r\nCopyrighted Project Gutenberg eBook\r\n\r\nThis eBook'):text);
    }
    send(404,'text/plain','not found');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  return {base:'http://127.0.0.1:'+server.address().port,hits,state,stop:()=>Promise.all([new Promise(r=>server.close(r)),new Promise(r=>evil.close(r))])};
}
module.exports={startStub};
