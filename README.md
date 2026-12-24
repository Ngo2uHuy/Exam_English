# English Path

Ứng dụng Rust/Axum luyện thi tiếng Anh (TOEIC, IELTS Academic), tiếng Trung (HSK 1–3) và tiếng Nhật (JLPT N5–N4). Giao diện tiếng Việt, nhiều tài khoản, SQLite lưu dữ liệu tại máy.

## Hướng dẫn chạy

### 1. Cài đặt

- **Rust** stable mới (edition 2024, Rust 1.85 trở lên): cài bằng [rustup](https://rustup.rs).
- **Node.js 24+**: chỉ cần khi chạy test hoặc script dữ liệu, không cần để chạy app.
- Tuỳ chọn: runtime và model Supertonic-3 của SuperMOOO để có giọng đọc local (xem bảng biến môi trường bên dưới). Thiếu thì app dùng giọng của trình duyệt.

### 2. Chạy lần đầu

```powershell
cd D:\Project\Exam_English
cargo build --release
.\target\release\exam_english.exe validate   # kiểm nội dung trong content/, phải 0 lỗi
.\target\release\exam_english.exe serve      # không truyền command cũng là serve
```

Mở <http://127.0.0.1:8080>, tạo tài khoản, chọn ngôn ngữ/kỳ thi và mục tiêu rồi bắt đầu học. Server chỉ nghe trên `127.0.0.1`; dừng bằng `Ctrl+C`.

Database `exam_english.db` được tạo ở thư mục chạy lệnh. Migration trong `migrations/` tự chạy khi `serve` khởi động.

Khi phát triển có thể dùng `cargo run -- serve` (bản debug, build nhanh hơn nhưng chạy chậm hơn). HTML/CSS/JS được nhúng trong binary, nên sửa `static/` xong phải build lại.

### 3. Lệnh khác

| Lệnh | Tác dụng |
| --- | --- |
| `exam_english.exe validate` | Kiểm toàn bộ JSON trong `content/`; lỗi thì exit code khác 0 |
| `exam_english.exe stats` | In số bài, câu, từ theo từng phần |
| `exam_english.exe --help` | In cách dùng |

### 4. Cập nhật bản mới

1. Dừng server đang chạy.
2. Sao lưu database, chép cả 3 file: `exam_english.db`, `exam_english.db-wal`, `exam_english.db-shm`. Ví dụ: `Copy-Item exam_english.db* local\`.
3. `git pull`, rồi `cargo build --release`.
4. Chạy lại `.\target\release\exam_english.exe serve`. Migration mới tự áp dụng; không quay lại bản cũ được nếu không có bản sao lưu.

### 5. Ví dụ đổi cổng hoặc database

```powershell
$env:PORT = '9000'
$env:DB_PATH = 'D:\data\exam.db'
.\target\release\exam_english.exe serve
```

### 6. Chấm AI (tuỳ chọn)

Chỉ cần nếu muốn dùng nút **Chấm AI** cho bài Viết/Nói. Đặt thông tin xác thực Anthropic API trong biến môi trường, ví dụ `$env:ANTHROPIC_API_KEY = '...'`, trước khi chạy `serve`. Không đặt thì nút chấm AI bị ẩn, mọi phần chấm offline vẫn chạy.

### 7. Kiểm tra trước khi commit

```powershell
cargo fmt --check
cargo clippy -q --all-targets -- -D warnings
cargo test -q
cargo build -q
.\target\debug\exam_english.exe validate
node scripts/ja/build_lexicon.cjs --check
node --test --test-concurrency=1 --test-timeout=180000 tests/*.cjs   # ~15 phút, cần Playwright (xem "Kiểm tra giao diện")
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
| `YOUTUBE_BASE_URL` | `https://www.youtube.com` | Origin để tìm kiếm/tải phụ đề YouTube; test trỏ vào stub local |
| `YOUTUBE_API_KEY` | (trống) | Tuỳ chọn: khoá YouTube Data API v3. Có khoá thì tìm kiếm dùng `search.list` + `videos.list`; trống, hết quota hoặc API lỗi thì tự quay về scrape trang kết quả. Chỉ đọc từ env, không log, không gửi về client |
| `YOUTUBE_API_BASE_URL` | `https://www.googleapis.com` | Origin Data API (chỉ nhận `*.googleapis.com` qua HTTPS, hoặc localhost cho test) |
| `VOA_BASE_URL` | `https://learningenglish.voanews.com` | Origin RSS/bài VOA Learning English cho mục Đọc mở rộng; test trỏ vào stub local |
| `GUTENDEX_BASE_URL` | `https://gutendex.com` | Origin API tìm sách Gutendex; test trỏ vào stub local |
| `GUTENBERG_BASE_URL` | `https://www.gutenberg.org` | Origin tải văn bản Project Gutenberg; test trỏ vào stub local |
| `BOOK_SEARCH_SOURCE` | `auto` | Nguồn tìm sách: `auto` (Gutendex chờ tối đa 5 giây, lỗi/timeout thì dùng feed OPDS `www.gutenberg.org/ebooks/search.opds/`), `gutendex` hoặc `opds` |
| `AI_EFFORT` | `medium` | `low`, `medium`, `high`, `xhigh` |
| `LOCAL_TTS` | tự phát hiện | `0` dùng giọng trình duyệt; có model Supertonic-3 thì ưu tiên đọc local |
| `SUPERMOOO_ROOT` | repo `SuperMOOO` cạnh repo này | Nơi có `tools/audiocpp_v0.9.8_cpu/audiocpp_server.exe` |
| `SUPERMOOO_MODELS` | đọc con trỏ workspace SuperMOOO | Thư mục `Models`, chứa `native_tts/Supertonic3/supertonic-3-q8_0.gguf` |
| `LOCAL_TTS_RUNTIME` | tự tìm trong Tools/tools | Ghi đè đường dẫn runtime đã cài, không tải model tự động |
| `ZH_LOCAL_TTS` | tắt | `1` bật giọng tiếng Trung local Qwen3-TTS 1.7B CustomVoice Q8 qua cùng `audiocpp_server` (cần `LOCAL_TTS_RUNTIME`/runtime đã cài). Mặc định tắt: tiếng Trung dùng giọng `zh-CN` của trình duyệt, không có giọng thì hiện transcript. Đo trên CPU: lần đầu ~90 giây (gồm nạp model ~2,7 GB, RAM ~3 GB), câu ngắn khi model đã nạp ~35 giây cho ~16 giây audio, chậm hơn thời gian thực; mỗi câu tối đa 200 ký tự, kết quả được cache theo text+giọng. Giọng: `vivian`/`serena` (nữ), `uncle_fu`/`eric`/`aiden`/`ryan` (nam) |
| `ZH_TTS_MODEL` | `<Models>/native_tts/Qwen3TTS/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf` | Ghi đè đường dẫn model Qwen3-TTS (chỉ dùng khi `ZH_LOCAL_TTS=1`) |
| `JA_LOCAL_TTS` | tắt | `1` bật giọng tiếng Nhật local Supertonic-3 (cần runtime/model như trên); tắt thì dùng giọng `ja-JP` của trình duyệt |
| `JA_TTS_INPUT` | (trống) | `kana` gửi cách đọc kana thay cho chữ kanji vào model tiếng Nhật, tránh đọc sai âm Hán |
| `KO_LOCAL_TTS` | tắt | `1` bật giọng tiếng Hàn local Supertonic-3 (cần runtime/model như trên), chỉ bật sau khi nghe duyệt mẫu; tắt thì dùng giọng `ko-KR` của trình duyệt. Tạo mẫu nghe: đặt `RUN_LOCAL_TTS=1` rồi chạy `node --test tests/ko-speech.integration.cjs`, mở `local/ko-listening-gate/index.html` |
| `TTS_CACHE_DIR` | `local/tts` | Cấu hình, log và cache WAV riêng theo user của Exam_English |

Đường dẫn tương đối tính từ thư mục chạy command. `validate` và `stats` không tạo database. Thư mục không tồn tại, không có JSON hoặc nội dung lỗi đều trả exit code khác 0; `serve` cũng từ chối khởi động nếu nội dung lỗi.

### 8. Thu thập dữ liệu mở

```powershell
node scripts/collect/collect.cjs --list            # xem danh mục nguồn
node scripts/collect/collect.cjs [--lang ko] [--only krdict,unihan] [--update-hashes]
node scripts/collect/collect.cjs --check           # kiểm sha256 offline
```

Tải từ điển, danh sách từ theo cấp, câu ví dụ và dữ liệu nét chữ có giấy phép mở (danh mục, giấy phép, ghi công ở `scripts/collect/catalog.json`) về `local/sources/<lang>/<id>/` (gitignore, kèm `extracted/` và `local/sources/manifest.json`). Đây chỉ là bản thô, chưa nhập vào `content/`. Phần lớn nguồn là CC BY-SA (CC-CEDICT, CVDICT, JMdict, KanjiVG, krdict, NGSL, Wiktionary): nội dung dẫn xuất phải ghi công và giữ cùng giấy phép. Nguồn `manual` chỉ in hướng dẫn tải tay.

`node scripts/collect/collect.cjs --index [--lang zh] [--only site1,site2] [--max-pages N] [--refresh]` lập chỉ mục **chỉ metadata** (`url`, `title`, `level`, `topic`/`tags`, `type`, `lang`, `site`, `fetched_at`) các site luyện thi HSK/JLPT/TOPIK/TOEIC/IELTS khai ở `scripts/collect/sites.json`, ghi `local/sources/index/<lang>/<site>.json` và tóm tắt vào `manifest.json`; app chỉ dẫn link ra bài học, không sao chép nội dung. Tuân thủ robots.txt và Crawl-delay, tối thiểu 2 s giữa các request của mỗi site, mặc định tối đa 2000 trang/site, chạy lại thì bỏ qua URL đã có. Site có điều khoản cấm thu thập tự động hoặc cần đăng nhập được đặt `"crawl": false` (chỉ liên kết, kèm lý do).

## Đã sử dụng được

- **Game ngữ pháp**: 14 chủ điểm/126 câu tự soạn, gồm chọn dạng đúng, xếp câu, sửa lỗi, lượt trộn và ôn lỗi/câu đến hạn. Giải thích tương phản bằng tiếng Việt, sai quay lại cuối lượt tối đa hai lần; tỷ lệ đúng chỉ đếm lần thử đầu. Lịch ôn 1–3–7–14–30 ngày tăng tối đa một nấc/ngày, không tạo điểm thi; lượt chơi và tiến độ riêng theo tài khoản.
- **Giọng model local Supertonic-3** dùng runtime/model có sẵn của SuperMOOO. Tạo WAV khi bấm đọc, cache theo tài khoản; chạy runtime riêng trên cổng ngẫu nhiên, không sửa cấu hình hay đụng server 18089–18091 của SuperMOOO. Chuyển trang/Dừng hủy audio đang chờ và nhường âm cho ghi âm/thi thử; model lỗi thì báo lỗi, không tự đổi giọng giữa lượt.
- **Chủ đề & lĩnh vực**: 32 lĩnh vực/160 gói học có ≥15 từ/cụm, Nghe–Đọc–Viết–Nói, giải thích/bằng chứng/bài mẫu. Tìm Việt/Anh không dấu và keywords, lọc kỳ thi/level/kỹ năng, mở đúng bài và theo dõi tiến độ riêng. Học/ôn nhóm 5 từ dùng lại lịch FSRS và ID gốc giữa các chủ đề. Xem [độ phủ và provenance](TOPICS.md).
- Đăng ký, đăng nhập, đăng xuất; Argon2id cho mật khẩu, session 7 ngày với cookie `HttpOnly`/`SameSite=Strict`, chỉ lưu SHA-256 của token trong DB. Giới hạn 20 lượt đăng ký/đăng nhập mỗi IP trong 5 phút và tối đa 4 tác vụ Argon2 đồng thời.
- Lưu kỳ thi, điểm mục tiêu, ngày thi và thời gian học. Chuyển kỳ thi giữ lịch sử, xoá ước tính đầu vào của kỳ thi cũ.
- Luyện Nghe/Đọc theo điểm yếu, theo phần hoặc trộn dạng; `mixed` luân phiên các section rồi chọn bài theo mastery trong section. Bắt buộc chọn/nhập bằng chứng trước khi nộp bài Đọc có evidence, trừ Part 5. TTS phát cả câu hỏi và lựa chọn của TOEIC Part 1/2. Part 1 có ảnh gốc; đề Viết/Nói mô tả tranh đã đồng bộ với ảnh.
- Nộp bài, chấm đáp án, xem giải thích/bằng chứng/bẫy; lưu lịch sử, mastery và câu sai. Nộp lại cùng attempt trả kết quả đã lưu, không ghi trùng. Token, attempt và lịch sử được kiểm tra theo user.
- Quy đổi điểm tham khảo TOEIC/IELTS. TOEIC có bảng mốc ước tính riêng Listening/Reading; không phải bảng điểm chính thức.
- Đọc bài học Markdown đã lọc nội dung chủ động, tra từ vựng theo từ khóa và phát âm.
- Dashboard hiển thị nhiệm vụ hôm nay, giai đoạn học, chuỗi ngày học, thẻ/câu sai đến hạn của kỳ thi hiện tại, điểm yếu và ước tính đầu vào. Có biểu đồ thời gian, độ chính xác, tốc độ tự luyện; thống kê nguyên nhân sai kèm cách luyện khắc phục, lỗi viết/nói và lỗi đối chiếu transcript.
- SRS hai chiều Anh–Việt, Việt–Anh cho từ trong kho và cụm tự thêm có nghĩa/ngữ cảnh; dùng SM-2, chống nộp lặp phiên ôn. Tự gợi ý cặp paraphrase đã biên soạn khi tìm thấy trong câu hỏi và bằng chứng; người học xác nhận ngữ cảnh trước khi lưu. Sổ lỗi cho ôn lại sau 1 ngày, thêm 3 ngày, thêm 7 ngày; sai lại bắt đầu vòng mới. Ngày hẹn dùng múi giờ máy chủ.
- Đọc/nghe mở rộng theo level, không chấm điểm; tra từ trong bài tự thêm từ có trong kho vào SRS. Skimming 60 giây, scanning 30 giây; lưu thời gian có giới hạn từ đồng hồ server và WPM ước tính, không cộng lại khi gửi trùng phiên.
- Thi thử mini/full và chẩn đoán Nghe/Đọc: đồng hồ server, lưu nháp tuần tự, tự nộp khi hết giờ. Lịch sử lưu theo tài khoản, phân trang/lọc kỳ thi; mở lại trên trình duyệt khác ngay cả khi localStorage trống. Vẫn hỗ trợ nhập mã bài. Nếu lưu nháp lỗi, giữ trang mở để thử lại; giao diện chặn chuyển mục cho đến khi lưu được.
- Viết: học bài mẫu theo đoạn và khung thể loại, chuyển khung thành dàn ý rồi viết độc lập; đồng hồ, đếm từ, checklist, phản hồi offline tập trung tối đa 3 nhóm lỗi và chuỗi bản sửa có so sánh. Chế độ chẩn đoán không hiện nút học mẫu trước nộp.
- Nói: đồng hồ chuẩn bị, ghi âm/nghe lại/tải về, transcript chỉnh sửa được, ghi chú tự nghe, thời lượng, WPM và từ đệm; giới hạn ghi 120/90/60 giây để lặp chủ đề. Nộp từng lượt thành bản sửa và xem biểu đồ cùng chủ đề. Có bài phát âm chung cho cả hai kỳ thi; bài này không cập nhật điểm chẩn đoán.
- Sau luyện Nghe có transcript tô sáng theo câu, chép chính tả với so khớp từng từ và ghi âm shadowing ở tốc độ 0.8×/1.0×/1.1×; bao gồm lựa chọn nghe của Part 1/2. Sau nộp bài có biểu mẫu tự ghi nguyên nhân sai.
- Chẩn đoán bốn kỹ năng: Nghe/Đọc riêng có 30 phút mỗi kỹ năng; bản kết hợp là sàng lọc ngắn chung 30 phút. Làm thêm một bài Viết và Nói với tùy chọn cập nhật đầu vào. Khoảng điểm Viết/Nói chỉ dựa trên văn bản, không đo phát âm và không quy đổi sang TOEIC S/W chính thức.
- AI tùy chọn: backend tự đọc thông tin xác thực từ môi trường SDK; không đưa key vào browser. Nút **Gửi bài & chấm AI (có phí)** chỉ hiện khi dịch vụ bật. Chỉ bấm nút này mới gửi bài tới API; lời gọi lỗi vẫn tính một lượt hạn mức.

Đề full Nghe + Đọc khóa từng phần theo thời hạn server, kể cả sau tải lại: TOEIC Nghe 45 phút rồi Đọc 75 phút; IELTS Nghe 40 phút rồi Đọc 60 phút. Nháp gửi muộn không ghi đè phần đã khóa. Bài mini/chẩn đoán dùng tổng thời gian; đề thiếu nội dung trả lỗi thay vì cắt một item.

Kho hiện có **221 item Nghe/Đọc, 145 task Viết/Nói, 750 từ và 40 bài học**, gồm 30 bài đọc/nghe mở rộng và 30 bài phát âm chung. Đã đủ nội dung để ghép đề TOEIC full và hai bộ IELTS L/R. Có 19 ảnh: 12 tranh gốc dùng cho Part 1 và các nhiệm vụ mô tả tranh, 7 biểu đồ/bản đồ IELTS Task 1 dựng theo dữ liệu. Xem [nguồn ảnh và cách dựng lại](content/assets/README.md). Số lượng và validator không thay thế thẩm định chuyên môn về độ khó hoặc chất lượng đề.

Mục **Tài liệu web** có **59 liên kết từ 24 website**, gồm 6 PDF chính thức. Có bộ lọc kỳ thi, nguồn, kỹ năng và từ khóa; mỗi mục ghi điều kiện truy cập, ngày kiểm tra và quyền sử dụng. Xem [MATERIALS.md](MATERIALS.md) hoặc [metadata JSON](content/resources/websites.json). Tài liệu bên ngoài được mở tại nguồn, không nhập vào ngân hàng đề tự soạn. Kiểm tra lại bằng `node scripts/resources_catalog.cjs --check-links` khi cần.

Mục **Khóa từ vựng** tích hợp EnglishMoMo: **26 khóa, 1.062 bài, 9.790 mục từ và 3.251 ảnh local**. Có học nhóm 5 từ, nghe/chọn/gõ, hỏi lại từ sai, FSRS-6, sổ tay và bảng xếp hạng; số từ đến hạn xuất hiện ở Tổng quan. Chạy độc lập project cũ. Xem [báo cáo chuyển và vị trí backup riêng](ENGLISHMOMO_MIGRATION.md).

Mở **Trải nghiệm học** để hiện/ẩn nhân vật đồng hành Pip, bật nhạc nền/hiệu ứng, chỉnh âm lượng và giảm chuyển động. Âm thanh mặc định tắt; tùy chọn lưu theo tài khoản trên thiết bị. Âm nền/hiệu ứng tự nhường cho TTS, ghi âm, nghe lại, thi thử và tab đang ẩn. Chế độ thi ẩn nhân vật; hiệu ứng vẫn có phản hồi bằng chữ khi tắt âm/chuyển động. Pip dùng SVG riêng, âm thanh sinh local bằng Web Audio API, không tải media từ ngoài; xem [provenance](content/assets/README.md).

Transcript sau luyện Nghe đánh dấu câu khớp bằng chứng/đáp án và cụm trùng phương án nhiễu, kèm số câu; các nhãn được giữ khi tô câu đang phát. Đây là đối chiếu cụm văn bản với dữ liệu lời giải, không suy luận mọi bẫy/paraphrase tự do.

Ứng dụng hiện dành cho chạy local. Bản ghi âm, dàn ý riêng và bài Viết/Nói chưa nộp chỉ giữ trong phiên trang: tải bản ghi và nộp bài trước khi rời mục. Nhận dạng giọng nói là lựa chọn riêng, mặc định tắt; trình duyệt có thể gửi âm thanh đến dịch vụ nhận dạng của nó. Có thể tự nhập transcript mà không bật nhận dạng. Audio TTS cấp một lượt trong thi thử; ưu tiên Supertonic-3 local, thiếu model thì dùng giọng trình duyệt. Không bảo đảm nghe lại sau khi đóng trang. Chưa kiểm chứng micro, âm thanh TTS và nhận dạng giọng nói trên thiết bị thật; không có audio thu sẵn. So khớp transcript không đo âm vị, trọng âm, ngữ điệu hay khoảng dừng thực tế.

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

`frontend.browser.cjs` có 10 kịch bản dùng HTTP fixture và micro/TTS giả lập. Kiểm tra server Rust + SQLite thật và browser nối server thật cần **Node.js 24+**, binary đã build, cùng module/browser ở trên:

```powershell
cargo build
node --test tests/server.integration.cjs
node --test tests/newfeatures.browser.cjs
node --test tests/assets.test.cjs tests/resources.test.cjs
node --test tests/courses.integration.cjs tests/courses.browser.cjs
node --test tests/experience.test.cjs tests/experience.browser.cjs
node --test tests/topics.integration.cjs tests/topics.browser.cjs
node --test tests/grammar.integration.cjs tests/grammar.browser.cjs
# Kiểm model đã cài thực tế (có tạo audio, không cần loa/micro):
$env:RUN_LOCAL_TTS='1'
node --test tests/speech.integration.cjs tests/speech.browser.cjs
```

Harness sao chép binary sang thư mục tạm, dùng database riêng, cổng localhost ngẫu nhiên và xóa dữ liệu test khi kết thúc; không dùng database của người học. Có thể đặt `EXAM_ENGLISH_BINARY` để chọn binary, `EXAM_ENGLISH_SCREENSHOT_DIR` để lưu screenshot. 16 test HTTP/SQLite bao gồm migration 002→013, auth/ownership, SRS, evidence, ngày ôn local, phiên học, bản sửa, mini/full, ảnh và tài liệu web. 7 kịch bản Chromium nối backend thật kiểm tra các vòng học, khóa phần thi, ảnh/biểu đồ và lọc nguồn tài liệu. Bộ course bổ sung 7 test tích hợp và 2 kịch bản browser cho chuyển dữ liệu, FSRS, quiz, Unicode và CSS desktop/mobile. Không suite nào gọi AI tính phí hoặc xác minh âm thanh/micro vật lý.

Mốc 2026-12-22: build, formatter, Clippy `-D warnings`, **40 Rust test và lần chạy tổng 89/89 ca Node/Chromium pass**, 0 fail/skip. Bộ topics thêm 7 test tích hợp và 4 browser test cho taxonomy/coverage, tìm có-không dấu/keywords, shared SRS/ownership, bài nền tảng không tạo điểm thi và history khôi phục khi localStorage trống. Bộ experience kiểm cả Web Audio offline sinh tín hiệu thật và im lặng khi ưu tiên ghi âm. Validator: 51 JSON, 0 lỗi/cảnh báo. 40/40 liên kết tài liệu đã kiểm truy cập. EnglishMoMo được đối chiếu nguồn, SQLite và checksum ảnh; FSRS khớp bản cũ khi tắt fuzz. Writing xếp đúng 21 cặp mẫu theo chỉ số liên tục; không bảo đảm độ chính xác của giám khảo. Evidence/hash: `local/verification/plan-audit.json`; log tổng: `local/all-tests-tts-grammar.log`. Kiểm loa/micro/nhận dạng trên thiết bị thật **để sau theo yêu cầu người dùng**, chưa xác minh.

Kho hiện tại: 541 item/1.122 câu và 465 task (gồm 320 item + 320 task nền tảng mới); 750 từ luyện thi, 40 bài chiến lược, 40 liên kết web. EnglishMoMo giữ nguyên 26 khóa/1.062 bài/9.790 entry; kho tự soạn thêm 1 khóa/192 bài/1.120 entry. Mỗi gói chủ đề có 10 từ nền dùng chung trong lĩnh vực + 5 cụm riêng, một số gói có tài liệu gốc bổ trợ. Gói ngắn level 2–3 dùng chung hai kỳ thi, không vào đề thi thử, không tạo band/điểm thi hoặc cập nhật chẩn đoán.

## Nguồn dữ liệu tiếng Trung

Từ vựng HSK1-3 (1.000 từ) và bảng chữ nằm ở `content/zh/vocab` và `content/zh/hanzi`; chỉ dùng nội bộ. Pipeline: `scripts/zh/extract_sources.cjs` (đọc `local/zh-sources/`, kiểm sha256 trong `scripts/zh/sources.json`) rồi `scripts/zh/build_lexicon.cjs`; thêm `--check` để kiểm sinh lại khớp byte, chạy được khi offline.

- [harukicoder/hsk30](https://github.com/harukicoder/hsk30): bảng từ/chữ theo đại cương HSK 2025, quyết định cấp `zh.hsk`. MIT, © 2026 Alvaro Serrano. Bản gốc của CTI/CLEC không có giấy phép mở.
- [ivankra/hsk30](https://github.com/ivankra/hsk30): pinyin, phồn thể, cấp GF0025-2021 và bảng phồn→giản `src/zh/t2s.tsv`. MIT, © Ivan Krasilnikov, Shawky, Pleco Inc.
- [Unihan](https://www.unicode.org/charts/unihan.html) (Unicode License v3, © 1991-2026 Unicode, Inc.): số nét, bộ thủ, cách đọc dùng để đối chiếu pinyin.
- Nghĩa Việt, Hán Việt, từ loại, câu ví dụ, tên 214 bộ thủ và cách chia bài do dự án tự soạn. Không đóng gói CC-CEDICT. Mục `status: draft` là chưa được người rà soát.
- [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) (Shaunak Kishore), `graphics.txt` ghim commit bddc96d: thứ tự nét cho phần Tập viết, `content/zh/strokes/hanzi.json`. Dữ liệu bắt nguồn từ phông Arphic PL KaitiM GB / UKai, phân phối theo Arphic Public License (bản đầy đủ: `content/zh/strokes/ARPHICPL.TXT`). Sinh bằng `node scripts/zh/build_strokes.cjs` (nguồn ghim sha256 trong `scripts/zh/strokes_sources.json`, `--fetch --pin` để tải, `--check` để kiểm); bộ chữ lấy từ bảng chữ và từ vựng trong `content/zh/`, nên thêm cấp HSK chỉ cần chạy lại.

## Nguồn dữ liệu tiếng Nhật

Từ vựng JLPT N5-N4 (1.317 từ) và kanji (725 chữ) nằm ở `content/ja/vocab` và `content/ja/kanji`; chỉ dùng nội bộ. Pipeline: `scripts/ja/extract_sources.cjs` (đọc `local/ja-sources/`, kiểm sha256 trong `scripts/ja/sources.json`) rồi `scripts/ja/build_lexicon.cjs`; thêm `--check` để kiểm sinh lại khớp byte, chạy được khi offline.

- [Jonathan Waller, JLPT N5-N1 lists](https://www.tanos.co.uk/jlpt/) (CC BY): danh sách từ/kanji và cấp N, lấy qua bản chép [Bluskyo/JLPT_Vocabulary](https://github.com/Bluskyo/JLPT_Vocabulary) ghim commit 4358f93 (mã MIT). JLPT N5-N1 vocabulary and kanji lists by Jonathan Waller (tanos.co.uk), CC BY. Không phải danh sách chính thức của JLPT.
- [Unihan](https://www.unicode.org/charts/unihan.html) (Unicode License v3, © 1991-2026 Unicode, Inc.): số nét, bộ thủ, cờ Jōyō, cách đọc on/kun để đối chiếu.
- [KanjiVG](https://kanjivg.tagaini.net) (© 2009-2013 Ulrich Apel, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)), bản r20260714: thứ tự nét kana và kanji cho phần Tập viết, `content/ja/strokes/{kana,kanji}.json`. Đã đổi đường tâm sang hộp 1024 và tô dày thành viền nét; hai file này là bản phái sinh nên **giữ giấy phép CC BY-SA 3.0**. Sinh bằng `node scripts/ja/build_strokes.cjs` (nguồn ghim sha256 trong `scripts/ja/strokes_sources.json`, `--fetch --pin` để tải, `--check` để kiểm); bộ kanji lấy từ bảng kanji và từ vựng trong `content/ja/`.
- Nghĩa Việt, Hán Việt, từ loại, câu ví dụ có furigana, tên bộ thủ và cách chia bài do dự án tự soạn. Không đóng gói JMdict, KANJIDIC2; dữ liệu CC BY-SA chỉ có ở `content/ja/strokes/` (KanjiVG). N5 và kanji là `reviewed` sau khi tự đọc lại; N4 còn `draft`; furigana chưa có người Nhật bản ngữ rà.

<!-- attribution:start -->
## Ghi công nguồn dữ liệu

Sinh bằng `node scripts/import/attribution.cjs` từ `content/sources.json`; không sửa tay. Cột cuối là số file trong `content/` đang dùng nguồn (`–`: chưa khai báo qua trường `src`).

| Nguồn | Giấy phép | Ghi công | File |
| --- | --- | --- | --- |
| `cc-cedict` | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | CC-CEDICT, MDBG (https://www.mdbg.net/chinese/dictionary?page=cc-cedict), CC BY-SA 4.0 | – |
| `cvdict` | [CC-BY-SA-4.0](https://github.com/ph0ngp/CVDICT#license) | CVDICT, Phong Phan (https://github.com/ph0ngp/CVDICT), CC BY-SA 4.0; dịch từ CC-CEDICT (MDBG) | 1 |
| `hsk30-ivankra` | [MIT](https://github.com/ivankra/hsk30/blob/master/LICENSE) | ivankra/hsk30 (c) Ivan Krasilnikov, Shawky, Pleco Inc., MIT | 2 |
| `hsk30-haruki` | [MIT](https://github.com/harukicoder/hsk30/blob/main/LICENSE) | harukicoder/hsk30 (c) 2026 Alvaro Serrano, MIT | 2 |
| `makemeahanzi` | [LGPL-3.0-or-later AND Arphic-1999](https://github.com/skishore/makemeahanzi/blob/master/COPYING) | Make Me a Hanzi, Shaunak Kishore: dictionary.txt LGPL-3.0+ (từ Unihan, CJKlib); graphics.txt Arphic Public License (từ font Arphic PL KaitiM GB, UKai) | 1 |
| `tatoeba-cmn` | [CC-BY-2.0-FR](https://tatoeba.org/en/terms_of_use) | Tatoeba (https://tatoeba.org), CC BY 2.0 FR; audio theo giấy phép từng file trong *_sentences_with_audio.tsv | 1 |
| `jmdict-e` | [CC-BY-SA-4.0](https://www.edrdg.org/edrdg/licence.html) | JMdict, Electronic Dictionary Research and Development Group (https://www.edrdg.org), CC BY-SA 4.0 | 1 |
| `kanjidic2` | [CC-BY-SA-4.0](https://www.edrdg.org/edrdg/licence.html) | KANJIDIC2, Electronic Dictionary Research and Development Group (https://www.edrdg.org), CC BY-SA 4.0 | 2 |
| `kanjivg` | [CC-BY-SA-3.0](https://github.com/KanjiVG/kanjivg/blob/master/COPYING) | KanjiVG, Ulrich Apel và cộng tác viên (https://kanjivg.tagaini.net), CC BY-SA 3.0 | 2 |
| `jlpt-tanos` | [CC-BY](https://www.tanos.co.uk/jlpt/) | Jonathan Waller, tanos.co.uk/jlpt (Creative Commons BY), bản chép Bluskyo/JLPT_Vocabulary commit 4358f93 (mã MIT) | 2 |
| `tatoeba-jpn` | [CC-BY-2.0-FR](https://tatoeba.org/en/terms_of_use) | Tatoeba (https://tatoeba.org), CC BY 2.0 FR; audio theo giấy phép từng file trong *_sentences_with_audio.tsv | 1 |
| `krdict` | [CC-BY-SA-2.0-KR](https://krdict.korean.go.kr/kor/kboardPolicy/copyRightTermsInfo) | 한국어기초사전, 국립국어원 (National Institute of Korean Language), CC BY-SA 2.0 KR; bản XML đầy đủ chép lại bởi spellcheck-ko/korean-dict-nikl commit 42c0d01 | 3 |
| `libhangul-hanja` | [BSD-3-Clause](https://github.com/libhangul/libhangul/blob/main/data/hanja/hanja.txt) | libhangul hanja.txt, Copyright (c) 2005,2006 Choe Hwanjin, BSD-3-Clause | 1 |
| `tatoeba-kor` | [CC-BY-2.0-FR](https://tatoeba.org/en/terms_of_use) | Tatoeba (https://tatoeba.org), CC BY 2.0 FR | 2 |
| `ngsl` | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Browne, C., Culligan, B., & Phillips, J. The New General Service List (https://www.newgeneralservicelist.com), CC BY-SA 4.0 | 1 |
| `nawl` | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Browne, C., Culligan, B., & Phillips, J. The New Academic Word List (https://www.newgeneralservicelist.com), CC BY-SA 4.0 | – |
| `tsl` | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Browne, C., & Culligan, B. The TOEIC Service List (https://www.newgeneralservicelist.com), CC BY-SA 4.0 | 1 |
| `bsl` | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Browne, C., & Culligan, B. The Business Service List (https://www.newgeneralservicelist.com), CC BY-SA 4.0 | 1 |
| `tatoeba-eng` | [CC-BY-2.0-FR](https://tatoeba.org/en/terms_of_use) | Tatoeba (https://tatoeba.org), CC BY 2.0 FR; audio theo giấy phép từng file trong *_sentences_with_audio.tsv | 3 |
| `unihan` | [Unicode-3.0](https://www.unicode.org/license.txt) | Unihan Database, (c) 1991-2026 Unicode, Inc., Unicode License v3 | 4 |
| `tatoeba-vie` | [CC-BY-2.0-FR](https://tatoeba.org/en/terms_of_use) | Tatoeba (https://tatoeba.org), CC BY 2.0 FR | 7 |
| `kaikki-viwiktionary` | [CC-BY-SA-4.0 AND GFDL-1.3-or-later](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use) | Wiktionary tiếng Việt (https://vi.wiktionary.org), CC BY-SA 4.0 / GFDL; trích xuất: Tatu Ylonen, Wiktextract (LREC 2022), kaikki.org | 6 |

Các file sau chứa dữ liệu chia sẻ tương tự, được phát hành theo giấy phép ghi bên cạnh (đã chỉnh sửa so với bản gốc):

- `content/ja/kanji/kanji_n3.json`: CC BY-SA 4.0 (kanjidic2)
- `content/ja/strokes/kana.json`: CC BY-SA 3.0 (kanjivg)
- `content/ja/strokes/kanji.json`: CC BY-SA 3.0 (kanjivg)
- `content/ja/vocab/n3.json`: CC BY-SA 4.0 (jmdict-e, kaikki-viwiktionary)
- `content/ko/hanja/hanja.json`: CC BY-SA 4.0 (kaikki-viwiktionary, krdict)
- `content/ko/vocab/topik1.json`: CC BY-SA 4.0 (krdict)
- `content/ko/vocab/topik2.json`: CC BY-SA 4.0 (kaikki-viwiktionary, krdict)
- `content/wordlists/bsl.json`: CC BY-SA 4.0 (bsl, kaikki-viwiktionary)
- `content/wordlists/ngsl.json`: CC BY-SA 4.0 (kaikki-viwiktionary, ngsl)
- `content/wordlists/tsl.json`: CC BY-SA 4.0 (kaikki-viwiktionary, tsl)
- `content/zh/hanzi/chars_hsk4.json`: CC BY-SA 4.0 (kanjidic2)
- `content/zh/vocab/hsk4.json`: CC BY-SA 4.0 (cvdict)
<!-- attribution:end -->

## Nguồn dữ liệu tiếng Hàn

Từ vựng TOPIK cấp 1-2 (2.501 từ) và chữ Hán nằm ở `content/ko/vocab` và `content/ko/hanja`. Pipeline: `scripts/ko/extract_sources.cjs` (đọc `local/sources/` do `scripts/collect` tải, kiểm sha256 trong `local/sources/manifest.json`, không tự tải), rồi `build_lexicon.cjs`, `build_hanja.cjs`, `coverage.cjs`; thêm `--check` để kiểm sinh lại khớp byte, chạy offline khi đã có `local/sources`. Ghi công và độ phủ theo trường: `content/ko/attribution.json`, `content/ko/coverage.json`.

- [한국어기초사전 (krdict)](https://krdict.korean.go.kr/), 국립국어원, [CC BY-SA 2.0 KR](https://creativecommons.org/licenses/by-sa/2.0/kr/), bản XML chép bởi spellcheck-ko/korean-dict-nikl commit 42c0d01: từ, 품사, phát âm, chữ Hán, nghĩa Việt, câu ví dụ, phân loại nghĩa. `content/ko/vocab` và `content/ko/hanja` là bản phái sinh nên **giữ giấy phép CC BY-SA 2.0 KR**.
- [libhangul](https://github.com/libhangul/libhangul) `hanja.txt` (BSD-3-Clause, Copyright (c) 2005,2006 Choe Hwanjin): âm Hàn và 훈 của chữ Hán.
- [Unihan](https://www.unicode.org/charts/unihan.html) (Unicode License v3, © 1991-2026 Unicode, Inc.): âm Hàn, âm Việt, biến thể.
- [Tatoeba](https://tatoeba.org) (CC BY 2.0 FR): một số câu ví dụ có bản dịch Việt.
- [Wiktionary tiếng Việt](https://vi.wiktionary.org) qua kaikki.org (CC BY-SA 4.0 / GFDL): một số âm Hán Việt.
- Cấp 1/2 là tạm tính (krdict chỉ ghi 초급; cấp 1 = 735 từ gặp nhiều nhất trong câu ví dụ), chưa đối chiếu danh sách NIKL 2017. Một phần Hán Việt do AI soạn (`src: "ai"`). Mọi từ đang `status: draft` vì chưa có người rà (`scripts/ko/authoring/review.tsv`).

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
| POST | `/api/practice/{id}/submit` | `{answers:{q1:"A",q2:"text"},evidence?:{q1:"câu trích dẫn"}}`; bắt buộc evidence cho câu Đọc có bằng chứng, trừ Part 5; câu thiếu đáp án tính sai |
| GET | `/api/progress` | Tổng số bài/câu, câu đúng, 20 bài gần nhất |
| GET | `/api/lessons?exam=toeic` | Bài học |
| GET | `/api/vocab?exam=toeic&offset=0&q=office` | 30 từ/trang, `q` tùy chọn |
| GET | `/api/assets/{filename}` | Ảnh PNG/JPEG/WebP trong `content/assets`, cần session |

API dashboard, lộ trình, SRS, ôn lỗi, thi thử, chấm Viết/Nói và AI: xem [BACKEND_API.md](BACKEND_API.md).

JSON nhập trong `content/` có root object với ít nhất một mảng `items`, `tasks`, `words`, `lessons`. Trường kiểu mảng cần là `[]` khi rỗng, không dùng `null`. Không sao chép đề có bản quyền; chỉ thêm tài liệu bạn có quyền sử dụng.
