# Plan: Phần mềm luyện thi TOEIC & IELTS (Rust) cho người Việt

## Context
Thư mục `d:\Project\Exam_English` đang trống (chưa git). Mục tiêu: một phần mềm luyện thi TOEIC & IELTS đủ 4 kỹ năng. Người học chọn kỳ thi và điểm mục tiêu, hệ thống làm bài chẩn đoán, lập lộ trình theo điểm mục tiêu và ngày thi, cho luyện theo từng phần thi, kèm giải thích tiếng Việt, chấm điểm và thi thử có quy đổi điểm. Phương pháp học dựa trên các nguyên lý đã được kiểm chứng.

Các quyết định đã chốt:
- **Web app**: server Rust (Axum) chạy bằng 1 file exe, giao diện web tiếng Việt.
- **Nhiều người dùng, có tài khoản**.
- **Chấm Writing/Speaking**: chấm heuristic offline luôn có; nếu có Claude API thì chấm thêm theo tiêu chí giám khảo (tuỳ chọn).

Ràng buộc bản quyền: không sao chép đề ETS hay Cambridge. Toàn bộ đề do agent **soạn mới, bám sát format, độ dài, độ khó và kiểu bẫy của đề thật**. Người dùng tự thêm tài liệu mình có bản quyền bằng cách thả file JSON vào `content/`; validator sẽ kiểm tra file.

## Kiến trúc
```
Cargo.toml
src/main.rs            CLI: `serve` | `validate` | `stats`
src/config.rs          env: PORT, DB_PATH, CONTENT_DIR, ANTHROPIC_API_KEY, AI_MODEL, AI_DAILY_LIMIT
src/content/           kiểu dữ liệu (Item, Question, Task, Word, Lesson), nạp *.json đệ quy, validate, index theo exam/skill/section/level
src/db.rs + migrations/001_init.sql   SQLite (rusqlite bundled)
src/auth.rs            đăng ký/đăng nhập, mật khẩu argon2, session token trong cookie HttpOnly, extractor `CurrentUser`
src/scoring/           toeic.rs, ielts.rs (quy đổi raw → điểm), writing.rs, speaking.rs (heuristic)
src/learning/          diagnostic.rs, plan.rs (lộ trình), adaptive.rs (chọn bài), srs.rs (SM-2)
src/ai.rs              chấm bằng Claude (structured output)
src/api/               practice, tests, writing, speaking, vocab, lessons, progress, profile
static/                index.html, app.js, style.css: SPA vanilla JS, nhúng vào binary bằng include_str!
content/               toeic/{listening,reading,writing,speaking}, ielts/..., vocab/, lessons/
```
Dependency (dự án mới, cần anh duyệt): axum, tokio, serde, serde_json, rusqlite (bundled), argon2, rand, pulldown-cmark (render bài học markdown), chrono, tracing, **anthropic** (SDK Rust chính thức, feature `schemars`) và schemars.

### Bảng DB
users, sessions, profiles (exam, target_score, exam_date, daily_minutes, level ước tính), attempts (mode: practice/drill/mock/diagnostic), answers (item, question, response, correct, skill_tag, time_ms), test_results (điểm từng section, điểm quy đổi), submissions (Writing/Speaking: text/transcript, metrics, điểm heuristic, JSON điểm AI), srs_cards (ef, interval, reps, due), mastery (user × section × skill_tag: rating kiểu Elo), plan_days (task list, trạng thái).

## Nội dung (schema đã soạn sẵn ở `scratchpad/content_schema.md`, sẽ chuyển thành kiểu Rust trong `src/content/`)
| Bộ | Khối lượng |
|---|---|
| TOEIC Listening | P1 12, P2 40, P3 13 hội thoại (có graphic, 3 người nói), P4 10 bài nói |
| TOEIC Reading | P5 72, P6 10 đoạn, P7 14 bài đơn + 6 bộ đa đoạn ≈ hơn 1 đề đầy đủ |
| IELTS Listening | 2 đề đầy đủ (8 section × 10 câu) |
| IELTS Reading | 2 đề Academic đầy đủ (6 passage, 80 câu) |
| IELTS W/S | Task 1 ×7, Task 2 ×14 (bài mẫu band 6.5 và 8), Speaking Part 1 ×10, Part 2+3 ×12 |
| TOEIC W/S | w_picture 15, email 6, opinion 6; 5 nhóm task Speaking (33 đề) |
| Từ vựng | ~750 từ (TOEIC, IELTS và chung), có IPA, nghĩa Việt, ví dụ, collocation, lưu ý phát âm |
| Bài học chiến lược | ~40 bài tiếng Việt (phương pháp học, từng Part, từng dạng câu, band descriptor, lỗi phát âm của người Việt) |

Mỗi câu hỏi có giải thích tiếng Việt (vì sao đúng, vì sao từng phương án nhiễu sai), câu trích dẫn bằng chứng, skill_tag và bẫy thường gặp. Phần soạn đề giao cho **10 agent `implementer` chạy song song**, mỗi agent phụ trách một bộ. Validator Rust là cổng chặn chất lượng.

## Phương pháp sư phạm → tính năng
| Nguyên lý | Tính năng |
|---|---|
| Chẩn đoán đầu vào | Bài test ngắn (~25–30 phút) cho từng kỹ năng → điểm ước tính và bản đồ điểm yếu theo skill_tag |
| Deliberate practice | `adaptive.rs` chọn bài theo mastery của skill_tag yếu nhất, giữ tỷ lệ đúng dự kiến 70–85% (desirable difficulty), bám level của điểm mục tiêu |
| Retrieval practice + spaced repetition | Flashcard từ vựng SM-2; **sổ lỗi sai** tự đưa câu sai quay lại sau 1, 3, 7 ngày |
| Interleaving | Bộ "luyện hỗn hợp" trộn nhiều dạng câu sau khi đã luyện từng dạng riêng |
| Comprehensible input, shadowing, dictation | Listening: chế độ nghe chép từng câu (so khớp, tô màu chỗ sai) và shadowing (nghe → ghi âm → so sánh) |
| Feedback loop / output | Writing/Speaking: chấm ngay theo tiêu chí, có bản sửa lỗi, bản nâng cấp và bài tập kế tiếp |
| Mô phỏng điều kiện thi | Thi thử có giờ, audio chỉ phát 1 lần, không xem đáp án, quy đổi điểm, phân tích sau thi |
| Lộ trình theo mục tiêu | `plan.rs`: khoảng cách (mục tiêu − hiện tại) × số tuần còn lại → 3 giai đoạn (Nền tảng → Kỹ năng → Luyện đề), kế hoạch hằng ngày theo số phút người học chọn |
| Đặc thù người Việt | Kiểm tra âm cuối (-s/-ed) ở Read Aloud, bắt lỗi viết hay gặp ("informations", "in the other hand", câu nối bằng dấu phẩy...), mẹo/bẫy viết bằng tiếng Việt |
| Metacognition (tự điều chỉnh) | Sau mỗi phiên học: 1 câu tự đánh giá (sai vì không nghe ra / không hiểu từ / hết giờ / bẫy). Hệ thống thống kê nguyên gốc lỗi để chọn phương pháp chữa |

## Phương pháp riêng cho từng kỹ năng
Bảng trên là các nguyên lý dùng chung. Mỗi kỹ năng có **một vòng học cố định** dựa trên phương pháp đã được nghiên cứu cho riêng kỹ năng đó. Mọi bài luyện đều đi theo vòng này, không dừng ở bước "làm xong xem đáp án".

### Nghe: chữa cả nghe từng âm (bottom-up) lẫn nghe hiểu ý (top-down)
Người Việt thường biết từ nhưng không nghe ra từ khi nói liền. Vì vậy trọng tâm là giải mã âm thanh, không chỉ làm nhiều đề.
| Phương pháp (cơ sở) | Áp dụng trong phần mềm |
|---|---|
| **Vòng nghe 5 bước**, theo chu trình metacognitive (Vandergrift & Goh) | ① Dự đoán: đọc câu hỏi, đoán loại đáp án (số, tên, danh từ…), hệ thống nhắc ngắn. ② Nghe như thi thật và trả lời. ③ Nghe lại kèm transcript chạy chữ, tô sáng câu chứa đáp án và câu bẫy. ④ **Nghe chép chính tả** các câu đã làm sai. ⑤ **Shadowing** các câu đó, ghi âm lại để so |
| Dictation (nghe chép) | Chép từng câu, hệ thống so khớp từng từ và phân loại lỗi: mất âm cuối, nối âm, dạng yếu (weak form), nhầm từ đồng âm. Bảng thống kê cho biết người học yếu loại âm nào |
| Shadowing (Kadota) | Nhại theo câu với tốc độ 0.8× → 1.0× → 1.1×, đọc theo transcript trước rồi bỏ transcript; ghi âm và cho điểm khớp từ qua nhận dạng giọng nói |
| Connected speech | Bài luyện ngắn chuyên về nối âm, nuốt âm, âm /t/ bị đọc lướt, "gonna/wanna", và giọng US/UK/AU/CA (TOEIC có đủ 4 giọng, IELTS chủ yếu UK/AU) |
| Nhận diện paraphrase và bẫy | Sau mỗi bài, hiển thị cặp "từ trong câu hỏi ↔ từ nghe được". Riêng IELTS luyện bẫy tự sửa ("15… no, 50") |
| Extensive listening (input dễ hiểu, i+1) | Kho bài nghe ngắn theo level, nghe để hiểu ý chính, không chấm điểm, tính vào số phút luyện nghe |

### Đọc: chiến lược làm bài, đọc nhanh và vốn từ
| Phương pháp (cơ sở) | Áp dụng trong phần mềm |
|---|---|
| **Bắt buộc chỉ ra bằng chứng** (elaborative feedback) | Chế độ luyện: trả lời xong phải bôi đen câu làm căn cứ rồi mới được xem đáp án. Hệ thống so với `evidence` để biết người học sai do không tìm thấy thông tin hay do hiểu sai |
| Skimming / scanning có giới hạn giờ | Bài luyện tìm từ khoá trong X giây; đồng hồ theo đúng định mức (IELTS 20 phút/passage, TOEIC P7 ~1 phút/câu); đo tốc độ đọc (WPM) theo thời gian |
| Ngân hàng paraphrase | Tự rút cặp từ đồng nghĩa giữa câu hỏi và `evidence`, đưa vào flashcard. Paraphrase là kỹ năng cốt lõi của cả TOEIC và IELTS |
| Phân tích câu (grammar-in-context) | Part 5/6: chỉ ra vị trí từ loại trong câu (chủ ngữ, động từ, tân ngữ), dấu hiệu nhận biết, quy tắc. Luyện theo cụm ngữ pháp, sau đó trộn lẫn (interleaving) |
| TFNG/YNNG và matching headings | Bài luyện riêng phân biệt FALSE với NOT GIVEN, kèm giải thích theo các bước: định vị → so sánh → kết luận |
| Extensive reading và "four strands" (Nation) | Kho bài đọc theo level, nhắm khoảng 98% từ đã biết. Chạm vào từ để tra nghĩa, từ đã tra tự vào SRS (kết hợp học từ ngẫu nhiên và học có chủ đích) |

### Viết: học từ bài mẫu, viết theo quy trình, sửa lỗi có trọng tâm
| Phương pháp (cơ sở) | Áp dụng trong phần mềm |
|---|---|
| **Genre-based, chu trình dạy – học** (phân tích mẫu → cùng viết → tự viết) | Mỗi dạng bài (Task 1 theo loại biểu đồ, Task 2 theo loại đề, e-mail TOEIC) có: bài mẫu được tô màu cấu trúc (overview, câu chủ đề, ví dụ, từ nối) → bài tập điền khung → viết độc lập |
| **Process writing** | Viết theo 4 bước: lập dàn ý (5 phút, có khung gợi ý) → viết nháp có giờ → nhận phản hồi → **sửa và nộp lại**. Hệ thống so sánh điểm và độ dài trước/sau khi sửa (lưu chuỗi phiên bản bằng `submissions.parent_id`) |
| **Sửa lỗi có trọng tâm** (focused WCF, theo Bitchener & Ellis) | Không đánh dấu mọi lỗi. Mỗi bài chỉ chọn 2–3 nhóm lỗi xuất hiện nhiều nhất của người học (mạo từ, số ít/số nhiều, thì, câu nối bằng dấu phẩy…). Lập **hồ sơ lỗi cá nhân** qua các bài và giao bài tập nhỏ đúng nhóm lỗi đó |
| Luyện ở cấp câu | Bài tập ghép câu (sentence combining), viết lại câu (paraphrase), luyện ngôn ngữ mô tả xu hướng và so sánh số liệu (Task 1), collocation theo chủ đề |
| Tự đánh giá trước khi nộp | Checklist theo đúng tiêu chí chấm (TR/CC/LR/GRA): người học tự tick rồi mới nộp, sau đó so với điểm chấm để rèn khả năng tự soát bài |

### Nói: luyện độ trôi chảy, độ chính xác, phát âm và cấu trúc câu trả lời
| Phương pháp (cơ sở) | Áp dụng trong phần mềm |
|---|---|
| **Kỹ thuật 4/3/2** (Nation) và lặp lại nhiệm vụ (task repetition, Bygate) | Nói cùng một chủ đề 3 lần với thời gian giảm dần (ví dụ 2' → 1'30 → 1'). Biểu đồ WPM và số lần ngập ngừng qua từng lượt cho thấy độ trôi chảy tăng lên |
| **Noticing the gap** (Schmidt) | Sau khi nói: transcript của người học đặt cạnh bản nâng cấp (AI hoặc bài mẫu), tô sáng cụm từ đắt giá. Người học nói lại lần 2 có dùng các cụm đó |
| Lexical approach (cụm từ cố định) | Kho cụm từ trả lời (useful language) đưa vào SRS. Luyện nói chêm cụm từ thay vì học thuộc cả bài |
| Khung trả lời | IELTS Part 1: trả lời → lý do → ví dụ. Part 2: tận dụng 1 phút ghi chú theo 4 gợi ý, giữ đúng thì. Part 3: PEEL/ARE. TOEIC: khung cho từng nhóm câu (mô tả tranh, quan điểm…) |
| Phát âm cho người Việt | Bài luyện cặp tối thiểu (minimal pairs: ship/sheep, think/sink, rice/rise…), âm cuối và cụm phụ âm, trọng âm từ, ngữ điệu câu liệt kê. Nhận dạng giọng nói chấm từng từ, đánh dấu từ mất âm cuối |
| Tự nghe lại bản ghi âm (self-monitoring) | Phát lại bản ghi của mình, tự đánh dấu chỗ ngập ngừng hoặc lỗi trước khi xem phản hồi của hệ thống |

### Từ vựng và ngữ pháp (nền cho cả 4 kỹ năng)
- Flashcard SRS hai chiều (Anh → Việt và Việt → Anh), có nghe phát âm và câu ví dụ. Thẻ ôn theo **cụm/collocation**, không ôn từ đơn lẻ.
- Từ mới được lấy từ chính bài người học vừa làm (`vocab` của item, từ tra trong bài đọc, cụm từ dùng trong bài nói/viết), nên luôn gắn với ngữ cảnh.
- Mỗi phiên học xen kẽ ôn từ vựng và luyện kỹ năng để từ được dùng lại ngay (retrieval kết hợp ứng dụng).

### Bổ sung nội dung và kỹ thuật do phần này
- Nội dung thêm: bài luyện connected speech và minimal pairs (khoảng 30 bài), kho đọc/nghe mở rộng theo level (khoảng 30 bài ngắn), bài mẫu đã tô màu cấu trúc cho từng dạng bài viết, checklist tự đánh giá, bài tập ở cấp câu.
- DB thêm: `submissions.parent_id` (chuỗi phiên bản bài viết sửa lại), `dictation_logs` (lỗi theo loại âm), `reflections` (nguyên nhân sai do người học tự ghi), `error_profile` (nhóm lỗi viết/nói theo từng user).
- `plan.rs` phân bổ thời gian trong ngày theo vòng học của từng kỹ năng (ví dụ ngày nghe = 1 bài đề + chép chính tả câu sai + 5 phút shadowing), không chỉ "làm N câu".

## Chấm điểm
- **TOEIC LR**: bảng quy đổi raw → 5–495 cho mỗi phần (ETS không công bố bảng cố định nên dùng bảng ước tính, giao diện ghi rõ "ước tính"). Bài mini mock quy đổi theo tỷ lệ.
- **IELTS L/R**: bảng quy đổi 40 câu → band phổ biến (Academic). Điểm overall = trung bình 4 kỹ năng, làm tròn theo luật .25 / .75.
- **Writing heuristic** (`scoring/writing.rs`): số từ so với yêu cầu, số đoạn, độ dài câu và độ đa dạng câu, độ đa dạng từ vựng (MTLD), tỷ lệ từ học thuật (đối chiếu kho từ vựng), từ nối, cấu trúc phức, có overview hay không (Task 1), danh sách lỗi hay gặp → **khoảng band ước tính** cho từng tiêu chí.
- **Speaking heuristic**: lấy transcript bằng Web Speech API (Chrome/Edge; trình duyệt khác thì người học tự nhập hoặc sửa transcript) → WPM, từ đệm, độ đa dạng từ vựng, độ dài câu trả lời; riêng Read Aloud tính độ chính xác từng từ và tìm từ mất âm cuối.
- **AI (tuỳ chọn)**, `src/ai.rs`: dùng crate `anthropic` chính thức, `Client::from_env()` (`ANTHROPIC_API_KEY` hoặc `ant auth login`), mặc định model `claude-opus-5-5` (đổi qua `AI_MODEL`), đặt effort rõ ràng, `messages().parse::<GradeResult>()` để nhận structured output gồm: điểm từng tiêu chí và lý do, danh sách lỗi (câu gốc → câu sửa → giải thích tiếng Việt), bản viết nâng cấp, 3 bài tập đề xuất. System prompt chứa band descriptor (diễn đạt lại) và bật prompt caching. Bật server-side `fallbacks` khi bị refusal; kiểm tra `stop_reason` trước khi đọc kết quả. Giới hạn số lượt mỗi user/ngày để kiểm soát chi phí. Không có key thì ẩn nút chấm AI.

## Giao diện (SPA tiếng Việt)
Đăng nhập/đăng ký → Onboarding (chọn kỳ thi, điểm mục tiêu: TOEIC 450–990 / IELTS 5.0–8.5, ngày thi, số phút/ngày) → Chẩn đoán → **Dashboard** (điểm hiện tại/mục tiêu theo kỹ năng, nhiệm vụ hôm nay, streak, số thẻ đến hạn, top điểm yếu) → Luyện tập (kỹ năng → phần → chế độ luyện/thi) → Thi thử → Writing (đồng hồ, đếm từ, bài mẫu xem sau khi nộp) → Speaking (đếm ngược chuẩn bị, ghi âm MediaRecorder, transcript) → Từ vựng SRS (đọc bằng TTS) → Thư viện bài học → Sổ lỗi sai → Lịch sử và biểu đồ tiến bộ.
Audio Listening phát bằng `speechSynthesis` của trình duyệt, chọn giọng theo accent (US/GB/AU/CA). Hạn chế: giọng hơi máy và phụ thuộc giọng cài trên OS. Thiết kế sẵn trường để sau này thay bằng file MP3 thu sẵn.

## Thứ tự thực hiện
### Tiến độ triển khai 2026-12-21
- [x] CLI `serve` / `validate` / `stats`; nối loader, validator và SQLite migrations vào ứng dụng.
- [x] Auth Argon2id, session cookie, giới hạn auth và kiểm tra quyền theo user.
- [x] API hồ sơ mục tiêu, catalog, luyện Nghe/Đọc, nộp bài idempotent, lịch sử; ghi mastery và câu sai.
- [x] SPA ban đầu: đăng ký/đăng nhập, mục tiêu, dashboard, luyện Nghe/Đọc với TTS, xem lời giải, bài học, từ vựng.
- [x] Sửa 10 trường mảng `null` trong dữ liệu IELTS đã có; không thay đổi nội dung đề.
- [x] Quy đổi IELTS L/R Academic và làm tròn overall; backend hiện có bảng mốc TOEIC tham khảo riêng Listening/Reading.
- [ ] Bổ sung nội dung còn thiếu theo số lượng bên trên; chưa có đủ đề thi TOEIC/IELTS theo plan.
- [x] Nối SPA vào learning engine hiện có: dashboard/lộ trình, hoàn thành nhiệm vụ, SRS hai chiều, ôn lỗi theo lịch và chọn bài adaptive/drill/mixed.
- [x] Nối API thi thử/chẩn đoán vào SPA: đồng hồ theo server, lưu nháp tuần tự, thử lại khi lỗi, mở lại theo mã, audio một lượt và xem kết quả sau nộp.
- [x] Giao diện Writing/Speaking heuristic: dàn ý, đồng hồ, checklist, phản hồi theo tiêu chí, bài mẫu sau nộp, chuỗi sửa bài và so sánh.
- [x] Ghi âm, nghe lại/tải về, transcript tùy chọn, luyện nói 120/90/60 giây, dictation/shadowing và tự đánh giá nguyên nhân sai.
- [x] Nút chấm AI có thao tác gửi bài rõ ràng và hạn mức; không tự gọi API tính phí.
- [ ] Kiểm thử tích hợp lại toàn bộ với server Rust/SQLite thật; nghe TTS, micro và nhận dạng giọng nói thật trên thiết bị.
- [ ] Hoàn thiện nội dung, ảnh/audio thật, biểu đồ tiến bộ và các vòng học chuyên sâu còn thiếu theo mục tiêu tổng thể.

Hợp đồng API và cách chạy hiện tại: xem `README.md`. Các bước gốc dưới đây vẫn là mục tiêu tổng thể; chưa đánh dấu hoàn tất toàn hệ thống.

Kiểm chứng mốc backend ban đầu (ghi nhận từ lần triển khai trước, chưa chạy lại trên máy hiện tại):
- `cargo build`, `cargo test --all-targets`: pass, 11 test; gồm auth/session, cách ly user, nộp bài lặp/rollback, validator và quy đổi điểm.
- `validate` / `stats`: 30 file, 147 item, 283 câu hỏi, 60 task, 166 từ, 23 bài học; 0 lỗi, 0 cảnh báo nội dung.
- Smoke HTTP server thật với SQLite tạm: 18 check pass, gồm auth → hồ sơ → TOEIC Reading → nộp/lịch sử → IELTS Listening và static assets.
- `node --check static/app.js`, `cargo fmt --check`, `cargo clippy --all-targets`: pass; Clippy còn warning về thành phần scaffold chưa sử dụng và style có sẵn.
- Chưa kiểm tra thao tác giao diện/phát âm thực tế: runtime Computer Use không kết nối native pipe và không có browser khả dụng.

Mốc tiếp nối giao diện:
- `node --check static/app.js`; `node --test tests/frontend.test.cjs`: 5 kiểm tra logic lưu nháp, lỗi mạng, chờ lưu trước nộp, đồng hồ và hủy chuỗi TTS.
- `node --test tests/frontend.browser.cjs`: 8 kịch bản Chromium với API fixture: dashboard/Đọc/bằng chứng/SRS/ôn lỗi; Viết/AI thao tác rõ ràng/bản sửa; ghi âm và giải phóng micro; lưu/khôi phục/nộp nháp; chặn chuyển trang khi lưu lỗi; tự nộp hết giờ/màn hình nhỏ; transcript/dictation/shadowing; audio thi thử một lượt.
- Kiểm tra JSON bằng Node: 39 file, 191 item, 452 câu hỏi, 115 task, 166 từ, 23 bài học. Đây là đếm/kiểm tra parse và kiểu mảng, chưa thay thế validator Rust.
- Máy hiện tại không có `cargo` trong PATH hoặc các vị trí toolchain thông thường; chưa chạy lại build/test/validate Rust. Browser test dùng API và thiết bị giả lập, chưa xác minh tích hợp backend, âm thanh thật hay gọi AI thật.

1. **Scaffold**: `cargo new`, deps, kiểu content và validator (`cargo run -- validate`), migrations. Tôi tự làm.
2. **Nội dung**: 10 agent `implementer` song song (chi tiết từng bộ đã soạn), chạy cùng lúc với bước 3–5.
3. **Backend**: auth, API practice/mock, scoring, learning engine, ai.rs. Tôi viết hợp đồng API; giao `implementer` các module độc lập.
4. **Frontend SPA**: `implementer`, theo hợp đồng API.
5. **Tích hợp**: chạy validate trên toàn bộ nội dung và sửa lỗi dữ liệu.
6. **Review** bảo mật (auth/session) và chất lượng: `deep-worker`.

## Kiểm chứng
- `cargo build` và `cargo test`: unit test cho bảng quy đổi TOEIC/IELTS và luật làm tròn overall, SM-2, so khớp đáp án gap (không phân biệt hoa thường, biến thể), heuristic writing trên bài mẫu (band 8 phải cao hơn band 6.5), validator bắt được JSON lỗi.
- `cargo run -- validate`: 0 lỗi, in số item/câu theo từng section.
- `cargo run -- serve` rồi smoke test bằng curl: đăng ký → đăng nhập → onboarding → lấy bài → nộp đáp án → thi thử → nhận điểm quy đổi.
- Thao tác tay trên Chrome: nghe (TTS), ghi âm và transcript Speaking, nộp Writing, ôn flashcard.
- AI: test bằng mock client của SDK (`test-util`); nếu có key thì chấm thật 1 bài.
