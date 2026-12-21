# English Path

Ứng dụng Rust/Axum luyện TOEIC và IELTS Academic, giao diện tiếng Việt, SQLite lưu dữ liệu tại máy.

## Chạy

```powershell
cargo run -- validate
cargo run -- stats
cargo run -- serve
```

Mở <http://127.0.0.1:8080>, tạo tài khoản, lưu mục tiêu rồi chọn **Luyện tập**. Không truyền command cũng chạy `serve`. HTML/CSS/JS được nhúng trong binary; thay đổi giao diện cần build lại.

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

Đường dẫn tương đối tính từ thư mục chạy command. `validate` và `stats` không tạo database. Thư mục không tồn tại, không có JSON hoặc nội dung lỗi đều trả exit code khác 0; `serve` cũng từ chối khởi động nếu nội dung lỗi.

## Đã sử dụng được

- Đăng ký, đăng nhập, đăng xuất; Argon2id cho mật khẩu, session 7 ngày với cookie `HttpOnly`/`SameSite=Strict`, chỉ lưu SHA-256 của token trong DB. Giới hạn 20 lượt đăng ký/đăng nhập mỗi IP trong 5 phút và tối đa 4 tác vụ Argon2 đồng thời.
- Lưu kỳ thi, điểm mục tiêu, ngày thi và thời gian học. Chuyển kỳ thi giữ lịch sử, xoá ước tính đầu vào của kỳ thi cũ.
- Luyện Nghe/Đọc theo section, ưu tiên bài chưa làm. TTS phát cả câu hỏi và lựa chọn của TOEIC Part 1/2. Part 1 hiện dùng mô tả tranh bằng chữ; chưa có ảnh.
- Nộp bài, chấm đáp án, xem giải thích/bằng chứng/bẫy; lưu lịch sử, mastery và câu sai. Nộp lại cùng attempt trả kết quả đã lưu, không ghi trùng. Token, attempt và lịch sử được kiểm tra theo user.
- Quy đổi điểm tham khảo TOEIC/IELTS, luôn ghi rõ ước tính từ bài luyện ngắn. TOEIC hiện là công thức tuyến tính đơn giản, chưa có bảng quy đổi riêng Listening/Reading; không dùng thay điểm chẩn đoán hay điểm chính thức.
- Đọc bài học, tra từ vựng và phát âm. Bài học hiện hiển thị Markdown dạng văn bản để nội dung nhập vào không thực thi HTML.

Ứng dụng hiện dành cho chạy local. Chưa có luồng thi thử, chẩn đoán đủ kỹ năng, lộ trình hằng ngày, ôn lỗi theo lịch, SM-2, chấm Writing/Speaking hay tích hợp AI. `AI_MODEL`/`AI_DAILY_LIMIT` và dependency AI đã có từ scaffold, chưa được dùng để gọi dịch vụ. Không có API tính phí tự chạy.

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
| POST | `/api/practice` | `{exam,skill,section}` → `{attempt_id,item}`; Nghe/Đọc, cần hồ sơ |
| GET | `/api/practice/{id}` | Bài đã giao và kết quả nếu đã nộp |
| POST | `/api/practice/{id}/submit` | `{answers:{q1:"A",q2:"text"}}`; câu thiếu tính sai |
| GET | `/api/progress` | Tổng số bài/câu, câu đúng, 20 bài gần nhất |
| GET | `/api/lessons?exam=toeic` | Bài học |
| GET | `/api/vocab?exam=toeic&offset=0` | 30 từ/trang |

JSON nhập trong `content/` có root object với ít nhất một mảng `items`, `tasks`, `words`, `lessons`. Trường kiểu mảng cần là `[]` khi rỗng, không dùng `null`. Không sao chép đề có bản quyền; chỉ thêm tài liệu bạn có quyền sử dụng.
