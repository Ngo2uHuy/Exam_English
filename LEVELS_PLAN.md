# Kế hoạch mở rộng dải cấp: TOEIC 250–990, IELTS 3.0–9.0, HSK 1–9, JLPT N5–N1

> Ngày 23/12/2026 · Trạng thái: đề xuất, chưa triển khai · Tài liệu này không chứa code; JSON và sơ đồ chỉ là đặc tả.
> Liên quan: `CHINESE_PLAN.md`, `JAPANESE_PLAN.md`, `KOREAN_PLAN.md` (TOPIK 1–6, viết riêng; ở đây chỉ có phần dùng chung §4.9), `scripts/collect/catalog.json`, `scripts/collect/sites.json`.
> Yêu cầu gốc: "bổ sung các loại mức ôn luyện của mỗi tiếng, từ thấp nhất đến cao nhất, ví dụ toeic 990, HSK-4". Chỉ đạo bổ sung: nội dung **thu thập từ nguồn mở**, AI chỉ lấp trống, chuẩn hóa, viết giải thích.

**Ký hiệu độ tin cậy** (giống hai plan trước): ✅ đã đọc ở nguồn chính thức · ◐ bên thứ ba hoặc suy ra · ❓ chưa xác minh, không được ghi cứng như sự thật.
**Nhãn**: [NC] tra cứu · [SL] đo trên repo hoặc dữ liệu đã tải ngày 23/12/2026 · [GĐ] giả định thiết kế, đổi được.

---

## 0. Quyết định chính

| # | Quyết định | Lý do |
|---|---|---|
| 1 | Dải mục tiêu **TOEIC 250–990 bước 5**, **IELTS 3.0–9.0 bước 0,5**. HSK 1–9 và JLPT N5–N1 giữ dải đang nhận, bổ sung nội dung HSK4–9 và N3–N1 | Ngưỡng A2 của ETS là 225 ✅, dưới mức này "điểm mục tiêu" không còn ý nghĩa. IELTS không đo tin cậy dưới B1 (4.0) ◐, nên 3.0–3.5 vẫn nhận nhưng đi giai đoạn Khởi động |
| 2 | Người mới: giai đoạn **Khởi động** (A1–A2) tự bật khi TOEIC ≤ 400, IELTS ≤ 4.0 hoặc ước tính < A2 (PA-B1 §2.3) | Dùng lại gói nền tảng độ khó 2–3 đã có, thêm gói độ khó 1 |
| 3 | **Mô hình cấp chung** `src/levels.rs` + `GET /api/levels` (PA1 §4.1) | Một chỗ cho validate, UI, lộ trình, báo cáo; TOPIK cắm vào cùng bảng |
| 4 | **Nguồn trước**: dữ liệu lấy từ bản tải của `scripts/collect/collect.cjs`; AI chỉ lấp trống, chuẩn hóa, viết giải thích, soạn câu hỏi | Chỉ đạo của người dùng |
| 5 | **Ghi nguồn theo trường** (`src`) ngay trong thực thể + sổ nguồn `content/sources.json` (PA-a §4.6). Mục có trường `ai` hoặc `~ai` luôn `status: draft` cho tới khi người rà ghi `reviewed_by`; **agent không bao giờ ghi `reviewed_by`** | Tự sinh ghi công và báo cáo độ phủ |
| 6 | Giấy phép được vào kho: CC0/PD, CC BY, CC BY-SA, MIT/BSD, Unicode-3.0. Không vào kho: GPL (FVDP, chờ §7), NC, ND, không rõ. File dẫn xuất có dữ liệu BY-SA phát hành **CC BY-SA 4.0**, ghi công tự sinh trong README | Đảo quyết định cũ "không đóng gói JMdict/KANJIDIC2" ở JAPANESE_PLAN §5 theo chỉ đạo mới |
| 7 | **Câu hỏi thi tự soạn** (AI nháp, draft) trên văn bản nguồn mở. Không chép đề thật hay đề cũ; đề mẫu chính thức chỉ đọc cấu trúc và đưa link; có cổng chống trùng n-gram | Không có kho câu hỏi mở đáng tin (§3.6) |
| 8 | Blueprint HSK4–6 và 7–9 khóa theo **đề mẫu HSK 3.0 chính thức** ✅ (`local/hsk-sample/pdf`); JLPT N3–N1 theo JAPANESE_PLAN §2.6 ◐ | Section code đã đủ trong `src/content/model.rs` |
| 9 | **Nhịp học từ động** (PA-N1 §4.4): từ vựng thành kỹ năng chính khi còn thiếu từ ở cấp mục tiêu; học theo tần suất; phần đuôi chỉ nhận diện | Hiện HSK ≥ 4 và N3–N1 chỉ được 5 từ mới/ngày, nên 5.585 từ HSK 7–9 mất khoảng 3 năm |
| 10 | Importer đọc `local/sources/<lang>/<id>/` (và `extracted/`) qua `local/sources/manifest.json`, kiểm sha256, **không tự tải**; kết quả trung gian là TSV commit trong `scripts/<lang>/data/import/` | Giữ kiến trúc sẵn có: `extract_sources.cjs` → `data/*.tsv` → `build_lexicon.cjs --check` |
| 11 | Không thêm dependency; không cần migration (chỉ mục `course_cards_lang` đã có ở `018_perf_indexes.sql`) | |

---

## 1. Hiện trạng [SL]

### 1.1 Nội dung (`exam_english stats`, bản debug, 23/12/2026)

Toàn kho: 158 file, 999 item / 1.977 câu, 519 task, 175 chủ điểm ngữ pháp / 1.051 câu, 0 lỗi, 0 cảnh báo. `validate` bản debug chạy 3,2 s. `content/ko/` hiện chỉ có `strokes/`.

| Ngôn ngữ | Hồ sơ đang nhận | Đã có | Còn thiếu để phủ đủ dải |
|---|---|---|---|
| Anh | TOEIC 450–990, IELTS 5.0–8.5 (`src/api.rs:608–610`) | Kho từ 35 khóa / 1.455 bài / 13.722 mục (8.331 từ riêng). TOEIC ≈ 322 câu L/R (P1 12, P2 40, P3 39, P4 45, P5 72, P6 40, P7 74); IELTS L 80, R 80; task W/S: TOEIC 27/63, IELTS 21/34. Item + task theo độ khó: TOEIC L1 30 · L2 89 · L3 105 · L4 48 · L5 25; IELTS L2 13 · L3 28 · L4 25 · L5 3. Gói nền tảng: 480 item (L2) + 160 (L3) + 320 task | Độ khó 1 (A1–A2) và 5 (C1+) gần như trống. Chưa đủ 2 đề TOEIC full (P3 chỉ đủ 1 đề, thiếu P2/P4/P7). Còn thiếu NGSL 43 %, NAWL 62 %, TSL 52 %, BSL 64 % |
| Trung | HSK 1–9 | 1.000 từ (HSK1 300, HSK2 200, HSK3 500), 655 chữ; item + task: h1 59 · h2 84 · h3 111 · h4 1 | HSK4–9: 9.971 từ (không trùng), ~2.430 chữ nhận diện, 362 điểm ngữ pháp, toàn bộ đề |
| Nhật | JLPT N5–N1 | 1.317 từ (N5 681, N4 636), 245 thẻ kanji, 725 chữ trong bảng (480 draft); item + task: n5 125 · n4 132 (252 draft) | N3–N1: 7.096 từ theo tanos (app mới có 5 / 1 / 2 %), 1.966 kanji, 347 điểm ngữ pháp (OpenJLPT), toàn bộ đề |

### 1.2 Chỗ code đang chặn hoặc sai

| Chỗ | Vấn đề | Sửa ở |
|---|---|---|
| `src/api.rs:605–621` | Dải mục tiêu và thông báo lỗi (621) ghi cứng | §4.2 |
| `static/app.js:469–487` (481–483) | min/max/step ghi cứng 450/990/5 và 5/8.5/0.5 | §4.2 |
| `src/zh/blueprint.rs:225–228` | HSK4–7 có số phút nhưng danh sách phần rỗng nên đề full bị từ chối; 7–9 chưa có cửa sổ Dịch và Nói | §4.3 |
| `src/ja/blueprint.rs:145–167` | Khối N3/N2/N1 rỗng | §4.3 |
| `src/roadmap.rs:156` | Viết HSK4 = `w_arrange` là **sai**: đề mẫu 2025 câu 65–69 là 看图，用词造句, tức `w_sentence` ✅ | §4.3 |
| `src/roadmap.rs:128–148`, `:1340–1355`, `src/method.rs:184–199` | HSK ≥ 4 và N3–N1 không có `vocabulary` trong kỹ năng chính → 10 phút thẻ/ngày → `new_cap` = 5 từ/ngày | §4.4 |
| `src/zh/validate.rs:358` | Chủ điểm ngữ pháp zh chỉ nhận HSK 1–3 | §4.7 |
| `src/zh/validate.rs:49`, `:298–299` | Cảnh báo theo từng item/từ ("status draft", "HSK1–4 thiếu câu ví dụ") sẽ ra hàng nghìn dòng | §4.7 |
| `src/zh/validate.rs:326–341` | Kiểm chữ thiếu trong bảng chỉ áp cho từ HSK ≤ 3 | §4.7 |
| `src/reports.rs:111`, `:125–157` | `HSK_SYLLABUS_WORDS` ghi cứng; `tally` trả mảng cố định 7 cấp | §4.5 |
| `src/reports.rs:739–746` | JLPT không có mục tiêu điểm phần | §4.5 |
| `src/courses.rs:399–402`, `:426–427` | Mỗi request quét toàn bộ `course_words` (O(bài × từ)) | §4.8 |
| `src/zh/lookup.rs:37–50,87`, `src/ja/lookup.rs:44,169`, `src/zh/grade.rs:41–54` | Dựng lại từ điển hoặc lexicon ở mỗi request, mỗi lần chấm | §4.8 |

Đã đủ, không cần sửa: `src/scoring.rs:65–114` (bảng IELTS raw→band 1.0–9.0), `src/scoring.rs:19–63` (neo TOEIC 5–495), `static/reports.js:139` (trục 0–990 và 0–9), `src/api.rs:668–695,748–753` (HSK 1–9; 7–9 dùng chung đề qua `hsk_band`), `src/method.rs:374–431` (`jlpt_sections` đã có N3/N2/N1), section code HSK/JLPT trong `src/content/model.rs` (đủ cho mọi phần đề ở §2).

---

## 2. Sự thật đề thi theo cấp

### 2.1 TOEIC Listening & Reading ✅ (ETS)

- Nghe 100 câu, khoảng 45': P1 6, P2 25, P3 39, P4 30. Đọc 100 câu, 75': P5 30, P6 16, P7 54 (29 bài đơn + 25 bài nhiều đoạn). Mỗi phần 5–495 điểm, tổng 10–990, bước 5.
- ETS có bản thích ứng nhiều chặng (MSA) với dạng đề khác ◐. Không mô phỏng; chỉ ghi chú trong tài nguyên.
- Ngưỡng CEFR tối thiểu (Nghe/Đọc) ✅: A1 60/60, A2 110/115, B1 275/275, B2 400/385, C1 490/455. Với C1 Đọc, ETS ghi căn cứ còn yếu. Không có C2. Tổng điểm lấy bằng cách cộng hai phần [GĐ]: **A1 120 · A2 225 · B1 550 · B2 785 · C1 945**.
- Thang mốc luyện [GĐ]: 250 → 400 → 550 → 650 → 785 → 860 → 945 → 990.

| Mục tiêu | Độ khó item chủ đạo | Khóa/gói gợi ý |
|---|---|---|
| 250–399 (A2) | 1–2 | Khởi động + nền tảng + NGSL hạng 1–1.000 |
| 400–549 | 2–3 | nền tảng + phần còn lại của NGSL + TSL hạng 1–600 |
| 550–784 (B1) | 3–4 | TSL, BSL đủ + đề full |
| 785–944 (B2) | 4–5 | NAWL + đề full, tốc độ thật |
| 945–990 (C1) | 5 | C1/C2 + đề khó, luyện bẫy P5/P7 |

Bảng này thay `recommended_courses` (`src/method.rs:202–209`, hiện chỉ tách ở mốc 600) và là `difficulty_band` tiếng Anh trong `src/levels.rs`.

### 2.2 IELTS ◐ (bên thứ ba dẫn ielts.org; không truy cập trực tiếp được ielts.org)

- Nghe 40 câu, khoảng 30' (bản giấy thêm 10' chép phiếu); Đọc 40 câu, 60'; Viết 60' (Task 1 ≥ 150 từ, Task 2 ≥ 250 từ); Nói 11–14'.
- Band 0–9 bước 0,5. Overall: .25 làm tròn lên .5, .75 làm tròn lên band kế tiếp. Bảng raw→band 1.0–9.0 đã có ở `src/scoring.rs:65–114`.
- CEFR ◐: B1 4.0–5.0, B2 5.5–6.5, C1 7.0–8.0, C2 8.5–9.0. IELTS không phủ dưới B1.
- Thang mốc [GĐ]: 3.5 → 4.5 → 5.5 → 6.5 → 7.0 → 8.0 → 9.0. Độ khó item: < 4.0 → 1–2 · 4.0–5.0 → 2–3 · 5.5–6.5 → 3–4 · 7.0–8.0 → 4–5 · ≥ 8.5 → 5.
- Mục tiêu 8.5–9 cần: bài đọc học thuật khó (độ khó 5), bài mẫu Viết/Nói band 8.5–9, từ NAWL và C1/C2.

### 2.3 Cận dưới và người mới bắt đầu

| Phương án | Ưu | Nhược |
|---|---|---|
| **PA-B1 (khuyến nghị)**: hạ cận dưới về 250 / 3.0. Giai đoạn Khởi động tự bật (≤ 400 / ≤ 4.0 / ước tính < A2), gồm gói nền tảng có sẵn + **gói độ khó 1 mới** (150 câu + 40 task) + khóa NGSL hạng 1–1.000 | Dùng lại `phase_plan` (`src/roadmap.rs:102–126`) và gói nền tảng; không thêm kỳ thi | Phải soạn gói độ khó 1 |
| PA-B2: thêm kỳ thi riêng (TOEIC Bridge hoặc "Tiếng Anh A1–A2") | Khớp với bài thi dành cho người mới | Thêm `Exam` mới chạm DB, lộ trình, báo cáo, chấm điểm; số người Việt thi TOEIC Bridge chưa rõ ❓ |
| PA-B3: giữ 450, người yếu tự chọn gói nền tảng | Không tốn công | Không đáp ứng yêu cầu "từ thấp nhất" |

Giai đoạn Khởi động vẫn bật khi còn dưới 8 tuần, nhưng rút xuống 2–3 tuần đầu. Giai đoạn Nền tảng hiện chỉ bật khi còn từ 8 tuần trở lên.

### 2.4 HSK 3.0 cấp 4–6 và 7–9

Nguồn: đề mẫu chính thức `HSK3.0.zip` (`local/hsk-sample/pdf/*样卷*.txt`; chỉ đọc cấu trúc ✅). Điểm và thời gian lấy từ chinesetest.cn ✅, trừ chỗ có đánh dấu khác. Số liệu cấp 1–3 và HSKK ở CHINESE_PLAN §2.5.

| Cấp | Nghe | Đọc | Viết | Dịch / Nói | Số câu · thời gian | Điểm |
|---|---|---|---|---|---|---|
| HSK4 | 32: 1–14, 15–32 (4 phương án) | 32 / 30': 33–42 chọn từ điền trống (2 nhóm, mỗi nhóm có 1 phương án nhiễu); 43–57 chọn đáp án; 58–64 chọn câu điền trống | 6 / 25': 65–69 nhìn tranh, dùng từ đặt câu; 70 viết đoạn ≥ 80 chữ | – | 70 câu · 80' ✅ (đề mẫu ~85', kể cả thời gian điền thông tin) | 300, đạt 180 ✅, hiệu lực 2 năm |
| HSK5 | 35: 1–19, 20–35 | 35 / 35': 36–45 điền trống trong đoạn; 46–55 sắp xếp đoạn (段落排序); 56–70 đọc hiểu | 2 / 40': 71 viết theo 4 tranh ≥ 100 chữ; 72 luận theo chủ đề ≥ 200 chữ | – | 72 câu · 105' ◐ (đề mẫu ~110') | 300 ✅; đạt 180 ◐ (chinesetest không ghi) |
| HSK6 | 40: 1–8 chọn ý khớp nội dung nghe; 9–28; 29–40 | 40 / 40': 41–50 chọn từ điền trống; 51–60 chọn câu điền trống (1 câu nhiễu); 61–80 đọc hiểu | 2 / 45': 81 văn bản ứng dụng ≥ 150 chữ; 82 luận ≥ 300 chữ | – | 82 câu · 120' ◐ (đề mẫu ~125') | 300 ✅; đạt 180 ◐ |
| 7–9 (đề chung) | 40 / ~33': 1–10 đúng/sai so với bài nghe; 11–22 và 23–40 chọn hoặc điền | 40 / 50': 41–61 chọn; 62–66 sắp xếp đoạn (1 đoạn nhiễu); 67–80 trả lời ngắn ≤ 10 chữ | 2 / 55': 81 mô tả biểu đồ ≥ 200 chữ (15'); 82 luận ≥ 600 chữ (40') | Dịch 4 / ~42': 83–84 dịch viết (35'), 85–86 dịch nói. Nói 5 / ~20': 87 应用读说 (3'), 88–90 nghe rồi trả lời (2'/câu), 91 nêu quan điểm (3') | 91 câu · ~200' (tài liệu cũ ghi 98 câu / 210' ◐) | Không đỗ/trượt; 5 điểm phần + xếp mức 未达到七级/七级/八级/九级 ✅; ngưỡng xếp mức và thang mỗi phần ❓; chỉ thi trên máy ◐ |

Câu trắc nghiệm có 4 phương án A–D. Kỳ HSK 3.0 đầu tiên áp dụng toàn cầu là 13/12/2026 ◐. Đề mẫu dùng tranh; app hiện mô tả tranh bằng chữ (`data`, `image_description`), nên giữ cách này.

**Ánh xạ phần đề → section code** (đã có trong `src/content/model.rs`, không cần thêm mã):
- HSK4: Nghe `l_dialog` (1–14) và `l_long` (15–32) ◐ (đề mẫu không kèm lời thoại; suy từ phương án). Đọc `r_gap`, `r_passage`, `r_sentence`. Viết `w_sentence` (task, 65–69), `w_short` (70).
- HSK5: `l_dialog`, `l_long` ◐; `r_gap`, `r_order`, `r_passage`; `w_pic_story`, `w_essay`.
- HSK6: `l_dialog` (1–8) ◐, `l_long` (9–40); `r_gap`, `r_sentence`, `r_passage`; `w_practical`, `w_essay`.
- 7–9: `l_judge`, `l_long` + `l_entry`; `r_passage`, `r_order`, `r_short`; `w_chart`, `w_topic`; `t_written`, `t_oral`; `s_explain` (87 ◐), `s_respond` (88–90), `s_view` (91).

**HSKK** (khung đã có ở `src/zh/blueprint.rs:303–332`): mỗi đề HSKK4–6 có 5 câu (2 nghe rồi kể lại `s_retell`, 1 tả tranh `s_picture`, 2 trả lời `s_answer`), thời gian 20/23/23' ◐. Phần Nói của 7–9 nằm trong đề chính. Cần 2 bộ mỗi cấp, tức 10 task/cấp.

### 2.5 JLPT N3–N1

- Điểm đạt ✅ (jlpt.jp và PDF thống kê 2024): N3 95/180, N2 90/180, N1 100/180; mỗi phần phải đạt ít nhất 19/60. Ba phần chấm là 言語知識（文字・語彙・文法）, 読解, 聴解, khớp với `src/ja/blueprint.rs:169–208`.
- Khối giờ: N3 30' · 70' · 40' ✅ (3 khối); N2 105' · 50' ◐; N1 110' · 55' ✅ (2 khối).
- Số câu theo đề 12/2026 ◐ (đếm từ passjapanese; chi tiết từng mondai ở JAPANESE_PLAN §2.6): N3 文字・語彙 35 · 文法 22 · 読解 16 · 聴解 28 = 101; N2 30 · 21 · 20 · 30 = 101; N1 25 · 19 · 22 · 30 = 96.
- Section code đã có: `v_yomi … v_yoho`, `g_keishiki`, `g_kumitate`, `g_bunsho`, `r_tanbun … r_joho`, `l_kadai … l_togo`. JLPT không có phần Viết/Nói, nên không cần task.

### 2.6 Khối lượng nội dung cần có

| Cấp | Từ mới | Chữ / kanji | Ngữ pháp | Item (câu) | Task |
|---|---|---|---|---|---|
| HSK4 | 997 | 441 chữ nhận diện, 150 chữ viết | 76 | 192 (3 bộ × 64) | 15 `w_sentence` + 3 `w_short` + 10 HSKK4 |
| HSK5 | 1.595 | 431, 150 viết | 71 | 210 (3 × 70) | 6 + 10 HSKK5 |
| HSK6 | 1.794 | 413, 150 viết | 67 | 240 (3 × 80) | 6 + 10 HSKK6 |
| HSK 7–9 | 5.585 | 1.148, 500 viết | 148 | 240 (3 × 80) | 33 (3 bộ × [2 viết + 4 dịch + 5 nói]) |
| N3 | ~1.710 (1.797 trừ phần đã có) | 367 | 101 (OpenJLPT) – 132 (Hanabira) | 303 (3 × 101) | – |
| N2 | ~1.820 | 367 | 123 – 191 | 303 | – |
| N1 | ~3.390 | 1.232 | 123 – 245 | 288 (3 × 96) | – |
| EN Khởi động | phần thiếu của NGSL hạng 1–1.000 ❓ | – | dùng chủ điểm sẵn có | 150 (độ khó 1) | 40 |
| EN tầm trung | phần thiếu của NGSL/TSL/BSL (~2.900; chưa trừ trùng TSL–BSL ◐) | – | – | đề TOEIC full thứ 2 (200) + 1 đề IELTS L/R (80) + 100 câu P3/P4/P7 độ khó 3–4 | 32 bài mẫu IELTS W/S theo band |
| EN đỉnh | phần thiếu của NAWL (~600) + C1/C2 (Octanove ~2.100; chưa đo phần trùng ❓) | – | – | 150 (độ khó 5) | 8 bài mẫu band 8.5–9 |

---

## 3. Nguồn dữ liệu (nguồn trước)

### 3.1 Chính sách giấy phép

- **Vào kho**: CC0/PD, CC BY (2.0 FR, 4.0…), CC BY-SA (3.0/4.0), MIT, BSD, Unicode-3.0. Wiktionary (CC BY-SA 4.0 + GFDL) dùng theo nhánh CC BY-SA.
- File dẫn xuất có bất kỳ trường nào từ nguồn BY-SA thì phát hành **CC BY-SA 4.0** (dữ liệu BY-SA 3.0 chuyển lên 4.0 là hợp lệ). Danh sách các file này và phần ghi công **sinh tự động từ `src`** (§4.6) vào README, giữa hai marker.
- **Không vào kho**: GPL (FVDP, chờ §7-1; CC BY-SA 4.0 chỉ tương thích một chiều sang GPLv3, nên không được trộn vào file BY-SA), NC, ND, UNKNOWN (`nikl-vocab` thuộc phần tiếng Hàn).
- **Ngoại lệ đã có**: dữ liệu nét chữ (`makemeahanzi` LGPL-3.0 + Arphic, `kanjivg` CC BY-SA 3.0) nằm trong file riêng `content/{zh,ja,ko}/strokes/`. Giữ như ở commit b5b3749.
- **Audio**: xét giấy phép từng file. Với Tatoeba, chỉ dùng file có trường licence thuộc danh sách trên; trường trống nghĩa là không được dùng ngoài Tatoeba. Không dùng Forvo.
- **Không có giấy phép mở thì chỉ liên kết**: Mazii, Bunpro, JLPT Sensei, ChinesePod, Yoyo, TTMIK, IELTS Liz, đề cũ, giáo trình. Các trang này nằm trong `scripts/collect/sites.json` với `crawl=false`, hoặc ở chế độ `--index` chỉ lưu metadata. Không bao giờ cào nội dung vào kho.

### 3.2 Trường nào lấy từ nguồn, trường nào để AI

| Trường | zh | ja | en | Khi nguồn thiếu |
|---|---|---|---|---|
| Danh sách từ + cấp | `hsk30-haruki` (đại cương 2025) | `jlpt-tanos` (đối chiếu `openjlpt`) | `ngsl`, `nawl`, `tsl`, `bsl` (+ `octanove-c1c2`) | không dùng AI |
| Đọc / phiên âm | pinyin `cc-cedict` / `cvdict` | kana `jmdict-e` | IPA: `kaikki-viwiktionary` (độ phủ ❓), `cmudict` chuyển sang IPA (`auto`) | `auto` theo quy tắc, không AI |
| Từ loại | `hsk30-haruki` | `jmdict-e` | `kaikki-viwiktionary` | `auto` |
| Nghĩa tiếng Việt | `cvdict` (100 %, gốc dịch máy) | `kaikki-viwiktionary` (2–15 %); còn lại AI dịch từ nghĩa Anh (`jmdict-e~ai`) | `kaikki-viwiktionary` (96–99 %), chọn nghĩa phù hợp | `~ai` |
| Hán Việt | `opencidian` (Thiều Chửu, CC0) → `unihan` kVietnamese (lọc âm Nôm) | `kanjidic2` r_type=vietnam (100 %) | – | `manual` |
| Câu ví dụ | `tatoeba-cmn`, sách đọc `hsk30-haruki` | `tatoeba-jpn`, `openjlpt` | `tatoeba-eng` | `ai` (soạn mới) |
| Dịch câu ví dụ | `tatoeba-vie` qua liên kết | `tatoeba-vie` | `tatoeba-vie` | `tatoeba-eng:<id>~ai` (dịch từ bản Anh) |
| Danh sách điểm ngữ pháp | `hsk30-ivankra` (GF0025-2021) | `openjlpt` (+ `hanabira` nếu xác minh được giấy phép ❓) | chủ điểm sẵn có | – |
| Giải thích ngữ pháp | – | – | – | `ai` |
| Văn bản đọc/nghe | sách đọc `hsk30-haruki` (CC BY 4.0), Wikipedia zh (BY-SA) | Wikipedia ja (BY-SA); Aozora Bunko (PD theo từng tác phẩm ◐) cho N1 | VOA Learning English (PD, trừ bài AP/Reuters/AFP), OneStopEnglish (BY-SA), Simple English Wikipedia (BY-SA) | `ai` |
| Câu hỏi, phương án, lời giải | – | – | – | `ai` |
| Audio | Tatoeba cmn: 0 file dùng được | Tatoeba 27 (CC BY), `kanjialive` (CC BY 4.0), Lingua Libre | Tatoeba 3.843 CC BY + 3.321 CC BY-SA, Lingua Libre, VOA | TTS local (Supertonic) |

Thế nào là "chuẩn hóa": chọn hoặc cắt giá trị có nguồn một cách cơ học (lấy 3 nghĩa đầu, bỏ lượng từ) thì giữ nguyên mã nguồn. Hễ AI viết lại thì phải ghi `~ai`.

### 3.3 Bảng Nguồn: tiếng Trung

| Nguồn (id catalog) | Giấy phép | Trường phủ | Cấp phủ | Cỡ | URL |
|---|---|---|---|---|---|
| `hsk30-haruki` | MIT (sách đọc: CC BY 4.0) | từ, pinyin, từ loại, cấp, chữ nhận diện, chữ viết; 102 sách đọc phân cấp | HSK 1–9 | 10.896 từ không trùng / 11.000 mục; 3.088 chữ; 1.200 chữ viết | github.com/harukicoder/hsk30 |
| `hsk30-ivankra` | MIT | từ theo chuẩn 2021 (`hsk2021`), chữ + WritingLevel, **ngữ pháp GF0025-2021** (file `hsk30-grammar.csv` chưa có trong manifest) | 1–9 | 11.092 từ, 3.000 chữ, ~572 điểm ngữ pháp (48 / 82 / 81 / 76 / 71 / 67 / 148) | github.com/ivankra/hsk30 |
| `cvdict` | CC BY-SA 4.0 | nghĩa Việt (dịch từ CC-CEDICT bằng GPT-4o đã tinh chỉnh, tác giả rà một phần ◐) | mọi từ | 122.597 dòng | github.com/ph0ngp/CVDICT |
| `cc-cedict` | CC BY-SA 4.0 | giản/phồn thể, pinyin, nghĩa Anh | mọi từ | 125.621 mục | mdbg.net (cấm tải bằng script) |
| `unihan` | Unicode-3.0 | kVietnamese (lẫn âm Nôm), kMandarin, số nét, bộ | chữ | – | unicode.org/charts/unihan.html |
| `opencidian` (đề xuất) | dữ liệu CC BY-SA 4.0, code MIT | Hán Việt theo chữ (Thiều Chửu CC0 qua catusf/tudien, rồi Unihan), nghĩa CVDICT, cấp HSK, ghi nguồn từng trường | chữ + từ | ❓ | github.com/OpenCidian/opencidian-data |
| `tatoeba-cmn` + `tatoeba-vie` | CC BY 2.0 FR (audio xét từng file) | câu, liên kết sang câu Việt/Anh | – | 89.611 câu cmn; 798 cặp cmn–vie (667 câu); audio dùng được: 0 (84 file BY-NC) | tatoeba.org/en/downloads |
| `kaikki-viwiktionary` | CC BY-SA 4.0 / GFDL | nghĩa Việt | – | 2.094 mục zh + 3.747 mục cmn có nghĩa | kaikki.org/viwiktionary/rawdata.html |
| `makemeahanzi` | LGPL-3.0+ / Arphic | nét chữ (đang dùng) | – | 9.000+ chữ ◐ | github.com/skishore/makemeahanzi |

**Nghĩa tiếng Việt (zh)**: lấy từ `cvdict` cho mọi từ, tối đa 3 nghĩa đầu, không viết lại. Vì CVDICT là dịch máy, sổ nguồn gắn `quality: "mt"`: báo cáo độ phủ tách riêng cột "nguồn dịch máy" và hàng đợi rà ưu tiên các mục này. Câu ví dụ lấy bản dịch Tatoeba vie khi có; nếu không, AI dịch từ câu Trung kèm bản Anh của Tatoeba.

### 3.4 Bảng Nguồn: tiếng Nhật

| Nguồn | Giấy phép | Trường phủ | Cấp | Cỡ | URL |
|---|---|---|---|---|---|
| `jlpt-tanos` | CC BY | từ, cách đọc, nghĩa Anh, cấp; kanji theo cấp | N5–N1 | từ 673 / 638 / 1.797 / 1.837 / 3.462; kanji 79 / 166 / 367 / 367 / 1.232 [SL] | tanos.co.uk/jlpt/ |
| `jmdict-e` | CC BY-SA 4.0 | kanji, kana, nghĩa Anh, từ loại, thẻ tần suất news1/ichi1/nfXX | – | ~210k mục ◐ | edrdg.org/jmdict/j_jmdict.html |
| `kanjidic2` | CC BY-SA 4.0 | on/kun, nghĩa Anh, **âm Hán Việt** (11.068 chữ), số nét, tần suất | – | 13.108 chữ ◐ | edrdg.org/wiki/index.php/KANJIDIC_Project |
| `kanjivg` | CC BY-SA 3.0 | nét chữ (đang dùng) | – | – | kanjivg.tagaini.net |
| `tatoeba-jpn` + `tatoeba-vie` | CC BY 2.0 FR | câu, furigana, liên kết sang câu Việt/Anh | – | 249.307 câu; 8.485 cặp jpn–vie (6.123 câu); audio dùng được 27 (CC BY 4.0), loại 1.282 file BY-NC | tatoeba.org/en/downloads |
| `kaikki-viwiktionary` | CC BY-SA 4.0 / GFDL | nghĩa Việt | – | 8.477 mục ja | kaikki.org/viwiktionary/ |
| `openjlpt` (đề xuất) | CC BY-SA 4.0 | từ, kanji, ngữ pháp theo cấp; câu ví dụ Tatoeba cho ~93 % số từ; furigana dạng `{漢字|かな}` giống app; không có audio | N5–N1 | từ 674 / 630 / 1.659 / 1.778 / 3.070; kanji 84 / 169 / 387 / 398 / 1.345; ngữ pháp 81 / 98 / 101 / 123 / 123 | github.com/evanclan/OpenJLPT |
| `hanabira` (đề xuất, chờ xác minh) | CC BY 4.0 ◐ (giấy phép của repo nội dung ❓) | danh sách ngữ pháp | N5–N1 | 828 điểm (136 / 124 / 132 / 191 / 245) | hanabira.org |
| `kanjialive` (đề xuất) | CC BY 4.0 | audio giọng người (nam, nữ) đọc ví dụ kanji, nghĩa Anh | 1.235 kanji | 10.187 file (bản v2.3 đã chuyển audio sang liên kết online ◐) | github.com/kanjialive/kanji-data-media |
| `tu-dien-nhat-viet` (bunchaway, chờ §7-2) | CC BY-SA 4.0, nhưng chỉ ghi trong README, không có file LICENSE; nguồn gốc nghĩa chưa rõ ❓ | nghĩa Việt | – | ~218k mục khớp JMdict ◐ | github.com/bunchaway/tu-dien-nhat-viet |

**Nghĩa tiếng Việt (ja)**, theo thứ tự ưu tiên:
1. `kaikki-viwiktionary`, khi khớp cả kanji lẫn kana.
2. AI dịch từ nghĩa Anh của JMdict/tanos (`jmdict-e:<seq>~ai`), giữ draft. Cách này chiếm 85–98 % ở N3–N1.
3. Nếu §7-2 chọn dùng bunchaway thì đặt nguồn này trước bước 2.

Kanji: Hán Việt lấy từ `kanjidic2` (phủ 100 %); nghĩa Việt gồm âm Hán Việt và một nghĩa ngắn do AI dịch từ nghĩa Anh.

### 3.5 Bảng Nguồn: tiếng Anh

| Nguồn | Giấy phép | Trường phủ | Cấp | Cỡ | URL |
|---|---|---|---|---|---|
| `ngsl` | CC BY-SA 4.0 (trang chủ ghi "Creative Commons, kể cả thương mại" ◐) | lemma, hạng, tần suất, họ từ, định nghĩa Anh | A1–B2 ◐ | 2.809 | newgeneralservicelist.com |
| `nawl` | như trên | từ học thuật | B2–C1 ◐ | 960 | như trên |
| `tsl` | như trên | từ TOEIC | TOEIC | 1.200–1.250 | như trên |
| `bsl` | như trên | từ kinh doanh | – | 1.700–1.744 | như trên |
| `ngsl-s`, `ndl` (đề xuất) | như trên | từ khẩu ngữ / từ chuyên ngành | – | 721 / 874 | như trên |
| `octanove-c1c2` (đề xuất) | CC BY-SA 4.0 | từ C1/C2 | C1–C2 | ~2.136 | github.com/openlanguageprofiles/olp-en-cefrj |
| `cefrj-wordlist` (chờ §7-3) | không phải CC; dùng miễn phí cả nghiên cứu lẫn thương mại nếu ghi nguồn (Tono Lab, TUFS) | nhãn CEFR A1–B2 | A1–B2 | 7.815 (1.165 / 1.416 / 2.451 / 2.783) | cefr-j.org/download.html |
| `kaikki-viwiktionary` | CC BY-SA 4.0 / GFDL | nghĩa Việt, phát âm (độ phủ ❓) | – | 119.590 mục en | kaikki.org/viwiktionary/ |
| `tatoeba-eng` + `tatoeba-vie` | CC BY 2.0 FR | câu; audio 3.843 CC BY + 3.321 CC BY-SA (loại 835.382 file CC BY-NC-ND) | – | 2.052.417 câu; 23.285 cặp eng–vie (19.744 câu) | tatoeba.org/en/downloads |
| `cmudict` (đề xuất) | BSD-2 ◐ | phát âm ARPAbet, chuyển sang IPA (`auto`) | – | ~135k ◐ | github.com/cmusphinx/cmudict |
| `voa-le` (đề xuất) | PD, trừ nội dung AP/Reuters/AFP | bài đọc/nghe phân cấp + audio | A2–B2 ◐ | – | learningenglish.voanews.com |
| `onestopenglish` (đề xuất) | CC BY-SA 4.0 | 189 bài × 3 cấp (sơ, trung, cao) | A2–C1 ◐ | 567 văn bản | kho corpus OneStopEnglish trên GitHub ◐ (cần ghim URL) |
| `simplewiki` (đề xuất) | CC BY-SA 4.0 | văn bản đơn giản | B1–B2 | – | simple.wikipedia.org |
| `ielts-ai-dataset` (tùy chọn) | CC BY 4.0 | đề IELTS do AI sinh | – | ❓ | github.com/LuchoBazz/ielts-ai-dataset |
| `fvdp-en-vi` (chờ §7-1) | GPL-2.0+ | nghĩa Việt, IPA | – | ~109.000 mục | vi.wiktionary.org (trang FVDP) |

**Nghĩa tiếng Việt (en)**: lấy từ `kaikki-viwiktionary`, chọn nghĩa khớp với định nghĩa Anh trong danh sách từ (chỉ chọn thì vẫn là nguồn; viết gọn lại thì ghi `~ai`). Phần còn thiếu (1–4 %) do AI dịch. Câu ví dụ là câu Tatoeba eng có ≤ 15 từ và chứa từ đích; bản dịch lấy từ Tatoeba vie, nếu không có thì AI dịch.

### 3.6 Đã loại

| Nguồn | Lý do |
|---|---|
| `ozaq99/JLPT_exam` | giấy phép không rõ |
| `SureshSurkheti/jlpt-practice` | không có giấy phép, có dấu hiệu chép đề thật |
| `Make-dream-clear/hsk4-mock-exam` | CC BY-NC-SA, có đề thi thật |
| Tadoku (sách đọc tiếng Nhật) | CC BY-NC-ND 4.0 → chỉ liên kết |
| Audio CK của Tatoeba (tiếng Anh) | CC BY-NC-ND 3.0 → chờ §7-4 |
| Forvo, Mazii, Bunpro, JLPT Sensei, giáo trình, đề cũ | không có giấy phép mở → chỉ liên kết |

Kết luận: không có kho câu hỏi mở đáng tin, nên mọi câu hỏi đều tự soạn.

### 3.7 Độ phủ đo trước khi AI lấp [SL]

Đo bằng script trong scratchpad trên dữ liệu `local/sources/`, ngày 23/12/2026.

**HSK** (đại cương 2025, đếm từ không trùng):

| Chỉ số | 1 | 2 | 3 | 4 | 5 | 6 | 7–9 |
|---|---|---|---|---|---|---|---|
| Số từ | 300 | 198 | 499 | 997 | 1.595 | 1.794 | 5.585 |
| Có nghĩa CVDICT | 100 % | 100 | 100 | 100 | 100 | 100 | 100 |
| Có nghĩa viwiktionary | 24 | 11 | 10 | 8 | 6 | 4 | 3 |
| Có câu Tatoeba ≤ 40 ký tự | 100 | 100 | 98 | 97 | 95 | 87 | 62 |
| … câu có bản Anh | 100 | 99 | 98 | 94 | 91 | 78 | 51 |
| … câu có bản Việt | 73 | 61 | 43 | 30 | 15 | 9 | 4 |
| … câu có audio (đều BY-NC, không dùng) | 33 | 18 | 9 | 5 | 2 | 1 | 0 |
| Chữ nhận diện mới | 246 | 125 | 284 | 441 | 431 | 413 | 1.148 |

**JLPT** (danh sách tanos):

| Chỉ số | N5 | N4 | N3 | N2 | N1 |
|---|---|---|---|---|---|
| Số từ | 673 | 638 | 1.797 | 1.837 | 3.462 |
| Đã có trong app | 99 % | 97 | 5 | 1 | 2 |
| Có nghĩa viwiktionary | 15 | 6 | 4 | 2 | 2 |
| Có câu Tatoeba | 99 | 98 | 99 | 88 | 85 |
| … câu có bản Việt | 83 | 69 | 69 | 15 | 24 |
| … câu có audio (phần lớn BY-NC) | 51 | 28 | 21 | 3 | 6 |
| Kanji | 79 | 166 | 367 | 367 | 1.232 |
| Có Hán Việt KANJIDIC2 | 100 | 100 | 100 | 100 | 100 |

**Tiếng Anh** (kho app có 8.331 từ riêng): app đã có 57 % NGSL, 38 % NAWL, 48 % TSL, 36 % BSL; viwiktionary có nghĩa Việt cho lần lượt 99 / 99 / 96 / 97 % số từ của các danh sách này.

### 3.8 Đề xuất bổ sung catalog

Agent collect sở hữu `scripts/collect/*`; mục này chỉ là đề xuất.

| Id đề xuất | Cần cho đợt | Ghi chú |
|---|---|---|
| `hsk30-ivankra`: thêm `hsk30-grammar.csv` | L1A | ngữ pháp GF0025 |
| `hsk30-haruki`: thêm corpus sách đọc | L1B | CC BY 4.0, 102 cuốn |
| `opencidian` | L1A | Hán Việt theo chữ |
| `openjlpt` | L1C | ngữ pháp N3–N1, furigana |
| `hanabira` | L1C | chỉ thêm sau khi xác minh giấy phép repo ❓ |
| `octanove-c1c2`, `ngsl-s`, `ndl`, `cmudict` | L1E, L3E | |
| `voa-le`, `onestopenglish`, `simplewiki` | L1F | văn bản đọc |
| `kanjialive` | L4B | audio |
| `tu-dien-nhat-viet`, `cefrj-wordlist`, `ielts-ai-dataset` | sau khi chốt §7 | |

Khi thiếu nguồn, importer báo lỗi rõ: "thiếu nguồn `<id>`: chạy `node scripts/collect/collect.cjs --only <id>`". Nguồn đề xuất mà chưa có trong catalog thì importer bỏ qua và ghi vào báo cáo độ phủ.

---

## 4. Thay đổi code

### 4.1 Mô hình cấp chung

| Phương án | Ưu | Nhược |
|---|---|---|
| **PA1 (khuyến nghị)**: bảng tĩnh `src/levels.rs` + `GET /api/levels`. Các hàm cũ thành lớp vỏ gọi vào bảng: `hsk_band`, `item_in_level`, `check_jlpt_level` (`src/api.rs:668–683`), `exam_level` (`src/roadmap.rs:433`), `jlpt_n` (`src/method.rs:99`), `hsk_level` (`src/reports.rs:105`) | Rust và UI dùng chung một nguồn sự thật; có unit test; thêm TOPIK chỉ cần thêm một mục | Đổi dải phải build lại (dải thi hiếm khi đổi) |
| PA2: vá từng chỗ (api.rs, app.js, method.rs…) | Ít dòng nhất nếu chỉ đổi TOEIC/IELTS | Logic trùng giữa Rust và JS; mỗi kỳ thi mới lại phải vá 6–8 chỗ; thông báo lỗi dễ lệch |
| PA3: `content/levels.json` nạp khi khởi động | Sửa không cần build | Dải cấp là luật nghiệp vụ gắn với code (`hsk_band`, thứ tự JLPT ngược); phải thêm schema + validator; lỗi dữ liệu thành lỗi runtime |

`src/levels.rs` gồm (mô tả, không phải code):
- Với mỗi kỳ thi: `kind` (`score` | `level`), `min`, `max`, `step`, `default`, `milestones`, `cefr` (ngưỡng → nhãn), `starter_below` (cận bật Khởi động).
- Kỳ thi theo cấp có danh sách `Level { value, label_vi, paper, rank, cefr }`:
  - `paper` gộp các cấp thi chung một đề: HSK 7/8/9 → 7; TOPIK I/II xem KOREAN_PLAN.
  - `rank` tăng theo độ khó; với JLPT là 6 − n, như `ja::rank`.
- Các hàm:
  - `validate_target(exam, t)`: thông báo lỗi sinh từ bảng.
  - `paper`, `rank`, `cefr`, `milestones_between`, `is_starter`.
  - `difficulty_band(exam, t)`: zh/ja gọi lại `src/zh/blueprint.rs:365` và `src/ja/validate.rs:42`; en dùng bảng ở §2.1–2.2.
- `routes()` có `GET /api/levels`, được merge cùng các module khác ở `src/api.rs:244–256`.

Hợp đồng API (để L0A, L0B, L0C chạy song song):
```json
GET /api/levels
{"exams":[
 {"exam":"toeic","kind":"score","min":250,"max":990,"step":5,"default":750,"starter_below":400,
  "milestones":[250,400,550,650,785,860,945,990],
  "cefr":[{"from":120,"label":"A1"},{"from":225,"label":"A2"},{"from":550,"label":"B1"},{"from":785,"label":"B2"},{"from":945,"label":"C1"}]},
 {"exam":"ielts","kind":"score","min":3.0,"max":9.0,"step":0.5,"default":6.5,"starter_below":4.0,
  "milestones":[3.5,4.5,5.5,6.5,7.0,8.0,9.0],
  "cefr":[{"from":4.0,"label":"B1"},{"from":5.5,"label":"B2"},{"from":7.0,"label":"C1"},{"from":8.5,"label":"C2"}]},
 {"exam":"hsk","kind":"level","default":3,"levels":[{"value":1,"label":"HSK 1","paper":1}, "…",
  {"value":7,"label":"HSK 7","paper":7,"note":"Đề chung 7–9"},{"value":8,"label":"HSK 8","paper":7},{"value":9,"label":"HSK 9","paper":7}]},
 {"exam":"jlpt","kind":"level","default":4,"levels":[{"value":5,"label":"N5","paper":5}, "…", {"value":1,"label":"N1","paper":1}]}
]}

GET /api/sources   → [{"id","title","licence","licence_url","url","attribution","quality"}]
Course word JSON    → thêm "src": {"<trường>": "<mã nguồn>"}, ví dụ thêm "src"/"vi_src", có thể có "reviewed_by", "drill"
```

### 4.2 Mục tiêu, validate hồ sơ, UI

- `profile_put` (`src/api.rs:605–621`) gọi `levels::validate_target`; thông báo lỗi lấy từ bảng, ví dụ "TOEIC 250–990 (bước 5)".
- Đổi kỳ thi hoặc cấp vẫn xóa ước tính như `level_bound` (`src/api.rs:630–632`). Hạ mục tiêu xuống dưới `starter_below` thì lần dựng lộ trình kế tiếp bật giai đoạn Khởi động; không cần cột DB mới.
- `renderProfile` (`static/app.js:469–487`):
  - Đọc `/api/levels` một lần mỗi phiên.
  - Ô số lấy min/max/step/default từ API; bỏ hằng số ở 481–483.
  - Hàng chip mốc (`milestones`), bấm vào để điền.
  - Dòng gợi ý "≈ B1 (ETS)" theo bảng `cefr`.
  - Select HSK/JLPT dựng từ `levels`, giữ chú thích "Đề chung 7–9".
- Thẻ từ hiện dòng nguồn nhỏ, ví dụ "Nghĩa: CVDICT · Ví dụ: Tatoeba #… · Dịch: AI (chưa rà)". Huy hiệu draft đã có (`static/app.js:2440`, `:2923`), nay mở rộng sang zh và en.

### 4.3 Blueprint đề thử theo cấp

- `src/zh/blueprint.rs`:
  - Thêm `HSK4`, `HSK5`, `HSK6`, `HSK79` theo bảng §2.4, cùng kiểu `item(...)`/`task(...)` như HSK1–3 (xem `src/zh/blueprint.rs:196–218`), rồi gắn vào `PAPERS` (225–228).
  - Cấp 7–9 thêm hai cửa sổ Dịch (~42') và Nói (~20') ngoài `p(7,33,50,55,…)`.
  - Điểm 7–9: 5 phần; thang mỗi phần ❓ nên tạm dùng 0–100/phần [GĐ]. Không đỗ/trượt (giữ pass = `None`).
- `src/roadmap.rs:156`: đổi `("writing",4)` thành `w_sentence`, `w_short`.
- `src/ja/blueprint.rs:145–167`:
  - Điền mondai N3 (3 khối), N2 và N1 (2 khối) theo JAPANESE_PLAN §2.6.
  - Điểm phần và điểm đạt đã đúng.
  - `checked()` phải pass với tổng câu 101 / 101 / 96.
- `src/tests_api.rs:354` (`hsk_full_ready`) và `:696` (`jlpt_full_ready`): thêm ca cho cấp 4–7 và N3–N1, dùng fixture. Đề full chỉ mở khi mỗi phần đủ item (cơ chế sẵn có).
- Đề TOEIC/IELTS không phụ thuộc cấp, nên `en_duration` (`src/tests_api.rs:287`) không đổi.

### 4.4 Nhịp lộ trình cho kho từ lớn

Tính nhanh [SL/GĐ]: học hết 5.585 từ HSK 7–9 trong 12 tháng cần 15,3 từ/ngày. Theo công thức `new_cap = phút × 5 / 10` (`src/method.rs:184–191`), như vậy cần khoảng 31 phút thẻ mỗi ngày. Hiện cấp cao chỉ được 10 phút (`src/roadmap.rs:1340–1355`), tức 5 từ/ngày, nên mất khoảng 1.117 ngày.

| Phương án | Ưu | Nhược |
|---|---|---|
| **PA-N1 (khuyến nghị)**: đưa `vocabulary` vào kỹ năng chính (`src/roadmap.rs:128–148`) khi số từ còn thiếu ở cấp mục tiêu (`level_words`, `src/reports.rs:161–214`) vượt ngưỡng [GĐ: 150]. Tỷ lệ từ vựng trong `day_mix` (`src/method.rs:230–243`) tính từ `new_words_per_day(missing, from, exam_date)` (`src/roadmap.rs:178`). Nâng trần `new_word_ceiling` (`src/method.rs:194–199`) lên 30 cho HSK ≥ 5 và N2–N1 | Bám đúng phần người học còn thiếu; tự giảm khi đã thuộc | Công thức phức tạp hơn; cần test nhịp cho nhiều kịch bản |
| PA-N2: bảng tỷ lệ từ vựng tĩnh theo cấp (HSK4 0,25 … 7–9 0,4) | Đơn giản | Không biết người học đã thuộc gì; người đã thuộc vẫn bị ép học từ |
| PA-N3: chế độ "Tăng tốc từ vựng" do người học tự bật | Người học tự kiểm soát | Thêm UI; ai không bật vẫn tụt nhịp |

Bổ sung cho PA-N1:
- Trong mỗi cấp, học theo thứ tự tần suất: zh theo số lần xuất hiện trong Tatoeba cmn và sách đọc `hsk30-haruki`; ja theo thẻ ưu tiên của JMdict (news1/ichi1/nfXX); en theo hạng NGSL/NAWL/TSL/BSL. Mỗi bài 20–25 từ trong cùng dải tần suất (`build_lexicon` tự gom bài, như cách gom HSK1–3 hiện nay).
- Phần đuôi (40 % từ tần suất thấp nhất của HSK 7–9 và N1 [GĐ]) học dạng **chỉ nhận diện**: thẻ nhìn từ → nghĩa, không gõ, không viết. Dùng trường tùy chọn `drill: "recognize"` trên course word.
- Nếu không kịp ngày thi, lộ trình hiện ETA "đủ từ cấp mục tiêu vào ngày X" và gợi ý tăng số phút hoặc dời ngày thi (qua `gate_state`, `src/roadmap.rs:1457`).
- Thêm giai đoạn Khởi động (§2.3) vào `phase_plan` (`src/roadmap.rs:102–126`); `recommended_courses` (`src/method.rs:202–209`) đổi theo bảng §2.1.

### 4.5 Báo cáo

- `src/reports.rs:111`: thay `HSK_SYLLABUS_WORDS` bằng số từ đếm theo cấp từ nội dung; số liệu đại cương để hiển thị lấy từ `levels.rs`. `tally` (`:125–157`) trả `Vec<LevelWords>` theo `levels::levels(exam)` thay cho mảng 7 cấp (JLPT có 5, TOPIK có 6).
- HSK 7–9: hiện 5 điểm phần và **mức ước tính** 七/八/九级 theo % điểm đề thử: 七 ≥ 60 %, 八 ≥ 70 %, 九 ≥ 80 % [GĐ], kèm ghi chú "ngưỡng chính thức chưa công bố". `hsk_part_target` (`:801–809`) thêm phần Dịch và Nói.
- JLPT N3–N1 (`src/reports.rs:739–746`, hiện trả `None`): mục tiêu mỗi phần = max(19, ⌈điểm đạt / 3⌉), tức N3 32, N2 30, N1 34 trên 60 [GĐ]. Phần nào dưới 19 thì cảnh báo đỏ.
- Tiếng Anh: nhãn CEFR cạnh điểm ước tính; độ phủ từ tính theo từng danh sách NGSL/NAWL/TSL/BSL/C1–C2 (mở rộng `:766–776`).

### 4.6 Ghi nguồn theo trường (schema)

Hiện chưa định dạng nào có trường nguồn. `CourseWord` (`src/courses.rs:59–77`), `JaWord` (`:82–114`), `ZhWord` (`:136–157`) và câu ví dụ `JaExample` (`:128–132`), `ZhExample` (`:160–164`) đều có `deny_unknown_fields`.

| Phương án | Ưu | Nhược |
|---|---|---|
| **PA-a (khuyến nghị)**: trường `src` (map tên trường → mã nguồn) nằm ngay trong thực thể; mỗi câu ví dụ có `src` + `vi_src`; thêm `reviewed_by` | Dữ liệu đi cùng nguồn, không lệch nhau; validator kiểm trong một lượt; UI hiện được nguồn từng từ | JSON lớn thêm ~10–15 % [GĐ]; phải sửa các struct có `deny_unknown_fields` (thêm trường kiểu `serde(default)`) |
| PA-b: file riêng `*.src.json` (id → trường → nguồn) | Không đụng struct | Hai file phải đồng bộ; đổi id là mất nguồn; validator phải nối hai file |
| PA-c: một trường `source` + danh sách `ai_fields` | Đơn giản | Không diễn tả được mục lấy từ nhiều nguồn (nghĩa CVDICT, câu Tatoeba, bản dịch AI) |

**Mã nguồn** (theo PA-a) có dạng `<catalog_id>[:<ref>][~ai]` hoặc một trong `ai` | `manual` | `auto` | `legacy`:
- Ví dụ: `cvdict`; `tatoeba-cmn:1234567`; `jmdict-e:1358280~ai` (AI dịch từ nghĩa Anh của mục đó).
- `auto`: suy ra tất định từ các trường có nguồn, ví dụ Hán Việt của từ ghép từ âm từng chữ.
- `manual`: người gõ tay.
- `legacy`: nội dung có trước kế hoạch này; là giá trị mặc định khi thiếu `src`.

**Phạm vi áp dụng**:
- `CourseWord`, kể cả phần `zh`/`ja`; khóa lồng viết dạng `zh.hanviet`, `ja.kana`.
- `ZhChar` (`src/zh/hanzi.rs`) và `JaKanji` (`src/ja/kanji.rs:34`).
- Chủ điểm và bài tập ngữ pháp (`src/grammar.rs`).
- `Item`/`Task` (`src/content/model.rs:169–171`): ghi nguồn cho `passage`, `transcript`, `questions`.
- `Resource` (`src/content/model.rs:604–618`): thêm `levels` tùy chọn để lọc tài nguyên theo cấp.

**Sổ nguồn** `content/sources.json`: do `scripts/import/registry.cjs` sinh từ `catalog.json` và `manifest.json`. Mỗi mục có id, tên, giấy phép, URL giấy phép, câu ghi công, `quality` (CVDICT là `mt`), sha256 và ngày tải của từng file đã dùng. Rust nạp sổ này ở `src/content/mod.rs` để kiểm `src` và phục vụ `GET /api/sources`.

### 4.7 Luật validator mới

1. Khóa trong `src` phải là trường có thật của thực thể; giá trị đúng cú pháp; `<catalog_id>` có trong sổ nguồn; giấy phép thuộc danh sách §3.1. Sai thì **lỗi**.
2. Mục có `ai` hoặc `~ai` mà `status` khác `draft` và không có `reviewed_by`: **lỗi**.
3. Mục mới (có `src`) mang `status: reviewed` mà `reviewed_by` trống: **lỗi**. Mục `legacy` giữ luật cũ.
4. Câu ví dụ phải chứa từ đích: zh/ja khớp chuỗi con sau chuẩn hóa, không bị một từ dài hơn trong danh sách che mất; en khớp lemma. Sai thì **lỗi**. Luật khớp pinyin/furigana giữ nguyên.
5. Chủ điểm ngữ pháp zh nhận cấp 1–7 (`src/zh/validate.rs:358`); ja giữ 1–5.
6. Cảnh báo **gộp theo cấp và loại**, ví dụ "HSK4: 31 từ thiếu câu ví dụ", "HSK5: 210 item draft". Danh sách chi tiết chỉ in khi chạy `validate --verbose`. Luật này thay cho `src/zh/validate.rs:49` và `:298–299`.
7. Kiểm chữ thiếu trong bảng chữ (`src/zh/validate.rs:326–341`) áp cho mọi cấp.
8. File nội dung nào có dữ liệu BY-SA đều phải có trong danh sách README sinh tự động (`scripts/import/attribution.cjs --check`).
9. **Báo cáo độ phủ**: `exam_english stats --provenance [--lang] [--level] [--json]` in % từng trường có nguồn / `auto` / `ai` / thiếu / đã rà, theo cấp. Cột "nguồn dịch máy" tách riêng.

### 4.8 Hiệu năng

Ước tính sau mở rộng [GĐ]: ~41k course word (zh ~11k + 1,2k thẻ viết tay; ja ~8,4k + ~2,2k thẻ kanji; en ~18,5k). JSON nội dung ~27–30 MB, bộ nhớ ~80–90 MB ❓, dữ liệu nét chữ ~6–7 MB mỗi ngôn ngữ. Chưa đo bản release, vì không được build lại khi server đang chạy ❓.

- **Ngân sách** [GĐ]: khởi động (nạp + validate) ≤ 2 s ở bản release; RSS ≤ 300 MB; `validate` bản debug ≤ 10 s (hiện 3,2 s). Đo lại cuối mỗi đợt.
- **Chỉ mục mới** trong `Library` (`src/content/mod.rs:31–36`): `words_by_lesson`, `lessons_by_course`. `src/courses.rs:399–402` và `:426–427` khi đó chuyển từ O(bài × từ) xuống O(số từ của khóa).
- **Cache dựng một lần** lúc nạp (`OnceLock` trong `Library`): từ điển tra cứu (`src/zh/lookup.rs:37–50,87`, `src/ja/lookup.rs:44,169`) và lexicon chấm (`src/zh/grade.rs:41–54`).
- `tests/perf.bench.cjs` thêm kịch bản 45k từ tổng hợp, đo thời gian khởi động, `GET /api/courses`, tra cứu, chấm.
- Dự phòng, chưa làm: nếu vượt ngân sách thì nạp lười course word theo ngôn ngữ.
- Id từ phải ổn định (`zh:<từ>:<pinyin>`, `ja:<từ>:<kana>`) để thẻ SRS cũ không mất khi dựng lại. Không cần migration.
- JMdict và KANJIDIC2 (XML ~60 MB) đọc theo dòng nhờ định dạng đều; không thêm thư viện.

### 4.9 Phần dùng chung với tiếng Hàn (KOREAN_PLAN.md dùng, không lặp lại ở đây)

- `src/levels.rs`: TOPIK thêm một mục `kind: level`, với `paper` gộp (TOPIK I → cấp 1–2, TOPIK II → 3–6) và ngưỡng điểm theo cấp. Ngưỡng cụ thể thuộc KOREAN_PLAN.
- Thêm TOPIK không cần sửa thêm `GET /api/levels`, form mục tiêu hay `Vec<LevelWords>` trong báo cáo.
- Dùng nguyên cho `krdict` (CC BY-SA 2.0 KR), `libhangul-hanja`, `tatoeba-kor`: trường `src`, sổ nguồn, `stats --provenance`, luật §4.7, `scripts/import/lib.cjs`.
- Ngân sách hiệu năng §4.8 đã tính cả kho tiếng Hàn.

---

## 5. Chiến lược nội dung quy mô lớn

### 5.1 Pipeline

```
local/sources/<lang>/<id>/ (+ extracted/)  ← collect.cjs (agent khác); manifest.json ghim sha256
      │  scripts/import/lib.cjs: tìm file theo id, kiểm sha256, đọc TSV/CSV/JSONL/XML dạng luồng, không mạng
      ▼
scripts/<lang>/import_level.cjs --level <cấp> [--check]          (tất định)
      ▼
scripts/<lang>/data/import/<cấp>.tsv          (commit; mỗi cột giá trị đi kèm cột *_src)
      ▼  + scripts/<lang>/authoring/fill_<cấp>_NNN.txt      (AI lấp trống: id|field|value|src)
      ▼  + scripts/<lang>/authoring/grammar_<cấp>_NNN.txt
      ▼  + scripts/<lang>/authoring/reviews.txt             (chỉ người rà ghi)
scripts/<lang>/build_lexicon.cjs [--check]  (+ build_handwriting.cjs, build_strokes.cjs)
      ▼
content/<lang>/vocab/<cấp>.json, hanzi | kanji, grammar, writing, strokes   (có src)
      ▼
exam_english validate · stats --provenance · scripts/import/attribution.cjs --check
```

- Giữ nguyên `scripts/{zh,ja}/extract_sources.cjs` → `data/*.tsv` cho HSK1–3 và N5–N4 (đã ghim). Importer mới chỉ thêm các cấp mới; không di chuyển dữ liệu cũ.
- Tiếng Anh dùng thư mục mới `scripts/en/` theo cùng mẫu; nội dung ra `content/wordlists/<danh sách>.json` (khóa, bài, từ theo dải hạng). Chống trùng theo lemma với 8.331 từ đang có: không tạo id trùng; với từ đã có, chỉ bổ sung trường còn thiếu.
- Câu hỏi đề không qua importer. Agent soạn JSON thẳng vào `content/<kỳ thi>/…`, ghi `src` cho văn bản nguồn (ví dụ `hsk30-haruki:reader-12`) và `ai` cho câu hỏi.
- Với câu Tatoeba: loại câu có tag cảnh báo (`@needs native check`, `@change`), ưu tiên câu của người tự khai là bản ngữ (`tags`, `user_languages` trong bản export) ◐.

### 5.2 Định dạng authoring

- **TSV import**: một dòng mỗi từ, cột cố định, mỗi cột giá trị có cột `*_src` đi kèm. Sinh tất định để `--check` so được từng byte.
- **File vá** `scripts/<lang>/authoring/fill_<cấp>_NNN.txt`, mỗi dòng `id|field|value|src`. Ví dụ: `zh:安排:ānpái|examples.0.vi|<câu dịch>|tatoeba-eng:1234567~ai`. Luật:
  - `src` là bắt buộc.
  - Dòng AI không được ghi đè giá trị đã có nguồn; vi phạm thì build lỗi.
  - Id không tồn tại thì lỗi.
  - Mỗi lô là một file; đầu file ghi tên agent, số lô, ngày và nguồn đầu vào.
- **Ngữ pháp** `grammar_<cấp>_NNN.txt`: theo khung chủ điểm hiện có (175 chủ điểm). Danh sách điểm ngữ pháp lấy từ nguồn (`hsk30-ivankra`, `openjlpt`); phần giải thích ghi `ai`.
- **Rà soát** `reviews.txt`: mỗi dòng `id|field|reviewer|ngày|ghi chú`; build đọc file này để ghi `reviewed_by`. Agent không được sửa file này.

### 5.3 Cỡ lô mỗi lượt agent

| Việc | Cỡ lô | Ghi chú |
|---|---|---|
| Nghĩa tiếng Việt (dịch hoặc chuẩn hóa) | 300 dòng vá (en: 400) | |
| Dịch câu ví dụ | 400 câu | câu ≤ 40 ký tự hoặc ≤ 15 từ |
| Soạn câu ví dụ mới | 200 câu | chỉ khi Tatoeba không có |
| Ngữ pháp | 25 điểm | giải thích + 2 ví dụ + 3 bài tập |
| Item | 30 câu, hoặc 1 phần đề | đúng section và khung blueprint |
| Task | 15 | kèm rubric và bài mẫu |
| Rà chéo | 1 lượt cho mỗi 3 lượt soạn | agent rà khác agent soạn; rà mẫu ngẫu nhiên 10 % và mọi dòng có cảnh báo |

### 5.4 Cổng chất lượng cho mỗi lô

1. `import_level.cjs --check` và `build_lexicon.cjs --check` sạch.
2. `exam_english validate` không có lỗi; số cảnh báo gộp không tăng ngoài dự kiến của lô.
3. **Chống trùng đề chính thức**: `scripts/import/overlap.cjs` so n-gram (8 ký tự với zh/ja, 6 từ với en) giữa item mới và văn bản đề mẫu trong `local/` (`local/hsk-sample/pdf/*.txt`, cùng đề mẫu JLPT/TOEIC/IELTS nếu có). Trùng là lỗi. Chạy cục bộ; bỏ qua khi máy không có file đề mẫu.
4. Báo cáo lô đính kèm kết quả `stats --provenance` của cấp đó. Tỷ lệ `ai` không được vượt mức dự kiến theo §3.7 quá 5 điểm phần trăm [GĐ].
5. Test dữ liệu: `tests/zh-data.test.cjs`, `tests/ja-data.test.cjs` và `tests/en-data.test.cjs` (mới).

### 5.5 Rà soát bản ngữ

- Cờ cần rà suy ra từ `src`: có `ai`/`~ai`, hoặc nguồn có `quality: mt`. Không thêm trường cờ riêng.
- Hàng đợi: `exam_english review-queue --lang zh --level 4 [--field meaning_vi]` in TSV (id, trường, giá trị, nguồn, ngữ cảnh) cho người rà; kết quả ghi vào `reviews.txt`.
- UI giữ huy hiệu "AI đã rà, chưa có người bản ngữ rà" cho mục draft.
- Thứ tự ưu tiên rà: nghĩa của từ tần suất cao → câu ví dụ do AI dịch → câu hỏi đề → giải thích ngữ pháp.

### 5.6 Quy tắc bản quyền

1. Không bao giờ chép đề thật, đề cũ hay đề luyện thương mại. Đề mẫu chính thức chỉ dùng để đọc cấu trúc và đưa link vào tài nguyên.
2. Câu hỏi tự soạn. Prompt cấm AI "nhớ lại" đề thật; có cổng n-gram ở §5.4.
3. Trang không có giấy phép mở chỉ được liên kết (`sites.json`). Chế độ `--index` chỉ lưu metadata; metadata này có thể nhập thành `Resource` có `levels`, ở trạng thái draft, rà trước khi hiện.
4. Văn bản CC BY/BY-SA dùng làm bài đọc phải ghi tác giả, nguồn, giấy phép và "đã chỉnh sửa" trong `src` và README. Item chứa văn bản BY-SA phát hành theo CC BY-SA.
5. Audio chỉ dùng file có giấy phép hợp lệ xét theo từng file.
6. Không gửi dữ liệu người dùng ra ngoài khi tải hoặc dịch.

---

## 6. Các đợt triển khai

Các agent trong cùng một đợt chạy song song; file sở hữu không giao nhau. Việc soạn nội dung dùng mức T2 (implementer); việc cấu trúc chạm nhiều module dùng T3 (deep-worker). "Lượt" là một lần gọi agent.

### Đợt L0: Nền tảng, chặn mọi đợt sau (~10 lượt)

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| L0A Mô hình cấp + mục tiêu (deep-worker) | `src/levels.rs` (mới); dòng `mod levels;` trong `src/main.rs`; `src/api.rs` (605–632, 668–683, dòng merge route); `src/method.rs` (99, 194–209); `src/roadmap.rs` (102–148, 433); `src/tests_api.rs` | PUT hồ sơ nhận TOEIC 250–990 bước 5 và IELTS 3.0–9.0 bước 0,5; thông báo lỗi sinh từ bảng; `/api/levels` đúng hợp đồng §4.1; Khởi động bật dưới `starter_below` | Biên 245/250/990/995 và 2.5/3.0/9.0/9.5, bước sai; HSK 1–9, JLPT 1–5 vẫn như cũ; ca TOEIC 300 trong `tests/roadmap.integration.cjs` | Đổi `exam_level` có thể làm lệch lộ trình cũ → chụp snapshot test trước khi sửa |
| L0B Form mục tiêu + hiển thị nguồn (implementer) | `static/app.js` (chỉ `renderProfile` 469–487 và thẻ từ/huy hiệu draft ở 2440, 2923), CSS hiện có | Form dựng từ `/api/levels`, có gợi ý CEFR và chip mốc; thẻ từ hiện dòng nguồn | `tests/frontend.test.cjs` + ca trình duyệt cho hồ sơ và thẻ từ | Chạy song song với L0A/L0C: bám hợp đồng §4.1, dùng mock khi API chưa có |
| L0C Ghi nguồn + validator + hiệu năng lõi (deep-worker) | `src/courses.rs`, `src/content/{model,mod}.rs`, `src/zh/{hanzi,validate,lookup,grade}.rs`, `src/ja/{kanji,validate,lookup}.rs`, `src/grammar.rs`, `src/main.rs` (trừ dòng `mod levels;`) | Schema `src`/`vi_src`/`reviewed_by`/`drill`; luật §4.7; lệnh `stats --provenance` và `review-queue`; `GET /api/sources` (trong `courses::routes`); chỉ mục và cache §4.8; kho hiện tại vẫn 0 lỗi, 0 cảnh báo | Unit test cho từng luật; nội dung legacy không đổi byte; kịch bản 45k trong `tests/perf.bench.cjs` | `deny_unknown_fields`: trường mới phải là `serde(default)`, không được làm hỏng JSON cũ |
| L0D Thư viện import + sổ nguồn + ghi công (implementer) | `scripts/import/{lib,registry,attribution,overlap,coverage}.cjs` (mới), `content/sources.json` (sinh ra), vùng giữa marker trong `README.md`, `tests/import.test.cjs`, `tests/fixtures/import/` | Đọc được `local/sources` qua manifest, kiểm sha256, không dùng mạng; `registry --check` và `attribution --check` sạch; overlap chạy đúng trên fixture | Fixture nguồn tí hon, không mạng | README đang được agent collect sửa → chỉ chèn marker sau khi việc đó xong |

L1 bắt đầu theo từng nhánh, ngay khi phần L0 mà nhánh đó cần đã xong: L1A, L1C, L1E cần L0C + L0D; L1B, L1D, L1F cần L0C; L1G cần L0A.

### Đợt L1: Giá trị cao nhất: HSK4, JLPT N3, dải TOEIC/IELTS (~90 lượt)

| Việc | Sở hữu | Xong khi | Test thêm | Lượt · khối lượng |
|---|---|---|---|---|
| L1A Import HSK4 | `scripts/zh/import_level.cjs` (mới), `scripts/zh/data/import/hsk4.tsv`, `scripts/zh/authoring/{fill,grammar}_hsk4_*.txt`, `scripts/zh/build_lexicon.cjs`, `scripts/zh/build_handwriting.cjs`, `content/zh/vocab/hsk4.json`, `content/zh/hanzi/chars.json`, `content/zh/grammar/hsk4*.json`, `content/zh/writing/handwriting.json`, `content/zh/strokes/hanzi.json` (chạy lại `build_strokes.cjs`) | Có đủ 997 từ, 441 chữ, 150 chữ viết, 76 điểm ngữ pháp; `--check` sạch; độ phủ nguồn không thấp hơn §3.7 | Ca cấp 4 trong `tests/zh-data.test.cjs` và `tests/zh-vocab.integration.cjs` | ~10 · 997 từ, ~700 câu dịch AI, 76 điểm ngữ pháp |
| L1B Đề HSK4 + HSKK4 | `content/zh/hsk4/*.json`, `content/zh/tasks/hsk4_*.json` | 192 item, 18 task viết, 10 task HSKK4; đề full HSK4 mở được | Cấp 4 trong `tests/zh-mock.integration.cjs` | ~12 · 220 |
| L1C Import N3 | `scripts/ja/import_level.cjs` (mới), `scripts/ja/data/import/n3.tsv`, `scripts/ja/authoring/{fill,grammar}_n3_*.txt`, `scripts/ja/build_lexicon.cjs`, `content/ja/vocab/n3.json`, `content/ja/kanji/*.json`, `content/ja/grammar/n3*.json`, `content/ja/strokes/kanji.json` | Có ~1.710 từ, 367 kanji, 101–132 điểm ngữ pháp | `tests/ja-data.test.cjs`, `tests/ja-vocab.integration.cjs` | ~20 · ~1.640 nghĩa AI, ~530 câu dịch AI |
| L1D Đề N3 | `content/ja/n3/*.json` | 303 item; đề full N3 mở được | N3 trong `tests/ja-mock.integration.cjs` | ~14 · 303 |
| L1E Từ vựng tiếng Anh NGSL/TSL/BSL | `scripts/en/**` (mới), `content/wordlists/{ngsl,tsl,bsl}.json` | ~2.900 từ mới, đã chống trùng lemma; ≥ 95 % có nghĩa từ viwiktionary | `tests/en-data.test.cjs` (mới), `tests/courses.integration.cjs` | ~10 · ~2.900 từ, ~2.000 câu dịch |
| L1F Đề tiếng Anh: Khởi động + TOEIC full thứ 2 | `content/{toeic,ielts}/*/starter_*.json`, `content/toeic/{listening,reading}/mock2_*.json` | 150 câu độ khó 1 + 40 task; đề TOEIC full thứ 2 (200 câu, đủ bộ P3/P4/P7); văn bản lấy từ VOA/OneStopEnglish có `src` | Đề full trong `tests/server.integration.cjs`; ca TOEIC 300 trong `tests/roadmap.integration.cjs` | ~18 · 350 câu + 40 task |
| L1G Backend theo cấp (deep-worker) | `src/zh/blueprint.rs`, `src/ja/blueprint.rs`, `src/roadmap.rs`, `src/method.rs`, `src/reports.rs`, `src/tests_api.rs`, `static/reports.js`, phần lộ trình (ETA) trong `static/app.js` | Blueprint HSK4–9 và N3–N1 đầy đủ (§4.3; làm một lần cho mọi cấp); sửa `roadmap.rs:156`; PA-N1 §4.4; báo cáo §4.5 | `tests/zh-roadmap.integration.cjs`, `tests/ja-roadmap.integration.cjs`, `tests/reports.integration.cjs`; ca nhịp 5.585 từ trong 12 tháng | ~6 |

- Phụ thuộc trong đợt: L1B chờ lượt đầu của L1A (có TSV HSK4 để dùng đúng từ của cấp); L1D chờ lượt đầu của L1C.
- Rủi ro chính và cách giảm:
  - CVDICT dịch máy nên có nghĩa sai ngữ cảnh → hàng đợi rà ưu tiên từ tần suất cao.
  - Nghĩa N3 khoảng 96 % do AI → nhiều mục draft; chấp nhận theo quy tắc, hoặc giảm nếu §7-2 chọn (b).
  - Khớp chuỗi con trong câu zh có thể sai từ → luật 4 ở §4.7.

### Đợt L2: Tầm giữa: HSK5–6, N2, tiếng Anh trung cấp (~105 lượt)

| Việc | Sở hữu | Xong khi | Lượt · khối lượng |
|---|---|---|---|
| L2A Import HSK5–6 | Như L1A, với `hsk5`, `hsk6` | 3.389 từ, 844 chữ, 300 chữ viết, 138 điểm ngữ pháp | ~24 · ~3.000 câu dịch AI |
| L2B Đề HSK5 + HSKK5 | `content/zh/hsk5/*`, `content/zh/tasks/hsk5_*` | 210 item, 6 task viết, 10 task HSKK | ~12 |
| L2C Đề HSK6 + HSKK6 | `content/zh/hsk6/*`, `content/zh/tasks/hsk6_*` | 240 item, 6 + 10 task | ~13 |
| L2D Import N2 | Như L1C, với `n2` | ~1.820 từ, 367 kanji, 123–191 điểm ngữ pháp | ~28 · ~1.800 nghĩa AI, ~1.560 câu dịch AI |
| L2E Đề N2 | `content/ja/n2/*` | 303 item | ~14 |
| L2F Tiếng Anh trung cấp | `content/ielts/*/mock3_*`, `content/toeic/*/mid_*`, `content/ielts/{writing,speaking}/band_*` | 1 đề IELTS L/R (80 câu); 100 câu P3/P4/P7 độ khó 3–4; 32 bài mẫu W/S theo band 4.0 / 5.5 / 7.0 / 8.5 | ~13 |

Test: như L1, cho cấp tương ứng.

### Đợt L3: Cấp cao nhất: HSK 7–9, N1, tiếng Anh đỉnh (~105 lượt, cộng 12 tùy chọn)

| Việc | Sở hữu | Xong khi | Lượt · khối lượng |
|---|---|---|---|
| L3A Import HSK 7–9 | Như L1A, với `hsk7_9` | 5.585 từ; 2.000 từ tần suất cao có đủ câu ví dụ; phần đuôi đặt `drill: recognize`; 1.148 chữ + 500 chữ viết; 148 điểm ngữ pháp | ~22 (thêm ~12 nếu lấp câu ví dụ cho cả phần đuôi) |
| L3B Đề 7–9 | `content/zh/hsk7_9/*`, `content/zh/tasks/hsk7_9_*` | 240 item + 33 task (viết, dịch viết, dịch nói, nói) | ~15 |
| L3C Import N1 | Như L1C, với `n1` | ~3.390 từ, 1.232 kanji, 123–245 điểm ngữ pháp | ~42 (bớt ~30 nếu §7-2 chọn dùng bunchaway) |
| L3D Đề N1 | `content/ja/n1/*` | 288 item | ~14 |
| L3E Tiếng Anh đỉnh | `scripts/en/**`, `content/wordlists/{nawl,c1c2}.json`, `content/{toeic,ielts}/*/top_*` | NAWL + C1/C2 (~600 từ + phần C1/C2 còn thiếu ❓); 150 câu độ khó 5; 8 bài mẫu band 8.5–9 | ~12 |

### Đợt L4: Bổ trợ, chạy dần sau L1 (~10 lượt)

| Việc | Sở hữu | Xong khi |
|---|---|---|
| L4A Công cụ rà | `src/main.rs` (xuất/nhập cho `review-queue`), `scripts/import/review.cjs` | Một người rà xử lý được khoảng 300 mục mỗi giờ; `reviews.txt` được build đọc đúng |
| L4B Audio có giấy phép | `scripts/import/audio.cjs`, `content/*/audio_index.json` | Có audio Tatoeba CC BY/BY-SA (en 7.164 file, ja 27), Kanji alive, Lingua Libre (xét từng file), VOA; ghi công từng file |
| L4C Tài nguyên theo cấp | `content/resources/*.json`, `content/{zh,ja}/resources.json` | Metadata từ `local/sources/index/` (`collect --index`) thành `Resource` có `levels`, được rà trước khi hiện |

### 6.1 Tổng ước lượng

| Đợt | Lượt agent | Từ mới | Chữ / kanji | Ngữ pháp | Item | Task |
|---|---|---|---|---|---|---|
| L0 | ~10 | – | – | – | – | – |
| L1 | ~90 | ~5.600 (997 + 1.710 + 2.900) | 441 + 367 | 76 + 101–132 | 845 (192 + 303 + 350) | 68 (28 + 40) |
| L2 | ~105 | ~5.200 (3.389 + 1.820) | 844 + 367 | 138 + 123–191 | 933 (210 + 240 + 303 + 180) | 64 (32 + 32) |
| L3 | ~105 (+12) | ~9.600 (5.585 + 3.390 + ~600; C1/C2 ❓) | 1.148 + 1.232 | 148 + 123–245 | 678 (240 + 288 + 150) | 41 (33 + 8) |
| L4 | ~10 | – | – | – | – | – |
| **Tổng** | **~320** | **~20.400** | **~4.400** | **~710–930** | **~2.460** | **~173** |

Tổng kho sau mở rộng khoảng 41k course word (§4.8). Nếu §7-2 chọn (b) thì bớt khoảng 30 lượt.

---

## 7. Cần người dùng quyết định

1. **FVDP** (GPL-2.0+, ~109k mục Anh–Việt):
   - (a) Không dùng. **Khuyến nghị**, vì viwiktionary đã phủ 96–99 % nghĩa của các danh sách cần dùng.
   - (b) Dùng trong một file GPL riêng (`content/wordlists/fvdp_gloss.json`), không trộn vào file BY-SA. Đã có tiền lệ file nét chữ LGPL tách riêng, nhưng kho sẽ mang thêm một giấy phép copyleft khác.
2. **Từ điển Nhật–Việt của bunchaway** (CC BY-SA 4.0 chỉ ghi trong README, không có file LICENSE, nguồn gốc nghĩa chưa rõ):
   - (a) Chỉ dùng để đối chiếu khi rà; nghĩa vẫn do AI dịch từ JMdict. **Khuyến nghị** cho tới khi tác giả xác nhận nguồn gốc.
   - (b) Dùng làm nguồn nghĩa (ở trạng thái draft). Bớt khoảng 30 lượt và giảm mạnh phần AI ở N3–N1, nhưng có rủi ro nếu dữ liệu gốc không tự do.
   - (c) Bỏ hẳn.
3. **CEFR-J wordlist** (không phải CC; dùng miễn phí cả thương mại nếu ghi nguồn): có dùng để gắn nhãn A1–B2 cho từ tiếng Anh và xếp thứ tự giai đoạn Khởi động không? **Khuyến nghị có**: điều khoản cho phép, chỉ là nằm ngoài danh sách giấy phép ở §3.1.
4. **Tài liệu NC/ND** (835.382 audio tiếng Anh CC BY-NC-ND của Tatoeba, sách Tadoku, 84 audio tiếng Trung BY-NC):
   - (a) Chỉ liên kết. **Khuyến nghị**, để kho vẫn phát hành tự do được.
   - (b) Dùng nếu app chỉ phục vụ cá nhân, phi thương mại. Có thêm rất nhiều audio giọng người thật cho tiếng Anh, nhưng kho không còn phát hành tự do được.

---

## 8. Nguồn đã tra

- **TOEIC**: ETS *TOEIC Listening & Reading Test Examinee Handbook* (ets.org, PDF); *Mapping the TOEIC tests on the CEFR* (eu.ets.org, PDF); ets.org/toeic/about/listening-reading.html.
- **IELTS** (bên thứ ba dẫn ielts.org): ieltsidpindia.com, careerlauncher.com, leo-english.com/blog/ielts-to-cefr, englishhub.io, bandladder.com.
- **HSK**: đề mẫu chính thức HSK 3.0 (`local/hsk-sample/pdf`, chỉ đọc cấu trúc); chinesetest.cn/HSK/4, /5, /6; chinesetest.cn/notice; hsk3demo.chinesetest.cn; CHINESE_PLAN §2.5.
- **JLPT**: jlpt.jp (trang chủ đề và PDF thống kê 2024, đọc qua kết quả tìm kiếm vì trang đang bảo trì); info.jees-jlpt.jp; passjapanese.com; JAPANESE_PLAN §2.6.
- **Dữ liệu**: các URL trong bảng §3.3–3.5; `scripts/collect/catalog.json`; `local/sources/manifest.json`; tanos.co.uk/jlpt; kaikki.org/viwiktionary/rawdata.html; tatoeba.org/en/downloads; hanabira.org; kanjialive.com/credits; cefr-j.org/download.html; learningenglish.voanews.com.
