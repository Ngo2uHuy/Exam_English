// Original practice material. Run `node content/_supplement.js` after editing the
// source rows below; generated JSON is committed so the Rust binary needs no Node.
const fs = require('node:fs');
const path = require('node:path');
const save = (name, data) => {
  const file = path.join(__dirname, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
};

const lessonRows = [
  ['ielts-reading-tfng','ielts','reading','passage1','IELTS Reading: TRUE, FALSE, NOT GIVEN',`## Quy trình ba bước\n1. Gạch chân mệnh đề cần kiểm tra, nhất là từ tuyệt đối như **all** hoặc **only**.\n2. Tìm đúng phần văn bản bằng tên riêng, số hoặc từ đồng nghĩa; đọc cả câu trước và sau.\n3. So **nội dung được khẳng định**, không so sự giống nhau của từ. TRUE: cùng nghĩa. FALSE: văn bản nói điều trái ngược. NOT GIVEN: văn bản không đủ thông tin để quyết định.\n\nVí dụ, bài đọc nói “Some buses were replaced by electric vehicles”. Câu “All buses are electric” là NOT GIVEN nếu bài không nói về toàn bộ đội xe; không tự suy ra FALSE. Nếu bài nói “Several diesel buses remain”, câu đó mới là FALSE.\n\n## Luyện tập\nTự ghi lại cụm bằng chứng và lý do loại hai nhãn còn lại. Khi không tìm thấy bằng chứng sau một phút, đánh dấu rồi chuyển câu.`],
  ['ielts-reading-headings','ielts','reading','passage2','IELTS Reading: matching headings theo chức năng đoạn',`## Đọc để tìm vai trò của đoạn\nĐọc câu mở, câu kết và các từ chuyển ý. Tự đặt một nhan đề ngắn trước khi xem danh sách headings. Một ví dụ trong đoạn chỉ hỗ trợ ý chính; đừng chọn heading chỉ vì nó lặp một danh từ nổi bật.\n\nNếu đoạn mở bằng một phương pháp cũ rồi dành phần lớn thời gian giải thích vì sao phương pháp mới tốt hơn, heading hợp lý là “A change in approach”, không phải “The old method”.\n\n## Quy trình\nGhép các heading rõ nhất trước. Gạch bỏ mục đã dùng nếu đề quy định mỗi mục chỉ dùng một lần. Với hai heading gần nhau, hỏi: đoạn **giải thích nguyên nhân, mô tả quy trình, nêu lợi ích hay phản biện**? Trả lời câu đó bằng một câu bằng chứng cụ thể.`],
  ['ielts-reading-matching','ielts','reading','passage2','IELTS Reading: nối tên người và phát hiện paraphrase',`## Định vị theo tên riêng\nQuét nhanh tên nhà nghiên cứu, năm và tên dự án. Đọc cụm quanh tên để ghi lại **ý kiến hoặc phát hiện**, rồi mới nối với phát biểu trong câu hỏi. Tên có thể xuất hiện nhiều lần; chọn phát biểu dựa trên lập luận, không chỉ vị trí gần nhất.\n\nVí dụ “the trial reduced household energy use” có thể được viết lại là “families consumed less electricity”. Tạo thẻ paraphrase cho hai cách nói này.\n\n## Kiểm tra\nXem đề có cho dùng một tên nhiều lần không. Nếu có, đừng ép phân phối đều. Đối chiếu đối tượng, mức độ khẳng định và thời gian; “might improve” yếu hơn “proved effective”.`],
  ['ielts-reading-gap','ielts','reading','passage1','IELTS Reading: điền chỗ trống đúng giới hạn từ',`## Dự đoán trước khi tìm\nTừ vị trí ngữ pháp, đoán cần danh từ, số hay tính từ. Sau đó quét bài theo ý, vì câu hỏi thường dùng paraphrase. Chép chính xác từ trong bài nếu hướng dẫn là “words from the passage”.\n\n**NO MORE THAN TWO WORDS AND/OR A NUMBER** nghĩa là ba từ sẽ bị tính sai dù đúng ý. Kiểm tra mạo từ, số ít/số nhiều và chính tả. Đọc lại cả câu sau khi điền: “a methods” là tín hiệu phải sửa.\n\n## Tự chữa\nVới mỗi đáp án sai, ghi ba cột: từ khóa câu hỏi, cụm tương ứng trong bài, lỗi đã mắc. Đó là một thẻ ôn paraphrase có ngữ cảnh.`],
  ['ielts-listening-form','ielts','listening','section1','IELTS Listening Section 1: biểu mẫu và bẫy sửa thông tin',`## Trước khi nghe\nĐọc tiêu đề biểu mẫu, đoán mỗi ô là tên, địa chỉ, ngày hay số tiền. Tên riêng và mã thường được đánh vần; ghi tạm âm rồi xác nhận khi người nói nhắc lại.\n\nCẩn thận câu sửa: “The fee was fifteen pounds, but it has risen to fifty.” Đáp án là **fifty**, không phải con số nghe đầu tiên. Với số điện thoại, kiểm tra số lượng chữ số và các cặp dễ nhầm như thirteen/thirty.\n\n## Sau khi nghe\nNghe lại từng đoạn sai, chép nguyên câu có đáp án rồi khoanh từ báo hiệu thay đổi: *actually, sorry, rather, now*. Đọc lại yêu cầu giới hạn từ trước khi nộp.`],
  ['ielts-listening-map','ielts','listening','section2','IELTS Listening: bản đồ và chỉ đường',`## Neo bản đồ trước\nXác định cổng vào, hướng bắc nếu có, và đường đi chính. Đọc mọi nhãn sẵn có; chúng là mốc để không bị lạc khi người nói rẽ nhiều lần.\n\nTheo dõi động từ và giới từ: *go past* là đi qua, *opposite* là đối diện, *at the far end* là cuối đường. Khi nghe “the café used to be here”, đó là vị trí cũ, không phải đáp án hiện tại.\n\n## Luyện lại\nSau lượt nghe như thi, tự thuật lại đường đi bằng tiếng Anh từ cổng đến từng vị trí. Nếu không thể giải thích một lựa chọn bằng hai mốc liên tiếp, nghe lại thay vì đoán theo cảm giác.`],
  ['ielts-listening-academic','ielts','listening','section4','IELTS Listening Section 4: cấu trúc bài giảng',`## Nghe ý lớn trước\nBài giảng thường đi từ chủ đề → phương pháp → kết quả → giới hạn. Trước khi phát, đọc các đầu mục ghi chú để đoán vị trí thông tin. Đừng cố chép mọi từ; ghi từ khóa mang nghĩa và từ báo hiệu chuyển đoạn như *however, first, in contrast*.\n\nNếu bỏ lỡ một ô, tiếp tục theo đề. Các đáp án xuất hiện theo thứ tự; dừng lại suy nghĩ về ô cũ sẽ làm mất ô tiếp.\n\n## Chữa nghe\nDùng transcript đánh dấu câu chứa đáp án và câu chứa từ gây nhiễu. Chép chính tả một câu khó, rồi shadowing ở tốc độ chậm và bình thường.`],
  ['ielts-writing-task1-overview','ielts','writing','task1_academic','IELTS Task 1: viết overview có chọn lọc',`## Overview trả lời “điều gì nổi bật?”\nChọn hai đặc điểm lớn: xu hướng chung, cực trị, hoặc tương phản giữa nhóm. Overview không cần liệt kê mọi con số. Với biểu đồ đường, xem điểm đầu, cuối và đỉnh/đáy; với quy trình, xem số giai đoạn và điểm bắt đầu/kết thúc.\n\n**Ví dụ**: “Overall, rail use increased throughout the period, while bus travel declined after an early peak. Rail became the most popular mode by the final year.”\n\n## Tự kiểm\nOverview có so sánh và không thêm nguyên nhân không có trong dữ liệu? Mỗi body paragraph có nhóm số liệu và phép so sánh rõ ràng? Tránh “increased dramatically” nếu thay đổi nhỏ.`],
  ['ielts-writing-task1-process','ielts','writing','task1_academic','IELTS Task 1: quy trình và bản đồ',`## Quy trình\nMở bài diễn đạt lại đề, overview nêu số giai đoạn và đầu ra. Body đi theo thứ tự thời gian; dùng bị động khi tác nhân không quan trọng: “The beans are dried before they are roasted.” Đừng tự thêm mục đích kỹ thuật mà hình không cho biết.\n\n## Bản đồ\nChia thay đổi theo khu vực hoặc chức năng: đường sá, nhà ở, không gian xanh. Dùng mốc vị trí nhất quán: *north of, adjacent to, on the former site of*. So sánh trước và sau, không tả hai bản đồ tách rời.\n\n## Kiểm cuối\nMọi nhận xét phải chỉ được trên hình. Đủ 150 từ nhưng tránh câu dài chứa bốn thay đổi không liên quan.`],
  ['ielts-writing-task2-argument','ielts','writing','task2','IELTS Task 2: luận điểm, giải thích, ví dụ',`## Một đoạn thân bài có một nhiệm vụ\nCâu chủ đề nêu luận điểm. Hai câu tiếp giải thích cơ chế: tại sao điều đó xảy ra, ai chịu tác động. Ví dụ cụ thể minh họa, rồi câu cuối nối lại với câu hỏi.\n\nVí dụ về giao thông: “Reliable buses can reduce car use. When services run frequently, commuters face less uncertainty and are more willing to leave their cars at home. A city that reserves lanes for buses can therefore carry more passengers without widening roads.”\n\n## Tránh học thuộc\nKhông dùng ví dụ không thể giải thích hoặc số liệu tự bịa như một sự thật. Nêu ví dụ giả định bằng *for example* và viết vừa đủ để chứng minh luận điểm.`],
  ['ielts-writing-task2-discuss','ielts','writing','task2','IELTS Task 2: discuss both views và opinion',`## Phân tích đúng yêu cầu\nVới “Discuss both views and give your opinion”, cả hai quan điểm đều cần được giải thích công bằng, và ý kiến của bạn phải rõ từ mở bài đến kết luận. Một đoạn nêu lý do của phía A, một đoạn nêu phía B cùng đánh giá của bạn là cấu trúc dễ kiểm soát.\n\nĐừng viết “Some people think...” rồi chỉ lặp lại đề. Hãy giải thích cơ chế và điều kiện: chính sách nào hiệu quả, cho nhóm nào, trong hoàn cảnh nào.\n\n## Tự soát\nGạch chân phần trả lời từng vế của đề. Nếu không tìm thấy một vế trong body, bổ sung trước khi sửa từ vựng. Luận điểm rõ có giá trị hơn từ hiếm dùng sai.`],
  ['ielts-writing-band','ielts','writing','task2','IELTS Writing: tự đánh giá theo bốn tiêu chí',`## Bốn góc nhìn\n**Task Response**: trả lời đầy đủ, quan điểm nhất quán, phát triển ví dụ. **Coherence and Cohesion**: đoạn có ý chính và tiến triển logic; từ nối không thay thế quan hệ ý. **Lexical Resource**: dùng từ đúng sắc thái và collocation, không chỉ nhiều từ khó. **Grammar**: kết hợp câu đơn và phức chính xác; lỗi có làm khó hiểu không?\n\nSau khi viết, đọc mỗi đoạn và tóm tắt bằng năm từ. Nếu hai đoạn có cùng tóm tắt, cần phân vai lại. Khoanh ba collocation chưa chắc để tra cứu. Đọc một lần chỉ để tìm lỗi mạo từ/số nhiều, một lần cho dấu câu.\n\nĐiểm từ phần mềm chỉ là ước lượng để chọn bài tập tiếp; đối chiếu nhận xét cụ thể trước khi sửa.`],
  ['ielts-speaking-part2','ielts','speaking','part2','IELTS Speaking Part 2: một phút chuẩn bị',`## Ghi chú bằng từ khóa\nChia giấy thành bốn ý theo cue card: người/vật, thời điểm, diễn biến, cảm nhận. Viết từ khóa chứ không viết cả câu; trong một phút bạn cần một lộ trình nói, không phải bản thảo.\n\nMở bằng câu trực tiếp. Mỗi ý có một chi tiết giác quan hoặc ví dụ để tránh dừng sớm. Nếu quên một từ, diễn đạt vòng: “a tool for measuring distance” thay vì im lặng.\n\n## Luyện 4/3/2\nNói cùng nội dung ba lần với thời gian ngắn dần. Nghe lại bản đầu, đánh dấu một chỗ ngập ngừng và một câu cần nâng cấp. Ở lượt sau, giữ ý nhưng nói tự nhiên hơn; không cố đọc thuộc bài mẫu.`],
  ['ielts-speaking-part3','ielts','speaking','part3','IELTS Speaking Part 3: phát triển câu trả lời trừu tượng',`## Khung claim → reason → example → qualification\nTrả lời thẳng ý, giải thích nguyên nhân, đưa ví dụ rồi nêu điều kiện hoặc ngoại lệ. Với câu hỏi “Should cities limit cars?”, có thể nói lợi ích với không khí, ví dụ về khu trung tâm, rồi thừa nhận người có hạn chế vận động vẫn cần lối tiếp cận.\n\nTránh biến Part 3 thành câu trả lời một dòng hoặc bài diễn văn học thuộc. Hỏi lại để xác nhận nếu chưa nghe rõ là hợp lý.\n\n## Tự nghe lại\nĐếm số lần lặp “I think”, thay một lần bằng câu nêu bằng chứng. Kiểm tra thì và phạm vi của các câu khái quát; “all people” thường quá mạnh.`],
  ['ielts-speaking-pronunciation','ielts','speaking','part1','IELTS Speaking: trọng âm, nhịp và ngữ điệu',`## Người nghe cần từ khóa rõ\nNhấn từ mang nội dung, giảm âm các từ chức năng. Trong “I **BOUGHT** a **NEW BIKE**”, trọng âm giúp người nghe bắt ý dù một nguyên âm chưa hoàn hảo. Ngắt hơi ở ranh giới cụm nghĩa, không ngắt sau mỗi từ.\n\nCâu hỏi yes/no thường có thể lên giọng; câu khẳng định thường hạ giọng ở cuối. Không áp đặt một đường ngữ điệu cho mọi câu.\n\n## Luyện ba lượt\nNghe một câu ngắn, gạch từ nhấn. Đọc theo ở 0.8×, rồi ở tốc độ thường. Ghi âm và nghe lại: từ cuối có âm /s/, /t/, /d/ không; người nghe có nhận ra ý chính không?`],
  ['writing-sentence-revision','both','writing',null,'Sửa câu: nối ý mà không nối hai câu bằng dấu phẩy',`## Nhận diện comma splice\n“I studied every day, my score improved” gồm hai mệnh đề độc lập. Dấu phẩy đơn không đủ để nối chúng. Sửa bằng dấu chấm; bằng *and*; hoặc dùng mệnh đề phụ: “Because I studied every day, my score improved.”\n\n## Bài tập\nViết lại câu sau theo hai cách: “The train was delayed, the meeting started late.” Một bản dùng *so*, một bản dùng dấu chấm phẩy. Sau đó giải thích quan hệ nguyên nhân – kết quả.\n\n## Tự soát\nTìm các dấu phẩy trong bài viết. Nếu hai bên đều có chủ ngữ và động từ chính, kiểm tra có liên từ hợp lệ không. Đừng thay tất cả bằng câu quá dài; câu ngắn đúng vẫn tốt.`],
  ['writing-collocation','both','writing',null,'Sửa câu: collocation và mức độ khẳng định',`## Học theo cụm\nGhi “conduct research”, “meet a deadline”, “play a role”, thay vì học riêng *conduct*, *meet*, *role*. Đặt cụm vào một câu về chủ đề đang luyện; như vậy lần ôn sau có ngữ cảnh.\n\n## Mức độ khẳng định\n“Proves” mạnh hơn “suggests”; “always” mạnh hơn “often”. Trong IELTS, bằng chứng hạn chế không cho phép kết luận tuyệt đối. TOEIC cũng hay dùng bẫy đổi “may” thành “will”.\n\n## Bài tập\nĐổi “This shows that online classes are always better” thành câu thận trọng có lý do. Gợi ý: “This suggests that online classes can be more convenient for students who live far from campus.” Tự kiểm tra từng cụm từ và phạm vi người được nhắc đến.`],
];

save('lessons/ielts_and_writing.json', { lessons: lessonRows.map(([id,exam,skill,section,title,body_md], i) => ({
  id: `lesson-${id}`, exam, skill, section, title, level_min: i < 7 ? 2 : 3, order: 40 + i, body_md,
})) });

const pronunciationRows = [
  ['ship / sheep','/ɪ/ và /iː/','The ship leaves at six. The sheep are in the field.','Giữ /iː/ dài và căng hơn; đừng kéo dài mọi nguyên âm.'],
  ['sit / seat','/ɪ/ và /iː/','Please sit near the window. Your seat is in row eight.','Quan sát nghĩa: sit là động từ, seat là chỗ ngồi.'],
  ['live / leave','/ɪ/ và /iː/','I live near campus. I leave home at seven.','Giữ /v/ cuối của cả hai từ; đổi chất lượng nguyên âm.'],
  ['full / fool','/ʊ/ và /uː/','The bus is full. Do not fool the customer.','/ʊ/ ngắn, lưỡi thả lỏng; /uː/ dài hơn.'],
  ['pull / pool','/ʊ/ và /uː/','Pull the door gently. The pool closes at nine.','Âm /p/ đầu giống nhau; nghe độ dài và vị trí lưỡi.'],
  ['bed / bad','/e/ và /æ/','The bed is beside the lamp. The weather is bad today.','Mở miệng rộng hơn ở /æ/; không đọc cả hai thành /e/.'],
  ['pen / pan','/e/ và /æ/','Use a blue pen. Heat the vegetables in a pan.','Chú ý /n/ cuối; đổi nguyên âm giữa từ.'],
  ['cot / caught','/ɒ/ và /ɔː/','The baby slept in a cot. She caught the early train.','Một số giọng Mỹ nhập hai âm; tập nhận dạng theo giọng Anh.'],
  ['cut / cart','/ʌ/ và /ɑː/','Cut the paper in half. Put the boxes on the cart.','/ɑː/ mở và dài hơn; /r/ chỉ phát rõ ở nhiều giọng Mỹ.'],
  ['think / sink','/θ/ và /s/','Think before you answer. The cup is in the sink.','Đặt đầu lưỡi nhẹ giữa răng cho /θ/; không thay bằng /s/.'],
  ['thin / tin','/θ/ và /t/','The paper is thin. Keep the tea in a tin.','/θ/ là âm xát liên tục; /t/ bật ra một lần.'],
  ['they / day','/ð/ và /d/','They will arrive today. The day begins early.','Cho luồng khí qua đầu lưỡi ở /ð/; đừng thay bằng /d/.'],
  ['rice / rise','/s/ và /z/ cuối','We served rice for lunch. Prices may rise next month.','/z/ cuối có rung thanh quản; giữ âm cuối để phân biệt nghĩa.'],
  ['price / prize','/s/ và /z/ cuối','Check the price on the label. The winner received a prize.','Đặt tay lên cổ để nhận rung ở /z/.'],
  ['cap / cab','/p/ và /b/ cuối','She wore a red cap. We called a cab after work.','Khép môi ở cuối cả hai; nguyên âm trước /b/ thường dài hơn.'],
  ['back / bag','/k/ và /g/ cuối','Put the book back. Her bag is by the door.','Đừng nuốt phụ âm cuối; kiểm tra nghĩa của câu.'],
  ['last / list','cụm /st/ cuối','This is the last train. Check the list before you leave.','Giữ âm /s/ rồi chạm /t/ ngắn, không thêm nguyên âm sau từ.'],
  ['asked / acts','cụm phụ âm cuối','She asked for a receipt. He acts in local plays.','Tách chậm /skt/ và /kts/ rồi tăng tốc; không bỏ âm cuối.'],
  ['next / necks','cụm /kst/ và /ks/','The next class starts soon. The scarves cover their necks.','Nghe có /t/ cuối trong next; nói chậm từng cụm trước.'],
  ['walked / worked','-ed sau âm vô thanh','We walked to the station. She worked from home.','-ed đọc /t/ sau /k/; không thêm một âm tiết /ɪd/.'],
  ['wanted / waited','-ed thành /ɪd/','They wanted more time. We waited near the gate.','Sau /t/ hoặc /d/, -ed tạo thêm âm tiết /ɪd/.'],
  ['books / bags','-s vô thanh và hữu thanh','The books are on the shelf. The bags are under the table.','Sau /k/ đọc /s/; sau /g/ đọc /z/.'],
  ['an apple','nối phụ âm–nguyên âm','She ate an apple after lunch.','Nối /n/ sang apple, nhưng vẫn giữ ranh giới ý.'],
  ['pick it up','nối /k/ và nguyên âm','Please pick it up before you go.','Đọc liền pick-it-up; không bỏ /k/ hoặc /p/ cuối.'],
  ['turn off','nối /n/ sang nguyên âm','Turn off the lights when you leave.','Nối nhẹ /n/ với off; đừng đọc từng từ tách biệt.'],
  ['could you','đồng hóa /d/ + /j/','Could you send the file today?','Trong lời nói nhanh có thể nghe gần /kʊdʒə/; vẫn đọc rõ khi cần.'],
  ['did you','đồng hóa /d/ + /j/','Did you finish the report?','Nghe gần “didja”; nhận diện dạng nhanh rồi đọc lại dạng rõ.'],
  ['want to','dạng yếu trong lời nói','I want to check the schedule.','Có thể nghe “wanna” trong hội thoại; khi viết vẫn dùng want to.'],
  ['going to','dạng yếu trong lời nói','We are going to visit the museum.','Có thể nghe “gonna”; luyện cả dạng rõ và dạng nói nhanh.'],
  ['a cup of tea','âm yếu /əv/','Would you like a cup of tea?','“of” thường yếu thành /əv/ hoặc /ə/; trọng âm ở cup và tea.'],
];

save('toeic/speaking/pronunciation.json', { tasks: pronunciationRows.map(([pair,focus,sentence,note], i) => ({
  id: `pronunciation-${String(i + 1).padStart(2,'0')}`,
  exam: 'toeic', skill: 'speaking', section: 's_read_aloud', level: 1 + Math.floor(i / 6),
  title: `Phát âm ${i + 1}: ${pair}`, topic: 'pronunciation',
  prompt: `Read aloud twice, then record a third attempt. Focus: ${focus}.\n\n${sentence}`,
  prep_seconds: 20, response_seconds: 45, min_words: 0,
  tips_vi: `${note} Lượt 1 đọc chậm để giữ âm; lượt 2 đọc tự nhiên; lượt 3 nghe lại bản ghi và tự đánh dấu từ chưa rõ.`,
  outline_vi: `Tự chép chính tả câu sau khi nghe TTS. So sánh cặp ${pair} trong ngữ cảnh; chú ý ${focus}.`,
  useful_language: [pair, sentence], samples: [],
})) });

// Each row is an independently written mini-text. These are ungraded extensive
// reading/listening sessions in the UI, with one optional comprehension check.
const extensiveRows = [
 ['The seed library','At the Oak Street library, visitors can borrow packets of vegetable seeds without paying a fee. They plant the seeds at home and, if the crop grows well, save a few seeds to return in autumn. Librarian Nia says the project is less about perfect gardening than about sharing practical knowledge. On Saturday mornings, volunteers explain how much sunlight each plant needs. Beginners often start with beans because they grow quickly in small containers.','What is the main purpose of the project?','To sell gardening equipment|To share seeds and growing knowledge|To replace the public library|To test new vegetables',1,'sharing practical knowledge','B nói đúng mục tiêu chia sẻ hạt giống và kiến thức; A sai vì không bán hàng, C sai vì thư viện vẫn hoạt động, D sai vì không thử giống mới.'],
 ['A quieter bus stop','The city moved the bus stop outside Hill School by forty metres. Previously, buses waited beside the main gate, where children crossed the road at the same time. The new stop has a covered shelter and a wider pavement. Parents initially worried that younger pupils would have to walk farther, but teachers now guide a small group to the shelter after classes. Traffic officers will review the arrangement at the end of the term.','Why was the stop moved?','To reduce conflict near the school gate|To shorten the bus route|To close the shelter|To increase parking spaces',0,'children crossed the road at the same time','A phản ánh lý do an toàn quanh cổng; B không được nêu, C trái với việc có mái che mới, D không nhắc chỗ đỗ xe.'],
 ['Repair café','Every second Sunday, neighbours bring broken household objects to the community hall. Volunteers help diagnose problems with lamps, bicycles and small appliances. Owners do the simple repairs themselves, so they learn skills rather than receive a free replacement service. Last month, one family fixed a radio by cleaning a loose connection. Items that cannot be repaired are taken to a certified recycling centre, where useful materials can be recovered.','What do owners usually do at the café?','Buy a replacement|Learn to repair their own objects|Leave objects for a week|Sell old appliances',1,'Owners do the simple repairs themselves','B khớp câu chủ sở hữu tự sửa; A sai vì không bán thay thế, C sai vì không nói gửi đồ, D sai vì không có hoạt động mua bán.'],
 ['The night market map','Riverside Night Market is changing its layout this Friday. Food stalls will move closer to the river, while craft sellers will remain near the railway entrance. The organisers hope the change will leave a clear path for emergency vehicles through the centre. Visitors can collect a printed map at either entrance, but the online version will be updated first if heavy rain forces another change. The market opens at six as usual.','Where will craft sellers be?','Beside the river|Near the railway entrance|In the emergency lane|At the town hall',1,'craft sellers will remain near the railway entrance','B là vị trí giữ nguyên; A thuộc quầy đồ ăn, C là lối xe khẩn cấp, D không xuất hiện.'],
 ['A bicycle lending scheme','Students at Westbrook College can now borrow a bicycle for up to three days. Each bicycle has a small front basket and lights, but borrowers must bring their own helmet. The college began with twenty bicycles and plans to add more if repairs remain manageable. A maintenance team checks brakes every Monday. Students who report a fault promptly do not pay a repair charge; damage caused by careless riding is treated differently.','What must a student provide?','A front basket|A helmet|Bicycle lights|Brake tools',1,'borrowers must bring their own helmet','B được yêu cầu rõ; A và C đã có trên xe, D do đội bảo trì đảm nhiệm.'],
 ['Community weather station','A group of neighbours installed a small weather station on the roof of their shared workshop. It records rainfall and temperature every hour, sending the data to an open website. Local gardeners use the records to choose watering days, while a primary school compares seasons in science lessons. The volunteers check the instruments monthly because dust can distort measurements. They do not use the station to issue official storm warnings.','Who uses the records in school?','Science pupils|Storm forecasters|Workshop electricians|Bus drivers',0,'a primary school compares seasons in science lessons','A khớp lớp khoa học; B sai vì trạm không phát cảnh báo chính thức, C và D không được nêu.'],
 ['Borrowing a telescope','The town library has added two telescopes to its lending collection. Members attend a short safety demonstration before their first loan. Each telescope comes with a guide to bright objects visible from local parks. People should never point it at the sun, even on cloudy days. Because demand is high, loans last only four nights; books still follow the normal three-week rule. Reservations open on the first day of each month.','How long may a member keep a telescope?','One night|Four nights|Three weeks|One month',1,'loans last only four nights','B đúng; C là thời hạn mượn sách, A và D không phải thời hạn của kính.'],
 ['School garden compost','At Parkside School, fruit peels from lunch are collected in a green container. Twice a week, older students carry the contents to a compost bin behind the garden. The science teacher asks them to mix in dry leaves, which help keep air moving through the pile. After several months, the finished compost is spread around young trees. Food containing meat is excluded because it can attract pests.','Why are dry leaves added?','To colour the soil|To help air circulate|To feed pests|To mark the bin',1,'dry leaves, which help keep air moving','B nêu đúng chức năng; A và D không có trong bài, C trái với mục tiêu tránh sâu hại.'],
 ['A flexible workday','Mira works for a small design company that lets staff choose when to begin between seven and ten in the morning. Everyone must still attend the daily planning call at ten thirty. Mira starts early on days when she collects her daughter from school, and later when she has an evening client meeting. Her manager says the policy works because teams record decisions in a shared document. It does not reduce the number of hours staff work.','What makes the policy workable?','A shorter workweek|A shared decision record|No client meetings|A fixed start at seven',1,'teams record decisions in a shared document','B là lý do người quản lý đưa ra; A sai vì giờ làm không giảm, C sai vì có họp khách, D trái với giờ linh hoạt.'],
 ['Restoring a stream','A neighbourhood group cleared rubbish from a narrow stream over two weekends. They then planted native reeds along one bank to hold soil during heavy rain. The other bank was left open so maintenance workers could reach the water. Volunteers will count insects in spring as a simple sign of whether the habitat is improving. They know that one clean-up cannot solve pollution from roads upstream, so they also asked the council to inspect drains.','Why was one bank left open?','For maintenance access|For a car park|To increase pollution|For planting trees',0,'maintenance workers could reach the water','A là lý do trực tiếp; B và D không nói đến, C trái với mục tiêu phục hồi.'],
 ['An oral history project','The museum invited retired factory workers to record memories of their first jobs. Interviewers prepared open questions, but allowed speakers to follow their own stories. The recordings include everyday details that payroll records rarely show, such as shared meals and the sound of machines at shift change. Staff will ask each participant to approve a transcript before it appears online. Some recordings will remain private at the speaker’s request.','What must happen before a transcript goes online?','A worker must approve it|A payroll record must be found|All recordings must become public|The machines must be repaired',0,'approve a transcript before it appears online','A là điều kiện rõ; B không được yêu cầu, C sai vì có bản ghi riêng tư, D không liên quan.'],
 ['The rain garden','A new garden beside the sports centre collects water that runs off the car park. Shallow channels carry rain into beds of plants that tolerate both wet and dry periods. During storms, the beds hold water briefly before it soaks into the ground. A sign explains that the garden is not a pond and may be dry for weeks. The centre will measure whether less water now reaches the road.','Where does water enter the garden from?','The roof of a school|The car park|A permanent pond|A drinking fountain',1,'water that runs off the car park','B là nguồn nước; A và D không xuất hiện, C sai vì vườn không phải ao.'],
 ['A market for imperfect fruit','A farm shop has introduced a shelf for fruit that is safe to eat but unusually shaped. Customers pay a lower price, and the farm avoids wasting food that supermarkets might reject for appearance. Staff place recipe cards nearby because some large pears are easier to cook than to eat raw. The shelf is restocked on harvest days, not on a fixed weekday. The farm still checks every piece for bruises and spoilage.','Why is the fruit cheaper?','It has unusual shapes|It is spoiled|It is imported|It is sold only on Mondays',0,'fruit that is safe to eat but unusually shaped','A nêu nguyên nhân; B sai vì có kiểm tra hư hỏng, C và D không có trong bài.'],
 ['A translation club','At the monthly translation club, members bring a short paragraph they have written in their first language. They discuss several English versions and how each changes the tone. The group does not choose one perfect translation; its aim is to notice choices. Last week, members compared a direct request with a more polite email sentence. The organiser encourages participants to keep a notebook of useful phrases and the situations where each phrase fits.','What is the club’s main aim?','To find one perfect sentence|To notice choices in tone|To test spelling only|To publish a dictionary',1,'its aim is to notice choices','B đúng mục tiêu; A bị phủ định trực tiếp, C quá hẹp, D không nhắc xuất bản.'],
 ['A small solar roof','The community theatre installed solar panels above its rehearsal room. On sunny afternoons, they supply part of the electricity used for lighting and ventilation. The theatre still draws power from the grid at night, and its manager warns against claiming the building is fully independent. Students in a local engineering course will compare monthly output with weather records. The first results will be published after a full year.','What will students compare?','Ticket sales and weather|Electricity output and weather|Actors and engineers|Night and day attendance',1,'compare monthly output with weather records','B đúng; A, C, D ghép các chi tiết không liên quan hoặc không xuất hiện.'],
 ['A delayed parcel','Hello, this is Lena from Valley Books. I am calling about the dictionary you ordered on Tuesday. Our delivery company has found the parcel, but the label was damaged, so it did not leave the depot yesterday. We can send it again tomorrow for delivery on Friday. If you need the book sooner, I can reserve a copy at our High Street shop for collection this afternoon. Please call us before four to choose an option. There is no extra charge.','Why did the parcel not leave the depot?','The label was damaged|The shop closed early|The customer changed address|The book was out of stock',0,'the label was damaged','A là nguyên nhân được nêu; B, C, D không có bằng chứng.'],
 ['Museum ticket reminder','Good morning. If you have booked a ticket for the railway museum today, please use the west entrance beside the old clock. The main entrance is being repaired until Thursday. Printed and digital tickets are both accepted. The guided tour starts at eleven, but the galleries open at ten. Visitors joining the tour should meet the guide near the model trains five minutes early. The café is open, although hot food will not be served before noon.','Where should tour visitors meet?','At the café|Near the model trains|At the main entrance|Beside the ticket office',1,'meet the guide near the model trains','B là điểm hẹn; A chỉ nói giờ đồ ăn, C đang sửa, D không được nêu.'],
 ['Train platform change','Attention, passengers for the 8:40 service to Lakeford. Your train will leave from platform five, not platform two as shown on some printed timetables. The departure time has not changed. If you need step-free access, please use the lift beside the ticket barriers. Station staff will be waiting on platform five to help with luggage. We apologise for the late announcement and ask you to keep the stairway clear.','What has changed?','The destination|The departure time|The platform|The ticket price',2,'leave from platform five, not platform two','C là thay đổi duy nhất; A, D không nêu, B được nói rõ là không đổi.'],
 ['Library workshop booking','Hi, this is Theo at the library. You asked about our beginner photography workshop. The Saturday morning class is full, but there are places in the Tuesday evening group. Both classes cover the same material, and you can borrow a camera during the session. Please bring a memory card if you have one; the library has a few spare cards. To confirm a place, reply to the email I sent today rather than calling the front desk.','How should a listener confirm a place?','Visit on Saturday|Reply to an email|Call the front desk|Bring a camera',1,'reply to the email I sent today','B là cách xác nhận; A đã đầy chỗ, C bị loại, D không cần vì có máy cho mượn.'],
 ['Garden volunteer update','Hello, volunteers. Tomorrow’s tree planting will begin at nine thirty instead of nine because the soil delivery is arriving later than expected. We will still meet by the north gate. Please wear strong shoes and bring water. The council will provide gloves and tools. If rain becomes heavy, we will plant the smaller trees under the shelter first, but the event will continue. Sandwiches will be available at midday.','Why is the start later?','Heavy rain is forecast|The soil delivery is late|The gate is closed|The volunteers need training',1,'soil delivery is arriving later than expected','B là lý do; A chỉ là phương án nếu mưa, C và D không được nêu.'],
 ['Health clinic hours','This is a message from Northside Clinic. From next Monday, our reception desk will open at eight thirty, half an hour earlier than before. Doctor appointments will still begin at nine. Patients collecting test results should use the side window, which opens at ten. Please do not come to the clinic for routine prescription renewals; you can request those through the website. If you cannot use the internet, call us after two in the afternoon.','What can patients request online?','Test results|Prescription renewals|Earlier doctor appointments|A new side window',1,'request those through the website','B đúng; A lấy ở cửa sổ bên, C giờ khám không đổi, D không phải dịch vụ.'],
 ['A campus shuttle','Welcome to the campus shuttle. This bus goes first to the science building and then to the sports centre. The library stop is temporarily closed because of road repairs. If you are going to the library, get off at the science building and follow the blue signs for a five-minute walk. The shuttle is free for students and staff who show an ID card. Visitors can buy a day ticket from the driver.','Where should library users get off?','At the science building|At the sports centre|At the closed library stop|At the main station',0,'get off at the science building','A là hướng dẫn cụ thể; B là điểm sau đó, C đóng, D không nhắc.'],
 ['The community concert','Good evening, and thank you for coming to the park concert. The youth orchestra will play first, followed by the jazz trio after a short break. Please keep the path behind the stage open for performers carrying equipment. You may take photographs without flash, but recording the full concert is not permitted. A collection box near the exit supports next year’s free events. The forecast is clear, so we expect to finish outdoors at nine.','What may the audience do?','Record the entire concert|Use flash photography|Take photographs without flash|Block the rear path',2,'take photographs without flash','C được cho phép; A và B bị cấm, D trái với yêu cầu giữ lối đi thông.'],
 ['New recycling bins','Residents of Birch Lane will receive two new recycling bins this week. The blue bin is for paper and clean cardboard; the yellow bin is for metal cans and plastic bottles. Glass still goes to the collection point outside the supermarket. Please rinse containers before placing them in a bin. The old mixed-recycling bags will be collected one final time on Friday. After that, crews will leave any such bags at the curb.','Where should residents put glass?','In the blue bin|In the yellow bin|Outside the supermarket|In the old bags',2,'collection point outside the supermarket','C đúng; A, B dành cho vật liệu khác, D sắp ngừng nhận.'],
 ['Water-saving notice','Hello, residents. Maintenance staff will check the water meters in this building on Wednesday between ten and noon. You do not need to stay at home because the meters are in the basement. If you have noticed a dripping tap, please report it through the building app by Tuesday evening. Repairs will be scheduled separately; the meter check itself will not interrupt your water supply. Notices with the final readings will be placed in the lobby on Thursday.','Will residents lose water during the check?','Yes, all morning|Yes, for one hour|No, supply continues|Only on Thursday',2,'will not interrupt your water supply','C được khẳng định trực tiếp; A, B, D đều trái thông báo.'],
 ['A lost umbrella','Hi, this is the reception desk at the Green Hotel. A guest left a dark green umbrella in the breakfast room this morning. It has a wooden handle and a small silver label with the initials M.K. If it belongs to you, please come to reception with your room number. We can keep it until Sunday, after which it will go to our central lost-property office. We have not found the blue coat reported yesterday.','Which item has been found?','A blue coat|A green umbrella|A silver watch|A wooden suitcase',1,'left a dark green umbrella','B đúng; A được nói là chưa tìm thấy, C và D không xuất hiện.'],
 ['Morning market report','Good morning. At today’s farmers’ market, the first strawberry harvest sold out by ten. Growers say the cool spring delayed the fruit by two weeks, but its quality is excellent. More strawberries are expected next Saturday. The fish stall will close early today because its refrigeration unit needs servicing. All other stalls remain open until two. Visitors who drove here should remember that the car park closes at three for a street festival.','Why will the fish stall close early?','Its refrigeration needs servicing|It sold all its fruit|A festival has begun|The car park is full',0,'refrigeration unit needs servicing','A đúng; B nói về dâu, C diễn ra sau, D không được nêu.'],
 ['Book club change','Hello, book club members. Our meeting about The River House has moved from Thursday to Friday evening because the author can join us then by video. We will meet in the same room at seven. You can send questions in advance through the club page, but there will also be time to ask them live. Please finish only the first six chapters; we will discuss the ending next month. Tea and coffee will be available from six forty-five.','Why was the meeting moved?','The room is unavailable|The author can join on Friday|Members need longer to read|The club page is closed',1,'author can join us then by video','B là lý do; A, C, D không có trong lời nhắn.'],
 ['Harbour safety message','Attention, ferry passengers. Strong winds are expected later this afternoon, so the final return ferry will depart at four thirty instead of five fifteen. Outbound trips this morning are running normally. If you have a ticket for the later return, staff at the pier will help change it without a fee. Please check the notice board before walking to the beach, because conditions may change again. Bicycle spaces on the ferry are limited as usual.','What should passengers with later tickets do?','Pay a new fee|Speak to pier staff|Leave bicycles at home|Wait until five fifteen',1,'staff at the pier will help change it without a fee','B là hướng dẫn; A sai vì miễn phí, C không bắt buộc, D là giờ cũ.'],
 ['Evening language class','Hello, this is Maya from the adult learning centre. Your intermediate English class begins next Tuesday. The first session is in room twelve on the ground floor, not room twenty as printed in the old brochure. Please bring a notebook; the centre will provide reading materials. The teacher will ask everyone to introduce a place they know well, so you may prepare a few ideas, but no written homework is required. Classes finish at eight thirty.','Which room should learners use?','Room twelve|Room twenty|The library|The upstairs studio',0,'in room twelve on the ground floor','A là phòng mới; B là thông tin cũ, C và D không nhắc.'],
];

for (const skill of ['reading','listening']) {
  const rows = extensiveRows.slice(skill === 'reading' ? 0 : 15, skill === 'reading' ? 15 : 30);
  const items = rows.map(([title,text,prompt,choices,correct,evidence,explanation_vi], index) => {
    const options = choices.split('|');
    return {
      id: `extensive-${skill}-${String(index + 1).padStart(2,'0')}`,
      exam: 'toeic', skill, section: skill === 'reading' ? 'part7_single' : 'part4',
      level: 1 + Math.floor(index / 3), title, topic: 'everyday life',
      context: 'Đọc/nghe để hiểu ý chính; câu hỏi kiểm tra là tùy chọn.',
      passages: skill === 'reading' ? [{label:'Short text',text}] : [],
      audio_script: skill === 'listening' ? [{speaker:'Narrator',voice:index % 2 ? 'en-GB':'en-US',text}] : [],
      questions: [{id:'q1',type:'mcq',prompt,options,answer:'ABCD'[correct],explanation_vi,evidence,skill_tag:'detail'}],
      vocab: [],
    };
  });
  save(`toeic/${skill}/extensive.json`, {items});
}

// Lexical rows: term | Vietnamese meaning | part of speech | English context
// sentence | collocation. No synthetic inflections are counted as new entries.
const lexicalSets = {
  'travel_transport':
`itinerary|lịch trình|noun|The guide emailed our revised itinerary before departure.|revised itinerary
departure|sự khởi hành|noun|The departure board showed a twenty-minute delay.|departure board
arrival|sự đến nơi|noun|Please text me after your arrival in Hanoi.|arrival time
boarding|việc lên máy bay|noun|Boarding begins at gate twelve in ten minutes.|boarding pass
layover|thời gian quá cảnh|noun|Our layover in Seoul is long enough for lunch.|short layover
connection|chuyến nối tiếp|noun|A late train could make us miss our connection.|miss a connection
terminal|nhà ga|noun|The shuttle runs between the two terminals.|airport terminal
concourse|sảnh hành khách|noun|The café is at the far end of the concourse.|main concourse
platform|sân ga|noun|Passengers waited on platform four for the express.|train platform
carriage|toa tàu|noun|Bicycles are allowed in the last carriage.|last carriage
fare|giá vé|noun|The return fare is cheaper when booked online.|return fare
transfer|chuyển tuyến|verb|Transfer to the green line at Central Station.|transfer to a line
commute|đi làm hằng ngày|verb|She commutes by ferry during the summer.|commute by ferry
congestion|tắc nghẽn giao thông|noun|Congestion is worst near the bridge at eight.|traffic congestion
detour|đường vòng|noun|The driver took a detour around the closed tunnel.|take a detour
diversion|việc chuyển hướng|noun|The road diversion added fifteen minutes to the trip.|road diversion
pedestrian|người đi bộ|noun|Pedestrians should use the crossing near the library.|pedestrian crossing
intersection|giao lộ|noun|Turn left at the next intersection.|busy intersection
roundabout|vòng xuyến|noun|Take the third exit at the roundabout.|at the roundabout
shuttle|xe đưa đón|noun|A free shuttle links the hotel and station.|free shuttle
charter|thuê trọn chuyến|verb|The club chartered a bus for the away game.|charter a bus
reservation|đặt chỗ|noun|Your reservation includes a window seat.|confirm a reservation
accommodation|chỗ lưu trú|noun|The course fee does not include accommodation.|book accommodation
amenity|tiện nghi|noun|The hotel lists a shared kitchen among its amenities.|hotel amenities
concierge|nhân viên hỗ trợ khách|noun|Ask the concierge to arrange a taxi.|hotel concierge
reception|quầy lễ tân|noun|Leave your room key at reception.|at reception
check-in|việc làm thủ tục nhận phòng|noun|Online check-in closes two hours before the flight.|online check-in
checkout|việc trả phòng|noun|Late checkout is available for an extra fee.|late checkout
voucher|phiếu sử dụng dịch vụ|noun|Show this voucher at the museum entrance.|travel voucher
refund|khoản hoàn tiền|noun|The airline issued a full refund after the cancellation.|full refund
reimbursement|khoản hoàn trả chi phí|noun|Staff can request reimbursement for train tickets.|travel reimbursement
complimentary|miễn phí kèm dịch vụ|adjective|Guests receive a complimentary breakfast.|complimentary breakfast
upgrade|nâng hạng|noun|The airline offered an upgrade to business class.|seat upgrade
baggage|hành lý|noun|Keep valuables in your hand baggage.|hand baggage
luggage|hành lý|noun|Heavy luggage can be stored under the bus.|large luggage
carry-on|hành lý xách tay|noun|Her carry-on fits under the seat.|carry-on bag
aisle|lối đi giữa các hàng ghế|noun|Please keep the aisle clear during boarding.|aisle seat
window seat|ghế cạnh cửa sổ|noun|He requested a window seat for the long flight.|request a window seat
customs|hải quan|noun|Travellers declared the goods at customs.|clear customs
immigration|kiểm soát nhập cảnh|noun|The queue at immigration moved quickly.|pass immigration
passport|hộ chiếu|noun|Check the expiry date on your passport.|valid passport
visa|thị thực|noun|Some visitors need a visa before arrival.|apply for a visa
currency|tiền tệ|noun|The ticket price is shown in local currency.|local currency
exchange rate|tỷ giá|noun|We checked the exchange rate before paying.|exchange rate
landmark|địa danh nổi bật|noun|The old clock tower is a useful landmark.|local landmark
excursion|chuyến tham quan ngắn|noun|The class went on an excursion to the coast.|day excursion
guidebook|sách hướng dẫn du lịch|noun|The guidebook recommends the quieter northern trail.|travel guidebook
trail|đường mòn|noun|The trail closes after heavy rain.|walking trail
route|tuyến đường|noun|The new bus route avoids the city centre.|bus route
schedule|thời gian biểu|noun|The ferry schedule changes in winter.|ferry schedule
delay|sự chậm trễ|noun|The delay was caused by track repairs.|unexpected delay
cancellation|việc hủy bỏ|noun|The storm caused the cancellation of two flights.|flight cancellation
disruption|sự gián đoạn|noun|Passengers received alerts about the disruption.|service disruption
accessible|có thể tiếp cận cho người khuyết tật|adjective|The station has an accessible lift.|accessible entrance
step-free|không có bậc thang|adjective|Use the south entrance for step-free access.|step-free access
proximity|sự gần kề|noun|The hotel's proximity to the station saves time.|close proximity
destination|điểm đến|noun|The final destination is printed on your ticket.|final destination
embark|lên tàu|verb|Passengers may embark after the safety check.|embark on a journey
disembark|xuống tàu|verb|Wait until the ferry stops before you disembark.|disembark from a ferry
transit|việc quá cảnh|noun|The transit area has shops and seating.|in transit`,
  'health_wellbeing':
`symptom|triệu chứng|noun|A persistent cough can be a symptom of infection.|common symptom
diagnosis|chẩn đoán|noun|The doctor explained the diagnosis in plain language.|medical diagnosis
treatment|phương pháp điều trị|noun|The treatment requires several follow-up visits.|effective treatment
therapy|liệu pháp|noun|Physical therapy helped her regain movement.|physical therapy
prescription|đơn thuốc|noun|You can renew a prescription through the clinic website.|renew a prescription
dosage|liều dùng|noun|Read the label to confirm the correct dosage.|recommended dosage
vaccine|vắc-xin|noun|The clinic offered a vaccine to eligible patients.|receive a vaccine
immunity|khả năng miễn dịch|noun|Immunity may change over time.|develop immunity
infection|sự nhiễm trùng|noun|Staff cleaned the wound to reduce infection risk.|risk of infection
inflammation|tình trạng viêm|noun|The scan showed mild inflammation around the joint.|reduce inflammation
chronic|mạn tính|adjective|Chronic pain can affect sleep and concentration.|chronic condition
acute|cấp tính|adjective|The nurse assessed the patient's acute symptoms.|acute illness
preventive|mang tính phòng ngừa|adjective|Preventive care includes regular screenings.|preventive care
screening|việc sàng lọc|noun|The hospital offers free blood-pressure screening.|health screening
checkup|buổi khám định kỳ|noun|He booked a checkup before starting the new job.|annual checkup
recovery|sự hồi phục|noun|Recovery took longer than the athlete expected.|speed recovery
rehabilitation|sự phục hồi chức năng|noun|Rehabilitation began a week after surgery.|rehabilitation programme
mobility|khả năng vận động|noun|The exercises improved her mobility.|limited mobility
endurance|sức bền|noun|Swimming twice a week improved his endurance.|build endurance
hydration|việc cung cấp đủ nước|noun|Good hydration matters during long walks.|maintain hydration
nutrition|dinh dưỡng|noun|The school teaches basic nutrition through cooking.|balanced nutrition
dietary|thuộc chế độ ăn|adjective|Tell the organiser about any dietary restrictions.|dietary requirements
ingredient|thành phần|noun|Check the ingredient list for peanuts.|ingredient list
allergy|dị ứng|noun|Her allergy to nuts requires careful meal planning.|food allergy
intolerance|sự không dung nạp|noun|Milk intolerance is different from an allergy.|lactose intolerance
metabolism|sự trao đổi chất|noun|The lecture examined how exercise affects metabolism.|energy metabolism
sedentary|ít vận động|adjective|A sedentary routine may increase health risks.|sedentary lifestyle
wellbeing|sức khỏe thể chất và tinh thần|noun|Flexible hours improved staff wellbeing.|employee wellbeing
stress|căng thẳng|noun|Regular breaks can reduce stress during exams.|manage stress
fatigue|mệt mỏi kéo dài|noun|Fatigue made it difficult to focus in class.|mental fatigue
anxiety|lo âu|noun|The counsellor taught techniques for managing anxiety.|reduce anxiety
resilience|khả năng phục hồi|noun|Supportive friendships can build resilience.|emotional resilience
sleep deprivation|thiếu ngủ|noun|Sleep deprivation can impair memory.|effects of sleep deprivation
concentration|sự tập trung|noun|Noise in the corridor broke her concentration.|improve concentration
mindfulness|sự chú tâm|noun|The class practised mindfulness for five minutes.|mindfulness practice
breathing|hơi thở|noun|Slow breathing helped him calm down before speaking.|breathing exercise
posture|tư thế|noun|Good posture can reduce neck strain at a desk.|upright posture
strain|sự căng cơ|noun|The runner rested after a mild ankle strain.|muscle strain
injury|chấn thương|noun|Protective equipment reduced the risk of injury.|prevent injury
fracture|vết gãy xương|noun|The X-ray confirmed a small fracture.|bone fracture
appointment|cuộc hẹn khám|noun|She changed her appointment to Friday afternoon.|book an appointment
referral|giấy giới thiệu khám chuyên khoa|noun|The patient needed a referral to see a specialist.|medical referral
specialist|bác sĩ chuyên khoa|noun|A skin specialist reviewed the test results.|see a specialist
clinic|phòng khám|noun|The clinic opens at eight thirty on weekdays.|local clinic
ward|khoa bệnh viện|noun|Visitors must report to the ward desk.|hospital ward
outpatient|bệnh nhân ngoại trú|noun|Outpatients can collect medicine at the ground-floor pharmacy.|outpatient service
patient|bệnh nhân|noun|Each patient received a clear written summary.|patient record
consent|sự đồng ý sau khi được thông tin|noun|The nurse asked for consent before the procedure.|informed consent
confidential|bảo mật|adjective|Medical records are kept confidential.|confidential information
evidence-based|dựa trên bằng chứng|adjective|The clinic follows evidence-based guidelines.|evidence-based care
intervention|biện pháp can thiệp|noun|Early intervention can prevent further problems.|early intervention
outcome|kết quả|noun|Researchers tracked outcomes for six months.|health outcome
side effect|tác dụng phụ|noun|The leaflet lists possible side effects.|possible side effect
sedative|thuốc an thần|noun|The doctor explained when the sedative would take effect.|mild sedative
relapse|sự tái phát|noun|The support group helped people manage relapse.|prevent relapse
fitness|thể lực|noun|The programme combines walking and strength training for fitness.|physical fitness
stamina|sức dẻo dai|noun|She built stamina by increasing distance gradually.|build stamina
calorie|đơn vị calo|noun|Food labels show calories per serving.|calorie intake
portion|khẩu phần|noun|The guide recommends a smaller portion of rice.|portion size
balanced|cân đối|adjective|A balanced meal includes vegetables and protein.|balanced diet`,
  'environment_energy':
`ecosystem|hệ sinh thái|noun|The wetland ecosystem supports many bird species.|fragile ecosystem
biodiversity|đa dạng sinh học|noun|Planting native trees can improve biodiversity.|protect biodiversity
habitat|môi trường sống|noun|Road construction divided the animals' habitat.|natural habitat
species|loài|noun|Several species of frogs live near the stream.|endangered species
conservation|sự bảo tồn|noun|The town funds conservation of its coastal dunes.|wildlife conservation
restoration|sự phục hồi|noun|River restoration brought fish back to the area.|habitat restoration
reforestation|việc trồng lại rừng|noun|Reforestation can protect slopes from erosion.|reforestation project
deforestation|nạn phá rừng|noun|Satellite images revealed rapid deforestation.|reduce deforestation
erosion|sự xói mòn|noun|Tree roots help prevent soil erosion.|coastal erosion
wetland|vùng đất ngập nước|noun|The wetland stores water after heavy rain.|coastal wetland
watershed|lưu vực|noun|The watershed supplies water to three villages.|river watershed
runoff|nước chảy tràn|noun|Rainwater runoff carried soil into the lake.|surface runoff
drought|hạn hán|noun|The long drought reduced crop yields.|severe drought
flooding|lũ lụt|noun|New drains reduced flooding on the main road.|urban flooding
rainfall|lượng mưa|noun|Rainfall was below average in June.|annual rainfall
precipitation|giáng thủy|noun|The weather station measures daily precipitation.|average precipitation
climate|khí hậu|noun|Farmers adapted planting dates to the local climate.|changing climate
emission|lượng phát thải|noun|The factory reported lower emissions after upgrades.|carbon emissions
carbon footprint|dấu chân carbon|noun|The company measured its carbon footprint for deliveries.|reduce a carbon footprint
renewable|có thể tái tạo|adjective|The island uses renewable energy from wind.|renewable energy
solar panel|tấm pin mặt trời|noun|Solar panels supply electricity to the library.|install solar panels
wind turbine|tuabin gió|noun|The wind turbine operates best on exposed hills.|wind turbine
hydropower|thủy điện|noun|The region generates electricity through hydropower.|hydropower plant
geothermal|thuộc địa nhiệt|adjective|Geothermal heat warms several public buildings.|geothermal energy
grid|lưới điện|noun|The new battery helps stabilise the power grid.|electricity grid
storage|việc lưu trữ|noun|Energy storage allows solar power to be used at night.|battery storage
efficiency|hiệu suất|noun|Better insulation improved the building's energy efficiency.|energy efficiency
insulation|vật liệu cách nhiệt|noun|Roof insulation keeps rooms cooler in summer.|roof insulation
consumption|mức tiêu thụ|noun|Water consumption fell after meters were installed.|energy consumption
resource|tài nguyên|noun|The project uses water as a shared resource.|natural resource
sustainable|bền vững|adjective|The café chose more sustainable packaging.|sustainable practice
compost|phân ủ hữu cơ|noun|Gardeners mixed compost into the dry soil.|make compost
recycle|tái chế|verb|Residents can recycle clean paper and cans.|recycle waste
landfill|bãi chôn lấp|noun|Less food waste now goes to landfill.|landfill site
biodegradable|có thể phân hủy sinh học|adjective|The bowls are made from biodegradable material.|biodegradable packaging
single-use|dùng một lần|adjective|The school stopped buying single-use cups.|single-use plastic
pollution|sự ô nhiễm|noun|Traffic pollution is highest beside the main road.|air pollution
contamination|sự nhiễm bẩn|noun|Testing found contamination in the groundwater.|water contamination
toxic|độc hại|adjective|Workers wore gloves when handling toxic chemicals.|toxic waste
monitoring|việc giám sát|noun|Regular monitoring showed improved water quality.|environmental monitoring
indicator|chỉ báo|noun|Insect numbers can be an indicator of stream health.|useful indicator
adaptation|sự thích ứng|noun|Coastal adaptation includes stronger sea walls.|climate adaptation
mitigation|sự giảm nhẹ tác động|noun|The plan combines mitigation with flood preparation.|emission mitigation
resilience|khả năng chống chịu|noun|More trees can improve a city's heat resilience.|climate resilience
vegetation|thảm thực vật|noun|Vegetation along the bank holds the soil together.|native vegetation
canopy|tán cây|noun|The tree canopy shaded the school courtyard.|urban tree canopy
seedling|cây non|noun|Volunteers planted seedlings after the rain.|tree seedling
native|bản địa|adjective|Native plants need less watering once established.|native species
invasive|xâm lấn|adjective|An invasive plant crowded out local flowers.|invasive species
pollinator|động vật thụ phấn|noun|Bees are important pollinators for fruit trees.|support pollinators
crop yield|sản lượng cây trồng|noun|Crop yields improved after the irrigation upgrade.|increase crop yields
irrigation|sự tưới tiêu|noun|Drip irrigation uses less water than sprinklers.|drip irrigation
reservoir|hồ chứa nước|noun|The reservoir reached a low level in August.|water reservoir
desalination|sự khử mặn|noun|Desalination supplies drinking water in dry regions.|desalination plant
sewage|nước thải sinh hoạt|noun|The city repaired its sewage treatment plant.|sewage treatment
wastewater|nước thải|noun|Treated wastewater is used to water parks.|treated wastewater
reusable|có thể tái sử dụng|adjective|Visitors are encouraged to bring reusable bottles.|reusable container
circular economy|kinh tế tuần hoàn|noun|Repair workshops support a circular economy.|circular economy
footprint|dấu vết tác động|noun|Researchers estimated the event's environmental footprint.|environmental footprint`,
  'academic_research':
`hypothesis|giả thuyết|noun|The team tested a hypothesis about sleep and memory.|test a hypothesis
methodology|phương pháp nghiên cứu|noun|The paper explains its methodology before presenting results.|research methodology
sample|mẫu nghiên cứu|noun|The sample included adults from five regions.|representative sample
participant|người tham gia nghiên cứu|noun|Each participant completed a short survey.|study participant
respondent|người trả lời khảo sát|noun|Respondents could skip questions they found unclear.|survey respondent
variable|biến số|noun|Age was one variable in the analysis.|control a variable
control group|nhóm đối chứng|noun|The control group did not receive the training.|control group
trial|cuộc thử nghiệm|noun|The trial lasted twelve weeks.|clinical trial
experiment|thí nghiệm|noun|The experiment compared two teaching methods.|conduct an experiment
observation|sự quan sát|noun|Field observations supported the laboratory finding.|field observation
dataset|tập dữ liệu|noun|The dataset contains anonymised travel records.|large dataset
survey|cuộc khảo sát|noun|The survey asked commuters about bus reliability.|conduct a survey
questionnaire|bảng câu hỏi|noun|Participants filled in a questionnaire at home.|complete a questionnaire
interview|cuộc phỏng vấn|noun|Researchers recorded each interview with permission.|in-depth interview
transcript|bản chép lời|noun|The team checked the transcript against the recording.|interview transcript
finding|phát hiện nghiên cứu|noun|One finding challenged the earlier theory.|key finding
result|kết quả|noun|The results differed between age groups.|research result
evidence|bằng chứng|noun|The claim requires stronger evidence.|supporting evidence
correlation|mối tương quan|noun|A correlation does not prove a cause.|strong correlation
causation|quan hệ nhân quả|noun|The study could not establish causation.|establish causation
bias|sự thiên lệch|noun|The researchers discussed possible selection bias.|selection bias
limitation|hạn chế|noun|The small sample was an important limitation.|study limitation
reliability|độ tin cậy|noun|Repeated measurements improved reliability.|test reliability
validity|tính hợp lệ|noun|The survey's validity depends on clear questions.|measurement validity
replication|sự lặp lại nghiên cứu|noun|Replication by other teams increased confidence.|independent replication
peer review|phản biện đồng cấp|noun|The journal sent the article for peer review.|peer-review process
publication|ấn phẩm nghiên cứu|noun|The publication summarises five years of data.|academic publication
citation|trích dẫn nguồn|noun|The student added a citation for the statistic.|provide a citation
reference|tài liệu tham khảo|noun|Check every reference before submitting the essay.|reference list
literature review|tổng quan tài liệu|noun|The literature review identifies gaps in previous work.|write a literature review
framework|khung phân tích|noun|The framework links policy, cost and behaviour.|theoretical framework
model|mô hình|noun|The model predicts demand under different prices.|predictive model
assumption|giả định|noun|The calculation relies on a simple assumption.|underlying assumption
estimate|ước tính|noun|Their estimate has a wide margin of error.|rough estimate
projection|dự báo|noun|Population projections changed after the census.|future projection
trend|xu hướng|noun|The chart shows a steady upward trend.|long-term trend
pattern|quy luật|noun|A seasonal pattern appears in the rainfall data.|recurring pattern
distribution|sự phân bố|noun|The graph shows the distribution of household sizes.|data distribution
proportion|tỷ lệ|noun|The proportion of cyclists rose over the decade.|large proportion
percentage|phần trăm|noun|The percentage fell by five points.|percentage point
ratio|tỷ số|noun|The ratio of teachers to pupils improved.|teacher-to-student ratio
average|mức trung bình|noun|The average hides differences between districts.|national average
median|giá trị trung vị|noun|The median income was lower than the mean.|median income
range|khoảng biến thiên|noun|The temperature range was unusually wide.|wide range
outlier|giá trị ngoại lệ|noun|One extreme outlier distorted the average.|statistical outlier
baseline|mốc ban đầu|noun|The team compared new scores with the baseline.|baseline measure
benchmark|chuẩn đối chiếu|noun|The school used the national figure as a benchmark.|performance benchmark
indicator|chỉ số chỉ báo|noun|Attendance is one indicator of engagement.|key indicator
significant|đáng kể|adjective|The difference was significant in the final analysis.|significant difference
preliminary|sơ bộ|adjective|Preliminary results suggest a small improvement.|preliminary result
consistent|nhất quán|adjective|The pattern was consistent across three surveys.|consistent finding
contradict|mâu thuẫn với|verb|The new evidence may contradict the earlier claim.|contradict a claim
support|ủng hộ bằng chứng|verb|The data support a cautious conclusion.|support a conclusion
demonstrate|chứng minh qua ví dụ|verb|The chart demonstrates a clear rise in demand.|demonstrate a trend
illustrate|minh họa|verb|The case study illustrates the practical challenge.|illustrate a point
evaluate|đánh giá|verb|The committee will evaluate the pilot programme.|evaluate effectiveness
assess|thẩm định|verb|Teachers assess progress throughout the course.|assess progress
analyse|phân tích|verb|Students analysed the survey responses.|analyse data
interpret|diễn giải|verb|Readers may interpret the same chart differently.|interpret results
infer|suy ra|verb|We cannot infer motive from attendance alone.|infer a cause
conclude|kết luận|verb|The authors conclude that more testing is needed.|conclude that
generalise|khái quát hóa|verb|It is risky to generalise from one small village.|generalise from a sample
qualitative|định tính|adjective|Qualitative interviews explored personal experiences.|qualitative research
quantitative|định lượng|adjective|The report includes quantitative measures of change.|quantitative data
longitudinal|theo dõi dài hạn|adjective|A longitudinal study followed families for a decade.|longitudinal study
cross-sectional|cắt ngang tại một thời điểm|adjective|The cross-sectional survey captured one year only.|cross-sectional study`,
  'technology_digital':
`device|thiết bị|noun|The app works on older devices as well as new ones.|mobile device
software|phần mềm|noun|The software receives security updates every month.|software update
hardware|phần cứng|noun|The technician checked the hardware before replacing it.|computer hardware
interface|giao diện|noun|The new interface makes the search button easier to find.|user interface
dashboard|bảng điều khiển|noun|The dashboard displays current energy use.|data dashboard
database|cơ sở dữ liệu|noun|The database stores records without customer names.|secure database
server|máy chủ|noun|The server was restarted after the maintenance window.|web server
network|mạng máy tính|noun|The office network was unavailable for twenty minutes.|local network
bandwidth|băng thông|noun|Video calls require more bandwidth than email.|limited bandwidth
latency|độ trễ|noun|High latency made the remote lesson difficult.|network latency
encryption|mã hóa|noun|Encryption protects messages while they travel.|end-to-end encryption
password|mật khẩu|noun|Choose a strong password for each account.|strong password
authentication|xác thực|noun|Two-step authentication adds a second check.|two-factor authentication
permission|quyền truy cập|noun|The manager changed the folder permissions.|access permission
privacy|quyền riêng tư|noun|The privacy notice explains how data are used.|protect privacy
consent|sự đồng ý|noun|Users gave consent before their location was stored.|user consent
backup|bản sao lưu|noun|The team restored the files from a nightly backup.|regular backup
recovery|khôi phục dữ liệu|noun|Data recovery took several hours.|disaster recovery
storage|dung lượng lưu trữ|noun|The account offers ten gigabytes of storage.|cloud storage
upload|tải lên|verb|Please upload the signed form before Friday.|upload a file
download|tải xuống|verb|Students can download the reading pack.|download a document
sync|đồng bộ|verb|The calendar will sync across your devices.|sync data
update|bản cập nhật|noun|The latest update fixed a login error.|security update
patch|bản vá|noun|The patch closed a known security gap.|apply a patch
bug|lỗi phần mềm|noun|A bug caused the form to submit twice.|software bug
glitch|trục trặc nhỏ|noun|A temporary glitch hid the timetable.|technical glitch
outage|sự ngừng dịch vụ|noun|The outage affected online bookings.|service outage
maintenance|bảo trì|noun|The website will be offline during maintenance.|scheduled maintenance
compatibility|khả năng tương thích|noun|Check compatibility before installing the tool.|device compatibility
accessibility|khả năng tiếp cận|noun|Accessibility testing revealed problems with small text.|digital accessibility
screen reader|trình đọc màn hình|noun|The page works with a screen reader.|screen-reader support
caption|phụ đề|noun|Captions help viewers follow speech in a noisy room.|closed captions
transcription|bản chép lời âm thanh|noun|A transcription is available below the video.|audio transcription
algorithm|thuật toán|noun|The algorithm sorts results by relevance.|search algorithm
automation|tự động hóa|noun|Automation reduced repetitive data entry.|process automation
artificial intelligence|trí tuệ nhân tạo|noun|Artificial intelligence can assist with text summaries.|artificial intelligence tool
machine learning|học máy|noun|The course introduces basic machine learning.|machine learning model
prediction|dự đoán|noun|The weather prediction changed after new measurements.|make a prediction
recommendation|gợi ý|noun|The platform's recommendations reflect past choices.|personalised recommendation
filter|bộ lọc|noun|Use the date filter to narrow the results.|search filter
query|truy vấn|noun|The database returned three matches for the query.|search query
keyword|từ khóa|noun|Choose a specific keyword to find the report.|relevant keyword
metadata|siêu dữ liệu|noun|The photo metadata records when it was taken.|file metadata
format|định dạng|noun|Please submit the image in a common format.|file format
resolution|độ phân giải|noun|A higher resolution makes the diagram easier to read.|image resolution
prototype|nguyên mẫu|noun|Users tested the prototype before launch.|working prototype
iteration|lần cải tiến|noun|Each iteration improved the booking flow.|design iteration
deployment|việc triển khai|noun|The deployment was postponed until the tests passed.|software deployment
integration|sự tích hợp|noun|Integration with the calendar reduced manual work.|system integration
configuration|cấu hình|noun|The default configuration suits most users.|system configuration
setting|cài đặt tùy chọn|noun|Change the notification setting in your profile.|privacy setting
notification|thông báo|noun|A notification appears when the file is ready.|push notification
subscription|gói đăng ký|noun|The subscription renews at the end of the month.|monthly subscription
platform|nền tảng|noun|The platform connects local tutors with learners.|online platform
browser|trình duyệt|noun|Refresh the browser after saving the form.|web browser
cache|bộ nhớ đệm|noun|Clearing the cache restored the latest page.|browser cache
cookie|tệp cookie|noun|The site uses a cookie to remember your language.|session cookie
link|đường dẫn liên kết|noun|The email contains a link to the webinar.|secure link
QR code|mã QR|noun|Scan the QR code at the museum entrance.|scan a QR code
digital literacy|năng lực số|noun|The library teaches digital literacy to adults.|digital literacy skills
cybersecurity|an ninh mạng|noun|Cybersecurity training covers suspicious emails.|cybersecurity training
phishing|lừa đảo lấy thông tin|noun|The message was a phishing attempt.|phishing email
malware|phần mềm độc hại|noun|Updated software helps block malware.|malware infection`,
  'education_learning':
`curriculum|chương trình học|noun|The new curriculum includes media literacy.|school curriculum
syllabus|đề cương môn học|noun|The syllabus lists weekly readings.|course syllabus
module|học phần|noun|Students complete the research module in May.|training module
semester|học kỳ|noun|The autumn semester begins next week.|autumn semester
term|học kỳ|noun|The school term ends in July.|school term
lecture|bài giảng|noun|The lecture introduced three theories of learning.|attend a lecture
tutorial|buổi hướng dẫn nhóm nhỏ|noun|The tutorial gave students time to ask questions.|small-group tutorial
seminar|hội thảo học thuật nhỏ|noun|The seminar focused on urban transport.|research seminar
workshop|buổi thực hành|noun|The workshop taught basic bicycle repair.|practical workshop
assignment|bài tập được giao|noun|The assignment is due on Friday.|submit an assignment
coursework|bài làm trong khóa học|noun|Coursework counts for half the final grade.|assessed coursework
assessment|việc đánh giá|noun|The assessment includes an oral presentation.|formative assessment
feedback|phản hồi|noun|Detailed feedback helped her revise the essay.|constructive feedback
rubric|bảng tiêu chí chấm|noun|The teacher shared the rubric before the task.|scoring rubric
criterion|tiêu chí|noun|Clarity is one criterion for the presentation.|assessment criterion
grade|điểm số|noun|He earned a higher grade after revising his work.|final grade
scholarship|học bổng|noun|The scholarship covers tuition and books.|apply for a scholarship
tuition|học phí|noun|Tuition fees vary between programmes.|tuition fee
grant|khoản tài trợ|noun|The grant paid for new laboratory equipment.|research grant
bursary|trợ cấp học tập|noun|A bursary helped her pay for transport.|student bursary
enrolment|việc ghi danh|noun|Online enrolment opens in August.|course enrolment
admission|sự tuyển sinh|noun|Admission to the programme requires an interview.|admission requirement
prerequisite|môn học tiên quyết|noun|Statistics is a prerequisite for the advanced course.|course prerequisite
qualification|bằng cấp|noun|The job requires a recognised teaching qualification.|professional qualification
certificate|chứng chỉ|noun|Participants receive a certificate after the course.|course certificate
diploma|bằng tốt nghiệp|noun|She completed a diploma in graphic design.|earn a diploma
degree|bằng đại học|noun|A degree is not required for every technical role.|university degree
undergraduate|sinh viên bậc đại học|noun|Undergraduates can join the research project.|undergraduate student
postgraduate|học viên sau đại học|noun|Postgraduates attend a weekly methods seminar.|postgraduate course
apprenticeship|chương trình học nghề|noun|The apprenticeship combines paid work and classes.|start an apprenticeship
internship|kỳ thực tập|noun|Her internship lasted three months.|summer internship
mentor|người cố vấn|noun|A mentor reviewed his first project plan.|academic mentor
supervisor|người hướng dẫn|noun|The supervisor suggested a narrower research question.|research supervisor
peer|bạn đồng học|noun|Peers gave comments on each draft.|peer feedback
collaboration|sự hợp tác|noun|The project encourages collaboration between departments.|student collaboration
participation|sự tham gia|noun|Class participation improved after group activities.|active participation
engagement|mức độ gắn kết|noun|Short tasks increased learner engagement.|student engagement
motivation|động lực|noun|A clear goal can strengthen motivation.|intrinsic motivation
discipline|tính kỷ luật|noun|Regular practice requires discipline.|self-discipline
literacy|năng lực đọc viết|noun|The charity supports adult literacy programmes.|reading literacy
numeracy|năng lực tính toán|noun|The course develops basic numeracy skills.|basic numeracy
comprehension|khả năng hiểu|noun|The teacher checked comprehension with a short question.|reading comprehension
fluency|sự trôi chảy|noun|Repeated speaking tasks improved fluency.|speaking fluency
accuracy|độ chính xác|noun|She slowed down to improve pronunciation accuracy.|grammatical accuracy
proficiency|mức độ thành thạo|noun|The job requires English proficiency.|language proficiency
competence|năng lực|noun|The test measures practical communication competence.|professional competence
mastery|mức độ nắm vững|noun|Mastery of the basics takes regular practice.|skill mastery
retention|khả năng ghi nhớ lâu|noun|Spaced review improved vocabulary retention.|long-term retention
retrieval|việc truy xuất trí nhớ|noun|Retrieval practice helps learners remember more.|retrieval practice
revision|việc ôn tập|noun|She planned revision over several weeks.|exam revision
repetition|sự lặp lại|noun|Useful repetition focuses on difficult material.|spaced repetition
reflection|sự tự nhìn lại|noun|A short reflection helped him identify weak points.|self-reflection
strategy|chiến lược|noun|Scanning is a useful strategy for finding dates.|reading strategy
scaffolding|sự hỗ trợ từng bước|noun|The teacher removed scaffolding as students gained confidence.|learning scaffolding
independent|tự chủ|adjective|Independent learners check their own progress.|independent study
interactive|có tính tương tác|adjective|Interactive exercises kept the group engaged.|interactive lesson
inclusive|bao trùm|adjective|An inclusive classroom supports different learning needs.|inclusive education
accessible|dễ tiếp cận|adjective|The course offers accessible materials in several formats.|accessible materials
remote|từ xa|adjective|Remote lessons allowed rural students to join.|remote learning
blended|kết hợp trực tiếp và trực tuyến|adjective|The college offers blended learning options.|blended learning
vocational|thuộc đào tạo nghề|adjective|Vocational training prepares learners for specific jobs.|vocational course
academic|thuộc học thuật|adjective|Academic writing requires clear evidence.|academic writing
critical|có tính phản biện|adjective|Critical reading asks whether a claim is supported.|critical thinking
plagiarism|đạo văn|noun|The university teaches students how to avoid plagiarism.|academic plagiarism
paraphrase|diễn đạt lại|verb|Paraphrase the idea without changing its meaning.|paraphrase a sentence
summarise|tóm tắt|verb|Summarise the article in two sentences.|summarise an argument
outline|dàn ý|noun|A brief outline keeps the essay focused.|essay outline
draft|bản nháp|noun|Her first draft had a clear introduction.|first draft`,
  'city_housing':
`urbanisation|đô thị hóa|noun|Rapid urbanisation changed the edge of the city.|rapid urbanisation
suburb|vùng ngoại ô|noun|The new rail line connects three suburbs.|outer suburb
district|quận hoặc khu vực|noun|The arts district has several small theatres.|central district
neighbourhood|khu dân cư|noun|Residents planted trees throughout the neighbourhood.|local neighbourhood
municipality|chính quyền đô thị|noun|The municipality published a new cycling plan.|local municipality
infrastructure|cơ sở hạ tầng|noun|The bridge is part of the region's transport infrastructure.|public infrastructure
utility|dịch vụ thiết yếu|noun|Water is a basic utility for every household.|public utility
sewer|cống thoát nước|noun|Workers repaired the sewer beneath the road.|sewer system
drainage|hệ thống thoát nước|noun|Better drainage reduced flooding after storms.|storm drainage
zoning|quy hoạch phân vùng|noun|Zoning rules limit the height of buildings.|zoning regulation
planning|quy hoạch|noun|Public consultation is part of the planning process.|urban planning
permit|giấy phép|noun|The café needs a permit for outdoor tables.|building permit
inspection|đợt kiểm tra|noun|The inspection found a fault in the lift.|safety inspection
regulation|quy định|noun|New regulations require wider pavements.|building regulation
ordinance|sắc lệnh địa phương|noun|The town passed an ordinance on noise at night.|local ordinance
development|dự án phát triển|noun|The housing development includes a public garden.|housing development
redevelopment|sự tái phát triển|noun|Redevelopment turned the old depot into a market.|site redevelopment
renovation|sự cải tạo|noun|The library closed for a six-month renovation.|major renovation
restoration|việc trùng tu|noun|Restoration preserved the station's original windows.|building restoration
demolition|việc phá dỡ|noun|Demolition of the unsafe wall began on Monday.|planned demolition
construction|việc xây dựng|noun|Construction noise will stop after six each evening.|construction work
contractor|nhà thầu|noun|The contractor installed new street lighting.|building contractor
architect|kiến trúc sư|noun|The architect designed a courtyard with natural shade.|project architect
engineer|kỹ sư|noun|An engineer checked the bridge after the flood.|civil engineer
landlord|chủ nhà cho thuê|noun|The landlord replaced the broken heater.|private landlord
tenant|người thuê nhà|noun|Tenants reported the leak to the building manager.|long-term tenant
lease|hợp đồng thuê|noun|The lease ends at the close of the year.|sign a lease
rent|tiền thuê|noun|Rent increased when the contract was renewed.|monthly rent
mortgage|khoản vay thế chấp mua nhà|noun|They compared mortgage rates before buying.|mortgage payment
deposit|tiền đặt cọc|noun|The deposit will be returned after the inspection.|rental deposit
affordable|có thể chi trả|adjective|The city needs more affordable housing.|affordable housing
shortage|sự thiếu hụt|noun|A shortage of homes pushed prices up.|housing shortage
density|mật độ|noun|Higher housing density can support frequent buses.|population density
occupancy|mức sử dụng chỗ|noun|The building reached full occupancy in June.|occupancy rate
vacancy|chỗ trống|noun|There are few vacancies in the student residence.|rental vacancy
residence|nơi cư trú|noun|Her residence is near the campus.|student residence
apartment|căn hộ|noun|The apartment overlooks a small park.|studio apartment
complex|khu nhà|noun|The complex has a shared bicycle room.|housing complex
communal|dùng chung|adjective|Residents use a communal garden behind the flats.|communal space
public space|không gian công cộng|noun|The square became a popular public space.|public space
square|quảng trường|noun|Musicians performed in the main square.|town square
pavement|vỉa hè|noun|A wider pavement makes the street safer.|wide pavement
sidewalk|vỉa hè|noun|Children drew pictures on the sidewalk.|sidewalk repair
crossing|vạch qua đường|noun|Use the marked crossing near the school.|pedestrian crossing
cycle lane|làn xe đạp|noun|The cycle lane is separated from traffic.|protected cycle lane
bus lane|làn xe buýt|noun|A bus lane improved journey times.|dedicated bus lane
access|lối tiếp cận|noun|The new ramp provides access to the library.|wheelchair access
ramp|đường dốc|noun|The ramp is less steep than the old steps.|access ramp
lift|thang máy|noun|The lift stops on every floor.|passenger lift
ventilation|sự thông gió|noun|Good ventilation kept the hall comfortable.|natural ventilation
heating|hệ thống sưởi|noun|The heating is controlled separately in each room.|central heating
maintenance|việc bảo trì|noun|Regular maintenance extends the roof's life.|routine maintenance
repair|việc sửa chữa|noun|The repair took two hours to complete.|urgent repair
fault|lỗi hỏng|noun|Report an electrical fault to the caretaker.|electrical fault
hazard|mối nguy|noun|Loose tiles posed a trip hazard.|safety hazard
fire exit|lối thoát hiểm|noun|Never block a fire exit with boxes.|emergency fire exit
evacuation|sự sơ tán|noun|Staff practised the evacuation procedure.|building evacuation
amenity|tiện ích khu vực|noun|The park is a valued local amenity.|local amenity
facility|cơ sở vật chất|noun|The sports facility opens to the public on Sundays.|community facility
capacity|sức chứa|noun|The hall has a capacity of two hundred people.|seating capacity
heritage|di sản|noun|The council protected the area's industrial heritage.|cultural heritage
landmark|công trình nổi bật|noun|The clock tower is a familiar city landmark.|historic landmark
revitalise|hồi sinh|verb|The market helped revitalise the old harbour.|revitalise an area
preserve|bảo tồn|verb|The project will preserve the building's stone front.|preserve a building`,
  'economy_policy':
`economy|nền kinh tế|noun|The local economy depends on tourism and farming.|local economy
industry|ngành công nghiệp|noun|The region's textile industry employs thousands.|manufacturing industry
sector|lĩnh vực kinh tế|noun|Jobs grew fastest in the service sector.|public sector
market|thị trường|noun|The market for electric bicycles expanded.|consumer market
demand|nhu cầu|noun|Demand for evening buses rose after the concert hall opened.|consumer demand
supply|nguồn cung|noun|A poor harvest reduced the supply of tomatoes.|food supply
shortfall|mức thiếu hụt|noun|The hospital faced a shortfall in trained staff.|budget shortfall
surplus|mức thặng dư|noun|The farm sold its surplus vegetables locally.|budget surplus
deficit|thâm hụt|noun|The city reduced its budget deficit.|budget deficit
revenue|doanh thu|noun|Ticket revenue helped maintain the museum.|annual revenue
expenditure|chi tiêu|noun|Transport accounts for a large share of household expenditure.|public expenditure
budget|ngân sách|noun|The school set aside a budget for new books.|annual budget
funding|nguồn tài trợ|noun|The project secured funding from the council.|public funding
investment|khoản đầu tư|noun|Investment in rail lines can reduce congestion.|long-term investment
capital|vốn|noun|The start-up needed capital to buy equipment.|working capital
asset|tài sản|noun|The company listed the warehouse as an asset.|valuable asset
liability|khoản nợ phải trả|noun|The loan is recorded as a liability.|financial liability
debt|khoản nợ|noun|The family paid off its debt gradually.|manage debt
interest rate|lãi suất|noun|A higher interest rate raised monthly payments.|fixed interest rate
inflation|lạm phát|noun|Inflation made everyday goods more expensive.|rate of inflation
price index|chỉ số giá|noun|The price index tracks changes in household costs.|consumer price index
subsidy|khoản trợ cấp|noun|A subsidy made the bus pass cheaper for students.|government subsidy
tax|thuế|noun|The tax on sugary drinks increased this year.|sales tax
tariff|thuế nhập khẩu|noun|The tariff raised the cost of imported steel.|import tariff
regulation|quy định quản lý|noun|The regulation requires clear food labels.|safety regulation
compliance|sự tuân thủ|noun|The audit checked compliance with the new rules.|regulatory compliance
policy|chính sách|noun|The policy offers support to first-time buyers.|public policy
reform|sự cải cách|noun|The education reform changed teacher training.|policy reform
incentive|động lực khuyến khích|noun|A small incentive encouraged recycling.|financial incentive
initiative|sáng kiến|noun|The initiative connects local farmers with schools.|community initiative
programme|chương trình|noun|The training programme runs for six weeks.|government programme
scheme|chương trình hỗ trợ|noun|The council launched a home insulation scheme.|support scheme
pilot|chương trình thử nghiệm|noun|The city tested the idea in a six-month pilot.|pilot project
stakeholder|bên liên quan|noun|Residents are important stakeholders in the project.|key stakeholder
consultation|đợt tham vấn|noun|The council held a public consultation on the new road.|public consultation
proposal|đề xuất|noun|The proposal includes a new cycle path.|policy proposal
implementation|sự thực hiện|noun|Implementation will begin after staff training.|policy implementation
enforcement|việc thực thi|noun|Stronger enforcement reduced illegal dumping.|law enforcement
accountability|trách nhiệm giải trình|noun|Public reports improve accountability.|public accountability
transparency|tính minh bạch|noun|The charity publishes its accounts for transparency.|financial transparency
equity|sự công bằng|noun|The policy aims to improve equity in school access.|social equity
inequality|bất bình đẳng|noun|The report tracks income inequality.|income inequality
poverty|nghèo đói|noun|The programme supports families living in poverty.|reduce poverty
income|thu nhập|noun|Household income varied across districts.|annual income
wage|tiền công|noun|The minimum wage rose in January.|hourly wage
salary|tiền lương cố định|noun|Her salary is paid at the end of each month.|annual salary
employment|việc làm|noun|Employment in tourism rose during summer.|youth employment
unemployment|thất nghiệp|noun|The region's unemployment rate fell slightly.|unemployment rate
labour|lao động|noun|The farm relies on seasonal labour.|labour market
workforce|lực lượng lao động|noun|The hospital expanded its nursing workforce.|skilled workforce
productivity|năng suất|noun|Better tools improved workshop productivity.|labour productivity
output|sản lượng|noun|Factory output rose despite fewer working hours.|industrial output
growth|sự tăng trưởng|noun|Economic growth slowed in the final quarter.|steady growth
recession|suy thoái kinh tế|noun|During the recession, shops reduced opening hours.|economic recession
recovery|sự phục hồi kinh tế|noun|The recovery was strongest in small towns.|economic recovery
trade|thương mại|noun|Trade between the two regions increased.|international trade
export|hàng xuất khẩu|noun|Coffee is a major export for the region.|export market
import|hàng nhập khẩu|noun|The port handles imports of medical equipment.|import goods
retail|bán lẻ|noun|Retail sales increased before the holiday.|retail sector
wholesale|bán buôn|noun|The wholesaler supplies vegetables to restaurants.|wholesale price
consumer|người tiêu dùng|noun|Consumers compared prices before buying.|consumer choice
competition|sự cạnh tranh|noun|Competition encouraged shops to improve service.|market competition
monopoly|độc quyền|noun|A monopoly can limit customer choice.|market monopoly
enterprise|doanh nghiệp|noun|The town supports small enterprises with training.|small enterprise
entrepreneur|doanh nhân|noun|The entrepreneur opened a repair workshop.|local entrepreneur
innovation|sự đổi mới|noun|Innovation improved the battery's life.|technological innovation
risk|rủi ro|noun|The committee considered the risk of delays.|financial risk
return|lợi nhuận đầu tư|noun|Investors expected a modest return.|return on investment
profit|lợi nhuận|noun|The shop donated part of its profit to the shelter.|net profit
loss|khoản lỗ|noun|The business reported a loss after the flood.|operating loss`,
  'food_agriculture':
`agriculture|nông nghiệp|noun|Agriculture remains important to the district.|sustainable agriculture
harvest|vụ thu hoạch|noun|The apple harvest began earlier than expected.|autumn harvest
yield|sản lượng thu hoạch|noun|The new method increased the wheat yield.|crop yield
seed|hạt giống|noun|Save seeds from healthy plants for next year.|plant seeds
seedling|cây giống|noun|The seedlings were moved into larger pots.|young seedling
germination|sự nảy mầm|noun|Warm soil can speed germination.|seed germination
soil|đất trồng|noun|Healthy soil holds water and nutrients.|fertile soil
fertiliser|phân bón|noun|The farmer applied fertiliser only where needed.|organic fertiliser
compost|phân ủ|noun|Compost improved the garden's poor soil.|add compost
pesticide|thuốc trừ sâu|noun|The grower reduced pesticide use near the stream.|pesticide use
herbicide|thuốc diệt cỏ|noun|The farm avoids herbicides in the orchard.|chemical herbicide
irrigation|sự tưới tiêu|noun|Drip irrigation saved water in the dry season.|irrigation system
greenhouse|nhà kính|noun|Tomatoes grow in the greenhouse through winter.|heated greenhouse
orchard|vườn cây ăn quả|noun|The orchard produces pears and plums.|fruit orchard
pasture|đồng cỏ chăn thả|noun|Cattle grazed on the upper pasture.|open pasture
livestock|vật nuôi nông nghiệp|noun|The farm keeps livestock away from the stream.|raise livestock
crop rotation|luân canh cây trồng|noun|Crop rotation helped protect the soil.|practise crop rotation
organic|hữu cơ|adjective|The shop sells organic vegetables from nearby farms.|organic produce
seasonal|theo mùa|adjective|The menu changes with seasonal ingredients.|seasonal food
local produce|nông sản địa phương|noun|The market specialises in local produce.|buy local produce
perishable|dễ hỏng|adjective|Perishable fruit must be kept cool.|perishable goods
storage|sự bảo quản|noun|Cold storage extends the life of fresh fish.|cold storage
refrigeration|việc làm lạnh|noun|The stall closed when its refrigeration failed.|refrigeration unit
preservation|sự bảo quản thực phẩm|noun|Drying is an old method of food preservation.|food preservation
fermentation|sự lên men|noun|Fermentation gives the bread a sour flavour.|natural fermentation
pasteurisation|sự tiệt trùng bằng nhiệt|noun|Pasteurisation makes the milk safer to drink.|milk pasteurisation
packaging|bao bì|noun|The bakery switched to paper packaging.|recyclable packaging
label|nhãn|noun|The label lists all major allergens.|food label
expiry date|hạn sử dụng|noun|Check the expiry date before opening the carton.|expiry date
best-before date|ngày dùng tốt nhất|noun|The best-before date refers mainly to quality.|best-before date
shelf life|thời hạn bảo quản|noun|Fresh bread has a short shelf life.|extend shelf life
food waste|thức ăn bị lãng phí|noun|The café reduced food waste by offering smaller portions.|reduce food waste
surplus|phần dư|noun|The shop donated surplus bread to a shelter.|surplus food
donation|sự quyên góp|noun|Food donations are collected each Friday.|food donation
portion|khẩu phần|noun|A smaller portion suits a child.|serving portion
serving|một phần ăn|noun|One serving contains two pieces of fruit.|serving size
recipe|công thức nấu ăn|noun|The recipe uses lentils instead of meat.|simple recipe
ingredient|nguyên liệu|noun|Fresh ginger is the main ingredient.|key ingredient
seasoning|gia vị nêm|noun|The soup needs a little more seasoning.|add seasoning
flavour|hương vị|noun|Roasting brings out the vegetable's flavour.|rich flavour
texture|kết cấu thực phẩm|noun|The bread has a light texture.|smooth texture
nutrient|chất dinh dưỡng|noun|Beans provide several important nutrients.|essential nutrient
protein|chất đạm|noun|Lentils are a useful source of protein.|plant protein
fibre|chất xơ|noun|Whole grains add fibre to the meal.|dietary fibre
carbohydrate|chất bột đường|noun|Rice is a common source of carbohydrate.|complex carbohydrate
fat|chất béo|noun|The nutrition panel lists fat per serving.|saturated fat
sugar|đường|noun|The drink contains less sugar than the old version.|added sugar
sodium|natri|noun|The label shows the sodium content.|high sodium
calorie|calo|noun|The menu lists calories beside each dish.|calorie count
allergen|chất gây dị ứng|noun|The kitchen marks common allergens on the menu.|food allergen
vegetarian|người ăn chay|noun|The restaurant offers two dishes for vegetarians.|vegetarian option
vegan|người ăn thuần chay|noun|The vegan soup contains no dairy products.|vegan meal
dairy|sản phẩm sữa|noun|The guest asked for a dairy-free dessert.|dairy product
whole grain|ngũ cốc nguyên hạt|noun|Whole grains take longer to digest.|whole grain
processed|đã qua chế biến|adjective|Highly processed food often contains extra salt.|processed food
freshness|độ tươi|noun|The chef checks the freshness of each delivery.|food freshness
hygiene|vệ sinh|noun|Kitchen hygiene is checked every month.|food hygiene
sanitation|điều kiện vệ sinh|noun|Better sanitation reduced illness in the village.|sanitation standard
contamination|sự nhiễm bẩn|noun|The lab tested the food for contamination.|cross-contamination
traceability|khả năng truy xuất nguồn gốc|noun|Traceability helps shops identify affected batches.|food traceability
supply chain|chuỗi cung ứng|noun|The storm disrupted the fish supply chain.|food supply chain
distribution|sự phân phối|noun|Distribution centres deliver produce to city shops.|food distribution
vendor|người bán|noun|A vendor offered samples of local cheese.|market vendor
wholesaler|nhà bán buôn|noun|The wholesaler delivers to restaurants twice a week.|food wholesaler
retailer|nhà bán lẻ|noun|The retailer checks deliveries each morning.|local retailer
consumer|người tiêu dùng|noun|Consumers asked for clearer labels.|consumer preference
affordability|khả năng chi trả|noun|The study examined the affordability of healthy food.|food affordability`,
  'culture_media':
`exhibition|triển lãm|noun|The exhibition shows photographs of the old harbour.|art exhibition
collection|bộ sưu tập|noun|The museum's collection includes early maps.|museum collection
artefact|hiện vật|noun|Each artefact has a label explaining its use.|historic artefact
archive|kho lưu trữ|noun|The archive preserves letters from local families.|digital archive
catalogue|danh mục|noun|Visitors can search the catalogue online.|museum catalogue
curator|người phụ trách trưng bày|noun|The curator selected objects for the new display.|museum curator
gallery|phòng trưng bày|noun|The gallery closes for repairs next month.|art gallery
venue|địa điểm tổ chức|noun|The theatre is an accessible venue for the festival.|event venue
audience|khán giả|noun|The audience applauded at the end of the play.|live audience
performer|người biểu diễn|noun|Performers arrived early for rehearsal.|stage performer
performance|buổi biểu diễn|noun|The performance begins at seven thirty.|live performance
rehearsal|buổi tập dượt|noun|The orchestra held a final rehearsal.|dress rehearsal
stage|sân khấu|noun|Staff carried the instruments onto the stage.|main stage
backstage|khu hậu trường|noun|Visitors are not allowed backstage without a guide.|backstage area
script|kịch bản|noun|The actors discussed changes to the script.|film script
scene|cảnh phim hoặc kịch|noun|The final scene takes place at the station.|opening scene
plot|cốt truyện|noun|The plot follows two siblings across a decade.|complex plot
character|nhân vật|noun|The main character makes a difficult decision.|central character
dialogue|lời thoại|noun|Natural dialogue made the story convincing.|spoken dialogue
narrator|người kể chuyện|noun|The narrator explains events from a child's view.|first-person narrator
perspective|góc nhìn|noun|The novel presents the same event from two perspectives.|different perspective
theme|chủ đề xuyên suốt|noun|Friendship is a central theme of the film.|recurring theme
genre|thể loại|noun|The festival includes several genres of music.|film genre
documentary|phim tài liệu|noun|The documentary examines life on a remote island.|short documentary
feature film|phim truyện dài|noun|The director's first feature film won an award.|feature film
animation|phim hoạt hình|noun|The animation uses hand-drawn images.|stop-motion animation
episode|tập chương trình|noun|The final episode will be released on Friday.|latest episode
series|loạt chương trình|noun|The radio series explores local history.|podcast series
broadcast|buổi phát sóng|noun|The live broadcast reached a wide audience.|live broadcast
streaming|việc phát trực tuyến|noun|Streaming lets viewers watch the lecture later.|video streaming
podcast|chương trình âm thanh theo tập|noun|The podcast interviews community gardeners.|weekly podcast
newsletter|bản tin định kỳ|noun|The library newsletter lists upcoming workshops.|monthly newsletter
headline|tiêu đề tin|noun|The headline overstated the research finding.|news headline
article|bài báo|noun|The article describes the new transport plan.|newspaper article
editorial|bài xã luận|noun|The editorial argued for safer streets.|newspaper editorial
column|chuyên mục báo|noun|Her weekly column covers local food.|weekly column
review|bài đánh giá|noun|The review praised the actors but criticised the ending.|film review
critic|nhà phê bình|noun|A critic discussed the play's unusual staging.|theatre critic
source|nguồn tin|noun|The reporter checked the source of the claim.|reliable source
fact-checking|việc kiểm chứng sự thật|noun|Fact-checking exposed an inaccurate figure.|independent fact-checking
misinformation|thông tin sai lệch|noun|Misinformation spread quickly after the storm.|online misinformation
rumour|tin đồn|noun|The school corrected a rumour about its opening hours.|false rumour
coverage|mức độ đưa tin|noun|Media coverage focused on the housing shortage.|news coverage
interviewee|người được phỏng vấn|noun|The interviewee asked to review the quotation.|radio interviewee
quotation|lời trích dẫn|noun|The report included a quotation from a volunteer.|direct quotation
caption|chú thích ảnh|noun|The caption identifies the people in the photo.|photo caption
illustration|hình minh họa|noun|An illustration explains how the machine works.|book illustration
photograph|bức ảnh|noun|The photograph shows the market in 1950.|historic photograph
portrait|chân dung|noun|The artist painted a portrait of her grandmother.|paint a portrait
landscape|phong cảnh|noun|The gallery displays landscapes of the northern coast.|landscape painting
sculpture|tác phẩm điêu khắc|noun|A stone sculpture stands beside the entrance.|public sculpture
craft|đồ thủ công|noun|Local crafts are sold at the weekend market.|traditional craft
ceramic|đồ gốm|noun|The museum has a collection of blue ceramics.|ceramic bowl
textile|vải dệt|noun|The exhibition explains traditional textile techniques.|woven textile
weaving|nghề dệt|noun|Visitors can watch a demonstration of weaving.|hand weaving
festival|lễ hội|noun|The music festival takes place each spring.|annual festival
parade|cuộc diễu hành|noun|The parade passed through the town centre.|street parade
ceremony|buổi lễ|noun|The award ceremony starts at six.|opening ceremony
tradition|truyền thống|noun|The village maintains a tradition of lantern making.|local tradition
custom|phong tục|noun|The guide explained the custom to visitors.|social custom
ritual|nghi thức|noun|The ritual marks the beginning of the harvest.|seasonal ritual
folklore|truyện dân gian|noun|The storyteller drew on regional folklore.|local folklore
legend|truyền thuyết|noun|The legend describes a hidden cave.|ancient legend
heritage|di sản|noun|Volunteers recorded the town's oral heritage.|cultural heritage
identity|bản sắc|noun|The mural reflects the neighbourhood's identity.|cultural identity
diversity|sự đa dạng|noun|The event celebrates linguistic diversity.|cultural diversity
representation|sự hiện diện trong truyền thông|noun|The panel discussed representation in children's books.|media representation
participation|sự tham gia|noun|Free tickets increased community participation.|public participation
volunteer|tình nguyện viên|noun|A volunteer showed guests to their seats.|festival volunteer
donation|khoản quyên góp|noun|The museum relies on small donations.|charitable donation
sponsor|nhà tài trợ|noun|A local business became the festival sponsor.|event sponsor
admission|phí vào cửa|noun|Admission is free on the first Sunday of each month.|free admission
ticket|vé|noun|Each ticket includes entry to the special gallery.|advance ticket
reservation|việc đặt chỗ|noun|Reservations for the workshop open tomorrow.|make a reservation
programme|chương trình sự kiện|noun|The printed programme lists all performers.|event programme
schedule|lịch chương trình|noun|The schedule changed when the singer fell ill.|performance schedule
premiere|buổi công chiếu đầu tiên|noun|The premiere attracted a large audience.|film premiere
release|đợt phát hành|noun|The book release is planned for September.|official release
publication|ấn phẩm|noun|The publication contains essays and photographs.|museum publication
copyright|bản quyền|noun|The publisher obtained copyright permission for the image.|copyright permission`,
};

const newWords = [];
const phonetics = require('./_phonetics.cjs');
const vietnameseExamples = require('./_example_vi.cjs');
function pronunciationNote(word, ipa) {
  const lower = word.toLowerCase();
  if (lower.includes(' ')) return 'Đây là một cụm từ; đọc liền theo nhịp, nhấn các thành tố có dấu ˈ trong IPA Mỹ.';
  if (lower.endsWith('tion')) return 'Đuôi -tion đọc /ʃən/; xem dấu ˈ để đặt trọng âm trước đuôi.';
  if (lower.endsWith('sion')) return 'Đuôi -sion có thể đọc /ʒən/ hoặc /ʃən/; nghe TTS và so với IPA Mỹ.';
  if (lower.endsWith('ity')) return 'Đuôi -ity thường kéo trọng âm về âm tiết ngay trước nó; đối chiếu dấu ˈ trong IPA.';
  if (lower.endsWith('able') || lower.endsWith('ible')) return 'Đuôi -able/-ible thường có âm /bəl/ yếu; tránh nhấn âm cuối.';
  if (lower.endsWith('ed')) return 'Chú ý cách đọc -ed theo âm đứng trước: /t/, /d/ hoặc /ɪd/; nghe mẫu trong ngữ cảnh.';
  if (lower.endsWith('s') && !lower.endsWith('ss')) return 'Giữ rõ âm cuối; nghe xem chữ -s được đọc /s/, /z/ hay /ɪz/.';
  const final = ipa.slice(1,-1).match(/(tʃ|dʒ|[ptkbdɡfvθðszʃʒmnŋlɹ])$/)?.[0];
  return final ? `Giữ rõ âm cuối /${final}/; đặt trọng âm theo dấu ˈ trong IPA Mỹ.` : 'Không thêm phụ âm cuối; đặt trọng âm theo dấu ˈ trong IPA Mỹ.';
}
const seenWords = new Set(
  fs.readdirSync(path.join(__dirname, 'vocab'))
    .filter(name => name.startsWith('toeic_') && name.endsWith('.json'))
    .flatMap(name => JSON.parse(fs.readFileSync(path.join(__dirname, 'vocab', name))).words)
    .map(entry => entry.word.toLowerCase())
);
for (const [topic, block] of Object.entries(lexicalSets)) {
  for (const line of block.trim().split('\n')) {
    const [word,meaning_vi,pos,example,collocation] = line.split('|');
    if (!word || !meaning_vi || !pos || !example || !collocation) throw Error(`incomplete lexical row: ${line}`);
    if (seenWords.has(word.toLowerCase())) continue;
    seenWords.add(word.toLowerCase());
    const ipa = phonetics[word];
    const example_vi = vietnameseExamples[word];
    if (!ipa || !example_vi) throw Error(`missing IPA or Vietnamese example: ${word}`);
    newWords.push({word,ipa,pos,meaning_vi,example,example_vi,collocations:[collocation],exam:topic === 'environment_energy' ? 'ielts':'both',level:topic === 'environment_energy' ? 3:2,topic,note_vi:pronunciationNote(word,ipa)});
  }
}
if (newWords.length !== 584) throw Error(`Expected 584 new words, got ${newWords.length}`);
save('vocab/supplement_a.json', {words:newWords});
