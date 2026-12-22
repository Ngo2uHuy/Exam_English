// Browser contract tests use a local fixture API; they do not execute Rust or call AI.
// Requires playwright or playwright-core (PLAYWRIGHT_MODULE may point to an installation).
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
// Valid silent audio lets the browser load the simulated recording normally.
const silentWav = Buffer.alloc(1644);
silentWav.write('RIFF',0); silentWav.writeUInt32LE(1636,4); silentWav.write('WAVEfmt ',8);
silentWav.writeUInt32LE(16,16); silentWav.writeUInt16LE(1,20); silentWav.writeUInt16LE(1,22);
silentWav.writeUInt32LE(8000,24); silentWav.writeUInt32LE(16000,28);
silentWav.writeUInt16LE(2,32); silentWav.writeUInt16LE(16,34);
silentWav.write('data',36); silentWav.writeUInt32LE(1600,40);

let server, browser, base;
const question = {id:'q1',prompt:'When does the office open?',labels:['A','B'],options:['At nine.','At ten.']};
const item = {id:'read-1',exam:'toeic',skill:'reading',section:'part7_single',title:'Office hours',context:'',passages:[{label:'Notice',text:'The office opens at nine.'}],questions:[question],audio_script:[],vocab:[{word:'office',meaning_vi:'văn phòng'}]};
const listening = {...item,id:'listen-1',skill:'listening',section:'part2',title:'Office conversation',passages:[],options_audio_only:true,audio_script:[{speaker:'A',voice:'en-US',text:'When does the office open?'}]};
const task = {id:'write-1',exam:'toeic',skill:'writing',section:'w_email',title:'Reply to an email',prompt:'Reply to the customer.',data:null,questions:[],useful_language:['Thank you for'],tips_vi:'Nêu lý do.',outline_vi:'Mở đầu → trả lời → kết',time_minutes:10,min_words:20};
const entry = {word:'office',meaning_vi:'văn phòng',ipa:'/ˈɒfɪs/',pos:'n',example:'The office opens at nine.',example_vi:'Văn phòng mở lúc chín giờ.',collocations:['head office']};
const heuristic = {band_range:{low:4,high:6},criteria:{task_response:{low:4,high:6},pronunciation:null},feedback_vi:['Khoảng tham khảo từ văn bản.'],errors:[],focused_errors:[],corrected_text:'Thank you.',next_exercises:['Thêm ví dụ.']};
const metrics = {word_count:20,paragraphs:1,wpm:120,fillers:1,duration_sec:10};
let requests = [], saved = {}, due = true, attempts = new Map(), nextId = 10, submissions = new Map(), deadlineSeconds = 60, failDraft = false;

function testView(attempt) {
  return {...attempt,server_now:Math.floor(Date.now()/1000),items:[attempt.skill === 'listening' ? {...listening,audio_script:[],questions:[{...question,prompt:'',options:[]}]} : {...item,audio_script:[]}],audio_claimed:attempt.audio_claimed || [],answers:attempt.answers || {},duration_sec:60};
}

before(async () => {
  server = http.createServer(async (req,res) => {
    const url = new URL(req.url,'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      const name = {'/':'index.html','/experience.js':'experience.js','/reading.js':'reading.js','/reports.js':'reports.js','/roadmap.js':'roadmap.js','/app.js':'app.js','/style.css':'style.css'}[url.pathname];
      if (!name) { res.writeHead(404).end(); return; }
      res.setHeader('Content-Type',name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      res.end(fs.readFileSync(path.join(__dirname,'../static',name))); return;
    }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const input = raw ? JSON.parse(raw) : null, method = req.method;
    requests.push({url:url.pathname,method,input});
    res.setHeader('Content-Type','application/json');
    function send(body,status = 200) { res.writeHead(status).end(JSON.stringify(body)); }
    if (method !== 'GET' && req.headers['x-exam-request'] !== '1') return send({error:'Missing header'},403);
    if (url.pathname === '/api/me') return send({id:1,display_name:'Learner'});
    if (url.pathname === '/api/profile') return send({exam:'toeic',target:750,daily_minutes:45});
    if (url.pathname === '/api/progress') return send({attempts:0,total:0,correct:0,history:[]});
    if (url.pathname === '/api/dashboard') return send({profile:{exam:'toeic',target:750},plan:{phase:'Nền tảng',tasks:[{id:1,kind:'srs',title:'Ôn từ',minutes:9,done:false,payload:{skill:'reading'}}]},streak:2,srs_due:1,errors_due:1,weak_tags:[],overall_estimate:null});
    if (url.pathname === '/api/plan/1/done') return send({ok:true});
    if (url.pathname === '/api/catalog') return send({sections:[{skill:'reading',section:'part7_single',name_vi:'Part 7',items:1,questions:1},{skill:'listening',section:'part2',name_vi:'Part 2',items:1,questions:1}]});
    if (url.pathname === '/api/practice') return send({attempt_id:input.skill === 'listening' ? 2 : 1,item:input.skill === 'listening' ? listening : item});
    if (url.pathname === '/api/practice/2/submit') return send({correct:1,total:1,score:{value:495,note_vi:'Ước tính'},feedback:[{id:'q1',response:'A',answer:'A',correct:true,explanation_vi:'Mở lúc chín.'}]});
    if (url.pathname === '/api/practice/1/submit') {
      if (!input.evidence?.q1) return send({error:'Thiếu bằng chứng'},400);
      return send({correct:1,total:1,score:{value:495,note_vi:'Ước tính'},feedback:[{id:'q1',response:input.answers.q1,answer:'A',correct:true,explanation_vi:'Mở lúc chín.',evidence:'The office opens at nine.',selected_evidence:input.evidence.q1,evidence_match:true}]});
    }
    if (url.pathname === '/api/srs') return send(method === 'GET' ? {cards:due ? [{word:'office',direction:'vi_en',version:1,entry,context:'head office',due_at:'2026-12-21'}] : []} : {ok:true});
    if (url.pathname === '/api/srs/review') { due = false; return send({version:2,due_at:'2026-12-22'}); }
    if (url.pathname === '/api/vocab') return send({total:1,words:[entry]});
    if (url.pathname === '/api/errors') return send({errors:[{item_id:item.id,question_id:'q1',item,stage:0,due:true,due_at:'2026-12-21'}]});
    if (url.pathname === '/api/errors/review') return send({correct:true,answer:'A',explanation_vi:'Mở lúc chín.',evidence:'The office opens at nine.',resolved:false,due_at:'2026-12-24'});
    if (url.pathname === '/api/tasks') return send({tasks:[{...task,...(url.searchParams.get('skill') === 'speaking' ? {id:'speak-1',skill:'speaking',title:'Talk about your office',prep_seconds:30,response_seconds:60} : {})}]});
    if (url.pathname === '/api/submissions') {
      if (method === 'GET') return send({submissions:[...submissions.values()].map(s => ({...s,exam:s.task.exam,skill:s.task.skill,section:s.task.section,created_at:'2026-12-21'}))});
      const id = submissions.size + 1, parent = submissions.get(input.parent_id);
      const data = {id,text:input.text,task:{...task,id:input.task_id,skill:input.task_id === 'speak-1' ? 'speaking' : 'writing'},samples:[{score:'6.5',text:'Sample reply.',comment_vi:'Bài mẫu.'}],metrics,heuristic,parent_id:input.parent_id || null,comparison:parent ? {before_metrics:parent.metrics,before_heuristic:parent.heuristic,after_metrics:metrics,after_heuristic:heuristic} : null};
      submissions.set(id,data); return send(data);
    }
    if (/^\/api\/submissions\/\d+$/.test(url.pathname)) return send(submissions.get(Number(url.pathname.split('/').pop())));
    if (url.pathname === '/api/ai/status') return send({enabled:true,remaining:2,daily_limit:2});
    if (url.pathname.endsWith('/ai')) return send({grade:{criteria:[],errors:[],exercises:[],upgraded_text:'Improved reply.',limitations_vi:'Ước tính'}});
    if (url.pathname === '/api/reflections') return send({ok:true});
    if (url.pathname === '/api/dictation') return send({accuracy:.8,diff:[{expected:'opens',actual:'open',category:'ending_spelling'}],note_vi:'So khớp văn bản.'});
    if (url.pathname === '/api/tests') {
      if (method === 'GET') return send({attempts:[...attempts.values()].reverse().map(a=>({id:a.attempt_id,kind:'mock_mini',skill:a.skill,started_at:'2026-12-22',finished_at:a.result?'2026-12-22':null,total:1,correct:a.result?1:0})),total:attempts.size});
      const attempt = {attempt_id:++nextId,exam:'toeic',skill:input.skill,mode:input.mode,deadline:Math.floor(Date.now()/1000) + deadlineSeconds,result:null,answers:{}};
      attempts.set(attempt.attempt_id,attempt); return send(testView(attempt));
    }
    const match = url.pathname.match(/^\/api\/tests\/(\d+)(?:\/(draft|submit|audio))?$/);
    if (match) {
      const attempt = attempts.get(Number(match[1]));
      if (match[2] === 'audio') {
        if (attempt.audio_claimed?.length) return send({error:'Đã cấp audio'},409);
        attempt.audio_claimed = [listening.id]; return send({audio_script:listening.audio_script,questions:[question]});
      }
      if (match[2] === 'draft') {
        if (failDraft) return send({error:'Test network failure'},503);
        await new Promise(resolve => setTimeout(resolve,30));
        attempt.answers = input.answers; saved = input.answers; return send({saved:true,deadline:attempt.deadline});
      }
      if (match[2] === 'submit') {
        const expired = Date.now()/1000 >= attempt.deadline;
        const answers = expired ? attempt.answers : input.answers;
        attempt.result = {attempt_id:attempt.attempt_id,correct:1,total:1,score:{value:495,note_vi:'Ước tính'},scores:{reading:{correct:1,total:1,score:{value:495}}},feedback:[{item_id:item.id,id:'q1',response:answers[item.id]?.q1 || '',answer:'A',correct:true,explanation_vi:'Mở lúc chín.'}],expired,note_vi:'Tham khảo'};
        return send(attempt.result);
      }
      return send(testView(attempt));
    }
    send({error:`Unhandled ${method} ${url.pathname}`},404);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {})});
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function page() {
  const context = await browser.newContext({viewport:{width:1100,height:850}});
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(7000);
  page.on('pageerror',error => errors.push(error.message));
  await page.addInitScript(wav => {
    window.__spoken = []; window.__tracksStopped = 0;
    window.speechSynthesis.cancel = () => {};
    window.speechSynthesis.getVoices = () => [];
    window.speechSynthesis.speak = utterance => { window.__spoken.push(utterance.text); queueMicrotask(() => utterance.onend?.()); };
    navigator.mediaDevices.getUserMedia = async () => ({getTracks:() => [{stop:() => window.__tracksStopped++}]});
    window.MediaRecorder = class {
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/wav'; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable?.({data:new Blob([new Uint8Array(wav)],{type:'audio/wav'})}); queueMicrotask(() => this.onstop?.()); }
    };
  },Array.from(silentWav));
  await page.goto(base);
  await page.getByRole('heading',{name:'Chào Learner!'}).waitFor();
  return {page,async close() { await context.close(); assert.deepEqual(errors,[]); }};
}

test('curated paraphrase suggestion requires context confirmation before saving source to SRS',async () => {
  const session=await page(),p=session.page;
  try {
    const before=requests.filter(r=>r.url==='/api/srs' && r.method==='POST').length;
    await p.evaluate(item => {
      item.questions[0].prompt='Where can visitors buy tickets?';
      item.passages=[{text:'Visitors can purchase tickets at the office.'}];
      renderAttempt({attempt_id:1,item,result:{correct:1,total:1,score:{value:495,note_vi:'Ước tính'},feedback:[{id:'q1',response:'A',answer:'A',correct:true,explanation_vi:'Mua vé tại văn phòng.',evidence:'Visitors can purchase tickets at the office.'}]}});
    },item);
    await p.getByText('Gợi ý: buy tickets ↔ purchase tickets',{exact:true}).click();
    const suggestion=p.locator('details').filter({has:p.locator('summary').filter({hasText:'Gợi ý: buy tickets ↔ purchase tickets'})});
    const save=suggestion.getByRole('button',{name:'Xác nhận & lưu hai chiều vào SRS'});
    assert.equal(await save.isDisabled(),true);
    assert.equal(requests.filter(r=>r.url==='/api/srs' && r.method==='POST').length,before);
    const confirmation=suggestion.getByLabel('Tôi đã đối chiếu ngữ cảnh và xác nhận hai cách diễn đạt tương đương');
    await confirmation.check();
    await suggestion.getByLabel('Nghĩa tiếng Việt hoặc cách diễn đạt tương đương').fill('mua vé ↔ purchase tickets');
    assert.equal(await save.isDisabled(),true);
    await confirmation.check(); await save.click();
    await suggestion.getByText('Đã lưu hai chiều.',{exact:false}).waitFor();
    const saved=requests.filter(r=>r.url==='/api/srs' && r.method==='POST').at(-1).input;
    assert.equal(saved.word,'buy tickets'); assert.equal(saved.source_item,'read-1');
    assert.match(saved.context,/Where can visitors buy tickets/); assert.match(saved.context,/purchase tickets at the office/);
  } finally { await session.close(); }
});

test('dashboard, reading evidence, contextual SRS and error review',async () => {
  const session = await page(), p = session.page;
  try {
    await p.getByText('Chuỗi học 2 ngày',{exact:false}).waitFor();
    await p.getByRole('button',{name:'Luyện tập',exact:true}).click();
    await p.locator('.card').filter({has:p.getByRole('heading',{name:'Part 7',exact:true})}).getByRole('button',{name:'Luyện phần này →'}).click();
    await p.getByLabel('A. At nine.',{exact:true}).check();
    await p.locator('textarea').fill('The office opens at nine.');
    await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await p.getByText('khớp bằng chứng',{exact:false}).waitFor();
    assert.equal(requests.find(r => r.url === '/api/practice/1/submit').input.evidence.q1,'The office opens at nine.');
    await p.getByRole('button',{name:'office · văn phòng',exact:true}).click();
    await p.getByText('Đã thêm office.',{exact:false}).waitFor();
    assert.equal(requests.filter(r => r.url === '/api/srs' && r.method === 'POST').at(-1).input.word,'office');
    await p.getByRole('button',{name:'Ôn flashcard',exact:true}).click();
    await p.getByRole('heading',{name:'văn phòng',exact:true}).waitFor();
    assert.equal(await p.getByRole('button',{name:'Rất dễ',exact:true}).isVisible(),false);
    await p.getByRole('button',{name:'Lật thẻ'}).click(); await p.getByRole('button',{name:'Rất dễ',exact:true}).click();
    await p.getByRole('heading',{name:'Đã ôn hết lượt này'}).waitFor();
    assert.equal(requests.find(r => r.url === '/api/srs/review').input.direction,'vi_en');
    await p.getByRole('button',{name:'Sổ lỗi sai',exact:true}).click();
    await p.locator('#view details summary').click();
    await p.getByLabel('A. At nine.',{exact:true}).check();
    await p.getByRole('button',{name:'Trả lời & đối chiếu'}).click();
    await p.getByText('Ôn tiếp: 2026-12-24').waitFor();
  } finally { await session.close(); }
});

test('writing feedback, explicit AI, and revision comparison',async () => {
  const session = await page(), p = session.page;
  try {
    await p.getByRole('button',{name:'Luyện Viết',exact:true}).click();
    await p.getByRole('button',{name:'Mở đề',exact:true}).click();
    assert.equal(await p.getByText('Sample reply.',{exact:true}).count(),0);
    await p.getByLabel('Bài làm',{exact:true}).fill('Thank you for your email. I can help with your office reservation. Please send the date and time you prefer.');
    for (const check of await p.locator('form input[type=checkbox][required]').all()) await check.check();
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.getByRole('heading',{name:'Phản hồi bài làm'}).waitFor();
    await p.getByRole('button',{name:'Gửi bài & chấm AI (có phí)'}).waitFor();
    assert.equal(requests.filter(r => r.url.endsWith('/ai')).length,0);
    await p.getByRole('button',{name:'Gửi bài & chấm AI (có phí)'}).click();
    await p.getByRole('heading',{name:'Phản hồi AI (tham khảo)'}).waitFor();
    await p.getByRole('button',{name:'Sửa bài & nộp phiên bản tiếp theo'}).click();
    await p.getByLabel('Bài làm',{exact:true}).fill('Thank you for your email. Here is my revised reply.');
    for (const check of await p.locator('form input[type=checkbox][required]').all()) await check.check();
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.getByRole('heading',{name:'So sánh trước → sau'}).waitFor();
    assert.equal(requests.filter(r => r.url === '/api/submissions' && r.method === 'POST').at(-1).input.parent_id,1);
  } finally { await session.close(); }
});

test('recording requires stopping before submit and releases tracks on navigation',async () => {
  const session = await page(), p = session.page;
  try {
    await p.getByRole('button',{name:'Luyện Nói',exact:true}).click(); await p.getByRole('button',{name:'Mở đề',exact:true}).click();
    await p.getByRole('button',{name:'● Ghi âm',exact:true}).click();
    await p.waitForFunction(() => document.querySelector('audio') && [...document.querySelectorAll('button')].find(b => b.textContent === '● Ghi âm').disabled);
    await p.getByLabel('Transcript có thể chỉnh sửa',{exact:true}).fill('I work in a small office.');
    await p.getByLabel('Thời lượng thực hành (giây)').fill('1');
    for (const check of await p.locator('input[type=checkbox][required]').all()) await check.check();
    const submitted = requests.filter(r => r.url === '/api/submissions' && r.method === 'POST').length;
    await p.getByRole('button',{name:'Nộp & nhận phản hồi offline'}).click();
    await p.getByText('Dừng ghi và nghe lại bản ghi trước khi nộp.',{exact:true}).waitFor();
    assert.equal(requests.filter(r => r.url === '/api/submissions' && r.method === 'POST').length,submitted);
    await p.getByRole('button',{name:'Dừng ghi',exact:true}).click();
    await p.getByRole('link',{name:'Tải bản ghi'}).waitFor();
    assert.ok(Number(await p.getByLabel('Thời lượng thực hành (giây)').inputValue()) > 0);
    assert.ok(await p.evaluate(() => window.__tracksStopped > 0));
    await p.getByRole('button',{name:'● Ghi âm',exact:true}).click();
    const before = await p.evaluate(() => window.__tracksStopped);
    await p.getByRole('button',{name:'Tổng quan',exact:true}).click();
    await p.getByRole('heading',{name:'Chào Learner!'}).waitFor();
    assert.ok(await p.evaluate(() => window.__tracksStopped) > before);
  } finally { await session.close(); }
});

test('mock drafts persist across reload and manual submit waits for save',async () => {
  deadlineSeconds = 60; saved = {};
  const session = await page(), p = session.page;
  try {
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click();
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.getByLabel('A. At nine.',{exact:true}).check();
    await p.getByText('Đã lưu nháp trên server',{exact:true}).waitFor();
    await p.reload(); await p.locator('main h1').waitFor(); await p.evaluate(() => { location.hash = '#/dashboard'; }); await p.getByRole('heading',{name:'Chào Learner!'}).waitFor();
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click();
    await p.getByRole('button',{name:new RegExp(`^#${nextId} ·`)}).click();
    assert.equal(await p.getByLabel('A. At nine.',{exact:true}).isChecked(),true);
    await p.getByLabel('B. At ten.',{exact:true}).check();
    await p.getByRole('button',{name:'Nộp bài',exact:true}).click();
    await p.getByRole('heading',{name:'1/1 câu đúng'}).waitFor();
    assert.equal(saved[item.id].q1,'B');
    assert.equal(requests.filter(r => r.url.endsWith('/submit') && r.url.includes('/tests/')).at(-1).input.answers[item.id].q1,'B');
  } finally { await session.close(); }
});

test('failed draft blocks navigation until retry succeeds',async () => {
  deadlineSeconds = 60;
  const session = await page(), p = session.page;
  try {
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click(); await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    failDraft = true;
    await p.getByLabel('A. At nine.',{exact:true}).check();
    await p.getByText('Chưa lưu được nháp. Giữ trang mở và thử lại.').waitFor();
    await p.getByRole('button',{name:'Tổng quan',exact:true}).click();
    assert.equal(await p.getByRole('heading',{name:`Bài thi #${nextId}`,exact:true}).isVisible(),true);
    failDraft = false;
    await p.getByRole('button',{name:'Tổng quan',exact:true}).click();
    await p.getByRole('heading',{name:'Chào Learner!'}).waitFor();
    assert.equal(saved[item.id].q1,'A');
  } finally { failDraft = false; await session.close(); }
});

test('deadline submits automatically from saved drafts and mobile layout fits',async () => {
  deadlineSeconds = 3;
  const session = await page(), p = session.page;
  try {
    await p.setViewportSize({width:390,height:844});
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click(); await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.getByLabel('A. At nine.',{exact:true}).check();
    await p.getByRole('heading',{name:'1/1 câu đúng'}).waitFor();
    await p.getByText('Hết giờ: chấm theo nháp đã lưu.',{exact:false}).waitFor();
    const submission = requests.filter(r => r.url.endsWith('/submit') && r.url.includes('/tests/')).at(-1);
    assert.deepEqual(submission.input.answers,{});
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true);
  } finally { await session.close(); }
});

test('listening reveals transcript after practice and supports dictation and shadowing',async () => {
  const session = await page(), p = session.page;
  try {
    await p.getByRole('button',{name:'Luyện tập',exact:true}).click();
    await p.locator('.card').filter({has:p.getByRole('heading',{name:'Part 2',exact:true})}).getByRole('button',{name:'Luyện phần này →'}).click();
    assert.equal(await p.getByText('When does the office open?',{exact:true}).count(),0);
    await p.getByRole('button',{name:'▶ Phát bài nghe'}).click();
    await p.waitForFunction(() => window.__spoken.includes('A. At nine.') && window.__spoken.includes('B. At ten.'));
    await p.getByLabel('A',{exact:true}).check();
    await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await p.getByRole('heading',{name:'Nghe lại → chép chính tả → shadowing'}).waitFor();
    await p.getByText('Transcript',{exact:true}).click();
    await p.getByRole('button',{name:'▶ Nghe kèm transcript'}).click();
    assert.ok(await p.locator('.transcript-active').count());
    await p.getByLabel('Chép lại câu bạn nghe được',{exact:true}).fill('When does the office open');
    await p.getByRole('button',{name:'Đối chiếu',exact:true}).click();
    await p.getByText('Khớp văn bản: 80%').waitFor();
    const sent = requests.filter(r => r.url === '/api/dictation').at(-1).input;
    assert.equal(sent.item_id,listening.id); assert.equal(sent.line_index,0);
    await p.getByRole('button',{name:'● Ghi âm'}).click();
    await p.getByRole('button',{name:'Dừng ghi'}).click(); await p.getByRole('link',{name:'Tải bản ghi'}).waitFor();
  } finally { await session.close(); }
});

test('transcript evidence and distractor labels survive the active speech highlight',async () => {
  const session=await page(),p=session.page;
  try {
    await p.getByRole('button',{name:'Luyện tập',exact:true}).click();
    await p.locator('.card').filter({has:p.getByRole('heading',{name:'Part 2',exact:true})}).getByRole('button',{name:'Luyện phần này →'}).click();
    assert.equal(await p.locator('.transcript-evidence,.transcript-distractor').count(),0);
    await p.getByRole('button',{name:'Nộp bài & xem lời giải'}).click();
    await p.getByText('Transcript',{exact:true}).click();
    assert.equal(await p.locator('.transcript-evidence').count(),1);
    assert.equal(await p.locator('.transcript-distractor').count(),1);
    await p.getByRole('button',{name:'▶ Nghe kèm transcript'}).click();
    await p.waitForFunction(()=>document.querySelector('.transcript-distractor.transcript-active'));
    assert.equal(await p.locator('.transcript-evidence').count(),1);
    await p.getByText('Bằng chứng/đáp án · Câu 1',{exact:true}).waitFor();
    await p.getByText('Trùng phương án nhiễu · Câu 1',{exact:true}).waitFor();
  } finally {await session.close();}
});

test('mock audio claims once and includes the audio-only choices in speech',async () => {
  deadlineSeconds = 60;
  const session = await page(), p = session.page;
  try {
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click();
    await p.getByLabel('Kỹ năng',{exact:true}).selectOption('listening');
    await p.getByRole('button',{name:'Bắt đầu bài mới'}).click();
    await p.getByRole('button',{name:'▶ Nghe một lượt',exact:true}).click();
    await p.waitForFunction(() => window.__spoken.includes('A. At nine.') && window.__spoken.includes('B. At ten.'));
    assert.equal(await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).isDisabled(),true);
    assert.equal(await p.getByText('At nine.',{exact:true}).count(),0);
    const id = nextId;
    await p.getByRole('button',{name:'Tổng quan',exact:true}).click();
    await p.getByRole('button',{name:'Thi thử & chẩn đoán',exact:true}).click();
    await p.getByRole('button',{name:new RegExp(`^#${id} ·`)}).click();
    assert.equal(await p.getByRole('button',{name:'Đã cấp audio · không phát lại'}).isDisabled(),true);
    assert.equal(requests.filter(r => r.url === `/api/tests/${id}/audio`).length,1);
  } finally { await session.close(); }
});
