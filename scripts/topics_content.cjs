// Deterministic packaging of original, reviewed authoring data. No network/AI calls.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const catalog = require('../content/topics/catalog.json');
const core = require('./topic-authoring/core.cjs');
const batches = [require('./topic-authoring/batch1.cjs'),require('./topic-authoring/batch2.cjs'),require('./topic-authoring/batch3.cjs')];
const records = Object.assign({},...batches);
const out = {courses:[{id:'topic-foundations',slug:'topic-foundations',title:'Nền tảng theo 32 lĩnh vực',goal:'Từ vựng trong 160 ngữ cảnh Nghe–Đọc–Viết–Nói',description:'Nội dung tự soạn cho luyện ngôn ngữ. Học gói đầy đủ ở Chủ đề & lĩnh vực; các từ nền chung một lĩnh vực dùng lại cùng ID và lịch FSRS.',order:100}],course_lessons:[],course_words:[],items:[],tasks:[],topic_links:[]};
const courseId = out.courses[0].id;
const ids = new Set();
function ensure(condition,message) {if(!condition) throw new Error(message);}
function add(kind,topic,id,level) {out.topic_links.push({topic_id:topic,resource_type:kind,resource_id:id,level});}
function lesson(id,title,order,subtitle) {
  out.course_lessons.push({id,course_id:courseId,title,subtitle,emoji:'📚',image_url:null,order});
}
function word(id,lessonId,term,meaning,example,exampleVi,pos='noun / noun phrase') {
  ensure(!ids.has(id),`Duplicate authored ID ${id}`);ids.add(id);
  ensure(term&&meaning&&example.toLowerCase().includes(term.toLowerCase()),`Missing vocabulary example: ${id}/${term}`);
  out.course_words.push({id,lesson_id:lessonId,term,ipa:'',part_of_speech:pos,meaning_vi:meaning,example_en:example,example_vi:exampleVi,image_url:null});
}
const levels={university:3,finance:3,economics:3,law:3,science:3,engineering:3,architecture:3,space:3};
const voices=['en-US','en-GB','en-AU'];
// Keep acronyms (CVs, AI) intact when a title is reused inside a sentence.
const inline=title=>/^[A-Z]{2}/.test(title)?title:title.charAt(0).toLowerCase()+title.slice(1);
// Explicit sentence selection after reading the authored scenarios; all other
// supported claims are grounded in the final sentence of the short paragraph.
const claimSentence = {
  'shopping.retail-stores':2,'shopping.customer-service':0,'finance.bank-accounts':1,'law.privacy':1,
  'sports.sports':1,'media.fact-checking':1,'science.everyday-physics':1,'arts.music':1,
  'housing.green-living-spaces':1,'shopping.returns-and-warranties':1,'university.academic-integrity':1,
  'marketing.business-negotiation':1,'economics.supply-and-demand':1,'law.public-services':1,
  'wellbeing.stress':1,'environment.recycling':1,'energy.circular-economy':[0,1],
  'agriculture.agricultural-technology':1,'engineering.equipment-maintenance':[1,2],
  'architecture.repairs-and-renovation':1,'heritage.historical-events':1,'space.future-technology':1
};
for(const id of Object.keys(claimSentence))ensure(catalog.topics.some(t=>t.id===id),`Unknown evidence selection ${id}`);
let ordinal=0;
for (const domain of catalog.topic_domains) {
  const rows=records[domain.id], topics=catalog.topics.filter(t=>t.domain_id===domain.id);
  ensure(rows?.length===5&&topics.length===5,`Expected five authored topics: ${domain.id}`);
  const coreLesson=`topic-core-${domain.id}`;
  lesson(coreLesson,`${domain.name_vi} · từ nền`,domain.order*10,'10 từ nền dùng chung; mỗi entry giữ một lịch ôn khi xuất hiện trong nhiều chủ đề.');
  const coreIds=core[domain.id].trim().split('\n').map((line,i)=>{
    const [term,meaning,example]=line.split('|');const id=`${coreLesson}-v${i+1}`;
    word(id,coreLesson,term,meaning,example,`Ví dụ cho nghĩa “${meaning}” trong lĩnh vực ${domain.name_vi.toLowerCase()}.`,term==='academic'?'adjective':'noun / noun phrase');return id;
  });
  ensure(coreIds.length===10,`Expected ten core entries: ${domain.id}`);
  rows.forEach((row,i)=>{
    const t=topics[i], [glossary,reading,claim,wrong1,wrong2,earlier,final,reason]=row;
    const level=levels[domain.id]||2, prefix=`topic-${t.id}`, vocab=glossary.split(';').map(s=>s.split('='));
    ensure(vocab.length===5&&row.length===8&&row.every(Boolean),`Incomplete authoring: ${t.id}`);
    ensure(new Set([claim,wrong1,wrong2]).size===3&&earlier!==final,`Duplicate answer choices: ${t.id}`);
    const sentences=reading.match(/[^.!?]+[.!?]+/g)?.map(s=>s.trim())||[reading];
    lesson(prefix,t.title_vi,domain.order*10+i+1,`5 cụm từ riêng + 10 từ nền trong gói ${t.title_vi}; luyện đủ kỹ năng từ trang Chủ đề & lĩnh vực.`);
    const specificIds=vocab.map(([term,meaning],j)=>{
      const example=sentences.find(s=>s.toLowerCase().includes(term.toLowerCase()));
      ensure(example,`Phrase must occur in authored reading: ${t.id}/${term}`);
      const id=`${prefix}-v${j+1}`;
      word(id,prefix,term,meaning,example,`Trong ví dụ này, “${term}” mang nghĩa “${meaning}”.`);return id;
    });
    for(const id of [...coreIds,...specificIds]) add('course_word',t.id,id,level);
    add('course_lesson',t.id,coreLesson,level);add('course_lesson',t.id,prefix,level);
    const pivot=ordinal%3, options=[claim,wrong1,wrong2];for(let n=0;n<pivot;n++)options.push(options.shift());
    const answer=String.fromCharCode(65+options.indexOf(claim));
    // One retrieval question plus one comprehension question, with exact evidence.
    const chosen=vocab[i%vocab.length], evidence=sentences.find(s=>s.toLowerCase().includes(chosen[0].toLowerCase()));
    const claimSelection=claimSentence[t.id]??sentences.length-1;
    const claimEvidence=(Array.isArray(claimSelection)?claimSelection:[claimSelection]).map(n=>sentences[n]).join(' ');
    const readingId=`${prefix}-reading`;
    out.items.push({id:readingId,foundation:true,exam:'toeic',skill:'reading',section:'topic',level,title:`${t.title_vi} · Đọc`,topic:t.id,passages:[{label:t.title_en,text:reading}],questions:[
      {id:'r1',type:'gap',prompt:`Find the phrase in the text meaning “${chosen[1]}”. Copy the phrase.`,answer:chosen[0],explanation_vi:`Cụm “${chosen[0]}” diễn đạt nghĩa “${chosen[1]}” trong câu trích.`,evidence,skill_tag:'vocabulary_in_context',trap_vi:'Chọn đúng cụm trong ngữ cảnh, không chỉ một từ có nghĩa gần giống.'},
      {id:'r2',type:'mcq',prompt:'Which statement is supported by the text?',options,answer,explanation_vi:`Ý được hỗ trợ: ${claim} Đối chiếu câu bằng chứng; hai lựa chọn còn lại thay đổi hoặc khái quát quá mức thông tin.`,evidence:claimEvidence,skill_tag:'detail',trap_vi:'Phân biệt điều kiện, dự kiến và kết quả đã xác nhận; tránh lựa chọn tuyệt đối hóa.'}
    ],vocab:vocab.map(([word,meaning_vi])=>({word,meaning_vi}))});
    const spokenVariants=[
      [`I have a note about ${inline(t.title_en)}. The earlier plan was ${earlier}. Is that still correct?`,`No, please update it. The final plan is ${final}, because ${reason}.`,`Thanks. I will put the revised plan in the written summary so everyone has the same information.`],
      [`Could we confirm the arrangements for ${inline(t.title_en)}? My notes show ${earlier}.`,`Those notes are out of date. We have switched to ${final}, because ${reason}.`,`Understood. I will tell the other participants about the change rather than rely on the old notes.`],
      [`There is a change to our plan for ${inline(t.title_en)}. We originally discussed ${earlier}.`,`What should I record now?`,`Please record ${final}. The reason is that ${reason}. I will send a written confirmation after this call.`],
      [`I am checking the summary about ${inline(t.title_en)}. Has anything changed?`,`Yes. Instead of ${earlier}, the agreed plan is ${final}, because ${reason}.`,`Thank you for clarifying. I will use that information in the final summary.`]
    ];
    const lines=spokenVariants[ordinal%4].map((text,n)=>({speaker:n%2?'Coordinator':'Participant',voice:voices[(ordinal+n%2)%3],text}));
    const full=lines.map(l=>l.text).join(' '), finalLine=lines.find(l=>l.text.includes(final)).text;
    const listenId=`${prefix}-listening`, listenOptions=[final,earlier,'No final arrangement is mentioned.'];
    for(let n=0;n<(ordinal+1)%3;n++)listenOptions.push(listenOptions.shift());
    const reasonOptions=[reason,'The speakers give no reason.','The first speaker says that nothing has changed.'];
    for(let n=0;n<(ordinal+2)%3;n++)reasonOptions.push(reasonOptions.shift());
    out.items.push({id:listenId,foundation:true,exam:'toeic',skill:'listening',section:'topic',level,title:`${t.title_vi} · Nghe`,topic:t.id,audio_script:lines,questions:[
      {id:'l1',type:'mcq',prompt:'What is the final arrangement?',options:listenOptions,answer:String.fromCharCode(65+listenOptions.indexOf(final)),explanation_vi:`Kế hoạch cuối là “${final}”; “${earlier}” là thông tin cũ đã được sửa.`,evidence:finalLine,skill_tag:'detail',trap_vi:'Thông tin nghe đầu tiên là phương án cũ. Nghe tín hiệu sửa trước khi chọn.'},
      {id:'l2',type:'mcq',prompt:'Why was the arrangement changed?',options:reasonOptions,answer:String.fromCharCode(65+reasonOptions.indexOf(reason)),explanation_vi:`Lý do được nêu trực tiếp: “${reason}”. Câu bằng chứng chứa tín hiệu because hoặc the reason is that.`,evidence:finalLine,skill_tag:'purpose',trap_vi:'Có thay đổi được xác nhận; không chọn phương án phủ nhận lý do hoặc nói kế hoạch giữ nguyên.'}
    ],vocab:vocab.map(([word,meaning_vi])=>({word,meaning_vi}))});
    ensure(full.includes(final)&&full.includes(reason),'Missing spoken evidence');
    for(const [kind,id] of [['item',readingId],['item',listenId]])add(kind,t.id,id,level);
    const useful=[`The main issue is ...`,`According to the information provided, ...`,`A practical next step would be ...`,`Could you confirm whether ...`,...vocab.map(([term])=>term)];
    const promptBase=`Topic: ${t.title_en}.\nBackground: ${reading}\nUpdated arrangement: ${final}. Reason: ${reason}.`;
    const outline=`Nêu tình huống cụ thể → chọn một hướng xử lý và lý do → dùng chi tiết trong bài làm ví dụ → đề nghị xác nhận một thông tin còn cần kiểm tra. Không bịa dữ kiện, không biến tình huống học ngôn ngữ thành tư vấn chuyên môn.\nCụm từ: ${vocab.map(v=>v[0]).join('; ')}.`;
    const writingId=`${prefix}-writing`,speakingId=`${prefix}-speaking`;
    out.tasks.push({id:writingId,foundation:true,exam:'toeic',skill:'writing',section:'topic',level,title:`${t.title_vi} · Viết`,topic:t.id,prompt:`${promptBase}\nWrite an explanatory message to a classmate who missed the discussion. Summarise the important distinction in the background, explain the updated arrangement and its reason, and ask one relevant follow-up question. Use your own wording; do not copy the whole background.`,time_minutes:12,min_words:80,tips_vi:'Viết tin nhắn giải thích 80–120 từ, không theo format một đề thi chính thức. Dùng ít nhất hai cụm từ đúng ngữ cảnh; tự kiểm tra ý nào là dữ kiện và ý nào là đề xuất.',outline_vi:outline,useful_language:useful,samples:[{score:'Mẫu học nền tảng',text:`Hi Alex,\n\nHere is a summary of our discussion about ${inline(t.title_en)}. ${claim} This is an important distinction to keep in mind when explaining the example to someone else. It would be misleading to leave out the relevant condition or describe an uncertain outcome as guaranteed.\n\nThe updated arrangement is ${final}, because ${reason}. Please use the revised information rather than the earlier plan. Could you confirm that the written summary includes the change and let me know if any detail still needs clarification?\n\nThanks,\nSam`,comment_vi:'Một cách diễn đạt tham khảo: nêu ý có căn cứ, giải thích thay đổi và hỏi xác nhận. Không có một đáp án duy nhất; đối chiếu lại nội dung và dùng lời của bạn.'}],related:speakingId});
    out.tasks.push({id:speakingId,foundation:true,exam:'toeic',skill:'speaking',section:'topic',level,title:`${t.title_vi} · Nói`,topic:t.id,prompt:`${promptBase}\nExplain the situation to a partner. State one supported point, describe what changed and why, then suggest one question to clarify before acting.`,questions:[`What distinction matters in this example of ${inline(t.title_en)}?`,'What is the updated arrangement, and why did it change?','What would you check next, and why?'],prep_seconds:30,response_seconds:75,min_words:60,tips_vi:'Chuẩn bị 30 giây, nói khoảng 60–90 giây. Trả lời bằng ý → lý do → ví dụ. Nghe lại bản ghi; transcript không đánh giá được phát âm hay ngắt nghỉ thật.',outline_vi:outline,useful_language:useful,samples:[{score:'Mẫu học nền tảng',text:`I would explain the example by starting with this point: ${claim} The wording matters because a plan, a condition and a confirmed result are not always the same thing. For the updated arrangement, we should record ${final}, because ${reason}. I would check that the other participants have received the change before acting on the original message. My follow-up question would be whether the written confirmation is ready and who will share it.`,comment_vi:'Mẫu tổ chức ý cho nói lại bằng lời của mình. Hãy thêm câu hỏi riêng liên quan tình huống; không học thuộc toàn đoạn.'}],related:writingId});
    add('task',t.id,writingId,level);add('task',t.id,speakingId,level);ordinal++;
  });
}
// Explicit, contextual links to imported lessons; they are references, not new authored units.
const sourceLessons={family:[0,253],food:[3,661],housing:[2,371],shopping:[3,181],travel:[0,161],transport:[0,690],learning:[0,35],university:[1,34],careers:[3,176],workplace:[1,175],business:[4,426],marketing:[0,428],finance:[0,436],economics:[1,423],law:[1,431],health:[0,662],wellbeing:[0,666],sports:[0,876],technology:[0,826],media:[1,1109],environment:[0,540],energy:[0,409],agriculture:[0,487],engineering:[0,516],architecture:[0,557],arts:[0,796],heritage:[4,602],community:[2,397],space:[1,415],communication:[1,373]};
for(const [domain,[n,id]]of Object.entries(sourceLessons)) {
  const topic=catalog.topics.filter(t=>t.domain_id===domain)[n];add('course_lesson',topic.id,`mochi-lesson-${id}`,levels[domain]||2);
}
// Selected source entries were checked in context, not tagged by incidental text.
const importedWords=require('../content/englishmomo/course_words.json').course_words;
for(const [domain,n,lessonNumber,term]of [
  ['family',0,253,'sibling'],['family',0,253,'immediate family'],
  ['travel',1,161,'homestay'],['transport',1,690,'get on a bus'],
  ['learning',0,35,'classroom'],['university',1,34,'credit'],
  ['careers',3,176,'newcomer'],['workplace',1,175,'arrange a meeting'],
  ['business',4,426,'strategy'],['marketing',0,428,'brand'],
  ['finance',0,436,'transaction'],['economics',1,423,'inflation'],
  ['law',1,431,'obligation'],['wellbeing',0,666,'cool down'],
  ['sports',0,876,'badminton'],['media',1,1109,'cross-check'],
  ['energy',0,409,'solar panel'],['agriculture',0,487,'yield'],
  ['arts',0,796,'composer'],['heritage',4,602,'intact'],
  ['community',2,397,'donation'],['space',1,415,'astronaut'],
  ['communication',1,373,'compliment']
]) {
  const w=importedWords.find(w=>w.lesson_id===`mochi-lesson-${lessonNumber}`&&w.term===term);
  ensure(w,`Missing curated source entry ${lessonNumber}/${term}`);
  const topic=catalog.topics.filter(t=>t.domain_id===domain)[n];add('course_word',topic.id,w.id,levels[domain]||2);
}
// Native exam items retain their exam, format, scoring and original IDs.
for(const [domain,n,kind,id]of [
  ['daily-life',0,'task','ielts-s-p1-02'],['food',1,'task','ielts-s-p1-04'],
  ['housing',2,'item','toeic-r-p7-s02'],['shopping',2,'item','toeic-l-p3-012'],
  ['travel',0,'item','toeic-l-p3-006'],['transport',1,'item','toeic-r-p6-004'],
  ['university',1,'item','toeic-r-p7-s09'],['careers',2,'item','toeic-r-p7-s03'],
  ['careers',3,'item','toeic-l-p3-007'],['workplace',1,'item','toeic-l-p3-002'],
  ['workplace',2,'task','toeic-w-op-001'],['marketing',2,'item','toeic-l-p3-003'],
  ['finance',0,'item','toeic-l-p3-010'],['sports',1,'item','toeic-l-p3-011'],
  ['technology',0,'item','toeic-l-p3-008'],['arts',2,'item','toeic-r-p7-s05'],
  ['heritage',1,'item','toeic-l-p3-013'],['community',2,'task','toeic-w-email-004']
]) {
  const topic=catalog.topics.filter(t=>t.domain_id===domain)[n];add(kind,topic.id,id,levels[domain]||2);
}
ensure(ordinal===160,'Expected 160 complete authored packages');
out._provenance={kind:'original-authored-foundation',authored_at:'2026-12-22',authoring_files:['scripts/topic-authoring/core.cjs','scripts/topic-authoring/batch1.cjs','scripts/topic-authoring/batch2.cjs','scripts/topic-authoring/batch3.cjs'],notes_vi:'320 từ nền dùng chung + 800 cụm từ theo chủ đề; 320 bài Nghe/Đọc ngắn + 320 task Viết/Nói. Các liên kết EnglishMoMo là tham khảo, không đếm thành bài mới. Bài mới được loại khỏi chọn đề thi và không quy đổi điểm thi. Ví dụ tiếng Việt là chú giải nghĩa trong câu, không phải bản dịch toàn câu.'};
const file=path.join(root,'content/topics/foundation.json');
if(process.argv.includes('--check'))ensure(fs.readFileSync(file,'utf8')===JSON.stringify(out,null,2)+'\n','foundation.json is out of date');
else fs.writeFileSync(file,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({domains:32,topics:ordinal,words:out.course_words.length,items:out.items.length,tasks:out.tasks.length,links:out.topic_links.length}));
