# Kho dữ liệu hệ thống

Kho dữ liệu tập trung của Exam_English. Nội dung riêng tư không đưa vào Git.

| Đường dẫn | Nội dung |
| --- | --- |
| `catalog.json` | Danh mục, đường dẫn và số liệu kiểm kê đã xác minh |
| `content/` | Snapshot học liệu hệ thống, có phần Tooich đã lọc; ảnh và giọng đọc được tham chiếu |
| `tooich/curation/knowledge.json` | Chỉ mục từ/nghĩa/từ loại đã chuẩn hóa và ID nguồn để tra cứu, đối chiếu trùng |
| `tooich/curation/report.json` | Tiêu chí lọc, checksum nguồn, mục trùng/lỗi đã loại và ID giữ lại |
| `online/` | Tài liệu thu thập từ nguồn trên mạng, manifest URL và checksum |
| `exams/` | Mốc 80 đề IELTS trọn kỹ năng và 80 đề TOEIC 200 câu ngoài Tooich; checkpoint, nguồn, media, checksum và báo cáo kiểm tra |

`../local/tooich/` giữ archive gốc và checkpoint thu thập. `../content/` giữ học liệu chuẩn của repo; snapshot trong kho này không ghi đè công việc đang sửa ở đó.

Chỉ loại bản trùng hoàn toàn trong cùng khóa, dữ liệu thiếu nghĩa/term không hợp lệ và media không được tham chiếu. Giữ những nghĩa, IPA hoặc ví dụ khác nhau. Đây là lọc cấu trúc/chất lượng dữ liệu, chưa phải đánh giá hiệu quả học tập bằng thực nghiệm.

AI hỗ trợ chọn lọc nguồn và tổ chức dữ liệu, không tự biên soạn đề. Tài liệu đề nguồn thiếu đáp án chỉ dùng để đọc/nghe, không dùng làm đề chấm. `APP_REQUIRED` vẫn là chưa thu thập. Kho không chứa nhạc; audio ở đây là giọng đọc học tập. Nguồn chưa rõ quyền phân phối được giữ riêng; không gán giấy phép mở.

Tạo snapshot mới (output và report-dir phải chưa tồn tại):

```powershell
node scripts/collect/curate-tooich.cjs --source local/tooich/runtime-candidate/content --output data/content --report-dir data/tooich/curation --database exam_english.db
```

Đọc `catalog.json` để biết snapshot nào đã kiểm chứng và runtime nào đang dùng. Có folder dữ liệu không đồng nghĩa server đã tải lại dữ liệu đó.

Thu thập bổ sung bài mẫu và PDF chính thức:

```powershell
node scripts/collect/official-materials.cjs
```

Collector chỉ tải nguồn công khai được liên kết từ IELTS.org và danh mục ETS hiện có, tuân thủ robots, kiểm chữ ký PDF/checksum và dùng lại file đã tải. Câu hỏi tương tác được giữ dưới dạng liên kết tới nguồn, không gọi AI tạo nội dung hoặc tự suy đáp án. Mỗi lần chạy cập nhật manifest và đặt danh mục mới tại `data/online/staged-content/`; không tự sửa snapshot đang chạy. Cần ghép vào snapshot mới và kiểm chứng trước khi đổi runtime.

Runtime đang dùng kho này được ghi trong `catalog.json` (`content.runtimeActive`, URL, PID và hash snapshot). `tooich/verification.json` ghi kiểm tra schema/API trên database thử; `tooich/live-postcheck.json` ghi kiểm tra runtime thật. Lịch sử học nằm ở database gốc, không bị xóa khi lọc kho. ID có lịch sử ôn tập hoặc nằm trong phiên học đang mở phải được giữ lại.

Nếu tự khởi động app, cần đặt `CONTENT_DIR` trỏ đến `data/content`; mặc định của binary vẫn là thư mục `content` của repo. Không dùng lại lệnh thu thập/ghi vào snapshot đang chạy: tạo snapshot mới, kiểm chứng rồi mới chuyển runtime sang nó.
