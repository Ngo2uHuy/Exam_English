# Kế hoạch: thêm tiếng Hàn (TOPIK 1–6) vào Exam_English

Phạm vi: thêm tiếng Hàn theo kỳ thi TOPIK, đủ dải cấp 1–6 như các ngôn ngữ khác. Gồm lộ trình, Hangul + phát âm + tập viết nét, từ vựng + Hán Hàn (Hán Việt) + SRS, nghe/đọc, ngữ pháp, viết TOPIK II, đề thi thử và thống kê.

Làm TOPIK I (cấp 1–2) trước. Hồ sơ, section, blueprint và cách tính điểm nhận cấp 1–6 ngay từ đầu, nên TOPIK II (cấp 3–6) chỉ phải thêm nội dung và màn hình. Bám kiến trúc của `CHINESE_PLAN.md` (gọi tắt **ZP**) và `JAPANESE_PLAN.md` (**JP**).

Nội dung **thu thập từ nguồn mở trước**. AI chỉ lấp chỗ trống và chuẩn hóa; phần AI lấp giữ `status: "draft"`. Tài liệu này chỉ là thiết kế, chưa có code. Ngày lập: 2026-12-23.

Độ tin cậy:
- ✅ trang chính thức (NIIED, topik.go.kr, 국립국어원).
- ◐ bên thứ ba có dẫn nguồn (trang luyện thi trích hướng dẫn chấm của NIIED, bản chép đề cũ).
- ❓ chưa xác minh, hoặc các nguồn mâu thuẫn.

Số liệu ghi **(đo)** là đếm trực tiếp trên bản nguồn đã ghim sha256 trong `local/sources/manifest.json` (tải ngày 23/12/2026). Nhãn phương pháp [NC]/[SL]/[GĐ] dùng như `PLAN.md`, mục "Phương pháp đào tạo".

Lưu ý: chưa đọc được PDF đáp án chính thức của đề 91 (bản lưu ở Konkuk) bằng công cụ hiện có. Điểm từng câu TOPIK I lấy từ bản chép của learning-korean.com (◐; mỗi phần cộng đúng 100). K3A phải đối chiếu lại.

## 0. Quyết định chính

1. **Kỳ thi `Exam::Topik`**:
   - Mã `"topik"`, lang `ko`, nền tảng `foundation_ko`.
   - `Exam::ALL` có 5 mục; `LANGS` thêm `"ko"`; thêm `ExamScope::Topik`.
   - Module riêng `src/ko/*`. Chỉ gọi `src/cjk/text.rs` (đang khóa) và `src/cjk/strokes.rs` (mục 1.1).
2. **Mục tiêu là số nguyên 1–6 ngay từ K0.**
   - Cấp 1–2 thi TOPIK I; cấp 3–6 thi TOPIK II.
   - `est_listening`, `est_reading`, `est_writing` lưu điểm phần 0–100 theo thang PBT. TOPIK I không có viết nên `est_writing` để trống.
   - Dạng thi PBT/IBT lưu ở `availability_json.topik_format` của roadmap, giống cờ `handwriting` của HSK (roadmap.rs:1162). Mặc định `pbt`. Không cần migration.
3. **Migration `019_ko_drill.sql`** tạo bảng `ko_drill_log`: giống `ja_drill_log`, thêm `focus` và `feedback` (mục 1.5). Nếu số 019 đã bị đợt khác dùng thì lấy số trống kế tiếp.
4. **Từ vựng đi qua courses + FSRS**:
   - Khối `CourseWord.ko: Option<KoWord>`; mỗi cấp một course (`topik-1` … `topik-6`).
   - **Danh sách cấp chuẩn là NIKL 2017** (국제 통용 한국어 표준 교육과정, 1–6급).
   - krdict chỉ cấp dữ liệu cho các trường, không quyết định cấp, trừ khi phải dùng phương án dự phòng (mục 5.3).
5. **Source-first**:
   - `scripts/ko/*.cjs` chỉ đọc `local/sources/{ko,multi}/<id>/` theo id của `scripts/collect/catalog.json`.
   - Kiểm sha256 với `local/sources/manifest.json`.
   - **Không tải gì.** Thiếu nguồn thì in lệnh `node scripts/collect/collect.cjs --only <id>` rồi dừng.
   - Không sửa `scripts/collect/*`.
6. **Provenance theo trường.** Mỗi mục có `src: {trường: nguồn}`. Ghi công và báo cáo độ phủ được sinh tự động. Có trường nào là `ai` thì cả mục là `draft`.
7. **Tập viết Hangul dùng lại `cjk.strokes`**:
   - 40 jamo đã có ở `content/ko/strokes/jamo.json`.
   - Âm tiết được ghép **ở server**: khi bảng không có chữ được hỏi, `GET /api/strokes/ko/{âm tiết}` gọi `ko::hangul::syllable_strokes`.
   - Chỉ thêm một nhánh dự phòng vào handler `src/cjk/strokes.rs:127`; `writerPanel` giữ nguyên.
8. **TOPIK I chỉ có Nghe/Đọc. TOPIK II thêm Viết 51–54** (K5), chấm offline + AI như IELTS/HSK. Nói (TOPIK Speaking, chỉ có IBT) là tùy chọn ở K6.
9. **Giọng đọc**:
   - Supertonic-3 với `language:"ko"`, sau cờ `KO_LOCAL_TTS=1`, chỉ bật khi người dùng đã qua cổng nghe.
   - Trước đó dùng giọng trình duyệt `ko-KR`.
   - Qwen3-TTS (giọng `sohee`) là dự phòng.
10. **Gõ**:
    - Đường chính là bộ gõ tiếng Hàn của hệ điều hành; có thêm bàn phím 두벌식 trên màn hình.
    - Câu gõ bằng chữ Latin được chấm bằng cách **so với các cách Latin hóa của đáp án** (chuyển tự RR 제8항, RR chuẩn, có/không gạch nối), không parse ngược.
    - `romaja_to_hangul_all` chỉ dùng để xem trước và tìm kiếm, theo mẫu `ja::kana::romaji_to_kana_all`.
11. **Không thêm dependency.**
    - Ghép/tách Hangul bằng số học: 0xAC00 + (L·21 + V)·28 + T.
    - Đọc xlsx bằng `zlib` có sẵn của Node.
12. **Giấy phép**:
    - File dẫn xuất từ krdict mang CC BY-SA 2.0 KR, tách riêng khỏi nội dung tự soạn hoặc AI.
    - Điều này khác chính sách zh/ja ("không đóng gói SA"), nên cần người dùng chốt (mục 10 #1).

## 1. Tích hợp

### 1.1 So sánh phương án

**Kiến trúc module**

| Phương án | Mô tả | Được | Mất | Kết luận |
|---|---|---|---|---|
| PA1 | `src/ko/*` riêng; dùng `cjk::text` (chỉ đọc) và `cjk::strokes` | Không đụng zh/ja<br>Giống cách đã làm cho ja<br>Mỗi agent sở hữu một thư mục | Lặp một ít khung điều phối (drill, vocab_api) với ja | **Chọn** |
| PA2 | Trait chung cho chữ viết (kana/pinyin/hangul); drill và vocab_api dùng chung | Ít lặp về lâu dài | Phải refactor zh/ja đang ổn định<br>Rủi ro hồi quy; K0 kéo dài | Không làm ở v1; xem lại sau K3 |
| PA3 | Coi tiếng Hàn như tiếng Anh (thẻ từ + MCQ) | Nhanh | Không chấm mức jamo/받침<br>Không có cổng Hangul, Hán Việt hay quy tắc phát âm | Loại |

**Nét chữ của âm tiết ghép**

| Phương án | Được | Mất | Kết luận |
|---|---|---|---|
| S1 Server: `ko::hangul::syllable_strokes` + nhánh dự phòng trong handler | Mọi chỗ gọi `writerPanel('ko', ch)` chạy ngay<br>Bố cục nằm một nơi, test bằng Rust và `cjk::strokes::validate` | Sửa vài dòng trong `src/cjk/strokes.rs` | **Chọn** |
| S2 Client: `static/ko.js` tự ghép, cần thêm hook `opts.load` vào `writerPanel` | Không đụng Rust | Phải sửa `writerPanel` (cjk.js:274)<br>Hai nơi cùng biết bố cục; test browser chậm hơn | Không |

### 1.2 Thay đổi để thêm `Exam::Topik`

| File | Thay đổi |
|---|---|
| `src/content/model.rs` | `Exam::Topik` (mã, lang, tên "TOPIK", `foundation_ko`); `ALL`, `LANGS`, `ExamScope::Topik`<br>`Item`/`Task.topik_level: Option<u8>`; `Task.max_chars`<br>`level_of(hsk, jlpt, topik)` (1 nơi gọi); `exam_level()`<br>`mastery_tag` → `@k1`/`@k2` theo đề I/II<br>`SECTIONS` thêm mã ko (mục 2.5) |
| `src/content/mod.rs` | Khóa nạp `ko_jamo`, `ko_pron_rules`, `ko_hanja`<br>Luật vị trí file ko; `file_lang` (mod.rs:509) biết `ko`<br>Gọi `ko::validate` |
| `src/ko/*` (mới) | `mod` (routes), `validate`, `hangul`, `romaja`, `pron`, `text`, `grade`, `drill`, `vocab_api`, `hanja`, `dictation`, `lookup`, `conjugate`, `blueprint`, `writing` (K5) |
| `src/courses.rs` | `CourseWord.ko`, `KoWord`<br>Nhánh ko trong `make_question`, `question_view`, `grade` |
| `src/method.rs` | `ko_kinds`, `HANGUL_GATE`<br>`base_weights`, `day_mix`, `new_word_ceiling` cho Topik<br>`is_typing` thêm `vi2ko`, `dictation` |
| `src/roadmap.rs` | `main_skills`, `exam_level`<br>`pick_section` (đang có nhánh `_ => &[]`)<br>Giai đoạn Hangul và cổng (SQL trên `ko_drill_log`)<br>`vocab_quota`, `TOPIK_METHOD_NOTES` |
| `src/scoring.rs` | `topik_section`; `topik_total(paper, format, …)` → điểm + cấp; nhánh trong `estimate` |
| `src/production.rs`, `src/ai.rs` | `update_diagnostic` (match vét cạn) nhận Topik<br>K5: `grade()` chuyển Topik sang `ko::writing`<br>K5: `grading_params` nhận `Exam` thay cho `hsk: bool`; thêm `TOPIK_SYSTEM` |
| `src/reports.rs` | `level_words` cho ko (mảng 7 phần tử đủ cho cấp 1–6), `topik_missing`, độ phủ, `prediction` |
| `src/speech.rs` | Nhánh `Some("ko")` (speech.rs:283)<br>`language:"ko"` (:373)<br>Khóa cache có lang (:342)<br>`langs.ko` (:446); làm nóng (:456) |
| `src/api.rs`, `src/main.rs` | Phục vụ `/ko.js` và thêm vào danh sách nhúng<br>`.merge(crate::ko::routes())`<br>Kiểm mục tiêu (api.rs:614): "Mục tiêu TOPIK là cấp 1–6"<br>`difficulty_band` |
| `src/grammar.rs` | `Topic.topik: Option<u8>`; `norm_lang("ko", …)` (NFC bằng số học, gộp khoảng trắng) |
| `src/cjk/strokes.rs` | (K1E) Nhánh dự phòng cho âm tiết ko trong `one`; cảnh báo độ phủ 40 jamo |
| `src/db.rs`, `migrations/019_ko_drill.sql` | Thêm migration vào `MIGRATIONS` |
| `src/tests_api.rs`, `src/regression.rs`, `src/learning.rs`, `src/youtube.rs` | `build_topik`, `topik_full_ready`<br>Rà nhánh `_ => 3600`<br>Các phép so sánh `Exam`/lang (mục 1.6) |
| `static/app.js` | `langOf` 4 nhánh (app.js:54), `isKo`, `LANG_TAGS`<br>`LANG_MARK.ko = '한'`, `EXAM_NAME.topik`, `examLabel` ("TOPIK cấp n")<br>Nav (app.js:26–28); `koOnlyPages = ['hangul']`, `koHiddenPages`<br>`GATE_TEXT`, `KO_KIND_LABELS`<br>Ô gõ cho `vi2ko`/`dictation` (app.js:2343) |
| `static/ko.js` (mới) | `window.EnglishPathKo = {speak, toHangul, keyboard, pronSteps, hangulTable, drill}` |
| `static/{cjk.js,style.css,index.html,sw.js,platform.js,reports.js,roadmap.js}` | `markLang`/`voiceFor` cho ko; phông `:lang(ko)`<br>Thẻ script<br>`SHELL` + `API_CACHEABLE` `(zh\|ja\|ko)`<br>Các chỗ kiểm `'jlpt'`/`'hsk'` |

### 1.3 Hồ sơ và mục tiêu cấp 1–6

- `PUT /api/profile` nhận `exam:"topik"`, `lang:"ko"` và `target` là số nguyên 1–6; sai thì trả 400 "Mục tiêu TOPIK là cấp 1–6". Giao diện hiện "Cấp n · TOPIK I/II".
- Nền tảng `foundation_ko` (bài xếp lớp):
  - Phần Hangul 12 câu; sai nhiều thì người học vào giai đoạn Hangul.
  - Mini TOPIK I: 10 câu nghe + 10 câu đọc → `est_listening`, `est_reading`.
  - Mục tiêu ≥ 3 thì thêm mini TOPIK II (có từ K4).
- `update_diagnostic` của Topik chỉ đòi nghe + đọc, như JLPT. Viết chỉ được ước lượng khi mục tiêu ≥ 3 và người học đã có bài viết.
- `est_json` lưu `{paper:"I"|"II", format, total, level}` của lần ước lượng gần nhất.
- Chuyển qua lại en↔zh↔ja↔ko không mất dữ liệu, vì khóa chính của `exam_profiles` là `(user_id, exam)`.
- Người học có mục tiêu 3–6 vẫn đi qua nền TOPIK I (Hangul, từ và ngữ pháp cấp 1–2). Lộ trình bỏ qua những phần mà bài xếp lớp cho thấy đã vững.

### 1.4 Hợp đồng API

Chỉ thêm trường, không đổi trường cũ.

**K0**

| Endpoint | Thay đổi |
|---|---|
| `GET /api/profile(s)`, `PUT /api/profile`, `POST /api/profile/active` | Nhận `exam:"topik"`, `lang:"ko"`, target 1–6 |
| `GET /api/courses?lang=ko`, notebook, ranking | Đã lọc theo lang |
| Các GET theo kỳ thi (`?exam=topik`) | Như ZP: exam khác hồ sơ đang dùng → 409; `/api/plan` → 400 |
| `GET /api/ko/levels` | `[{level, paper:"I"\|"II", words, grammar, items, reviewed}]` |

**K1**

| Endpoint | Hợp đồng |
|---|---|
| `GET /api/ko/hangul` | `[{jamo, name, kind:"consonant"\|"vowel", group, rr:{initial, final}, rep_final, example:{syllable, word}, look_alike:[…], strokes:n}]` |
| `GET /api/ko/drill?mode=&set=&focus=` | 10 câu. Các `mode`:<br>`read`: nhìn chữ, chọn âm<br>`listen`: nghe, chọn chữ<br>`triplet`: bộ ba 가/까/카<br>`build`: nghe rồi ghép jamo<br>`batchim`: 받침 → âm đại diện<br>`write`: viết nét, chấm ở client |
| `POST /api/ko/drill/answer` | Gửi `{mode, item, expected, answered, focus, ms}`, hoặc `{mode:"write", item, mistakes, total}`<br>Ghi `ko_drill_log`; trả `{correct, feedback:{kind, note_vi}, gate}` |
| `GET /api/ko/pron?text=` | `{text, pron, rr, translit, steps:[{rule, from, to, at}], source:"krdict"\|"rule"}` |
| `GET /api/ko/words?level=&q=` | Tìm theo Hangul, Latin (`romaja_to_hangul_all`), nghĩa Việt không dấu (`topics::fold_search`) và Hán Việt |
| `GET /api/ko/hanja/{ch}` | `{ch, readings, hun, hanviet, level, words:[{id, term, meaning_vi}]}` |
| `GET /api/strokes/ko/{ch}` | Đã có; thêm âm tiết ghép (U+AC00–D7A3) |
| `POST /api/speech`, `GET /api/speech/status` | Nhận `lang:"ko"`; trả thêm `langs.ko` |
| Phiên thẻ (`/api/courses/...`) | `kind` mới: `ko2vi`, `listen`, `vi2ko`, `cloze`, `hv2ko`, `pron`, `dictation` |

**K2–K5**

| Endpoint | Hợp đồng |
|---|---|
| `POST /api/practice` | Nhận `exam:"topik"` với section `l1_*`/`r1_*` (K2) và `l2_*`/`r2_*` (K4) |
| `GET /api/ko/lookup?q=` | Gốc từ sau khi bỏ trợ từ/đuôi:<br>`{surface, lemma, candidates:[{id, term, pos, meaning_vi, level}]}` |
| `GET /api/ko/conjugate?word=&form=` | `{form, result, irregular, steps}` |
| `POST /api/ko/dictation` | Gửi `{text, typed}` → `{accuracy, diff:[{at, expected, got, kind}]}`<br>`kind` ∈ `batchim`, `laryngeal`, `vowel`, `liaison`, `spacing`, `other` |
| `POST /api/tests` | Gửi `{exam:"topik", paper:"I"\|"II", format:"pbt"\|"ibt"}` (K3, K5) |
| Kết quả đề (`/api/tests/{id}/submit`, `/api/tests/{id}`) | `{sections:{listening, reading, writing?}, total, max:200\|300\|400\|600, level, estimated:bool}` |
| `POST /api/submissions`, `POST /api/submissions/{id}/ai` | Task `exam:"topik"`, section `w_51`…`w_54` (K5) |

### 1.5 Migration 019_ko_drill (một agent, K0A)

```sql
CREATE TABLE ko_drill_log(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), kind TEXT NOT NULL,  -- hangul | listen | build | write | pron
  item TEXT NOT NULL, mode TEXT NOT NULL, focus TEXT,                     -- laryngeal | batchim | vowel | liaison | …
  expected TEXT NOT NULL, answered TEXT NOT NULL, correct INTEGER NOT NULL, feedback TEXT);
CREATE INDEX idx_ko_drill_log_user ON ko_drill_log(user_id, created_at);
```

- Dùng bảng riêng vì lý do như JP §1.5: thống kê cổng đọc theo user mà không lọc ngôn ngữ.
- `focus` cho phép cổng đo riêng nhóm âm khó (căng/bật hơi, 받침).
- `'topik'` không cần đổi schema: các cột exam là TEXT, không có CHECK.
- Sao lưu DB trước khi chạy, như ZP §1.5.

### 1.6 Điểm nóng (compiler không báo), rà ở K0

| Mẫu | Số chỗ (đếm 23/12) | Xử lý |
|---|---|---|
| `==`/`!=` với `Exam::Hsk`/`Exam::Jlpt` ngoài `src/zh`, `src/ja` | 50: api 11, content/mod 6, model 1, courses 1, learning 2, method 1, production 2, reports 6, roadmap 7, tests_api 13 | Rà từng chỗ: thêm nhánh Topik, hoặc ghi rõ vì sao không áp dụng |
| `lang == "zh"`/`"ja"` | 11: content/mod 5, courses 2, grammar 2, learning 1, reports 1 | Phân biệt "ngôn ngữ CJK" (thêm ko) với "bắt buộc có chữ Hán" (không thêm ko) |
| `matches!` với Hsk/Jlpt | api 1, content/mod 1 | Như trên |
| Nhánh `_ =>` nuốt mất Topik | `roadmap::pick_section` (`_ => &[]`); tests_api (`_ => 3600`) | Thêm nhánh tường minh |
| `jlpt_level` ngoài `src/ja` | 45: api 11, content/mod 6, model 7, regression 2, reports 3, tests_api 15, youtube 1 | Cân nhắc thêm `topik_level` ở từng chỗ |
| `file_lang` chỉ biết zh/ja | content/mod.rs:509 | Nếu sót, file ko sẽ được nạp như tiếng Anh |
| `ai::grading_params(…, hsk: bool)` | ai.rs | K5 đổi sang `Exam` |
| JS | app.js: `isJa()` 32, `isZh()` 50, `'jlpt'` 8, `'hsk'` 5<br>reports.js: 3 / 2; roadmap.js: 2 / 3; platform.js: 1 / 1 | `langOf` có 4 nhánh; xem lại các điều kiện kiểu "không phải tiếng Anh" |
| Service worker, HTML | sw.js:6 (`SHELL`); sw.js:10 (`API_CACHEABLE` chỉ có `(zh\|ja)`); index.html:14–16 | Thêm ko |

### 1.7 Tái sử dụng module

| Có sẵn | Dùng cho tiếng Hàn |
|---|---|
| `cjk::text::{align, accuracy, chrf_chars}` | Diff chép chính tả theo âm tiết (`ko::grade` gắn thêm loại lỗi ở mức jamo); chrF cho câu 51/52 |
| `cjk::text::{fold_fullwidth, is_han}` | Dấu câu full-width; nhận chữ Hán trong `hanja` |
| `cjk::strokes` + `EnglishPathCjk.strokes` | Tập viết jamo và âm tiết |
| `EnglishPathCjk.{composing, onEnter, markLang, voiceFor}` | Chặn Enter khi IME Hàn đang ghép chữ; gắn `lang="ko"` |
| `ja::kana_drill` (làm mẫu, không gọi) | Khung drill: MODES/SETS/FOCUS, `gate_progress`, `RECENT_ANSWERS` |
| `ja::dictation`, `zh::grade` (làm mẫu) | Chép chính tả; chấm viết offline (K5) |
| `topics::fold_search` | Tìm nghĩa Việt không dấu |
| Các builder trong `tests_api` | `build_topik` theo blueprint |

## 2. Mô hình dữ liệu và validator

### 2.1 Từ vựng: khối `ko` trong `CourseWord`

Các trường gốc:
- `id`: `ko:학생`; khi trùng chữ thì thêm số đồng âm của krdict (`ko:배#2`).
- `term`: Hangul.
- `part_of_speech`: nhãn tiếng Việt.
- `meaning_vi`.
- `ipa`, `example_en`, `example_vi` để trống; ví dụ nằm trong `ko.examples` (như ja).

Mỗi file `content/ko/vocab/topik{n}.json` có chuỗi `source` ở đầu (như ja), ghi nguồn và giấy phép.

| Trường | Ví dụ | Bắt buộc | Nguồn | Luật validator |
|---|---|---|---|---|
| `ko.topik` | `1` | ✓ | `nikl-std2017`; dự phòng ở mục 5.3 | 1–6, khớp tên file |
| `ko.pos` | `명사` | ✓ | krdict | Thuộc danh sách 품사; nhãn Việt lấy từ `pos_vi.tsv` |
| `ko.pron` | `학꾜` | Khi khác cách viết | krdict; thiếu thì `ko::pron` (`rule`) | Hangul hợp lệ; số âm tiết bằng `term` |
| `ko.hanja` | `學校` | Khi là từ Hán Hàn | krdict `origin`; thiếu thì `libhangul-hanja` | NFC<br>Mỗi chữ Hán ứng một âm tiết; phần thuần Hàn (하다) nằm ngoài<br>Pipeline kiểm âm đọc khớp `kHangul`/libhangul, cho phép 두음법칙 (리→이, 녀→여, 로→노) |
| `ko.hanviet` | `học hiệu` | Khi có `hanja` | Thứ tự tra ở mục 5.3 bước 3 | Số âm = số chữ Hán; âm ngoài bảng → cảnh báo |
| `ko.hv_trap` | `công phu ≠ "học"` (공부) | – | Tự soạn / AI (draft) | – |
| `ko.conj` | `ㅂ` | Khi là động/tính từ bất quy tắc | `authoring/irregular.txt`; dạng 활용 của krdict nếu có ❓ | Thuộc {ㄷ, ㅂ, ㅅ, ㅎ, 르, 러, 우} |
| `ko.examples` | `[{ko:"학교에 가요.", vi:"…", src:{ko:"krdict", vi:"ai"}}]` | ✓ (≥ 1) | `ko`: krdict (문장/대화), Tatoeba<br>`vi`: Tatoeba ko–vi; còn lại AI (draft) | `ko` chứa `term` hoặc một dạng chia của nó<br>Cấp 1–2: quá 40 âm tiết → cảnh báo |
| `ko.origin` | `영어 coffee` | – | krdict (origin có chữ Latin) | – |
| `ko.semcat` | `교육 > 학교 생활` | – | krdict `semanticCategory` | Dùng để chia bài |
| `ko.krdict_id` | `18989` | Khi lấy từ krdict | krdict | Số nguyên |
| `ko.src` | `{"topik":"nikl-std2017", "meaning_vi":"krdict", "hanviet":"unihan"}` | ✓ | Pipeline sinh | Khóa phải là trường của mục<br>Giá trị ∈ id catalog ∪ {`self`, `rule`, `template`, `ai-norm`, `ai`}<br>Có `ai`/`ai-norm` thì `status` phải là `draft` |
| `ko.status` | `reviewed` | ✓ | `authoring/review.tsv` | `draft` hoặc `reviewed` |

`meaning_vi` lấy các `Equivalent` tiếng Việt của krdict theo thứ tự nghĩa: tối đa 3 lemma, bỏ trùng.
- Chuẩn hóa máy móc (cắt khoảng trắng, bỏ trùng) vẫn giữ `src: "krdict"`.
- Rút gọn bằng AI thì ghi `ai-norm`; mục là draft cho tới khi được rà.

### 2.2 Bảng Hán tự `ko_hanja` (`content/ko/hanja/hanja.json`)

| Trường | Ví dụ | Nguồn | Luật |
|---|---|---|---|
| `ch` | `學` | krdict `origin` | `cjk::text::is_han` |
| `readings` | `["학"]` | libhangul; Unihan `kHangul` | Là âm tiết Hangul |
| `hun` | `배울` | libhangul (`학:學:배울 학`) | – |
| `hanviet` | `["học"]` | Mục 5.3 bước 3 | Rỗng → cảnh báo |
| `level` | `1` | Cấp thấp nhất trong các từ chứa chữ này | 1–6 |
| `words` | id từ | Pipeline | Phải tồn tại |
| `src` | Như mục 2.1 | | |

Chữ đa âm được ghi đè trong `scripts/ko/authoring/hanviet_ko.txt` theo khóa `(chữ Hán, âm Hàn)`:
- Ví dụ: 樂 악/락/요, 行 행/항, 度 도/탁, 說 설/세/열, 金 금/김.
- Một dòng mẫu: `樂 악 → nhạc`, `樂 락 → lạc` ◐.

`content/ko/hanja/correspondence.json` thống kê tương ứng âm cuối Hàn ↔ Việt, sinh từ dữ liệu, để dạy theo mục 8.

### 2.3 Jamo, quy tắc phát âm, ngữ pháp

- `content/ko/hangul/jamo.json` (khóa `ko_jamo`, tự soạn, `self`):
  - Gồm 40 jamo + 11 겹받침.
  - Trường: `jamo`, `name` (기역), `kind`, `group` (cơ bản / căng / bật hơi / nguyên âm đơn / nguyên âm ghép), `rr`, `rep_final` (âm đại diện), `example`, `look_alike`.
- `content/ko/pron/rules.json` (khóa `ko_pron_rules`):
  - Trường: `id`, `name_ko`, `name_vi`, `rule_vi`, `order`, `level` [GĐ], `examples:[{word, pron}]`.
  - Ví dụ là từ phổ biến cấp 1–2, tự soạn; engine phải ra đúng các ví dụ này.
  - Danh sách quy tắc: 겹받침 단순화, 연음, 7 대표음, 경음화, 비음화, 유음화, 구개음화, 격음화, ㅎ탈락, ㄴ첨가.
- Ngữ pháp dùng `grammar_topics` với `lang:"ko"`, `topik:1–6`:
  - `rule_vi` lấy định nghĩa tiếng Việt của mục krdict 문법‧표현 (nguồn), cộng phần giải thích thêm (AI, draft).
  - Bài tập dựng theo khuôn từ ví dụ krdict.

### 2.4 Item/Task mở rộng (chỉ khi `exam:"topik"`)

- `topik_level` 1–6 trên Item và Task:
  - Đề I nhận 1–2; đề II nhận 3–6, là độ khó ước lượng của câu.
  - Validator: kỳ thi topik thì bắt buộc có, kỳ thi khác thì cấm.
- `option_labels` mặc định `①②③④`; đáp án vẫn lưu chỉ số 0–3 như hiện nay.
- Câu ghép cặp (25–26, 49–50, 59–70…) là **một Item có nhiều `questions`**, dùng chung audio hoặc đoạn văn.
- Câu chèn câu (`r1_insert`, `r2_insert`): đoạn văn có dấu ㉠㉡㉢㉣; các lựa chọn là các dấu này.
- Lời thoại nam/nữ dùng trường `speaker` sẵn có, ánh xạ sang 2 giọng.
- Câu tranh (`l1_picture`): v1 dùng `image_description`, như JP §2.4.
- Task viết:
  - Thêm `max_chars`.
  - Câu 53 bắt buộc có `data` (bảng số liệu).
  - `required_terms` là các ý hoặc số liệu bắt buộc phải nêu.
  - `references` là bài mẫu (tự soạn hoặc AI, draft).

### 2.5 Section TOPIK theo dạng câu

Điểm từng câu TOPIK I lấy từ đề 91 (◐). Đề II tính 2 điểm cho mỗi câu nghe/đọc (◐). Số câu và điểm nằm trong blueprint (dữ liệu), không viết cứng trong code.

| Mã | Câu (PBT) | Dạng | Điểm/câu |
|---|---|---|---|
| `l1_answer` | I-1–4 | 물음에 맞는 대답 | 4, 4, 3, 3 |
| `l1_next` | I-5–6 | 이어지는 말 | 4, 3 |
| `l1_place` | I-7–10 | 여기는 어디입니까 | 3, 3, 3, 4 |
| `l1_topic` | I-11–14 | 무엇에 대해 말하고 있습니까 | 3, 3, 4, 3 |
| `l1_picture` | I-15–16 | 알맞은 그림 | 4, 4 |
| `l1_detail` | I-17–21 | 대화 내용과 같은 것 | 3 |
| `l1_main` | I-22–24 | 중심 생각 | 3 |
| `l1_pair` | I-25–30 | Cặp: lý do/chủ đề + nội dung (담화, 대화, 인터뷰) | 3, 4, 3, 4, 3, 4 |
| `r1_topic` | I-31–33 | 무엇에 대한 내용 | 2 |
| `r1_blank` | I-34–39 | Điền trống (trợ từ, từ, ngữ pháp) | 2, 2, 2, 3, 3, 2 |
| `r1_not_true` | I-40–42 | Không đúng (quảng cáo, bảng, tin nhắn) | 3 |
| `r1_true` | I-43–45 | Giống nội dung | 3, 2, 3 |
| `r1_main` | I-46–48 | Ý chính | 3, 3, 2 |
| `r1_pair` | I-49–56 | Cặp: điền trống + nội dung/chủ đề | 2, 2, 3, 2, 2, 3, 2, 3 |
| `r1_order` | I-57–58 | Sắp xếp câu | 3, 2 |
| `r1_pair_long` | I-59–70 | Cặp dài: điền trống, vị trí câu ㉠–㉣, mục đích, nội dung | 2, 3, 2, 2, 2, 3, 2, 3, 3, 3, 3, 3 |
| `l2_picture` | II-1–3 | Tranh/biểu đồ | 2 |
| `l2_next` | II-4–8 | 이어지는 말 | 2 |
| `l2_action` | II-9–12 | Hành động tiếp theo | 2 |
| `l2_detail` | II-13–16 | Giống nội dung | 2 |
| `l2_main` | II-17–20 | Ý chính | 2 |
| `l2_pair` | II-21–36 | Cặp (thái độ, mục đích, nội dung) | 2 |
| `l2_lecture` | II-37–50 | Bài giảng, phỏng vấn, tài liệu | 2 |
| `r2_grammar` | II-1–2 | Ngữ pháp điền trống | 2 |
| `r2_similar` | II-3–4 | Biểu hiện tương đương | 2 |
| `r2_topic` | II-5–8 | Văn bản nói về gì (quảng cáo, thông báo) | 2 |
| `r2_true` | II-9–12 | Giống nội dung (văn bản, biểu đồ) | 2 |
| `r2_order` | II-13–15 | Sắp xếp câu | 2 |
| `r2_blank` | II-16–18 | Điền trống | 2 |
| `r2_pair` | II-19–24 | Cặp | 2 |
| `r2_headline` | II-25–27 | Tít báo | 2 |
| `r2_blank_long` | II-28–31 | Điền trống (văn bản dài) | 2 |
| `r2_true_long` | II-32–34 | Giống nội dung | 2 |
| `r2_main` | II-35–38 | Chủ đề | 2 |
| `r2_insert` | II-39–41 | Vị trí câu | 2 |
| `r2_novel` | II-42–43 | Tiểu thuyết: tâm trạng + nội dung | 2 |
| `r2_long` | II-44–50 | Văn bản dài (cặp) | 2 |
| `w_51` | II-51 | Hoàn thành câu (văn bản thực dụng), ㉠ + ㉡ | 10 (5 + 5) ◐ |
| `w_52` | II-52 | Hoàn thành câu (văn bản giải thích) | 10 ◐ |
| `w_53` | II-53 | Mô tả số liệu, 200–300자 | 30 ◐ |
| `w_54` | II-54 | Nghị luận, 600–700자 | 50 ◐ |

Số lần phát audio cũng lưu theo phần trong blueprint:
- TOPIK I: mỗi câu phát 2 lần ◐.
- TOPIK II: câu 1–20 phát 1 lần, câu 21–50 phát 2 lần ❓ (các nguồn mâu thuẫn).

### 2.6 Cấu trúc đề TOPIK hiện hành

| Đề | Phần | Câu | Phút | Điểm | Cấp |
|---|---|---|---|---|---|
| PBT TOPIK I ✅ | Nghe + Đọc (1 buổi) | 30 + 40 | 40 + 60 | 200 | 1: 80–139<br>2: 140–200 |
| PBT TOPIK II ✅ | Buổi 1: Nghe + Viết<br>Buổi 2: Đọc | 50 + 4<br>50 | 60 + 50<br>70 | 300 | 3: 120–149<br>4: 150–189<br>5: 190–229<br>6: 230–300 |
| IBT TOPIK I ✅ | Nghe + Đọc | 26 + 26 | 30 + 40 | 400 | 1: 121–235<br>2: 236–400 |
| IBT TOPIK II ✅ | Nghe, Đọc, Viết (không nghỉ) | 30 + 30 + 3 | 35 + 40 + 50 | 600 | 3: 191–290<br>4: 291–360<br>5: 361–430<br>6: 431–600 |
| TOPIK Speaking ✅ | Nói (chỉ thi IBT) | 6 | 30 | 200 | 1: 20–49 · 2: 50–89 · 3: 90–109<br>4: 110–129 · 5: 130–159 · 6: 160–200 |

- Ngưỡng cấp 3–6 mà người dùng đưa (120/150/190/230) khớp với NIIED và topik.go.kr ✅.
- Cấp xét theo tổng điểm, không có điểm liệt từng phần: TOPIK I ✅, TOPIK II ◐.
- IBT:
  - Dùng định dạng mới từ kỳ IBT thứ 5 (22/02/2025) ◐.
  - Dạng câu ◐ (hướng dẫn SKKU, bản cũ): 선택형, 단어/문장 삽입형, 끌어놓기형, viết hoàn thành câu, 서술형.
  - Chưa rõ câu IBT nào ứng với số câu PBT nào ❓.
- Việt Nam có trong danh sách nước thi IBT năm 2026 ◐. Kết quả có hiệu lực 2 năm ◐.
- Viết ◐ (trang luyện thi trích hướng dẫn chấm NIIED 2024):
  - Câu 53 = 내용 및 과제 수행 7 + 글의 전개 구조 7 + 언어 사용 8×2.
  - Câu 54 = 12 + 12 + 13×2.
  - Câu 53/54 không dùng -ㅂ/습니다 hay -아/어요; viết lối -다 là an toàn.
  - Câu 51 phải theo văn phong của văn bản cho sẵn.
  - Chưa có quy tắc trừ điểm theo độ dài được công bố; chưa rõ khoảng trắng có được tính vào số chữ hay không ❓.

### 2.7 Luật validator (`src/ko/validate.rs`)

| Đối tượng | Lỗi (chặn nạp) | Cảnh báo |
|---|---|---|
| `CourseWord.ko` | Thiếu trường bắt buộc<br>`topik` ngoài 1–6 hoặc lệch file<br>`src` có khóa hoặc giá trị lạ<br>Có `ai` mà `reviewed`<br>Số chữ Hán ≠ số âm tiết Hán | Thiếu `hanviet`<br>Ví dụ không chứa từ<br>`pron` trùng `term` |
| Item topik | Thiếu `topik_level`<br>Section không thuộc đề (ví dụ `l1_*` với cấp ≥ 3)<br>Không đủ 4 lựa chọn; nhãn khác ①–④<br>Câu `*_insert` thiếu ㉠–㉣ | Đoạn văn vượt cấp (từ ngoài danh sách cấp > 10% [GĐ]) |
| Task `w_5x` | Câu 53 thiếu `data`<br>Câu 53/54 thiếu `min_chars`/`max_chars` (200/300, 600/700) | Không có `references` |
| `ko_jamo`, `ko_pron_rules` | Jamo ngoài 40 + 11<br>Ví dụ lệch kết quả của engine | – |
| `ko_hanja` | `ch` không phải chữ Hán<br>`readings` không phải âm tiết | `hanviet` rỗng |
| Vị trí file | File ko nằm ngoài `content/ko/`, hoặc ngược lại | – |

Kiểm id nguồn có trong catalog và kiểm âm Hán là việc của `scripts/ko/coverage.cjs --check` (node). Rust không đọc `scripts/` hay `local/`.

## 3. Chấm điểm tiếng Hàn

### 3.1 Chuẩn hóa (`src/ko/text.rs`, `src/ko/hangul.rs`)

`hangul.rs` (toàn bộ bằng số học, không cần crate):
- `decompose(ch) → (L, V, T)` và `compose`.
- Đổi qua lại giữa jamo ghép (U+1100…) và jamo tương thích (U+3131–318E).
- Tách 겹받침 (ㄳ → ㄱ + ㅅ) và nguyên âm ghép (ㅘ → ㅗ + ㅏ).
- Phân loại 평/경/격.

`text.rs`:
- `normalize_ko`: NFC bằng số học (chuỗi jamo ghép → âm tiết), `fold_fullwidth`, gộp khoảng trắng, bỏ dấu câu cuối ở câu trả lời ngắn.
- `count_cells`: đếm ô 원고지. Mỗi âm tiết, khoảng trắng hay dấu câu là 1 ô; hai chữ số hoặc hai chữ Latin thường chung 1 ô ◐.
- `count_chars`: không tính khoảng trắng.
- `endings`: tách đuôi câu để kiểm văn phong.

### 3.2 Latin hóa và gõ (`src/ko/romaja.rs`)

- **`translit(s, hyphen)`** theo RR 제3장 제8항 (chuyển tự theo chính tả, đảo ngược được):
  - ㄱㄷㅂㄹ luôn viết g/d/b/l.
  - ㅇ câm viết thành `-`, bỏ ở đầu từ.
  - Ví dụ chính thức ✅: 집 jib, 짚 jip, 밖 bakk, 값 gabs, 붓꽃 buskkoch, 먹는 meogneun, 독립 doglib, 문리 munli, 물엿 mul-yeos, 굳이 gud-i, 좋다 johda, 가곡 gagog, 조랑말 jolangmal, 없었습니다 eobs-eoss-seubnida.
- **`rr(s)`**: RR chuẩn, chạy trên kết quả của `ko::pron` nhưng **bỏ bước 경음화** ✅:
  - 신라 Silla, 백마 Baengma, 해돋이 haedoji, 좋고 joko, 압구정 Apgujeong.
  - Danh từ giữ chữ h: 묵호 Mukho.
- **`romaja_to_hangul_all(s)`**:
  - Tách theo khớp dài nhất trên bảng chuyển tự; dấu `-` ép ranh giới âm tiết.
  - Trả nhiều ứng viên: chuyển tự trước, rồi tới bản đảo RR chuẩn (gỡ 연음, 비음화).
  - Chỉ dùng để xem trước khi gõ và để tìm kiếm.
- **Chấm câu gõ Latin**:
  - Đúng khi chuỗi đã chuẩn hóa thuộc {translit, rr} × {có, không gạch nối} của đáp án.
  - Chiều Hangul → Latin là tất định nên không có nhập nhằng.
  - Chỉ chấp nhận Latin trong giai đoạn Hangul, hoặc khi người học tự bật trong cài đặt.
- **Fixture chung** `tests/fixtures/ko-romaja.json`: khoảng 150 ca, gồm toàn bộ ví dụ chính thức ở trên. Rust và JS (`EnglishPathKo.toHangul`) cùng chạy fixture này.

### 3.3 Phát âm (`src/ko/pron.rs`)

Thứ tự quy tắc:
1. 겹받침 단순화 (ngoại lệ: 밟-, 넓죽-).
2. ㅎ: 격음화 (좋다 → 조타, 축하 → 추카) hoặc ㅎ탈락 (좋아 → 조아).
3. 연음 (음악 → 으막; 읽어 → 일거).
4. 구개음화 (같이 → 가치).
5. 7 대표음.
6. 경음화 sau ㄱㄷㅂ.
7. 비음화 (합니다 → 함니다; 심리 → 심니).
8. 유음화 (신라 → 실라).

Mỗi bước ghi `{rule, from, to, at}` để giao diện giải thích.

ㄴ첨가 và 경음화 trong từ ghép/từ Hán Hàn (물고기 → 물꼬기, 발전 → 발쩐) **phụ thuộc hình vị**, engine không tự suy ra được. Với những từ này:
- Lấy `pron` của krdict.
- Khi engine ra khác krdict, giao diện ghi "ngoại lệ theo từ điển" và không hiện các bước.

Engine dùng cho:
- Từ không có `pron`: krdict có `pron` cho 2.308/2.501 từ 초급 (đo), tức khoảng 8% từ phải dùng engine.
- Câu và cụm từ (연음 qua ranh giới từ trong cụm).
- RR chuẩn.
- Phân loại lỗi `liaison`.

Tiêu chí: engine khớp `pron` của krdict ở ≥ 90% từ 초급 có `pron` [GĐ]; danh sách lệch được in ra để rà.

### 3.4 Bảng chấm (`src/ko/grade.rs`)

Các loại lỗi gần đúng (`NearKind`):

| Loại | Phát hiện |
|---|---|
| `laryngeal` | Nhầm trong cùng nhóm ㄱㄲㅋ / ㄷㄸㅌ / ㅂㅃㅍ / ㅈㅉㅊ / ㅅㅆ |
| `batchim` | Thiếu hoặc thừa 받침; nhầm giữa các 받침 cùng âm đại diện (낟/낫/낮) |
| `vowel` | ㅓ/ㅗ, ㅐ/ㅔ, ㅡ/ㅜ, ㅢ/ㅣ, ㅚ/ㅙ/ㅞ |
| `liaison` | Viết theo phát âm: `given == pron(expected)`, hoặc khớp một bước trung gian |
| `spacing` | Chỉ khác khoảng trắng |

| Dạng câu | Đúng | Gần đúng | Sai |
|---|---|---|---|
| MCQ (đề, `ko2vi`, `listen`, `cloze`, `hv2ko`, `pron`) | Khớp lựa chọn | – | Còn lại |
| `vi2ko` (gõ) | Khớp sau `normalize_ko`, hoặc chuỗi Latin hợp lệ (mục 3.2) | `spacing` → tính đúng, kèm nhắc<br>Lệch 1 jamo, loại khác `spacing` → Hard [GĐ] | Còn lại |
| `dictation` | `accuracy` ≥ 0,9 [GĐ] | 0,7–0,9 → Hard | < 0,7 |
| Drill Hangul | Khớp | – | Ghi loại lỗi vào `feedback` |
| Viết nét (`write`) | `mistakes` ≤ ⌊số nét / 3⌋ [GĐ] | – | Còn lại |

### 3.5 Điểm phần và điểm tổng (`src/scoring.rs`)

- `topik_section(points, max) → 0–100`.
- `topik_total`:
  - PBT I = nghe + đọc (0–200); PBT II = nghe + viết + đọc (0–300).
  - Cấp tra theo bảng ở mục 2.6. Dưới 80 (đề I) hoặc dưới 120 (đề II) là "chưa đạt".
- IBT:
  - Thang 400/600 và ngưỡng cấp đã được xác minh ✅.
  - Cách quy số câu đúng ra điểm IBT chưa được công bố ❓. App ước lượng tuyến tính theo tỉ lệ từng phần, gắn `estimated: true` và nhãn "ước lượng".
- Viết (K5): câu 51/52 tính 0–10, câu 53 tính 0–30, câu 54 tính 0–50; tổng là phần viết 0–100.
- `estimate` (dự đoán của lộ trình) luôn dùng thang PBT.

## 4. TTS, ASR, IME, phông

| Hạng mục | Lựa chọn | Ghi chú |
|---|---|---|
| TTS server | Supertonic-3, `language:"ko"` ✅ (spec model có `ko`; `text_chunk_size` 120 cho ko/ja) | Cờ `KO_LOCAL_TTS=1`<br>Hai giọng nam/nữ cho hội thoại; khóa cache có lang<br>Chỉ bật khi **người dùng đã qua cổng nghe** |
| TTS dự phòng | Qwen3-TTS `ko`, giọng `sohee` ✅ (spec) | Dùng nếu Supertonic đọc bộ ba 가/까/카 mà người nghe không phân biệt được |
| TTS trình duyệt | `speechSynthesis` `ko-KR` qua `voiceFor('ko')` | Có giọng hay không tùy hệ điều hành ❓ |
| Cổng nghe (người dùng) | 30 câu TOPIK I<br>15 bộ ba (가까카, 다따타, 바빠파, 자짜차, 사싸)<br>10 từ có 연음/비음화<br>Cách đọc số (세 시, 삼 분) | Kịch bản audio viết số bằng Hangul [GĐ] |
| Jamo đứng riêng | TTS có thể đọc thành tên chữ (기역) ❓ | Bảng Hangul phát riêng âm tiết ví dụ (가) và tên chữ |
| ASR | Chỉ cần ở K6 (Speaking); Web Speech `ko-KR` ❓ | PBT không thi nói |
| IME | Bộ gõ của hệ điều hành; `cjk.composing` chặn Enter khi đang ghép chữ | – |
| Bàn phím 두벌식 trên màn hình | `EnglishPathKo.keyboard`, có automaton ghép chữ: L/V/T, 겹받침, nguyên âm ghép, 받침 nhảy sang âm tiết sau khi gõ tiếp nguyên âm | Test: `tests/ko-ime.test.cjs` |
| Phông | `:lang(ko)`: Malgun Gothic / Apple SD Gothic Neo / Noto Sans KR (phông hệ thống) | Không đóng gói phông; nét chữ vẽ từ SVG nên không cần phông |

## 5. Pipeline dữ liệu mở (source-first)

### 5.1 Nguyên tắc

1. **Thu thập trước.** AI chỉ được làm hai việc:
   - Lấp trường còn trống: `src:"ai"`.
   - Chuẩn hóa hoặc rút gọn: `src:"ai-norm"`.

   Cả hai giữ `status:"draft"` cho tới khi người rà ghi id vào `authoring/review.tsv`.
2. **`scripts/ko/*` không mở mạng.**
   - Chỉ đọc `scripts/collect/catalog.json` (không sửa) và `local/sources/manifest.json`.
   - Kiểm sha256 từng file trước khi dùng.
   - Thiếu hoặc lệch thì thoát với mã 2, in kèm lệnh `collect.cjs` cần chạy.
3. **Không cào** đề TOPIK, sách giáo khoa hay app thương mại.
   - Những nguồn này chỉ vào `content/ko/resources.json` dưới dạng liên kết.
   - Metadata lấy từ `collect.cjs --index` (`local/sources/index/ko/*.json`): howtostudykorean, koreanwikiproject, TTMIK, KoreanClass101, topikguide, topik.go.kr.
4. **Build tái lập được.** Cùng nguồn đã ghim thì ra cùng file; `--check` so lại hash.

### 5.2 Nguồn

| Nguồn (id catalog) | Giấy phép | Trường dùng | Cấp phủ | Cỡ | URL |
|---|---|---|---|---|---|
| `krdict` 한국어기초사전 (bản dump qua mirror spellcheck-ko, commit 42c0d01) | CC BY-SA 2.0 KR ✅ (bản mirror ◐) | Từ, số đồng âm, 품사, phát âm, cấp ★, Hán tự (`origin`), nghĩa Việt, ví dụ (구/문장/대화), `semanticCategory`, 996 mục 문법‧표현 | 초급 2.545, 중급 9.068, 고급 37.024 (đo) | 11 XML, 368,6 MB, 56.555 mục (đo) | https://krdict.korean.go.kr/<br>https://github.com/spellcheck-ko/korean-dict-nikl |
| `nikl-std2017` (**chưa có trong catalog**): 국제 통용 한국어 표준 교육과정 적용 연구(4단계) 등급 목록 | KOGL loại 1 ✅ (kèm thông báo về huấn luyện AI ◐) | Cấp 1–6 của từ và ngữ pháp | Từ, cấp 1→6: 735 / 1.100 / 1.655 / 2.200 / 2.365 / 2.580<br>Ngữ pháp: 45 / 45 / 67 / 67 / 56 / 56 | xlsx (bản sửa 20201117); 10.635 từ + 336 ngữ pháp | https://www.korean.go.kr/front/reportData/reportDataView.do?mn_id=45&report_seq=932 |
| `nikl-vocab`: 한국어 학습용 어휘 목록 (2003) | KOGL loại 1 ✅ (catalog đang ghi UNKNOWN) | Từ, 품사, cấp A/B/C | A 982 · B 2.111 · C 2.872 | 5.965 từ; tải thủ công (xls/hwp), chưa tải | https://www.korean.go.kr/front/etcData/etcDataView.do?mn_id=46&etc_seq=71 |
| `libhangul-hanja`: hanja.txt (commit 7aa71a1) | BSD-3-Clause ✅ | Âm Hàn ↔ chữ Hán theo từ (`학생:學生`) và theo chữ, kèm 훈 | Mọi cấp | 6,2 MB, khoảng 303 nghìn dòng (đo) | https://github.com/libhangul/libhangul |
| `unihan` | Unicode-3.0 ✅ | `kHangul` (8.526 chữ), `kVietnamese` (8.307 chữ), các trường biến thể (đo) | Mọi cấp | 8,0 MB | https://www.unicode.org/reports/tr38/ |
| Bảng Hán Việt của dự án: `scripts/zh/authoring/hanviet.txt`, `scripts/ja/authoring/hanviet_ja.txt` | Tự soạn | Hán Việt cho chữ phổ biến mà Unihan thiếu (電, 食…) | Mọi cấp | 679 dòng + phần bổ sung | (nội bộ) |
| `tatoeba-kor` + `tatoeba-vie` | CC BY 2.0 FR ✅ | Câu tiếng Hàn (15.981); cặp ko–vi (chỉ 44); cặp ko–en (11.637) (đo) | Câu ngắn, chủ yếu cấp 1–4 | 0,3 + 0,4 MB (bz2) | https://tatoeba.org/en/downloads |
| `kaikki-viwiktionary` | CC BY-SA 4.0 + GFDL ✅ | Nghĩa Việt dự phòng; chỉ có 1.082 mục tiếng Hàn, phần lớn là "Dạng hanja của…" (đo) | Ít | 33,5 MB (gz) | https://kaikki.org/ |
| `commons-audio` (Lingua Libre…) | Theo từng file | Audio người thật đọc | ❓ | Tải thủ công; chưa tải | https://commons.wikimedia.org/wiki/Category:Lingua_Libre_pronunciation |
| Audio krdict (trường `sound` trong XML) | Chưa rõ giấy phép media ❓ | – | – | – | Không đóng gói, không gọi từ app |
| Đề TOPIK cũ (topik.go.kr), sách, app thương mại | Có bản quyền | – | – | – | Chỉ liên kết trong `resources.json` |

### 5.3 Các bước (`scripts/ko/`)

1. **`lib.cjs`**
   - `requireSource(id)`: kiểm manifest và sha256.
   - Đọc XML LMF theo từng `LexicalEntry` (regex trên `<feat att val>`, không cần thư viện).
   - `readXlsx` tối thiểu: đọc central directory của zip rồi `zlib.inflateRawSync`; lấy sharedStrings và sheet.
   - Ghép/tách Hangul (bản JS, chạy cùng fixture với Rust).
2. **`extract_sources.cjs`** ghi vào `local/build/ko/` (đã gitignore):
   - `krdict.jsonl` (mỗi mục một dòng, đã NFC)
   - `std2017_{vocab,grammar}.tsv`
   - `hanja_map.tsv`
   - `tatoeba_ko.tsv`
3. **`build_hanja.cjs`** → `content/ko/hanja/{hanja,correspondence}.json`.

   Thứ tự tra Hán Việt:
   1. `authoring/hanviet_ko.txt`.
   2. Bảng zh/ja của dự án, qua biến thể (`kSimplifiedVariant`, `kTraditionalVariant`, `kZVariant`, `kSemanticVariant`, `kSpoofingVariant`).
   3. Unihan `kVietnamese`.
   4. kaikki.
   5. AI (draft).

   Đo khi gộp nguồn 1–3:
   - 초급: 1.132/1.213 mục có chữ Hán tra đủ âm (93,3%); 694 chữ khác nhau, thiếu 50 chữ.
   - 중급: 5.163/5.678 (90,9%); 1.453 chữ, thiếu 160.
   - Nếu chỉ dùng Unihan, 초급 chỉ đạt 917/1.213.
4. **`build_lexicon.cjs`** → `content/ko/vocab/topik{n}.json`.
   - **Cấp** lấy theo `nikl-std2017`, khớp với krdict theo (từ, 품사). Khi có đồng âm thì ưu tiên mục krdict nhiều ★ nhất (cơ bản nhất). Danh sách std2017 có ghi số đồng âm hay không thì chưa rõ ❓.
   - Dự phòng khi chưa có std2017 (gắn cảnh báo ◐, ghi `src.topik = "krdict"`):
     - krdict 초급 → cấp 1 nếu có trong `nikl-vocab` loại A, còn lại cấp 2.
     - 중급 → cấp 3 (loại A/B) hoặc cấp 4.
   - Từ chỉ có trong krdict 고급 không vào course, chỉ dùng để tra từ.
   - Chia bài theo `semanticCategory`, khoảng 20 từ mỗi bài; sắp thứ tự theo tần suất của `nikl-vocab` nếu có.
5. **`build_grammar.cjs`** (K2B) → `content/ko/grammar/topik{n}.json`.
   - Khớp danh sách ngữ pháp std2017 với mục 문법‧표현 của krdict: 983/996 mục có nghĩa Việt, mọi mục đều có ví dụ (đo).
   - Cấp của các mục này trong krdict đều là 없음, nên cấp lấy từ std2017.
6. **`build_items.cjs`** (K2A, K4B): dựng câu theo khuôn từ ví dụ krdict.
   - 대화 → `l1_answer`, `l1_next`.
   - 문장 → `r1_blank` (đục trợ từ, từ hoặc ngữ pháp).
   - `semanticCategory` → `l1_topic`, `r1_topic`.
   - Phương án nhiễu: cùng 품사, cùng cấp, cùng nhóm nghĩa.
   - Khuôn phủ khoảng 19/70 câu (27%) của một đề TOPIK I; phần còn lại do AI soạn, tất cả là draft.
   - Số ví dụ (đo): 초급 có 대화 5.723, 문장 14.924; 중급 có 대화 11.894, 문장 29.761.
7. **`coverage.cjs`** → `content/ko/coverage.json` và `content/ko/attribution.json`.
   - `--check`: tái lập rồi so hash, kiểm ngưỡng độ phủ, kiểm id nguồn có trong catalog.
8. **`authoring/`**:
   - `hanviet_ko.txt`, `irregular.txt`, `pos_vi.tsv`
   - `ai_fill.tsv` (id, trường, giá trị, model, ngày)
   - `review.tsv` (id, người rà, ngày)

### 5.4 Provenance, độ phủ, ghi công

**Provenance**
- Từ: `ko.src` theo trường (mục 2.1). Câu đề: `src` ở cấp Item. Bài viết mẫu: `src` trên Task.
- `template` là câu dựng theo khuôn từ một câu nguồn. Item vẫn mang id của câu nguồn, ví dụ `krdict:18989#ex3`.

**`coverage.json`** ghi theo cấp 1–6 × trường: số mục `n`, và % `nguồn` / `rule` / `template` / `ai-norm` / `ai` / `thiếu`, cộng % `reviewed`. Ngưỡng `--check` cho cấp 1–2 (v1):

| Trường | Ngưỡng |
|---|---|
| `term`, `topik`, `pos` | 100% từ nguồn |
| `pron` | 100% từ nguồn hoặc `rule` |
| `meaning_vi` | ≥ 95% từ nguồn (krdict có nghĩa Việt cho 2.487/2.501 từ 초급, đo) |
| `hanja` | 100% từ nguồn với các từ có `origin` |
| `hanviet` | ≥ 93% từ nguồn |
| `examples.ko` | ≥ 95% từ nguồn |
| `examples.vi` | Chỉ báo cáo, không đặt ngưỡng. Dự kiến phần lớn là `ai`, vì krdict không dịch câu ví dụ và Tatoeba ko–vi chỉ có 44 cặp |

**Ghi công**
- `content/ko/attribution.json` sinh từ catalog (title, licence, licence_url, attribution), kèm số mục dùng từ mỗi nguồn.
- Màn hình "Nguồn dữ liệu" và mục nguồn trong README đọc từ file này.
- Các file dẫn xuất từ krdict ghi CC BY-SA 2.0 KR trong chuỗi `source` ở đầu file.
- Giữ nguyên thông báo BSD-3 của libhangul và Unicode-3.0 của Unihan.

### 5.5 Đề nghị gửi chủ `scripts/collect/*` (không tự sửa)

- Thêm `nikl-std2017` (xlsx, KOGL loại 1; đặt `manual` nếu không tải trực tiếp được).
- Đổi giấy phép của `nikl-vocab` thành KOGL-1, kèm bản text nếu có.
- Tùy chọn cho K6: một nguồn bài đọc KOGL-1 (tin korea.kr) ❓.

## 6. UI

| Màn hình | Nội dung | Đợt |
|---|---|---|
| Hồ sơ | Bộ chọn 4 ngôn ngữ<br>Mục tiêu TOPIK 1–6 ("1–2: TOPIK I · 3–6: TOPIK II")<br>Chọn PBT/IBT | K0B |
| `#hangul` (chỉ có ở ko) | **Bảng:** jamo theo nhóm; bấm một chữ để nghe âm tiết ví dụ + tên chữ, kèm `writerPanel` (animate / trace / quiz)<br>**Ghép âm tiết:** chọn L+V(+T) hoặc gõ → hiện âm tiết, nét ghép, RR<br>**받침:** 7 âm đại diện, 겹받침, ví dụ 연음<br>**Luyện:** 6 chế độ, 10 câu mỗi lượt, có thanh tiến độ cổng | K1E |
| Thẻ từ ko | Hangul cỡ lớn + `[phát âm]`; bấm để xem các bước quy tắc<br>Chữ Hán + Hán Việt; bấm chữ để mở `/api/ko/hanja/{ch}`<br>Nghĩa; ví dụ có nút nghe; nút "Tập viết" cho từng âm tiết<br>Nhãn "chưa rà" khi mục là `draft` | K1E |
| Thẻ SRS | `KO_KIND_LABELS`<br>Ô gõ cho `vi2ko`/`dictation`; bàn phím 두벌식; xem trước Latin → Hangul | K1E |
| Ngữ pháp | Trang `#grammar` lọc `lang=ko`, hiện "TOPIK n" | K2D |
| Luyện đề | Lựa chọn ①–④<br>Audio phát theo blueprint<br>Câu chèn ㉠–㉣<br>Tranh bằng `image_description`<br>Chạm vào từ để tra (lookup) | K2D |
| Chép chính tả | Diff theo âm tiết, có nhãn lỗi: 받침 / căng–bật hơi / nguyên âm / 연음 / cách chữ | K2D |
| Đề thi thử | Đồng hồ từng phần, nộp bài<br>Tổng 200/300 (IBT: 400/600, kèm nhãn ước lượng) và cấp | K3C, K5D |
| Viết TOPIK II | Khung 원고지 20 ô/dòng<br>Đếm ô và ký tự; cảnh báo văn phong ngay khi gõ<br>Nộp → chấm offline; bấm thêm để chấm AI | K5D |
| Báo cáo | Độ phủ từ cấp 1–6<br>Tỉ lệ lỗi theo loại (căng/bật hơi, 받침, 연음)<br>Dự đoán cấp | K1F |
| Nguồn dữ liệu | Bảng lấy từ `attribution.json`; liên kết ngoài lấy từ `resources.json` | K1E |

**Ghép nét âm tiết** (`ko::hangul::syllable_strokes`):
- Có 6 bố cục: nguyên âm dọc / ngang / ghép, mỗi loại có hoặc không có 받침. 겹받침 là hai phụ âm đặt cạnh nhau.
- Nguyên âm ghép được dựng từ các thành phần (ㅘ = ㅗ + ㅏ), để thứ tự nét đúng và nét không đè lên phụ âm đầu.
- Path và median của jamo được biến đổi affine vào ô của bố cục. Path phải dùng tọa độ tuyệt đối với M/L/Q/C/Z; validator chặn lệnh A.
- Rủi ro: `SLACK` 160 tính trên hộp 1024, nên jamo bị thu nhỏ (như 받침) sẽ được chấm lỏng hơn. Nếu đo thấy lỏng quá, K1E thêm tùy chọn dung sai cho `strokeWriter` và giữ mặc định cũ.

## 7. Kế hoạch triển khai

Quy tắc (như ZP §7, JP §7):
- Mỗi agent chỉ sửa file trong cột "Sở hữu". Mỗi đợt chỉ một agent giữ migration và `static/app.js`.
- `static/ko.js` đổi chủ theo đợt: K0B → K1E → K2D → K3C → K5D.
- `scripts/ko/**` luôn thuộc agent pipeline. Không sửa `scripts/collect/*`.
- `src/cjk/text.rs` giữ khóa. `src/cjk/strokes.rs` chỉ K1E được sửa (nhánh âm tiết), và `tests/strokes*.cjs` phải vẫn xanh.
- **Cổng chung:** `cargo test`, `cargo run -q -- validate`, `node --test tests/*.cjs` đều xanh; test en/zh/ja giữ nguyên số liệu.
- **Điều kiện:**
  - Làm trên nhánh hiện tại (quy tắc 2.2); chỉ commit khi người dùng yêu cầu.
  - Trước K1A phải có `local/sources` cho `krdict`, `libhangul-hanja`, `unihan`, `tatoeba-kor`, `tatoeba-vie` (đã tải ngày 23/12).
  - Phải có `nikl-std2017` trước khi rà cấp.

### Đợt K0: Nền tảng (chặn mọi đợt sau)

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| K0A Backend (deep-worker) | `src/content/{model,mod}.rs`<br>`src/ko/{mod,validate}.rs` (khung)<br>`migrations/019_ko_drill.sql`, `src/db.rs`<br>`src/api.rs`, `src/main.rs`<br>Phần rà ở mục 1.6 trong: learning, production (`update_diagnostic`), reports, roadmap (`pick_section`, `exam_level`), scoring (khung), tests_api, courses (struct `KoWord`), grammar (struct), speech (lang ko)<br>`src/regression.rs`, `content/ko/sample/*` | Tạo được hồ sơ TOPIK (target 1–6; 7 → 400)<br>Chuyển en↔zh↔ja↔ko không mất dữ liệu<br>DB nâng 18 → 19 đúng<br>Sample ko qua validate<br>API zh/ja không đổi | Rust: migration 18→19; `Exam::Topik` khứ hồi; validator ko (`ai` → draft, section đúng đề); target 1–6<br>`tests/ko-foundation.integration.cjs` | Sót nhánh `_ =>` và `file_lang` |
| K0B Frontend vỏ (implementer) | `static/{app,platform,reports,roadmap}.js`<br>`static/{style.css,index.html,sw.js}`<br>`static/ko.js` (khung)<br>`static/cjk.js` (`markLang`, `voiceFor`) | Bộ chọn 4 ngôn ngữ<br>Form mục tiêu 1–6 + PBT/IBT<br>`langOf` 4 nhánh; `LANG_MARK.ko`<br>Khung `EnglishPathKo` (gồm `speak`: server `/api/speech` với `lang:"ko"`, dự phòng trình duyệt)<br>SW có ko | `tests/ko-shell.browser.cjs` (360px)<br>Test browser zh/ja vẫn xanh | Lệch hợp đồng API → theo bảng 1.4 |

### Đợt K1: Hangul + phát âm + từ vựng + SRS + lộ trình

Thứ tự: K1A, K1B, K1D chạy song song. K1C và K1E bắt đầu khi K1B đã merge `hangul.rs`/`romaja.rs`. K1F đi sau K1C.

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| K1A Pipeline nguồn (implementer + người rà) | `scripts/ko/**`<br>`content/ko/{vocab/topik1,vocab/topik2,hanja,coverage,attribution,resources}.json`<br>README (mục nguồn) | Build tái lập từ nguồn đã ghim; báo lỗi rõ khi thiếu nguồn<br>Cấp 1–2 đủ trường bắt buộc: 1.835 từ theo std2017, hoặc dự phòng 2.501 từ krdict 초급<br>Toàn bộ cấp 1 ở trạng thái `reviewed`<br>`coverage --check` xanh khi offline | `tests/ko-data.test.cjs`: manifest giả, parser LMF trên XML mẫu nhỏ, tra Hán Việt, ngưỡng độ phủ | std2017 chưa có trong catalog<br>Giấy phép SA<br>Khớp (từ, 품사) giữa các nguồn |
| K1B Lõi chữ (implementer) | `src/ko/{hangul,romaja,pron,text,grade}.rs`<br>`tests/fixtures/ko-romaja.json`<br>`content/ko/hangul/jamo.json`, `content/ko/pron/rules.json` | Ghép/tách Hangul<br>translit, RR và chiều ngược lại<br>Engine phát âm khớp krdict ≥ 90% (fixture khoảng 300 cặp từ–phát âm, có ghi công CC BY-SA)<br>`NearKind`<br>`syllable_strokes` | Unit + fixture<br>compose∘decompose = id trên đủ 11.172 âm tiết<br>Mọi âm tiết ghép đều qua `cjk::strokes::validate` | Quy tắc phụ thuộc hình vị → dựa vào `pron` của krdict |
| K1C Courses + drill (implementer) | `src/courses.rs`<br>`src/method.rs` (`ko_kinds`, `HANGUL_GATE`)<br>`src/ko/{drill,vocab_api,hanja,mod}.rs` | FSRS với 7 dạng thẻ<br>Drill ghi `ko_drill_log`<br>Các API `/api/ko/{levels,words,hangul,drill,drill/answer,pron,hanja/{ch}}` | `tests/ko-vocab.integration.cjs` + unit | Đụng nhánh zh/ja trong `make_question`/`grade` |
| K1D Giọng ko (implementer) | `src/speech.rs` | Supertonic ko với 2 giọng; khóa cache có lang; cờ `KO_LOCAL_TTS`<br>Giọng trình duyệt `ko-KR`<br>**Người dùng đã qua cổng nghe** | `tests/ko-speech.integration.cjs` (LOCAL_TTS=0 + stub) | Đọc số; jamo đứng riêng |
| K1E Frontend Hangul/từ/viết (implementer) | `static/{app.js,style.css,platform.js,ko.js}`<br>`src/cjk/strokes.rs` (nhánh âm tiết) | Trang Hangul đủ 4 tab<br>Thẻ từ ko<br>Tập viết jamo + âm tiết<br>Bàn phím 두벌식; xem trước Latin<br>Trang "Nguồn dữ liệu" | `tests/ko-hangul.browser.cjs`, `tests/ko-vocab.browser.cjs`, `tests/ko-ime.test.cjs`<br>`tests/strokes*.cjs` vẫn xanh | `app.js` lớn: chỉ sửa đúng vùng cần |
| K1F Lộ trình/báo cáo (deep-worker) | `src/{roadmap,reports,scoring}.rs` (phần ko)<br>`static/{reports,roadmap}.js` | Giai đoạn Hangul + cổng<br>Hạn mức từ mỗi ngày; buổi phụ xoay vòng<br>Độ phủ cấp 1–6<br>`topik_total` (PBT/IBT); `TOPIK_METHOD_NOTES` | `tests/ko-roadmap.integration.cjs` + unit | Tổng thời gian của các lộ trình vượt quỹ thời gian/ngày |

### Đợt K2: Luyện TOPIK I + ngữ pháp cấp 1–2

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| K2A Câu luyện TOPIK I (implementer + người rà) | `scripts/ko/build_items.cjs`<br>`content/ko/topik1/**` | ≥ 210 câu, phủ mọi section `l1_*`/`r1_*` (khoảng 27% dựng theo khuôn, còn lại AI soạn, draft)<br>≥ 70 câu `reviewed` | validate; `build_items --check` | Phương án nhiễu cũng có thể đúng → cần người rà |
| K2B Ngữ pháp cấp 1–2 (implementer) | `scripts/ko/build_grammar.cjs`<br>`content/ko/grammar/topik{1,2}.json`<br>`src/grammar.rs` | 90 mẫu (45 + 45), mỗi mẫu ≥ 6 bài theo khuôn<br>Có các cặp dễ lẫn 이/가–은/는, 에–에서 | `tests/ko-grammar.test.cjs` | Chưa có std2017 → dùng danh sách tự soạn (draft) |
| K2C Backend luyện (implementer) | `src/ko/{dictation,lookup,conjugate}.rs`<br>`src/api.rs` (section ko)<br>`src/content/model.rs` (`SECTIONS`) | Luyện theo section<br>Chép chính tả diff ở mức jamo<br>Tra từ: bỏ trợ từ/đuôi, đảo dạng bất quy tắc<br>Chia -아요 / -었- / -고 / -(으)세요…, gồm bất quy tắc ㄷ/ㅂ/ㅅ/ㅎ/르 và ㄹ탈락 | `tests/ko-practice.integration.cjs` + unit chia từ | Tách gốc từ nhập nhằng → trả nhiều ứng viên |
| K2D Frontend luyện (implementer) | `static/{app.js,ko.js,style.css}` | Lựa chọn ①–④<br>Audio phát 2 lần; câu ㉠–㉣<br>Tra từ, chép chính tả, ngữ pháp ko | `tests/ko-practice.browser.cjs` | – |

### Đợt K3: Đề thi thử TOPIK I

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| K3A Blueprint + điểm (deep-worker) | `src/ko/blueprint.rs`, `src/scoring.rs`<br>`src/tests_api.rs` (`build_topik`, `topik_full_ready`) | PBT I: 30 + 40 câu, 40 + 60 phút; điểm từng câu (bảng 2.5) đã đối chiếu PDF đáp án chính thức<br>IBT I: 26 + 26 câu, điểm ước lượng<br>Kết quả: cấp 1 / cấp 2 / chưa đạt | `tests/ko-mock.integration.cjs`<br>Unit: mỗi phần cộng đủ 100; ranh giới 79/80/139/140 | Điểm từng câu có thể đổi theo kỳ ❓ → để trong blueprint |
| K3B Ghép bộ đề (implementer + người rà) | `content/ko/mocks/topik1/**` | 3 bộ, mỗi bộ 70 câu, không trùng câu luyện, đã `reviewed` | validate + test builder | Thiếu câu ở một section |
| K3C Frontend đề (implementer) | `static/{app.js,ko.js,style.css,reports.js}` | Đồng hồ, audio phát 2 lần, nộp bài, kết quả cấp, lịch sử | `tests/ko-mock.browser.cjs` | – |

### Đợt K4: TOPIK II cấp 3–4 (từ, ngữ pháp, nghe, đọc)

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| K4A Pipeline cấp 3–4 (implementer + người rà) | `scripts/ko/**`<br>`content/ko/vocab/topik{3,4}.json`, `content/ko/grammar/topik{3,4}.json`, `hanja` | Thêm 3.855 từ và 134 mẫu ngữ pháp<br>Hán Việt ≥ 90% (중급 đo được 90,9%)<br>Có ngưỡng độ phủ cho cấp 3–4 | `coverage --check` | Từ 중급 nhiều nghĩa |
| K4B Câu luyện nghe/đọc TOPIK II (implementer + người rà) | `content/ko/topik2/{listening,reading}/**`<br>`scripts/ko/build_items.cjs` | ≥ 300 câu, phủ mọi `l2_*`/`r2_*`<br>Bài nghe dài (37–50) có 2 giọng | validate | TTS đọc bài dài → tách theo `text_chunk_size` |
| K4C Blueprint II + lộ trình (deep-worker) | `src/ko/blueprint.rs`<br>`src/{roadmap,method,tests_api}.rs` | Blueprint PBT II (50 + 4 + 50)<br>Lộ trình cấp 3–4 bật kỹ năng Viết<br>Mock II nghe/đọc (phần viết chờ K5) | `tests/ko-roadmap.integration.cjs` (mục tiêu 3–4) | – |

### Đợt K5: Viết TOPIK II (51–54) + thang 300 điểm

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| K5A Chấm offline (implementer) | `src/ko/writing.rs`<br>`src/production.rs` (điều hướng) | Kiểm độ dài (ô + ký tự)<br>Câu 53/54: lối -다, chặn -습니다/-요<br>Đủ đoạn (câu 54 ≥ 3 đoạn)<br>`required_terms` (câu 53 nêu đủ số liệu, không đưa ý kiến)<br>Câu 51/52: chrF với đáp án + văn phong<br>Tiêu chí 0–100 + điểm ước lượng 10/10/30/50 | Unit + `tests/ko-writing.integration.cjs` | Lệch so với điểm thật → luôn ghi "ước lượng" |
| K5B Chấm AI (deep-worker) | `src/ai.rs` | `grading_params(…, exam)`<br>`TOPIK_SYSTEM` theo rubric: 51/52 (5 + 5), 53 (7/7/16), 54 (12/12/26)<br>3 tiêu chí + 3 bài tập (khớp `validate_result`)<br>Không gửi thông tin cá nhân | Unit prompt + test stub | Chi phí; AI chấm lệch |
| K5C Đề viết + mock II (implementer + người rà) | `content/ko/topik2/writing/**`<br>`content/ko/mocks/topik2/**` | ≥ 12 đề cho mỗi câu 51–54, có bài mẫu (draft → reviewed)<br>2 bộ mock II đủ 104 câu<br>Tổng 300 điểm + cấp 3–6 | validate<br>Unit ranh giới 119/120, 149/150, 189/190, 229/230 | Bài mẫu câu 54 dài → rà chậm |
| K5D Frontend viết (implementer) | `static/{app.js,ko.js,style.css}` | Khung 원고지, đếm ô, cảnh báo văn phong ngay khi gõ, chạy được với IME<br>IBT: ô gõ thường | `tests/ko-writing.browser.cjs` | Ghép chữ IME trong khung ô |

### Đợt K6: Cấp 5–6, IBT II, Nói (sau v1)

- **K6A Pipeline cấp 5–6:** thêm 4.945 từ và 112 mẫu ngữ pháp. krdict 고급 dùng để lấy nghĩa, không dùng để xếp cấp.
- **K6B Câu luyện cấp 5–6:** bài giảng, xã luận, tiểu thuyết.
  - Cần nguồn bài đọc mở: tin korea.kr (KOGL-1 ❓), Wikipedia tiếng Hàn (CC BY-SA).
  - Đọc mở rộng 2 buổi/tuần.
- **K6C IBT II:** 30 + 30 + 3 câu, điểm ước lượng.
- **K6D TOPIK Speaking** (tùy chọn): 6 câu, 200 điểm, ASR `ko-KR` ❓.

### Khối lượng nội dung

| Cấp | Từ vựng (std2017) | Ngữ pháp | Câu luyện | Đề thi thử | Ghi chú |
|---|---|---|---|---|---|
| 1 | 735 | 45 | – | – | Kèm 40 jamo + 11 겹받침 + 10 quy tắc phát âm |
| 2 | 1.100 | 45 | – | – | Dự phòng: 2.501 từ krdict 초급 |
| **TOPIK I** | **1.835** | **90** | **≥ 210** | **3 bộ × 70 câu** | – |
| 3 | 1.655 | 67 | – | – | – |
| 4 | 2.200 | 67 | – | – | – |
| 5 | 2.365 | 56 | – | – | K6 |
| 6 | 2.580 | 56 | – | – | K6 |
| **TOPIK II** | **8.800** | **246** | **≥ 300 nghe/đọc + 48 đề viết** | **2 bộ × 104 câu** | – |

## 8. Phương pháp đào tạo (đã tra cứu 23/12/2026)

Phần dùng chung ở `PLAN.md`, mục "Phương pháp đào tạo": `src/method.rs`, hạn mức thẻ mới theo tải ôn, ngưỡng Hard theo loại thẻ, nhãn [NC]/[SL]/[GĐ]. Mục này chỉ ghi phần riêng của tiếng Hàn cho người Việt.

**Hiện trạng:** chưa có gì cho tiếng Hàn, trừ dữ liệu nét của 40 jamo và nguồn đã tải về `local/sources`.

### 8.1 Nguyên tắc

| # | Nguyên tắc | Áp dụng | Cơ sở |
|---|---|---|---|
| 1 | Học Hangul trước, có giới hạn thời gian và có cổng | Tối đa 10 ngày. Thứ tự: nguyên âm + phụ âm cơ bản → bộ ba căng/bật hơi → nguyên âm ghép → 7 받침 đại diện → 겹받침<br>Mỗi chữ học đủ: nhận diện, nghe, viết nét, ghép âm tiết. Latin chỉ là trợ giúp trong giai đoạn này<br>Cổng `HANGUL_GATE`:<br>• ≥ 90% đúng trong 100 lượt gần nhất (tối thiểu 50 lượt)<br>• ≥ 75% riêng ở bộ ba + 받침 (tối thiểu 20 lượt) | [NC] Chuẩn cấp 1: biết chữ viết và cách phát âm có thể khác nhau (표준 교육과정)<br>[GĐ] số ngày và các ngưỡng |
| 2 | Bộ ba 평/경/격 là điểm yếu dai dẳng của người Việt | Luyện nghe nhiều giọng (≥ 2 giọng server + giọng trình duyệt) bằng bộ ba tối thiểu suốt cấp 1–3, không dừng sau giai đoạn Hangul<br>Lịch duy trì: cấp 1 – 3 buổi/tuần; cấp 2 – 2 buổi; cấp 3+ – 1 buổi khi tỉ lệ đúng `laryngeal` < 85% | [NC] 이두용 2018 (이중언어학 72): 9 người mới học, sai 39,4%; âm môi khó nhất; âm căng khó ngang hoặc hơn âm thường; âm đầu từ khó hơn<br>김소현: âm xát/tắc xát thường và căng không khác nhau về VOT<br>Bài đối chiếu của PCCU: âm thường bị đọc thành căng (그 → 끄)<br>Perrachione 2023 (HVPT, 37 người học L1 tiếng Anh; khác biệt cá nhân lớn) ◐ |
| 3 | Dạy quy tắc phát âm tường minh và liên tục | Cấp 1: 연음, 7 대표음, 경음화 sau ㄱㄷㅂ, 비음화 (gặp ngay ở 합니다, 학교)<br>Cấp 2: 유음화, 구개음화, 격음화, ㅎ탈락<br>Cấp 3+: ㄴ첨가, 경음화 trong từ Hán Hàn<br>Thẻ `pron`; lỗi `liaison` khi chép chính tả | [NC] 최경복·송지영·박시균 2021: sai /ㄹ/ cuối 81% / 68,2% / 27,6% từ sơ cấp đến cao cấp<br>우리말연구 68 (2022): 연음 trong cụm từ thực hiện kém<br>Luận văn về 비음화/유음화: độ chính xác không tăng theo cấp<br>[GĐ] cấp gán cho từng quy tắc (chương trình 2017/2018 chỉ nêu thứ tự ❓) |
| 4 | Dạy Hán Việt tường minh ngay từ cấp 1 (tiếng Nhật đợi tới N4) | Chữ Hán trong tiếng Hàn gần như chỉ có 1 âm đọc, nên tương ứng với Hán Việt khá đều<br>Bảng âm cuối, sinh từ dữ liệu ◐: ㄱ↔-c/-ch, ㄹ↔-t, ㅂ↔-p, ㄴ↔-n, ㅁ↔-m, ㅇ↔-ng/-nh (학생 học sinh, 대학 đại học, 문화 văn hóa, 경제 kinh tế)<br>Thẻ `hv2ko`<br>Bẫy `hv_trap`: 공부 "công phu" = học; 시장 "thị trường" = chợ; 약속 "ước thúc" = hẹn | [SL] Tỉ lệ từ có gốc chữ Hán (đo): 초급 1.175/2.501 (47%), 중급 62%, 고급 71%<br>[NC] 양명희 (4 kiểu tương ứng; dạy qua Hán Việt)<br>Luận văn Jeju (đối chiếu 1.800 chữ Hán cơ bản)<br>Luận văn Hansung (đồng âm, độ trong suốt nghĩa) |
| 5 | Trợ từ và đuôi câu: dạy theo cặp dễ lẫn, luyện trong câu | Dạy tường minh 이/가–은/는, 에–에서, 을/를, rồi điền vào câu (đúng dạng câu I-34–39)<br>Báo cáo tách riêng lỗi bỏ sót hoặc nhầm trợ từ | [NC] 손춘섭 2024: bỏ sót/nhầm trợ từ; tương quan âm yếu với cấp TOPIK ◐<br>한상미 2014: 이/가 sai nhiều nhất (17,2%)<br>백인옥 2022/2023; 이정현 2021<br>Norris & Ortega 2000: dạy tường minh d = 1,13 |
| 6 | Nghe chiếm nhiều thời gian nhất ở TOPIK I | Chép chính tả câu ngắn, diff ở mức jamo<br>Tốc độ phát tăng dần 0,85 → 1,0<br>Nghe 2 lần như trong đề | [SL] Nghe chiếm 100/200 điểm; mỗi câu phát 2 lần ◐<br>[NC] Khó khăn với 연음 (2022) |
| 7 | Viết TOPIK II theo khuôn | Câu 53: cơ quan/đối tượng khảo sát → kết quả → thay đổi/nguyên nhân<br>Câu 54: mở – thân – kết, trả lời đủ các câu hỏi, viết lối -다<br>Câu 51/52: chọn đuôi câu hợp ngữ cảnh<br>Bắt đầu từ cấp 3 | [SL] Câu 51/52: 10 điểm; 53: 30; 54: 50 ◐<br>Hướng dẫn chấm NIIED 2024, qua trang luyện thi ◐ |

### 8.2 Phân bổ thời gian

| Mục tiêu | `main_skills` | `base_weights` | Buổi phụ |
|---|---|---|---|
| 1 | listening, reading, vocabulary | Từ 35 · Đọc 30 · Nghe 35 [GĐ] | Xoay vòng: ngữ pháp → chép chính tả → phát âm → `error_review` [GĐ] |
| 2 | Như cấp 1 | 30 · 35 · 35 [GĐ] | Như cấp 1 |
| 3–4 | Thêm writing | Theo số phút của đề II: Nghe 60 · Đọc 70 · Viết 50<br>Cộng từ vựng, trọng số bằng trung bình các phần (như HSK ≤ 3) | Thêm viết câu 51–53 |
| 5–6 | listening, reading, writing | 60 · 70 · 50 | Thêm đọc mở rộng |

- Từ mới: `new_word_ceiling(Topik)` = 20 [GĐ] (JLPT là 15 vì còn phải học kanji). Hạn mức thực tế vẫn tính theo `new_cap(phút)` và `vocab_quota`.
- Thẻ gõ (`vi2ko`, `dictation`) dùng ngưỡng Hard 20 giây như các thẻ gõ khác.
- Số giờ tham khảo ◐: FSI xếp tiếng Hàn vào nhóm khó nhất, khoảng 2.200 giờ lớp, tính cho người nói tiếng Anh. Chưa có số liệu theo cấp TOPIK cho người Việt ❓.

### 8.3 Loại thẻ và trọng số (`ko_kinds`)

| Độ bền thẻ | Thẻ (trọng số) |
|---|---|
| 1–2 | `ko2vi` 2 · `listen` 2 |
| 3 | `ko2vi` 1 · `listen` 1 · `cloze` 1 · `hv2ko` 1 · `pron` 0,5 · `dictation` 0,5 |
| 4–5 | `listen` 1 · `cloze` 2 · `dictation` 1 · `ko2vi` 1 · `hv2ko` 0,5<br>`vi2ko`: 0,5 khi mục tiêu ≤ 2; 1,5 khi mục tiêu ≥ 3 (vì có thi viết) |

Dự phòng trong `make_question`:
- Từ không có Hán tự → bỏ `hv2ko`.
- `pron` trùng `term` → bỏ `pron`.
- Không có ví dụ → đổi `cloze` thành `ko2vi`.

### 8.4 Thay đổi code

| # | File | Việc |
|---|---|---|
| 1 | `src/method.rs` | `ko_kinds`, `card_kinds("ko", …)`, `is_typing`<br>`HANGUL_GATE` {activity `hangul`, max_days 10, window 100, 90% / 50, 75% / 20, drill_share 0,5}<br>`base_weights`, `day_mix`, `new_word_ceiling` |
| 2 | `src/courses.rs` | Các nhánh dự phòng ở mục 8.3; `NearKind` → Hard |
| 3 | `src/roadmap.rs` | Giai đoạn Hangul<br>`gate_state`/`gate_progress` đọc `ko_drill_log`<br>Hoạt động `hangul` (≥ 10 lượt/ngày được tính là có bằng chứng)<br>Xoay vòng buổi phụ; `TOPIK_METHOD_NOTES`; `method_note_vi` |
| 4 | `src/reports.rs` | Tỉ lệ lỗi theo `focus`; `level_words` cho ko |
| 5 | `static/app.js` | `GATE_TEXT.ko`, `KO_KIND_LABELS`, ô gõ |

Test cần có:
- Unit cho `method`: trọng số theo độ bền thẻ; các nhánh dự phòng.
- Unit cho `roadmap`: giai đoạn Hangul kết thúc khi qua cổng hoặc tới ngày 10; mục tiêu 3 có kỹ năng Viết, mục tiêu 1 thì không.
- `tests/ko-roadmap.integration.cjs`.

## 9. Nguồn đã tra (23/12/2026)

**TOPIK chính thức**
- [NIIED – TOPIK](https://www.niied.go.kr/web/niied/contents/niied_topik): cấu trúc PBT/IBT/Speaking, thang điểm; trang cập nhật 17/09/2025 ✅.
- [topik.go.kr](https://www.topik.go.kr/): bảng cấp và điểm; trang đề cũ chỉ dùng để liên kết.

**Dạng câu, điểm từng câu ◐**
- topiklab: [TOPIK I](https://info.topiklab.com/en/topik-1/), [nghe](https://info.topiklab.com/topik-listening/), [đọc](https://info.topiklab.com/topik-reading/).
- topikly: [đọc](https://www.topikly.app/en/blog/topik-reading-question-types-time), [viết 51–54](https://www.topikly.app/zh/blog/topik-xiezuo-51-54).
- learning-korean.com, đề 91: [nghe](https://learning-korean.com/topik/91-1-listening/), [đọc](https://learning-korean.com/topik/91-1-reaing/).
- topikiq: [cấu trúc đề](https://topikiq.com/guide/topik-exam-format), [viết](https://topikiq.com/guide/topik-writing).
- [Đáp án đề 91 (Konkuk)](https://research.konkuk.ac.kr/bbs/kli/4231/1142080/artclView.do): chưa đọc được nội dung ❓.
- topikguide.com trả về lỗi 403.

**Romanization**
- [Revised Romanization](https://en.wikipedia.org/wiki/Revised_Romanization_of_Korean).
- [Văn bản 고시 2000-8 (bản chép lại)](http://korea.gnu.org/manual/bmtp/terms/korean-to-roman.html) ◐.

**Chương trình chuẩn, phát âm**
- 새국어생활 2018: [bài 1](https://www.korean.go.kr/nkview/nklife/2018_2/28_2.pdf), [bài 2](https://www.korean.go.kr/nkview/nklife/2018_2/28_0203.pdf). Có thứ tự 음운 현상 và 72 mục phát âm ◐.

**Dữ liệu**
- [krdict](https://krdict.korean.go.kr/), [bản mirror](https://github.com/spellcheck-ko/korean-dict-nikl).
- [NIKL 2003](https://www.korean.go.kr/front/etcData/etcDataView.do?mn_id=46&etc_seq=71).
- [NIKL 2017 등급 목록](https://www.korean.go.kr/front/reportData/reportDataView.do?mn_id=45&report_seq=932).
- [libhangul](https://github.com/libhangul/libhangul).
- [Unihan (UAX #38)](https://www.unicode.org/reports/tr38/).
- [Tatoeba](https://tatoeba.org/en/downloads).
- [kaikki](https://kaikki.org/).
- [Lingua Libre](https://commons.wikimedia.org/wiki/Category:Lingua_Libre_pronunciation).

**Nghiên cứu (người Việt học tiếng Hàn)**
- [최경복·송지영·박시균 2021, 종성 /ㄹ/](https://www.kci.go.kr/kciportal/landing/article.kci?arti_id=ART002682458).
- [김소현, 마찰음·파찰음](https://www.dbpia.co.kr/journal/detail?nodeId=T13238604).
- [Bài đối chiếu của PCCU](https://cks.pccu.edu.tw/var/file/277/1277/img/1239/06.pdf).
- Luận văn Jeju: [đối chiếu âm Hán Hàn–Hán Việt](https://oak.jejunu.ac.kr/bitstream/2020.oak/22720/2/), [thực hiện 경음화](https://oak.jejunu.ac.kr/bitstream/2020.oak/23536/2/).
- [Luận văn Hansung: dạy từ Hán Hàn](https://dspace.hansung.ac.kr/bitstream/2024.oak/10570/2/).
- [Perrachione 2023](https://sites.bu.edu/cnrlab/files/2023/04/Perrachione-2023-ICPhS-Korean-consonant-learning.pdf).
- 이두용 2018 (이중언어학 72), 손춘섭 2024, 한상미 2014, 백인옥 2022/2023, 이정현 2021, 양명희: tra qua KCI/DBpia ◐.
- [Norris & Ortega 2000](https://onlinelibrary.wiley.com/doi/abs/10.1111/0023-8333.00136).

## 10. Cần người dùng quyết định

1. **Có đóng gói dữ liệu CC BY-SA 2.0 KR của krdict vào `content/ko` không?** Dữ liệu này gồm nghĩa Việt, ví dụ, phát âm và Hán tự. Phần dẫn xuất phải giữ cùng giấy phép, trong khi zh/ja hiện không đóng gói dữ liệu SA.
   - **Khuyến nghị: có.** Để thành file riêng và ghi công đầy đủ. Không có nguồn mở nào khác có nghĩa Việt ở quy mô này.
   - Nếu không: gần như toàn bộ nghĩa Việt phải do AI soạn (draft).
2. **Audio người thật.** Media của krdict chưa rõ giấy phép; Commons thì xét theo từng file. Khuyến nghị: không đóng gói ở v1, dùng TTS sau khi qua cổng nghe.
3. **TOPIK Speaking (K6):** có làm không, hay dừng ở Nghe/Đọc/Viết?
