# Plan: Phần mềm luyện thi TOEIC & IELTS (Rust) cho người Việt

## Context
Mục tiêu: một phần mềm luyện thi TOEIC & IELTS đủ 4 kỹ năng trong `d:\Project\Exam_English`. Người học chọn kỳ thi và điểm mục tiêu, hệ thống làm bài chẩn đoán, lập lộ trình theo điểm mục tiêu và ngày thi, cho luyện theo từng phần thi, kèm giải thích tiếng Việt, chấm điểm và thi thử có quy đổi điểm. Các bảng dưới là yêu cầu thiết kế; trạng thái triển khai và giới hạn hiện tại ở mục Tiến độ.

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
src/db.rs + migrations/001..005       SQLite (rusqlite bundled), nâng cấp schema có transaction
src/auth.rs            đăng ký/đăng nhập, mật khẩu argon2, session token trong cookie HttpOnly, extractor `CurrentUser`
src/scoring.rs         quy đổi TOEIC/IELTS
src/production.rs      Writing/Speaking, heuristic, bài mẫu, chuỗi bản sửa
src/learning.rs        lộ trình, SRS, ôn lỗi, dictation, tự đánh giá, học mở rộng
src/courses.rs         khóa từ vựng EnglishMoMo, quiz nhóm 5, FSRS-6, sổ tay, xếp hạng
src/topics.rs          taxonomy, tìm Việt/Anh, mapping, độ phủ và tiến độ theo tài khoản
src/grammar.rs         game chọn/xếp/sửa câu, lượt chơi và lịch ôn theo tài khoản
src/speech.rs          Supertonic-3 từ SuperMOOO, runtime/cache WAV riêng và auth
src/ai.rs              chấm bằng Claude (structured output)
src/api.rs + tests_api.rs  profile/practice/progress/content, chọn bài adaptive, mock/diagnostic
static/                index.html, app.js, style.css: SPA vanilla JS, nhúng vào binary bằng include_str!
static/experience.js    nhân vật SVG, Web Audio, tùy chọn theo tài khoản và điều phối âm thanh
content/               toeic/{listening,reading,writing,speaking}, ielts/..., vocab/, lessons/, englishmomo/, topics/
```
Dependency hiện có gồm axum, tokio, serde, serde_json, rusqlite (bundled), argon2, rand, pulldown-cmark (render bài học Markdown đã lọc), chrono, tracing, fsrs (dùng tham số FSRS-6), **anthropic** (SDK Rust chính thức, feature `schemars`) và schemars; xem `Cargo.toml` để có danh sách đầy đủ.

### Bảng DB
Các bảng đang dùng: users, sessions, profiles, attempts, answers, submissions, review_cards, mastery, error_log, plan_tasks, activity, dictation_logs, reflections, error_profile, audio_claims, ai_usage, study_sessions, course_cards, course_sessions, course_reviews. Điểm/nháp/window deadline nằm trong attempts; bản sửa dùng submissions.parent_id; review_cards hỗ trợ entry_json cho cụm tự thêm. Bảng srs_cards ban đầu được giữ trong schema cũ; lịch FSRS theo word_id tách khỏi review_cards.

## Nội dung (schema và validator đã triển khai trong `src/content/`)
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

Mỗi câu hỏi có giải thích tiếng Việt, câu trích dẫn bằng chứng, skill_tag và bẫy thường gặp. Validator Rust kiểm tra schema và tính nhất quán dữ liệu; chất lượng diễn đạt, mức độ khó và phân tích phương án nhiễu vẫn cần thẩm định nội dung. Phân công agent tuân thủ chính sách hiện hành của phiên, không dùng số lượng/model trong kế hoạch cũ làm mặc định.

## Mở rộng chủ đề và lĩnh vực

Yêu cầu bổ sung của người dùng ngày 2026-12-22: mở rộng thành **32 lĩnh vực, 160 chủ đề con** theo bảng dưới. Đã triển khai taxonomy, tìm/lọc, SRS, tiến độ và **160 gói nền tảng hoàn chỉnh**: 1.120 entry từ/cụm, 320 bài Nghe/Đọc ngắn và 320 task Viết/Nói. Giữ ID/ngữ cảnh của 71 liên kết tài liệu gốc; không tính liên kết thành bài mới. Đây là gói ngắn level 2–3, không phải 160 bộ đề thi chuẩn hóa hay năm phiên bản độ khó cho từng chủ đề. Xem độ phủ từng chủ đề và provenance tại `TOPICS.md`.

| # | Lĩnh vực | 5 chủ đề con |
|---|---|---|
| 1 | Gia đình và các mối quan hệ | Thành viên gia đình; Bạn bè; Chăm sóc trẻ em; Quan hệ giữa các thế hệ; Hỗ trợ người thân |
| 2 | Thói quen và đời sống cá nhân | Lịch sinh hoạt; Việc nhà; Quản lý thời gian; Chi tiêu cá nhân; Cân bằng công việc và cuộc sống |
| 3 | Ăn uống và dinh dưỡng | Mua thực phẩm; Nấu ăn; Ăn tại nhà hàng; Chế độ ăn; An toàn thực phẩm |
| 4 | Nhà ở và đô thị | Thuê nhà; Mua và chuyển nhà; Tiện ích sinh hoạt; Khu dân cư; Không gian sống xanh |
| 5 | Mua sắm và dịch vụ | Cửa hàng bán lẻ; Mua sắm trực tuyến; Đổi trả và bảo hành; Chăm sóc khách hàng; Thanh toán và ưu đãi |
| 6 | Du lịch và trải nghiệm văn hóa | Lập hành trình; Đặt phòng; Tham quan; An toàn khi đi xa; Du lịch có trách nhiệm |
| 7 | Giao thông và logistics | Đi lại hằng ngày; Phương tiện công cộng; An toàn giao thông; Vận chuyển hàng hóa; Chuỗi cung ứng |
| 8 | Học tập và phương pháp học | Trường học; Thói quen học; Thư viện và tài nguyên; Chuẩn bị kỳ thi; Học suốt đời |
| 9 | Đại học và nghiên cứu | Tuyển sinh; Đời sống sinh viên; Phòng thí nghiệm; Phương pháp nghiên cứu; Trung thực học thuật |
| 10 | Công việc và nghề nghiệp | Tìm việc; CV và thư ứng tuyển; Phỏng vấn; Hội nhập công việc mới; Phát triển nghề nghiệp |
| 11 | Văn phòng và nhân sự | Email công việc; Lịch họp; Làm việc từ xa; Làm việc nhóm; Quản lý và phản hồi |
| 12 | Kinh doanh và khởi nghiệp | Mô hình kinh doanh; Nghiên cứu thị trường; Khởi sự doanh nghiệp; Hợp tác kinh doanh; Chiến lược tăng trưởng |
| 13 | Marketing và bán hàng | Thương hiệu; Quảng cáo; Chiến dịch truyền thông; Tư vấn bán hàng; Đàm phán thương mại |
| 14 | Tài chính và ngân hàng | Tài khoản ngân hàng; Tiết kiệm và lãi suất; Vay và tín dụng; Kiến thức đầu tư cơ bản; Thanh toán số |
| 15 | Kinh tế và thương mại quốc tế | Cung cầu; Lạm phát; Chỉ số kinh tế; Xuất nhập khẩu; Thương mại công bằng |
| 16 | Pháp luật và hành chính | Quyền và nghĩa vụ; Hợp đồng cơ bản; Quyền lợi người tiêu dùng; Dịch vụ công; Quyền riêng tư |
| 17 | Y tế và sức khỏe | Cơ thể và triệu chứng; Đặt lịch khám; Chăm sóc sức khỏe; Phòng bệnh; Hệ thống y tế |
| 18 | Tâm lý và đời sống tinh thần | Cảm xúc; Căng thẳng; Động lực; Thói quen chăm sóc tinh thần; Tìm kiếm hỗ trợ |
| 19 | Thể thao và vận động | Các môn thể thao; Tập luyện; Thi đấu; An toàn khi vận động; Phục hồi thể lực |
| 20 | Công nghệ và phần mềm | Thiết bị số; Phát triển phần mềm; Dữ liệu; AI trong đời sống; An toàn số |
| 21 | Báo chí và truyền thông số | Tin tức; Kiểm chứng thông tin; Mạng xã hội; Sáng tạo nội dung; Ứng xử trực tuyến |
| 22 | Khoa học tự nhiên | Vật lý đời sống; Hóa học cơ bản; Sinh học; Khoa học Trái Đất; Tư duy khoa học |
| 23 | Môi trường và khí hậu | Ô nhiễm; Đa dạng sinh học; Biến đổi khí hậu; Quản lý tài nguyên; Tái chế |
| 24 | Năng lượng và phát triển bền vững | Năng lượng tái tạo; Sử dụng điện; Hiệu quả năng lượng; Công trình xanh; Kinh tế tuần hoàn |
| 25 | Nông nghiệp và sản xuất thực phẩm | Trồng trọt; Chăn nuôi; Nuôi trồng thủy sản; Công nghệ nông nghiệp; Phát triển nông thôn |
| 26 | Công nghiệp và kỹ thuật | Sản xuất; Tự động hóa; Bảo trì thiết bị; Quản lý chất lượng; An toàn lao động |
| 27 | Kiến trúc và xây dựng | Thiết kế công trình; Vật liệu xây dựng; Quản lý dự án; Sửa chữa và cải tạo; Bảo tồn kiến trúc |
| 28 | Nghệ thuật và giải trí | Âm nhạc; Điện ảnh; Mỹ thuật; Nghệ thuật biểu diễn; Trò chơi và giải trí số |
| 29 | Lịch sử và di sản | Sự kiện lịch sử; Bảo tàng; Khảo cổ; Truyền thống địa phương; Bảo tồn di sản |
| 30 | Xã hội và cộng đồng | Dân số; Đa văn hóa; Hoạt động tình nguyện; Bình đẳng cơ hội; Phát triển cộng đồng |
| 31 | Vũ trụ và tương lai | Thiên văn; Khám phá không gian; Vệ tinh; Công nghệ tương lai; Đạo đức đổi mới |
| 32 | Giao tiếp và hợp tác quốc tế | Giao tiếp liên văn hóa; Phép lịch sự; Thuyết trình; Thảo luận học thuật; Hợp tác quốc tế |

### Đơn vị học theo chủ đề
- Mỗi chủ đề con hoàn chỉnh gồm 15–25 mục từ/collocation có nghĩa Việt, từ loại, ví dụ và phát âm TTS; một bài đọc và một bài nghe có câu hỏi/bằng chứng/giải thích; một đề Viết và một đề Nói với khung hoặc ngôn ngữ gợi ý. Tái dùng nội dung hiện có khi thực sự phù hợp, không tính một bài gắn nhiều tag thành nhiều bài mới.
- Chia độ khó theo level 1–5 hiện tại: từ tình huống quen thuộc đến lập luận và văn bản chuyên sâu. Thuật ngữ chuyên ngành phải có giải thích dễ hiểu; nội dung học ngôn ngữ không được trình bày như tư vấn chuyên môn.
- Gắn mục đích TOEIC, IELTS hoặc nền tảng dùng chung; giữ format/thời lượng thi cho nội dung luyện thi, còn bài mở rộng có nhãn riêng. Không tự quy đổi vốn từ/chủ đề đã học thành điểm thi.
- Kết nối SRS, sổ lỗi, bài mẫu và vòng học Nghe/Đọc/Viết/Nói sẵn có. Một từ có nhiều nghĩa/ngữ cảnh giữ các entry gốc; một entry được liên kết nhiều chủ đề không làm nhân đôi hoặc reset tiến độ.

### Danh mục, tìm kiếm và dữ liệu
- Thêm trang **Chủ đề & lĩnh vực**: duyệt nhóm, tìm Việt/Anh có hoặc không dấu, lọc kỳ thi/level/kỹ năng, mở nội dung liên quan và xem tiến độ cá nhân theo chủ đề.
- Có taxonomy trung tâm với `domain_id`, `topic_id`, tên Việt/Anh và từ khóa. Metadata chủ đề là tùy chọn hoặc nằm trong bảng mapping riêng; JSON hiện có vẫn nạp được, không đổi id hoặc ghi đè dữ liệu/tiến độ cũ. Không tự gán topic chỉ dựa vào một từ trùng ngẫu nhiên.
- Ghi rõ nội dung nguồn đã được rà soát và nội dung mới soạn. Ưu tiên kho đã chuyển và nội dung tự soạn; tài liệu ngoài chỉ liên kết hoặc dùng theo quyền cho phép, kèm provenance.

### Lộ trình bổ sung và tiêu chí kiểm chứng
1. Lập đủ taxonomy 32/160 và báo cáo độ phủ thực tế; phân loại tài liệu sẵn có, ghi phần thiếu, không gắn nhãn đã đủ khi chỉ có metadata.
2. Hoàn thiện tối thiểu một chủ đề đại diện cho mỗi lĩnh vực, rồi mở rộng đủ năm chủ đề/lĩnh vực. Ưu tiên nhóm 1–12, tiếp đến 13–24 và 25–32; mỗi đợt có danh sách entry/bài/task thực tế đã kiểm.
3. Kiểm số lượng và tính duy nhất của id, liên kết chủ đề/bài/từ hợp lệ, giới hạn level, quota kỹ năng và tránh nội dung lặp. Rà soát nghĩa/collocation, bằng chứng, phương án nhiễu và độ khó bằng mẫu ở từng lĩnh vực.
4. Test lọc/tìm có-không dấu, mở bài từ chủ đề, SRS dùng lại entry gốc, tiến độ tách tài khoản, desktop/mobile và tương thích kho cũ. Số mục trong taxonomy phải tách khỏi số chủ đề đã có nội dung hoàn chỉnh.

## Phương pháp sư phạm → tính năng
| Nguyên lý | Tính năng |
|---|---|
| Chẩn đoán đầu vào | Bài test ngắn (~25–30 phút) cho từng kỹ năng → điểm ước tính và bản đồ điểm yếu theo skill_tag |
| Deliberate practice | `src/api.rs::practice_start` chọn bài theo mastery của skill_tag yếu nhất, giữ tỷ lệ đúng dự kiến 70–85% (desirable difficulty), bám level của điểm mục tiêu |
| Retrieval practice + spaced repetition | Flashcard từ vựng SM-2; **sổ lỗi sai** tự đưa câu sai quay lại sau 1, 3, 7 ngày |
| Interleaving | Bộ "luyện hỗn hợp" trộn nhiều dạng câu sau khi đã luyện từng dạng riêng |
| Comprehensible input, shadowing, dictation | Listening: chế độ nghe chép từng câu (so khớp, tô màu chỗ sai) và shadowing (nghe → ghi âm → so sánh) |
| Feedback loop / output | Writing/Speaking: chấm ngay theo tiêu chí, có bản sửa lỗi, bản nâng cấp và bài tập kế tiếp |
| Mô phỏng điều kiện thi | Thi thử có giờ, audio chỉ phát 1 lần, không xem đáp án, quy đổi điểm, phân tích sau thi |
| Lộ trình theo mục tiêu | `src/learning.rs::make_plan`: khoảng cách (mục tiêu − hiện tại) × số tuần còn lại → 3 giai đoạn (Nền tảng → Kỹ năng → Luyện đề), kế hoạch hằng ngày theo số phút người học chọn |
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
- `src/learning.rs::make_plan` phân bổ thời gian trong ngày theo vòng học của từng kỹ năng (ví dụ ngày nghe = 1 bài đề + chép chính tả câu sai + 5 phút shadowing), không chỉ "làm N câu".

## Phương pháp đào tạo (đã tra cứu 23/12/2026)
Mỗi ngôn ngữ dạy theo cách riêng. Mục này ghi phần chung và tiếng Anh; tiếng Trung ở `CHINESE_PLAN.md` §10, tiếng Nhật ở `JAPANESE_PLAN.md` §10. Nhãn cơ sở: **[NC]** nghiên cứu hoặc nguồn chính thức · **[SL]** suy ra từ cấu trúc đề · **[GĐ]** giả định của app, cần đo lại bằng dữ liệu người dùng.

### Hiện trạng chung
- `roadmap::generate` dùng một khung cho mọi kỳ thi: 5 giai đoạn; ngày học gồm thẻ từ 20% (10–30 phút), kỹ năng chính 65% phần còn lại, buổi phụ 35%. Chỉ buổi phụ khác nhau: tiếng Anh grammar/youtube/extensive, HSK `tones`, JLPT `error_review`. Buổi phụ chỉ có khi ngày học ≥ 50 phút.
- `courses::make_question` bốc **ngẫu nhiên đều** một loại thẻ theo độ bền thẻ và không biết người học thi gì. `answer` tính Hard khi trả lời quá 10 giây, áp cho mọi loại thẻ.
- Hạn mức từ mới chỉ có ở HSK (`vocab_quota`), cảnh báo ở mức cố định 30 từ/ngày (`HEAVY_NEW_WORDS`) và không tính tải ôn do chính hạn mức đó sinh ra.

### Cách đưa phương pháp vào code
| | **PA1: `src/method.rs`, bảng dữ liệu theo (kỳ thi, cấp). Khuyến nghị** | PA2: thêm `match exam` tại chỗ | PA3: `content/methods/*.json` |
|---|---|---|---|
| Cách làm | Hàm thuần `base_weights`, `day_mix`, `follow_for`, `card_kinds` (có trọng số), `new_cap`, `gate`; `roadmap` và `courses` chỉ gọi | Rẽ nhánh ngay trong `generate`, `make_question`, `answer` | Thêm loader, schema và validator |
| Diff | 1 file mới khoảng 250 dòng + điểm nối | Lúc đầu nhỏ, sau phình theo ngôn ngữ × cấp | Lớn nhất |
| Test | Unit test trên bảng, không cần DB | Chỉ test được qua `generate` | Thêm test validator |
| Rủi ro | Phải giữ hành vi cũ của tiếng Anh (cần test hồi quy) | Logic rải rác, roadmap và courses dễ lệch nhau | Dữ liệu sai gây lỗi lúc chạy; quá mức cần cho v1 |

Chọn PA1, theo tiền lệ `src/zh/blueprint.rs` (cấu trúc đề là bảng dữ liệu). Không cần migration: `Session` của courses thêm trường `exam` (serde default) lưu trong `state_json`.

### Quy tắc chung cho 3 ngôn ngữ
| Quy tắc | Nội dung | Cơ sở |
|---|---|---|
| Tải ôn của từ mới | Ở trạng thái ổn định, mỗi từ mới/ngày kéo theo khoảng 10 lượt ôn/ngày, tức khoảng 2 phút/ngày. `new_cap(phút thẻ/ngày) = ⌊phút × 5 ÷ 10⌋`; 20 phút → 10 từ/ngày | [NC] Anki: 20 thẻ mới/ngày → khoảng 200 lượt ôn/ngày · [GĐ] 5 thẻ/phút |
| Trần từ mới/ngày | Anh 20 · Trung 20 từ + tối đa 10 chữ viết tay · Nhật 15 từ + tối đa 5 kanji | [GĐ], theo mặc định 20 của Anki |
| Cảnh báo hạn mức | Bỏ ngưỡng cố định 30. Báo khi (số từ còn thiếu ÷ số ngày) > `new_cap`, kèm số phút/ngày cần thêm hoặc gợi ý lùi ngày thi | [NC] như dòng đầu |
| Tỷ lệ nhớ | Giữ FSRS-6, mục tiêu 90% | [NC] Anki: 90% cân bằng giữa độ nhớ và khối lượng ôn |
| Hướng thẻ | Thẻ mới: nhận diện (ngoại ngữ → Việt) vì nhanh. Thẻ đã bền: thêm sản sinh (Việt → ngoại ngữ), nhiều hay ít tùy đề có thi sản sinh không | [NC] Webb 2009; Nakata 2020 |
| Ngưỡng Hard | Thẻ chọn > 10 giây, thẻ gõ > 20 giây mới tính Hard | [GĐ] Gõ IME chậm hơn, hiện bị tính Hard oan nên khoảng ôn bị rút ngắn |
| Cân bằng 4 nhánh | Mỗi tuần dành thời gian xấp xỉ bằng nhau cho input có nghĩa, output có nghĩa, học hình thức ngôn ngữ và luyện trôi chảy; tổng kết tuần nêu nhánh nào dưới 15% | [NC] Nation 2007 |

### Tiếng Anh (TOEIC/IELTS): phương pháp chọn
1. **Giữ khung luyện thi 5 giai đoạn.** Chỉ đổi nội dung buổi học bên trong.
2. **Nghe: chữa phần giải mã âm.** Sau bài nghe làm chép chính tả + shadowing các câu sai, 2–3 buổi/tuần × 10–15 phút ở giai đoạn Nền tảng và Kỹ năng.
   - Cơ sở [NC] Hamada 2016: shadowing hiệu quả nhất với người trình độ thấp; làm sau bài nghe (d = 0,41) tốt hơn làm trước (d = 0,22); thấy thay đổi sau 1 tháng × 2 buổi/tuần.
   - Hộp "Nghe lại → chép → shadowing" đã có (static/app.js:1183) nhưng lộ trình chưa xếp lịch cho nó.
3. **Từ vựng theo tần suất và theo đề.** NGSL (2.809 từ) + TSL (1.250 từ) phủ 98,5% đề TOEIC. IELTS 5.5–6.5 ≈ B2 ≈ 3.250–3.750 lemma; 7–8 ≈ C1 ≈ 3.750–4.500+ (Milton 2010). Không đóng gói NGSL/TSL; dùng các khóa có sẵn theo kỳ thi:
   - TOEIC: `mochi-course-1` (1000 từ cơ bản) khi mục tiêu < 600, sau đó `mochi-course-10` (NEW TOEIC, 848 từ).
   - IELTS: `mochi-course-6` (1.063 từ) → `mochi-course-12` (cụm từ Viết/Nói, 389) → `mochi-course-13` (nâng cao, 447) khi mục tiêu ≥ 7.
4. **TOEIC Part 5/6 là dạng điền từ.** Thêm thẻ `cloze` tiếng Anh lấy từ `example_en`. TOEIC L&R chỉ thi nhận diện nên thẻ gõ `vi2en` nhận trọng số thấp.
5. **IELTS Viết/Nói.** Giữ process writing + sửa lỗi có trọng tâm. Lộ trình thêm **buổi viết lại** sau mỗi bài Viết; mỗi tuần 1 buổi Nói 120/90/60 giây (kỹ thuật 4/3/2, luyện trôi chảy).

| Phân bổ một ngày (≥ 45 phút) | Thẻ từ | Kỹ năng chính | Buổi phụ theo kỹ năng chính |
|---|---|---|---|
| TOEIC | 15–20% | 50–55% | Nghe → chép + shadowing câu sai · Đọc → drill Part 5 hoặc đọc có giờ Part 7 |
| IELTS | 15% | 50% | Viết → viết lại bản sửa · Nói → 120/90/60 giây · Nghe → chép + shadowing · Đọc → ngân hàng paraphrase |

Ngày dưới 30 phút giữ như hiện tại (không có buổi phụ). [GĐ] cho các tỷ lệ cụ thể.

| Độ bền thẻ (`level`) | TOEIC (trọng số) | IELTS (trọng số) |
|---|---|---|
| 1–2 | en2vi 2 · listen 1 | en2vi 2 · listen 1 |
| 3  | en2vi 1 · listen 1 · cloze 2 | listen 1 · cloze 1 · vi2en 2 |
| 4–5 | listen 1 · cloze 2 · vi2en 1 | cloze 1 · vi2en 2 · listen 1 |

Học từ mới vẫn theo nhóm 5 từ. Hạn mức/ngày = min(20, `new_cap`, số từ còn thiếu của khóa khuyến nghị ÷ số ngày tới kỳ thi).

#### Thay đổi code (phần chung + tiếng Anh)
| Ưu tiên | File → hàm | Hành vi mới |
|---|---|---|
| P1 | `src/method.rs` (mới) | Chứa các bảng ở mục này và §10 của hai file kia; hàm thuần, có unit test |
| P2 | `src/courses.rs::make_question`, `Session`, `start` | Chọn loại thẻ theo trọng số từ `method::card_kinds(lang, exam, cấp đề, level)`; `Session.exam` lấy từ hồ sơ đang dùng |
| P3 | `src/courses.rs::make_question`, `question_view`, `grade` | `cloze` tiếng Anh: chọn câu `example_en` chứa từ (khớp nguyên từ, không phân biệt hoa thường), hint = `example_vi`; không có câu phù hợp thì dùng `en2vi` |
| P4 | `src/courses.rs::answer` | Ngưỡng Hard theo loại thẻ (chọn 10 giây, gõ 20 giây) |
| P5 | `src/roadmap.rs::generate`, `activity_vi`, `action`, `evidence_class`, `goals_for` | Activity mới `dictation` (mở Sổ lỗi lọc phần Nghe với hộp chép/shadowing; bằng chứng hoàn thành: có dòng `dictation_logs` trong ngày), ≥ 2 buổi/tuần ở Nền tảng/Kỹ năng. IELTS thêm `revision` trong 2 ngày sau mỗi `writing_task` (bằng chứng: bài nộp có `parent_id`). Mỗi tuần 1 `speaking_task` mang `fluency:true` |
| P6 | `src/roadmap.rs::vocab_quota`, `vocab_quota_json`, `HEAVY_NEW_WORDS` | Mở hạn mức từ cho TOEIC/IELTS (còn thiếu = từ chưa có thẻ trong khóa khuyến nghị); cảnh báo theo `new_cap`; khi còn thiếu từ thì khối thẻ từ hằng ngày dùng `new_words` |
| P7 | `src/roadmap.rs::METHOD_NOTES` | Viết lại theo phương pháp mới (chép/shadowing, cloze, hạn mức từ theo tải ôn) |
| P8 | `static/app.js::runCourseQuiz` | Nhãn cho `cloze` tiếng Anh |

**Test thêm**
- `method`: mọi bảng có tổng trọng số > 0; TOEIC level 3 không có `vi2en`; `new_cap(20) = 10`.
- `roadmap`:
  - TOEIC 60 phút/ngày × 8 tuần có ≥ 2 `dictation` mỗi tuần Nền tảng/Kỹ năng.
  - IELTS có `revision` sau `writing_task`.
  - Hạn mức `new_words` ≤ `new_cap`.
  - Hồi quy: tổng phút/ngày và số buổi thi thử tiếng Anh không đổi.
- `courses`: `cloze` chỉ xuất hiện khi câu ví dụ chứa từ; ngưỡng Hard đúng theo loại thẻ.
- `tests/courses.integration.cjs`: thêm luồng trả lời `cloze`.

**Nguồn**
- [Hamada 2016, Shadowing: Who benefits and how?](https://www.researchgate.net/publication/283911163_Shadowing_Who_benefits_and_how_Uncovering_a_booming_EFL_teaching_technique_for_listening_comprehension) · [Hamada, tóm tắt cho giáo viên (TESL Ontario)](http://contact.teslontario.org/wp-content/uploads/2018/08/Hamada-Shadowing.pdf)
- [Nation 2007, The Four Strands](https://www.tandfonline.com/doi/abs/10.2167/illt039.0)
- [TOEIC Service List + NGSL: độ phủ 98,5%](https://www.newgeneralservicelist.com/toeic-service-list) · [Milton 2010, vốn từ theo bậc CEFR](https://eurosla.org/monographs/EM02/Milton.pdf) · [Cambridge: khoảng 200 giờ có hướng dẫn cho mỗi bậc CEFR](https://support.cambridgeenglish.org/hc/en-gb/articles/202838506-Guided-learning-hours)
- [Webb 2009, học cặp từ theo hướng tiếp nhận/sản sinh](https://www.researchgate.net/publication/249769008_The_Effects_of_Receptive_and_Productive_Learning_of_Word_Pairs_on_Vocabulary_Knowledge) · [Nakata 2020, Routledge Handbook of Vocabulary Studies](https://howtoeigo.net/research/wp-content/uploads/2021/03/Nakata-2020-The-Routledge-Handbook-of-Vocabulary-Studies_Part2.pdf)
- [Anki manual, deck options (thẻ mới/ngày, tỷ lệ nhớ 90%)](https://docs.ankiweb.net/deck-options.html)
- [Wei & Low 2017, ETS: biến động điểm TOEIC L&R](https://onlinelibrary.wiley.com/doi/full/10.1002/ets2.12186)

## Chấm điểm
- **TOEIC LR**: bảng quy đổi raw → 5–495 cho mỗi phần (ETS không công bố bảng cố định nên dùng bảng ước tính, giao diện ghi rõ "ước tính"). Bài mini mock quy đổi theo tỷ lệ.
- **IELTS L/R**: bảng quy đổi 40 câu → band phổ biến (Academic). Điểm overall = trung bình 4 kỹ năng, làm tròn theo luật .25 / .75.
- **Writing heuristic** (`src/production.rs::grade`): số từ so với yêu cầu, số đoạn, độ dài câu và độ đa dạng câu, độ đa dạng từ vựng (MTLD), tỷ lệ từ học thuật (đối chiếu kho từ vựng), từ nối, cấu trúc phức, có overview hay không (Task 1), danh sách lỗi hay gặp → **khoảng band ước tính** cho từng tiêu chí.
- **Speaking heuristic**: lấy transcript bằng Web Speech API (Chrome/Edge; trình duyệt khác thì người học tự nhập hoặc sửa transcript) → WPM, từ đệm, độ đa dạng từ vựng, độ dài câu trả lời; riêng Read Aloud tính độ chính xác từng từ và tìm từ mất âm cuối.
- **AI (tuỳ chọn)**, `src/ai.rs`: dùng crate `anthropic` chính thức, `Client::from_env()` (`ANTHROPIC_API_KEY` hoặc `ant auth login`), mặc định model `claude-opus-5-5` (đổi qua `AI_MODEL`), đặt effort rõ ràng, `messages().parse::<GradeResult>()` để nhận structured output gồm: điểm từng tiêu chí và lý do, danh sách lỗi (câu gốc → câu sửa → giải thích tiếng Việt), bản viết nâng cấp, 3 bài tập đề xuất. System prompt chứa band descriptor (diễn đạt lại) và bật prompt caching. Bật server-side `fallbacks` khi bị refusal; kiểm tra `stop_reason` trước khi đọc kết quả. Giới hạn số lượt mỗi user/ngày để kiểm soát chi phí. Không có key thì ẩn nút chấm AI.

## Giao diện (SPA tiếng Việt)
Đăng nhập/đăng ký → Onboarding (chọn kỳ thi, điểm mục tiêu: TOEIC 450–990 / IELTS 5.0–8.5, ngày thi, số phút/ngày) → Chẩn đoán → **Dashboard** (điểm hiện tại/mục tiêu theo kỹ năng, nhiệm vụ hôm nay, streak, số thẻ đến hạn, top điểm yếu) → Luyện tập (kỹ năng → phần → chế độ luyện/thi) → Thi thử → Writing (đồng hồ, đếm từ, bài mẫu xem sau khi nộp) → Speaking (đếm ngược chuẩn bị, ghi âm MediaRecorder, transcript) → Từ vựng SRS (đọc bằng TTS) → Thư viện bài học → Sổ lỗi sai → Lịch sử và biểu đồ tiến bộ.
Audio Listening ưu tiên Supertonic-3 local từ kho SuperMOOO, có cache WAV và giọng nam/nữ; không bảo đảm tái tạo accent US/GB/AU/CA theo metadata. Khi chưa cài model hoặc LOCAL_TTS=0, dùng speechSynthesis của trình duyệt. Trường audio_file MP3 vẫn dành cho bản thu sẵn về sau.

### Bổ sung: nhân vật đồng hành, âm thanh nền và hiệu ứng
Yêu cầu bổ sung của người dùng ngày 2026-12-22. Đã triển khai Pip bằng SVG/CSS và âm thanh local qua Web Audio trong `static/experience.js`; các luồng đã được kiểm tự động. Phần kiểm âm thanh/micro vật lý vẫn còn mở.

| Hạng mục | Phạm vi triển khai | Tiêu chí hoàn thành |
|---|---|---|
| Nhân vật đồng hành | Linh vật thiết kế riêng, phù hợp bảng màu hiện có; trạng thái chào, hướng dẫn, suy nghĩ, khích lệ và hoàn thành. Xuất hiện ở onboarding, Dashboard, lượt học từ và kết quả; có tùy chọn ẩn. | Hiển thị tốt trên desktop/mobile, không che đề hoặc điều khiển; thông tin có chữ đi kèm, không chỉ truyền đạt bằng biểu cảm/hình ảnh. Chế độ thi giữ giao diện tập trung. |
| Âm thanh nền | Nhạc/ambient nhẹ, lặp mượt, âm lượng thấp; bật/tắt và chỉnh âm lượng. Mặc định tắt, chỉ phát sau thao tác người dùng; lưu lựa chọn theo tài khoản trên thiết bị. | Tạm dừng khi phát bài nghe/TTS, ghi âm, làm bài thi hoặc ẩn tab; chỉ khôi phục nếu người dùng vẫn đang bật. Không phát chồng khi chuyển trang, không bị thu lẫn vào Speaking. |
| Hiệu ứng âm thanh | Âm báo ngắn cho trả lời đúng, cần thử lại, hoàn thành lượt học và đạt mục tiêu; nút bật/tắt riêng với âm nền. | Không đọc/lộ đáp án lúc thi, không chen vào bài nghe hoặc bản ghi, không phát lặp khi gửi lại request. Tắt âm vẫn dùng đầy đủ chức năng. |
| Hiệu ứng hình ảnh | Chuyển trạng thái nhân vật, phản hồi đúng/sai, tiến độ, lật thẻ và chúc mừng hoàn thành bằng CSS/JS nhẹ. | Có chế độ giảm/tắt chuyển động, tôn trọng `prefers-reduced-motion`; không nhấp nháy hoặc gây dịch chuyển bố cục; giữ focus bàn phím và nội dung screen reader. |
| Tài nguyên và kỹ thuật | Ưu tiên SVG/CSS và Web Audio API hoặc file âm thanh local, tái sử dụng vanilla JS hiện có; không cần dịch vụ nền. Tài nguyên tự tạo hoặc có quyền dùng, ghi provenance trong `content/assets/README.md`. | Không phụ thuộc CDN, không thêm dependency khi chưa cần; lỗi/không hỗ trợ audio có fallback im lặng rõ ràng. Kiểm tra license, kích thước và dọn timer/audio khi rời trang. |

Thứ tự: thiết kế nhân vật và trạng thái → điều khiển/lưu tùy chọn âm thanh, chuyển động → phối hợp âm nền với TTS/ghi âm/thi thử → gắn hiệu ứng vào sự kiện học → kiểm thử desktop/mobile, bàn phím và thiết bị thật. Không dùng nhạc nền/hiệu ứng thay cho âm thanh nội dung bài học.

## Thứ tự thực hiện
### Tiến độ triển khai 2026-12-22
- [x] CLI `serve` / `validate` / `stats`; nối loader, validator và SQLite migrations vào ứng dụng.
- [x] Auth Argon2id, session cookie, giới hạn auth và kiểm tra quyền theo user.
- [x] API hồ sơ mục tiêu, catalog, luyện Nghe/Đọc, nộp bài idempotent, lịch sử; ghi mastery và câu sai.
- [x] SPA ban đầu: đăng ký/đăng nhập, mục tiêu, dashboard, luyện Nghe/Đọc với TTS, xem lời giải, bài học, từ vựng.
- [x] Schema/content validation, định dạng mảng và bằng chứng Part 5 không lộ đáp án trước khi làm.
- [x] Quy đổi IELTS L/R Academic và làm tròn overall; backend hiện có bảng mốc TOEIC tham khảo riêng Listening/Reading.
- [x] Nội dung văn bản đạt 221 item Nghe/Đọc, 145 task Viết/Nói, 750 từ có trường học tập và 40 bài học. Bao gồm 30 item extensive và 30 task phát âm chung; ghép được TOEIC full và hai bộ IELTS L/R.
- [x] Nối SPA vào learning engine hiện có: dashboard/lộ trình, hoàn thành nhiệm vụ, SRS hai chiều, ôn lỗi theo lịch và chọn bài adaptive/drill/mixed.
- [x] Nối API thi thử/chẩn đoán vào SPA: đồng hồ theo server, lưu nháp tuần tự, thử lại khi lỗi, mở lại theo mã, audio một lượt và xem kết quả sau nộp.
- [x] Giao diện Writing/Speaking heuristic: dàn ý, đồng hồ, checklist, phản hồi theo tiêu chí, bài mẫu sau nộp, chuỗi sửa bài và so sánh.
- [x] Ghi âm, nghe lại/tải về, transcript tùy chọn, luyện nói 120/90/60 giây, dictation/shadowing và tự đánh giá nguyên nhân sai.
- [x] Nút chấm AI có thao tác gửi bài rõ ràng và hạn mức; không tự gọi API tính phí.
- [x] Bắt buộc evidence phía server; mixed luân phiên section; SRS cụm tự thêm, tra từ trong bài; study extensive/skim/scan lưu thời gian idempotent và WPM ước tính.
- [x] Full mock Nghe + Đọc khóa cửa sổ từng phần theo server, bảo toàn nháp phần cũ và không reset sau reload; mini/chẩn đoán dùng tổng thời gian.
- [x] Học mẫu/điền khung trước khi viết, chuỗi bản sửa; tự ghi nhận khi nghe lại Speaking; biểu đồ thời gian, độ chính xác, WPM, từ đệm và thống kê nguyên nhân sai kèm cách khắc phục.
- [x] Review và sửa ngày hẹn local, due counts theo exam, ownership, migration, Markdown; Part 1/2 có dictation/shadowing cả các lựa chọn nghe.
- [x] Kiểm thử server Rust/SQLite thật và browser nối server thật, dùng DB tạm riêng; migration 002→003 giữ dữ liệu cũ.
- [x] 19 asset hình: 12 ảnh TOEIC Part 1 và 7 biểu đồ/bản đồ IELTS Task 1; đồng bộ 15 Writing/8 Speaking picture với ảnh. Đã kiểm tra hình, dữ liệu, ảnh hiển thị và quyền truy cập API.
- [x] Gợi ý paraphrase tự động từ kho cặp biên soạn, yêu cầu xác nhận ngữ cảnh trước SRS; chẩn đoán riêng Nghe/Đọc có 30 phút mỗi kỹ năng.
- [x] Rubric AI có descriptor diễn đạt lại cho Band 4–9; metadata MP3 tùy chọn cho tương thích về sau. TTS vẫn là cách phát hiện tại.
- [x] Heuristic Writing bổ sung tín hiệu từ vựng/cấu trúc tổng quát, không trừ điểm vì tín hiệu comma splice chưa chắc; regression 21/21 cặp bài mẫu theo chỉ số liên tục, không tra cứu bài nộp trong mẫu. Câu picture ngắn được kiểm từ khóa/dạng từ.
- [x] Theo yêu cầu bổ sung: thu thập 40 liên kết từ 10 website, gồm 6 PDF chính thức; kiểm tra 40/40 liên kết, ghi điều kiện truy cập/quyền sử dụng và thêm trang Tài liệu web có bộ lọc. Xem `MATERIALS.md`.
- [x] Sửa CSS dropdown/input/button và khoảng cách các trường, kiểm bàn phím, desktop/mobile; sửa tên tài khoản thử tiếng Việt, giữ DB khi cập nhật localhost.
- [x] Chuyển EnglishMoMo: 26 khóa, 1.062 bài, 9.790 mục từ, 3.251 ảnh local; giữ source, payload và 4 SQLite backup. Tích hợp nhóm 5 từ, quiz thích nghi, hỏi lại từ sai, FSRS-6, sổ tay, xếp hạng và hoạt động Tổng quan. Đối chiếu trực tiếp nguồn và checksum pass. Xem `ENGLISHMOMO_MIGRATION.md` (1 ảnh bìa đã 404 ở nguồn).
- [x] Hoàn thiện transcript: đánh dấu câu khớp bằng chứng/đáp án và cụm trùng phương án nhiễu; giữ các nhãn khi tô câu đang phát, có regression test.
- [x] Thiết kế và tích hợp nhân vật đồng hành Pip cùng các trạng thái hướng dẫn/phản hồi, có tùy chọn ẩn; đã xem hình desktop/mobile.
- [x] Thêm âm thanh nền, điều khiển âm lượng/bật tắt và lưu tùy chọn theo tài khoản; phối hợp với TTS, ghi âm, nghe lại, thi thử và trạng thái tab.
- [x] Thêm hiệu ứng âm thanh và hình ảnh cho sự kiện học; hỗ trợ tắt âm, giảm chuyển động, focus bàn phím và chống phát lặp theo event id.
- [x] Kiểm thử tự động nhân vật/âm nền/hiệu ứng: desktop/mobile, tách tài khoản, không autoplay, ưu tiên TTS/micro/thi thử, cleanup và provenance. Web Audio offline sinh tín hiệu thật, ưu tiên ghi âm tạo buffer im lặng; chưa suy ra kết quả phần cứng.
- [x] Taxonomy 32 lĩnh vực/160 chủ đề có tên Việt/Anh, keywords, mapping 30 bài EnglishMoMo + 23 entry gốc + 18 bài/task hiện có; báo cáo `TOPICS.md` và API coverage tính từ library thật.
- [x] Trang Chủ đề & lĩnh vực: tìm Việt/Anh có-không dấu và keywords, lọc lĩnh vực/exam/level/kỹ năng, mở đúng bài theo ID, học/ôn nhóm từ, xem lại bài đã nộp và tiến độ cá nhân. Giữ nguyên lịch FSRS gốc; entry dùng chung giữa các chủ đề không tạo lịch riêng.
- [x] Đủ 160 gói trong ba đợt 1–12, 13–24, 25–32: mỗi gói ≥15 từ/cụm, 1 Reading + 1 Listening có 2 câu/bài, evidence/giải thích/nhiễu, 1 Writing + 1 Speaking có scaffold/useful language/bài mẫu. 320 từ nền dùng lại cùng ID, 800 cụm riêng có ví dụ trong bài. Đã rà soát câu bằng chứng và mẫu đại diện cả 32 lĩnh vực; level 2–3 là độ khó biên tập, chưa được chuẩn hóa bên ngoài.
- [x] Bài nền tảng dùng chung hai kỳ thi, có nhãn riêng; không vào pool đề thi/thích nghi, không tạo điểm thi, không cập nhật mastery/chẩn đoán và không gọi AI chấm điểm thi. Vẫn kết nối sổ lỗi, transcript/dictation, bài mẫu, bản sửa và SRS hiện có.
- [x] Kiểm thử taxonomy/FK/duplicate/orphan/level, coverage không đếm trùng nghĩa, tìm có-không dấu/keywords, mở bài đúng ID, ownership/progress, SRS giữ ID/lịch giữa chủ đề và nguồn, browser desktop/mobile.
- [x] Lịch sử thi thử truy vấn theo tài khoản từ server, lọc kỳ thi và phân trang; tiếp tục bài trên trình duyệt mới khi localStorage trống. Giữ API nhập mã và nháp cũ.
- [x] Theo yêu cầu tiếp: dùng model Supertonic-3/runtime có sẵn của SuperMOOO để đọc tiếng Anh. Phát WAV qua API có auth, cache theo user, hủy phát khi dừng/điều hướng, giữ ưu tiên âm thanh. Runtime/cổng/config riêng; Job Object trên Windows dọn đúng tiến trình con khi app thoát, không đụng server SuperMOOO. Đã sinh WAV thật, kiểm tín hiệu không im lặng/cache/ownership và browser phát/hủy audio.
- [x] Game ngữ pháp hiệu quả: 14 chủ điểm/126 câu tự soạn, 3 kiểu chọn/xếp/sửa + mixed/review. Phản hồi quy tắc/nhiễu tiếng Việt, lỗi quay lại tối đa hai lần, lần thử đầu tách retry, lịch ôn 1–3–7–14–30 ngày không tăng nhiều nấc trong ngày. Lưu/resume/progress theo user, không tạo điểm thi. Kiểm browser desktop/mobile/bàn phím, sửa câu có phương án tương đương, replay/ownership và migration 005.
- [ ] **ĐỂ SAU theo yêu cầu người dùng**: nghe TTS/âm nền/hiệu ứng, ghi âm micro, nghe lại và nhận dạng trên thiết bị thật; xác nhận âm nền/hiệu ứng không lọt vào bản ghi Speaking. Chưa xác minh và không tự đánh dấu đạt.

Hợp đồng API và cách chạy: xem `README.md` và `BACKEND_API.md`; độ phủ/provenance: `TOPICS.md`. Các mục triển khai và kiểm thử tự động đã hoàn thành. Kiểm thiết bị được người dùng yêu cầu để sau, giữ nguyên trạng thái chưa xác minh. Audio bài học hiện dùng TTS theo thiết kế, chưa có bản thu sẵn; bản thu là hướng nâng cấp, không được ghi nhận đã có.

Giới hạn sư phạm của bản hiện tại:
- So khớp dictation/shadowing và Read Aloud dựa trên transcript; nhãn lỗi âm cuối/đồng âm là gợi ý văn bản, không phân tích âm vị. Biểu đồ Speaking đếm từ đệm, không đo khoảng dừng thực tế.
- WPM study ước tính từ số từ toàn bài và thời gian; không xác nhận người học đã đọc hết hay đã biết 98% vốn từ.
- Cặp paraphrase được gợi ý tự động trong phạm vi kho biên soạn; người học vẫn phải xác nhận nghĩa/ngữ cảnh trước SRS. Đây không phải suy luận ngữ nghĩa cho mọi câu tự do.
- Nhãn cấu trúc bài mẫu là gợi ý theo đoạn, không phải phân tích ngôn ngữ hoàn chỉnh. Checklist và focused feedback dùng quy tắc; điểm W/S chỉ là khoảng tham khảo từ văn bản.
- Không gọi AI thật trong kiểm thử; SDK đã được kiểm bằng mock. Chỉ người học bấm thao tác gửi có phí mới gọi dịch vụ.

Kiểm chứng hiện tại:
- `cargo build`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`: pass; toolchain có tại `C:\Users\Admin\.cargo\bin`.
- `cargo test --all-targets`: 40/40 pass, gồm auth/session, ownership, idempotence, learning/SRS, FSRS-6 và đối chiếu ts-fsrs, full mock, heuristic/correction viết hoa, Markdown, MP3 metadata, SDK AI mock, tìm tiếng Việt, validator/coverage chủ đề và luật game ngữ pháp.
- `node --test tests/frontend.test.cjs`: 11/11; `tests/frontend.browser.cjs`: 10/10 với HTTP/device fixture, gồm paraphrase, xác nhận trước SRS và nhãn bằng chứng/nhiễu trong transcript.
- `node --test tests/server.integration.cjs`: 16/16 với Rust/SQLite thật; migration, auth, CSRF, ownership, local dates, SRS/study, bản sửa, mock, diagnostic, ảnh và nguồn tài liệu.
- `node --test tests/newfeatures.browser.cjs`: 7/7 Chromium nối server thật; các vòng học, ảnh Task 1, bộ lọc tài liệu, full mock và P1 dictation/shadowing.
- `tests/assets.test.cjs` và `tests/resources.test.cjs`: 2/2; kiểm tra 19 ảnh gắn 42 nhiệm vụ/câu, quota và 40 URL từ đúng 10 nguồn.
- `tests/courses.integration.cjs` và `tests/courses.browser.cjs`: 9/9; đối chiếu từng trường, hash source/ảnh, FSRS, ownership/replay, nhóm 5 từ, retry/known, notebook/ranking, Unicode, CSS và responsive. Ca tìm sổ tay chờ đúng response và DOM thay cho load-state của SPA; đã chạy lại file browser 2/2 sau khi sửa đồng bộ test.
- `tests/experience.test.cjs`: 6/6; `tests/experience.browser.cjs`: 7/7. Kiểm opt-in âm thanh, chặn lồng nhau TTS/micro/playback, tab ẩn/thi/điều hướng, tùy chọn từng tài khoản, reduced motion, trạng thái Pip, focus và lỗi quyền micro. `OfflineAudioContext` thật xác nhận tín hiệu không clipping và buffer im lặng khi ghi âm được ưu tiên.
- `tests/topics.integration.cjs`: 7/7; `tests/topics.browser.cjs`: 4/4. Kiểm 160 gói/32 lĩnh vực, tái tạo authoring, coverage, filter/keywords, bài nền tảng không tạo điểm/đề thi, exact item launch, bài mẫu/bản sửa, sổ lỗi, shared SRS, dữ liệu từng tài khoản và history server-backed.
- `tests/grammar.integration.cjs`: 4/4; `tests/grammar.browser.cjs`: 3/3; `tests/speech.integration.cjs`: 2/2; `tests/speech.browser.cjs`: 1/1, chạy với `RUN_LOCAL_TTS=1`. Model thực tạo WAV PCM không im lặng, cache/ownership và dọn runtime riêng pass; Chrome thực phát audio model và hủy audio trễ khi điều hướng. Game kiểm cả quy tắc giữ nghĩa câu điều kiện, phương án sửa tương đương, retry, lịch ôn và responsive. Đây không phải kiểm loa/micro vật lý.
- **Lần chạy tổng cuối: 89/89 ca Node/Chromium pass**, 0 fail/skip; log `local/all-tests-tts-grammar.log`. Build/fmt/Clippy pass. Evidence và hash: `local/verification/plan-audit.json`.
- `validate`: 51 JSON, 541 item/1.122 câu, 465 task, 750 từ luyện thi, 40 bài học, 40 liên kết ngoài; tổng kho từ vựng 27 khóa/1.254 bài/10.910 entry, trong đó EnglishMoMo giữ nguyên 26/1.062/9.790 và tự soạn 1/192/1.120; 0 lỗi, 0 cảnh báo. Kho cũ 221 item/482 câu và 145 task không bị thay thế. 40/40 URL được kiểm tra thành công ngày 2026-12-22.
- Screenshot các flow chính đã được tạo và xem. Không suy từ các test này ra việc micro/TTS/nhận dạng hoặc điểm AI thật đã hoạt động.
- Probe Chrome trước khi bổ sung bộ điều phối âm thanh, không mock speech: có 3 giọng tiếng Anh; nút “Nghe phát âm” trong Từ vựng phát bằng local voice, nhận `start` và `end` sau 1.842 ms, không lỗi. Có MediaRecorder/recognition và thấy 1 input/1 output; quyền micro ở `prompt`, không đổi quyền hoặc bắt đầu ghi âm/nhận dạng. Đây là bằng chứng lịch sử của đường TTS, chưa chứng minh phần cứng hoặc bản phối âm mới. Lưu tại `local/verification/audio-probe.json`.

Phần để sau duy nhất theo yêu cầu người dùng: kiểm phần cứng âm thanh. Giữ trạng thái chưa xác minh, không tự đánh dấu đạt và không tiếp tục hỏi lại. Không có commit/push; thư mục `D:\Project\EnglishMoMo` chưa bị sửa hoặc xóa.

## Kiểm chứng
- `cargo build` và `cargo test`: unit test cho bảng quy đổi TOEIC/IELTS và luật làm tròn overall, SM-2, so khớp đáp án gap (không phân biệt hoa thường, biến thể), heuristic writing trên bài mẫu (band 8 phải cao hơn band 6.5), validator bắt được JSON lỗi.
- `cargo run -- validate`: 0 lỗi, in số item/câu theo từng section.
- `cargo run -- serve` rồi smoke test bằng curl: đăng ký → đăng nhập → onboarding → lấy bài → nộp đáp án → thi thử → nhận điểm quy đổi.
- Thao tác tay trên Chrome: nghe (TTS), ghi âm và transcript Speaking, nộp Writing, ôn flashcard.
- Trải nghiệm bổ sung: kiểm tra nhân vật và các trạng thái, âm nền/hiệu ứng mặc định tắt, lưu tùy chọn theo tài khoản, ưu tiên TTS/micro/thi thử, không phát chồng khi điều hướng/ẩn tab; kiểm reduced motion, bàn phím và mobile. Kiểm thực tế tiếng nền không lọt vào bản ghi Speaking.
- AI: test bằng mock client của SDK (`test-util`); nếu có key thì chấm thật 1 bài.
