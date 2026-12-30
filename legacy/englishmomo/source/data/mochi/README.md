# Nội dung Mochidemy

`content.json` chỉ chứa các trường nội dung học đã trích xuất; không chứa token,
profile, leaderboard hoặc tiến độ tài khoản nguồn. `report.json` ghi số lượng và
phạm vi dữ liệu của lần nhập gần nhất. Ảnh được giữ dưới dạng URL nguồn, chưa tải
về máy; audio chưa được nhập vì ứng dụng hiện dùng speech synthesis.

```powershell
npm.cmd run import:mochi -- D:\Project\Drag_API\output\common-learn.mochidemy.com-73b8e368d60e\apis.json
npm.cmd run import:mochi -- D:\Project\Drag_API\output\common-learn.mochidemy.com-73b8e368d60e\apis.json --apply
```

Lệnh đầu trích xuất và tạo báo cáo, lệnh thứ hai ghi database trong transaction.
Importer tìm response trong thư mục `.captures/<site>` cùng project với `output`.
`apis.json` chỉ là catalog, không chứa từ vựng. Chỉ nhập dữ liệu trong các response
đã capture, không gọi lại API hoặc suy đoán nội dung của bài chưa thu thập.

ID nguồn được đặt namespace `mochi-` để nhập lại không tạo bản sao và không sửa
tiến độ `UserWord`. Khóa học mẫu hiện có được giữ nguyên. Từ không có liên kết bài
học hợp lệ nằm trong khóa “Từ vựng bổ sung”. Bài chưa có từ hiển thị trạng thái trống.
Không xóa nội dung đã nhập khi một phiên capture sau không còn chứa nội dung đó.
