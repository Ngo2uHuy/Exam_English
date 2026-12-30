// Original generated photos and deterministic chart assets. No network calls.
// Reapply only image-related content fields; IDs, answer keys and bank quotas stay intact.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const scenes = [
  ['cafe', 'Working in a cafe', 'A man is typing on a laptop at a wooden cafe table. A cup of coffee and a wooden tray are on the table. Large windows and green plants are behind him.'],
  ['delivery', 'Loading a delivery van', 'Two workers wearing reflective vests are beside the open back doors of a delivery van. One worker is loading a cardboard box while the other holds a clipboard. More boxes are on the pavement.'],
  ['meeting-room', 'An empty meeting room', 'An empty meeting room contains a long table with chairs arranged around it. A whiteboard and a raised projection screen are on the wall. Bottles stand on the table, and daylight enters through the windows.'],
  ['pharmacy', 'At the pharmacy counter', 'A pharmacist in a white coat is handing a small bottle to a man across the counter. He is reaching out to receive it. Shelves of medicine are behind the pharmacist.'],
  ['painting', 'Painting a room', 'A man in overalls is standing on a stepladder and painting a wall with a roller. A paint tray and a container are on the covered floor. The room is unfurnished and a window is open.'],
  ['bicycles', 'Bicycles beside a canal', 'A row of bicycles is parked along a metal railing beside a canal. Trees line the path. Boats are moored on the opposite bank and a small bridge is visible in the distance.'],
  ['handshake', 'Greeting outside an office', 'A man and a woman wearing business suits are shaking hands on the steps outside a glass office building. The woman is holding a folder. Trees and parked cars can be seen along the street.'],
  ['water', 'Preparing a restaurant table', 'A server wearing a black apron is pouring water from a glass pitcher into a glass. Several glasses and folded napkins are on a table covered with a white cloth. No diners are seated at the table.'],
  ['baggage', 'Waiting for luggage', 'Passengers are standing around an airport baggage carousel. A man in a grey coat is reaching for a black suitcase on the belt while other passengers wait with luggage. An arrivals sign is overhead.'],
  ['market', 'Choosing fruit at a market', 'Fruit is displayed in wooden crates beneath a red-and-white striped awning. A vendor is arranging the fruit while a customer in front of the stall examines an apple.'],
  ['copier', 'Using the copy machine', 'A woman wearing a blue blouse is pressing a button on a copy machine while pages come out of the machine. Another woman is sitting at a nearby desk and reading a document.'],
  ['blueprints', 'Examining a building plan', 'Two construction workers wearing hard hats and reflective vests are examining a large plan. They are holding the sheet open in front of an unfinished building. One worker wears a white helmet and the other wears a yellow helmet.'],
].map(([name,title,description])=>({image:`toeic-p1-${name}.png`,title,description}));
const wrongReasons = [
  ['Không có thao tác thanh toán cà phê.',null,'Khay đang ở trên bàn, không được mang đi.','Người đàn ông không đóng cửa sổ.'],
  [null,'Không có ai rửa xe.','Các thùng được chất lên xe, không được mở trên vỉa hè.','Xe đang đỗ để bốc hàng, không có người lái đang đỗ xe.'],
  ['Phòng trống, không có cuộc họp đang diễn ra.','Không có người đang viết lên bảng.',null,'Không có người ngồi ở bàn.'],
  ['Khách không đọc to đơn thuốc.','Dược sĩ đang đưa chai thuốc, không xếp thuốc lên kệ.','Không thấy thao tác trả bằng thẻ.',null],
  ['Người đàn ông cầm con lăn, không treo tranh.',null,'Thang đang được dùng, không được gấp lại.','Hộp sơn ở trên sàn, không được mang qua phòng.'],
  [null,'Không có người đi xe qua cầu.','Không có thợ sửa xe.','Thuyền ở bờ đối diện, không ở một bến ngay cạnh dãy xe.'],
  ['Hai người không ký giấy tờ ở bàn.','Hai người đứng ngoài tòa nhà, không đi qua cửa xoay.',null,'Không có thao tác khóa cửa.'],
  ['Không có thực khách đọc thực đơn.','Khăn đã trải trên bàn, không đang được trải.','Không có ai dọn đĩa.',null],
  [null,'Không có máy bay hay thao tác chất hành lý lên máy bay.','Không có nhân viên soát vé ở cửa ra máy bay.','Hành lý ở quanh băng chuyền, không được đưa ra ngoài tòa nhà.'],
  ['Khách đang xem quả táo, không cân hoa quả.','Mái che vẫn được căng, không được tháo xuống.',null,'Người bán đang sắp xếp hoa quả, không đếm tiền.'],
  ['Không có thao tác dập ghim giấy.',null,'Không có người cất tài liệu vào tủ.','Một người nhìn máy photocopy, người kia nhìn tài liệu.'],
  ['Không có xe tải đang chạy.','Hai người đã đội mũ, không phát mũ cho nhau.','Không có thao tác đổ bê tông.',null],
];
// Two independent, fully correct sentences per prompt. Word forms may change, as in the task directions.
const writing = [
  [0,['man','use'],['A man is using a laptop at a cafe table.','The man uses a laptop beside a cup of coffee.']],
  [1,['while','carry'],['One worker is carrying a box while the other holds a clipboard.','While one worker holds a clipboard, the other is carrying a box into the van.']],
  [9,['customer','choose'],['A customer is choosing an apple at a fruit stall.','The customer is choosing fruit displayed under a striped awning.']],
  [3,['while','hand'],['The pharmacist is handing a bottle to a customer while he reaches towards her.','While the customer holds out his hand, the pharmacist is giving him a bottle.']],
  [4,['ladder','paint'],['A man on a ladder is painting a wall.','The man is painting the wall while standing on a ladder.']],
  [2,['although','meeting'],['Although the meeting room has a table and chairs, no one is using it.','Although chairs are arranged for a meeting, the room is empty.']],
  [5,['bicycle','park'],['Bicycles are parked along a railing beside a canal.','Several bicycles have been parked on the path by the water.']],
  [8,['passenger','while'],['Passengers are waiting while a man reaches for his suitcase.','While one passenger reaches for a black case, others wait beside the carousel.']],
  [10,['woman','operate'],['A woman is operating a copy machine.','The woman operates the copier while another woman reads a document.']],
  [6,['outside','shake'],['Two businesspeople are shaking hands outside an office building.','Standing outside the building, a man and a woman shake hands.']],
  [7,['pour','glass'],['A server is pouring water into a glass on the table.','Water is being poured from a pitcher into one of the glasses.']],
  [11,['worker','plan'],['Two workers are examining a large plan.','The workers are holding a plan open at a construction site.']],
  [0,['rather than','stand'],['Rather than standing, the man is sitting at a cafe table and using a laptop.','The man is working at the table rather than standing by the window.']],
  [2,['chair','arrange'],['Chairs are arranged around a long table.','The room contains chairs arranged along both sides of the table.']],
  [9,['while','arrange'],['A customer is examining an apple while the vendor arranges the fruit.','While the vendor arranges fruit beneath the awning, a customer inspects an apple.']],
];
const speaking = [
  [9,'This picture was taken at a fruit market. A vendor is standing behind wooden crates filled with fruit. In front of him, a customer is looking closely at an apple. A red-and-white awning covers the stall. I can see apples, oranges and pears arranged in separate groups. The two people seem to be discussing the fruit, and the stall looks well stocked.'],
  [11,'This is a picture of two workers at a construction site. They are wearing hard hats and reflective vests. The worker on the left has a white helmet, while the other has a yellow one. They are holding a large sheet of plans between them and looking at it together. Behind them, there is an unfinished building with exposed structural parts. They appear to be checking the plans before continuing their work.'],
  [8,'This picture shows a baggage claim area at an airport. Several passengers are standing beside a moving luggage carousel. In the foreground, a man in a grey coat is reaching for a black suitcase. Other people are waiting nearby with their bags. An arrivals sign hangs above the area, and the room is brightly lit. Everyone seems to be watching the belt so that they can collect their luggage.'],
  [0,'The picture shows a man working in a cafe. He is sitting at a wooden table and typing on a laptop. A cup of coffee is near the computer, and there is a wooden tray on the table as well. Large windows let daylight into the room, and I can see some green plants. The man appears focused on the screen. It looks like a quiet place to work or study.'],
  [7,'This picture was taken in a restaurant before customers have sat down. A server in a black apron is leaning towards a table and pouring water from a glass pitcher. Several glasses and folded napkins have already been placed on the white tablecloth. There are other tables and some plants in the background. The server appears to be preparing everything for the next guests, and the dining area looks tidy and comfortable.'],
  [1,'This picture shows two delivery workers at the back of a van. Both are wearing reflective vests. One worker is lifting a cardboard box through the open doors, while the other stands nearby holding a clipboard. More boxes are stacked on the pavement beside the vehicle. It looks as though they are checking the delivery while loading the goods. The scene is outdoors beside a building, and the van is parked close to the boxes.'],
  [10,'This is an office scene with two women. The woman in the foreground is standing at a copy machine and pressing a button. She is wearing a blue blouse, and some pages are coming out of the machine. Another woman is sitting at a desk behind her and reading a document. There are plants and large windows in the office. Both women seem busy with different tasks in a bright, quiet workspace.'],
  [2,'This photograph shows an empty meeting room. A long rectangular table occupies the centre, with chairs arranged around it. Bottles are standing on the tabletop. A whiteboard is attached to the wall, and a projection screen is rolled up above it. Large windows along one side allow natural light into the room. The furniture has been neatly arranged, so the room appears ready for a discussion or presentation, although no participants are there yet.'],
];
function update(relative, transform) {
  const file=path.join(root,relative), data=JSON.parse(fs.readFileSync(file,'utf8'));
  transform(data); fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
}
function bindAssets() {
update('content/toeic/listening/part1.json',data=>data.items.forEach((item,i)=>{
  const scene=scenes[i], question=item.questions[0], correct=question.answer.charCodeAt(0)-65;
  item.image=scene.image; item.image_description=scene.description;
  question.evidence=question.options[correct];
  question.explanation_vi=`Đáp án ${question.answer}: ${question.options[correct]} `+wrongReasons[i].flatMap((reason,j)=>reason ? [`${'ABCD'[j]} sai: ${reason}`] : []).join(' ');
  question.trap_vi='Phân biệt hành động đang diễn ra với đồ vật chỉ có mặt trong ảnh; kiểm tra chủ thể và vị trí.';
}));
update('content/toeic/writing/tasks_a.json',data=>{
 let index=0; for(const task of data.tasks){if(task.section!=='w_picture')continue;
  const [n,keywords,samples]=writing[index++], scene=scenes[n];
  Object.assign(task,{image:scene.image,title:`${scene.title} · sentence ${index}`,data:scene.description,keywords,topic:n===11?'construction':'daily_life',
    tips_vi:'Viết đúng một câu miêu tả điều nhìn thấy. Dùng đủ hai từ khóa; có thể thay đổi dạng từ. Không thêm chi tiết không có trong ảnh.',
    outline_vi:'Xác định chủ thể → chọn hành động/trạng thái → thêm vị trí. Với hai mệnh đề, kiểm tra chủ ngữ và liên từ.',
    useful_language:['is / are + V-ing','in the foreground','next to / beside','while + subject + verb'],
    samples:samples.map(text=>({score:'Score 3',text,comment_vi:'Dùng đủ hai từ khóa, miêu tả đúng ảnh và tạo thành một câu hoàn chỉnh. Đây là bài mẫu, không phải thang chấm heuristic chính thức.'}))});
 }
 if(index!==15)throw Error('Expected 15 writing picture tasks');
});
update('content/toeic/speaking/tasks_a.json',data=>{
 let index=0; for(const task of data.tasks){if(task.section!=='s_describe_picture')continue;
  const [n,text]=speaking[index++], scene=scenes[n];
  Object.assign(task,{image:scene.image,title:scene.title,data:scene.description,topic:'picture_description',
    tips_vi:'Mở bằng bối cảnh, miêu tả người/hành động chính rồi thêm hai chi tiết và vị trí. Dùng seems/appears cho suy đoán; không khẳng định điều không nhìn thấy.',
    outline_vi:'Bối cảnh → chủ thể/hành động chính → chi tiết/vị trí → nhận xét có điều kiện.',
    useful_language:['This picture was taken in / at ...','In the foreground, ...','In the background, ...','is / are wearing ...','It appears that ...'],
    samples:[{score:'Score 3',text,comment_vi:'Bài mẫu bám các chi tiết có trong ảnh, dùng vị trí và hiện tại tiếp diễn; phần suy đoán được diễn đạt có điều kiện. Điều chỉnh tốc độ để vừa thời gian trả lời.'}]});
 }
 if(index!==8)throw Error('Expected 8 speaking picture tasks');
});
update('content/ielts/writing/task1.json',data=>data.tasks.forEach(task=>{task.image=`${task.id}.png`;}));
}
if(require.main===module) {
  bindAssets();
  console.log('Bound 12 Part1, 15 Writing, 8 Speaking and 7 Task1 images.');
}
module.exports={scenes,bindAssets};
