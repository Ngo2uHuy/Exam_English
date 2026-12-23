# Kế hoạch: thêm tiếng Nhật (JLPT N5–N1) vào Exam_English

Phạm vi: làm đầy đủ như tiếng Anh/Trung (lộ trình, từ vựng + kanji + SRS, nghe/đọc, ngữ pháp, đề thi thử, thống kê), bám kiến trúc đa ngôn ngữ của `CHINESE_PLAN.md` (gọi tắt **ZP**). Dữ liệu tự soạn + dữ liệu mở có giấy phép rõ. Tài liệu này chỉ là thiết kế, chưa có code. Ngày lập: 2026-12-23.

Độ tin cậy: ✅ nội dung trang chính thức jlpt.jp / JEES / sách hướng dẫn chính thức · ◐ bên thứ ba có dẫn nguồn, hoặc đề thật 12/2026 qua bảng đáp án không chính thức · ❓ chưa xác minh / mâu thuẫn.
Lưu ý: jlpt.jp đang **bảo trì** (23/12/2026), nên phần ✅ đọc qua trích đoạn trang chính thức trong công cụ tìm kiếm và sách hướng dẫn thí sinh. Khi trang mở lại phải đối chiếu một lượt (việc của J3A).

## 0. Quyết định chính

1. **`Exam::Jlpt`, `lang()` = `ja`.** Tái dùng trục exam của ZP §0–1. Cột `exam` là TEXT, không có CHECK (migrations/014_multilang.sql:5), nên `'jlpt'` không cần đổi schema. Không thêm cột `lang` mới: `course_cards`, `course_reviews`, `grammar_sessions`, `study_time_lang` đã có. Mã luyện chung là `foundation_ja`.
2. **Migration 016.** Số 015 đã thuộc Đợt 4 tiếng Trung (`migrations/015_mock_links.sql` đã có trong cây làm việc). `016_ja_drill.sql` chỉ tạo một bảng `ja_drill_log`.
3. **Mục tiêu lưu số N (1–5).** `target = 3` nghĩa là N3. Thứ tự ngược với HSK (N5 dễ nhất), nên mọi phép so sánh độ khó đi qua helper `ja::rank(n) = 6 − n`.
4. **JLPT không thi Nói và không thi Viết tự luận.** Đề chỉ có 言語知識 (文字・語彙・文法), 読解, 聴解, mọi câu đều trắc nghiệm.
   - Item JLPT chỉ dùng skill `reading`/`listening`. Phần 言語知識 phân biệt bằng mã section `v_*`/`g_*`, và blueprint ánh xạ mã section sang 得点区分.
   - Viết/Nói tiếng Nhật chỉ là **luyện tập bổ trợ tùy chọn** (Đợt J4). Không tính vào dự đoán đỗ/trượt.
5. **Từ vựng và kanji đều đi qua khóa FSRS (`src/courses.rs`).**
   - Mỗi cấp N có một khóa từ và một khóa kanji.
   - Thẻ kanji là `CourseWord` mang id `jak:<chữ>`, nên SRS, sổ tay và xếp hạng không cần schema mới.
   - Kana có module luyện riêng, giống luyện thanh của tiếng Trung.
6. **Tổng quát hóa vừa đủ (PA1, mục 1.1).**
   - Phần trung tính của `src/zh/text.rs` tách sang `src/cjk/`, phần trung tính của `static/zh.js` tách sang `static/cjk.js`.
   - API `zh::text::*` và `window.EnglishPathZh` giữ nguyên chữ ký, nên test tiếng Trung không phải sửa.
7. **Furigana nằm ở trường riêng**, song song với các trường `*_pinyin`.
   - Cú pháp markup `{漢字|かん|じ}` (ruby theo nhóm hoặc theo từng chữ).
   - `text` luôn là chữ trơn, nên TTS, đếm chữ và tìm kiếm không phải bóc markup.
8. **TTS: Supertonic-3 đọc được tiếng Nhật.** Mã `ja` nằm trong danh sách 31 ngôn ngữ của nó.
   - Đo trên máy này: nhanh hơn thời gian thực khoảng 2 lần, có 10 giọng.
   - Chọn làm engine ja sau khi qua cổng nghe thử (mục 4). Trước đó dùng giọng `ja-JP` của trình duyệt.
9. **Dữ liệu mở.**
   - Cấp N lấy từ danh sách Jonathan Waller (CC BY).
   - Âm đọc, số nét, bộ, Jōyō lấy từ Unihan (Unicode License).
   - JMdict, KANJIDIC2, KanjiVG, OpenJLPT, Kanjium là ShareAlike nên **không đóng gói**, chỉ tra khi soạn (như quyết định với CC-CEDICT).
   - Không thêm dependency Rust/npm.
10. **Điều kiện bắt đầu.** Đợt 0–4 tiếng Trung phải merge xong trước. Hiện các file chung (api, model, reports, roadmap, tests_api, scoring, app.js…) đang được agent zh sửa, chưa commit.

## 1. Tích hợp

### 1.1 Tổng quát hóa src/zh → lõi CJK: so sánh phương án

| | **PA1: lõi `cjk` trung tính + `ja` riêng, khuyến nghị** | PA2: `ja` gọi thẳng `zh::text` | PA3: gộp zh+ja thành một module `cjk` có tham số `lang` |
|---|---|---|---|
| Cách làm | Tách sang `src/cjk/text.rs`: `is_han`, `fold_fullwidth`, lõi LCS, `char_accuracy`, lõi chrF và max-match (có tham số chuẩn hóa / vị từ ký tự). `zh::text` giữ chữ ký, gọi lõi. JS: `static/cjk.js`, còn `zh.js` thành lớp bọc | `ja` dùng `zh::text::{diff_chars, chrf, Lexicon}`; `ja.js` chép phần cần từ `zh.js` | Viết lại pinyin/kana thành "hệ phiên âm" chung |
| Đụng tiếng Trung | Nhỏ: chuyển code, không đổi hành vi. Toàn bộ test zh phải xanh | Không | Lớn: viết lại khoảng 2.000 dòng đã xong |
| Đúng nghĩa với ja | Đúng | **Sai**: `chrf` và `normalize_zh` gọi t2s (src/zh/text.rs:91,274), nên 漢→汉 và 汉字 sẽ được chấm đúng; `Lexicon` chỉ tách chuỗi Hán (text.rs:235), không tách được từ có kana; `classify` dựa vào pinyin (text.rs:121) | Đúng |
| Trùng lặp | Thấp | JS chép khoảng 150 dòng | Không |
| Rủi ro | Phải điều phối với các đợt zh đang chạy | Lỗi ngầm khi chấm | Chặn tiến độ tiếng Trung |

Phần **không** tổng quát hóa vì khác bản chất: pinyin/thanh điệu và kana/trường âm; `zh::blueprint` và `ja::blueprint` (chỉ dùng chung struct `Part`, đưa sang `src/content/paper.rs` ở J3); t2s; bảng chữ `zh_chars` và `ja_kanji`. Hán Việt và tên 214 bộ thủ dùng chung ở mức dữ liệu lúc build (mục 5), không dùng chung code chạy.

### 1.2 Thay đổi để thêm `Exam::Jlpt`

| Chỗ | Thay đổi |
|---|---|
| `src/content/model.rs` | `Exam::Jlpt` ("jlpt", lang "ja", `foundation_ja`), `ALL` có 4 phần tử, `LANGS = ["en","zh","ja"]`, `ExamScope::Jlpt`. `Item`/`Task` thêm `jlpt_level: Option<u8>` (N 1–5) và helper `exam_level()`. Thêm các trường furigana (mục 2.5) và `Question.star_order`. Bảng `SECTIONS` thêm mã JLPT (mục 2.6). `mastery_tag`: `{tag}@n{N}` |
| `src/content/mod.rs`, `src/zh/validate.rs` | `placed_right(file, zh: bool)` → `placed_right(file, lang)`; kiểm vị trí cho ja; gọi `ja::validate::*`; nạp khóa `ja_kanji` |
| `src/api.rs` | Mục tiêu JLPT là số nguyên 1–5; mount `ja::routes()`; nhúng `cjk.js`, `ja.js` (giống chỗ nhúng zh.js ở api.rs:171,288) |
| `src/ja/*` (mới) | `mod.rs` (router), `kana.rs`, `text.rs`, `ruby.rs`, `reading.rs`, `conjugate.rs`, `kanji.rs`, `vocab_api.rs`, `kana_drill.rs`, `lookup.rs`, `blueprint.rs`, `validate.rs`, `grade.rs` (J4). Khung dựng sẵn ở J0 |
| `src/cjk/*` (mới) | Phần trung tính (mục 1.1) |
| `static/cjk.js`, `static/ja.js` (mới) | `window.EnglishPathJa`: ruby furigana, 3 chế độ hiển thị, romaji→kana, giọng ja-JP, chặn IME |

### 1.3 Hồ sơ và mục tiêu cấp N5–N1

- Giữ nguyên `exam_profiles` + VIEW `profiles` (ZP §1.2).
  - Mục tiêu là 1–5, hiển thị "N3".
  - Đổi cấp sẽ xóa ước tính, vì thang 得点区分 khác nhau giữa N1–N3 và N4–N5.
  - Thi một hoặc hai lần mỗi năm, vào Chủ nhật đầu tháng 7 và tháng 12 (tùy nước) ◐. Form gợi ý sẵn hai ngày này.
- Ước tính lưu dưới dạng % đúng của từng nhóm `lk` (言語知識), `reading`, `listening` trong `est_json.jlpt`, và quy đổi theo cấp khi hiển thị.
  - `est_listening` giữ điểm 聴解 0–60 cho các màn dùng chung.
- Không có tuần chẩn đoán ở v1 (như HSK). Bài xếp cấp N5–N3 để sau (J3, tùy chọn).
- Viết/Nói: form có ghi chú "JLPT không thi Nói/Viết". `include_speaking_writing` bị bỏ qua với jlpt cho tới khi J4 mở phần "Bổ trợ".

### 1.4 Hợp đồng API

Đợt J0 (backend J0A và frontend J0B làm song song). Chỉ thêm trường, không đổi trường cũ:

| Endpoint | Thay đổi |
|---|---|
| `GET /api/profile(s)`, `PUT /api/profile`, `POST /api/profile/active` | Nhận `exam:"jlpt"`, `lang:"ja"`; target ngoài 1–5 hoặc không nguyên → 400 "Mục tiêu JLPT là N1–N5" |
| `GET /api/courses?lang=ja`, notebook, ranking | Đã lọc theo lang; trả thêm `kind: "word"\|"kanji"` cho mỗi course |
| Các GET theo kỳ thi (`?exam=jlpt`) | Như ZP: exam khác hồ sơ đang dùng → 409; `/api/plan` → 400 với jlpt |
| `POST /api/speech` | `lang:"ja"` → Supertonic `language:"ja"`, giọng M1–M5/F1–F5; tối đa 200 ký tự/lần; tùy chọn `reading` (kana). `/api/speech/status` trả thêm `langs.ja` |

Đợt J1 (từ vựng/kanji/kana):

| Endpoint | Hợp đồng |
|---|---|
| `GET /api/ja/words?level=1..5&q=&offset=&limit=` | `{lang,total,words:[CourseWord+progress]}`. `q` khớp kanji, kana (hira/kata đều được), romaji (Hepburn/kunrei/wāpuro, có hoặc không có dấu trường âm), Hán Việt và nghĩa Việt (không phân biệt dấu). `limit` 1–200; level ngoài 1–5 → 400 |
| `GET /api/ja/kanji/{ch}` | `{kanji:JaKanji,total_words,words:[entry]}`. `ch` phải đúng 1 kanji (400); không có trong bảng → 404 |
| `GET /api/ja/levels` | `{kanji:{"食":5,…}}`, phục vụ chế độ furigana "chỉ chữ vượt cấp" (SW cache) |
| `GET /api/ja/kana?mode=listen\|type\|read&set=hira\|kata\|both&focus=basic\|dakuten\|yoon\|sokuon\|choon` | `{item,kana,mode,options,audio_text,pair,stats}`. `pair` là cặp dễ nhầm (シ/ツ, ソ/ン, ぬ/め, っ/つ, おばさん/おばあさん…) |
| `POST /api/ja/kana/answer` | body `{item,mode,answer}`, trả `{correct,feedback:ok\|voicing\|small\|long\|sokuon\|look_alike\|wrong,expected,answered,stats}`; ghi `ja_drill_log` |
| `/api/course-sessions` với từ ja | `question.kind` ∈ `ja2vi`, `vi2ja` (gõ kanji/kana/romaji), `listen`, `reading` (thấy kanji, gõ cách đọc), `hyoki` (thấy kana, chọn kanji đúng), `cloze`. `answer.feedback` (chỉ với `reading`): `ok\|long_vowel\|sokuon\|voicing\|yoon\|wrong` kèm `expected_kana`. Thẻ kanji: `kanji2vi`, `kanji_reading` (chọn âm on/kun) |

Đợt J1F/J2/J3 (chỉ thêm trường):

| Endpoint | Hợp đồng |
|---|---|
| `GET/POST /api/roadmap` | `vocab_quota` dùng được với jlpt: `{target_level, missing_words, missing_kanji, per_day, warning_vi}`. Activity mới `kana` và `kanji`; dùng lại `new_words`. Không có mock tới J3 |
| `GET /api/reports/summary` | `vocab_coverage` có thêm `kanji`. `prediction.parts:[{section:lk\|reading\|listening\|lk_reading,value,max:60\|120,min_pass:19\|38,abc}]`, `passed`, `failed_sections`. Dùng lại `time.by_lang` |
| `GET /api/ja/lookup?q=&at=` | Như `/api/zh/lookup`, thêm `base` (thể từ điển sau khi khử biến tố) và `rule_vi` (ví dụ "thể て của 食べる") |
| `POST /api/dictation` (bài ja) | `{lang:"ja",accuracy,diff:[…]}`; gõ kana thay cho kanji vẫn được tính đúng (mục 3.3) |
| `GET /api/tests/*` jlpt | `paper:{jlpt_level,kind:"jlpt",blocks:[{label_vi,minutes,parts:[…]}],sections,pass,min_pass}` |

### 1.5 Migration 016_ja_drill (một agent, J0A)

```sql
CREATE TABLE ja_drill_log(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), kind TEXT NOT NULL,   -- kana | reading
  item TEXT NOT NULL, mode TEXT NOT NULL, expected TEXT NOT NULL, answered TEXT NOT NULL, correct INTEGER NOT NULL);
CREATE INDEX idx_ja_drill_log_user ON ja_drill_log(user_id, created_at);
```

Không dùng lại `zh_tone_log`, vì `tones.rs` đọc theo user mà không lọc ngôn ngữ, nên thống kê thanh sẽ lẫn dữ liệu Nhật. Sao lưu DB trước khi chạy như ZP §1.5.

### 1.6 Điểm nóng (compiler không báo), rà ở J0

Đếm ngày 23/12; số dòng sẽ trôi vì các agent zh đang sửa.
- **So sánh `==`/`!=` với `Exam::Hsk` ngoài `src/zh`** (36 chỗ): api 8, content/mod 6, model 2, production 1, reports 6, roadmap 6, tests_api 7.
  - Phân từng chỗ thành "không phải tiếng Anh" (dùng `exam.lang() != "en"`) hoặc "riêng HSK" (đổi thành `match` có nhánh `Jlpt` tường minh).
  - Ví dụ roadmap: `wants_mock = plan.exam != Exam::Hsk` sẽ cho JLPT đi theo logic thi thử của tiếng Anh.
- **`match` có nhánh `_`** nuốt mất Jlpt mà không báo lỗi. Ví dụ `tests_api` có `_ => 3600` (ZP §1.6).
- **So sánh `lang == "zh"`** (8 chỗ): api 1, content/mod 2, learning 2 (`learning.rs:351` chính tả, `:788` đơn vị chữ/phút), reports 1, speech 2.
- **JS:**
  - `isZh` ở app.js:17 được dùng khoảng 34 chỗ. Ví dụ `body.dataset.lang = isZh() ? 'zh' : 'en'` (app.js:263) và gợi ý ngôn ngữ còn thiếu (app.js:311), cả hai đều chỉ có hai giá trị. Đổi sang `langOf(p)`.
  - platform.js:207,213 (bảng phím tắt), reports.js, roadmap.js.
- **Đường chấm Hán** trong `Question::is_correct` / `zh_feedback` (model.rs:316,348) dùng `normalize_zh`, nên đáp án kanji bị t2s.
  - Ở v1, validator chỉ cho item jlpt dùng `mcq`. Mọi phần gõ tiếng Nhật đi qua module ja (courses, grammar, dictation).
- **Mã hóa audio:** khóa cache TTS là `stamp+user+voice+text` (speech.rs:316). Nếu ja dùng chung stamp Supertonic với en, cùng chuỗi ("OK", "123") sẽ trả nhầm audio tiếng Anh. Khóa phải có `lang` (giữ nguyên khóa của en để không mất cache).
- **Glyph:** `markLang` chỉ gắn `zh-CN` khi đang học tiếng Trung (zh.js:50-65). Khi học tiếng Nhật phải gắn `lang="ja"`, nếu không thì 直/角/骨/今 sẽ hiện theo glyph Trung.
- **SW và nhúng tĩnh:** danh sách `SHELL` (sw.js:6) và regex `API_CACHEABLE` (`zh\/.*`, sw.js:10) phải thêm `ja/`, `cjk.js`, `ja.js`; nhúng tĩnh trong api.rs cũng vậy.
- **Đếm chữ:** `zh::text::units`/`count_han` bỏ qua kana. Tiếng Nhật phải đếm mọi ký tự kana và kanji (文字数).
- **Thứ tự cấp ngược:** mọi phép lọc "nội dung ≤ mục tiêu" của jlpt dùng `rank()` (api.rs:612,666 đang có nhánh HSK).
- **Validator:** `LANGS` và thông báo "lang phải là en/zh" (zh/validate.rs:211); `placed_right` chỉ có hai giá trị (zh/validate.rs:328).
- **Tìm kiếm:** `fold_search` (topics.rs) không gộp hiragana/katakana/romaji. Cần thêm `ja::kana::fold`.

### 1.7 Tái sử dụng module

| Module | Dùng cho JLPT | Phần cần sửa |
|---|---|---|
| courses.rs (FSRS-6) | Từ, kanji, sổ tay, xếp hạng | Bảng dạng câu theo lang (hiện `zh: bool` ở courses.rs:576-584); `grade` chuyển sang `ja::reading`/`ja::text` (courses.rs:717) |
| learning.rs | Chính tả nghe (luyện), đọc mở rộng, dashboard | `ja_dictation` (mục 3.3); chữ/phút; `/api/plan` 400 |
| api.rs practice/catalog | Luyện theo mondai | Lọc `jlpt_level`; nhóm 文字・語彙 / 文法 / 読解 / 聴解 |
| tests_api.rs | Thi thử | Builder JLPT theo **khối giờ**, dùng lại `select_exact`/`part_json` của builder HSK (tests_api.rs ~420-525) |
| roadmap.rs | Lộ trình, lịch, ICS | Giai đoạn kana; hạn mức từ + kanji/ngày; ngữ pháp; không có Nói/Viết |
| reports.rs + scoring.rs | Thống kê | 3 hoặc 2 得点区分, 基準点, A/B/C; `hsk_words` → `level_words(lang, level_of)` (giữ wrapper HSK) |
| grammar.rs | Ngữ pháp N5–N1 | `Topic.jlpt`; `norm` chuẩn hóa theo lang. Kiểu `build` dùng luôn cho ★ |
| speech.rs | TTS | `ja` → Supertonic |
| production.rs, ai.rs | Bổ trợ J4 | Đếm ký tự ja; prompt riêng |
| reading.rs, youtube.rs, topics.rs | v1 chỉ có tiếng Anh | Ẩn khi đang học tiếng Nhật |

## 2. Mô hình dữ liệu và validator

### 2.1 Từ vựng: khối `ja` trong `CourseWord`

| Trường | Ví dụ | Bắt buộc | Nguồn | Luật validator |
|---|---|---|---|---|
| `id` | `ja:食べる:たべる`; thêm `#2` khi cùng chữ, cùng âm, khác nghĩa | ✓ | Sinh tự động | Duy nhất, đúng mẫu |
| `term` | `食べる`, `コーヒー` | ✓ | Danh sách cấp N | Có kanji hoặc kana |
| `ja.kana` | `たべる`; từ ngoại lai ghi katakana `コーヒー` | ✓ | Danh sách Waller, rà tay | Chỉ kana và ー |
| romaji | `taberu` | – | Sinh lúc nạp (Hepburn), không lưu | – |
| `ja.hanviet` | `thực` (một âm cho mỗi kanji, 々 lặp âm) | ✓ khi có kanji | Bảng kanji (mục 2.2) | Số âm bằng số kanji; âm ngoài bảng thì cảnh báo |
| `ja.jlpt` | 5 (= N5) | ✓ | Waller CC BY | 1–5 |
| `ja.pos` | `["v1"]` | ✓ N5–N3 | Tự soạn | Tập n, pron, v1, v5, vs, vk, v-irr, adj-i, adj-na, adv, conj, interj, prt, aux, ctr, num, pref, suf, exp; động từ cần nhóm để chia |
| `ja.alt`, `ja.usually_kana` | `["分る"]`, `true` (ありがとう) | – | Tự soạn | Dùng khi chấm |
| `ja.trans`, `ja.pair` | tự/tha; `ja:開ける:あける` | – | Tự soạn | `pair` phải tồn tại |
| `meaning_vi` | `ăn` | ✓ | Tự soạn | Không rỗng |
| `ja.examples` | `[{ja, furigana, vi}]` | ≥1 với N5–N4 | Tự soạn (tham khảo Tatoeba CC BY) | Câu chứa từ hoặc thân động từ; `plain(furigana) == ja` |
| `ja.pitch` | `[0]` | – | UniDic `aType` (BSD), nếu người dùng duyệt | Số nguyên 0..số mora |
| `ja.hv_trap` + `note_vi` | 勉強 "miễn cưỡng" = học; 手紙 = thư; 大丈夫 = ổn | – | Tự soạn | – |
| `ja.origin` | `en: coffee` | – | Tự soạn | – |
| `ja.status` | `draft`/`reviewed` | ✓ | – | Như ZP |

Mỗi cấp N là một course; mỗi lesson 10–20 từ. N5–N4 nhóm theo chủ đề và soạn tay; từ N3 trở lên chia tự động.

### 2.2 Bảng kanji `ja_kanji` (`content/ja/kanji/kanji.json`) và khóa kanji

| Trường | Nội dung / nguồn |
|---|---|
| `char`, `jlpt` | Một kanji; cấp N theo danh sách Waller (CC BY) |
| `joyo`, `grade` | Unihan `kJoyoKanji` (2010); lớp học (bảng 学年別漢字配当表 là văn bản công vụ) ❓ tùy chọn |
| `strokes` | Unihan `kTotalStrokes`, đối chiếu `kRSAdobe_Japan1_6` (dáng chữ Nhật). Lệch thì rà tay, vì một số bộ như 辶 đếm khác |
| `radical`, `radical_vi` | `kRSUnicode` 1–214; tên tiếng Việt lấy lại `scripts/zh/authoring/radicals.txt` |
| `on` / `kun` | Unihan `kJapanese` (kana: hiragana = kun, katakana = on; Unicode 15.1+). Lọc âm thường dùng, rà tay; kun ghi okurigana bằng dấu chấm: `た.べる` |
| `hanviet`, `on_hv` | Từ `kVietnamese` + bảng chữ zh qua biến thể (`kJapaneseOldVariant`, `kSemanticVariant`, `kTraditionalVariant`); chữ đa âm gán theo âm On: 楽 ラク→lạc, ガク→nhạc; 行 コウ→hành; 重 ジュウ→trọng |
| `meaning_vi`, `status` | Tự soạn; draft/reviewed |

Khóa "Kanji N5/N4": mỗi lesson 10 chữ, mỗi thẻ là `CourseWord{id:"jak:食", term:"食", meaning_vi:"thực — ăn", ja:{kind:"kanji",jlpt}}`. Pipeline tự sinh khóa này.

### 2.3 Kana và ngữ pháp

- **Kana** nằm trong bảng hằng ở `src/ja/kana.rs`, không đặt trong content:
  - 46 + 46 âm cơ bản, khoảng 50 âm đục/bán đục, 66 âm ghép, âm nhỏ, katakana mở rộng (ティ, ファ, ヴ).
  - Danh sách khoảng 40 cặp dễ nhầm.
- **Ngữ pháp:** `content/ja/grammar/n{5,4,…}.json`.
  - `Topic{lang:"ja", jlpt, title:"〜てもいいです", meaning_vi, structure:"V-て + もいいです", examples[{ja,furigana,vi}], notes_vi, related}`.
  - `Exercise` dùng các kiểu sẵn có: `choose` (文法形式), `build` (★ / sắp xếp), `type` (chia động từ, `answers` + `answer_kana`).

### 2.4 Item/Task mở rộng (chỉ khi `exam:"jlpt"`)

- `jlpt_level` 1–5 là bắt buộc. `level` (Elo) theo dải: N5→1, N4→1–2, N3→2–3, N2→3–4, N1→4–5.
- **Trường furigana:** `Passage.furigana`, `AudioLine.furigana`, `Question.prompt_furigana`, `Question.options_furigana`, `Task.prompt_furigana`.
  - Bắt buộc với N5–N4 (mọi kanji). N3 nên có. N2–N1 chỉ cần với kanji vượt cấp.
  - Script sinh bản nháp, người rà các chữ đa âm và 熟字訓 (今日, 一日, 大人).
- **Câu hỏi:**
  - `mcq` dùng nhãn `1 2 3 4` (`option_labels`).
  - `l_hatsuwa`/`l_sokuji` có 3 phương án, đặt `options_audio_only: true` (trường có sẵn).
  - `g_kumitate`: `prompt` có đúng một ★ và 4 chỗ trống; `star_order:"2413"` (thứ tự đúng đầy đủ để giải thích); `answer` là mảnh nằm ở ★.
- **Tranh:** dùng `image_description` (đã có) ở v1.
- **Âm thanh:** `AudioLine.voice = "ja-JP"`; có từ 2 người nói thì bắt buộc ghi `gender`.

### 2.5 Section JLPT theo dạng câu (cấp ghi ở `jlpt_level`)

Mã không trùng mã TOEIC/IELTS/HSK. Ghi theo dạng: mã · tên đề · cấp có dạng này ✅/◐.

| Nhóm (skill → 得点区分) | Các section |
|---|---|
| 文字・語彙 (reading → lk) | `v_yomi` 漢字読み · N5–N1<br>`v_hyoki` 表記 · N5–N2<br>`v_gokeisei` 語形成 · N2<br>`v_bunmyaku` 文脈規定 · N5–N1<br>`v_iikae` 言い換え類義 · N5–N1<br>`v_yoho` 用法 · N4–N1 |
| 文法 (reading → lk) | `g_keishiki` 文法形式の判断 · N5–N1<br>`g_kumitate` 文の組み立て ★ · N5–N1<br>`g_bunsho` 文章の文法 · N5–N1 |
| 読解 (reading → reading; N4–N5 gộp thành lk_reading) | `r_tanbun` 内容理解（短文）· N5–N1<br>`r_chubun` 内容理解（中文）· N5–N1<br>`r_chobun` 内容理解（長文）· N3, N1<br>`r_togo` 統合理解 · N2–N1<br>`r_shucho` 主張理解（長文）· N2–N1<br>`r_joho` 情報検索 · N5–N1 |
| 聴解 (listening) | `l_kadai` 課題理解 · N5–N1<br>`l_point` ポイント理解 · N5–N1<br>`l_gaiyo` 概要理解 · N3–N1<br>`l_hatsuwa` 発話表現 · N5–N3<br>`l_sokuji` 即時応答 · N5–N1<br>`l_togo` 統合理解 · N2–N1 |
| Bổ trợ, không có trong đề (task) | `w_bunkei` Viết câu theo mẫu ngữ pháp · `s_shadow` Nhắc lại/shadowing · `t_vi_ja` Dịch Việt→Nhật |

- **Kỹ năng của 言語知識:**
  - Chọn (a) `skill: reading` + mã `v_`/`g_`. Không đổi enum nên không đụng tiếng Anh/Trung.
  - Không chọn (b) thêm `Skill::Language`: cột `attempts.skill`, báo cáo, lộ trình và frontend của cả ba ngôn ngữ đều phải sửa.
- **skill_tag mới:** ja_kanji_reading, ja_orthography, ja_particle, ja_conjugation, ja_keigo, ja_grammar_form, ja_sentence_order, ja_text_grammar, ja_info_search, ja_utterance, ja_quick_response. Các tag chung (main_idea, detail, inference, paraphrase…) dùng lại.

### 2.6 Cấu trúc đề JLPT hiện hành

| Cấp | Khối giờ (phút) | 文字・語彙: số câu | 文法 | 読解 | 聴解 | Tổng (đề 12/2026) | 得点区分 · đạt · điểm liệt |
|---|---|---|---|---|---|---|---|
| N5 | 文字・語彙 20 · 文法・読解 40 · 聴解 30 ✅ | 漢字読み 7, 表記 5, 文脈規定 6, 言い換え類義 3 = 21 | 形式 9, 組み立て 4, 文章 4 = 17 | 短文 2, 中文 2, 情報検索 1 = 5 | 課題 7, ポイント 6, 発話 5, 即時 6 = 24 | 67 ◐ | 言語知識・読解 0–120 (liệt <38), 聴解 0–60 (liệt <19); tổng 180, đạt 80 ✅ |
| N4 | 25 · 55 · 35 ✅ | 7, 5, 8, 4, 用法 4 = 28 | 13, 4, 4 = 21 | 3, 3, 2 = 8 | 8, 7, 5, 8 = 28 | 85 ◐ | Như N5; đạt 90 ✅ |
| N3 | 30 · 70 · 40 ✅ | 8, 6, 11, 5, 5 = 35 | 13, 5, 4 = 22 ❓ (sách cũ: 文章 5) | 短文 4, 中文 6, 長文 4, 情報 2 = 16 | 課題 6, ポイント 6, 概要 3, 発話 4, 即時 9 = 28 | 101 ◐ | 言語知識 / 読解 / 聴解 mỗi phần 0–60, liệt <19; đạt 95 ✅ |
| N2 | 言語知識・読解 105 · 聴解 50 ◐ | 5, 5, 語形成 3, 7, 5, 5 = 30 | 12, 5, 4 = 21 | 短文 5, 中文 8, 統合 2, 主張 3, 情報 2 = 20 | 課題 5, ポイント 6, 概要 5, 即時 11, 統合 3 = 30 | 101 ◐ | Như N3; đạt 90 ✅ |
| N1 | 110 · 55 ✅ (聴解 60→55 từ 12/2022) | 6, 文脈 7, 6, 用法 6 = 25 | 10, 5, 4 = 19 | 短文 4, 中文 8, 長文 3, 統合 2, 主張 3, 情報 2 = 22 | 5, 6, 5, 11, 3 = 30 ✅ | 96 ◐ | Như N3; đạt 100 ✅ |

Ghi chú:
- **Thay đổi chính thức:**
  - N4/N5 đổi thời gian và số câu dự kiến từ kỳ 12/2020 ✅.
  - N1 đổi từ kỳ 12/2022: 聴解 từ 6/7/6/13/3 câu xuống 5/6/5/11/3 ✅.
  - Không có thông báo nào cho N2/N3.
  - Số câu chính thức chỉ là "目安" (dự kiến), thay đổi theo từng kỳ ✅. Sách hướng dẫn 2009 vẫn ghi số cũ, nên không lấy số liệu từ đó.
- **Số câu trong bảng** là đề thật 12/2026, đếm từ bảng đáp án không chính thức (passjapanese). Các số này khớp số dự kiến công bố cho N4/N5 và phần 聴解 N1.
  - Các số dự kiến cũ khác (N2 語形成 5, 即時 12, 統合 4; N1 中文 9, 長文 4…) ghi ❓.
  - `ja::blueprint` lấy số của đề 12/2026 làm mặc định.
- **Phương án trả lời:** 4 phương án, đánh số 1–4. 発話表現/即時応答 có 3 phương án và chỉ phát qua âm thanh ◐. Bài nghe chỉ phát một lần ◐.
- **Điểm và kết quả:**
  - Điểm là 尺度得点 (thang đã cân bằng), không phải điểm thô. Phải đạt tổng điểm và mọi phần đều ≥ 基準点 mới đỗ ✅.
  - Phiếu điểm có 参考情報 A (≥67%), B (34–<67%), C (<34%) cho các phần nhỏ (文字・語彙, 文法; N4–N5 có thêm 読解). Phần này không dùng để xét đỗ ✅.
  - Phiếu điểm bản 2025 có thêm nhãn CEFR: N5 ≥80 → A1; N4 ≥90 → A2; N3 95–103 → A2, ≥104 → B1; N2 90–111 → B1, ≥112 → B2; N1 100–141 → B2, ≥142 → C1 ✅.
- **Danh sách từ, kanji, ngữ pháp:** JLPT **không công bố** từ năm 2010 ✅, nên phải dùng danh sách cộng đồng (mục 5).

### 2.7 Luật validator (`src/ja/validate.rs`)

| Đối tượng | Lỗi (chặn nạp) | Cảnh báo |
|---|---|---|
| Item jlpt | `jlpt_level` ngoài 1–5; section sai danh sách, sai skill hoặc sai cấp; QType khác `mcq`; số phương án không phải 4 (hoặc 3 với hatsuwa/sokuji); nhãn không phải 1–4; hatsuwa/sokuji thiếu `options_audio_only`; ★ không đúng mẫu hoặc `answer` lệch `star_order` | `status: draft`; `level` ngoài dải; N5–N4 có kanji mà thiếu furigana |
| Furigana | Ngoặc `{…}` lệch; phần đọc không phải kana; số âm đọc khác 1 và khác số kanji; `plain(furigana) ≠ text` | Phần đọc lệch `kJapanese` của chữ (có thể là 熟字訓 cần rà) |
| AudioLine | `voice` không bắt đầu bằng `ja` | ≥2 người nói mà thiếu `gender` |
| Từ vựng | Sai mẫu id; thiếu kana/jlpt/meaning_vi/pos; trùng (term, kana) mà không có `#n` | Số âm Hán Việt lệch; ví dụ không chứa từ; N5–N4 thiếu ví dụ; kana của ví dụ lệch `ja.kana` |
| Kanji | Không phải đúng 1 kanji; số nét ngoài 1–30; bộ ngoài 1–214; on không phải katakana; kun không phải hiragana | Chữ dùng trong từ N5–N3 nhưng chưa có trong bảng |
| Độ khó | – | Hơn 10% kanji (không có furigana) hoặc từ vượt cấp +1 |
| Vị trí file | – | Thực thể ja nằm ngoài `content/ja/` hoặc ngược lại |

## 3. Chấm điểm tiếng Nhật

### 3.1 Chuẩn hóa (`src/ja/text.rs`, `src/ja/kana.rs`)

- **`normalize_ja`:**
  - Đổi ASCII toàn độ sang bán độ (dùng lại `cjk::fold_fullwidth`).
  - Đổi katakana bán độ sang toàn độ và ghép dấu đục: ｶﾞ → ガ.
  - Ghép dấu đục dạng tổ hợp U+3099/309A và dạng rời ゛゜ (văn bản NFD từ macOS).
  - Thống nhất 〜/～ và ー/－.
  - Bỏ khoảng trắng (cả U+3000) và dấu câu 、。・「」『』（）！？…
  - Đưa chữ Latin về chữ thường. **Không** đổi t2s, không đổi kanji.
- **`to_hiragana`:** katakana trừ 0x60 (ヴ→ゔ, ヵヶ→ゕゖ). `expand_choon` thay ー bằng nguyên âm liền trước, chỉ dùng khi so cách đọc từ ngoại lai.
- **Chấp nhận tương đương:** hiragana và katakana khi so cách đọc; ヶ/ケ/か/カ trong lượng từ; 〜 và ～.
- **Không** coi là tương đương: trường âm, っ, âm đục, âm ghép (きょ/きよ), ぢ/じ, づ/ず. Đây chính là các bẫy của 漢字読み, nên chấm sai nhưng phản hồi riêng.

### 3.2 Chấm cách đọc (`src/ja/reading.rs`)

- **Đầu vào:**
  - Kana: đủ cả hiragana lẫn katakana.
  - Romaji: chấp nhận Hepburn, kunrei và wāpuro (`shi/si`, `tsu/tu`, `fu/hu`, `ji/zi`, `di`→ぢ, `du`→づ, `nn`/`n'`, phụ âm đôi→っ, `xtu`/`ltu`). Romaji được chuyển sang kana trước khi so.
  - Chữ có dấu trường âm (ō, â, ê) là mơ hồ, nên thử cả おう lẫn おお.
- **Kết quả:** `Correct` | `Near{kind: long_vowel|sokuon|voicing|yoon|small, pos}` | `Wrong`.
  - Gióng hai chuỗi kana; mọi chỗ khác nhau phải cùng thuộc một loại "gần đúng" thì mới ra `Near`.
- **Đồng bộ Rust và JS:** bộ test vector chung `tests/fixtures/ja-romaji.json` chạy cho cả Rust và `ja.js` (phần xem trước romaji→kana khi gõ).

### 3.3 Bảng chấm

| Dạng | Chấm offline | AI (tùy chọn) |
|---|---|---|
| Mọi câu đề JLPT (mcq 1–4, ★, chỉ nghe) | Đúng/sai | – |
| `reading` (kanji → cách đọc), luyện kana | Mục 3.2; ghi `ja_drill_log` để thống kê lỗi trường âm, っ, âm đục | – |
| `vi2ja`, `cloze`, `listen` có gõ | Đúng khi `normalize_ja` khớp `term`/`alt`, **hoặc** khi cả câu trả lời là kana và khớp `ja.kana` (ghi chú "nên viết 食べる"). Kanji khác cùng âm (会う/合う) là sai, kèm gợi ý đồng âm từ âm On/Kun của bảng kanji | – |
| `hyoki` (chọn kanji đúng) | Đúng/sai; phương án nhiễu là kanji cùng âm hoặc giống dáng | – |
| Chia động từ (grammar `type`) | `normalize_ja` khớp `answers`, hoặc kana/romaji khớp `answer_kana` | – |
| Chính tả nghe (luyện) | LCS theo **đoạn ruby**: mỗi đoạn tham chiếu khớp hoặc chữ gốc hoặc cách đọc. Gõ kana thay kanji vẫn đúng; kanji sai thì tính lỗi. Ra % ký tự đúng và các loại lỗi | – |
| Bổ trợ J4: viết câu theo mẫu, shadowing ASR ja-JP | Có mẫu ngữ pháp; 1 câu; độ dài; kết thúc bằng 。; % ký tự khớp với LCS | Ngữ pháp, độ tự nhiên |

### 3.4 Có tái dùng diff/chrF của `src/zh/text.rs` không

Có, nhưng phải tách lõi trước (PA1), không gọi thẳng:
- **`diff_chars`:** lõi LCS và `char_accuracy` là trung tính. Phần `classify` dùng pinyin (text.rs:121-148) nên đổi thành tham số `&dyn Fn(char,char)->CharDiff`; tiếng Nhật thêm nhãn gần đúng của kana. Chính tả ja dựng thêm DP theo đoạn ruby trên lõi này.
- **`chrf`:** thuật toán n-gram ký tự dùng được cho tiếng Nhật. Hiện hàm gọi `normalize_zh` (có t2s, text.rs:274), nên lõi phải nhận hàm chuẩn hóa: `chrf_with(norm)`. Tiếng Nhật chỉ cần chrF cho bài dịch bổ trợ ở J4.
- **`Lexicon`:** max-match dùng lại được, nhưng phải nhận vị từ ký tự (kanji + kana) và đi kèm bảng khử biến tố tự soạn (`ja::conjugate`) để tra 食べました → 食べる.
- **`fold_fullwidth`:** dùng nguyên.

### 3.5 Điểm phần và điểm tổng

- **Ước tính** điểm phần = max × đúng/tổng (max 60, hoặc 120 với 言語知識・読解 của N4–N5).
  - Gắn nhãn "ước tính", vì JLPT dùng 尺度得点.
  - Đỗ khi tổng ≥ điểm đạt và mọi phần ≥ 基準点. Hiển thị phần bị liệt và A/B/C (mục 2.6).
- **`scoring::jlpt_total(level, parts)`:** test biên 79/80 (N5), phần nghe 18/60 bị liệt, N3 đủ 95 điểm nhưng có phần dưới 19.

## 4. TTS, ASR, IME, phông

Đo ngày 23/12/2026 trên máy này: 12 luồng CPU, app dùng 4 luồng, `audiocpp_server` v0.9.8 CPU. Câu thử 20–29 ký tự, ví dụ `毎朝七時に起きて、駅まで歩いて行きます。`

| Model (`D:\SuperData\Models\native_tts`) | Tiếng Nhật | Giọng | Tốc độ đo được |
|---|---|---|---|
| **Supertonic-3** (434 MB) | ✅ có `ja` trong 31 ngôn ngữ; chế độ chia câu `japanese`, đoạn 120 ký tự | 10 giọng sẵn M1–M5/F1–F5, đủ cho hội thoại nam/nữ | Lần đầu 6,1 s (gồm nạp model). Khi đã nạp: 1,7–2,9 s cho 3,4–4,8 s audio (RTF ≈ 0,4–0,85); 2/12 lần mất khoảng 10 s |
| Qwen3-TTS 1.7B CustomVoice (2,7 GB) | ✅ (10 ngôn ngữ) | Chỉ một giọng bản ngữ Nhật: `ono_anna` (nữ). Giọng nam phải mượn giọng nước khác | ~23 s cho 3,4–5,6 s audio (RTF ≈ 4–7) |
| Irodori-TTS v4 small (1,3 GB) | Chỉ tiếng Nhật | Không có giọng sẵn (chạy không mẫu hoặc clone) | 62–98 s (RTF ≈ 16–18): loại khi chạy CPU |
| OmniVoice, Chatterbox, CosyVoice3 | Có ja | Cần audio giọng mẫu | Chưa đo |
| Kokoro (spec có ja) | – | Chưa có model trong kho | – |

| Hạng mục | Thiết kế | Dự phòng / ghi chú |
|---|---|---|
| Engine ja | Supertonic `language:"ja"`, chạy cùng tiến trình với en nên không phải nạp lại. Biến `JA_LOCAL_TTS` mặc định bật sau khi qua cổng nghe. `/api/speech/status` trả `langs.ja` | **Cổng nghe (J1D, người dùng):** nghe 30 câu N5–N4 có 熟字訓/từ đa âm (今日, 一日, 二十日, 上手, 大人, 一人). Supertonic nhận ký tự thô (unicode indexer) nên có thể đọc sai kanji. Phương án: gửi chuỗi kana sinh từ furigana (`JA_TTS_INPUT=kana`); đổi lại ngữ điệu có thể kém hơn |
| Giọng theo người nói | Gán theo speaker/gender như `voiceFor` | Qwen3 `ono_anna` chỉ là tùy chọn cho giọng kể nữ |
| Sinh trước | Bài nghe N5–N4 khoảng 156 câu × ~20 s ≈ 52 phút audio. Supertonic mất ~26 phút CPU, Qwen3 mất 3,5–6 giờ | Cache theo `engine+lang+voice+text` |
| Giọng trình duyệt | Lọc `^ja([-_]JP)?$`. Nữ: Nanami, Haruka, Ayumi, Kyoko; nam: Keita, Ichiro, Otoya, theo tên giọng | Không có giọng thì hiện transcript và hướng dẫn cài giọng; chặn chế độ thi |
| Chia câu, tốc độ | Tách theo 。！？, mỗi đoạn ≤ 100 ký tự. Tốc độ N5 0,85; N4 0,9; N3+ 1,0 ❓ | – |
| ASR | Web Speech `ja-JP` trên Chrome/Edge (cần mạng, audio gửi cho nhà cung cấp, phải ghi rõ). Chỉ dùng cho shadowing ở J4 | Firefox không hỗ trợ thì cho gõ. ASR chạy trên máy (spec `qwen3_asr`/`sense_asr` có ja) để sau |
| Phông | Không thêm phông ngoài. `:lang(ja)` dùng "Yu Gothic UI", "Yu Gothic", Meiryo, "Hiragino Sans", "Noto Sans CJK JP", "Noto Sans JP". Mọi chữ Nhật gắn `lang="ja"` | Máy thiếu phông thì ghi trong bài hướng dẫn |
| IME | Microsoft IME, Google 日本語入力, macOS, Gboard. Bỏ qua Enter khi đang soạn hoặc keyCode 229 (dùng lại `cjk.onEnter`) | Ô cách đọc nhận romaji và hiện bản kana xem trước, nên không cài IME vẫn luyện được. Ô đòi kanji mà nhận chữ Latin thì gợi ý bật IME |

## 5. Pipeline dữ liệu mở

| Nguồn | Dùng cho | Giấy phép | Quyết định |
|---|---|---|---|
| Danh sách JLPT của Jonathan Waller (tanos.co.uk, nay không truy cập được), qua bản chép Bluskyo/JLPT_Vocabulary hoặc jamsinclair/open-anki-jlpt-decks | Cấp N cho từ và kanji; kana của từ | CC BY ◐ (nhiều dự án trích "use … however you like, but credit my site"); mã repo là MIT | **Dùng, đóng gói, ghi công.** Ghim commit và sha. Cỡ danh sách: N5 684, N4 640, N3 1.730, N2 1.812, N1 3.427 ◐. Cấp dựa trên danh sách trước 2010 ◐ |
| Unihan (`Unihan.zip`, UAX #38 bản 41 / Unicode 18) | `kJapanese` (kana), `kJoyoKanji`, `kTotalStrokes`, `kRSUnicode`, `kRSAdobe_Japan1_6`, `kVietnamese`, các trường biến thể | Unicode License v3 | **Dùng**, giữ thông báo bản quyền. Pin bản riêng trong `scripts/ja/sources.json` |
| Bảng của pipeline zh: `radicals.txt`, `hanviet.txt`, `data/chars.tsv` | Tên bộ thủ, Hán Việt | Tự soạn / Unicode | Chỉ đọc. Pipeline ja không sửa các file này |
| UniDic (NINJAL) | Trọng âm `aType` | Chọn một trong GPL/LGPL/BSD; dùng BSD-3 | Tùy chọn (mục 8). Trích tập con vào `scripts/ja/data/pitch.tsv`, kèm giấy phép |
| Tatoeba | Tham khảo câu ví dụ | CC BY 2.0 FR | Ưu tiên tự soạn. Câu nào lấy nguyên văn thì ghi id và ghi công |
| JMdict, KANJIDIC2 (EDRDG) | Tra nghĩa/âm khi soạn | CC BY-SA 4.0 | **Không đóng gói.** Chỉ tra tay; nghĩa Việt tự viết |
| KanjiVG | Thứ tự nét | CC BY-SA 3.0 | Không đóng gói ở v1 |
| OpenJLPT, yomitan-jlpt-vocab | Đối chiếu cấp | CC BY-SA 4.0 | Chỉ đối chiếu khi soạn, không đóng gói |
| Kanjium | Trọng âm | CC BY-SA 4.0, nguồn dữ liệu không rõ | Không dùng |
| Đề mẫu / bộ đề chính thức JLPT | Đối chiếu cấu trúc | Có bản quyền | Chỉ ghi số câu, dạng câu, thời gian vào `ja::blueprint`; không chép nội dung đề |

Các bước (chỉ dùng stdlib Node; dùng lại `parseCsv`/`readTsv` của `scripts/zh/lib.cjs`):
1. Tải nguồn bằng tay vào `local/ja-sources/` (`/local/` đã có trong gitignore).
2. `scripts/ja/extract_sources.cjs`: kiểm sha256 theo `scripts/ja/sources.json`, rồi trích vào `scripts/ja/data/*.tsv`. Phần trích được commit để `--check` chạy offline.
3. Soạn ở `scripts/ja/authoring/*.txt`: nghĩa, ví dụ, từ loại, nhóm bài, Hán Việt theo âm On, âm kanji đã rà, bẫy Hán Việt.
4. `scripts/ja/build_lexicon.cjs [--check]`: sinh `content/ja/vocab/n{5..1}.json`, `content/ja/kanji/{kanji,courses}.json`. JSON xuất ổn định như zh.
5. `scripts/ja/annotate.cjs [--check]`:
   - Sinh furigana nháp cho câu ví dụ, item và task: max-match trên từ điển nội bộ, kết hợp bảng kanji.
   - Liệt kê các chỗ đa âm/熟字訓 cần người rà.
   - Xuất hồ sơ độ khó của từng bài.
6. Kiểm tra cuối: `cargo run -q -- validate`; `tests/ja-data.test.cjs` chạy lại bước 4–5 với `--check`.

Ghi công:
- Khóa `source` ở đầu mỗi JSON sinh ra; header trong từng TSV.
- `content/ja/resources.json`, hiện qua trường `license_note_vi`.
- Mục "Nguồn dữ liệu tiếng Nhật" trong README.md.
- Câu mẫu: "JLPT N5–N1 vocabulary and kanji lists by Jonathan Waller (tanos.co.uk), CC BY; Unihan © Unicode, Inc."

## 6. UI

| Màn hình | Khi học tiếng Nhật |
|---|---|
| Bộ chọn ngôn ngữ | Thêm "日 · JLPT N4"; `body.dataset.lang` lấy theo `profile.lang`. "+ Thêm ngôn ngữ" liệt kê mọi ngôn ngữ chưa có hồ sơ |
| Mục tiêu | Chọn N5…N1; gợi ý ngày thi tháng 7/12; ghi chú "không thi Nói/Viết"; đổi cấp sẽ xóa ước tính |
| Tổng quan, Lộ trình, Báo cáo | 3 phần điểm (N4–N5: 2) có vạch liệt và A/B/C; độ phủ từ + kanji theo N; lỗi đọc hay gặp (trường âm/っ/âm đục); tỷ lệ thời gian theo ngôn ngữ |
| **Kana (mới)** | Bảng 50 âm hira/kata, luyện nghe–chọn / gõ / đọc, cặp dễ nhầm, ma trận nhầm |
| Khóa từ vựng, Flashcard | Thẻ chữ lớn, furigana, Hán Việt, romaji (ẩn mặc định), ví dụ có ruby, bẫy Hán Việt, nhóm chia động từ |
| **Kanji (mới)** | On/kun, số nét, bộ (tên Việt), Hán Việt, nghĩa, từ chứa chữ; khóa kanji N5/N4 |
| Từ vựng | Danh sách theo N; tìm theo kanji, kana, romaji, Hán Việt hoặc nghĩa |
| Ngữ pháp | Theo N; game chọn mẫu, sắp xếp ★, chia động từ |
| Luyện tập, Thi thử, Sổ lỗi | Mondai xếp trong 4 nhóm; nhãn 1–4; phương án chỉ nghe; ★; đồng hồ theo khối giờ; chế độ thi chỉ cho nghe một lần |
| Đọc/nghe mở rộng | Bài có furigana; bấm từ để tra (`/api/ja/lookup` có khử biến tố); chính tả nghe |
| Viết, Nói | Ẩn ở v1; J4 mở mục "Bổ trợ" |
| Tin tức & sách, YouTube, Chủ đề | Ẩn, ghi chú "chỉ có tiếng Anh" |

- **Furigana có 3 chế độ:** tất cả (mặc định N5–N4) / chỉ kanji vượt cấp mục tiêu (mặc định từ N3) / tắt.
  - Dùng `rt{visibility:hidden}` nên dòng không nhảy khi bật/tắt; lưu lựa chọn theo user.
  - Chừa line-height cho ruby, `ruby-position: over`.
- **Phím tắt** (platform.js; bảng `?` chỉ hiện nhóm tiếng Nhật khi đang học):
  - `P` xoay vòng 3 chế độ furigana (cùng phím với pinyin, dễ nhớ).
  - `H` bật/tắt Hán Việt, `R` nghe lại, `O` bật/tắt romaji.
  - `1–4` chọn đáp án hoặc chọn kana.
  - `g l` chuyển ngôn ngữ (đã có).
- **Ô nhập tiếng Nhật:** `lang="ja"`, `autocapitalize=off`, `spellcheck=false`, phím Enter có chặn IME.
- **Responsive:** thẻ chữ `clamp(48px,12vw,96px)`; bảng chuyển thành thẻ ở màn hẹp. Kéo ★ phải có cách làm bằng chạm và bàn phím. Test Playwright ở 360/768/1280.

## 7. Kế hoạch triển khai

Quy tắc (như ZP §7):
- Mỗi agent chỉ sửa file trong cột "Sở hữu"; mỗi đợt chỉ một agent giữ migration và `static/app.js`.
- `static/ja.js` đổi chủ theo đợt: J0B → J1D → J2D. `scripts/ja/**` luôn thuộc agent pipeline. `src/cjk/*` chỉ sửa ở J0A, sau đó khóa: muốn đổi phải chạy test cả zh lẫn ja.
- **Cổng chung:** `cargo test`, `cargo run -q -- validate`, `node --test tests/*.cjs` xanh; test tiếng Anh và tiếng Trung giữ nguyên số liệu.
- **Điều kiện:** Đợt 0–4 tiếng Trung đã merge; làm trên nhánh mới tách từ đó.

### Đợt J0: Nền tảng (chặn mọi đợt sau)

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| J0A Backend (deep-worker) | `src/content/{model,mod}.rs`<br>`src/cjk/*` + `src/zh/text.rs` (lớp bọc)<br>`src/ja/*` (khung + `validate.rs`)<br>`migrations/016_ja_drill.sql`, `src/db.rs`<br>`src/api.rs`, `src/main.rs`<br>Phần rà soát (mục 1.6) trong learning, production, reports, roadmap, scoring, tests_api, ai, courses (struct), grammar (struct), speech (khóa cache)<br>`src/regression.rs`, `content/ja/sample/*` | Tạo được hồ sơ JLPT; chuyển en↔zh↔ja không mất dữ liệu; DB phiên bản 15 nâng cấp đúng; sample ja qua validate; zh API và test không đổi | Rust: migration 15→16; Exam::Jlpt; luật validator; `zh::text` cho kết quả như trước<br>`tests/ja-foundation.integration.cjs` | Sót chỗ `== Exam::Hsk`; xung đột với nhánh zh |
| J0B Frontend vỏ (implementer) | `static/{app,platform,reports,roadmap}.js`<br>`static/{style.css,index.html,sw.js}`<br>`static/{cjk,zh,ja}.js` | Bộ chọn 3 ngôn ngữ; form mục tiêu JLPT; `isZh` → `langOf`; `markLang` theo lang; khung `EnglishPathJa` (speak, ruby, toKana, setFurigana); SW có ja | `tests/ja-shell.browser.cjs` (360px); mọi test browser zh xanh | Lệch hợp đồng API, giải quyết bằng bảng mục 1.4 |

### Đợt J1: Từ vựng + kanji + kana + SRS + lộ trình (song song)

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| J1A Pipeline (implementer + người rà) | `scripts/ja/**`<br>`content/ja/{vocab,kanji}/*`, `content/ja/resources.json`<br>README (mục nguồn) | ~1.320 từ N5–N4 đủ trường; 680 từ N5 `reviewed`; ~250–300 kanji đã rà on/kun/Hán Việt; khóa kanji N5/N4; `--check` xanh khi offline | `tests/ja-data.test.cjs` | Giấy phép danh sách; tốc độ rà |
| J1B Lõi kana/chuẩn hóa (implementer) | `src/ja/{kana,text,ruby,reading,conjugate}.rs`<br>`tests/fixtures/ja-romaji.json` | romaji↔kana; kata↔hira; katakana bán độ; `normalize_ja`; `grade_reading` gần đúng; furigana parse/plain/reading; chia + khử biến tố (v1, v5, する, 来る, い/な) | Unit test (ō, n', っ, ぢ/づ, NFD, ｶﾞ) | Trường hợp đặc biệt: 行く→行って, ある→ない |
| J1C Courses ja + kana (implementer) | `src/courses.rs`<br>`src/ja/{vocab_api,kana_drill,kanji}.rs` | Học/ôn từ và kanji bằng FSRS với 6 dạng câu; luyện kana ghi `ja_drill_log`; `/api/ja/words`, `/api/ja/kanji/{ch}`, `/api/ja/levels` | `tests/ja-vocab.integration.cjs` + unit test | Đụng nhánh zh trong `make_question`/`grade` |
| J1D Giọng ja (implementer) | `src/speech.rs`<br>`static/ja.js` | Supertonic ja (đa giọng), khóa cache có lang, `JA_TTS_INPUT`; giọng trình duyệt; transcript. **Người dùng qua cổng nghe** | `tests/ja-speech.integration.cjs` (LOCAL_TTS=0 và stub) | Đọc sai kanji: cổng nghe + chế độ kana |
| J1E Frontend từ/kanji/kana (implementer) | `static/{app.js,style.css,platform.js}` | Thẻ chữ, ruby, Hán Việt; trang Kana/Kanji/Từ vựng; phím tắt; chặn Enter khi soạn IME | `tests/ja-vocab.browser.cjs` | `app.js` lớn: chỉ sửa đúng vùng cần |
| J1F Lộ trình/báo cáo (deep-worker) | `src/{roadmap,reports,scoring}.rs`<br>`static/{reports,roadmap}.js` | Lộ trình JLPT có giai đoạn kana, hạn mức từ + kanji/ngày, ngữ pháp; báo cáo độ phủ; `level_words` dùng chung (giữ wrapper HSK) | `tests/ja-roadmap.integration.cjs` + unit test | Thứ tự cấp ngược; ba lộ trình cộng lại vượt quỹ thời gian/ngày |

### Đợt J2: Nghe/Đọc + Ngữ pháp

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| J2A Nội dung N5 / J2A' N4 (mỗi cấp một agent) | `content/ja/{n5,n4}/**`<br>`content/ja/extensive/**` | 3 bộ mỗi cấp, đủ mondai theo bảng 2.6; furigana đã rà; 30 bài đọc mở rộng | `annotate --check`, validate | Chất lượng tự soạn; tranh |
| J2B Ngữ pháp + bài chiến lược | `content/ja/grammar/**`, `content/ja/lessons/**` | ~120 điểm ngữ pháp (N5 ~50, N4 ~70) × (1 bài + 6 bài tập); 16 bài chiến lược | validate | Thiếu người rà tiếng Nhật |
| J2C Backend luyện tập (implementer) | `src/api.rs` (practice/catalog)<br>`src/learning.rs`, `src/grammar.rs`<br>`src/ja/lookup.rs` | Luyện theo mondai, lọc theo cấp; chính tả theo đoạn ruby; tra từ có khử biến tố; chấm grammar theo lang | Unit test + `tests/ja-practice.integration.cjs` | Elo lẫn giữa các cấp (đã có `@n{N}`) |
| J2D Frontend luyện tập (implementer) | `static/{app.js,style.css,ja.js}` | Giao diện mondai; 3 chế độ furigana; popup tra từ; ★ bằng chạm/phím; chia động từ | `tests/ja-practice.browser.cjs` | Thao tác kéo trên di động |

### Đợt J3: Đề thi thử

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| J3A Blueprint + backend thi (deep-worker) | `src/ja/blueprint.rs`, `src/content/paper.rs` (chuyển `Part`; zh re-export)<br>`src/tests_api.rs`, `src/{scoring,reports}.rs` | Đối chiếu lại jlpt.jp khi trang mở; đề full đúng số câu từng mondai; khối giờ; dự đoán đỗ/liệt + A/B/C; khóa câu khi đang thi | Rust: số câu theo cấp, từ chối khi thiếu câu, biên điểm<br>`tests/ja-mock.integration.cjs` | Số câu "目安" đổi theo kỳ |
| J3B Ghép đề | `content/ja/mocks/**` | 2 đề full mỗi cấp N5, N4, gom theo `test_id` | validate | Thiếu câu |
| J3C Frontend thi (implementer) | `static/{app.js,reports.js}` | Đồng hồ theo khối; nghe một lần; trang kết quả có vạch liệt | `tests/ja-mock.browser.cjs` | – |

### Đợt J4: Bổ trợ và mở rộng (sau v1)

- Shadowing (ASR ja-JP); viết câu theo mẫu (AI tùy chọn); trọng âm (UniDic); nội dung N3 rồi N2–N1; ASR trên máy; thứ tự nét (nếu người dùng tự cài gói KanjiVG ở máy, không đóng gói).

### Khối lượng nội dung tự soạn

| Hạng mục | N5–N4 (v1, khuyến nghị) | N3 (v1.1) | N2–N1 (v2) |
|---|---|---|---|
| Từ vựng | ~1.320 (680 + 640), đủ trường, 1 ví dụ có furigana | +~1.730 | +~5.240; nghĩa + Hán Việt, ví dụ tùy chọn |
| Kanji | ~250–300 (N5 ~80–100, N4 ~170) ❓, đủ on/kun/Hán Việt/nghĩa | +~370 | +~1.400 |
| Kana | ~200 thẻ + ~40 cặp dễ nhầm (bảng trong code) | – | – |
| Ngữ pháp | ~120 điểm × (1 bài + 6 bài tập) | +~100 | +~200 |
| Câu đề (3 bộ/cấp: 2 đề thi + 1 kho luyện) | N5 3×67 + N4 3×85 ≈ 456 câu (156 câu nghe có script) | 3×101 = 303 | 2×(101+96) ≈ 394 |
| Bài chiến lược (tiếng Việt) | ~16: kana, Hán Việt ↔ âm On, IME, cấu trúc đề, từng mondai | +5 | +6 |
| Đọc mở rộng | 30 đoạn, 100–400 ký tự | 20 | 10 |

## 8. Cần người dùng quyết định

**Đã chốt cho v1:** áp dụng mặc định an toàn ghi trong từng mục dưới đây (người dùng có thể đổi sau). Cụ thể:
- Lấy cấp N từ danh sách Waller (CC BY). Các nguồn ShareAlike chỉ dùng để đối chiếu.
- Không đóng gói dữ liệu CC BY-SA.
- Mặc định dùng giọng ja-JP của trình duyệt. Supertonic chỉ bật sau khi người dùng nghe thử và duyệt.
- Phần trọng âm để sang v1.1.
- Tranh minh họa được mô tả bằng chữ.
- Viết/Nói bổ trợ làm ở đợt J4.
- Chưa làm thứ tự nét.
- Ẩn romaji.
- Phạm vi v1 gồm N5 và N4.

**Mặc định an toàn cho v1 (có thể đổi sau):**
1. Làm N5–N4 trước, N3 ở v1.1, N2–N1 ở v2.
2. Cấp N theo danh sách Waller (CC BY), ghi công.
3. Không đóng gói dữ liệu ShareAlike.
4. Âm đọc kanji lấy từ Unihan và rà tay.
5. Giọng trình duyệt ja-JP cho tới khi qua cổng nghe.
6. Tranh mô tả bằng chữ.
7. Romaji ẩn.
8. Trọng âm, thứ tự nét, Viết/Nói bổ trợ: để sau v1.

| # | Cần quyết | Khuyến nghị | Phương án khác |
|---|---|---|---|
| 1 | Nguồn cấp N | Waller (CC BY) qua bản chép ghim commit | OpenJLPT / yomitan (CC BY-SA): chỉ đối chiếu, nếu đóng gói thì file đó phải giữ CC BY-SA |
| 2 | JMdict/KANJIDIC2/KanjiVG (CC BY-SA) | Chỉ tra khi soạn, không đóng gói (thống nhất với CC-CEDICT) | Chấp nhận CC BY-SA cho `content/ja/vocab/*` |
| 3 | TTS tiếng Nhật | Supertonic-3 bật mặc định sau cổng nghe. Gửi chữ hay kana (`JA_TTS_INPUT`) quyết theo kết quả nghe | Qwen3 `ono_anna` (chậm hơn 8–14 lần, một giọng nữ); chỉ dùng trình duyệt |
| 4 | Trọng âm | v1.1, lấy từ UniDic (BSD-3) | Không làm |
| 5 | Tranh cho 課題理解/発話表現 N5–N4 | Mô tả bằng chữ | Dùng lại `content/assets`, hoặc đặt vẽ |
| 6 | Viết/Nói bổ trợ | Để J4, không tính điểm | Mở luôn ở v1 kèm chấm AI |
| 7 | Thứ tự nét | Không làm ở v1 | Người dùng tự cài gói KanjiVG trên máy |
| 8 | Romaji | Ẩn; chỉ hiện trong 2 tuần đầu của lộ trình N5 | Luôn hiện |

Không cần dependency Rust/npm mới.

## 9. Nguồn đã tra (23/12/2026)

- **JLPT chính thức** (đang bảo trì, đọc qua trích đoạn):
  - [試験科目と問題の構成](https://www.jlpt.jp/guideline/testsections.html)
  - [N4/N5 đổi từ 12/2020](https://www.jlpt.jp/topics/202011051597200631.html)
  - [N1 đổi từ 12/2022](https://www.jlpt.jp/topics/202208051659676565.html)
  - [得点区分・合否判定](https://www.jlpt.jp/guideline/results.html)
  - [合格点 N4/N5](https://www.jlpt.jp/topics/201101311296450385.html)
  - [Hướng dẫn đọc phiếu điểm 2025](https://www.jlpt.jp/guideline/pdf/understandingscorereport_2025_revise.pdf)
  - [FAQ: không công bố 出題基準](https://www.jlpt.jp/faq/)
  - [Guidebook 2009 (số liệu cũ)](https://www.jlpt.jp/reference/pdf/guidebook1.pdf)
  - [Test Guide 2025 (Edinburgh)](https://col.ed.ac.uk/sites/default/files/2025-06/JLPT%20Test%20Guide%202025.pdf)
  - [JEES](https://info.jees-jlpt.jp/)
- **Đề 12/2026, không chính thức ◐:**
  - Bảng đáp án passjapanese: [N5](https://passjapanese.com/ja/blog/jlpt-n5-december-2026-answers) · [N4](https://passjapanese.com/ja/blog/jlpt-n4-december-2026-answers) · [N3](https://passjapanese.com/ja/blog/jlpt-n3-december-2026-answers) · [N2](https://passjapanese.com/ja/blog/jlpt-n2-december-2026-answers) · [N1](https://passjapanese.com/ja/blog/jlpt-n1-december-2026-answers)
  - [Thời gian thi 2026 (atsoho, dẫn JEES)](https://atsoho.com/blog/jlpt-exam)
- **Dữ liệu:**
  - [Bluskyo/JLPT_Vocabulary](https://github.com/Bluskyo/JLPT_Vocabulary)
  - [jamsinclair/open-anki-jlpt-decks](https://github.com/jamsinclair/open-anki-jlpt-decks)
  - [evanclan/OpenJLPT](https://github.com/evanclan/OpenJLPT)
  - [UAX #38 Unihan](https://www.unicode.org/reports/tr38/)
  - [UniDic (unidic-py)](https://github.com/polm/unidic-py)
  - [Kanjium](https://github.com/mifunetoshiro/kanjium)
  - [EDRDG licence](https://www.edrdg.org/edrdg/licence.html)
  - [KanjiVG](https://kanjivg.tagaini.net/)
  - [Tatoeba](https://tatoeba.org/)
- **Máy cục bộ:** `D:\SuperData\Tools\audiocpp_v0.9.8_cpu\model_specs\{supertonic,qwen3_tts,irodori_tts,omnivoice,chatterbox,cosyvoice3,kokoro_tts,qwen3_asr}.json`. Số đo TTS lấy bằng script tạm, không nằm trong repo.

## 10. Phương pháp đào tạo (đã tra cứu 23/12/2026)

Phần dùng chung (PA1 `src/method.rs`, hạn mức thẻ mới theo tải ôn, ngưỡng Hard theo loại thẻ, các nhãn [NC]/[SL]/[GĐ]) ở `PLAN.md`, mục "Phương pháp đào tạo". J1C đang thêm các thẻ `reading`/`hyoki`/`cloze`/`kanji_reading` vào `src/courses.rs` (chưa commit). Mục này điều chỉnh thứ tự và trọng số các thẻ đó, và bổ sung phần lộ trình.

**Hiện trạng**
- Lộ trình JLPT chỉ xoay Nghe/Đọc, buổi phụ luôn là `error_review`. Chưa có buổi kana, hạn mức từ + kanji hay buổi ngữ pháp.
- `vi2ja` xuất hiện từ độ bền 3 với trọng số ngang các thẻ khác, dù JLPT không thi sản sinh.
- Kanji học thành khóa riêng (245 thẻ `jak:`), không gắn với lúc gặp từ chứa nó.
- **Lỗi chặn:** `static/app.js::runCourseQuiz` chỉ có ô nhập cho `vi2en`/`pinyin` (static/app.js:2141). Thẻ `vi2ja` trả `options` rỗng nên người học không có cách trả lời khi từ đạt độ bền 3. Nhãn thẻ tiếng Nhật đang rơi về "Gõ từ tiếng Anh".

### 10.1 Phương pháp chọn
| # | Nguyên tắc | Áp dụng | Cơ sở |
|---|---|---|---|
| 1 | Học kana trước, có hạn thời gian và có cổng | Khởi động tối đa 14 ngày. Tuần 1: hiragana (âm cơ bản, âm đục/bán đục, âm ghép). Tuần 2: katakana + âm đặc biệt. Dùng móc nhớ hình–âm; romaji chỉ là trợ giúp bật tay trong giai đoạn này (§8 #8). Cổng: ≥ 90% đúng trong 100 lượt kana gần nhất (đọc + nghe) và ≥ 85% ở các cặp âm đặc biệt | [NC] 認定の目安 N5: đọc được hiragana, katakana và kanji cơ bản · móc nhớ hình–âm (ERIC ED421397, mẫu nhỏ) · [GĐ] ngưỡng cổng |
| 2 | Âm đặc biệt là điểm yếu dai dẳng của người Việt | Luyện cặp tối thiểu 長音/促音/拗音/âm đục suốt N5–N4, không dừng sau khởi động. Thẻ `reading` báo lỗi theo loại: trường âm, っ, âm đục, âm ghép | [NC] Đỗ Hoàng Ngân 2012/2015: 533 SV ở 4 ĐH; nghe đúng 促音 > 短音 > 長音; lên năm trên vẫn không cải thiện rõ |
| 3 | Học từ trước, kanji đi kèm | Kanji vào SRS khi người học gặp từ đầu tiên chứa nó (≤ 3 kanji/lượt). Thẻ kanji nối chữ với Hán Việt + nghĩa. Âm On học qua từ ghép, âm Kun qua từ thuần Nhật có okurigana | [SL] JLPT hỏi cách đọc và cách viết của từ (漢字読み, 表記), không hỏi kanji đứng riêng |
| 4 | Dạy tường minh quy tắc Hán Việt → âm On, từ N4 | Ở N5, Hán Việt chỉ dùng làm móc nhớ nghĩa. Từ N4 có bài "Hán Việt → On" kèm bẫy `hv_trap`:<br>-c → ク/キ (学 gaku)<br>-ch → キ/ク (石 seki)<br>-t → ツ/チ (一 ichi)<br>-p → trường âm (十 jū)<br>-ng → ウ/イ (東 tō)<br>-nh → イ/ョウ (明 mei)<br>-m/-n → ン (心 shin)<br>Thẻ `kanji_reading` có gợi ý Hán Việt | [NC] Matsuda 2012: người mới gần như không dùng Hán Việt; từ trung cấp, biết tương ứng Hán Việt–On giúp đoán nghĩa và học từ nhanh hơn · Hoàng & Tamaoka 2021: âm giống nhau có lúc gây nhiễu, nên phải học cả bẫy · Bảng tương ứng tự tổng hợp từ Wikipedia (Sino-Japanese) |
| 5 | Furigana rút dần | Bài đọc: N5–N4 hiện đủ (như mặc định hiện có); N3 chỉ hiện ở chữ vượt cấp. Thẻ SRS: hiện furigana ở thẻ độ bền 1–2, ẩn từ độ bền 3 để người học tự nhớ cách đọc (đúng dạng 漢字読み) | [NC] luận án UQ: furigana giúp người mới nhưng cản nhẹ người đã khá · Unesa: thói quen dựa furigana tương quan âm (r = −0,345) với khả năng đọc kanji |
| 6 | Dạy ngữ pháp tường minh rồi luyện theo mẫu | Mỗi ngày 1 mẫu: giải thích bằng tiếng Việt → 6 bài (chọn hình thức, xếp ★, chia động từ) → ôn sau 1–3–7–14–30 ngày (dùng lại lịch của game ngữ pháp) | [NC] Norris & Ortega 2000: dạy tường minh d = 1,13, dạy ngầm d = 0,54 |
| 7 | Nghe chậm trước; đọc mở rộng có furigana | N5–N4: hội thoại chậm + chép chính tả câu ngắn (`ja_dictation` đã có); đọc mở rộng (tadoku) 2 buổi/tuần | [NC] 認定の目安 N5/N4 ghi "ゆっくり" / "ややゆっくり" · tadoku: bằng chứng cho người học tiếng Nhật còn ít, phần lớn là tự đánh giá |

### 10.2 Phân bổ thời gian
| Giai đoạn / cấp | Từ + kanji | Ngữ pháp | Đọc hiểu | Nghe | Kana, âm đặc biệt |
|---|---|---|---|---|---|
| Khởi động (chưa qua cổng) | 30% (chỉ từ viết bằng kana) | – | – | 20% | 50% |
| N5 | 35% | 15% | 20% | 30% | 5 phút × 3 buổi/tuần, tới khi lỗi âm đặc biệt < 10% |
| N4 | 30% | 20% | 20% | 30% | 2 buổi/tuần |
| N3 (v1.1) | 25% | 15% | 25% | 35% | – |

- Hướng phân bổ [SL]: N4–N5 chấm 言語知識・読解 0–120 và 聴解 0–60 (điểm liệt 38/19); N3 có 3 phần, mỗi phần 0–60, nên Nghe và Đọc nặng dần. Con số cụ thể là [GĐ].
- Ngữ pháp và 文字・語彙 luyện trong buổi Đọc với section `g_*`/`v_*` (skill `reading`, §2.5), không thêm skill mới.
- Tham khảo số giờ ◐ (bảng khảo sát 2010–2015 trên Wikipedia): N5 cần 325–600 giờ với người không có nền chữ Hán, 250–450 giờ với người có nền; N4 cần 575–1.000 / 400–700 giờ. Người Việt nằm giữa hai mức: có Hán Việt nhưng không đọc được chữ. Chỉ dùng để cảnh báo mềm khi tổng giờ của lộ trình thấp hơn cận dưới.

### 10.3 Loại thẻ và hạn mức
| Độ bền | J1C đang làm (bốc đều) | Đề xuất (trọng số) |
|---|---|---|
| 1–2 | ja2vi, listen, reading | ja2vi 2 (có furigana) · listen 2 · reading 1 |
| 3 | ja2vi, listen, vi2ja, reading, hyoki | reading 2 (ẩn furigana) · hyoki 1 · ja2vi 1 · listen 1 |
| 4–5 | listen, vi2ja, reading, hyoki, cloze | reading 1 · hyoki 2 · cloze 2 · listen 1 · vi2ja 0,5 |
| Kanji (`jak:`) | kanji2vi, kanji_reading | Độ bền 1–2: kanji2vi. Từ độ bền 3, và chỉ từ mục tiêu N4: kanji_reading có gợi ý Hán Việt |

- Từ chỉ viết bằng kana không có `reading`/`hyoki`; J1C đã đổi các thẻ này sang `ja2vi`.
- Từ mới/ngày = min(15, `new_cap`, số từ còn thiếu tới cấp N mục tiêu ÷ số ngày).
- Kanji ≤ 5/ngày, tính cả kanji đi kèm từ mới.

### 10.4 Thay đổi code
| Ưu tiên | File → hàm | Hành vi mới |
|---|---|---|
| 0 (chặn) | `static/app.js::runCourseQuiz` (J1E) | Thêm ô nhập cho `vi2ja`/`reading` (bật chặn IME khi Enter); đổi nhãn thẻ tiếng Nhật |
| 1 | `src/method.rs` | Trọng số JLPT theo cấp N, `day_mix`, thang thẻ ja, ngưỡng cổng kana |
| 2 | `src/roadmap.rs::plan_of`, `generate` | Tính cổng kana từ `ja_drill_log` (`kind='kana'`, 100 lượt gần nhất), ra `script_days`. Thêm activity `kana`: action mở trang Kana; bằng chứng hoàn thành là `ja_drill_log` trong ngày; chỉ tiêu tuần kind `kana` |
| 3 | `src/roadmap.rs::main_skills`, `generate` | JLPT N5–N4 học `listening`, `reading`, `vocabulary`. Buổi Đọc xoay giữa nhóm 言語知識 (`v_*`, `g_*`) và 読解 (`r_*`): 60 : 40 ở N5–N4, 50 : 50 ở N3 |
| 4 | `src/roadmap.rs::vocab_quota`, cùng `reports::level_words` của J1F | Hạn mức từ + kanji tới cấp N mục tiêu; cảnh báo theo `new_cap` |
| 5 | `src/courses.rs::start` (chế độ learn, ja) | Thêm thẻ `jak:<chữ>` cho các kanji trong những từ vừa chọn mà người học chưa có thẻ (≤ 3/lượt, tính vào hạn mức kanji) |
| 6 | `src/courses.rs::make_question`, `question_view` | Chọn loại thẻ theo bảng 10.3 có trọng số; thêm `show_furigana = level < 3` |
| 7 | `src/ja/kana_drill.rs` | Trọng số các cặp âm đặc biệt theo lỗi gần đây; `stats` tách theo loại 長音, 促音, 拗音, âm đục |
| 8 | `content/ja/lessons/**` | Bài "Hán Việt → On" (bảng quy tắc + bẫy), là một trong 16 bài chiến lược đã dự kiến |
| 9 | `src/roadmap.rs::generate` (buổi phụ JLPT) | Bỏ `error_review` cố định, xoay vòng `grammar` (khi đã có `content/ja/grammar`, J2B) → `dictation` → `extensive` → `error_review` |
| 10 | `src/roadmap.rs::JLPT_METHOD_NOTES` | Viết lại theo phương pháp mới |

**Test thêm**
- `method`: N5 không có `vi2ja` trước độ bền 4; `show_furigana` đổi đúng ở ngưỡng.
- `roadmap`:
  - N5 bắt đầu từ 0: 14 ngày đầu có `kana`. Log kana ≥ 90%: không có buổi khởi động.
  - Buổi Đọc N5 có cả `v_*`/`g_*` và `r_*` đúng tỷ lệ.
  - Hạn mức từ + kanji không vượt trần.
- `courses`: học 食べる khi chưa có thẻ 食 thì lượt học có `jak:食`; không quá 3 kanji mỗi lượt.
- `ja::kana_drill`: cặp âm đặc biệt hay sai được bốc nhiều hơn.
- Browser: `tests/ja-vocab.browser.cjs` trả lời `reading` và `vi2ja` bằng ô nhập ở màn 360 px.

### 10.5 Cần người dùng quyết định
Không có quyết định mới. Romaji, phạm vi N5–N4 và trọng âm giữ như §8.

### 10.6 Nguồn
- [JLPT, N1～N5 認定の目安](https://www.jlpt.jp/about/levelsummary.html) · [Danh sách can-do JLPT (PDF)](https://www.jlpt.jp/about/pdf/cdslist_all_2020.pdf)
- Âm đặc biệt:
  - [Đỗ Hoàng Ngân, nghe trường âm và âm ngắt (VNU)](https://jfs.ulis.vnu.edu.vn/index.php/fs/article/view/11)
  - [Ảnh hưởng của vị trí trường âm và trọng âm](https://jfs.ulis.vnu.edu.vn/index.php/fs/article/view/1069)
  - [田中, người Việt học trường âm/âm ngắn](https://www.jstage.jst.go.jp/article/jaflebulletin/26/0/26_20/_pdf/-char/en)
- Hán Việt và kanji:
  - [Matsuda 2012, trích qua ĐH Kyushu](https://catalog.lib.kyushu-u.ac.jp/opac_download_md/4784713/isgs0072.pdf)
  - [Hoàng & Tamaoka 2021](https://tamaoka.org/scholarly/sadokuari/2021/189.pdf)
  - [Đoán nghĩa từ kanji chưa biết (J-STAGE)](https://www.jstage.jst.go.jp/article/jslk/11/0/11_70/_article/-char/ja/)
  - [ĐH Osaka, cách người học trung–cao cấp dùng Hán Việt](https://ir.library.osaka-u.ac.jp/repo/ouka/all/87567/ffle_05_055.pdf)
  - [Bảng tương ứng âm Hán–Nhật](https://en.wikipedia.org/wiki/Sino-Japanese_vocabulary)
- Furigana và romaji:
  - [Luận án UQ](https://espace.library.uq.edu.au/view/UQ:106481)
  - [Luận án Oxford, romaji và furigana](https://ora.ox.ac.uk/objects/uuid:73e229a0-5aaa-4f15-9a90-66dbc125c943)
  - [Unesa, tương quan với thói quen dùng furigana](https://ejournal.unesa.ac.id/index.php/hikari/article/view/67748)
- Kana, ngữ pháp, đọc:
  - [Móc nhớ hiragana, ERIC ED421397](https://files.eric.ed.gov/fulltext/ED421397.pdf)
  - [Norris & Ortega 2000](https://onlinelibrary.wiley.com/doi/abs/10.1111/0023-8333.00136)
  - [Tadoku (NCC)](https://guides.nccjapan.org/tadoku-extensive-reading)
- Số giờ học ◐: [Wikipedia JLPT](https://en.wikipedia.org/wiki/Japanese-Language_Proficiency_Test)
- Tải ôn: [Anki manual](https://docs.ankiweb.net/deck-options.html)
