// Original exercises: each topic has contrastive choice, sentence building and
// targeted correction. Answers are withheld by the server until submission.
const fs=require('node:fs'),path=require('node:path');
const topics=[
['agreement','Hòa hợp chủ ngữ – động từ',1,'Xác định chủ ngữ chính: I am; he/she/it is/has; you/we/they are/have. Cụm đi kèm không đổi số của chủ ngữ.',
[
['The list of rooms ___ on the desk.','is','are','be','Chủ ngữ là list (số ít), không phải rooms trong cụm of rooms.','are dùng với chủ ngữ số nhiều; be không đứng một mình ở hiện tại đơn.'],
['Both assistants ___ access badges.','have','has','having','Both assistants là chủ ngữ số nhiều nên dùng have.','has đi với ngôi ba số ít; having cần cấu trúc có trợ động từ phù hợp.'],
['My brother ___ not ready yet.','is','are','am','My brother tương ứng he, dùng is.','are đi với you/we/they; am đi với I.']
],[
['The two reports|are|ready.','The two reports là số nhiều, dùng are.'],
['The manager|has|a new assistant.','The manager là số ít, dùng has.'],
['The key to these rooms|is|missing.','Chủ ngữ chính key là số ít, dù rooms ở gần động từ.']
],[
['She have a meeting today.','She has a meeting today.','She là ngôi ba số ít: have → has.'],
['The windows is open.','The windows are open.','Windows là số nhiều: is → are.'],
['The information are useful.','The information is useful.','Information không đếm được, dùng động từ số ít.']
]],
['present','Hiện tại đơn và thói quen',1,'Thói quen dùng hiện tại đơn. Ngôi ba số ít thêm -s/-es; sau does/does not dùng động từ nguyên mẫu.',
[
['Lan usually ___ to work by bus.','goes','go','going','Lan là ngôi ba số ít; usually chỉ thói quen.','go dùng với I/you/we/they; going cần trợ động từ.'],
['He does not ___ coffee.','drink','drinks','drank','Sau does not, động từ trở về nguyên mẫu drink.','Không thêm -s lần nữa sau does; drank là quá khứ.'],
['___ your sister work here?','Does','Do','Is','Câu hỏi hiện tại đơn với your sister dùng Does + chủ ngữ + động từ nguyên mẫu.','Do dùng với chủ ngữ số nhiều; Is không đi trực tiếp với work nguyên mẫu trong câu này.']
],[
['My sister|checks|her email|every morning.','My sister số ít nên check thêm -s; every morning nêu thói quen.'],
['They|do not|work|on Sundays.','They dùng do not + nguyên mẫu work.'],
['Does|the shop|open|at nine?','Sau Does dùng open, không dùng opens.']
],[
['He go to school every day.','He goes to school every day.','He cần goes trong hiện tại đơn.'],
['She does not likes tea.','She does not like tea.','Does not đã mang dấu hiệu ngôi; likes trở về like.'],
['Do your father work here?','Does your father work here?','Your father là số ít, dùng Does.']
]],
['past','Quá khứ đơn',1,'Sự việc đã kết thúc ở quá khứ dùng dạng quá khứ; sau did/did not dùng nguyên mẫu, không chia quá khứ lần nữa.',
[
['We ___ the museum yesterday.','visited','visit','visiting','Yesterday định vị một việc đã kết thúc: visited.','visit là hiện tại/nguyên mẫu; visiting không tự làm động từ chính ở đây.'],
['Did she ___ the message?','receive','received','receives','Did + chủ ngữ + receive nguyên mẫu.','Không dùng received hoặc receives sau did.'],
['They ___ home early last night.','went','go','gone','Quá khứ của go là went.','gone cần trợ động từ trong cấu trúc hoàn thành; last night ở đây dùng went.']
],[
['We|finished|the project|last Friday.','Last Friday chỉ quá khứ đã kết thúc, dùng finished.'],
['She|did not|attend|the meeting.','Sau did not dùng nguyên mẫu attend.'],
['Did|you|send|the invoice|yesterday?','Did nêu quá khứ nên send không đổi thành sent.']
],[
['I buy a ticket yesterday.','I bought a ticket yesterday.','Yesterday cần quá khứ; buy có dạng bất quy tắc bought.'],
['He did not called me.','He did not call me.','Sau did not dùng call nguyên mẫu.'],
['Did they arrived on time?','Did they arrive on time?','Sau did dùng arrive.']
]],
['continuous','Các thì tiếp diễn',2,'Tiếp diễn = be phù hợp với chủ ngữ/thời điểm + V-ing. Now dùng am/is/are; tại một mốc quá khứ dùng was/were.',
[
['Please be quiet. Mai ___ right now.','is studying','study','studies now','Right now nêu hành động đang diễn ra, dùng is studying.','study thiếu chia ngôi; studies là hiện tại đơn, không mô tả tiến trình đang diễn ra theo yêu cầu.'],
['At eight yesterday, they ___ dinner.','were having','was having','having','They số nhiều; mốc đang diễn ra ở quá khứ dùng were having.','was không hòa hợp với they; having thiếu trợ động từ.'],
['Look! The children ___ across the field.','are running','is running','are run','Children số nhiều nên dùng are + running.','is sai hòa hợp; sau are ở tiếp diễn cần V-ing.']
],[
['The engineer|is checking|the equipment|now.','Now và ngữ cảnh đang kiểm tra dùng is checking.'],
['We|were waiting|when the bus arrived.','Hành động nền đang diễn ra dùng were waiting; sự việc xen vào dùng arrived.'],
['Are|you|working|from home today?','Câu hỏi tiếp diễn đảo Are ra trước chủ ngữ.']
],[
['She is write an email now.','She is writing an email now.','Sau is trong tiếp diễn dùng writing.'],
['They was studying at nine last night.','They were studying at nine last night.','They đi với were trong quá khứ tiếp diễn.'],
['I am wait for the train.','I am waiting for the train.','Am + waiting, không dùng wait nguyên mẫu.']
]],
['perfect','Hiện tại hoàn thành',2,'Hiện tại hoàn thành = have/has + past participle. Since nêu mốc bắt đầu; for nêu khoảng thời gian. Quá khứ có mốc đã kết thúc thường dùng quá khứ đơn.',
[
['She ___ worked here since 2022.','has','have','is','She đi với has; has worked là hiện tại hoàn thành.','have không hòa hợp; is worked không diễn đạt ý thời gian kéo dài ở đây.'],
['We have lived here ___ five years.','for','since','during of','Five years là khoảng thời gian, dùng for.','since đi với mốc bắt đầu như 2021; during of không phải cụm đúng.'],
['Have you ever ___ to Singapore?','been','went','go','Have + been là dạng phân từ quá khứ phù hợp.','went là quá khứ đơn; go là nguyên mẫu, không theo sau have trong cấu trúc này.']
],[
['I|have already|sent|the report.','Have + sent; already nhấn mạnh việc đã hoàn thành trước thời điểm nói.'],
['She|has lived|here|since 2020.','Has lived nêu tình trạng kéo dài từ mốc 2020 đến hiện tại.'],
['Have|they|finished|the task|yet?','Câu hỏi hoàn thành dùng Have + chủ ngữ + phân từ.']
],[
['He have finished his homework.','He has finished his homework.','He đi với has.'],
['I have saw that film.','I have seen that film.','Sau have dùng phân từ seen, không dùng saw.'],
['She has worked here since three years.','She has worked here for three years.','Three years là khoảng thời gian: dùng for.']
]],
['future','Diễn đạt tương lai',2,'Sau will dùng nguyên mẫu. Be going to cần be hòa hợp. Mệnh đề thời gian bắt đầu bằng when dùng hiện tại đơn khi nói về tương lai.',
[
['They ___ going to move next month.','are','is','be','They đi với are trong are going to.','is sai hòa hợp; be cần được chia.'],
['I will ___ you tomorrow.','call','called','calling','Will + động từ nguyên mẫu call.','Không dùng called hoặc calling trực tiếp sau will.'],
['I will phone you when I ___ home.','get','will get','getting','Mệnh đề when nói về tương lai dùng hiện tại đơn get.','Không lặp will trong mệnh đề thời gian này; getting thiếu động từ hữu hạn.']
],[
['We|are going to|visit|the museum|tomorrow.','We cần are going to + visit.'],
['I|will send|the file|after lunch.','Will đi với nguyên mẫu send.'],
['She|will call|when she arrives.','Mệnh đề when dùng arrives dù cả câu nói về tương lai.']
],[
['He will sends the email tomorrow.','He will send the email tomorrow.','Sau will dùng send, không thêm -s.'],
['They is going to study tonight.','They are going to study tonight.','They cần are.'],
['I will wait until she will arrive.','I will wait until she arrives.','Sau until ở mệnh đề thời gian tương lai dùng hiện tại đơn arrives.']
]],
['articles','Mạo từ a/an/the',1,'A/an đi với danh từ đếm được số ít chưa xác định. Chọn a/an theo âm đầu, không chỉ chữ cái. The chỉ đối tượng đã xác định.',
[
['She bought ___ umbrella.','an','a','some an','Umbrella bắt đầu bằng âm nguyên âm nên dùng an.','a không hợp âm đầu; some an không kết hợp như vậy.'],
['He works at ___ university.','a','an','a an','University bắt đầu bằng âm /j/ như you nên dùng a.','Không chọn an chỉ vì từ bắt đầu bằng chữ u.'],
['I saw a dog. ___ dog was very small.','The','A an','An','Dog ở câu sau đã được giới thiệu, dùng The.','An không đi trước âm /d/; A an sai cấu trúc.']
],[
['She|is|an engineer.','Engineer là nghề nghiệp với danh từ đếm được số ít, có âm đầu nguyên âm.'],
['We|waited|for an hour.','Hour có h câm, bắt đầu bằng âm nguyên âm nên dùng an.'],
['Please|close|the door|beside you.','Cụm beside you xác định rõ cánh cửa đang được nói tới.']
],[
['She is a honest person.','She is an honest person.','Honest có h câm nên dùng an.'],
['He bought an new laptop.','He bought a new laptop.','New bắt đầu bằng phụ âm /n/, dùng a.'],
['I need a information about the course.','I need information about the course.','Information không đếm được, không dùng a trực tiếp.']
]],
['quantity','Danh từ và lượng từ',2,'Many/few/fewer đi với danh từ đếm được số nhiều; much/little đi với danh từ không đếm được. Advice/information/equipment thường không có -s.',
[
['How ___ water do we need?','much','many','a few','Water không đếm được, dùng much.','Many/a few cần danh từ đếm được số nhiều.'],
['There are ___ chairs than people.','fewer','less','much','Chairs đếm được số nhiều; so sánh số lượng dùng fewer.','Less thường dùng với lượng không đếm được; much không tạo so sánh này.'],
['Could you give me some ___?','advice','advices','an advice','Advice không đếm được, some advice là phù hợp.','Không thêm -s hay a/an trực tiếp vào advice trong nghĩa này.']
],[
['We|do not have|much time.','Time mang nghĩa thời gian nói chung là không đếm được.'],
['There|are|a few seats|available.','Seats đếm được số nhiều nên dùng a few và are.'],
['The office|needs|some new equipment.','Equipment không có dạng equipments trong nghĩa thiết bị nói chung.']
],[
['She gave me two useful advices.','She gave me two useful pieces of advice.','Đếm đơn vị lời khuyên bằng pieces of advice.'],
['How many money do you need?','How much money do you need?','Money không đếm được: How much.'],
['There is fewer traffic today.','There is less traffic today.','Traffic là lượng không đếm được: less traffic.']
]],
['prepositions','Giới từ trong ngữ cảnh',1,'At cho giờ cụ thể, on cho ngày/thứ, in cho tháng/năm. Học cả cụm như interested in, arrive at a station, depend on.',
[
['The meeting starts ___ nine o’clock.','at','on','in','Giờ cụ thể nine o’clock đi với at.','On dùng cho ngày/thứ; in thường dùng cho tháng/năm hay khoảng dài.'],
['The workshop is ___ Monday.','on','at','in','Thứ trong tuần đi với on.','At nine nhưng on Monday; không dùng in Monday.'],
['She is interested ___ science.','in','on','at','Cụm cố định interested in.','Học cả cụm, không dịch từng giới từ từ tiếng Việt.']
],[
['The course|begins|in September.','In đi với tháng September.'],
['Please|arrive at|the station|by eight.','Arrive at một địa điểm cụ thể; by eight nghĩa là không muộn hơn tám giờ.'],
['Our plan|depends on|the weather.','Cụm động từ depend on đi liền nhau.']
],[
['We have a meeting in Friday.','We have a meeting on Friday.','Thứ Friday dùng on.'],
['The train leaves on six o’clock.','The train leaves at six o’clock.','Giờ cụ thể six o’clock dùng at.'],
['She is good in mathematics.','She is good at mathematics.','Cụm chỉ năng lực: good at.']
]],
['comparisons','So sánh',2,'Tính từ ngắn thường thêm -er/-est; tính từ dài dùng more/most. Không dùng cả more và -er cho cùng một tính từ. As ... as dùng dạng gốc.',
[
['This route is ___ than the old one.','shorter','more shorter','shortest','Có than nên dùng so sánh hơn shorter.','More shorter đánh dấu so sánh hai lần; shortest là so sánh nhất.'],
['This is the ___ room in the building.','largest','larger','more large','The ... in the building nêu so sánh nhất: largest.','Larger so sánh hai đối tượng; more large không phải dạng thông thường của large.'],
['Her explanation is as ___ as yours.','clear','clearer','clearest','Giữa as ... as dùng tính từ gốc clear.','Không dùng dạng hơn/nhất trong cấu trúc bằng nhau này.']
],[
['This task|is|more difficult|than the last one.','Difficult thường dùng more ... than.'],
['She|is|the youngest member|of the team.','Youngest là so sánh nhất trong một nhóm.'],
['My bag|is|as heavy as|yours.','As heavy as là cấu trúc so sánh bằng.']
],[
['This phone is more cheaper.','This phone is cheaper.','Cheaper đã là so sánh hơn, bỏ more.'],
['He is the most tallest student.','He is the tallest student.','Tallest đã mang nghĩa so sánh nhất, bỏ most.'],
['The room is as bigger as mine.','The room is as big as mine.','As ... as cần tính từ gốc big.']
]],
['modals','Động từ khuyết thiếu',2,'Can/could/should/must + nguyên mẫu không to. Must not diễn tả cấm; do not have to diễn tả không bắt buộc, không đồng nghĩa với cấm.',
[
['You should ___ the instructions first.','read','to read','reading','Should + read nguyên mẫu không to.','Không thêm to hoặc -ing ngay sau should.'],
['She can ___ three languages.','speak','speaks','to speak','Can không đổi theo ngôi và đi với speak nguyên mẫu.','Không thêm -s hay to sau can.'],
['It is optional. You ___ attend.','do not have to','must not','cannot to','Optional nghĩa là không bắt buộc: do not have to.','Must not nghĩa là bị cấm, mạnh và khác nghĩa; cannot to sai cấu trúc.']
],[
['You|must not|park|here.','Must not park nêu điều bị cấm.'],
['We|could|ask for help.','Could + ask, không thêm to.'],
['She|does not have to|work|on Sunday.','Does not have to nêu việc không bắt buộc.']
],[
['He can speaks English.','He can speak English.','Sau can dùng speak không -s.'],
['You should to check the address.','You should check the address.','Should + check, bỏ to.'],
['She musts finish the report.','She must finish the report.','Must không thêm -s theo ngôi.']
]],
['conditionals','Câu điều kiện',3,'Loại 1: if + hiện tại đơn, will + nguyên mẫu. Loại 2: if + quá khứ đơn, would + nguyên mẫu, diễn tả giả định khó có thật ở hiện tại.',
[
['If it rains tomorrow, we ___ indoors.','will stay','would stayed','staying','Điều kiện có thể xảy ra ở tương lai: will stay.','Would stayed sai dạng; staying thiếu trợ động từ hữu hạn.'],
['If I had more time, I ___ another language.','would learn','will learned','would learning','If I had... giả định hiện tại, dùng would learn.','Sau would cần nguyên mẫu, không dùng learning.'],
['If she ___ early, she will catch the bus.','leaves','will leaves','leaving','Mệnh đề if loại 1 dùng hiện tại đơn leaves.','Không dùng will leaves; leaving chưa tạo mệnh đề hoàn chỉnh.']
],[
['If you practise regularly,|you|will improve.','If + hiện tại đơn, kết quả tương lai will improve.'],
['If I had a car,|I|would drive|to work.','Giả định hiện tại dùng had và would drive.'],
['We|will start|if everyone is ready.','Mệnh đề if có is, không dùng will be cho mẫu loại 1 này.']
],[
['If he will study, he will pass.','If he studies, he will pass.','Mệnh đề if loại 1 dùng studies, không dùng will study.'],
['If I knew the answer, I will tell you.','If I knew the answer, I would tell you.','If knew nêu giả định hiện tại; kết quả dùng would tell.'],
['If she arrives early, she will gets a seat.','If she arrives early, she will get a seat.','Sau will dùng get nguyên mẫu.']
]],
['relatives','Mệnh đề quan hệ',3,'Who chỉ người; which chỉ vật; whose chỉ sở hữu. Mệnh đề quan hệ bổ nghĩa cho danh từ và cần động từ phù hợp với đối tượng được thay thế.',
[
['The woman ___ called you is my teacher.','who','which','whose','Who thay cho the woman và làm chủ ngữ của called.','Which thường chỉ vật; whose cần đi với danh từ sở hữu phía sau.'],
['This is the book ___ I recommended.','which','who','whose','Which chỉ the book.','Who chỉ người; whose nêu sở hữu, không khớp cấu trúc ở đây.'],
['The student ___ laptop was stolen reported it.','whose','who','which','Whose laptop nghĩa là chiếc laptop của người học đó.','Who/which không biểu đạt quan hệ sở hữu trước laptop.']
],[
['The engineer|who works here|is|very helpful.','Who works here bổ nghĩa cho engineer số ít.'],
['I|found|the file|which you sent.','Which you sent bổ nghĩa cho file.'],
['The woman|whose bag is missing|is|at reception.','Whose bag diễn tả quan hệ sở hữu với the woman.']
],[
['The man which lives next door is a doctor.','The man who lives next door is a doctor.','Dùng who cho người trong mệnh đề quan hệ này.'],
['The people who works here are friendly.','The people who work here are friendly.','Who thay people số nhiều nên dùng work.'],
['The girl who bicycle is red is my sister.','The girl whose bicycle is red is my sister.','Quan hệ sở hữu cần whose bicycle.']
]],
['connectors','Liên từ và cấu trúc câu',3,'Because + mệnh đề; because of/despite + danh từ hoặc V-ing. Although và but không cùng nối một cặp mệnh đề trong mẫu đang luyện.',
[
['We stayed inside because ___ raining.','it was','of it was','the rain was it','Because cần mệnh đề có chủ ngữ và động từ: it was raining.','Because of cần cụm danh từ; các lựa chọn còn lại không tạo cấu trúc đúng.'],
['___ the heavy rain, the match continued.','Despite','Although','Because','Despite đi với cụm danh từ the heavy rain và diễn tả tương phản.','Although cần mệnh đề; Because cũng cần mệnh đề và không diễn tả tương phản này.'],
['She was tired, ___ she finished the task.','but','because of','although but','But nối hai mệnh đề tương phản.','Because of cần cụm danh từ; although but đánh dấu tương phản hai lần.']
],[
['Although it was late,|we|continued|working.','Although nối mệnh đề nhượng bộ, không cần thêm but.'],
['The flight|was delayed|because of the fog.','Because of đi với cụm danh từ the fog.'],
['She|finished the report|before she left.','Before nối mệnh đề thời gian có chủ ngữ và động từ.']
],[
['Although it was raining, but we went out.','Although it was raining, we went out.','Đã dùng although thì bỏ but trong mẫu câu này.'],
['We were late because of the bus broke down.','We were late because the bus broke down.','Sau because là mệnh đề; bỏ of.'],
['Despite she was tired, she kept working.','Although she was tired, she kept working.','She was tired là mệnh đề, dùng Although; Despite cần danh từ/V-ing.']
]],
];
const data={grammar_topics:[],grammar_exercises:[],_provenance:{type:'original_authored',date:'2026-12-22',notes_vi:'14 chủ điểm, mỗi chủ điểm 3 câu chọn, 3 câu xếp và 3 câu sửa. Phản hồi tương phản, luyện lại lỗi, lịch ôn. Không quy đổi điểm thi.'}};
topics.forEach(([id,name,level,rule,choose,build,fix],index)=>{
  data.grammar_topics.push({id,name_vi:name,rule_vi:rule,level,order:index+1});
  choose.forEach(([prompt,correct,a,b,explanation_vi,contrast_vi],i)=>data.grammar_exercises.push({id:`grammar-${id}-choose-${i+1}`,topic_id:id,kind:'choose',level,prompt,choices:[correct,a,b],tokens:[],answers:[correct],explanation_vi,contrast_vi,tip_vi:rule}));
  build.forEach(([chunks,explanation_vi],i)=>{const tokens=chunks.split('|');data.grammar_exercises.push({id:`grammar-${id}-build-${i+1}`,topic_id:id,kind:'build',level,prompt:`Xếp câu bắt đầu bằng “${tokens[0]}”.`,choices:[],tokens,answers:[tokens.join(' ')],explanation_vi,contrast_vi:'Đọc cả câu sau khi xếp: kiểm tra chủ ngữ, dạng động từ và vị trí cụm bổ nghĩa.',tip_vi:rule});});
  fix.forEach(([wrong,correct,explanation_vi],i)=>data.grammar_exercises.push({id:`grammar-${id}-fix-${i+1}`,topic_id:id,kind:'fix',level,prompt:`Sửa lỗi thuộc chủ điểm đang luyện và viết lại cả câu: ${wrong}`,choices:[],tokens:[],answers:[correct],explanation_vi,contrast_vi:'Bộ chấm so với các mẫu đã biên soạn; câu diễn đạt khác có thể vẫn đúng. Xem mẫu và đối chiếu quy tắc, không suy từ kết quả này thành đánh giá toàn bộ ngữ pháp.',tip_vi:rule}));
});
const extraAnswers={
'grammar-connectors-fix-1':['It was raining, but we went out.'],
'grammar-connectors-fix-2':['We were late because of the bus breaking down.'],
'grammar-relatives-fix-1':['The man that lives next door is a doctor.'],
'grammar-relatives-fix-2':['The people that work here are friendly.'],
'grammar-perfect-fix-2':['I saw that film.'],
'grammar-future-fix-3':['I will wait until she has arrived.'],
'grammar-quantity-fix-1':['She gave me two pieces of useful advice.'],
'grammar-connectors-fix-3':['Despite being tired, she kept working.','Even though she was tired, she kept working.'],
'grammar-articles-fix-3':['I need a piece of information about the course.']
};
for(const e of data.grammar_exercises)if(extraAnswers[e.id])e.answers.push(...extraAnswers[e.id]);
data.grammar_exercises.find(e=>e.id==='grammar-conditionals-fix-2').prompt='Giữ nguyên mệnh đề giả định “If I knew the answer” và sửa phần còn lại: If I knew the answer, I will tell you.';
const dir=path.join(__dirname,'../content/grammar');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'games.json'),text=JSON.stringify(data,null,2)+'\n';
if(process.argv.includes('--check')){if(fs.readFileSync(file,'utf8')!==text)throw Error('Grammar content is out of date');}else fs.writeFileSync(file,text);
console.log(JSON.stringify({topics:data.grammar_topics.length,exercises:data.grammar_exercises.length}));
