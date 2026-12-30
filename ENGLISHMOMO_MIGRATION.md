# Chuyển EnglishMoMo sang Exam_English

Đã chuyển ngày 2026-12-22 từ `D:\Project\EnglishMoMo`. Ứng dụng hiện tại đọc dữ liệu trong `content/`, không cần chạy Next.js/Prisma hoặc giữ đường dẫn project cũ. Không sửa hoặc xóa nguồn.

## Nội dung và bản sao lưu

| Thành phần | Kết quả | Vị trí |
| --- | --- | --- |
| Khóa học | 26, giữ id/slug, mục tiêu, mô tả, thứ tự | `content/englishmomo/courses.json` |
| Bài học | 1.062, giữ khóa cha, subtitle, emoji, thứ tự | `content/englishmomo/course_lessons.json` |
| Mục từ | 9.790, giữ id/bài cha, IPA, từ loại, nghĩa, hai câu ví dụ | `content/englishmomo/course_words.json` |
| Minh họa | 3.251 ảnh local, tổng 412.913.337 byte | `content/assets/momo-*` |
| URL ảnh và checksum | 3.252 URL; 1 ảnh 404 ở nguồn | `legacy/englishmomo/assets-manifest.json` |
| Mã nguồn, schema, migrations, seed, importer/crawler, tests, dữ liệu xuất | 65 file đối chiếu SHA-256 | `legacy/englishmomo/source/` |
| Nội dung DB trước đổi URL ảnh | Bản chuẩn để đối chiếu từng trường | `legacy/englishmomo/catalog.json` |
| Payload thu thập | 1.079 file và checksum, chỉ lưu cục bộ | `legacy/englishmomo/private/captures/` |
| SQLite | DB hiện tại và 3 snapshot lịch sử; integrity/FK check pass | `legacy/englishmomo/private/` |

DB gốc có **1 tài khoản, 0 UserWord**. Tài khoản và password hash được giữ nguyên trong SQLite backup riêng; không nhập hash bcrypt thành mật khẩu Argon2. Người học dùng tài khoản Exam_English hiện tại. Không có tiến độ học cũ cần gán lại tài khoản.

`private/` bị gitignore: phải giữ thư mục này khi dọn project hoặc tự sao lưu riêng. Bản clone Git đơn thuần không chứa các DB/payload riêng. `.env`, `node_modules`, `.next`, `.git` và cache TypeScript không được chuyển; ứng dụng mới dùng cấu hình của chính nó. Không lưu secret vào nội dung học.

Ảnh còn thiếu là `TOEIC_lesson_6.webp` (HTTP 404 tại nguồn), chỉ là ảnh bìa bài. URL gốc và lỗi được giữ trong manifest; bài và các từ vẫn dùng được. Một số URL/MIME ghi PNG nhưng thực chất là JPEG; bộ chuyển đã kiểm magic bytes và dùng extension đúng.

## Phương pháp đã tích hợp

- **Khóa từ vựng**: tìm khóa, xem bài và toàn bộ từ/ví dụ. Giữ từng mục theo `word_id` và bài gốc; không dedupe theo term làm mất nghĩa/ngữ cảnh.
- **Nhóm 5 từ**: xem/lật thẻ, nghe TTS, rồi làm quiz. “Mình đã thuộc từ này” chấm Easy, chuyển thẳng vào lịch ôn và bỏ qua quiz của từ đó.
- **Quiz theo cấp**: cấp 1–2 chọn nghĩa/nghe chọn từ; cấp 3 thêm gõ tiếng Anh; cấp 4–5 nghe/gõ. Đáp án nhiễu cùng khóa, khác term/nghĩa, không lặp lựa chọn. Thiếu nhiễu thì dùng gõ từ.
- **Sai thì gặp lại cuối lượt**: server chấm đáp án và lưu hàng đợi; retry không ghi đè kết quả ôn đầu tiên. Turn/version chống gửi lặp và hai phiên cùng sửa lịch của một từ.
- **FSRS-6**: cùng 21 weights như `ts-fsrs 5.4.2`, retention 0,9, learning 1/10 phút, relearning 10 phút. Đúng trong 10 giây: Good; đúng chậm: Hard; sai: Again; đã thuộc: Easy. Thời gian xem trước thẻ không tính vào thời gian trả lời. Dùng crate `fsrs 7.0.0` với bộ tham số FSRS-6, chấm tại Rust server.
- **Cấp ghi nhớ 1–5**: chưa ở Review hoặc stability <1 ngày: cấp 1; <3: cấp 2; <7: cấp 3; <21: cấp 4; còn lại cấp 5. Đây là độ bền trí nhớ, không phải band thi.
- **Sổ tay, tiến độ, động lực**: tìm từ/nghĩa, lọc cấp, xem lịch; tổng quan có số từ đến hạn và ghi nhận hoạt động/chuỗi ngày. Bảng xếp hạng top 20 chỉ hiện tên hiển thị, tổng từ đã học và cờ “bạn”.

Khác biệt có chủ ý: tắt fuzz để lịch có thể tái lập; mỗi lượt ôn tối đa 30 từ, lượt học mới 5 từ. Lịch FSRS theo `user_id,word_id` độc lập với SM-2 hai chiều của flashcard luyện thi. Âm thanh vẫn là TTS; project nguồn không có kho bản thu audio. Giao diện và xác thực được dùng chung với Exam_English; mã Next.js cũ được giữ để tham khảo/khôi phục.

Quyền đối với tài liệu/ảnh từ Mochidemy vẫn thuộc bên cung cấp. Đây là chuyển kho cục bộ đã có của người dùng, không phải tuyên bố tài liệu tự soạn hay cho phép xuất bản lại. Không gọi lại API riêng hoặc gửi dữ liệu tài khoản đến nguồn.

## Đối chiếu và chạy lại

Kiểm tra bản chuyển, các backup riêng và nguồn còn nguyên:

```powershell
node scripts/verify_englishmomo.cjs D:\Project\EnglishMoMo
```

Sau khi không còn project cũ, kiểm tra độc lập bản lưu:

```powershell
node scripts/verify_englishmomo.cjs
```

Chạy lại migration khi nguồn vẫn còn (ghi lại JSON nội dung, rồi khôi phục mapping ảnh local từ cache):

```powershell
node scripts/migrate_englishmomo.cjs D:\Project\EnglishMoMo
node scripts/cache_englishmomo_assets.cjs
```

Importer không ghi vào DB của Exam_English, nên không reset lịch học mới. Nếu nguồn có thêm UserWord sau mốc này, phải bảo toàn snapshot mới và xử lý mapping tài khoản trước khi chuyển tiến độ; không dùng bản báo cáo hiện tại để kết luận đã chuyển tiến độ mới phát sinh.

Tại mốc chuyển EnglishMoMo ngày 2026-12-22: audit trực tiếp nguồn pass (65 file, 1.079 payload, 4 SQLite, từng trường 26/1.062/9.790, checksum 3.251 ảnh). Khi đó 35 test Rust và 50 test Node/Chromium pass; build/fmt/Clippy `-D warnings` pass; validator 48 JSON, 0 lỗi/cảnh báo. Có regression so chuỗi FSRS với `ts-fsrs` cũ và browser desktop/mobile. Xem `README.md` cho kiểm chứng mới hơn sau khi thêm Pip/âm thanh/hiệu ứng. Chưa xác minh âm thanh vật lý, micro và recognition trên thiết bị thật.
