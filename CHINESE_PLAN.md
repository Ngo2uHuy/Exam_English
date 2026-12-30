# Kế hoạch: thêm tiếng Trung (HSK 3.0) vào Exam_English

Phạm vi đã chốt: làm toàn bộ như tiếng Anh (lộ trình, từ vựng + SRS, Nghe/Đọc/Viết/Nói, đề thi thử, thống kê); chuẩn HSK 3.0 9 cấp (HSKK là thi nói, cấp cao có dịch); nội dung tự soạn kèm dữ liệu mở. Tài liệu này chỉ là thiết kế, chưa có code. Ngày lập: 2026-12-22.

Ký hiệu độ tin cậy: ✅ có trên trang chính thức chinesetest.cn · ◐ bên thứ ba có dẫn nguồn CTI (cập nhật 10–12/2026) · ❓ chưa xác minh hoặc các nguồn mâu thuẫn.

## 0. Quyết định chính

1. **Kỳ thi là trục phân tách, ngôn ngữ suy ra từ kỳ thi.** Thêm `Exam::Hsk`, trong đó `lang()` trả về `zh`. Các bảng đã có cột `exam` được dùng lại nguyên trạng: attempts, answers, submissions, mastery, review_cards, roadmaps (riêng error_log lọc qua answers). Cột `lang` (mặc định `'en'`) chỉ thêm vào ba bảng chưa có `exam` mà cần lọc bằng SQL: `course_cards`, `course_reviews`, `grammar_sessions`.
2. **Mỗi kỳ thi một hồ sơ.** Tạo bảng `exam_profiles(user_id, exam)` và cột `users.active_exam`. `profiles` chuyển thành VIEW trả hồ sơ đang dùng, nên khoảng 20 câu SELECT hiện có giữ nguyên, chỉ phải sửa khoảng 8 chỗ ghi.
3. **Nội dung đặt ở `content/zh/**`.** Loader đã đọc đệ quy nên không phải sửa. Mỗi thực thể vẫn ghi rõ `exam:"hsk"` hoặc `lang:"zh"`. Validator gọi thêm `src/zh/validate.rs`.
4. **Từ vựng HSK đi qua khóa từ FSRS (`src/courses.rs`).** Mỗi cấp HSK là một course; `CourseWord` có thêm khối `zh`. Không dùng `words`/SM-2 vì chỉ mục ở đó khóa theo chữ (src/content/mod.rs:47), sẽ đè nhau với từ đa âm như 行 háng/xíng hay 长 cháng/zhǎng.
5. **Section HSK đặt theo dạng câu, không theo cấp.** Cấp ghi ở trường `hsk_level`. Cấu trúc đề từng cấp nằm trong bảng dữ liệu `src/zh/blueprint.rs`, nên khi xác minh đề mẫu chính thức chỉ cần sửa bảng, không phải gắn nhãn lại nội dung.
6. **Code riêng cho tiếng Trung nằm ở `src/zh/*` và `static/zh.js`.** Các file dùng chung chỉ thêm điểm nối, để nhiều agent làm song song mà không đụng nhau.
7. **TTS: Supertonic-3 không đọc được tiếng Trung.** Danh sách 31 ngôn ngữ của nó không có `zh` (theo `D:\SuperData\Tools\audiocpp_v0.9.8_cpu\model_specs\supertonic.json`). Phương án: Qwen3-TTS CustomVoice đã có sẵn trong `D:\SuperData\Models`, chạy chung `audiocpp_server` hiện có. Dự phòng là giọng `zh-CN` của trình duyệt; nếu vẫn không có giọng thì hiện transcript.
8. **Không thêm dependency Rust/npm.** Chuyển đổi pinyin, phồn→giản, so khớp theo ký tự, chrF, tách từ max-match, giải nén gz/zip đều viết bằng stdlib.
9. **Thống kê tách theo kỳ thi** cho mọi chỉ số học. **Thời gian và streak gộp chung** (một người, một quỹ thời gian), có hiển thị tỷ lệ theo ngôn ngữ.

## 1. Tích hợp ngôn ngữ thứ hai

### 1.1 So sánh phương án

| | **PA1: exam là trục, khuyến nghị** | PA2: cột `lang` trên mọi bảng | PA3: bảng và module riêng |
|---|---|---|---|
| Cách làm | Thêm `Exam::Hsk`; `lang` chỉ ở 3 bảng thiếu `exam`; nội dung trong `content/zh/` | Thêm `lang` vào mọi bảng dùng chung, query nào cũng lọc theo lang | Tạo zh_cards, zh_attempts…, module zh tách biệt |
| Migration | Một file (014): ADD COLUMN và chép profiles | Khoảng 15 ALTER, sửa gần như mọi query | Nhiều bảng mới |
| Tái sử dụng | Gần như toàn bộ | Toàn bộ | Thấp: phải nhân đôi SRS, practice, roadmap, reports (khoảng 10k dòng) |
| Dữ liệu tiếng Anh hiện có | Không đổi (cột mới mặc định `'en'`) | Có rủi ro `lang` lệch với `exam` | Không đổi |
| Nhược điểm | Phải rà các nhánh nhị phân toeic/ielts và mã `foundation` (mục 1.6) | Dư thừa, vì `exam` đã quyết định `lang` | Phải bảo trì hai nhánh code |

Về namespace `content/zh/`: đây chỉ là cách sắp thư mục, không thay việc ghi rõ trường `exam`/`lang` trong dữ liệu. Áp dụng cho cả ba phương án.

### 1.2 Hồ sơ mục tiêu và cách chuyển ngôn ngữ

| | **(a) `exam_profiles` + VIEW, khuyến nghị** | (b) Giữ `profiles` + bảng lưu tạm | (c) Đổi khóa `profiles` thành (user, exam) |
|---|---|---|---|
| Đọc | ~20 SELECT giữ nguyên vì VIEW chỉ trả hồ sơ active | Giữ nguyên | Sửa ~20 query trong 9 file |
| Ghi | Khoảng 8 chỗ chuyển sang `exam_profiles` (api.rs, production.rs, tests_api.rs, roadmap.rs, test) | Phải sao chép qua lại khi chuyển | Sửa |
| Nguồn dữ liệu | Một nguồn duy nhất | Hai bản, bản lưu tạm dễ cũ | Một nguồn |
| Rủi ro | Sót chỗ ghi vào VIEW: lỗi runtime, test bắt được | Dữ liệu lệch nhau | Sót một query sẽ âm thầm lấy nhầm hàng |

Hành vi khi học:
- Thanh trên cùng có bộ chọn ngôn ngữ. Chuyển ngôn ngữ gọi `POST /api/profile/active {exam}`; các trang tải lại dữ liệu theo kỳ thi đang dùng.
- Mỗi kỳ thi có riêng mục tiêu, ngày thi, số phút/ngày, ước tính, chẩn đoán, lộ trình, lịch và ICS. `roadmaps` vốn đã `UNIQUE(user_id, exam)` nên không cần sửa.
- Mục tiêu HSK là cấp 1–9; chọn 7, 8 hay 9 đều thi chung một đề 7–9. Đổi cấp mục tiêu sẽ xóa ước tính cũ, vì điểm từng phần phụ thuộc cấp.
- Thay đổi có lợi: chuyển TOEIC↔IELTS không còn xóa ước tính. Hiện tại src/api.rs:405-414 đặt các ước tính về NULL khi đổi kỳ thi.

Hợp đồng API của Đợt 0, để phần backend (0A) và frontend (0B) làm song song:

| Endpoint | Thay đổi |
|---|---|
| `GET /api/profile` | Thêm trường `lang`; vẫn trả hồ sơ đang dùng hoặc null |
| `GET /api/profiles` | Mới: `{active, profiles:[{exam, lang, target, exam_date, daily_minutes, diagnostic_done}]}` |
| `PUT /api/profile` | Lưu hồ sơ của exam gửi lên và đặt nó thành active (giống ngữ nghĩa hiện tại) |
| `POST /api/profile/active` | Mới, body `{exam}`; trả 404 nếu exam đó chưa có hồ sơ |
| `GET /api/courses[?lang|?exam]`, notebook, ranking | Mặc định lọc theo lang của hồ sơ đang dùng; `?lang=` ưu tiên, rồi `?exam=`; trả thêm `lang` |
| GET dashboard, progress, plan, roadmap, roadmap/calendar, reports/summary, reports/weekly, errors, submissions, grammar | Nhận `?exam=` (khóa cache SW); `exam` khác hồ sơ đang dùng → 409, exam lạ → 400. `/api/plan` cũ trả 400 với hsk |
| `/api/zh/*` | Router mới: `GET words`, `GET hanzi/{ch}`, `GET lookup`, `GET tones`, `POST tones/answer`; hợp đồng zh vocab/thanh điệu (Đợt 1C) ở dưới |
| `GET /api/zh/words?level=1..7&q=&offset=&limit=` | `{lang,total,words:[CourseWord+progress]}`; `q` khớp chữ/phồn thể, pinyin có dấu/không dấu/số (`ni3hao3`), Hán Việt, nghĩa Việt (không phân biệt dấu); `limit` 1–200 (mặc định 50); level ngoài 1–7 → 400 |
| `GET /api/zh/hanzi/{ch}` | `{char:ZhChar,total_words,words:[entry]}`; `ch` phải đúng 1 chữ (400), không có trong bảng → 404; `entry`={id,term,pinyin,hanviet,trad,hsk,pos,meaning_vi} |
| `GET /api/zh/lookup?q=&at=` | `q` 1–2000 ký tự. Có `at` (chỉ số ký tự): `{at,matches:[{text,entries}]}` dài nhất trước. Không có `at`: `{segments:[{text,start,entries}]}` (max-match, ký tự lạ → entries rỗng) |
| `GET /api/zh/tones?mode=listen\|type\|speak&combo=43` | `{word_id,term,pinyin,hanviet,meaning_vi,mode,base,audio_text,options,pair,stats}`; `options` (4 cặp thanh, chỉ `listen`); `pair`={word,combo} cặp tối thiểu hoặc null; chọn cặp thanh theo trọng số lỗi/chưa luyện; đủ 20 cặp (thanh đầu 1–4 × thanh sau 1–5, 5=nhẹ) |
| `POST /api/zh/tones/answer` | body `{word_id,mode,answer}`: listen = chữ số thanh ("43"/"4-3"); type = pinyin; speak = chữ Hán hoặc pinyin ASR. Trả `{correct,feedback:ok\|wrong_tone\|wrong,expected,answered,word,stats}`; ghi `zh_tone_log`. `stats`={total,correct,covered,combos:[{combo,attempts,correct}×20],confusions:[{expected,answered,count}]} |
| `/api/course-sessions` với từ zh | `question.kind` ∈ zh2vi, vi2zh, listen (chọn), pinyin (gõ), cloze (chọn, `prompt` có ＿＿, `hint` = nghĩa câu); thêm `lang` và `hint` (null nếu không có). `answer` trả thêm `feedback` (chỉ dạng pinyin: ok/wrong_tone/wrong). Pinyin chấm: dấu/số/ü/v đều nhận, thiếu thanh = sai thanh |
| `POST /api/speech` | Thêm `lang` (mặc định `en`; khác `en` → 503 để dùng giọng trình duyệt); `/api/speech/status` trả thêm `langs.{en,zh}` kiểu boolean |

Hợp đồng API của Đợt 1F (lộ trình/báo cáo; chỉ thêm trường, không đổi trường cũ):

| Endpoint | Thay đổi |
|---|---|
| `GET/POST /api/roadmap`, `POST /api/roadmap/rebalance` | Thêm `vocab_quota` (HSK: `{target_level, missing, days_remaining, per_day, warning_vi}`; kỳ thi khác: `null`), `combined` (`null` khi chỉ có một lộ trình; khác: `{other_exams, budget_minutes, days:28, max_minutes, overloaded_days, first_overloaded, warning_vi}`, quỹ = `MAX(daily_minutes)` các hồ sơ của user). HSK: `method_note_vi` riêng; không có tuần chẩn đoán. `include_speaking_writing` nhận cả với HSK cấp ≥ 3 (= luyện Nói HSKK) |
| Buổi học HSK | `activity` mới: `new_words` (`action {page:'courses', params:{mode:'learn', new_words:n}}`, tiêu đề "… (n từ)") và `tones` (`action {page:'courses', params:{mode:'tones'}}`). HSK không có `youtube`/`extensive`/`grammar`/mock/chẩn đoán. Kỹ năng chính: HSK1 nghe/đọc/từ; HSK2–3 thêm viết (dạng khách quan → `practice`); HSK4+ nghe/đọc/viết (`writing_task`) |
| Chỉ tiêu tuần | `kind` mới: `new_words` (đếm từ có lượt ôn đầu tiên trong tuần, `lang`), `tones` (số ngày có ≥ 10 câu trong `zh_tone_log`) |
| `GET /api/roadmap/calendar` | Thêm `budget_minutes` (null khi không có lộ trình kỳ thi khác) và mỗi ngày `other_minutes` |
| `GET /api/roadmap/ics` | HSK: tên lịch "Lộ trình HSK", mô tả ngày thi "Mục tiêu: HSK n" |
| `GET /api/reports/summary` | `time.by_lang: [{lang,label_vi,minutes,pct}]` (từ `study_time_lang`; tổng thời gian/streak vẫn gộp); `vocab_coverage` (HSK: `{target_level, levels:[{level,label_vi,total,learned,mastered,learned_pct,mastered_pct,syllabus_words,in_target}], to_target:{…,missing}}`; khác: `null`); HSK `prediction` thêm `parts:[{skill,label_vi,value,max:100,target,source}]`, `passed`, `hskk`; `skills[vocabulary].estimate` = độ phủ từ % (HSK) |
| `GET /api/reports/weekly` | Thêm `time_by_lang` |
| `POST /api/reading/cards` | `exam` phải là kỳ thi tiếng Anh (`hsk` → 400); bỏ trống mà hồ sơ đang dùng là HSK thì lấy hồ sơ tiếng Anh gần nhất, không có → 400 |
| `/api/plan` | Giữ 400 với HSK (dùng lộ trình) |

Hợp đồng Đợt 3A (chấm Viết/Nói/Dịch zh; `src/zh/grade.rs::grade_zh`, gọi từ `production::grade` khi `exam=hsk`):

| Mục | Nội dung |
|---|---|
| `POST /api/submissions` task zh | Cùng khuôn với tiếng Anh: `{id, task, text, samples, references, metrics, heuristic, comparison, error_profile, parent_id}`; `client_id` replay như cũ (`duplicate:true`). Speaking vẫn bắt `duration_sec>0`. `references` mới (mọi exam), chỉ hiện sau khi nộp |
| `heuristic` | `{estimated:true, scale:"hsk_0_100", label_vi (luôn "Ước tính offline…"), criteria:{tên:{low,high}}, band_range:{low,high} (±10, 0–100), point_estimate (0–100, làm tròn), feedback_vi[], errors[{category,original,correction:"",explanation_vi,count}], focused_errors, corrected_text (= bài gốc), upgraded_text:null, next_exercises[]}`. `category` zh: `zh_missing_keyword`, `zh_length`, `zh_punct`, `zh_multi_sentence`, `zh_latin`, `zh_missing_term` |
| `metrics` | `char_count` (chữ Hán), `sentences`, `avg_sentence_chars`, `known_words`, `beyond_level_words`, `beyond_level_ratio` (theo `hsk_level` của task), `connectors`, `structures`, `fillers`, `chars_per_min`, `duration_sec`, `read_aloud:null`; thêm: `w_sentence` → `keyword_hits`, `keywords`; `t_written`/`t_oral` có `references` → `chrf`, `term_coverage`, `length_ratio`; `s_repeat` → `repeat_accuracy` và `read_aloud:{mode:"chars"\|"pinyin", accuracy, diff:[{op:same\|homophone\|tone\|wrong\|missing\|extra, expected?, got?}], tone_hint}` |
| Chấm theo section | `w_sentence`: 100 − thiếu từ cho sẵn (≤50) − ngoài 6–40 chữ (20) − không kết thúc 。？！(10) − nhiều câu (15) − có Latin/pinyin (15) − dấu bán độ (5) − từ vượt cấp (≤15). `t_written`/`t_oral`: 60% chrF + 25% phủ `required_terms` + 15% tỷ lệ độ dài, nhãn "độ gần bản tham khảo". `s_repeat`: 100 × % chữ khớp (LCS) với `data` hoặc `prompt`; ASR trả pinyin (không có chữ Hán) thì so với `prompt_pinyin`. Còn lại (`w_short…w_topic`, `s_*` khác): độ dài/`min_chars` 35%, phủ `keywords` 20%, từ nối + cấu trúc 15%, từ theo cấp 15%, độ dài câu 15%; dưới 30% độ dài thì ≤ 30; nói trừ từ đệm. `min_chars` mặc định: viết 100, nói 40, `s_answer` 10 |
| `POST /api/submissions/{id}/ai` | Hết bị chặn với hsk. Prompt riêng (5 tiêu chí `task/accuracy/vocabulary/cohesion/fluency`, thang 0–100, không chấm phát âm), input thêm `references`; `validate_result` kiểm `high ≤ 100` cho hsk, `≤ 9` cho tiếng Anh. Cùng quota, timeout 120 s, không log bài người học; kết quả `{estimated:true, model, grade:{criteria[{name,low,high,reason_vi}],errors,upgraded_text,exercises[3],limitations_vi}}` |

Hợp đồng API của Đợt 2B (luyện tập Nghe/Đọc/Viết khách quan HSK; chỉ thêm trường):

| Endpoint | Thay đổi |
|---|---|
| `GET /api/catalog?exam=hsk[&hsk_level=n]` | Mỗi section thêm `practice` (false = dạng tự luận, không luyện qua đây), `levels` `{cấp:số bài}` (7–9 gộp thành 7), `qtypes` (các dạng câu có trong section); `hsk_level` lọc `items/questions`; `hsk_level` ngoài 1–9 hoặc kèm exam khác HSK → 400 |
| `POST /api/practice` | Thêm `hsk_level` (HSK: đúng cấp đó, 7 = đề 7–9; bỏ trống = mọi bài ≤ cấp mục tiêu) và `qtype` (judge, mcq, matching, gap, order, arrange…: chỉ bài có câu loại đó). `skill:"writing"` được nhận với HSK cho `w_component/w_pinyin/w_arrange`; `w_sentence`… → 400. `mode` adaptive/mixed/drill như cũ; hết bài → 409. Item trả kèm `prompt_pinyin`, `options_pinyin`, `passages[].pinyin`, `audio_script[].pinyin` để FE bật/tắt |
| `POST /api/practice/{id}/submit` | Chấm: judge (对/错, √/×, ✓/✗, T/F, đúng/sai), order (`B A C`, `b,a,c`, toàn độ), arrange (nhiều thứ tự chấp nhận, bỏ khoảng trắng/dấu câu), gap chữ Hán qua `normalize_zh` (bỏ dấu câu/khoảng trắng, phồn→giản, toàn độ), gap pinyin qua `grade_pinyin` (dấu/số/ü/v; thiếu thanh = sai). `feedback[]` thêm `zh` (null khi đúng hoặc không phải zh): `{kind:"chars",accuracy,first_mismatch,diff:[{expected,actual,category}]}` với category correct/homophone/tone_only/substitution/missing/extra, hoặc `{kind:"pinyin",grade:ok\|wrong_tone\|wrong,positions?,missing_tone?}`; thêm `answer_text`, `answer_pinyin` (câu chọn A–F); kết quả thêm `reading_unit` (`char`/`word`, `reading_wpm` của HSK là chữ/phút) |
| Elo/mastery HSK | Bảng `mastery` giữ `exam='hsk'`, `skill_tag` ghi dạng `{tag}@h{cấp}` (cấp 7–9 → `h7`), nên Elo tách riêng từng cấp và không lẫn tiếng Anh; chọn bài adaptive đọc đúng khóa này. `answers.skill_tag` vẫn là tag gốc. Báo cáo/lộ trình nhóm theo `section` nên không đổi, riêng `weak[].skill_tag` hiển thị hậu tố `@hN` |
| `POST /api/dictation` (bài HSK) | Chấm theo ký tự (LCS sau `normalize_zh`, dấu câu/khoảng trắng/phồn thể không trừ điểm). Trả `{lang:"zh",accuracy,diff:[{expected,actual,category}],expected,pinyin,chars,traditional_typed,note_vi}`; category như trên (homophone, tone_only, substitution, missing, extra, correct). Tiếng Anh giữ định dạng cũ |
| `GET /api/study?exam=hsk&skill=…[&hsk_level=n]` | `hsk_level` lọc bài ≤ cấp; `POST /api/study/{id}/finish` thêm `unit` (`char`/`word`) và `cpm` (chữ/phút; `words` của HSK là số chữ Hán + từ Latin) |
| `GET /api/zh/lookup` | Không đổi hợp đồng (đã đủ cho popup tra từ ở đọc hiểu) |

Hợp đồng API của Đợt 4A (thi thử/chẩn đoán HSK; tiếng Anh không đổi):

| Endpoint | Thay đổi |
|---|---|
| `POST /api/tests {exam:"hsk", skill, mode}` | Cấp = `hsk_level(target)` của hồ sơ (7–9 → đề 7–9). `skill`: `general` (Nghe+Đọc+Viết theo cấp), `listening`, `reading`, `writing` (HSK1 → 400), `speaking` = thi thử HSKK, chỉ `mode:"full"`, chỉ mục tiêu 3–6 (khác → 400). `full` ghép đúng blueprint, thiếu câu/chưa khóa cấp → 409 `{error}` nêu bộ đề và phần thiếu. `mini`: bài đúng cấp, 1200 s (một kỹ năng) / 2400 s (general, chỉ Nghe+Đọc). `diagnostic` (1800 s): Nghe+Đọc+Viết khách quan đúng cấp, cấp có Viết tự luận thêm 1 task chưa xem mẫu |
| Phản hồi `start`/`GET /api/tests/{id}` (HSK) | Thêm `hsk_level`, `paper` `{hsk_level, kind:"hsk"\|"hskk", parts:[{skill,no,label_vi,sections,qtypes,count,task,ids,substituted}], max_score, pass_score}` (mini/diagnostic: `parts:[]`), `tasks:[task_public + submission_id]` (không có samples). `items` theo thứ tự phần in trên đề. `section_windows` liên tiếp theo cấp: HSK1 15'+20', HSK2 20'+25'+10', HSK3 28'+30'+20' (Nghe gồm thời gian chép phiếu); HSKK một cửa sổ `speaking` 15'/20'/23'/23' |
| `POST /api/submissions` thêm `attempt_id` | Bài Viết/Nói của lượt thi: lượt phải của user, chưa nộp, task thuộc lượt, cửa sổ kỹ năng đang mở (409), mỗi task một bài (409; `client_id` replay như cũ). Không kèm `diagnostic`/`parent_id` (400). Phản hồi thêm `attempt_id`; `samples`/`references` rỗng tới khi nộp đề (cả `GET /api/submissions/{id}`); không ghi `activity`/`model_views` riêng |
| Khóa khi đang thi | `locked_items` gồm cả `tasks_json`: luyện item, `GET /api/tasks/{id}/model`, nộp task ngoài lượt thi → 409 |
| `POST /api/tests/{id}/submit` (HSK) | `scores.{listening,reading,writing,speaking}` `{correct,total,task_points,score:{value 0–100}}`: mỗi task tính 1 câu = `point_estimate/100`, task không nộp = 0. `score`: general `{value, max (200/300), pass (120/180), passed (null nếu thiếu phần), missing, scale}`; HSKK `{value 0–100, max:100, pass:60, passed}`; một kỹ năng = điểm phần. Thêm `parts:[{skill,no,label_vi,substituted,correct,total,score}]`, `tasks:[{task_id,section,skill,submission_id,point_estimate,submitted}]`, `hsk_level`. Mastery ghi `{tag}@hN`. Sau khi nộp, task của lượt vào `model_views` |
| Chẩn đoán HSK | `est_listening/reading/writing` = điểm phần 0–100 (lượt thi), bài nộp `diagnostic:true` ghi `point_estimate` (0–100) vào `est_writing`/`est_speaking`. `diagnostic_done` của HSK chỉ cần Nghe+Đọc (+Viết nếu cấp có Viết); HSKK không chặn |
| `GET /api/reports/summary` | `mock_timeline[]` của HSK thêm `writing`, `speaking`, `passed`, `hsk_level`, `max` |
| DB (migration 015) | `submissions.attempt_id` (FK, `ON DELETE SET NULL`, UNIQUE cùng `task_id` khi khác NULL), `attempts.tasks_json` (mặc định `'[]'`), `attempts.paper_json` |

### 1.3 Thống kê: tách hay gộp

| Chỉ số | Tách/gộp | Nguồn dữ liệu |
|---|---|---|
| Ước tính điểm, độ chính xác, sổ lỗi, mastery, bài nộp, báo cáo tuần, lộ trình | Tách theo kỳ thi | Cột `exam` đã có |
| Từ vựng/flashcard, ngữ pháp, bảng xếp hạng | Tách theo ngôn ngữ | Cột `lang` mới |
| Thời gian học, streak, mục tiêu phút/ngày | Gộp, kèm tỷ lệ theo ngôn ngữ | `study_time` giữ nguyên; bảng mới `study_time_lang`, heartbeat ghi theo kỳ thi đang dùng |
| Thanh điệu, chính tả chữ Hán | Chỉ có ở tiếng Trung | `zh_tone_log`, `dictation_logs` |

### 1.4 Tái sử dụng module

| Module | Dùng cho tiếng Trung | Phần cần sửa |
|---|---|---|
| courses.rs (FSRS-6) | Từ HSK: phiên học/ôn, sổ tay, xếp hạng | Lọc theo `lang`; thêm dạng câu `zh2vi`/`vi2zh`/`listen`/`tone`/`pinyin`; chấm qua `zh::pinyin`/`zh::text` |
| learning.rs | Thẻ SM-2 tự thêm (exam='hsk'), chính tả, đọc/nghe mở rộng, dashboard | Diff theo ký tự; tốc độ tính chữ/phút; `/api/plan` cũ trả 400 với hsk (thay bằng roadmap) |
| api.rs practice/catalog | Luyện Nghe/Đọc/Viết khách quan | Cho phép skill writing với hsk; lọc `hsk_level` ≤ cấp mục tiêu |
| production.rs + ai.rs | Viết/Nói/Dịch | Thêm `zh::grade`; rubric HSK thang 0–100 |
| tests_api.rs | Thi thử/chẩn đoán | Chọn câu theo blueprint HSK; nối tiếp bài Viết/Nói |
| roadmap.rs | Lộ trình, lịch, ICS | Kỹ năng chính theo cấp; hạn mức từ mới/ngày; luyện thanh ở giai đoạn Nền tảng |
| reports.rs + scoring.rs | Thống kê | Thang 0–100 mỗi phần, tổng /300 (HSK1 /200), HSKK tính riêng; độ phủ từ theo cấp |
| grammar.rs | Game ngữ pháp HSK | `Topic` thêm `lang`/`hsk`; chuẩn hóa đáp án tiếng Trung |
| speech.rs | TTS | Chọn engine theo `lang` |
| reading.rs, youtube.rs, topics.rs | v1 chỉ có tiếng Anh | Ẩn khi đang học tiếng Trung (Đợt 5 mới mở rộng) |

### 1.5 Migration (đánh số 014 trở lên)

- **014_multilang (Đợt 0):**
  - Tạo `exam_profiles` (PK user_id+exam, có thêm `est_json` để lưu điểm dịch, HSKK…) và chép toàn bộ `profiles` sang.
  - Thêm `users.active_exam`, gán bằng exam hiện tại của từng người. Sau đó DROP bảng `profiles` và tạo VIEW `profiles` lấy hồ sơ đang dùng.
  - Thêm `lang TEXT NOT NULL DEFAULT 'en'` cho `course_cards`, `course_reviews`, `grammar_sessions`.
  - Tạo bảng `study_time_lang(user_id, day, lang, seconds)` và `zh_tone_log(user_id, created_at, word_id, expected, answered, mode, correct)`.
- **015_mock_links (Đợt 4):** thêm `submissions.attempt_id`, để bài Viết/Nói gắn được vào một lượt thi thử; thêm `attempts.tasks_json`, `attempts.paper_json` (đã làm ở Đợt 4A).
- Quy tắc:
  - Mỗi đợt chỉ một agent được tạo file migration.
  - Sao lưu DB trước khi chạy, theo cách đã làm trong `local/exam_english-before-0xx-*.db`. Sau khi nâng cấp, `Db::init` sẽ từ chối binary cũ, nên muốn quay lại chỉ có cách khôi phục bản sao lưu.

### 1.6 Điểm nóng phải sửa ở Đợt 0 (compiler không báo)

- **Nhánh nhị phân `toeic` / else-IELTS** (~41 chỗ): src/reports.rs 7, src/roadmap.rs 8, src/learning.rs 4, src/tests_api.rs 3, src/ai.rs 1, src/production.rs 1, static/app.js 14, static/reports.js 1, static/roadmap.js 2.
  - Đổi sang `match` đầy đủ nhánh. Ví dụ `src/tests_api.rs:233-244` hiện rơi vào `_ => 3600`.
- **Mã giả `exam='foundation'`.** Các query đang dùng `exam IN (?, 'foundation')` (src/reports.rs:309,721; src/roadmap.rs:659,1139; src/learning.rs:193,567; src/api.rs:576,677; src/production.rs:541).
  - Phải tách theo ngôn ngữ: `foundation` cho tiếng Anh, `foundation_zh` cho tiếng Trung. Không thì sổ lỗi tiếng Trung sẽ lẫn bài tiếng Anh.
- **`ExamScope::Both` đang khớp mọi kỳ thi** (src/content/model.rs:36-43). Cần đổi để `Both` chỉ nghĩa là TOEIC+IELTS, và thêm `ExamScope::Hsk`.
- **Luật `w_picture` cần đúng 2 keywords không xét kỳ thi** (src/content/mod.rs:295).
  - Gắn luật này với exam. Mã section HSK không dùng lại mã của TOEIC/IELTS.
- **Duyệt toàn bộ `course_words` không lọc ngôn ngữ** (src/courses.rs:231,295,782). Phải lọc theo `lang`, nếu không test `tests/courses.integration.cjs:68` (đang mong 27 course) sẽ vỡ.
- **Đếm theo khoảng trắng.** Tiếng Trung phải đếm chữ Hán. Các chỗ cần sửa:
  - src/learning.rs:246 (`tokens`/`word_diff`)
  - src/production.rs:183 (`grade`)
  - static/app.js:448, 719, 1459
- **`fold_search` không bỏ dấu ngang/dấu móc của pinyin** như ā, ǎ, ǚ (src/topics.rs:115). Cần thêm `zh::pinyin::fold`.
- **Phần đọc/nhận giọng đang cố định tiếng Anh:**
  - `"language":"en"` (src/speech.rs:274)
  - `speechChunks` tách câu theo ". " (static/app.js:637)
  - `recognition.lang='en-US'` (static/app.js:1003)
- **Cache API của service worker** (static/sw.js:9). Các endpoint có dữ liệu phụ thuộc ngôn ngữ phải luôn gửi `?exam=`. Nếu không, khi offline sau lúc chuyển ngôn ngữ sẽ đọc nhầm cache của ngôn ngữ kia.
- **Test đang ghi thẳng vào `profiles`** (src/regression.rs:33,291; test trong reports.rs/roadmap.rs). Cần thêm helper test ghi vào `exam_profiles` và đặt `active_exam`.

## 2. Mô hình dữ liệu nội dung và validator

### 2.1 Từ vựng: thêm khối `zh` vào `CourseWord` và `lang` vào `Course`

| Trường | Ví dụ | Bắt buộc | Nguồn | Luật validator |
|---|---|---|---|---|
| `id` | `zh:爱好:ai4hao4`; thêm `#2` khi cùng chữ, cùng âm, khác nghĩa (ví dụ 会) | ✓ | Sinh tự động | Duy nhất, đúng mẫu |
| `term` | `爱好` (giản thể) | ✓ | Danh sách HSK | Chữ Hán; cho phép chữ/số Latin (AA制, T恤) |
| `zh.pinyin` | `àihào` (dấu thanh, dạng trích dẫn) | ✓ | Danh sách HSK, đối chiếu CEDICT | Âm tiết hợp lệ; số âm tiết bằng số chữ Hán (có xử lý 儿 hóa). Pinyin dạng số sinh lúc nạp |
| `zh.hanviet` | `ái hảo` | ✓ với HSK1–6 | Bảng chữ (mục 5) | Số âm bằng số chữ Hán; âm nằm ngoài cách đọc của chữ thì cảnh báo |
| `zh.trad` | `愛好` | Khi khác giản thể | CC-CEDICT | Cùng độ dài |
| `zh.hsk` / `zh.hsk2021` | 1–6, 7 = nhóm 7–9 | `hsk` bắt buộc | Đại cương 2025 / GF0025-2021 | Trong khoảng 1–7 |
| `zh.pos` | `["n","v"]` | ✓ với HSK1–6 | Tự soạn | Thuộc tập n, v, adj, adv, pron, num, mw, prep, conj, part, interj, onom, aux, phrase, idiom |
| `meaning_vi` | `sở thích; yêu thích` | ✓ | Tự soạn | Không rỗng |
| `zh.examples` | `[{zh, pinyin, vi}]` | Ít nhất 1 với HSK1–4 | Tự soạn | Câu phải chứa từ; pinyin khớp số chữ |
| `zh.measure`, `zh.hv_trap` + `note_vi` | 本; bẫy Hán Việt (新闻 "tân văn" = tin tức, 爱人 = vợ/chồng) | – | Tự soạn | – |
| `zh.status` | `draft` / `reviewed` | ✓ | – | `validate` in số từ draft (không tính là cảnh báo); UI gắn nhãn "chưa rà soát" |

- Mỗi cấp HSK là một course.
- Mỗi lesson gồm 10–20 từ. HSK1–3 nhóm theo chủ đề, soạn tay; từ HSK4 trở lên chia tự động.
- Phồn thể chỉ hiển thị phụ và được chấp nhận khi chấm. Không soạn bài bằng phồn thể.

### 2.2 Bảng chữ `zh_chars` (`content/zh/hanzi/chars.json`, khóa nạp mới)

| Trường | Nội dung |
|---|---|
| `char` | Một chữ Hán |
| `strokes` | Số nét, lấy từ Unihan `kTotalStrokes` |
| `radical`, `radical_vi` | Số bộ Khang Hy 1–214 (Unihan `kRSUnicode`) và tên tiếng Việt (bảng 214 dòng, tự soạn) |
| `readings` | Danh sách `[{pinyin, hanviet}]`; chữ đa âm ghép tay, khoảng 150 chữ |
| `trad` | Biến thể phồn thể |
| `hsk_read` / `hsk_write` | Cấp nhận diện và cấp viết, nếu có |
| `status` | `draft` / `reviewed` |

Thứ tự nét chưa làm ở v1, xem mục 8.

### 2.3 Item/Task mở rộng (chỉ khi `exam:"hsk"`)

- **Quy ước pinyin.** Không ghi biến điệu 3-3 (nǐ hǎo, wǒ xiǎng); có ghi biến điệu 一/不 (bú qù, yí gè, yì tiān); thanh nhẹ không dấu (xuésheng); 儿化 viết `r`; 中国/汉语 viết hoa. `tests/zh-data.test.cjs` chặn tái phạm.
- **Cấp và độ khó.**
  - `hsk_level` 1–9 là bắt buộc.
  - `level` 1–5 vẫn là độ khó cho Elo. Dải nên dùng: HSK1 → 1; 2 → 1–2; 3 → 2–3; 4 → 3; 5 → 3–4; 6 → 4; 7–9 → 5.
- **Trường pinyin:** `Passage.pinyin`, `AudioLine.pinyin`, `Question.prompt_pinyin`, `Question.options_pinyin`, `Task.prompt_pinyin`.
  - Bắt buộc ở HSK1–2, nên có ở HSK3.
  - Script sinh bản nháp, người rà các chữ đa âm.
- **Âm thanh:** `AudioLine.voice = "zh-CN"`; bài có từ 2 người nói trở lên thì bắt buộc ghi `gender`.
- **QType mới:**
  - `judge`: đáp án 对/错.
  - `order`: sắp xếp câu, đáp án dạng `"BAC"`.
  - `arrange`: xếp từ thành câu; `options` là các mảnh, `answer` liệt kê mọi câu chấp nhận được.
- **Task thêm trường:** `min_chars`, `source_text` (đoạn tiếng Việt cần dịch), `references` (bản dịch tham khảo), `required_terms`. Trường `keywords` dùng cho "từ cho sẵn".
- **Trạng thái:** `status` draft/reviewed cho mọi Item/Task tiếng Trung.

### 2.4 Section HSK theo dạng câu (cấp nằm trong blueprint)

Mỗi dòng ghi: mã · tên hiển thị · loại · cấp dự kiến.

| Nhóm | Các section |
|---|---|
| Nghe (item) | `l_judge` Đúng/sai · judge · 1–3<br>`l_picture` Chọn tranh · mcq/matching · 1–3<br>`l_dialog` Hội thoại ngắn · mcq · 1–6<br>`l_long` Hội thoại/bài nói dài · mcq · 3–9<br>`l_entry` Điền/trả lời ngắn · gap · 7–9 |
| Đọc (item) | `r_picture` Câu với tranh · 1–2<br>`r_match` Ghép câu · 1–3<br>`r_gap` Chọn từ điền trống · matching · 1–4<br>`r_sentence` Chọn câu điền vào đoạn · 4–6<br>`r_order` Sắp xếp câu/đoạn · order · 5–9 ❓<br>`r_passage` Đọc hiểu · mcq · 1–9<br>`r_short` Trả lời ngắn ≤10 chữ · gap · 7–9 |
| Viết khách quan (item, skill writing) | `w_component` Chọn bộ phận chữ · 2<br>`w_pinyin` Nhìn pinyin viết chữ · gap · 2–3<br>`w_arrange` Xếp từ thành câu · arrange · 4 ❓ |
| Viết tự luận (task) | `w_sentence` Đặt câu theo tranh với từ cho sẵn · 3<br>`w_short` Đoạn ngắn theo yêu cầu · 4<br>`w_pic_story` Đoạn văn theo tranh · 5<br>`w_essay` Bài luận chủ đề · 5–6<br>`w_practical` Văn bản ứng dụng · 6<br>`w_chart` Mô tả biểu đồ ≥200 chữ · 7–9<br>`w_topic` Bài viết chủ đề ≥600 chữ · 7–9<br>`t_written` Dịch viết Việt→Trung · 7–9, dùng luyện ở mọi cấp |
| Nói (task) | `s_repeat` Nghe nhắc lại · 3<br>`s_picture` Miêu tả tranh · 3–6<br>`s_answer` Trả lời câu hỏi · 3–6<br>`s_retell` Nghe rồi kể lại · 4–6<br>`s_explain` Trình bày tình huống · 7–9<br>`s_respond` Nghe rồi trả lời · 7–9<br>`s_view` Nêu quan điểm · 7–9 (không dùng `s_opinion` vì trùng mã TOEIC)<br>`t_oral` Dịch nói Việt→Trung · 7–9 |

- **Một section, nhiều phần của đề (Đợt 4A):** đề full phân biệt phần bằng section + loại câu hỏi, không cần trường mới: "chọn 1 trong 3" (tranh/câu) là `mcq`; ghép với ngân hàng A–F chung (tranh, câu đáp, ô từ) là `matching`, soạn thành một item 5 câu. Ví dụ HSK1 Nghe 1 = `l_picture` + `mcq`, Nghe 3 = `l_picture` + `matching`; HSK2 Nghe 1/2 tương tự; HSK3 Nghe 1 = `l_picture` + `matching`. Trường tùy chọn `paper_part` (1–4, chỉ item HSK) ghim item vào đúng phần khi hai phần trùng cả section lẫn loại câu: HSK1 Nghe 2 (nghe câu hỏi, chọn câu đáp) và Nghe 4 (nghe câu + câu hỏi) cùng `l_dialog` + `mcq` → nên ghi `paper_part: 2` hoặc `4`; không ghi thì backend coi hai dạng như nhau. Bảng dạng của từng phần ở mục 2.5 và `src/zh/blueprint.rs`.
- **skill_tag mới:** zh_tone, zh_measure_word, zh_particle, zh_word_order, zh_complement, zh_ba_bei, zh_char_form, zh_synonym, zh_idiom, zh_numbers_time. Các tag chung như main_idea, detail, inference… dùng lại.
- **Kỹ năng Dịch** không thêm `Skill` mới: báo cáo gom các section `t_*` thành "translation".
- **Ngôn ngữ nguồn của bài dịch:** đề 7–9 thật dịch từ ngoại ngữ sang tiếng Trung, ngôn ngữ nguồn tùy điểm thi ◐. App dùng Việt→Trung theo yêu cầu của người dùng.

### 2.5 Cấu trúc đề HSK 3.0

| Cấp | Nghe: số câu (phần), phút | Đọc | Viết | Tổng | Điểm tối đa / đạt | Nói (HSKK, đăng ký kèm từ cấp 3) |
|---|---|---|---|---|---|---|
| 1 | 20 (5+5+5+5), ~12+3 ✅ | 20 (5+5+5+5), 20 ✅ | – | 40 câu, 35' ✅ | 200 / 120 ✅ | – |
| 2 | 25 (5+10+10), ~17+3 ✅ | 25 (5+5+10+5), 25 ✅ | 10 (5+5), 10 ✅ | 60 câu, 55' ✅ | 300 / 180 ✅ | – |
| 3 | 30 (10+10+10), ~23+5 ✅ | 30 (10+10+10), 30 ✅ | 10 (5+5), 20 ✅ | 70 câu, 78' ✅ | 300 / 180 ✅ | 15 việc (8 nhắc lại 10" + 5 tả tranh 15" + 2 trả lời: chuẩn bị 3', nói 1,5'), ~15' gồm 6' chuẩn bị, đạt 60/100 ✅ |
| 4 | 32 (14+18), ~20+5 ✅ | 32 (10+15+7), 30 ✅ | 6 (5+1), 25 ✅ | 70 câu, 80' ✅ | 300 / 180 ✅ | 5 việc (2 nghe kể lại 40" + 1 tả tranh: chuẩn bị 3', nói 2' + 2 trả lời: chuẩn bị 3,5', nói 2'), ~20' gồm 10' chuẩn bị ✅ |
| 5 | 35 (19+16), ~25+5 | 35 (10+10+15), 35 | 2 (1+1), 40 | 72 câu, 105' ✅ | 300 / 180 ❓ | Như cấp 4 nhưng kể lại 1,5'/câu, trả lời nói 2,5', ~23' ✅ |
| 6 | 40 (8+20+12), ~30+5 | 40 (10+10+20), 40 | 2 (1+1), 45 | 82 câu, 120' ✅ | 300 / 180 ❓ | Như cấp 5, ~23' ✅ |
| 7–9 | 40, ~33' | 40, 50' (21 chọn + 5 sắp xếp + 14 trả lời ngắn ≤10 chữ) | 2, 55' (biểu đồ ≥200 chữ/15' + chủ đề ≥600 chữ/40'); Dịch 4, ~42' (2 viết + 2 nói) | 91 câu, ~200' ◐ (một đề, thi trên máy) | Không có đậu/trượt. Mỗi phần 0–100, ra kết quả "dưới 7/7/8/9" theo IRT; không công bố bảng quy đổi | Nói 5 việc, ~20' (1 trình bày tình huống + 3 nghe rồi trả lời + 1 quan điểm) ◐ |

Ghi chú cho bảng:
- Thời lượng HSK1–6 lấy từ thông báo thi thử vòng 2 ✅. Các phần nhỏ của HSK1–3, 5, 6 là ◐. "+3"/"+5" là thời gian chép đáp án Nghe sang phiếu.
- Tài liệu cũ hơn ghi HSK 7–9 có 98 câu, ~210' (Đọc 47 câu/60'). Với nguồn 91 câu ở trên, đây là chỗ mâu thuẫn ❓.

Dạng câu từng phần (mặc định ❓ nếu không ghi khác):
- HSK2 Viết: chọn bộ phận chữ; viết chữ còn thiếu theo pinyin ✅.
- HSK3:
  - Nghe: ghép hội thoại với tranh, hỏi đáp về hội thoại/đoạn ngắn ✅.
  - Đọc: ghép câu, chọn từ điền trống, đọc hiểu ✅.
  - Viết: phần 1 nhìn pinyin viết chữ, phần 2 viết một câu theo tranh dùng từ cho sẵn ✅.
- HSK4: Đọc có dạng chọn câu điền vào đoạn. Viết phần 2 là đoạn ngắn theo yêu cầu; mức "≥80 chữ" ❓.
- HSK5: Viết gồm đoạn văn theo tranh và bài luận chủ đề. Về dạng sắp xếp câu/đoạn, một nguồn nói vẫn còn, một nguồn nói đã bỏ ❓.
- HSK6: Viết gồm văn bản ứng dụng (thông báo/thư) và bài luận chủ đề.
- Chưa rõ:
  - Mỗi bài nghe phát mấy lần.
  - HSK1–2 có in pinyin trên đề không.
  - Mỗi câu có mấy phương án.
  - Điểm của từng phần Viết.

Từ vựng:
- Đại cương 2025, cộng dồn: 300 / 500 / 1.000 / 2.000 / 3.600 / 5.400 / 11.000 ◐.
- Chữ nhận diện HSK1–3: 246 / 371 / 655 ❓.
- GF0025-2021, cộng dồn: 500 / 1.272 / 2.245 / 3.245 / 4.316 / 5.456 / 11.092 ✅.
- HSK 3.0 chính thức áp dụng toàn cầu từ 13/12/2026 ◐. Đề thi dùng đại cương 2025.

**Kết quả xác minh Đợt 4A (23/12/2026), đã khóa trong `src/zh/blueprint.rs`:**

Nguồn: đề mẫu chính thức HSK3.0.zip của CTI (bìa "注意" và đầu mỗi "第…部分" của HSK1–3 và HSK口语 3–6; chỉ đọc cấu trúc, không chép nội dung, bản tải nằm ở `local/hsk-sample/`, không commit); chinesetest.cn/HSK/1, /HSK/2, /HSK/3 (số câu từng phần, 200/120 và 300/180); chinesetest.cn/HSKK/1 (HSKK3 15 câu, 100 điểm, đạt 60); thông báo thi thử vòng 2 (thời lượng, HSK3–6 đăng ký kèm HSKK). Bản demo hsk3demo là ứng dụng JS, không đọc được qua fetch (chưa chạy thử trong trình duyệt). Đại cương PDF bị mã hóa, chưa mở.

| Cấp · phần | Dạng câu trên đề mẫu | Section app | Số câu |
|---|---|---|---|
| HSK1 Nghe 1 | Nghe, chọn 1 trong 3 tranh | `l_picture` | 5 |
| HSK1 Nghe 2 | Nghe câu hỏi, chọn câu đáp A/B/C | `l_dialog` | 5 |
| HSK1 Nghe 3 | Ghép hội thoại với tranh A–F | `l_picture` | 5 |
| HSK1 Nghe 4 | Nghe câu + câu hỏi, chọn A/B/C | `l_dialog` | 5 |
| HSK1 Đọc 1–4 | Ghép câu với tranh A–F · ghép hỏi–đáp A–F · chọn từ điền trống A–F · đọc câu, trả lời ★ A/B/C | `r_picture` · `r_match` · `r_gap` · `r_passage` | 5 mỗi phần |
| HSK2 Nghe 1–3 | Chọn 1 trong 3 tranh · ghép hội thoại với tranh A–F (2 nhóm) · hội thoại ngắn, chọn A/B/C | `l_picture` · `l_picture` · `l_dialog` | 5 · 10 · 10 |
| HSK2 Đọc 1–4 | Ghép câu với tranh · chọn từ điền trống A–F · ghép câu (2 nhóm) · đọc đoạn ngắn, ★ A/B/C | `r_picture` · `r_gap` · `r_match` · `r_passage` | 5 · 5 · 10 · 5 |
| HSK2 Viết 1–2 | Chọn bộ phận chữ A–F · nhìn pinyin viết chữ | `w_component` · `w_pinyin` | 5 · 5 |
| HSK3 Nghe 1–3 | Ghép hội thoại với tranh A–F (2 nhóm) · hội thoại ngắn + câu hỏi · đoạn nói/hội thoại dài hơn + câu hỏi (A/B/C) | `l_picture` · `l_dialog` · `l_long` | 10 · 10 · 10 |
| HSK3 Đọc 1–3 | Ghép câu A–F (2 nhóm) · chọn từ điền trống (5 câu đơn + 5 hội thoại) · đọc đoạn ngắn, ★ A/B/C | `r_match` · `r_gap` · `r_passage` | 10 · 10 · 10 |
| HSK3 Viết 1–2 | Nhìn pinyin viết chữ · đặt câu theo tranh với từ cho sẵn | `w_pinyin` (item) · `w_sentence` (task) | 5 · 5 |
| HSKK3 1–3 | Nghe nhắc lại · nhìn tranh nói · trả lời câu hỏi có chuẩn bị | `s_repeat` · `s_picture` · `s_answer` (có `prep_seconds`) | 8 · 5 · 2 |
| HSKK4–6 1–3 | Nghe kể lại · nhìn tranh nói · trả lời câu hỏi | `s_retell` · `s_picture` · `s_answer` | 2 · 1 · 2 |

- ✅ Không còn dạng đúng/sai (对错, √/×) ở HSK1–3: Nghe 1 của HSK1–2 là chọn 1 trong 3 tranh. Câu chọn có 3 phương án A/B/C; câu ghép có 6 lựa chọn A–F (một lựa chọn dùng cho ví dụ).
- ✅ HSK1–2 in pinyin trên chữ; HSK3 không in pinyin (trừ gợi ý pinyin ở Viết 1).
- ✅ Thời gian chép phiếu: HSK1–2 là 3', HSK3 là 5'; bìa đề ghi tổng "约40/60/83 分钟" là đã cộng 5' điền thông tin.
- ❓ Mỗi bài nghe phát mấy lần (đề giấy không ghi); trọng số điểm từng câu Viết (CTI không công bố). App tạm tính mỗi câu Viết tự luận như một câu, trị giá điểm ước tính/100.
- HSK4–9: blueprint mới có thời lượng/điểm; đề full từ chối ("chưa được đối chiếu") cho tới khi khóa từng phần.
- Loại câu từng phần (khóa trong blueprint): HSK1 Nghe mcq·mcq·matching·mcq, Đọc matching·matching·matching·mcq; HSK2 Nghe mcq·matching·mcq, Đọc matching·matching·matching·mcq, Viết mcq·gap; HSK3 Nghe matching·mcq·mcq, Đọc matching·matching·mcq, Viết 1 gap. Item chỉ vào một phần khi mọi câu đúng loại đó và `paper_part` (nếu có) trùng số phần.
- Đề full ghép từ **một** `test_id`, từng phần lấy nguyên bài có đúng section và loại câu, cộng đúng số câu; thiếu thì 409 kèm phần thiếu. Task không có `test_id` nên lấy theo `section` + `hsk_level`, ưu tiên đề chưa xem mẫu. HSKK chấp nhận dạng gần nhất khi thiếu đúng dạng (`s_picture` ← `s_answer`, `s_answer` có chuẩn bị ← `s_view` có chuẩn bị), đánh dấu `substituted`.

Việc bắt buộc trước khi khóa blueprint (Đợt 4), đã làm cho HSK1–3 và HSKK3–6 ở trên:
- Tải đề mẫu chính thức HSK3.0.zip và chạy thử bản demo.
- Mở đại cương PDF (bị mã hóa, 406 trang) bằng trình xem.
- Chỉ ghi số câu, dạng câu, thời gian, số lần nghe, có in pinyin hay không vào `src/zh/blueprint.rs`. Không chép nội dung đề.

### 2.6 Luật validator (`src/zh/validate.rs`, gọi từ `src/content/mod.rs`)

| Đối tượng | Lỗi (chặn nạp) | Cảnh báo |
|---|---|---|
| Item/Task hsk | `hsk_level` 1–9; section đúng danh sách và đúng kỹ năng; QType hợp với section; `judge` ∈ {对,错}; `order` là hoán vị của các nhãn; mỗi đáp án `arrange` là hoán vị đủ các mảnh | Không có chữ Hán; dấu câu nửa độ cạnh chữ Hán; `status: draft`; `level` ngoài dải gợi ý |
| Trường pinyin | Âm tiết hợp lệ; khớp số chữ Hán | Chữ đa âm chưa rà |
| AudioLine | `voice` bắt đầu bằng `zh` | Thiếu `gender` khi có ≥2 người nói |
| Từ vựng | Thiếu id/term/pinyin/hsk/meaning_vi/pos; trùng (term, pinyin) mà không có hậu tố `#n` | Hán Việt lệch bảng chữ; câu ví dụ không chứa từ; HSK1–4 thiếu ví dụ |
| Bảng chữ | Không phải đúng 1 chữ Hán; số nét ngoài 1–64; số bộ ngoài 1–214 | Chữ có trong nội dung HSK1–3 mà chưa có trong bảng |
| Độ khó văn bản | – | Hơn 10% từ (tách bằng max-match) vượt `hsk_level+1` |
| Vị trí file | – | Thực thể zh nằm ngoài `content/zh/`, hoặc ngược lại (so theo từng thành phần Path, tránh lệch `\` và `/`) |

## 3. Chấm điểm tiếng Trung

### 3.1 Chuẩn hóa (`src/zh/text.rs`, `src/zh/pinyin.rs`)

- **`normalize_zh`:**
  - Đổi ký tự toàn độ sang nửa độ (U+FF01–FF5E, U+3000).
  - Bỏ mọi khoảng trắng.
  - Bỏ dấu câu CJK và ASCII; dấu câu được giữ riêng để phản hồi.
  - Đổi phồn thể sang giản thể bằng bảng `src/zh/t2s.tsv` nhúng vào binary.
  - Đưa chữ Latin về chữ thường.
  - Chỉ áp dụng khi đáp án có chữ Hán, nên đáp án tiếng Anh không bị ảnh hưởng.
- **`normalize_answer` chung:** thêm bước gộp toàn độ (Ａ→A, ，→,), vì IME tiếng Trung hay bật chế độ toàn độ.
- **Đáp án judge:** chấp nhận 对/错, √/×, ✓/✗, T/F, đúng/sai. **Đáp án order:** chấp nhận "B A C", "b,a,c", "ＢＡＣ".
- **`normalize_pinyin`:**
  - Chấp nhận dấu thanh (kể cả dạng tổ hợp NFD), số 1–5 hoặc 0, v / u: / ü, khoảng trắng, dấu ' và -.
  - Tách âm tiết bằng bảng khoảng 410 âm tiết gốc.
  - Kết quả là một trong ba: đúng | đúng âm nhưng sai thanh (kèm vị trí) | sai.
  - Với 一, 不 và cặp thanh 3-3: chấp nhận cả dạng trích dẫn lẫn dạng biến điệu.

### 3.2 Bảng chấm

| Dạng | Chấm offline | AI (tùy chọn) |
|---|---|---|
| mcq / judge / matching / order | Đúng/sai | – |
| Gap chữ Hán (`w_pinyin`, `l_entry`, `r_short`) | Đúng/sai sau `normalize_zh`, chấp nhận nhiều đáp án. Phản hồi theo loại lỗi: đồng âm / cùng âm khác thanh / sai chữ | – |
| `arrange` | So với mọi thứ tự chấp nhận; chỉ ra vị trí lệch đầu tiên | – |
| Từ vựng gõ pinyin hoặc chữ | Tự nhận dạng: có chữ Hán thì so chữ, không có thì so pinyin. Pinyin thiếu dấu thanh tính là sai nhưng phản hồi riêng | – |
| Chính tả nghe | LCS theo ký tự, ra % chữ đúng. Loại lỗi: đồng âm, cùng âm khác thanh, phồn thể (chấp nhận), thiếu, thừa. Sai dấu câu không trừ điểm | – |
| Luyện thanh | Nghe → chọn thanh; gõ pinyin; nói → ASR. Ghi `zh_tone_log` để vẽ ma trận nhầm thanh | – |
| `w_sentence` (đặt câu với từ cho sẵn) | Điều kiện: có từ đã cho (sau t2s); đúng 1 câu; dài 6–40 chữ; kết thúc bằng 。？！; không có pinyin/Latin. Kèm tỷ lệ từ vượt cấp | Ngữ pháp, độ tự nhiên |
| Đoạn/bài luận (`w_short` … `w_topic`) | Số chữ Hán so với `min_chars`; số câu, độ dài câu; từ nối (因为/但是/虽然/而且/因此…); cấu trúc (把/被/比/是…的/越来越…); tỷ lệ từ theo cấp; độ phủ từ khóa đề; lỗi hình thức. Ra `point_estimate` 0–100 | 5 tiêu chí, mỗi tiêu chí 0–100 |
| Dịch Việt→Trung (`t_written`) | chrF (n-gram ký tự, n=1–3) so với bản tham khảo khớp nhất; độ phủ `required_terms`; tỷ lệ độ dài. Nhãn hiển thị: "độ gần bản tham khảo" | Chính xác / đầy đủ / trôi chảy / dùng từ |
| Nói qua ASR zh-CN | `s_repeat`: % chữ khớp theo LCS; nếu ASR ra chữ cùng âm khác thanh thì gợi ý kiểm tra thanh. Các dạng khác chấm như Viết, thay WPM bằng chữ/phút, đếm từ đệm 那个/嗯/就是 | Chỉ dựa trên văn bản, không chấm phát âm |

**Điểm phần và điểm tổng:**
- Điểm mỗi phần = 100 × đúng/tổng. Đây là ước tính; CTI dùng thang chuẩn hóa.
- Tổng = Nghe + Đọc (+ Viết) trên thang 300, đạt 180. HSK1 trên thang 200, đạt 120.
- HSKK tính riêng, 0–100, đạt 60. HSK 7–9 chỉ hiện 5 điểm phần và một "mức ước tính".

**AI (`src/ai.rs`):** system prompt riêng cho hsk, thang 0–100. Hiện `validate_result` chặn mọi giá trị > 9 (src/ai.rs:140-157), nên phải chuyển sang kiểm theo exam.

## 4. TTS, ASR, phông chữ, nhập liệu

| Hạng mục | Thiết kế | Dự phòng / ghi chú |
|---|---|---|
| TTS trên máy | Qwen3-TTS 12Hz 1.7B CustomVoice GGUF (`D:\SuperData\Models\native_tts\Qwen3TTS\`, 2,8 GB), family `qwen3_tts`, cùng `audiocpp_server`. Giọng phổ thông: nữ `vivian`, `serena`; nam `uncle_fu`. Không dùng mặc định `dylan` (giọng Bắc Kinh) và `eric` (Tứ Xuyên), theo model card; cần nghe thử để xác nhận | Đặt `max_loaded_models` = 2 để xen EN/ZH không phải nạp lại. CPU chậm, nên tạo trước cả bài rồi cache; có sẵn runtime Vulkan. CosyVoice3 cần audio giọng mẫu. Breeze dùng giấy phép phi thương mại nên loại |
| speech.rs | Thêm `lang`; danh sách giọng theo `lang`; khóa cache gồm engine + lang; status theo từng ngôn ngữ | – |
| Giọng theo người nói | `zh.js` gán mỗi speaker/gender một giọng riêng trong bài, giống `voiceFor` hiện có (static/app.js:653) | Trình duyệt: chọn các giọng zh-CN khác nhau theo tên (Xiaoxiao, Yunxi…); nếu chỉ có một giọng thì đổi pitch |
| Giọng trình duyệt | Lọc giọng `zh-CN` / `cmn-Hans`; loại `zh-HK` (tiếng Quảng Đông); `zh-TW` chỉ dùng khi không còn giọng nào khác | Không có giọng: hiện transcript, hướng dẫn cài giọng (Windows: Settings → Time & Language → Speech) hoặc dùng Edge; chặn chế độ thi có giờ, như static/app.js:1307 |
| Chia câu, tốc độ | Tách theo 。！？；，, mỗi đoạn ≤100 chữ. Tốc độ: HSK1–2 0,85; HSK3–6 0,95; HSK7–9 1,0 ❓ (đối chiếu audio đề mẫu) | – |
| ASR | Web Speech `zh-CN` trên Chrome/Edge. Cần mạng và audio được gửi cho nhà cung cấp; phải ghi rõ cho người học | Firefox không hỗ trợ: cho gõ transcript. ASR chạy trên máy (spec `qwen3_asr`/`sense_asr` đã có trong audiocpp) để Đợt 5 |
| Phông chữ | Không thêm phông ngoài. CSS `:lang(zh)` ưu tiên PingFang SC, Microsoft YaHei, Noto Sans CJK SC, Source Han Sans SC. Mọi chữ Trung gắn `lang="zh-CN"` để tránh glyph kiểu Nhật trên Windows. Dùng `<ruby>` cho pinyin; `letter-spacing: 0` | Máy thiếu phông CJK sẽ hiện ô vuông; ghi trong bài hướng dẫn |
| Nhập liệu | Dùng bộ gõ pinyin của hệ điều hành (Microsoft Pinyin, Gboard, iOS) kèm bài hướng dẫn cài. Bỏ qua Enter khi `isComposing` hoặc keyCode 229 (Safari). Thấy người học gõ Latin vào ô chữ Hán thì gợi ý bật IME. Ô pinyin có trợ giúp đổi `ma3` thành `mǎ` | Không tự làm IME trong app |

## 5. Pipeline dữ liệu mở

| Nguồn | Dùng cho | Giấy phép | Lưu ý |
|---|---|---|---|
| harukicoder/hsk30: bảng trích từ PDF đại cương 2025 | Cấp HSK theo đề hiện hành (`zh.hsk`) | MIT cho mã và bảng dẫn xuất | Bản gốc của CTI/CLEC không có giấy phép mở; cần người dùng chấp nhận |
| ivankra/hsk30 `hsk30-expanded.csv` hoặc elkmovie/hsk30 (GF0025-2021) | `zh.hsk2021`, pinyin của danh sách, phồn thể | MIT (© Pleco, bản OCR) | Cùng lưu ý về bản gốc |
| CC-CEDICT (MDBG) | Pinyin câu ví dụ, phồn thể, đối chiếu | CC BY-SA 4.0: file nào chứa dữ liệu này phải giữ CC BY-SA và ghi công | Trang MDBG cấm tải bằng script, nên tải bằng tay |
| Unihan (unicode.org `Unihan.zip`) | `kMandarin`, `kHanyuPinyin`, `kVietnamese` (ứng viên Hán Việt), `kTotalStrokes`, `kRSUnicode`, biến thể phồn/giản (dựng bảng t2s) | Unicode License v3, phải giữ thông báo | `kVietnamese` lẫn cả âm Nôm nên phải rà |
| Tự soạn | Nghĩa Việt, ví dụ, từ loại, ghép Hán Việt cho chữ đa âm, tên 214 bộ thủ, toàn bộ bài thi | Của dự án | Chuyển `draft` → `reviewed` |

Các bước (chỉ dùng stdlib Node: `fs`, `zlib`, `crypto`):
1. **Tải nguồn bằng tay** vào `local/zh-sources/` (thư mục đã gitignore).
2. **`scripts/zh/extract_sources.cjs`:**
   - Kiểm SHA-256 theo `scripts/zh/sources.json` (gồm url, phiên bản/ngày, sha256, giấy phép).
   - Trích tập con cần dùng, đã ghim, vào `scripts/zh/data/*.tsv` và commit, để `--check` chạy được khi offline.
3. **Soạn ở `scripts/zh/authoring/*.cjs`:** nghĩa, ví dụ, từ loại, cách nhóm bài, Hán Việt của chữ đa âm, tên bộ thủ.
4. **`scripts/zh/build_lexicon.cjs [--check]`:**
   - Sinh `content/zh/vocab/hsk{1..6,7-9}.json`, `content/zh/hanzi/chars.json`, `src/zh/t2s.tsv`.
   - JSON xuất ổn định giống `scripts/topics_content.cjs:144`.
5. **`scripts/zh/annotate.cjs [--check]`:** điền và kiểm pinyin cho item/task tiếng Trung, liệt kê chữ đa âm cần rà, xuất hồ sơ cấp từ của từng bài.
6. **Kiểm tra cuối:** chạy `cargo run -q -- validate`; `tests/zh-data.test.cjs` chạy lại bước 4–5 với `--check`.

Sinh Hán Việt:
- Chữ chỉ có một cách đọc: lấy `kVietnamese` đã rà.
- Chữ đa âm: tra bảng (chữ, pinyin) → Hán Việt. Ví dụ: 长 cháng → trường, zhǎng → trưởng; 行 xíng → hành, háng → hàng; 乐 lè → lạc, yuè → nhạc.
- Hán Việt của từ ghép theo pinyin của từ đó; ngoại lệ ghi đè theo từng từ.

Ghi công (attribution):
- Khóa `source` ở đầu mỗi JSON sinh ra (loader đã bỏ qua khóa lạ).
- Header trong từng file `.tsv`.
- `content/zh/resources.json`: hiện trên trang "Tài liệu web" qua trường `license_note_vi`.
- Mục "Nguồn dữ liệu tiếng Trung" trong README.md.

## 6. UI

- **Bộ chọn ngôn ngữ:**
  - Màn rộng: nhóm nút "EN · TOEIC 750 | 中 · HSK 3" trên thanh trên cùng.
  - Màn ≤480px: một nút gọn mở menu.
  - Có mục "+ Thêm ngôn ngữ", mở form mục tiêu với HSK chọn sẵn.
  - Sau khi chuyển: tải lại hồ sơ, đặt `body.dataset.lang`; trang hiện tại không có ở ngôn ngữ mới thì về Tổng quan.

| Màn hình | Khi học tiếng Trung |
|---|---|
| Tổng quan, Lộ trình, Báo cáo | Theo kỳ thi HSK: thang 0–100, độ phủ từ theo cấp, ma trận nhầm thanh |
| Mục tiêu | Thêm HSK; ô mục tiêu là danh sách chọn cấp 1–9; có ghi chú về HSKK và về đề 7–9 |
| Luyện tập, Thi thử, Sổ lỗi | Section HSK; câu judge/order/arrange; bật/tắt pinyin (ruby); đồng hồ đếm theo số chữ |
| Khóa từ vựng, Ôn flashcard | Thẻ chữ Hán cỡ lớn, pinyin, Hán Việt, phồn thể, ví dụ có ruby; luyện thanh |
| Từ vựng | Danh sách HSK theo cấp; tìm theo chữ, pinyin không dấu, Hán Việt hoặc nghĩa |
| Viết, Nói | Đếm chữ Hán; chặn Enter khi đang soạn IME; ASR zh-CN; màn dịch Việt→Trung |
| Đọc/nghe mở rộng | Bài đọc phân cấp; bấm vào từ để tra (`/api/zh/lookup`) |
| Tin tức & sách, YouTube, Chủ đề | Ẩn ở v1, hiện ghi chú "chỉ có tiếng Anh" |

- **Responsive:**
  - Thẻ chữ Hán `clamp(48px, 12vw, 96px)`.
  - Chừa line-height cho ruby.
  - Bảng từ chuyển thành thẻ trên màn hẹp.
  - Test Playwright ở các bề rộng 360, 768, 1280.
- **Phím tắt** (thêm vào hệ phím ở `static/platform.js`):
  - `g l`: chuyển ngôn ngữ.
  - Trong phiên từ vựng: `p` bật/tắt pinyin, `h` bật/tắt Hán Việt, `r` nghe lại.
  - Luyện thanh: `1–5` chọn thanh.
  - Bảng `?` chỉ hiện phím tiếng Trung khi đang học tiếng Trung.
  - Bộ xử lý phím toàn cục đã bỏ qua `isComposing` (static/platform.js:238); các handler Enter riêng phải bỏ qua thêm keyCode 229.

## 7. Kế hoạch triển khai

Quy tắc làm song song:
- **File riêng cho từng agent:** mỗi agent chỉ sửa những file ghi trong cột "Sở hữu".
- **Khung dựng sẵn ở Đợt 0:** tạo `src/zh/mod.rs` khai báo đủ các submodule, router rỗng, chữ ký hàm, cùng `static/zh.js` và các route include. Nhờ vậy các đợt sau không phải sửa `main.rs`, `api.rs` hay `index.html` cùng lúc.
- **Mỗi đợt chỉ một chủ cho các file chung:**
  - Migration: một agent mỗi đợt.
  - `static/app.js`: một agent mỗi đợt; `static/zh.js` đổi chủ theo đợt (0B → 1D → 3C).
  - `scripts/zh/**`: luôn thuộc agent pipeline.
- **Cổng chung của mọi đợt:** `cargo test`, `cargo run -q -- validate`, `node --test tests/*.cjs` đều xanh, test tiếng Anh giữ nguyên số liệu.

### Đợt 0: Nền tảng (chặn mọi đợt sau)

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| 0A Backend (deep-worker) | `src/content/{model,mod}.rs`<br>`src/db.rs`, `migrations/014_multilang.sql`<br>`src/api.rs`, `src/main.rs`<br>`src/zh/*` (khung)<br>Phần rà soát trong learning, production, reports, roadmap, scoring, tests_api, ai, topics, youtube, timer, courses (struct + lọc lang), grammar (struct)<br>`src/regression.rs`<br>`content/zh/sample/*` | Tạo được hồ sơ HSK và chuyển EN↔ZH mà không mất dữ liệu<br>DB phiên bản 13 có dữ liệu nâng cấp đúng<br>Sample zh qua validate<br>Mọi test cũ xanh | Rust: migration 13→14 giữ hồ sơ; chuyển hồ sơ; luật validator hsk; không còn chỗ ghi vào VIEW<br>`tests/zh-foundation.integration.cjs` | Chạy migration trên DB thật (phải backup); sót nhánh toeic/else; sót mã `foundation` |
| 0B Frontend vỏ (implementer) | `static/{app,platform,reports,roadmap}.js`<br>`static/{style.css,index.html,sw.js,zh.js}` | Có bộ chọn ngôn ngữ; form mục tiêu HSK; điều hướng ẩn các trang chỉ có tiếng Anh; 17 nhánh JS đã rà; endpoint gửi `?exam=`; `zh.js` có khung `speak`/ruby/IME | `tests/zh-shell.browser.cjs` (chuyển ngôn ngữ, ở 360px) | Lệch hợp đồng API với 0A, giải quyết bằng bảng ở mục 1.2 |

### Đợt 1: Từ vựng + SRS + lộ trình (các việc song song)

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| 1A Pipeline (implementer + người rà) | `scripts/zh/**`<br>`content/zh/{vocab,hanzi}/*`, `content/zh/resources.json`<br>`src/zh/t2s.tsv`<br>README.md (mục nguồn) | 1.000 từ HSK1–3 đủ trường; 500 từ HSK1–2 `reviewed`; bảng chữ HSK1–3 đã rà Hán Việt; `--check` xanh khi offline | `tests/zh-data.test.cjs` | Bản quyền danh sách; tốc độ rà; ShareAlike |
| 1B Lõi chữ/pinyin (implementer) | `src/zh/{pinyin,text}.rs` | Đổi dấu↔số; tách âm tiết; `normalize_zh`; t2s; diff theo ký tự; max-match; chrF | Unit test (biến điệu, ü, NFD, 儿 hóa) | Chữ đa âm |
| 1C Courses zh + thanh điệu (implementer) | `src/courses.rs`<br>`src/zh/{tones,vocab_api}.rs` | Học/ôn từ HSK bằng FSRS với 5 dạng câu; luyện thanh ghi `zh_tone_log`; `/api/zh/words` | `tests/zh-vocab.integration.cjs` + unit test | Lệch hợp đồng với 1E |
| 1D Giọng đọc zh (implementer) | `src/speech.rs`<br>`static/zh.js` (phần speech) | Có Qwen3-TTS: đọc theo từng speaker; không có: dùng giọng trình duyệt, cuối cùng hiện transcript | `tests/zh-speech.integration.cjs` (LOCAL_TTS=0 và stub) | CPU chậm, RAM ~3 GB, giấy phép model |
| 1E Frontend từ vựng (implementer) | `static/{app.js,style.css,platform.js}` | Thẻ chữ, ruby, Hán Việt; trang từ vựng HSK; luyện thanh; phím tắt; chặn Enter khi soạn IME | `tests/zh-vocab.browser.cjs` | `app.js` lớn, chỉ sửa đúng vùng cần |
| 1F Lộ trình/báo cáo (deep-worker) | `src/{roadmap,reports,scoring}.rs`<br>`static/{reports,roadmap}.js` | Lộ trình HSK: kỹ năng chính theo cấp, hạn mức từ mới/ngày; báo cáo thang 0–100, độ phủ từ, thời gian theo ngôn ngữ | `tests/zh-roadmap.integration.cjs` + unit test | Hai lộ trình cộng lại vượt quỹ thời gian/ngày: cảnh báo |

### Đợt 2: Nghe/Đọc

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| 2A Nội dung (mỗi cấp một agent) | `content/zh/hsk{1,2,3}/**`<br>`content/zh/extensive/**` | Mỗi cấp HSK1–3 đủ 2 bộ Nghe/Đọc (+ Viết khách quan cho HSK2–3); pinyin đã rà; 30 bài đọc mở rộng | `annotate --check`, validate | Chất lượng tự soạn; ảnh tranh (mục 8) |
| 2B Backend luyện tập (implementer) | `src/api.rs` (practice/catalog)<br>`src/content/model.rs` (`is_correct`)<br>`src/learning.rs` (chính tả, đọc mở rộng)<br>`src/zh/lookup.rs` | Luyện adaptive/drill HSK lọc theo cấp; chấm judge/order/arrange/gap; chính tả theo ký tự; tra từ | Unit test + `tests/zh-practice.integration.cjs` | Elo lẫn giữa các cấp |
| 2C Frontend luyện tập (implementer) | `static/{app.js,style.css}` | Giao diện các dạng câu mới; bật/tắt pinyin; chính tả; popup tra từ; đếm giờ theo chữ | `tests/zh-practice.browser.cjs` | Thao tác kéo trên di động: phải có cách làm bằng bàn phím/nút |

### Đợt 3: Viết/Nói/Dịch

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| 3A Chấm (implementer; phần ai.rs do deep-worker soát) | `src/zh/grade.rs`<br>`src/production.rs`, `src/ai.rs` | Có `grade_zh`, chrF, chấm `s_repeat`; prompt AI riêng cho hsk thang 0–100 | Unit test chrF/grade; test mock AI cho zh | Heuristic dễ hiểu nhầm thành điểm thật: hiện nhãn "ước tính" |
| 3B Nội dung task | `content/zh/tasks/**` | 10 đề `w_sentence` HSK3; 2 bộ HSKK cấp 3; 12 đề dịch Việt→Trung có bản tham khảo | validate | Bản tham khảo dịch quá ít |
| 3C Frontend (implementer) | `static/{app.js,zh.js}` | Bộ đếm chữ Hán; ASR zh-CN; luồng nhắc lại; màn dịch; hiển thị diff kèm gợi ý thanh | `tests/zh-production.browser.cjs` (stub ASR) | ASR cần mạng; Firefox không hỗ trợ |

### Đợt 4: Đề thi thử

| Việc / agent | Sở hữu | Xong khi | Test thêm | Rủi ro |
|---|---|---|---|---|
| 4A Blueprint + backend thi (deep-worker) | `src/zh/blueprint.rs`<br>`src/tests_api.rs`<br>`migrations/015_mock_links.sql`, `src/db.rs`<br>`src/production.rs`, `src/{scoring,reports}.rs` | Blueprint đã đối chiếu đề mẫu; đề full đúng số câu từng phần; thời gian theo cấp; bài Viết gắn vào lượt thi; dự đoán đạt/không đạt; mock HSKK; chẩn đoán HSK | Rust: số câu chính xác theo cấp, từ chối khi thiếu câu, khóa câu khi đang thi<br>`tests/zh-mock.integration.cjs` | Cấu trúc đề chưa chắc (mục 2.5) |
| 4B Ghép đề | `content/zh/mocks/**` | 2 đề full cho mỗi cấp HSK1–3, gom bằng `test_id` | validate | Thiếu câu ở bộ đề |
| 4C Frontend thi (implementer) | `static/{app.js,reports.js}` | Đồng hồ từng phần, chuyển sang phần Viết, trang kết quả theo phần và vạch đạt | `tests/zh-mock.browser.cjs` | – |

### Đợt 5: Mở rộng (sau v1)

- Nội dung HSK4–6, sau đó HSK7–9 (dịch, nói).
- YouTube có phụ đề tiếng Trung; bài đọc phân cấp CC BY 4.0.
- Thứ tự nét chữ.
- ASR chạy trên máy (SenseVoice/Qwen3-ASR).

### Khối lượng nội dung tự soạn

| Hạng mục | HSK1–3 (v1, bắt buộc) | HSK4–6 (v1.1) | HSK7–9 (v2) |
|---|---|---|---|
| Từ vựng | 1.000 từ đầy đủ trường, 1 ví dụ/từ | +4.400 từ; ví dụ bắt buộc ở cấp 4 | +5.600 từ: nghĩa và Hán Việt; ví dụ tùy chọn |
| Bảng chữ | ~655–1.000 chữ đã rà | Tới mức HSK6 | ~3.000+ chữ |
| Câu Nghe/Đọc (2 bộ/cấp; muốn có cả đề thi lẫn kho luyện thì cần 3 bộ) | HSK1: 80, HSK2: 100, HSK3: 120 → 300 câu | 2 × (64 + 70 + 80) ≈ 430 câu | 2 × 80 = 160 câu |
| Viết khách quan | HSK2: 20, HSK3: 10 | HSK4: 10 | – |
| Đề Viết | 10 `w_sentence` | HSK4: 4, HSK5: 4, HSK6: 4 | Biểu đồ 4, chủ đề 4 |
| Đề Nói | HSKK3: 30 việc | 3 cấp × 2 bộ × 5 = 30 | 10 + 4 dịch nói |
| Dịch Việt→Trung | 12 bài luyện | 12 | 4 dịch viết |
| Ngữ pháp | ~40 điểm × (1 bài + 5 bài tập) | +40 điểm | +30 điểm |
| Bài chiến lược (tiếng Việt) | 12: pinyin & thanh, Hán Việt, cài IME, cấu trúc đề, từng dạng câu | +6 | +5 |
| Đọc mở rộng | 30 đoạn, 100–300 chữ | 20 đoạn | 10 đoạn |
| Thanh điệu | 200 từ 2 âm tiết phủ đủ 20 tổ hợp thanh + 40 cặp tối thiểu (lấy từ kho từ) | – | – |

## 8. Cần người dùng quyết định

**Đã chốt cho v1 (mặc định an toàn, người dùng có thể đổi sau):**
1. Dùng cấp theo đại cương 2025 (harukicoder/hsk30, MIT) và giữ cấp 2021 (ivankra/hsk30, MIT) làm tham chiếu. Ghi công cả hai, chỉ dùng nội bộ.
2. Không đóng gói CC-CEDICT: pinyin và phồn thể lấy từ ivankra/hsk30 (MIT). Nghĩa Việt tự soạn.
3. Giọng mặc định là giọng zh-CN của trình duyệt. Qwen3-TTS chỉ chạy khi đặt biến môi trường; mặc định tắt.
4. Dạng "chọn tranh" ở HSK1–3 mô tả tranh bằng chữ.
5. Chưa làm các mục sau v1.

1. **Danh sách từ chuẩn.**
   - Khuyến nghị: lấy cấp theo đại cương 2025 (harukicoder/hsk30) làm chuẩn, giữ cấp 2021 (ivankra/hsk30) để tham chiếu.
   - Lưu ý: cả hai đều là bản chép (MIT) của tài liệu CTI/CLEC; bản gốc không có giấy phép mở. Cần chấp nhận rủi ro này khi dùng nội bộ, hoặc chỉ dùng bản 2021.
2. **CC-CEDICT là CC BY-SA 4.0 (ShareAlike).**
   - Khuyến nghị: chấp nhận cho các file `content/zh/vocab/*`.
   - Phương án khác: lấy pinyin và phồn thể từ ivankra (MIT), chỉ dùng CEDICT để tra khi soạn, không đóng gói vào app.
3. **TTS trên máy cho tiếng Trung.**
   - Khuyến nghị: bật Qwen3-TTS 1.7B (2,8 GB, chậm trên CPU).
   - Thư mục model không kèm LICENSE; theo model card là Apache-2.0, cần xác nhận.
   - Phương án khác: chỉ dùng giọng trình duyệt.
4. **Tranh cho dạng "chọn tranh" ở HSK1–3.**
   - Khuyến nghị cho v1: mô tả tranh bằng chữ.
   - Phương án khác: dùng lại ảnh trong `content/assets` (nguồn EnglishMoMo).
5. **Sau v1:**
   - Dữ liệu thứ tự nét Make Me a Hanzi (giấy phép Arphic PL / LGPL).
   - Kho truyện phân cấp trong harukicoder/hsk30 (CC BY 4.0).

Không cần dependency Rust/npm mới.

## 9. Nguồn đã tra (12/2026)

- CTI: [thông báo thi thử HSK 3.0 vòng 2](https://www.chinesetest.cn/notice) (thời lượng các cấp) · [HSK cấp 4](https://www.chinesetest.cn/HSK/4) · [đại cương PDF](https://hsk.cn-bj.ufileos.com/3.0/%E6%96%B0%E7%89%88HSK%E8%80%83%E8%AF%95%E5%A4%A7%E7%BA%B21219.pdf) · [đề mẫu HSK3.0.zip](https://hsk-sample-1409982902.cos.ap-beijing.myqcloud.com/HSK3.0.zip) · [demo](https://hsk3demo.chinesetest.cn) · [mô tả năng lực](https://hsk.cn-bj.ufileos.com/3.0/HSK3.0%E8%80%83%E8%AF%95%E8%83%BD%E5%8A%9B%E6%8F%8F%E8%BF%B0.pdf)
- Bên thứ ba (◐/❓): [hsk3prep.com](https://hsk3prep.com/hsk-3-0-exam-format/) · [hsk1.org 7–9](https://hsk1.org/hsk/7-9) · [hsktest.ai](https://hsktest.ai/hsk/news/163) · [chinaeducenter (98 câu)](https://www.chinaeducenter.com/en/hsk/newhskband7.php) · [studycli](https://studycli.org/hsk/the-new-hsk/)
- Dữ liệu: [harukicoder/hsk30](https://github.com/harukicoder/hsk30) · [ivankra/hsk30](https://github.com/ivankra/hsk30) · [elkmovie/hsk30](https://github.com/elkmovie/hsk30) · [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) · [UAX #38 Unihan](https://www.unicode.org/reports/tr38/) · [Unicode License](https://www.unicode.org/license.txt)

## 10. Phương pháp đào tạo (đã tra cứu 23/12/2026)

Phần dùng chung cho cả 3 ngôn ngữ nằm ở `PLAN.md`, mục "Phương pháp đào tạo": cách đưa phương pháp vào code (PA1 `src/method.rs`), hạn mức thẻ mới theo tải ôn, ngưỡng Hard theo loại thẻ, và các nhãn [NC]/[SL]/[GĐ]. Mục này chỉ ghi phần riêng của tiếng Trung.

**Hiện trạng**
- Buổi `tones` chỉ được xếp ở tuần Nền tảng, vào ngày học chẵn, và chỉ khi có buổi phụ. Lộ trình dưới 8 tuần không có tuần Nền tảng; ngày học dưới 50 phút không có buổi phụ. Trong hai trường hợp này người học **không có buổi luyện thanh nào**.
- Thẻ `pinyin` (gõ có thanh) xuất hiện từ độ bền 3 dù người học chưa qua luyện thanh.
- Từ độ bền 4 trở lên bỏ `zh2vi`, nên mất dạng nhận diện chữ là dạng phần Đọc dùng.
- Chưa có thẻ viết tay. Bảng `chars.json` đã có `hsk_write`: 100 chữ cho HSK1–2, 150 chữ thêm ở HSK3.
- Lộ trình HSK chưa xếp thi thử/chẩn đoán (`no_mock`), dù Đợt 4 đã có `tests_api` cho HSK và bộ đề `content/zh/hsk{1,2,3}`.

### 10.1 Phương pháp chọn
| # | Nguyên tắc | Áp dụng | Cơ sở |
|---|---|---|---|
| 1 | Phát âm trước, qua cổng mới thôi | Giai đoạn khởi động tối đa 14 ngày khi chưa qua cổng: pinyin, 4 thanh + thanh nhẹ, biến điệu 3-3/一/不. Cổng: ≥ 85% đúng trong 100 lượt `listen` gần nhất và ≥ 80% ở `type` | [NC] Wang và cộng sự 1999: 8 buổi trong 2 tuần, nhận diện thanh tăng 21%, áp dụng được với giọng và từ mới · [GĐ] ngưỡng cổng |
| 2 | Luyện thanh kiểu HVPT, theo cặp 2 âm tiết | Nhiều từ, nhiều giọng, phản hồi ngay. Không luyện T3 đứng một mình. Ưu tiên tổ hợp có T1/T4 | [NC] Thomson 2018 (HVPT) · Pelzl 2022: người Việt nghe T3 đơn lẻ thành T2 (78% lỗi T3), lỗi này hết khi T3 nằm trong từ 2 âm tiết; khó thật sự với người Việt là T1 và T4 |
| 3 | Phụ âm theo lỗi đặc trưng của người Việt | Cặp tối thiểu: bật hơi/không bật hơi (b/p, d/t, g/k, j/q, zh/ch, z/c); zh/ch/sh với z/c/s; j/q/x | [NC] nghiên cứu lỗi phát âm của SV Việt: ở trình độ trung–cao vẫn sai c 22%, zh 23%, ch 32% |
| 4 | Học theo từ, tách chữ ngay lần đầu gặp | Đơn vị SRS là từ (đề thi hỏi từ). Khi học từ mới, hiện từng chữ kèm bộ thủ, Hán Việt và bẫy Hán Việt | [NC] Taft & Chung 1999: giải thích bộ thủ ngay lần gặp đầu cho kết quả tốt nhất · Hán Việt giúp học nhưng có bẫy (luận văn NTNU; ĐH Hồng Bàng) |
| 5 | Pinyin rút dần theo cấp | HSK1: bật. HSK2: chỉ hiện trên từ chưa thuộc (thẻ độ bền < 3). HSK3: tắt (đề HSK3 không in pinyin), chạm để xem. Đề bài thẻ SRS không hiện pinyin (hiện đã đúng) | [NC] Lee & Kalyuga 2011: pinyin đầy đủ giúp người mới, còn người đã có nền học tốt hơn với pinyin một phần (expertise reversal) |
| 6 | Tách nhận diện chữ và viết tay | Nhận diện mọi chữ của cấp (655 chữ tới HSK3). Viết tay chỉ theo danh sách viết: 100 chữ (HSK1–2) + 150 chữ (HSK3) | [NC] chuẩn 2021: "认读与手写适度分离" · đại cương 2025 |
| 7 | Trọng số kỹ năng theo đề | Trọng số khởi đầu theo thời lượng từng phần đề, sau đó `compute_weights` chỉnh theo khoảng cách điểm như hiện nay | [SL] HSK1 15'+20' · HSK2 20'+25'+10' · HSK3 28'+30'+20' |

### 10.2 Phân bổ thời gian
| Giai đoạn / cấp | Từ (mới + ôn) | Nghe | Đọc | Viết | Thanh điệu, phát âm |
|---|---|---|---|---|---|
| Khởi động (chưa qua cổng) | 40% (≤ 8 từ mới/ngày) | 20% (nghe chậm) | – | – | 40% |
| HSK1 | 40% | 35% | 25% | – | 10 phút/ngày tới khi qua cổng, sau đó 2 buổi/tuần |
| HSK2 | 30% | 30% | 25% | 15%: chọn bộ phận chữ, nhìn pinyin viết chữ, thẻ viết tay | 2 buổi/tuần |
| HSK3 | 25% | 30% | 25% | 20%: viết tay 250 chữ, đặt câu `w_sentence` | 1 buổi/tuần |

Hướng phân bổ là [SL] theo cấu trúc đề; con số cụ thể là [GĐ]. HSKK (thi Nói) vẫn là phần tùy chọn từ cấp 3, không đổi.

### 10.3 Loại thẻ và hạn mức
| Độ bền thẻ | Hiện tại (bốc đều) | Đề xuất (trọng số) |
|---|---|---|
| 1–2 | zh2vi, listen | zh2vi 2 · listen 2 |
| 3 | zh2vi, listen, vi2zh, pinyin | zh2vi 1 · listen 1 · pinyin 1 (chỉ khi đã qua cổng thanh) · vi2zh 1 (HSK1: 0,5) |
| 4–5 | listen, vi2zh, pinyin, cloze | zh2vi 1 (giữ cho phần Đọc) · listen 1 · pinyin 1 · vi2zh 1 · cloze 2 |
| Khóa "Chữ viết tay HSK" (id `zhw:<chữ>`) | – | `write`: nhìn pinyin + nghĩa + một từ chứa chữ → viết ra giấy → lật thẻ → tự chấm Nhớ/Quên |

- Từ mới/ngày = min(20, `new_cap`, số từ còn thiếu ÷ số ngày tới kỳ thi).
- Chữ viết tay/ngày = min(10, số chữ còn thiếu ÷ số ngày). Chỉ áp dụng cho HSK2–3 và khi bật luyện viết tay (mục 10.5).

### 10.4 Thay đổi code
| Ưu tiên | File → hàm | Hành vi mới |
|---|---|---|
| 1 | `src/method.rs` | Trọng số HSK theo cấp, `day_mix`, thang thẻ zh, ngưỡng cổng thanh |
| 2 | `src/roadmap.rs::plan_of` + `Plan` | Tính cổng từ `zh_tone_log` (100 lượt gần nhất), ra `Plan.script_days` (= 0 nếu đã qua). Mỗi lần duyệt tuần (`review_weeks` → `regenerate`) tính lại, nên qua cổng sớm thì các buổi khởi động còn lại tự bỏ |
| 3 | `src/roadmap.rs::generate` | `tones` không còn phụ thuộc tuần Nền tảng hay buổi phụ. Trong `script_days`: buổi chính cách ngày + buổi ngắn mỗi ngày. Sau đó theo tần suất ở bảng 10.2 |
| 4 | `src/roadmap.rs::generate`, `diagnostic_settled` | Bật thi thử HSK khi `lib.test_ids(Exam::Hsk)` có bộ đề đủ cho cấp mục tiêu. Chỉ xếp chẩn đoán khi mục tiêu ≥ 3 hoặc người học đã có ≥ 100 thẻ zh (chẩn đoán người bắt đầu từ 0 là vô nghĩa) |
| 5 | `src/roadmap.rs::vocab_quota`, `vocab_quota_json`, `HEAVY_NEW_WORDS` | Cảnh báo theo `new_cap`. Thêm `write_quota` (số chữ có `hsk_write ≤ cấp` mà chưa có thẻ, chia cho số ngày) và activity `handwriting` (bằng chứng hoàn thành: `course_reviews` có `word_id LIKE 'zhw:%'` trong ngày) |
| 6 | `src/courses.rs::make_question`, `question_view`, `grade` | Chọn loại thẻ theo bảng 10.3 có trọng số; chỉ ra `pinyin` khi đã qua cổng; thêm kind `write` (đáp án `again`/`good`, không so khớp chữ) |
| 7 | `scripts/zh/**`, `content/zh/vocab/handwriting.json`, `src/zh/validate.rs` | Sinh khóa "Chữ viết tay HSK 1–3" từ `chars.json`: 10 chữ/bài, xếp theo `hsk_write` rồi số nét. Validator kiểm mỗi id `zhw:` có trong bảng chữ |
| 8 | `src/zh/tones.rs::drill` | Trọng số theo lỗi gần đây (50 lượt gần nhất mỗi tổ hợp) thay cho lỗi cộng dồn mãi mãi. Trong 100 lượt đầu, tổ hợp có T1/T4 được nhân đôi trọng số. Trả thêm `voice` xoay vòng để frontend đổi giọng (HVPT cần nhiều giọng) |
| 9 | `static/app.js` (`zhApplyPrefs`, `runCourseQuiz`, `ZH_KIND_LABELS`) | Mặc định pinyin theo cấp hồ sơ (10.1 #5). Giao diện thẻ `write`. Khi học từ mới, hiện bộ thủ + Hán Việt từng chữ (lấy từ `/api/zh/hanzi`) |
| 10 | `src/roadmap.rs::HSK_METHOD_NOTES` | Viết lại theo phương pháp mới: cổng thanh, cặp 2 âm tiết, pinyin rút dần, tách viết tay |

**Test thêm**
- `method`: trọng số HSK1 có Nghe : Đọc ≈ 15 : 20 và không có Viết; khi chưa qua cổng thì thang thẻ zh không có `pinyin`.
- `roadmap`:
  - HSK1 lộ trình 6 tuần (không có tuần Nền tảng), chưa có log thanh: 14 ngày đầu có `tones` mỗi ngày học. Fixture có log ≥ 85%: không có buổi khởi động.
  - HSK3: có buổi `handwriting`; tổng `write_quota` trên các ngày ≥ số chữ viết tay còn thiếu.
  - Có `mock_full` khi bộ đề đủ cấp, không có khi thiếu.
- `courses`: `write` chỉ áp cho id `zhw:`; `grade("write", "good")` tính đúng; `zh2vi` vẫn xuất hiện ở độ bền 4–5.
- `zh::tones`: tổ hợp từng sai nhiều nhưng 50 lượt gần nhất đúng hết thì trọng số về mức nền.
- Node: `tests/zh-vocab.integration.cjs` thêm luồng thẻ viết tay; `tests/zh-roadmap.integration.cjs` thêm cổng thanh.

### 10.5 Cần người dùng quyết định
- **Người học thi HSK trên giấy hay trên máy.**
  - Đề mẫu giấy yêu cầu viết tay chữ Hán từ HSK2.
  - Bài thi máy được cho là gõ pinyin, nhưng chưa thấy văn bản chính thức của CTI xác nhận ❓.
  - Khuyến nghị: thêm lựa chọn "Luyện viết tay" vào form lộ trình, lưu trong `availability_json` giống `include_speaking_writing` nên không cần migration. Mặc định **bật** cho HSK2–3, tốn khoảng 5–10 phút/ngày.
  - Nếu tắt: bỏ `handwriting`, tăng trọng số `vi2zh` (chọn đúng chữ trong các chữ đồng âm).

### 10.6 Nguồn
- Thanh điệu:
  - [Pelzl, Jiang & Qi 2022, người Việt học thanh điệu tiếng Trung](https://sites.psu.edu/bildlab/files/2023/02/Pelzl-Jiang-Qi-2022.pdf)
  - [Wang và cộng sự 1999, luyện nghe thanh điệu](https://kuppl.ku.edu/sites/kuppl/files/documents/publications/Wang_Spence_Jongman_Sereno_training_JASA_1999.pdf)
  - [Thomson 2018, HVPT](https://benjamins.com/catalog/jslp.17038.tho)
  - [Cui & Zhao, tổng hợp định lượng về cảm nhận thanh điệu tiếng Trung](https://pmc.ncbi.nlm.nih.gov/articles/PMC13008972/)
- Phụ âm của người Việt:
  - [越南学生汉语习得中的声母偏误分析](https://www.researchgate.net/publication/412722829_yuenanxueshenghanyuxidezhongdeshengmupianwufenxi)
  - [Lỗi ngữ âm của người học ở Huế (HCMUE)](https://journal.hcmue.edu.vn/index.php/hcmuejos/article/view/6083)
- Chữ và pinyin:
  - [Taft & Chung 1999, dạy bộ thủ](https://repository.eduhk.hk/en/publications/using-radicals-in-teaching-chinese-characters-to-second-language-/)
  - Lee & Kalyuga 2011, *Computers in Human Behavior* 27: 11–15, được trích trong [The Expertise Reversal Effect](https://link.springer.com/chapter/10.1007/978-1-4419-8126-4_12)
- Hán Việt:
  - [Luận văn NTNU: dạy chữ Hán cho người Việt dựa trên từ Hán Việt](http://rportal.lib.ntnu.edu.tw/items/890d2492-aea4-45be-af63-b92c019992f3)
  - [ĐH Hồng Bàng: chuyển dịch tích cực/tiêu cực của từ Hán Việt](https://tapchikhoahochongbang.vn/js/article/download/1446/1178/11875)
- Chuẩn và viết tay:
  - [Chuẩn 2021: tách nhận diện và viết tay](http://sl.china.com.cn/2023/0324/188433.shtml)
  - [汉字书写手册（初等）, BLCUP](https://www.blcup.com/PInfo/index/11288)
  - [Danh sách viết tay HSK 3.0 ◐](https://hsk3prep.com/hsk-3-0-handwriting-characters/)
  - [Thi giấy và thi máy ◐](https://strokie.app/learn/do-you-need-to-learn-to-write-chinese-characters)
  - [hsklord ◐](https://hsklord.com/blog/hsk-3-2026-complete-guide)
- Tải ôn: [Anki manual](https://docs.ankiweb.net/deck-options.html)
