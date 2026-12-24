# Kế hoạch tăng hiệu quả học (EFFECTIVENESS_PLAN)

> Lập ngày 2026-12-24 · Trạng thái: **đề xuất, chưa triển khai** · Người lập: agent kiến trúc (chỉ đọc code, không sửa file nào khác).
> Nhãn bằng chứng: **[NC]** có nghiên cứu · **[SL]** đọc/đo trên repo · **[GĐ]** giả định, phải đo lại. Độ tin cậy: ✅ chắc · ◐ khá · ❓ thấp.
> `file:line` đo lúc viết. Nhiều file đang được agent khác sửa; lệch dòng thì tìm theo tên hàm.
> Đọc cùng: `PLAN.md` (phương pháp), `KOREAN_PLAN.md` §7 và `LEVELS_PLAN.md` §6 (phân sở hữu file).

## 0. Tóm tắt

**"Tăng 1000%" được hiểu thế nào.** Chưa có nghiên cứu nào cho thấy phần mềm học làm kết quả tăng gấp 11 lần. Những can thiệp mạnh nhất từng được đo kỹ cũng chỉ đạt khoảng 0,5–0,8 độ lệch chuẩn:
- gia sư theo từng bước d≈0,76 (VanLehn 2011);
- luyện truy hồi g≈0,50–0,61 (Rowland 2014; Adesope 2017) [NC ✅].

Vì vậy kế hoạch này đo "hiệu quả" bằng ba đại lượng mà app tự tính được (mục 3):
1. **Điểm/giờ**: điểm dự đoán (đã hiệu chỉnh với thi thử) tăng bao nhiêu trên mỗi giờ học thật.
2. **Nhớ lâu**: tỷ lệ còn nhớ sau 7 và 30 ngày.
3. **Tuân thủ**: tỷ lệ số phút kế hoạch thực sự được học, và tỷ lệ hoàn thành phiên.

**Chẩn đoán gọn.** Nền phương pháp của app đã tốt (FSRS, adaptive, lộ trình 5 giai đoạn). Hiệu quả đang rơi ở bốn chỗ:
1. Điểm dự đoán gần như không đo năng lực (D1).
2. Lộ trình đánh dấu "xong" một ngày 45 phút chỉ sau khoảng 5 phút học (D2).
3. Học xong mỗi item lại phải điều hướng, và có 4 hàng ôn tách rời (D3).
4. Từ mới bị lấy từ sai khóa (D4).

Ba lỗi đầu khiến mọi cải tiến khác vừa không đo được, vừa không tới được người học.

**Mục tiêu trung thực**, so với baseline đo ở đợt E0:
- điểm/giờ tăng 50–100% [GĐ ◐];
- số phút kế hoạch được học thật tăng 2–3 lần, nếu E0 xác nhận người học dừng khi buổi báo "xong" [GĐ ❓];
- sai số dự đoán ≤ 40 điểm TOEIC hoặc ≤ 0,5 band IELTS;
- nhớ sau 30 ngày ≥ 85%;
- tới câu hỏi đầu tiên chỉ 1 chạm, p50 ≤ 1,5 s.

## 1. Chẩn đoán

### D1. Điểm dự đoán đo độ khó của bài được chọn, không đo năng lực [SL ✅]
- **Cơ chế gây lệch:**
  - Bài adaptive chọn câu sao cho xác suất đúng dự kiến nằm trong 0,70–0,85, tâm 0,78 (`api.rs:897–905`, trong `practice_start` :762).
  - Phần dự đoán lấy 60 câu gần nhất của mỗi kỹ năng (`reports.rs:688–715`), tính tỷ lệ đúng thô rồi quy đổi qua `scoring::estimate` (`reports.rs:728`), không xét độ khó câu.
  - Theo bảng TOEIC (`scoring.rs:19–63`), 78% đúng tương ứng L 405 + R 385 = **790**. Vậy ai làm adaptive đủ lâu cũng hội tụ về khoảng 790, chỉ lệch khi kho câu không đủ để nhắm. Trong kiểm tra thích ứng, tỷ lệ đúng thô không phải thước đo năng lực (Wainer 2000) [NC ✅].
- **Chỗ bị lan sai lệch:**
  - `compute_weights` (`roadmap.rs:242–270`), vì hàm này dùng khoảng cách tới mục tiêu;
  - độ chính xác tuần trong `weekly_json` (`reports.rs:1504`);
  - `confidence` (`reports.rs:838`), vốn chỉ xét cỡ mẫu.
- **Còn thiếu:** khoảng tin cậy và dự báo ngày đạt mục tiêu.
- **Câu bị lặp lại:**
  - Kho câu: TOEIC Nghe 90 item / 136 câu, Đọc 117 / 186. IELTS Nghe 8 / 80, Đọc 6 / 80. Trung vị chỉ 2–6 câu cho mỗi cặp (section, skill_tag).
  - Ở liều 35 phút, kho TOEIC thật hết sau khoảng 5–7 buổi mỗi kỹ năng, IELTS sau 2–4 buổi [SL ◐]. Từ đó câu cũ quay lại và điểm bị thổi lên.
  - Thi thử tiếng Anh rút từ chính thư viện luyện (`tests_api.rs:118`). Làm lại câu đã gặp làm điểm tăng mà năng lực không tăng (Hausknecht 2007) [NC ◐].

### D2. Liều học bị đóng sổ sớm [SL ✅]
- **Điều kiện "xong" quá thấp:**
  - Buổi luyện tính xong theo **số attempt** (`roadmap.rs:1883–1887`). Comment tại `auto_complete` (`:1985`) ghi: "one attempt completes one session".
  - Một attempt là 1 item, trung bình ≈ 1,5 câu (136/90 và 186/117), tức khoảng 1–3 phút, trong khi buổi được xếp 35 phút.
  - Thẻ từ chỉ cần ≥10 lượt ôn (`:1898–1905`). Ở tốc độ 5 thẻ/phút (`method.rs:180`) là khoảng 2 phút. Sổ lỗi chỉ cần ≥3 lượt (`:1962–1969`).
- **Giao diện báo "đã học đủ":** buổi đã xong thì nút "Bắt đầu" biến mất (`static/roadmap.js:111–120`, `:316`).
- **Cách chia ngày bỏ sót hoạt động:**
  - Mức mặc định 45 phút (`app.js:504`) chia thành từ vựng 10 + kỹ năng chính 35 + **buổi phụ 0** (`roadmap.rs:809–825`). Phần còn lại 35 phút nhỏ hơn 40 nên không tách được buổi phụ. Hệ quả: ôn lỗi và game ngữ pháp không được xếp lịch ở giai đoạn Nền tảng/Kỹ năng.
  - Dưới 30 phút: cứ ngày học thứ 3 thì chỉ ôn thẻ (`:805–808`), các ngày khác vocab = 0. Trong khi đó `main_skills` của TOEIC/IELTS không có "vocabulary" (`:130–131`), nên tiếng Anh **không bao giờ có buổi học từ mới**.
- **Mục tiêu tuần thưởng sai thứ:** `goal_progress` (`roadmap.rs:1089–1101`) chỉ đếm attempt đạt độ chính xác ≥70%, tức thưởng câu dễ thay vì thưởng khối lượng luyện.

Bảng 1. Phút mỗi ngày cho từng hoạt động, TOEIC, giai đoạn Nền tảng/Kỹ năng (`roadmap.rs:805–825`) [SL ✅ cho 25/45 phút, ◐ cho 60/90 phút]:

| Phút/ngày | Từ vựng | Kỹ năng chính | Buổi phụ (ôn lỗi, ngữ pháp…) |
|---|---|---|---|
| 25 | 0 (1/3 số ngày là ôn thẻ cả 25 phút) | 25 (ở 2/3 số ngày) | 0 |
| **45 (mặc định)** | 10 | 35 | **0** |
| 60 | 10 | 35 | 15 |
| 90 | 15 | 50 | 25 |

Bảng 2. Một ngày 45 phút được tính "xong" sau bao lâu:

| Khối | Phút kế hoạch | Điều kiện "xong" | Thời gian tối thiểu |
|---|---|---|---|
| Từ mới (hoặc ôn thẻ) | 10 | ≥5 từ mới (`:1924`) hoặc ≥10 lượt ôn | ~2–3 phút |
| Kỹ năng chính | 35 | 1 attempt | ~1–3 phút |
| **Tổng** | **45** | | **~4–6 phút (≈10% kế hoạch)** |

Hiện chưa có dữ liệu cho biết người học thực sự dừng ở đâu (xem D8), nên E0 phải đo trước khi chốt mức tác động.

### D3. Ma sát điều hướng và phân mảnh [SL ✅]
- **Nối bài:** trang kết quả bài luyện chỉ có nút "← Chọn phần khác" (`app.js:930`). Mỗi item tốn 2 chạm và 2 lần tải trang. Một khối 35 phút (~15–20 item) vì thế mất **khoảng 30–40 chạm điều hướng** nếu học đủ liều [SL ◐].
- **Số chạm tới câu hỏi đầu tiên:**
  - từ nút "Bắt đầu" của lộ trình: 1 chạm, vì `runAction` tạo attempt ngay (`app.js:456–461`). Đây là điểm tốt;
  - khi không có lộ trình: 3 chạm;
  - buổi ôn thẻ: từ 2 chạm trở lên, vì action `flashcards` không mang tham số (`roadmap.rs` `action` :314–359).
- **Bốn hàng ôn tách rời**, mỗi hàng một nút riêng trên `renderDashboard` (`app.js:523–547`): khóa từ FSRS, thẻ tự lưu SM-2 (`learning.rs:32`), sổ lỗi (`learning.rs:200`), lịch game ngữ pháp.
- **Heartbeat chỉ gửi `seconds`** (`timer.rs:30–31`), nên không biết thời gian dùng cho điều hướng hay cho học.

### D4. Từ vựng: sai khóa, trần thấp, thẻ dễ ảo [SL ✅]
- **Sai khóa:**
  - `runCourseAction` (`app.js:3492–3503`) lấy khóa **đầu tiên theo thứ tự thư viện** còn bài chưa học: "Từ vựng nền tảng" (20 từ) → "1000 TỪ CƠ BẢN" (911) → "IELTS khởi động" → "IELTS CƠ BẢN" (1.063) → …; NEW TOEIC (848 từ) đứng thứ 8.
  - Trong khi đó hạn mức từ mới (`vocab_quota`, `roadmap.rs:1472–1513`) đếm theo `method::recommended_courses` (`method.rs:202–210`); với TOEIC ≥600 chỉ có NEW TOEIC.
  - Hệ quả: người học TOEIC ≥600 phải qua hơn 2.000 từ cơ bản/IELTS trước khi gặp từ TOEIC, và hạn mức không bao giờ giảm.
- **Trần thấp:** `new_cap(phút) = phút·5/10` (`method.rs:184`), nên khối 10 phút cho 5 từ/ngày, tức khoảng 360 từ trong 12 tuần. Các khóa khuyến nghị cho TOEIC có 848–1.759 từ. Trần này hợp lý để giữ tải ôn, nhưng lộ trình không cảnh báo phần thiếu.
- **Thẻ dễ ảo:** phương án nhiễu lấy ngẫu nhiên trong cùng khóa (`courses.rs:861–906`), nên nhận diện quá dễ và FSRS ghi "Good" cho kiến thức còn yếu. Phương án nhiễu phải cạnh tranh thì việc làm trắc nghiệm mới tạo truy hồi có ích (Little 2012) [NC ◐].

### D5. Ôn lỗi thành học thuộc đáp án [SL ✅]
- `review_error` (`learning.rs:232–268`) hỏi lại **đúng câu cũ**, đúng 3 lần là coi như xong (`:256`, `:263`).
- Kết quả ôn lỗi không được ghi vào `answers` hay `mastery`, nên không biết kỹ năng có áp dụng được sang câu mới không.
- Muốn học từ lỗi cần phản hồi có giải thích và luyện trên câu khác (Butler, Godbole & Marsh 2013; Metcalfe 2017) [NC ✅].

### D6. Ít xen kẽ, bài học không có truy hồi [SL ✅]
- Mỗi ngày chỉ có một kỹ năng chính (`roadmap.rs:826`). Chế độ `mixed` chỉ xuất hiện ở nửa sau giai đoạn Kỹ năng (n%3==2) và ở giai đoạn Luyện đề/Tổng ôn (`:851–858`). Xen kẽ các dạng dễ nhầm có hiệu ứng g≈0,42 (Brunmair & Richter 2019; Nakata & Suzuki 2019) [NC ✅].
- 40 bài chiến lược chỉ để đọc (`renderLessons`, `app.js:1101–1116`), không có câu hỏi kiểm tra. Như vậy là bỏ qua kỹ thuật được xếp hiệu quả cao nhất (Dunlosky 2013) [NC ✅].

### D7. Không đo được nhịp làm bài [SL ✅]
- Cột `answers.time_ms` có từ migration 001 nhưng **không nơi nào ghi**: `api.rs:1042` và `tests_api.rs:1277` đều bỏ qua, grep `time_ms` trong `src/` không ra dòng nào.
- Hệ quả: không luyện được cách phân bổ thời gian, không phát hiện việc bỏ trống cuối giờ, không định liều theo số câu/phút của từng người.

### D8. Thiếu dữ liệu để biết cái gì hiệu quả [SL ✅]
- Chưa có bản ghi phiên học, thời gian theo trang, hay snapshot năng lực.
- `review_weeks` (`roadmap.rs:2166`) chỉ chỉnh trọng số theo khối lượng (+0,2 khi chậm, −0,1 khi đạt), không theo mức tiến bộ.

### D9. Động lực: chuỗi ngày cứng, thiếu phản hồi về năng lực [SL ✅]
- Chuỗi ngày đếm các ngày liên tiếp (`learning.rs:588–600`), lỡ 1 ngày là về 0. Trong khi đó bỏ lỡ một lần không làm hỏng việc hình thành thói quen (Lally 2010) [NC ◐].
- Phần thưởng ở `experience.js:432–458` (toast, confetti, combo ×3…×20) chỉ là lời khen và hiệu ứng, nên rủi ro overjustification thấp. Lời khen có lợi; phần thưởng vật chất có điều kiện mới gây hại (Deci, Koestner & Ryan 1999) [NC ✅].
- Điều còn thiếu là phản hồi "đã giỏi lên ở đâu" và tiến độ tới mục tiêu. Theo dõi tiến độ giúp đạt mục tiêu, d≈0,40 (Harkin 2016) [NC ✅].

### D10. AI dùng chung một hạn mức, chưa có gợi ý [SL ✅]
- `take_quota` (`ai.rs:126–134`) dùng chung một bộ đếm 20 lượt/ngày cho chấm Viết/Nói và YouTube. Model mặc định là `claude-opus-5-5`.
- Nếu gợi ý dùng chung bộ đếm này, người học sẽ hết lượt chấm bài.

### D11. Không dùng được trên điện thoại [SL ✅]
- Server chỉ bind `127.0.0.1` (`main.rs:182`), nên điện thoại không truy cập được dù đã có PWA/`sw.js`.
- Đây là ranh giới bảo mật, nên thuộc quyền quyết định của người dùng (mục 5).

## 2. Can thiệp xếp theo tác động × khả thi

Thang điểm 1–5:
- **T (tác động):** lên điểm/giờ, nhớ lâu hoặc tuân thủ.
- **K (khả thi):** công sức cần bỏ ra, cộng rủi ro đụng các đợt đang chạy.
- **Ưu tiên** = T×K.

| # | Can thiệp | T | K | Ưu tiên | Kết luận | Đợt |
|---|---|---|---|---|---|---|
| 1 | Vá rò rỉ liều + lấy từ đúng khóa (D2, D4) | 5 | 5 | 25 | Làm ngay | E1 |
| 2 | Dự đoán v2: θ Rasch, khoảng tin cậy, ngày đạt mục tiêu, loại câu lặp (D1) | 5 | 4 | 20 | Làm | E2 |
| 3 | "Học ngay" một chạm: nối bài, gộp hàng ôn (D3) | 5 | 4 | 20 | Làm | E3 |
| 4 | Thi thử giãn cách + chiến lược thời gian/đoán đáp án (D7) | 4 | 4 | 16 | Làm | E4 |
| 5 | Thói quen/động lực + báo cáo tuần chỉ rõ việc cần làm (D9) | 3 | 5 | 15 | Làm | E5 |
| 6 | Sửa lỗi có chủ đích: câu đồng dạng, độ tự tin, vi bài, bài chiến lược có câu hỏi (D5, D6) | 4 | 3 | 12 | Làm | E6 |
| 7 | Thẻ từ: phương án nhiễu cạnh tranh + sentence mining vào FSRS (D4) | 3 | 3 | 9 | Làm sau E1 | E7 |
| 8 | Gợi ý Socratic: thang soạn sẵn + AI có hạn mức riêng (D10) | 3 | 3 | 9 | Làm khi có quyết định model | E8 |
| 9 | PWA mobile offline-first (D11) | 4 | 2 | 8 | Chờ quyết định | E9 |
| 10 | Chấm phát âm (chỉ IELTS Speaking, TOEIC S&W) + nghe cặp tối thiểu | 2 | 3 | 6 | Làm nhỏ, opt-in | E10 |
| 11 | Hiệu chỉnh độ khó từng câu (Elo cho câu) | 2 | 3 | 6 | Khi có ≥4 tuần dữ liệu | E11 |
| — | IRT 2PL/3PL hiệu chỉnh offline | 2 | 1 | 2 | Không làm: quá ít người học | — |

### 2.1 Vá rò rỉ liều + lấy từ đúng khóa — E1
**Làm gì**
- **Tính "xong" theo liều.**
  - Buổi luyện xong khi số câu đã làm trong ngày ≥ phút kế hoạch × tốc độ, **hoặc** ≥80% số phút đã ở trang luyện. Tốc độ mặc định 1 câu/phút [GĐ]; sau E0 dùng trung vị `time_ms` của chính người học.
  - Ôn thẻ xong khi hết thẻ đến hạn, hoặc ≥ phút × 5 lượt.
  - Ôn lỗi xong khi hết lỗi đến hạn, hoặc ≥ phút × 2 câu [GĐ].
- **Luôn học tiếp được:** sau khi xong vẫn hiện nút "Học tiếp" (`rmSessionLine`); giữ nút "Đánh dấu xong" thủ công.
- **Chia lại ngày:**
  - 45 phút: từ vựng 10 + kỹ năng chính 25 + buổi phụ 10 (luân phiên ôn lỗi và ngữ pháp).
  - Dưới 30 phút: ngày nào cũng có 5 phút từ (học mới hoặc ôn), bỏ quy tắc "ngày thứ 3 chỉ ôn thẻ".
- **Đúng khóa từ:**
  - Action `new_words` mang theo `course_ids` lấy từ `method::recommended_courses`; `runCourseAction` duyệt danh sách này trước. Việc này cũng bỏ được vòng gọi API lần lượt từng khóa.
  - Lộ trình cảnh báo khi `new_cap` không theo kịp số từ còn thiếu.
- **Mục tiêu tuần** đếm số câu/phút; độ chính xác báo riêng.
- **Xen kẽ sớm hơn:** `mixed` xuất hiện từ đầu giai đoạn Kỹ năng, cứ 3 buổi có 1. Giai đoạn Nền tảng giữ học theo khối, vì lợi ích của xen kẽ phụ thuộc nền tảng đã có (Brunmair & Richter 2019) [NC ◐].

**Phương án tiêu chí liều**

| PA | Cách tính | Ưu | Nhược |
|---|---|---|---|
| 1 | Số câu | Đơn giản, không cần client | Người làm chậm phải học lâu hơn kế hoạch |
| 2 | Số phút ở trang luyện | Công bằng theo tốc độ | Phụ thuộc E0; có thể tính cả lúc treo máy (heartbeat đã có giới hạn) |
| 3 **(khuyến nghị)** | Đạt một trong hai là xong | Hợp cả hai kiểu người học | Phải giải thích hai ngưỡng trên UI |

**Tác dụng kỳ vọng**
- Phút học thật ≥80% phút kế hoạch (đo bằng M4).
- Ở mức 45 phút, ôn lỗi được xếp lịch ≥3 ngày/tuần.
- Người học TOEIC ≥600 học đúng 848 từ NEW TOEIC.
- Hiệu quả mỗi giờ không đổi, nhưng tổng lượng luyện tới ngày thi tăng [GĐ ◐]. Không nên kỳ vọng quá: khối lượng luyện chỉ giải thích khoảng 4% khác biệt kết quả trong giáo dục (Macnamara 2014) [NC ✅].

### 2.2 Dự đoán điểm v2 — E2
**Phương án**

| PA | Mô tả | Ưu | Nhược |
|---|---|---|---|
| A **(khuyến nghị, bước 1)** | Rasch: θ theo (kỳ thi, kỹ năng); độ khó b = level do người soạn gán, cùng thang với `mastery.rating`; ước lượng MAP có prior; có SE | Chạy được ngay với 1 người học; khớp công thức chọn bài hiện có | Lệch nếu level gán sai |
| B (bước 2, E11) | A + hiệu chỉnh độ khó từng câu kiểu Elo, co về level (Pelánek 2016; Klinkenberg 2011) | Sửa được level gán sai | Cần ≥4 tuần dữ liệu; ít người dùng nên phải co mạnh |
| C (không làm) | IRT 2PL/3PL hiệu chỉnh offline (Embretson & Reise 2000) | Chuẩn tâm trắc học | Cần hàng trăm lượt trả lời mỗi câu; app một máy không bao giờ đủ |

**Thuật toán PA A** (module mới `src/ability.rs`)
1. **Dữ liệu:** lấy `answers` theo (người học, kỳ thi, kỹ năng).
   - Bỏ lượt làm lại (cùng item và câu đã trả lời trước đó) và lượt có dùng gợi ý (E8).
   - Trọng số giảm một nửa sau mỗi 21 ngày [GĐ].
2. **Ước lượng:** θ = argmax Σ w·log P + log N(μ0, 1), với P = 1/(1+e^(b−θ)).
   - Sai số SE = 1/√(Σ w·P(1−P) + 1).
3. **Quy ra điểm (TCC):** tính số câu đúng kỳ vọng trên một đề chuẩn, rồi dùng bảng quy đổi sẵn có (`scoring::toeic_section`, bảng band IELTS).
   - Đề chuẩn có số câu mỗi phần đúng blueprint; phân bố level của mỗi phần lấy từ thư viện [GĐ ◐].
4. **Khoảng tin cậy 80%:** tính tại θ ± 1,28·SE, cộng thêm nhiễu nhị thức của một đề.
5. **Ngày đạt mục tiêu:** hồi quy có trọng số điểm theo số giờ học tích lũy (`study_time_lang`) trong 28 ngày.
   - Dưới 5 giờ dữ liệu: dùng độ dốc prior ≈ 1,2 điểm TOEIC/giờ, ghi rõ là ước lượng thô [GĐ ❓]. Căn cứ: Cambridge ~200 giờ mỗi bậc CEFR; ETS quy đổi B1 ≈ 550, B2 ≈ 785.
   - Hiển thị dạng "cần thêm X phút/ngày để kịp ngày thi".
6. **Hiệu năng:** lưu `ability_snapshots` mỗi ngày (hoặc khi có câu trả lời mới). Dashboard chỉ đọc snapshot, không thêm việc vào đường nóng.
7. **Hiệu chỉnh:** hiện sai số MAE so với các bài thi thử có ≥70% câu chưa gặp.

**Tác dụng kỳ vọng**
- Con số trên dashboard trở thành phép đo thật.
- `compute_weights` dồn thời gian đúng vào kỹ năng yếu.
- Người học thấy tiến bộ thật, và theo dõi tiến độ giúp đạt mục tiêu (Harkin 2016) [NC ✅].

### 2.3 "Học ngay" một chạm — E3
**Phương án**

| PA | Mô tả | Ưu | Nhược |
|---|---|---|---|
| 1 | Chỉ sửa frontend: JS tự nối các trang | Nhanh, không cần migration | Server không đo được tỷ lệ hoàn thành (M4); trùng logic; đụng `app.js` đang được thiết kế lại |
| 2 **(khuyến nghị)** | Backend `src/session.rs`: `POST /api/session/today`, `POST /api/session/{run}/next`; bảng `study_runs`; mỗi bước gọi lại phần chấm có sẵn (`practice_start` với item cụ thể, phiên ôn khóa từ, `errors/review`) | Một nguồn sự thật, đo được; code chủ yếu nằm ở file mới nên ít xung đột | Cần migration và vài móc nhỏ trong `app.js` |
| 3 | Một attempt gồm nhiều item | Ít màn hình | Đổi nghĩa của `attempts`, kéo theo evidence, báo cáo, thi thử và test |

**Thứ tự một phiên** (thứ tự mặc định, đọc từ lộ trình):
1. Khởi động bằng truy hồi ≤5 phút: thẻ FSRS đến hạn (Roediger & Karpicke 2006) [NC ✅].
2. Khối chính của lộ trình, làm tới khi đủ liều (E1). Từ sau giai đoạn Nền tảng, xen các phần của cùng kỹ năng.
3. Sửa lỗi đến hạn, ≤10 phút (E6).
4. Từ mới, lấy từ khóa khuyến nghị.
5. Phần ôn còn lại, cộng 1–2 câu "probe" để đo M2.

Trang kết quả có "Tiếp" là nút chính và "Dừng" để lưu tiến độ; thanh tiến độ tính theo phút. Người chưa có lộ trình thì phiên gồm phần ôn cộng luyện adaptive ở kỹ năng có khoảng cách θ lớn nhất.

**Tác dụng kỳ vọng**
- Số chạm điều hướng mỗi khối 35 phút giảm từ ~30–40 xuống ≤3 [SL ◐].
- Thời gian thực học tăng 10–15% [GĐ].
- Để "tiếp tục" là lựa chọn mặc định giúp tăng tỷ lệ hoàn thành (Johnson & Goldstein 2003) [NC ◐].

### 2.4 Thi thử giãn cách + chiến lược thi — E4
- **Nhịp làm bài:**
  - Ghi `time_ms` (từ E0) để báo cáo nhịp từng phần, đo bằng s/câu so với mục tiêu (ví dụ TOEIC Part 5 ~20–30 s) [GĐ].
  - Thêm bài luyện ngắn có giờ cho từng phần.
- **Không bỏ trống:**
  - TOEIC, IELTS, HSK, JLPT và TOPIK đều không trừ điểm câu sai. Khi nộp bài còn câu trống, app cảnh báo và mời chọn nhanh.
  - Đoán câu 4 phương án được +0,25 câu kỳ vọng; Part 2 (3 phương án) được +0,33. Bỏ trống 10 câu Đọc là mất ≈ 2,5 câu, khoảng 10–15 điểm thang [SL ◐].
  - Mẹo thi có tác dụng thật nhưng nhỏ (Millman 1965) [NC ◐].
- **Giãn cách và kiểm soát câu đã gặp:**
  - Ở giai đoạn Luyện đề: thi mini mỗi tuần, thi full mỗi 2–3 tuần.
  - Đề ưu tiên câu chưa gặp. Dưới 70% câu mới thì gắn nhãn "điểm có thể cao hơn thực tế" và không dùng đề đó để hiệu chỉnh M1c.
  - Kho câu mỏng, nên cần L1F (đề TOEIC full thứ 2 và 150 câu).
- **Sau khi thi:** lỗi chuyển sang E6, kèm báo cáo nhịp.

**Tác dụng kỳ vọng:** +10–30 điểm TOEIC với người hay hết giờ hoặc bỏ trống [GĐ ◐]; E2 có dữ liệu hiệu chỉnh sạch.

### 2.5 Thói quen, động lực, báo cáo tuần — E5
- **Ý định thực hiện (implementation intention):** wizard đã có giờ bắt đầu và lịch ICS (`static/roadmap.js:27–95`). Thêm câu "Khi [giờ/nơi], tôi sẽ bấm Học ngay" và hiện trên dashboard. Hiệu ứng d≈0,65 (Gollwitzer & Sheeran 2006) [NC ✅].
- **Chuỗi tính theo tuần:** đạt N ngày mỗi tuần (mặc định 5), cho phép lỡ 1 ngày. Thay cho chuỗi ngày cứng (Lally 2010) [NC ◐].
- **Phản hồi về năng lực thay cho phần thưởng:**
  - Ví dụ: "Part 5 từ loại: θ +0,3 tuần này", "12 lỗi đã sửa xong" (Ryan & Deci 2000; Hattie & Timperley 2007) [NC ✅].
  - Không thêm điểm, xu hay bảng xếp hạng. Giữ hiệu ứng trang trí nhưng cho tắt được (Deci 1999) [NC ✅].
  - Gamification có lợi ở mức trung bình, tùy thiết kế (Sailer & Homner 2020) [NC ◐].
- **Báo cáo tuần (`weekly_json`):**
  - Tối đa 3 việc cho tuần tới, xếp theo mức điểm kỳ vọng tăng thêm trên mỗi giờ. Mức này tính từ khoảng cách θ của từng dạng × trọng số dạng trong đề, cộng lượng ôn tồn và mức tuân thủ.
  - Mỗi việc có 1 nút mở thẳng "Học ngay".

**Tác dụng kỳ vọng:** thêm 0,5–1 ngày học mỗi tuần [GĐ ❓]; người học luôn biết việc tiếp theo.

### 2.6 Sửa lỗi có chủ đích — E6
**Phương án ôn lỗi**

| PA | Mô tả | Ưu | Nhược |
|---|---|---|---|
| 1 (hiện tại) | Hỏi lại đúng câu cũ | Đơn giản | Chỉ nhớ đáp án, không áp dụng sang câu mới |
| 2 **(khuyến nghị)** | Các lần đầu dùng câu đồng dạng (cùng section và skill_tag, level ≤ câu gốc, chưa gặp); lần cuối hỏi câu gốc; hết câu đồng dạng thì quay về câu gốc | Đo được khả năng áp dụng; dùng kho có sẵn | Kho mỏng (2–6 câu/tag), phụ thuộc L1E/L1F |
| 3 | AI sinh câu mới | Không lo cạn kho | Tốn chi phí, khó kiểm chất lượng, ăn vào hạn mức AI |

**Bổ sung**
- **Độ tự tin "Chắc/Đoán"** khi trả lời:
  - Đúng nhưng chọn "Đoán": đưa vào sổ lỗi ở mức nhẹ.
  - Sai mà chọn "Chắc": hiện giải thích nổi bật. Lỗi tự tin cao là loại dễ sửa nhất khi có phản hồi (Butterfield & Metcalfe 2001) [NC ✅].
  - Cho người học xem điểm Brier để chỉnh việc tự đánh giá quá cao (Dunlosky & Rawson 2012) [NC ✅].
- **Cụm lỗi → vi bài:** khi có ≥3 lỗi cùng tag trong 14 ngày, phát một vi bài gồm 1 bài chiến lược liên quan, 1 ví dụ mẫu và 3–5 câu cùng tag xen 1 tag gần (Koedinger 2012; Sweller & Cooper 1985) [NC ◐]. Ánh xạ tag → bài đặt ở `content/remediation/map.json` (file mới).
- **Bài chiến lược có câu hỏi:** 2–3 câu kiểm tra ngay sau khi đọc (Agarwal 2021) [NC ✅].
- **Giữ nhịp 1→3→7 ngày**, phù hợp kỹ thuật học lại liên tiếp (Rawson 2013) [NC ✅]. Kết quả ôn ghi vào `remediation_log` (bảng mới, không đổi nghĩa bảng `answers`).

**Tác dụng kỳ vọng:** độ chính xác ở các tag từng sai tăng 5–10 điểm phần trăm sau 2 tuần [GĐ]. Kiểm chứng bằng thí nghiệm trong người học (mục 3.3).

### 2.7 Thẻ từ: nhiễu cạnh tranh + sentence mining — E7
- **Phương án nhiễu cạnh tranh:** cùng từ loại, gần hình hoặc gần nghĩa, cùng chủ đề. Thẻ đã "Good" ≥2 lần chuyển sang dạng gõ, tức nhớ lại thay vì nhận diện (Laufer & Hulstijn 2001) [NC ◐].
- **Sentence mining:** chạm vào từ trong bài đọc hoặc YouTube để tạo thẻ FSRS kèm câu gốc; ưu tiên từ tần suất cao (NGSL/TSL từ L1E). Căn cứ:
  - học từ có chủ đích bằng thẻ có hiệu quả lớn (Webb, Yanagisawa & Uchihara 2020);
  - gặp lại từ trong ngữ cảnh giúp nhớ (Uchihara 2019);
  - đọc mở rộng có lợi (Nakanishi 2015; Jeon & Day 2016) [NC ◐].

**Tác dụng kỳ vọng:** nhớ sau 30 ngày tăng 5–10 điểm phần trăm [GĐ]; giảm "Good ảo", đo bằng cách so tỷ lệ Good lần đầu với tỷ lệ còn nhớ sau 7 ngày.

### 2.8 Gợi ý Socratic — E8
**Phương án**

| PA | Mô tả | Ưu | Nhược |
|---|---|---|---|
| 1 | AI tạo mọi gợi ý lúc chạy | Linh hoạt | Tốn hạn mức, chậm, khó đảm bảo không lộ đáp án |
| 2 | Chỉ dùng thang gợi ý soạn sẵn | Rẻ, kiểm tra được, chạy offline | Không trả lời được câu hỏi tự do |
| 3 **(khuyến nghị)** | Soạn sẵn là chính; AI chỉ dùng cho câu hỏi tự do **sau khi đã trả lời**, cache theo (item, câu, đáp án đã chọn, câu hỏi), hạn mức riêng | Kiểm soát được chi phí và rủi ro | Phải duy trì hai đường code |

- **Thang gợi ý 3 mức:**
  1. chỉ ra vùng chứa bằng chứng, hoặc chiến lược cần dùng;
  2. loại 1 phương án nhiễu, kèm lý do;
  3. giải thích đầy đủ — chỉ mở sau khi đã trả lời.
- **Căn cứ:**
  - Tự thử trước rồi mới nhận trợ giúp thì học tốt hơn (Kornell, Hays & Bjork 2009) [NC ✅].
  - AI đưa thẳng đáp án làm điểm thi giảm 17% khi bỏ AI đi; bản có rào chắn giảm được tác hại này (Bastani 2025) [NC ✅].
  - Gia sư theo bước đạt d≈0,76 (VanLehn 2011); app chỉ làm được một phần mức đó [GĐ ❓].
- **Ảnh hưởng tới phép đo:** lượt có dùng gợi ý không tính vào θ; `mastery` chỉ cập nhật một nửa.
- **Soạn sẵn hàng loạt** qua Batch API (rẻ hơn 50%):
  - Kiểm tự động 100% gợi ý mức 1–2 không chứa đáp án; người duyệt xem mẫu 5%.
  - Chi phí ước tính cho 1.122 câu tiếng Anh (~1,5k token vào, ~0,4k token ra mỗi câu): Haiku 5.5 ≈ 0,4 USD (≈ 0,2 USD nếu chạy Batch); Opus 5.5 ≈ 16 USD (≈ 8 USD nếu chạy Batch). Số liệu theo bảng giá trong skill claude-api; cần kiểm lại trước khi chạy [GĐ ◐].
  - Chọn model là quyết định của người dùng (mục 5).

### 2.9 Mobile, phát âm, hiệu chỉnh độ khó
- **Mobile (E9).**
  - Lợi ích: nhiều phiên ngắn rải trong ngày, tạo giãn cách tự nhiên. Học trên thiết bị di động có hiệu ứng g≈0,52 (Sung, Chang & Liu 2016) [NC ◐].
  - Rào cản: server bind 127.0.0.1 (mục 5). Muốn làm bài luyện offline thật thì phải chấm điểm phía client, nên để sau.
- **Phát âm (E10).** Chỉ ảnh hưởng IELTS Speaking (1/4 band) và TOEIC S&W.
  - PA1 **(khuyến nghị, opt-in)**: dùng ASR của trình duyệt, như app đang dùng kèm cảnh báo gửi âm thanh (`app.js:1197`, `:3378`). Điểm dễ hiểu = 1 − WER so với câu mẫu.
  - PA2: ASR chạy local. Phải tải model và thêm dependency.
  - PA3: GOP + căn chỉnh âm vị. Quá nặng.
  - Kèm luyện **nghe** cặp tối thiểu nhiều giọng bằng TTS local (HVPT; Thomson 2018). Phần này giúp cả Listening [NC ◐].
  - Dạy phát âm có hiệu quả d≈0,89 (Lee, Jang & Plonsky 2015) [NC ◐].
- **Hiệu chỉnh độ khó câu (E11):** chính là PA B ở mục 2.2.

## 3. Bộ chỉ số app tự tính

### 3.1 Chỉ số

| Mã | Chỉ số | Định nghĩa | Nguồn dữ liệu | Mục tiêu |
|---|---|---|---|---|
| M1 | Điểm/giờ | Δ điểm dự đoán v2 giữa t−28 và t ÷ giờ học cùng ngôn ngữ; kèm khoảng tin cậy suy từ SE | `ability_snapshots` (mới), `study_time_lang` | +50–100% so với baseline |
| M1c | Độ chuẩn của dự đoán | MAE giữa dự đoán hôm trước và điểm thi thử (≥70% câu mới); tỷ lệ điểm thật rơi vào khoảng 80% | `attempts` (thi thử), `ability_snapshots` | MAE ≤ 40 TOEIC / 0,5 band; 75–85% rơi vào khoảng |
| M2 | Nhớ sau 7/30 ngày | (a) FSRS: tỷ lệ nhớ ở lượt ôn cách lượt trước 6–8 / 25–35 ngày; (b) sổ lỗi: đúng ở lần kiểm tra ngày 7; (c) probe: câu đồng dạng của câu đã làm đúng 7±1 / 30±3 ngày trước | `course_reviews`, `error_log`, `remediation_log` | ≥90% / ≥85% |
| M3 | Tải ôn | Số mục đến hạn mỗi hàng; phút ôn/ngày; tỷ lệ ôn:mới; dự báo 7 ngày tới | `course_cards`, `review_cards`, `error_log`, `study_time_page` | Phút ôn ≤ 40% số phút/ngày |
| M4 | Hoàn thành phiên | Số phiên đạt liều ÷ số phiên đã mở; phút học ÷ phút kế hoạch | `study_runs`, `roadmap_sessions`, `study_time` | ≥80% |
| M5 | Tới câu hỏi đầu tiên | Số chạm và ms từ lúc mở app hoặc bấm "Học ngay" tới khi câu 1 hiện | `ux_events` (đo ở client) | 1 chạm; p50 ≤ 1,5 s |
| Phụ | Tỷ lệ thực học | Phút ở trang luyện/thi/thẻ ÷ tổng phút | `study_time_page` | ≥85% |
| Phụ | Tự đánh giá đúng | Điểm Brier của "Chắc/Đoán" | `answers.confidence` | Giảm dần theo tuần |
| Phụ | Ngày học/tuần | Số ngày có ≥1 phiên đạt liều | `study_runs` | ≥5 |
| Phụ | Cân bằng 4 nhánh | Phút input / output / tập trung ngôn ngữ / luyện trôi chảy (Nation 2007) | `study_time_page` | Mỗi nhánh 15–35% [GĐ] |

### 3.2 Cách tính và lưu
- **Nơi tính:** module mới `src/metrics.rs`, gồm hàm thuần và SQL tham số hóa. Tính khi được gọi, cache theo ngày.
- **Nơi xem:** `GET /api/metrics?days=28`, chỉ trả dữ liệu của chính người đang đăng nhập. Lệnh CLI thêm sau, vì `main.rs` đang thuộc L0C.
- **Quyền riêng tư:** dữ liệu ở lại trên máy; không gửi analytics ra ngoài.
- **Baseline:** M1, M1c và M2 tính lại được từ lịch sử (`answers`, `course_reviews`, thi thử). M3–M5 chỉ có từ E0 trở đi.
  - Khuyến nghị: bật E0 trước E1/E3 khoảng 1 tuần.
  - Không chờ lâu hơn, vì E1 là sửa lỗi rõ ràng.

### 3.3 So sánh kiểu A/B trên app một máy

| PA | Cách làm | Dùng cho | Nhược |
|---|---|---|---|
| 1 | Cờ theo người dùng: bảng `user_flags`, giá trị mặc định lấy từ biến môi trường | Bật dần tính năng (`predictor_v2`, gợi ý) | Chỉ vài tài khoản, không đủ sức mạnh thống kê |
| 2 **(khuyến nghị để trả lời "cách nào hiệu quả hơn")** | Ngẫu nhiên hóa ngay trong một người học: nhánh = hash(người dùng, cờ, đơn vị) mod 2; đơn vị là lỗi (E6), từ (E7) hoặc câu (E8) | So cơ chế trên chính người học; không cần bảng lưu nhánh | Ảnh hưởng lan giữa các đơn vị cùng tag làm hiệu ứng đo được thấp hơn thật |
| 3 | Đảo phương án theo tuần (ABAB) | — | Lẫn với tiến bộ theo thời gian và lịch thi; không dùng |

- **Cỡ mẫu:** để phát hiện chênh lệch 10 điểm phần trăm (p≈0,5, α=0,05, lực 80%) cần khoảng 400 đơn vị mỗi nhánh. Chạy 4 tuần hoặc tới khi đủ mẫu; báo cáo kết quả cả khi không có khác biệt.
- **Tiền lệ:** nền tảng học tập làm thí nghiệm ngay trong sản phẩm (ASSISTments — Heffernan & Heffernan 2014) [NC ◐].
- **Bật/tắt và thông báo cho người học:** xem quyết định 4.

## 4. Các đợt triển khai

### 4.1 Quy tắc chung
- **Phạm vi:** mỗi đợt do một agent làm, chỉ sửa các file ghi trong đợt.
- **Chạm file đang có chủ:** móc tối đa 10 dòng, đúng tại hàm đã nêu tên; nếu không được thì gửi đặc tả cho chủ file, như KOREAN_PLAN §5.5.
- **Code mới:** logic mới nằm trong module mới. Các dòng `mod x;` ở `src/main.rs` (chủ: L0C) được gom lại thêm một lần.
- **Migration:**
  - Kế hoạch này dùng từ **021** trở đi (020 là của đợt hiệu năng); số đã bị chiếm thì lấy số trống kế tiếp.
  - Tại mỗi thời điểm chỉ một agent sửa danh sách `MIGRATIONS` trong `db.rs`.
- **Ràng buộc code:**
  - Không thêm dependency.
  - SQL luôn tham số hóa.
  - Không làm chậm đường nóng: `tests/perf.bench*` không được xấu đi.
- **Test:**
  - Unit test Rust với DB in-memory (`regression::setup`), cộng `tests/*.integration.cjs` và `tests/*.browser.cjs`.
  - Chỉ chạy đúng phạm vi bị ảnh hưởng.

### 4.2 Ma trận file và xung đột

| File / vùng | Chủ hiện tại hoặc sắp tới | Đợt này chạm | Quy tắc |
|---|---|---|---|
| `src/api.rs` | Hiệu năng (đang sửa), K2C, L0A (605–632, 668–683) | E0 (`practice_submit` ghi `time_ms`/`confidence`), E3 (1 dòng merge route) | Chờ hiệu năng merge và gỡ đoạn `// PERFTMP` |
| `src/db.rs`, `migrations/` | Hiệu năng (020) | E0 (021), E3, E6, E8 (số trống kế tiếp) | Mỗi lúc một agent giữ `MIGRATIONS` |
| `src/main.rs` | L0C | Thêm các dòng `mod` | Gom một lần, gửi chủ L0C hoặc làm sau khi L0C xong |
| `src/roadmap.rs` | K1F, K4C, L0A (102–148, 433), L1G | E1 (`evidence`, `auto_complete`, chia ngày :805–825, `goal_progress`, `action`), E5 nhẹ | E1 khác vùng với L0A nhưng cùng `generate` với K1F/L1G/K4C, nên phải làm tuần tự |
| `src/reports.rs`, `src/scoring.rs` | K1F, L1G | E2 (móc `skill_status`/`prediction`), E5 (`weekly_json`) | Sau khi K1F/L1G xong |
| `src/method.rs` | K1C, K4C, L0A, L1G | E1 chỉ đọc `recommended_courses` | Không sửa |
| `src/tests_api.rs` | K3A, K4C, L0A, L1G | E0 (`time_ms` :1277), E4 (ưu tiên câu chưa gặp) | Sau L0A/L1G/K3A |
| `src/courses.rs` | K1C, L0C | E7 (`make_question`) | Sau K1C/L0C |
| `src/learning.rs` | — | E5 (chuỗi tuần), E6 (`review_error`) | Tự do; E5 và E6 làm tuần tự |
| `src/reading.rs`, `src/reading_image.rs`, `static/reading.js` | Ảnh cho phần đọc (đang chạy) | E7 (mining) | Sau khi phần ảnh merge |
| `src/ai.rs` | K5B | E8 (hạn mức riêng) | Sau K5B; logic đặt trong `hints.rs` |
| `src/timer.rs` | — | E0 (`page`, `#[serde(default)]`) | Sau đợt hiệu năng |
| `static/app.js`, `style.css`, `platform.js` | Thiết kế lại UI (đang chạy), K1E, L0B | E0 (heartbeat gửi page, đo TTFQ), E1 (`runCourseAction`), E3, E4, E6 | Chỉ làm sau khi UI merge; mỗi đợt một agent giữ `app.js` |
| `static/roadmap.js`, `static/reports.js` | K1F, L1G | E1 (nút "Học tiếp"), E2 (khoảng điểm, ngày đạt mục tiêu), E5 | Sau K1F/L1G |
| `static/experience.js`, `static/sw.js` | — | E5, E3 | Tự do |
| File mới: `src/{metrics,ability,session,remediation,hints}.rs`, `static/session.js`, `content/{remediation,hints}/` | — | E0, E2, E3, E6, E8 | Làm song song ngay được, trừ dòng `mod` |

### 4.3 Danh sách đợt (theo thứ tự tác động; E0 là điều kiện đo)

**E0 — Nền đo lường** (quy mô S; chặn việc đánh giá mọi đợt sau)
- **File:**
  - `migrations/021_learning_metrics.sql` (mới): `answers.confidence`, `study_time_page`, `ux_events`, `ability_snapshots`, `user_flags`; đăng ký trong `db.rs`.
  - `src/metrics.rs` (mới): M1–M5, các chỉ số phụ, hàm `arm()` cho thí nghiệm.
  - Móc: `api.rs` `practice_submit` và `tests_api.rs:1277` ghi `time_ms` (client gửi `elapsed_ms` cho từng câu, server kẹp trong 0–30 phút) và `confidence`; `timer.rs` `Beat` thêm `page`; client gửi page và đo TTFQ (qua chủ UI).
- **Phụ thuộc:** đợt hiệu năng đã merge `api.rs`/`db.rs`/`timer.rs` (và gỡ `PERFTMP`); UI đã merge cho phần móc client.
- **Tiêu chí xong:**
  - ≥95% câu trả lời mới có `time_ms`.
  - Tổng `study_time_page` khớp `study_time` trong ±5%.
  - `GET /api/metrics` trả đủ M2–M5.
  - Tính lại được θ từ lịch sử để làm baseline M1.
  - p50 của `practice_submit` không tăng quá 0,1 ms.
- **Test:** unit cho `metrics.rs`; `tests/metrics.integration.cjs` (mới); mở rộng bench hiệu năng.

**E1 — Vá rò rỉ liều + đúng khóa từ** (S–M)
- **File:** `roadmap.rs` (`evidence`, `auto_complete`, `generate` :805–825, `goal_progress`, `action` new_words thêm `course_ids`); `static/app.js` `runCourseAction`; `static/roadmap.js` `rmSessionLine`.
- **Phụ thuộc:** K1F/L1G/K4C/L0A xong phần `roadmap.rs`; UI xong `app.js`/`roadmap.js`. Nếu các đợt đó còn kéo dài, gửi đặc tả 2.1 cho chủ `roadmap.rs`.
- **Tiêu chí xong:**
  - Buổi 35 phút chỉ "xong" khi đủ số câu hoặc đủ ≥80% số phút.
  - Ở mức 45 phút, có buổi phụ ≥10 phút ít nhất 3 ngày/tuần.
  - Dưới 30 phút vẫn có từ mới ≥2 ngày/tuần.
  - TOEIC ≥600 học NEW TOEIC trước.
  - Đã xong vẫn bấm "Học tiếp" được.
  - Các test lộ trình cũ được cập nhật theo nghĩa mới.
- **Test:** unit `generate` (25/45/60 phút × TOEIC/IELTS) và `evidence` theo liều; mở rộng `tests/roadmap.integration.cjs`; browser test kiểm `runCourseAction` chọn đúng khóa.

**E2 — Dự đoán v2** (M)
- **File:** `src/ability.rs` (mới); móc `reports.rs` `skill_status`/`prediction` sau cờ `predictor_v2`; ghi `ability_snapshots`; hiển thị khoảng điểm và ngày đạt mục tiêu ở `static/reports.js` và thẻ dashboard (qua chủ file).
- **Phụ thuộc:** E0; K1F/L1G xong `reports.rs`/`scoring.rs`.
- **Tiêu chí xong:**
  - Mô phỏng 1.000 người học có θ biết trước, làm bài adaptive y như `practice_start`: MAE ≤ 40 điểm TOEIC và **không** hội tụ về 790.
  - Khoảng 80% chứa điểm thật ở 75–85% trường hợp.
  - Độ dốc ≤ 0 thì không hiện ngày đạt mục tiêu; dưới 5 giờ dữ liệu thì ghi rõ đang dùng prior.
  - Tắt cờ thì JSON giữ nguyên như cũ (snapshot test).
- **Test:** unit `ability.rs` (mô phỏng có seed); mở rộng `tests/reports.integration.cjs`.

**E3 — Học ngay** (M–L)
- **File:** `src/session.rs` (mới); `static/session.js` (mới); migration `study_runs`; móc `app.js` (nút trên `renderDashboard`, nút "Tiếp" trong `renderAttempt` khi đang ở trong phiên); `sw.js` để `/api/session/*` luôn đi mạng.
- **Phụ thuộc:** E0, E1, UI.
- **Tiêu chí xong:**
  - Từ dashboard, 1 chạm tới câu đầu, p50 ≤ 1,5 s.
  - Học hết một ngày 45 phút mà không cần tự điều hướng.
  - ≤3 chạm điều hướng mỗi khối 35 phút.
  - Tải lại trang thì tiếp tục đúng bước; khi offline có thông báo rõ.
- **Test:** unit bộ dựng hàng đợi; `tests/session.integration.cjs`; `tests/session.browser.cjs`.

**E4 — Thi thử giãn cách + chiến lược** (M)
- **File:** `tests_api.rs` (chọn câu chưa gặp trước, gắn nhãn % câu đã gặp, trả nhịp theo phần); `renderTest` (cảnh báo câu trống, báo cáo nhịp; qua chủ UI); lịch thi thử trong `roadmap.rs` nếu còn thiếu.
- **Phụ thuộc:** E0; L0A/L1G/K3A/K4C xong `tests_api.rs`; L1F để có thêm câu mới.
- **Tiêu chí xong:**
  - Nộp bài còn câu trống thì có cảnh báo kèm số câu và lợi ích kỳ vọng.
  - Có báo cáo s/câu theo từng phần.
  - Đề mới có ≥70% câu chưa gặp khi kho đủ; nếu không thì gắn nhãn và loại khỏi M1c.
- **Test:** unit chọn câu/gắn nhãn; mở rộng file integration hiện có của thi thử.

**E5 — Thói quen + báo cáo tuần** (S–M)
- **File:** `learning.rs` `dashboard` (chuỗi tuần, cho lỡ 1 ngày); `static/experience.js`; `rmWizard` (câu "Khi… tôi sẽ…"); `reports.rs` `weekly_json` (3 việc tuần tới) và `static/reports.js`.
- **Phụ thuộc:** E2 (để xếp việc theo điểm kỳ vọng), E3 (nút 1 chạm); K1F/L1G.
- **Tiêu chí xong:**
  - Báo cáo tuần có tối đa 3 việc, mỗi việc kèm lý do định lượng và nút bấm.
  - Lỡ 1 ngày không làm mất chuỗi tuần.
  - Không thêm điểm hay xu.
- **Test:** unit `weekly_json`, chuỗi tuần; browser test trang báo cáo.

**E6 — Sửa lỗi có chủ đích** (M)
- **File:** `learning.rs` `errors_due`/`review_error`; `src/remediation.rs` (mới: chọn câu đồng dạng, gom cụm lỗi, vi bài); `content/remediation/map.json` (mới); migration `remediation_log`; nút "Chắc/Đoán" và câu kiểm tra sau bài chiến lược (qua chủ UI); thí nghiệm theo đơn vị lỗi.
- **Phụ thuộc:** E0 (`confidence`, `arm()`), E3 (chèn vi bài vào phiên); L1E/L1F (kho dày hơn).
- **Tiêu chí xong:**
  - ≥60% lượt ôn lỗi dùng câu đồng dạng khi kho có đủ.
  - Vi bài kích hoạt khi có ≥3 lỗi/tag/14 ngày.
  - Cả 40 bài chiến lược đều có ≥2 câu kiểm tra.
  - Nhánh thí nghiệm được ghi lại.
- **Test:** unit `remediation.rs` (chọn câu, quay về câu gốc khi thiếu); mở rộng integration sổ lỗi.

**E7 — Thẻ từ: nhiễu cạnh tranh + mining** (M)
- **File:** `courses.rs` `make_question`; `reading.rs` và `static/reading.js` (chạm từ để tạo thẻ).
- **Phụ thuộc:** K1C/L0C xong `courses.rs`; phần ảnh cho bài đọc đã merge; L1E (NGSL/TSL).
- **Tiêu chí xong:**
  - ≥90% phương án nhiễu cùng từ loại khi khóa đủ từ.
  - Nhớ sau 30 ngày (M2) không giảm.
  - Thẻ mined có câu gốc và không trùng thẻ cũ.
  - Có thí nghiệm theo đơn vị từ.
- **Test:** unit `make_question`; integration mining.

**E8 — Gợi ý Socratic** (M; chờ quyết định 1)
- **File:** `src/hints.rs` (mới); `content/hints/` (mới); `scripts/hints/` (soạn hàng loạt, chỉ chạy khi người dùng đồng ý); migration `hint_cache` và `ai_hint_usage`; móc `ai.rs` sau K5B; nút "Gợi ý" (qua chủ UI).
- **Phụ thuộc:** quyết định 1; K5B; E2 (loại lượt có gợi ý khỏi θ).
- **Tiêu chí xong:**
  - 100% gợi ý mức 1–2 qua kiểm tra không lộ đáp án.
  - Chỉ gọi AI sau khi người học đã trả lời.
  - Không đụng hạn mức chấm bài.
  - Tỷ lệ cache trúng ≥50% sau 2 tuần.
- **Test:** unit bộ kiểm gợi ý; integration với client AI giả lập; test không gọi API thật.

**E9 — Mobile** (chờ quyết định 2) · **E10 — Phát âm opt-in** (chờ quyết định 3) · **E11 — Hiệu chỉnh độ khó câu** (sau khi E0 có ≥4 tuần dữ liệu; chỉ sửa `ability.rs`)

### 4.4 Thứ tự phụ thuộc

```
Đang chạy: Thiết kế lại UI · Hiệu năng (020) · Ảnh cho phần đọc · K1A · L0D
  │  (làm ngay được: khung metrics/ability/session/remediation ở file mới; dòng `mod` gom một lần)
  ▼
E0 (sau Hiệu năng + UI)
  ├─ E1 (sau K1F/L1G/K4C/L0A ở roadmap.rs) ──► E3 (sau E1 + UI) ──► E5 (sau E2 + E3)
  ├─ E2 (sau K1F/L1G ở reports.rs) ─────────► E11 (≥4 tuần dữ liệu)
  ├─ E4 (sau L0A/L1G/K3A ở tests_api.rs; L1F có thêm câu)
  └─ E6 (sau E3; L1E/L1F)
E7 (sau K1C/L0C + phần ảnh đọc) · E8 (sau quyết định 1 + K5B) · E9/E10 (sau quyết định 2/3)
```

## 5. Cần người dùng quyết định

1. **Model và hạn mức cho gợi ý AI.**
   - (a) Haiku 5.5 cho gợi ý lúc chạy và soạn hàng loạt; theo bảng giá thì rẻ khoảng 40 lần so với Opus 5.5.
   - (b) Giữ `AI_MODEL` hiện tại (Opus 5.5) cho mọi việc.
   - (c) Không gọi AI lúc chạy, chỉ dùng gợi ý soạn sẵn.

   Cần chốt kèm: hạn mức gợi ý riêng mỗi ngày (đề xuất 30), và có cho gửi nội dung câu hỏi (không chứa dữ liệu cá nhân) lên API để soạn hàng loạt hay không.
2. **Dùng trên điện thoại.**
   - (a) Giữ chỉ dùng trên máy tính.
   - (b) Bind ra mạng LAN, kèm HTTPS và `COOKIE_SECURE=1`. Cách này mở thêm bề mặt tấn công trong mạng nội bộ.
   - (c) Thêm TLS ngay trong app. Cần thêm dependency.
3. **Chấm phát âm.**
   - (a) Dùng ASR của trình duyệt, opt-in như tính năng hiện có. Âm thanh được gửi tới nhà cung cấp nhận dạng của trình duyệt.
   - (b) ASR chạy local. Phải tải model và thêm dependency.
   - (c) Không làm.
4. **Thí nghiệm trong app.** Có cho ngẫu nhiên hóa trong người học không (ví dụ một nửa số lỗi hoặc từ dùng cách mới)? Nếu có: mặc định bật hay tắt, và có hiện thông báo cho người học không.
5. **Điểm dự đoán mới.** Thay ngay số cũ, hay hiện song song với số cũ trong 2–4 tuần để so sánh.

## Nguồn

- Adesope, Trevisan & Sundararajan 2017, *Review of Educational Research* — meta-analysis luyện kiểm tra.
- Agarwal, Nunes & Blunt 2021, *Educational Psychology Review* — luyện truy hồi trong lớp học.
- Aleven, Roll, McLaren & Koedinger 2016, *IJAIED* — "Help helps, but only so much".
- Bastani và cs. 2025, *PNAS* — AI tạo sinh không có rào chắn có thể hại việc học.
- Bjork & Bjork 2011 — desirable difficulties. Bjork, Dunlosky & Kornell 2013, *Annual Review of Psychology*.
- Brunmair & Richter 2019, *Psychological Bulletin* — học xen kẽ và các yếu tố điều tiết.
- Butler, Godbole & Marsh 2013, *Journal of Educational Psychology* — phản hồi có giải thích giúp chuyển giao.
- Butterfield & Metcalfe 2001, *JEP: LMC* — hypercorrection.
- Cepeda và cs. 2006, *Psychological Bulletin*; 2008, *Psychological Science* — giãn cách.
- Deci, Koestner & Ryan 1999, *Psychological Bulletin*. Ryan & Deci 2000, *American Psychologist*.
- Dunlosky và cs. 2013, *Psychological Science in the Public Interest*. Dunlosky & Rawson 2012, *Learning and Instruction*.
- Embretson & Reise 2000, *Item Response Theory for Psychologists*. Wainer 2000, *Computerized Adaptive Testing: A Primer*.
- Gollwitzer & Sheeran 2006, *Advances in Experimental Social Psychology* — ý định thực hiện.
- Harkin và cs. 2016, *Psychological Bulletin* — theo dõi tiến độ mục tiêu.
- Hattie & Timperley 2007; Shute 2008, *Review of Educational Research*; Wisniewski, Zierer & Hattie 2020, *Frontiers in Psychology*; Li 2010, *Language Learning* — phản hồi.
- Hausknecht và cs. 2007, *Journal of Applied Psychology* — hiệu ứng làm lại bài kiểm tra.
- Heffernan & Heffernan 2014, *IJAIED* — ASSISTments.
- Hu & Nation 2000; Nation 2006; Nation 2007 ("The four strands"); Nakanishi 2015, *TESOL Quarterly*; Jeon & Day 2016, *Reading in a Foreign Language*.
- Johnson & Goldstein 2003, *Science* — hiệu ứng mặc định.
- Kestin và cs. 2025, *Scientific Reports* — gia sư AI có thiết kế sư phạm.
- Kim & Webb 2022, *Language Learning* — giãn cách trong học ngôn ngữ thứ hai.
- Klinkenberg, Straatemeier & van der Maas 2011; Pelánek 2016, *Computers & Education* — Elo trong hệ thích ứng.
- Koedinger, Corbett & Perfetti 2012, *Cognitive Science* — khung KLI.
- Kornell & Bjork 2008, *Psychological Science*. Kornell, Hays & Bjork 2009, *JEP: LMC*.
- Lally và cs. 2010, *European Journal of Social Psychology* — hình thành thói quen.
- Laufer & Hulstijn 2001, *Applied Linguistics*. Webb 2007; Uchihara, Webb & Yanagisawa 2019; Webb, Yanagisawa & Uchihara 2020, *Modern Language Journal*.
- Lee, Jang & Plonsky 2015, *Applied Linguistics*. Thomson & Derwing 2015. Thomson 2018 (HVPT).
- Little, Bjork, Bjork & Angello 2012, *Psychological Science* — trắc nghiệm có phương án nhiễu cạnh tranh.
- Macnamara, Hambrick & Oswald 2014, *Psychological Science*. Ericsson, Krampe & Tesch-Römer 1993.
- Metcalfe 2017, *Annual Review of Psychology* — học từ lỗi.
- Millman, Bishop & Ebel 1965, *Educational and Psychological Measurement* — kỹ năng làm bài thi.
- Nakata & Suzuki 2019, *Modern Language Journal*; Pan và cs. 2019, *Journal of Educational Psychology*; Rohrer & Taylor 2007.
- Rawson, Dunlosky & Sciartelli 2013, *Educational Psychology Review* — học lại liên tiếp.
- Roediger & Karpicke 2006, *Psychological Science*. Rowland 2014, *Psychological Bulletin*.
- Sailer & Homner 2020, *Educational Psychology Review* — gamification.
- Sung, Chang & Liu 2016, *Computers & Education* — học trên thiết bị di động.
- Sweller & Cooper 1985, *Cognition and Instruction* — ví dụ mẫu có lời giải.
- VanLehn 2011, *Educational Psychologist* — gia sư người và hệ gia sư thông minh.
- Wilson và cs. 2019, *Nature Communications* — quy tắc 85% (mô hình lý thuyết).
- Mốc tham chiếu: Cambridge English "guided learning hours" (~200 giờ/bậc); bảng ánh xạ TOEIC–CEFR của ETS.
