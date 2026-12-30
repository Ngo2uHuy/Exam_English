# Thu thập Tooich cho bản cài riêng

`tooich.cjs` tải JSON qua các API GET mà tài khoản được phép đọc, lưu cache có SHA-256 và kiểm đủ trang/số từ trước khi nhập. Chạy lại dùng cache để tiếp tục. HTTP 401 dừng khi không thể gia hạn phiên; 403/404 ghi vào danh sách bị chặn, không tìm cách vượt quyền. 429/5xx có retry hữu hạn. Không gửi bài làm, chat, thanh toán hoặc thay đổi tài khoản.

```powershell
# Khảo sát các JS frontend công khai, lưu danh sách route ứng viên và đối chiếu capture.
node scripts/collect/tooich.cjs --discover --api-file 'D:\Project\Drag_API\output\common-tooich.com-142debd9f3f3\apis.json'
# Dùng JS đã tải, không truy cập mạng:
node scripts/collect/tooich.cjs --discover --offline
# Tải metadata công khai: toàn bộ catalog/path, catalog đề, chủ điểm ngữ pháp và video.
node scripts/collect/tooich.cjs --metadata
# Thu thập tài liệu ngữ pháp và bộ luyện công khai, nhập vào phần bài đọc/game hiện có:
node scripts/collect/tooich-documents.cjs --import

# Nhập Markdown blog công khai từ module frontend đã lưu; không chạy JS tải về.
node scripts/collect/tooich-blog.cjs --import
node scripts/collect/tooich-blog.cjs --audit
# Terminal riêng: tải ảnh học tập + giọng đọc đã có sẵn; theo dõi raw mới đến khi lượt vocab kết thúc.
node scripts/collect/tooich-media.cjs --watch
# Gắn lại media sau một lần import/resume khác (không tải lại):
node scripts/collect/tooich-media.cjs --bind

# Lấy từ request của chính phiên đăng nhập trong DevTools; không ghi vào file source.
$env:TOOICH_COOKIE = '<cookie của phiên đang đăng nhập>'
$env:TOOICH_DEVICE_ID = '<X-Tooich-Device-Id của cùng phiên; cần khi gia hạn>'
node scripts/collect/tooich.cjs --all --import

# Nhập phần đã đọc được từ cache, không gọi mạng; gắn nhãn rõ số bộ hiện có/tổng số bộ.
node scripts/collect/tooich.cjs --import-available
# Hoặc giới hạn:
node scripts/collect/tooich.cjs --paths ets-2018 --import
node scripts/collect/tooich.cjs --category 'TOEIC,IELTS' --import
Remove-Item Env:TOOICH_COOKIE, Env:TOOICH_DEVICE_ID
```

Mặc định tối đa 2 lộ trình song song, request cách nhau ít nhất 500 ms trên toàn client. `--interval` tối thiểu 250 ms; `--workers` từ 1 đến 3. Nên dùng `--interval 1000` cho lượt tải lớn. Khi Tooich trả HTTP 429 hoặc `learningPaused`, collector lưu `pause.json`, chờ hết `Retry-After`/`retryAfterSeconds` trên toàn client và giảm nhịp; không coi tạm khóa học là thiếu quyền. Thời gian nghỉ được giữ qua lần chạy sau. `--refresh` tải lại JSON thay vì dùng cache; chỉ dùng khi cần cập nhật nguồn.

- `local/tooich/raw/`: JSON gốc theo request, URL, ngày tải và SHA-256; không lưu response đăng nhập hoặc cookie.
- `local/tooich/paths/<slug>.json`: bộ dữ liệu đầy đủ của lộ trình, gồm mọi trường gốc như notes, pattern, collocation, nghĩa Anh, URL ảnh; liên kết ID nội bộ với ID gốc.
- `local/tooich/run.json`: tiến độ lượt tải gần nhất, lộ trình đã xong, bộ bị chặn và lỗi khiến dừng. Raw cache giữ cả phần của lộ trình chưa xong.
- `local/tooich/metadata.json`: các API metadata đã kiểm tra và toàn bộ lộ trình công khai.
- `local/tooich/documents/`: HTML bài giảng gốc có SHA-256, manifest chương/module/bài và JSON bộ luyện được công bố trong module frontend. Chỉ đọc literal dữ liệu, không chạy JavaScript tải từ site. Parser dừng nếu cấu trúc frontend đổi.
- `local/tooich/media/`: journal tải media, manifest speech, ánh xạ lời giảng và thống kê/checksum. Ảnh học tập chỉ lấy từ API media Tooich/Wikimedia được xác minh; audio chỉ lấy MP3 có trong manifest giọng đọc của bài giảng. Không tải nhạc, video hay gọi TTS để lấp file thiếu. File ảnh có chữ ký PNG/JPEG/WebP/GIF hợp lệ; file giọng đọc có chữ ký MP3 và giới hạn 32 MB. Các URL trùng được dùng lại, file trùng nội dung dùng chung tên theo hash.

Hàng đợi media công khai có tối đa 4 lượt đồng thời, cách nhau ít nhất 250 ms; khi gặp 429 sẽ chờ đúng `Retry-After` và giảm nhịp. API nội dung học vẫn dùng nhịp riêng 1 request/giây. `--watch` rà thêm raw mới cả khi lượt vocab vừa kết thúc để không bỏ sót ảnh đến muộn; khi tải xong tự gắn media. Có thể dùng `--images-only` hoặc `--speech-only` để tiếp tục riêng một loại.
- `local/tooich/api-inventory.json`: mẫu API từ vựng, request thực tế đã tải, endpoint capture và route ứng viên từ JS. Capture có `:segment` không đủ để suy ra tên endpoint gốc. Route frontend có thể là trang, mảnh URL hoặc API chưa xác minh.

API bổ sung đã xác minh: `GET /api/vocab/offline/packs/set/{id}` trả JSON cả bộ, gồm `items`, phiên bản và thời hạn cache. Collector hiện dùng endpoint phân trang để giữ checkpoint từng trang; chưa chuyển sang tải gói offline. Không gọi API ghi analytics khi nhận cookie từ một cURL analytics.

API đọc bổ sung: `GET /api/blog/posts` hiện trả mảng rỗng; 13 bài blog được đóng gói trong module `blog-*.js` công khai. `tooich-blog.cjs` đọc literal Markdown và bảng string, không execute module, giữ slug/frontmatter/checksum và nguồn. Bài nhập trong `content/tooich-private/blog-documents.json`; các link tương đối được đổi về URL nguồn để không thành link hỏng trong app. Auditor kiểm module → Markdown archive → bài học, bao gồm đường dẫn và hash.

`GET /api/video-lessons/{id}` trả chi tiết và `subtitleTracks`; quyền đọc không tự chứng minh quyền tải. Bốn mẫu đọc giới hạn trả `displayAllowed=true`, `downloadAllowed=false`: không lưu nội dung phụ đề vào archive, chỉ giữ metadata quyền trong `local/tooich/video-rights-check.json`. Kết quả mẫu không chứng minh quyền của toàn bộ 1.708 mục. Không tải nhóm `us-uk-songs`, nhạc hoặc gọi API tạo bản dịch/AI để lấp phần thiếu.

Để kiểm toàn bộ catalog thay vì suy diễn từ mẫu:

```powershell
node scripts/collect/tooich-video-rights.cjs --limit 5
node scripts/collect/tooich-video-rights.cjs --all
node scripts/collect/tooich-video-rights.cjs --audit

# Sau khi audit traversalComplete=true: nhập riêng track được phép tải, không tạo audio/video.
node scripts/collect/tooich-video-import.cjs
node scripts/collect/tooich-video-import.cjs --audit
```

Collector video chỉ GET JSON công khai, không dùng cookie và không gọi video/audio. Tự bỏ nhóm bài hát và tiêu đề có dấu hiệu lyrics/song/karaoke/music video. Nhịp 1 request/giây, dùng chung pause/Retry-After/learningPaused của `Client`; 401 hoặc lỗi không rõ dừng và giữ checkpoint. `local/tooich/video/rights.json` lưu trạng thái từng ID, nguồn và checksum phản hồi; chạy lại bỏ qua mục đã kiểm. Chỉ các track có cả `displayAllowed=true` và `downloadAllowed=true` mới được lưu vào `video/lessons/`; track bị cấm chỉ giữ metadata quyền, không raw caption. Có thể lưu riêng track hợp lệ khi một bài có nhiều quyền khác nhau. Auditor kiểm hash/path, schema cue, quyền từng track và việc không có raw caption bị cấm. `traversalComplete` chỉ là đã duyệt catalog, không chứng minh đã thu thập nội dung bị cấm hoặc hoàn tất goal.

Schema v2 phân biệt visibility của lesson với visibility của video nguồn; quyền phụ đề theo flags từng track. Checkpoint v1 được migration để đọc lại riêng các mục visibility mơ hồ, không retry APP_REQUIRED/404. Không chạy worker thứ hai khi worker cũ còn sống. Bộ lọc gồm cả “Official Video”; archive do collector tự tạo nếu nhận diện là nhạc được gỡ trước import, có kiểm đúng ID/path/hash. Bản nhập `content/tooich-private/video-documents.json` giữ timestamp, ngôn ngữ và nguồn; nội dung khoa học được đưa vào bài đọc IELTS, không nhúng video, âm thanh hoặc gọi TTS.
- `content/tooich-private/<slug>.json`: khóa học dùng được với loader hiện có, mỗi bài tối đa 25 từ. Chỉ ghi khi toàn lộ trình đủ dữ liệu; không ghi đè khóa đầy đủ bằng bản tải thiếu. ID gồm ID bộ từ và ID mục, nên chạy lại không nhân đôi. Các mục cùng từ nhưng khác bộ vẫn giữ ngữ cảnh riêng.
- `content/tooich-private/grammar-documents.json`: bài đọc từ 40 tài liệu/480 slide và 11 bộ luyện/360 câu. Giữ lời giảng, ví dụ, câu hỏi, đáp án và giải thích; câu thiếu trường hoặc đáp án sai cấu trúc được cách ly trong báo cáo, không tự sửa. Tất cả ở trạng thái chưa rà soát. Các phần học này dùng lại game/lịch ôn của app, không triển khai lại UI Tooich.
- `content/assets/tooich-*`: ảnh minh họa đã tải, gitignored; thẻ dùng endpoint ảnh local hiện có. `content/tooich-private/audio/`: bản thu MP3, phục vụ qua `/api/assets/tooich-speech-*.mp3` có đăng nhập. `audio_clips` trong bài học chứa lời đọc và URL local; nút nghe phát theo thứ tự, Dừng/rời trang hủy phát, không gọi model/TTS.

Tooich chưa có giấy phép mở được xác nhận; `robots.txt` yêu cầu liên hệ hợp tác và chặn crawl API. Dữ liệu và media riêng được gitignore, có ghi nguồn Tooich và trạng thái `draft`; không được thêm vào sổ dữ liệu mở hoặc gán giấy phép mở. Collector dùng cấu trúc course tương thích hiện có, không gán `src` của nguồn mở cho dữ liệu Tooich. Chưa có người rà soát bản dịch/ảnh. `tooich-exams.cjs` chỉ mở phiên practice của tài khoản và đọc/điều hướng bằng `itemToken` server cấp; token không lưu vào archive. Không gọi `/answers` hoặc `/complete`, không tạo bài làm giả; không đổi client để đọc mục `APP_REQUIRED`. `tooich-exams-media.cjs` chỉ tải ảnh/giọng đọc được tham chiếu trong checkpoint đã audit, dùng chung rate/pause/auth của reader. Nội dung chưa có đáp án nguồn được giữ partial, không nhập thành đề chấm tự động. Phần sinh từ vựng nguồn mở bỏ qua thư mục riêng để kết quả không phụ thuộc dữ liệu cá nhân của máy.

`--import-available` giữ ID ổn định, ghi phạm vi thiếu vào `local/tooich/available-imports.json` và không ghi đè bản đầy đủ bằng bản thiếu. Ví dụ ETS 2027 hiện có 7/56 bộ; 49 bộ `APP_REQUIRED` vẫn chưa thu thập.

Kiểm nguồn sau import/bind: `node scripts/collect/tooich-audit.cjs`. Auditor kiểm raw → archive → dữ liệu app, literal tài liệu, URL nguồn, thứ tự bản thu, đường dẫn và SHA-256 media. Exit 0: đủ phạm vi được kiểm; exit 2: integrity đạt nhưng còn thiếu/bị chặn; exit 1: sai integrity. Đọc `local/tooich/audit.json` để phân biệt. Audit không coi metadata đề/video là nội dung đầy đủ. Không dùng auditor cũ trong `local/tooich/audit.cjs` vì chưa hiểu media binding.

Sau khi tải, chạy `exam_english.exe validate` rồi khởi động lại server để đọc khóa mới. Có thể kiểm tra riêng bằng `CONTENT_DIR=content/tooich-private`; không cần migration hoặc sửa DB.

Kiểm thử collector: `node --test tests/tooich.test.cjs tests/tooich-documents.test.cjs tests/tooich-media.test.cjs tests/tooich-blog.test.cjs tests/tooich-video-rights.test.cjs tests/tooich-audit.test.cjs`. Test API/Chromium: `tests/tooich-media.integration.cjs`, `tests/tooich-media.browser.cjs`; browser dùng `PLAYWRIGHT_MODULE`/`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` như README. Những test này không xác minh loa/micro/ASR vật lý; phần đó vẫn hoãn theo yêu cầu trước.

`tooich-exams-import.cjs` nhập nội dung câu hỏi/transcript đã lưu thành tài liệu nghe/đọc riêng, giữ nhãn một phần và không tạo đáp án. Chỉ bind media có checksum đã audit; bản nhập và runtime là hai trạng thái riêng. Chạy `node scripts/collect/tooich-exams-import.cjs`, sau đó `--audit` và validator trước khi đưa vào runtime.

## Runner đề thi có checkpoint

`node scripts/collect/resume-tooich-exams.cjs --dry-run` chỉ kiểm cấu hình pause, không yêu cầu secret và không gọi mạng. Để tải thật, cung cấp `TOOICH_COOKIE` và `TOOICH_DEVICE_ID` qua environment của process rồi chạy cùng lệnh bỏ `--dry-run`. Không ghi giá trị hai biến vào source, file lệnh hoặc log.

Runner dùng lock theo PID để chặn job trùng, chờ lại `pause.json` trước mọi luồng tải và ghi trạng thái vào `local/tooich/resume-status.json`. Device header dùng để refresh tài khoản tách khỏi identity practice reader đã lưu trong `exams/device.json`; không thay file identity khi đổi phiên đăng nhập. Khi reader xong, media watcher kết thúc sau lượt cuối; nếu một worker lỗi, runner hủy worker còn lại và giữ checkpoint.

Trước khi restart, kiểm tra process thật theo PID trong `resume-status.json`; file trạng thái hoặc lock riêng lẻ không chứng minh job còn sống. Nếu auth bị từ chối, dùng phiên mới được cấp và giữ nguyên archive nguồn cũ. Không retry APP_REQUIRED hoặc gửi answers/complete giả.

Resume phiên practice dùng hai response khác nhau: `GET /api/learning/toeic/sessions/{id}` trả summary để xác minh `id`, `testId`, quyền resume; `POST .../{id}/resume` với body `{}` trả item/capability hiện tại. Đây là luồng trong `toeic-session-api-CTVvkYy8.js` và `ToeicSessionPage-53zRYxpp.js`. Không coi summary là item, không lưu `itemToken` và không gọi answers/complete.
