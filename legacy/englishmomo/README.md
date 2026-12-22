# Bản lưu EnglishMoMo

Xem [báo cáo chuyển hệ thống](../../ENGLISHMOMO_MIGRATION.md).

- `source/`: bản gốc mã nguồn và dữ liệu xuất, kiểm theo `manifest.json`; không phải code đang chạy của ứng dụng.
- `catalog.json`: nội dung lấy trực tiếp từ DB, giữ nguyên mọi trường trước đổi URL ảnh thành file local.
- `assets-manifest.json`: URL ảnh gốc → file local, số byte, SHA-256 hoặc lỗi nguồn.
- `private/`: DB hiện tại, ba snapshot lịch sử, payload thu thập và manifest riêng. Có thông tin tài khoản; đã bị gitignore, không phục vụ qua HTTP. Giữ thư mục này trong bản sao lưu cục bộ khi bỏ project cũ.

Không cần project cũ để chạy Exam_English. `.env` và build/dependency caches không được lưu. Mã nguồn Next.js cần `npm ci`, Prisma generate và cấu hình môi trường mới nếu muốn khôi phục riêng về sau.
