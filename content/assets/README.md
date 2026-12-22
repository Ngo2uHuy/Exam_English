# Ảnh và biểu đồ

## Nhân vật và âm thanh trải nghiệm

Pip là nhân vật chim cầm sách bằng SVG tự thiết kế trong `static/experience.js`, ngày 2026-12-22. Các hình cơ bản, nét vẽ và biểu cảm được viết riêng cho English Path; không dùng hình nhân vật từ Mochidemy, Duolingo hoặc thư viện ảnh. SVG được nhúng trong giao diện, không tải từ ngoài. CSS trong `static/style.css` tạo trạng thái chào, suy nghĩ, khích lệ, đúng và hoàn thành; có hỗ trợ giảm chuyển động.

Âm nền và hiệu ứng được tự tổng hợp bằng Web Audio API trong cùng module, không dùng bản ghi hay giai điệu tải về: âm nền là vòng hợp âm sine F–Em–Dm–G, hiệu ứng là các chuỗi nốt triangle ngắn. Không có file nhạc/bản thu bên thứ ba và không cần CDN. Âm thanh mặc định tắt, chỉ khởi tạo sau tương tác; tạm dừng khi TTS, ghi âm, nghe lại, thi thử hoặc ẩn tab. Việc sinh tín hiệu được kiểm bằng `OfflineAudioContext`; kết quả này không chứng minh loa/micro vật lý.

## Ảnh nội dung

Ngoài ảnh đề tự soạn bên dưới, có 3.251 ảnh `momo-*` chuyển từ URL minh họa trong kho EnglishMoMo, không phải ảnh tự tạo. URL gốc, SHA-256 và quyền sử dụng được ghi ở [báo cáo migration](../../ENGLISHMOMO_MIGRATION.md) và `legacy/englishmomo/assets-manifest.json`. Một ảnh bìa đã 404 ở nguồn. Không xóa nhóm này khi dựng lại 19 ảnh đề thi.

12 ảnh `toeic-p1-*.png` được soạn mới bằng built-in `imagegen` ngày 2026-12-22. Không dùng ảnh đề thi ETS/Cambridge. Đã đối chiếu chủ thể, hành động và các phương án nhiễu của cả 12 câu Part 1.

[`scripts/assets_manifest.cjs`](../../scripts/assets_manifest.cjs) lưu brief mô tả từng cảnh và mapping cho 12 câu Part 1, 15 đề Writing picture và 8 đề Speaking picture. Brief là đặc tả tái tạo cảnh, không phải bản ghi nguyên văn lời gọi tạo ảnh. Bài mẫu, từ khóa và mô tả đã được đồng bộ với ảnh thực tế. Một ảnh được dùng lại với yêu cầu ngôn ngữ khác nhau.

7 ảnh `ielts-w1-001.png` đến `ielts-w1-007.png` là biểu đồ đường, thanh, hai biểu đồ tròn, bảng, biểu đồ kết hợp, quy trình và bản đồ. [`scripts/assets_charts.cjs`](../../scripts/assets_charts.cjs) dựng các hình bằng SVG/Chromium từ số liệu và mô tả của Task 1. Không dùng AI để suy diễn số liệu. Đã kiểm tra giá trị, đơn vị, nhãn, thứ tự quy trình và thay đổi trên bản đồ.

Các ảnh được phục vụ qua `/api/assets/{filename}` sau khi đăng nhập. Mô tả chữ của bài tranh bị ẩn trước khi làm; Task 1 giữ bảng dữ liệu để đối chiếu. Không có bản thu audio trong thư mục này; Listening dùng TTS.

Để dựng lại biểu đồ, dùng module Playwright phục vụ kiểm thử (không phải dependency ứng dụng):

```powershell
$env:PLAYWRIGHT_MODULE = '<đường dẫn tới playwright hoặc playwright-core>'
node scripts/assets_charts.cjs
node scripts/assets_manifest.cjs
cargo run -- validate
node --test tests/assets.test.cjs
```
