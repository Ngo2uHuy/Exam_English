# English Path

Ứng dụng Rust/Axum luyện TOEIC và IELTS Academic, giao diện tiếng Việt, SQLite lưu dữ liệu tại máy.

## Chạy

```powershell
cargo run -- validate
cargo run -- stats
cargo run -- serve
```

Mở <http://127.0.0.1:8080>, tạo tài khoản, lưu mục tiêu rồi chọn **Luyện tập** hoặc **Thi thử & chẩn đoán**. Không truyền command cũng chạy `serve`. HTML/CSS/JS được nhúng trong binary; thay đổi giao diện cần build lại.

```powershell
cargo build
cargo test --all-targets
```

Biến môi trường đang dùng:

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `PORT` | `8080` | Cổng HTTP; server chỉ bind `127.0.0.1` |
| `DB_PATH` | `exam_english.db` | Đường dẫn SQLite |
| `CONTENT_DIR` | `content` | Thư mục JSON, đọc đệ quy |
| `COOKIE_SECURE` | `0` | Đặt `1` khi truy cập qua HTTPS |
| `AI_MODEL` | `claude-opus-5-5` | Model chấm AI, theo cấu hình hiện có trong source |
| `AI_DAILY_LIMIT` | `20` | Hạn mức gọi AI mỗi user/ngày; `0` để tắt |
| `AI_EFFORT` | `medium` | `low`, `medium`, `high`, `xhigh` |

Đường dẫn tương đối tính từ thư mục chạy command. `validate` và `stats` không tạo database. Thư mục không tồn tại, không có JSON hoặc nội dung lỗi đều trả exit code khác 0; `serve` cũng từ chối khởi động nếu nội dung lỗi.

## Đã sử dụng được

- Đăng ký, đăng nhập, đăng xuất; Argon2id cho mật khẩu, session 7 ngày với cookie `HttpOnly`/`SameSite=Strict`, chỉ lưu SHA-256 của token trong DB. Giới hạn 20 lượt đăng ký/đăng nhập mỗi IP trong 5 phút và tối đa 4 tác vụ Argon2 đồng thời.
- Lưu kỳ thi, điểm mục tiêu, ngày thi và thời gian học. Chuyển kỳ thi giữ lịch sử, xoá ước tính đầu vào của kỳ thi cũ.
- Luyện Nghe/Đọc theo điểm yếu, theo phần hoặc trộn dạng. Phần Đọc ngoài Part 5 có ô chọn/nhập bằng chứng. TTS phát cả câu hỏi và lựa chọn của TOEIC Part 1/2. Part 1 hiện dùng mô tả tranh bằng chữ; chưa có ảnh.
- Nộp bài, chấm đáp án, xem giải thích/bằng chứng/bẫy; lưu lịch sử, mastery và câu sai. Nộp lại cùng attempt trả kết quả đã lưu, không ghi trùng. Token, attempt và lịch sử được kiểm tra theo user.
- Quy đổi điểm tham khảo TOEIC/IELTS. TOEIC có bảng mốc ước tính riêng Listening/Reading; không phải bảng điểm chính thức.
- Đọc bài học, tra từ vựng và phát âm. Bài học hiện hiển thị Markdown dạng văn bản để nội dung nhập vào không thực thi HTML.
- Dashboard hiển thị nhiệm vụ hôm nay, giai đoạn học, chuỗi ngày học, thẻ/câu sai đến hạn, điểm yếu và ước tính đầu vào. Có thể đánh dấu nhiệm vụ đã hoàn thành.
- Thêm từ trong từ điển/bài luyện vào SRS hai chiều Anh–Việt, Việt–Anh; lật thẻ rồi tự chấm để cập nhật SM-2. Sổ lỗi cho ôn lại theo lịch 1 ngày, thêm 3 ngày, thêm 7 ngày; sai lại bắt đầu vòng mới.
- Thi thử mini/full và chẩn đoán Nghe/Đọc: đếm ngược theo thời hạn server, lưu nháp tuần tự khi đổi đáp án, tự nộp khi hết giờ. Giữ mã bài trên thiết bị; có thể nhập mã để mở lại trên thiết bị khác. Sau khi tải lại trang, vào **Thi thử & chẩn đoán** để tiếp tục. Nếu lưu nháp lỗi, giữ trang mở để thử lại; giao diện chặn chuyển mục cho đến khi lưu được.
- Viết: dàn ý, đồng hồ, đếm từ, checklist, chấm offline, bài mẫu sau nộp và chuỗi bản sửa có so sánh. Nói: đồng hồ chuẩn bị, ghi âm/nghe lại/tải về, transcript chỉnh sửa được, thời lượng, WPM và từ đệm; hỗ trợ giới hạn ghi 120/90/60 giây để lặp chủ đề. Nộp từng lượt làm bản sửa để so sánh.
- Sau luyện Nghe có transcript tô sáng theo câu, chép chính tả với so khớp từng từ và ghi âm shadowing ở tốc độ 0.8×/1.0×/1.1×. Sau nộp bài có biểu mẫu tự ghi nguyên nhân sai.
- Chẩn đoán bốn kỹ năng: làm chẩn đoán Nghe/Đọc, sau đó một bài Viết và Nói với tùy chọn cập nhật đầu vào. Khoảng điểm Viết/Nói chỉ dựa trên văn bản, không đo phát âm và không quy đổi sang TOEIC S/W chính thức.
- AI tùy chọn: backend tự đọc thông tin xác thực từ môi trường SDK; không đưa key vào browser. Nút **Gửi bài & chấm AI (có phí)** chỉ hiện khi dịch vụ bật. Chỉ bấm nút này mới gửi bài tới API; lời gọi lỗi vẫn tính một lượt hạn mức.

Ứng dụng hiện dành cho chạy local. Bản ghi âm, dàn ý riêng và bài Viết/Nói chưa nộp chỉ giữ trong phiên trang: tải bản ghi và nộp bài trước khi rời mục. Nhận dạng giọng nói là lựa chọn riêng, mặc định tắt; trình duyệt có thể gửi âm thanh đến dịch vụ nhận dạng của nó. Có thể tự nhập transcript mà không bật nhận dạng. Audio TTS cấp một lượt trong thi thử, phụ thuộc giọng trên thiết bị; chưa bảo đảm phát lại sau khi đóng trang. Thi Nghe + Đọc dùng tổng thời gian, chưa ép giờ chuyển từng phần. Ngân hàng nội dung chưa đủ toàn bộ số lượng trong plan; bài full được backend từ chối khi không ghép đủ đề.

## Kiểm tra giao diện

Không cần dependency JavaScript để chạy kiểm tra logic:

```powershell
node --check static/app.js
node --test tests/frontend.test.cjs
```

Kiểm tra trình duyệt cần module `playwright` hoặc `playwright-core` và Chromium đã cài. Có thể đặt `PLAYWRIGHT_MODULE` trỏ đến module có sẵn, `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` trỏ đến executable tương ứng:

```powershell
node --test tests/frontend.browser.cjs
```

Các kiểm tra browser chạy HTTP fixture tại localhost, dùng API giả lập theo contract và giả lập micro/TTS. Chúng kiểm tra thao tác giao diện, không chạy backend Rust, không gọi AI và không kiểm chứng chất lượng âm thanh thật. Vẫn cần `cargo test --all-targets`, `cargo run -- validate` và smoke test server thật khi có Rust toolchain.

## Hợp đồng API hiện tại

Các endpoint `/api/*` trừ đăng ký/đăng nhập cần cookie session. Mọi request ghi dữ liệu cần `Content-Type: application/json` và `X-Exam-Request: 1`; server không cấp CORS. Body tối đa 64 KiB.

| Method | Endpoint | Dữ liệu |
| --- | --- | --- |
| POST | `/api/auth/register` | `{username,password,display_name?}`; username 3–40 ký tự ASCII, mật khẩu 10–128 byte |
| POST | `/api/auth/login` | `{username,password}` |
| POST | `/api/auth/logout` | `{}` |
| GET | `/api/me` | User hiện tại |
| GET / PUT | `/api/profile` | `{exam,target,exam_date?,daily_minutes}`; chưa có hồ sơ trả `null` |
| GET | `/api/catalog?exam=toeic` | Sections và số bài/câu/task |
| POST | `/api/practice` | `{exam,skill,section,mode?}` → `{attempt_id,item}`; mode `adaptive`/`drill`/`mixed` |
| GET | `/api/practice/{id}` | Bài đã giao và kết quả nếu đã nộp |
| POST | `/api/practice/{id}/submit` | `{answers:{q1:"A",q2:"text"},evidence?:{q1:"câu trích dẫn"}}`; câu thiếu tính sai |
| GET | `/api/progress` | Tổng số bài/câu, câu đúng, 20 bài gần nhất |
| GET | `/api/lessons?exam=toeic` | Bài học |
| GET | `/api/vocab?exam=toeic&offset=0` | 30 từ/trang |

API dashboard, lộ trình, SRS, ôn lỗi, thi thử, chấm Viết/Nói và AI: xem [BACKEND_API.md](BACKEND_API.md).

JSON nhập trong `content/` có root object với ít nhất một mảng `items`, `tasks`, `words`, `lessons`. Trường kiểu mảng cần là `[]` khi rỗng, không dùng `null`. Không sao chép đề có bản quyền; chỉ thêm tài liệu bạn có quyền sử dụng.
