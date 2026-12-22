// Curated public sources requested by the user. Stores links and our summaries, not exam questions.
// node scripts/resources_catalog.cjs --check-links: verify every URL, then write the catalog/report.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const root=path.resolve(__dirname,'..');
const providers={
 ets:['ETS','toeic','free','Tài liệu chính thức thuộc ETS. Miễn phí truy cập không đồng nghĩa được sao chép hay phân phối lại; mở bản gốc trên website ETS.','Đề mẫu và handbook công khai; đây là tài liệu làm quen, không mặc định là một đề thi đầy đủ.'],
 study4:['STUDY4','toeic','free_limited','Nội dung theo điều khoản STUDY4 và chủ sở hữu từng bộ đề. Chỉ lưu liên kết; không xác nhận quyền tái phân phối của từng bộ.','Thư viện công khai; việc làm bài, lưu kết quả hoặc xem một số nội dung có thể cần tài khoản/gói tương ứng.'],
 testpro:['TOEIC Test Pro','toeic','free_limited','Nội dung thuộc Estudyme/TOEIC Test Pro và bên cấp quyền. Dùng tại website nguồn theo điều khoản của họ.','Tên miền toeic-testpro.com hiện chuyển sang Estudyme. Có bài luyện miễn phí; hạn mức và tính năng theo tài khoản/gói.'],
 examenglish:['Exam English','toeic','free','Bài luyện thuộc Exam English/chủ sở hữu liên quan. Miễn phí xem trực tuyến; không có giấy phép mở được xác nhận để chép vào ngân hàng đề.','Bài luyện công khai; kiểm tra hướng dẫn và định dạng hiện hành trước khi dùng để mô phỏng thi.'],
 training:['TOEIC Training','toeic','free','Dùng bài luyện trên TOEIC Training theo điều khoản của website; không sao chép audio/câu hỏi sang ứng dụng.','Nguồn đúng là www.toeic-training.com có dấu gạch nối. Trang giới thiệu luyện miễn phí, không cần tài khoản; điểm quy đổi chỉ mang tính tham khảo.'],
 bc:['British Council','ielts','free','Tài liệu thuộc British Council và các chủ sở hữu IELTS liên quan. Mở tài liệu gốc; không tái xuất bản đề/audio.','Các trang practice dưới đây công khai. Các gói IELTS Ready hoặc dịch vụ khác có điều kiện truy cập riêng.'],
 ielts:['IELTS.org','ielts','free','Đề mẫu và tài liệu thuộc các đối tác IELTS. Truy cập miễn phí không phải giấy phép phân phối lại; giữ nguyên nguồn chính thức.','Đề mẫu chính thức và PDF được liên kết từ trang IELTS Academic sample questions.'],
 idp:['IDP IELTS','ielts','free','Tài liệu thuộc IDP/đối tác IELTS và bên cấp quyền. Dùng liên kết nguồn, không mirror file hoặc câu hỏi.','Bộ lọc có cả Academic và General Training; chọn Academic để phù hợp phạm vi ứng dụng. Một số dịch vụ khác có thể yêu cầu tài khoản.'],
 liz:['IELTS Liz','ielts','free','Bài học, bài mẫu thuộc IELTS Liz. Không chép lại nguyên bài, bản dịch hay bài mẫu nếu chưa có quyền; học tại nguồn.','Các trang bài học miễn phí; khóa Advanced và các sản phẩm khác tách riêng.'],
 advantage:['IELTS Advantage','ielts','free','Bài hướng dẫn thuộc IELTS Advantage. Chỉ lập chỉ mục liên kết và tóm tắt tự viết; không sao chép nguyên bài hoặc tài liệu khóa học.','Bài hướng dẫn công khai; VIP Academy và các chương trình trả phí là sản phẩm riêng.'],
};
// provider, slug, skill, kind, title, URL, our short description
const rows=[
 ['ets','prepare','general','reference','Hướng dẫn chuẩn bị TOEIC chính thức','https://www.ets.org/toeic/test-takers/prepare.html','Trang đầu mối cho tài liệu chuẩn bị TOEIC Listening/Reading và Speaking/Writing.'],
 ['ets','lr-sample','general','practice','Đề mẫu TOEIC Listening & Reading (PDF)','https://www.ets.org/content/dam/ets-org/pdfs/toeic/toeic-listening-reading-sample-test.pdf','Câu hỏi mẫu chính thức để đối chiếu dạng bài và hướng dẫn làm bài Nghe/Đọc.'],
 ['ets','lr-handbook','general','reference','Handbook TOEIC Listening & Reading (PDF)','https://www.ets.org/content/dam/ets-org/pdfs/toeic/toeic-listening-reading-test-examinee-handbook.pdf','Cẩm nang thí sinh: cấu trúc, quy trình và thông tin cần biết trước ngày thi.'],
 ['ets','sw-sample','general','practice','Đề mẫu TOEIC Speaking & Writing (PDF)','https://www.ets.org/content/dam/ets-org/pdfs/toeic/toeic-speaking-writing-sample-tests.pdf','Các dạng nhiệm vụ Nói/Viết chính thức để luyện cách đáp ứng yêu cầu đề.'],
 ['ets','sw-handbook','general','reference','Handbook TOEIC Speaking & Writing (PDF)','https://www.ets.org/content/dam/ets-org/pdfs/toeic/toeic-speaking-writing-examinee-handbook.pdf','Hướng dẫn thí sinh cho hai kỹ năng Nói/Viết.'],
 ['study4','lr','general','mock','Thư viện luyện TOEIC Listening & Reading','https://study4.com/tests/toeic/','Các bộ đề trực tuyến, luyện từng phần và bài thi có giới hạn thời gian.'],
 ['study4','mini','general','practice','TOEIC: đề rút gọn','https://study4.com/tests/toeic/mini/','Bài ngắn phù hợp phiên học ít thời gian; kiểm tra số câu và thời lượng từng bài trên nguồn.'],
 ['study4','sw','general','practice','Thư viện TOEIC Speaking & Writing','https://study4.com/tests/toeic-sw/','Trang tổng hợp các bộ luyện Nói/Viết của STUDY4.'],
 ['testpro','lr','general','practice','Luyện TOEIC Listening & Reading theo phần','https://estudyme.com/en/practice/toeic-practice/','Bài luyện Nghe/Đọc theo các phần thi trên TOEIC Test Pro.'],
 ['testpro','sw','general','practice','Luyện TOEIC Speaking & Writing','https://estudyme.com/en/practice/toeic-practice-speaking-writing/','Bài luyện riêng cho các nhóm nhiệm vụ Nói/Viết.'],
 ['testpro','full','general','mock','TOEIC Test Pro: Full Test LR','https://estudyme.com/en/test/toeic-test-full-test/','Lối vào chế độ full test Nghe/Đọc; xem quy định tài khoản và gói ngay tại nguồn.'],
 ['testpro','mini','general','practice','TOEIC Test Pro: Mini Test','https://estudyme.com/en/test/toeic-test-minitest/','Bài luyện rút gọn của TOEIC Test Pro.'],
 ['examenglish','lr','general','reference','Cấu trúc và bài luyện TOEIC Nghe/Đọc','https://www.examenglish.com/TOEIC/toeic_listening_and_reading.htm','Giới thiệu cấu trúc bài thi và đường dẫn tới các phần luyện.'],
 ['examenglish','part1','listening','practice','TOEIC Listening Part 1: Photographs','https://www.examenglish.com/TOEIC/TOEIC_listening_part1.htm','Luyện chọn câu mô tả ảnh bằng bài nghe của Exam English.'],
 ['examenglish','reading','reading','practice','TOEIC Reading: Incomplete Sentences','https://www.examenglish.com/TOEIC/TOEIC_reading.htm','Luyện ngữ pháp và từ vựng qua câu điền khuyết.'],
 ['examenglish','sw','general','reference','TOEIC Speaking & Writing: hướng dẫn','https://www.examenglish.com/TOEIC/toeic_speaking_and_writing.htm','Đọc hướng dẫn các nhóm nhiệm vụ Nói/Viết và kiểm tra thông tin thời lượng hiện hành.'],
 ['training','full','general','mock','TOEIC Training: Practice Test 3','https://www.toeic-training.com/toeic-test/practice-test-3/','Lối vào bài thi thử Listening/Reading; trang nguồn cung cấp đồng hồ và khóa đáp án theo phần.'],
 ['training','part1','listening','practice','TOEIC Training: Part 1','https://www.toeic-training.com/toeic-test/part-1-photographs/','Luyện Listening mô tả tranh; có đường dẫn tới các Part Nghe khác.'],
 ['training','part5','reading','practice','TOEIC Training: Part 5','https://www.toeic-training.com/toeic-test/part-5-incomplete-sentences/','Luyện câu chưa hoàn chỉnh và truy cập các phần Đọc khác từ website.'],
 ['bc','listening','listening','practice','British Council: Listening practice','https://takeielts.britishcouncil.org/prepare/ielts-free-practice-mock-tests/academic/listening','Bài nghe IELTS có audio, câu hỏi và tài liệu đối chiếu tại nguồn chính thức.'],
 ['bc','reading','reading','practice','British Council: Academic Reading practice','https://takeielts.britishcouncil.org/prepare/ielts-free-practice-mock-tests/academic/reading','Bài luyện đọc Academic và hướng dẫn các dạng câu hỏi.'],
 ['bc','writing','writing','practice','British Council: Academic Writing practice','https://takeielts.britishcouncil.org/prepare/ielts-free-practice-mock-tests/academic/writing','Đề luyện Task 1/Task 2 và tài liệu hướng dẫn tại British Council.'],
 ['bc','speaking','speaking','practice','British Council: Speaking mock tests','https://takeielts.britishcouncil.org/prepare/ielts-free-practice-mock-tests/academic/speaking','Bài thực hành phỏng vấn Nói và chuẩn bị các phần Speaking.'],
 ['ielts','academic','general','practice','IELTS.org: đề mẫu Academic','https://ielts.org/take-a-test/preparation-resources/sample-test-questions/academic-test','Đầu mối đề mẫu bốn kỹ năng, đáp án và transcript chính thức.'],
 ['ielts','writing-responses','writing','reference','IELTS.org: bài mẫu Writing có nhận xét (PDF)','https://ielts.org/cdn/computer-delivered-sample-tests-academic-writing/ielts-academic-writing-example-responses-to-parts-1-and-2-with-band-scores-and-examiner-comments.pdf','Bài làm mẫu kèm điểm và nhận xét giám khảo, được liên kết từ trang đề mẫu Academic.'],
 ['ielts','speaking-tasks','speaking','practice','IELTS.org: Speaking sample tasks (PDF)','https://ielts.org/cdn/ielts-downloadable-assets/ielts-sample-tests/ielts-speaking-sample-tasks-2023.pdf','Nhiệm vụ Nói mẫu chính thức cho luyện tập và đối chiếu yêu cầu.'],
 ['idp','listening','listening','practice','IDP: kho Listening practice tests','https://ielts.idp.com/prepare/all-test-types/listening/practice-test','Danh mục bài nghe; chọn dạng bài và bộ luyện phù hợp trên IDP.'],
 ['idp','reading','reading','practice','IDP: kho Reading practice tests','https://ielts.idp.com/prepare/all-test-types/reading/practice-test','Danh mục bài đọc; chọn bộ Academic trong bộ lọc của trang.'],
 ['idp','writing','writing','practice','IDP: kho Writing practice tests','https://ielts.idp.com/prepare/all-test-types/writing/practice-test','Đề luyện Viết cùng file câu hỏi/tài liệu kèm theo do IDP liên kết.'],
 ['idp','speaking','speaking','practice','IDP: kho Speaking practice tests','https://ielts.idp.com/prepare/all-test-types/speaking/practice-test','Nhiệm vụ luyện Nói và các nội dung chuẩn bị Speaking.'],
 ['liz','listening','listening','lesson','IELTS Liz: Listening lessons and practice','https://ieltsliz.com/ielts-listening/','Bài học, mẹo và bài tập nghe miễn phí theo dạng câu hỏi.'],
 ['liz','reading','reading','lesson','IELTS Liz: Reading lessons and tips','https://ieltsliz.com/ielts-reading-lessons-information-and-tips/','Hướng dẫn xử lý dạng câu hỏi và bài tập đọc.'],
 ['liz','task1','writing','lesson','IELTS Liz: Writing Task 1','https://ieltsliz.com/ielts-writing-task-1-lessons-and-tips/','Hướng dẫn biểu đồ, overview, số liệu và bài mẫu Task 1.'],
 ['liz','task2','writing','lesson','IELTS Liz: Writing Task 2','https://ieltsliz.com/ielts-writing-task-2/','Cách lập ý, phát triển đoạn và xem bài mẫu Task 2.'],
 ['liz','speaking','speaking','lesson','IELTS Liz: Speaking lessons','https://ieltsliz.com/ielts-speaking-free-lessons-essential-tips/','Bài học và hướng dẫn chuẩn bị các phần Speaking.'],
 ['advantage','task1','writing','lesson','IELTS Advantage: Writing Task 1','https://www.ieltsadvantage.com/writing-task-1/','Hướng dẫn tổ chức và phát triển bài Academic Task 1.'],
 ['advantage','task2','writing','lesson','IELTS Advantage: Writing Task 2','https://www.ieltsadvantage.com/writing-task-2/','Chiến lược lập luận, cấu trúc đoạn và đáp ứng yêu cầu bài luận.'],
 ['advantage','speaking','speaking','lesson','IELTS Advantage: Speaking','https://www.ieltsadvantage.com/ielts-speaking/','Hướng dẫn diễn đạt, luyện câu trả lời và chuẩn bị Speaking.'],
 ['advantage','reading','reading','lesson','IELTS Advantage: Reading','https://www.ieltsadvantage.com/ielts-reading-2/','Chiến lược làm bài và cách luyện các dạng Reading.'],
 ['advantage','listening','listening','lesson','IELTS Advantage: Listening','https://www.ieltsadvantage.com/ielts-listening-2/','Phương pháp ôn nghe và chiến lược xử lý câu hỏi Listening.'],
];

function catalog(){return rows.map(([key,slug,skill,kind,title,url,description_vi])=>{
 const [provider,exam,access,license_note_vi,check_note_vi]=providers[key];
 return {id:`web-${key}-${slug}`,title,provider,url,exam,skill,kind,access,license_note_vi,description_vi,verified_at:null,check_note_vi};
});}
async function verify(resources){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'exam-english-link-check-'));
 const report=[];let next=0;
 async function worker(){while(next<resources.length){const i=next++,r=resources[i];
  const args=['--location','--max-redirs','5','--max-time','25','--silent','--show-error'];
  if(r.url.endsWith('.pdf'))args.push('--head');
  args.push('--output',path.join(dir,i+'.response'),'--write-out','%{http_code}\n%{url_effective}\n%{content_type}',r.url);
  try{let status,url,type;
   if(!r.url.endsWith('.pdf')&&r.provider!=='ETS'){
    const response=await fetch(r.url,{signal:AbortSignal.timeout(25000)});
    status=String(response.status);url=response.url;type=response.headers.get('content-type')||'';
    fs.writeFileSync(path.join(dir,i+'.response'),await response.text());
   }else{
    const {stdout}=await exec(process.platform==='win32'?'curl.exe':'curl',args,{maxBuffer:1024*1024});
    [status,url,type]=stdout.trim().split(/\r?\n/).map(value=>value.trim());
   }
   const ok=status==='200'&&(!r.url.endsWith('.pdf')||/application\/pdf/i.test(type));
   report.push({id:r.id,status:Number(status),url,type,ok});
   if(ok){r.url=url;r.verified_at=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
  }catch(e){report.push({id:r.id,ok:false,error:e.message});}
 }}
 await Promise.all([worker(),worker(),worker(),worker()]);
 fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));
 const failed=report.filter(x=>!x.ok);
 console.log(JSON.stringify({checked:report.length,ok:report.length-failed.length,failed,report:path.join(dir,'report.json')},null,2));
 if(failed.length)throw Error('Some links need review; catalog was not overwritten.');
 return report;
}
async function main(){
 const resources=catalog();
 if(!process.argv.includes('--check-links'))throw Error('Use --check-links to verify before writing metadata.');
 await verify(resources);
 const dir=path.join(root,'content','resources');fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'websites.json'),JSON.stringify({resources},null,2)+'\n');
 const doc=['# Tài liệu TOEIC/IELTS từ 10 website','',`Kiểm tra liên kết: ${resources[0].verified_at}. ${resources.length} mục từ ${new Set(resources.map(r=>r.provider)).size} website. Chỉ lưu đường dẫn, phân loại và mô tả tự viết; mở đề/PDF/audio gốc tại nguồn. Không nhập đề của các website vào ngân hàng bài tự soạn.`,
  '', 'TOEIC Test Pro hiện chuyển sang Estudyme. TOEIC Training đúng là `www.toeic-training.com` có dấu gạch nối; `toeictraining.com` là website khác.',
  '', 'Miễn phí truy cập không đồng nghĩa giấy phép phân phối lại. STUDY4 và TOEIC Test Pro có nội dung/tính năng giới hạn hoặc phụ thuộc tài khoản; IELTS Liz và IELTS Advantage có khóa trả phí tách khỏi các bài hướng dẫn công khai bên dưới. Điều kiện có thể thay đổi.',
  '', '| Nguồn | Kỳ thi | Tài liệu | Kỹ năng | Truy cập |', '| --- | --- | --- | --- | --- |',
  ...resources.map(r=>`| ${r.provider} | ${r.exam.toUpperCase()} | [${r.title}](${r.url}) | ${{general:'Tổng hợp',listening:'Nghe',reading:'Đọc',writing:'Viết',speaking:'Nói'}[r.skill]} | ${r.access==='free_limited'?'Có phần miễn phí; xem điều kiện':'Công khai miễn phí'} |`),
  '', 'Metadata và lưu ý quyền sử dụng từng mục: [content/resources/websites.json](content/resources/websites.json).',
  '', 'Cập nhật kiểm tra: `node scripts/resources_catalog.cjs --check-links`. Lệnh chỉ kiểm tra URL và ghi danh mục; ứng dụng không tự truy cập các website bên ngoài.'];
 fs.writeFileSync(path.join(root,'MATERIALS.md'),doc.join('\n')+'\n');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={catalog};
