# Backend API bổ sung

Mọi route cần session; POST/PUT cần JSON + `X-Exam-Request: 1`. Lỗi `{error:string}`. Không gửi key AI qua browser.

## Giọng đọc model local

| Route | Input / output |
|---|---|
| GET /api/speech/status | `{engine:'supertonic3'|'browser',available,model,voices:[M1..M5,F1..F5],local,note_vi}`; chỉ kiểm assets, chưa nạp model |
| POST /api/speech | `{text,voice_id?,gender?}` → `{url,engine:'supertonic3'}`; 1–4000 ký tự/8000 byte, tiếng Anh, voice allowlist; tối đa 4 request chờ/infer, tổng hợp tuần tự |
| GET /api/speech/{id} | WAV có auth và owner; ID 64 ký tự hex, không nhận đường dẫn; cache private |

Model và runtime lấy từ kho SuperMOOO theo workspace pointer/biến môi trường trong README; không tải tự động và không gửi lời đọc ra ngoài. Runtime riêng bind `127.0.0.1` cổng ngẫu nhiên, config/log/cache nằm dưới `TTS_CACHE_DIR`; không sửa `server.json` hoặc gọi server của SuperMOOO. Cache key gắn model/runtime version, user, giọng và text. Model lỗi không tự đổi sang browser giữa lượt. Frontend chia đoạn tối đa 400 ký tự, phát nối tiếp và giữ callback theo dòng; Dừng/điều hướng abort request, dừng audio và giải phóng ưu tiên. Giọng nam/nữ ổn định theo speaker, không hứa tái tạo accent của metadata gốc. Thiếu model hoặc `LOCAL_TTS=0` dùng TTS trình duyệt như trước.

## Game ngữ pháp

| Route | Input / output |
|---|---|
| GET /api/grammar | `{topics:[{topic,total,practised,attempts,correct,mistakes,due}],total,due,mistakes,resume_id}` |
| POST /api/grammar/sessions | `{mode:'mix'|'choose'|'build'|'fix'|'review',topic_id?}` → state; tối đa 8 câu, ưu tiên lỗi/đến hạn/chưa làm; mix xen kẽ 3 loại |
| GET /api/grammar/sessions/{id} | state owner-only, quá 24 giờ trả 410 |
| POST /api/grammar/sessions/{id}/answer | `{turn,answer:string|number[]}` → `{correct,first_attempt,repeated,answer,accepted_answers,explanation_vi,contrast_vi,next,note_vi}`; turn cũ/hoàn thành trả 409 |

State gồm `{id,turn,mode,total,answered_first,first_correct,remaining,question,complete}`. Question chỉ có prompt/choices/tokens/tip, không có keys hay explanation; token indices theo mảng đã shuffle và bắt buộc là hoán vị đầy đủ. Câu sai về cuối hàng đợi tối đa hai lần, retry không tăng attempts/correct. Progress chỉ ghi lần thử đầu trong lượt; streak chỉ tăng tối đa một lần/ngày, lịch 1–3–7–14–30 ngày; sai hẹn ngày mai. Session/progress dùng bảng mới trong migration 005, không cập nhật mastery/ước tính thi. Sửa câu chấp nhận các phương án đã biên soạn; phản hồi nêu rõ các cách diễn đạt khác có thể đúng, không đánh giá ngữ pháp tự do như giám khảo.

Các API khóa từ vựng dùng chung auth và DB, chạy độc lập project EnglishMoMo cũ:

| Route | Input / output |
|---|---|
| GET /api/courses | `{courses:[{course:<Course>,lessons,words,learned,due}],learned,due}` |
| GET /api/courses/{id} | `{course:<Course>,lessons:[{lesson:<CourseLesson>,words,learned}]}` |
| GET /api/course-lessons/{id} | `{lesson:<CourseLesson>,words:[<CourseWord with progress>]}` |
| GET /api/courses/notebook?q=&level=1&offset=0 | `{total,words:[<CourseWord with progress>]}`; tối đa 50 mục, lọc theo người đăng nhập |
| GET /api/courses/ranking | `{ranking:[{display_name,learned,mine}]}`; top 20 trong hệ thống, không trả email/id/hash |
| POST /api/course-sessions | `{mode:'learn'|'review',lesson_id?:string,topic_id?:string}` → `{id,mode,preview:[<CourseWord with progress>]}`; không gửi đồng thời hai ID; learn lấy 5 từ chưa học, review tối đa 30 từ đến hạn, dùng lại ID/lịch gốc |
| GET /api/course-sessions/{id} | `{id,mode,total,completed,turn,question:null|{word_id,kind:'en2vi'|'listen'|'vi2en',options,prompt,audio_text:null|string}}`; bắt đầu đo thời gian câu hỏi ở lần GET đầu, không reset khi tải lại |
| POST /api/course-sessions/{id}/answer | `{turn,answer:string}` → `{correct,entry:<CourseWord>,rating:null|1|2|3,completed,total,done}`; chấm tại server, stale turn/version trả 409 |
| POST /api/course-sessions/{id}/known | `{word_id:string}` → `{completed,total}`; chỉ trong preview phiên learn, bỏ qua từ và chấm Easy nếu chưa có thẻ; không reset thẻ đã tồn tại |

Session chỉ truy cập được bởi chủ sở hữu, hết hạn sau 24 giờ. Câu sai về cuối hàng đợi; lần ôn đầu tiên được lưu vào lịch, retry chỉ củng cố. Một phiên learn bị bỏ dở không ghi các từ chưa trả lời đúng/đánh dấu đã thuộc. Request lặp không cộng thêm lượt học. `progress` là `null` khi chưa học, hoặc `{level:1..5,due_at:<Unix seconds>,reps,correct,wrong}`. Các ảnh đã lưu dùng `/api/assets/momo-*`, cần session; ảnh bìa 404 ở nguồn không được tải tự động.

FSRS-6 sử dụng weights của `ts-fsrs 5.4.2`, retention 0,9, learning 1/10 phút, relearning 10 phút, không fuzz. Again=1, Hard=2 (đúng nhưng quá 10 giây), Good=3, Easy=4. `course_cards` có khóa `(user_id,word_id)` và version, tách khỏi `review_cards` SM-2. Dashboard bổ sung `courses:{learned,due}`; thời gian câu trả lời đầu được cộng vào hoạt động ngày local. Xem `ENGLISHMOMO_MIGRATION.md` để biết provenance và vị trí backup riêng.

| Route | Input / output |
|---|---|
| GET /api/dashboard | `{profile:{exam,target,listening,reading,writing,speaking,diagnostic_done,daily_minutes},overall_estimate,overall_note_vi,estimate_scales,estimated:true,streak,activity:[{day,seconds}],weak_tags:[{skill_tag,section,rating,n,correct}],srs_due,errors_due,plan,reflections:[{reason,count}],error_profile:[{category,count}],dictation_errors:[{category,count}],study:[{item_id,mode,seconds,words,finished_at}]}`; due counts theo kỳ thi trong profile |
| GET /api/plan | `{day,phase,days_remaining,gap_estimate,tasks:[{id,kind,title,minutes,done,payload:{exam,skill}}]}` |
| POST /api/plan/{id}/done | `{}` → `{ok:true}` |
| GET /api/srs?exam=toeic | `{cards:[{word,direction:'en_vi'|'vi_en',context,due_at,version,ef,interval_days,reps,entry:<Word>}]}` |
| POST /api/srs | `{word,context?,source_item?,meaning_vi?,exam?}` → `{ok:true}`; tạo hai chiều, thêm lại giữ lịch ôn; từ ngoài kho bắt buộc nghĩa và kỳ thi |
| POST /api/srs/review | `{word,direction,quality:0..5,version}` → `{ef,interval_days,reps,due_at,version}`; stale/not-due 409 |
| GET /api/errors | `{errors:[{item_id,question_id,stage,due_at,wrong_count,item:<public Item>,due:bool}]}`; lọc theo kỳ thi hiện tại, tối đa 100 câu chưa resolved |
| POST /api/errors/review | `{item_id,question_id,response,stage}` → `{correct,answer,explanation_vi,evidence,stage,due_at,resolved}` |
| GET /api/tasks?exam=ielts&skill=writing&section=task2 | `{tasks:[<Task without samples; has_samples bool>]}`; section optional |
| GET /api/tasks/{id} | public Task |
| GET /api/tasks/{id}/model | `{samples,note_vi}`; mẫu để học trước khi viết, UI không mở trước bài chẩn đoán |
| POST /api/submissions | `{task_id,text,duration_sec?,parent_id?,diagnostic?:false,self_review?:""}` → submission below; speaking requires duration >0 |
| GET /api/submissions/{id} | `{id,text,task:<public Task>,samples,metrics,heuristic,ai,parent_id,created_at}` |
| GET /api/submissions | `{submissions:[{id,task_id,exam,skill,section,parent_id,created_at,metrics,heuristic}]}` |
| POST /api/tests | `{exam,skill:'listening'|'reading'|'general',mode:'mini'|'full'|'diagnostic'}`; omitted skill means combined LR |
| GET /api/tests?exam=toeic&offset=0 | `{attempts:[{id,kind,skill,started_at,finished_at,total,correct,deadline}],total,offset,limit:20}`; chỉ mock/diagnostic của người đăng nhập, ID giảm dần, không chứa đáp án/nháp |
| GET /api/tests/{id} | test below; expired attempts automatically grade saved draft |
| PUT /api/tests/{id}/draft | `{answers:{item_id:{question_id:response}}}` → `{saved:true,deadline,answers}`; chỉ cập nhật section đang mở |
| POST /api/tests/{id}/audio | `{item_id}` → `{audio_script,questions,note_vi}`; questions only for audio-only choices; second claim 409 |
| POST /api/tests/{id}/submit | `{answers:{item_id:{question_id:response}}}` → result below; after deadline ignores incoming answers, uses saved draft |
| POST /api/dictation | `{item_id,line_index,text}` → `{accuracy:0..1,diff:[{expected,actual,category}],note_vi}` |
| POST /api/reflections | `{attempt_id? OR submission_id?,reason:'listening'|'vocabulary'|'time'|'trap'|'grammar'|'other',note?}` → `{ok:true}` |
| GET /api/ai/status | `{enabled,model,effort,daily_limit,used,remaining,note_vi}` |
| POST /api/submissions/{id}/ai | `{}` → `{estimated:true,model,grade:{criteria:[{name,low,high,reason_vi}],errors:[{original,corrected,explanation_vi}],upgraded_text,exercises:[3 strings],limitations_vi}}`; explicit paid action only |
| GET /api/resources?exam=toeic&skill=reading&kind=mock&q=... | `{resources:[Resource],total}`; only exam required |
| GET /api/study?exam=toeic&skill=reading&level=3 | `{items:[public Item]}`; tối đa 100 bài, `level` là độ khó tối đa và có thể bỏ; bài extensive chung xuất hiện cho cả hai kỳ thi |
| POST /api/study | `{item_id,mode:'extensive'|'skim'|'scan'}` → `{id,started_at:<Unix seconds>}` |
| POST /api/study/{id}/finish | `{seconds}` → `{id,seconds,words,wpm}`; giới hạn 7200 giây và thời gian server đã trôi, tối thiểu 1 giây; gửi lại trả cùng kết quả, không cộng activity lần nữa |
| GET /api/assets/{filename} | PNG/JPEG/WebP đã xác thực; chỉ basename trong `content/assets`, canonical path không được thoát thư mục |

POST submission additionally returns `error_profile:[{category,count}]`, `comparison:null|{before_metrics,before_heuristic,after_metrics,after_heuristic}`. Parent must belong to same user and task.

`self_review` tối đa 2000 byte, lưu trong `heuristic.self_review`; `text` tối đa 30000 byte, `duration_sec` tối đa 14400. Task `pronunciation-*` dùng chung: danh sách gắn kỳ thi đang chọn, bài nộp lưu kỳ thi trong profile, từ chối `diagnostic:true`. `task.image` là basename; `data` bị ẩn khi task `w_picture`/`s_describe_picture` có ảnh, vẫn có ở IELTS Task 1.

Thẻ tự thêm giới hạn `word` 300 byte, `meaning_vi` 1000 byte, `context` 2000 byte. SRS và sổ lỗi dùng ngày local của máy chủ; câu sai mới hẹn ngày mai, ôn đúng hẹn thêm 3 rồi 7 ngày, sai lại hẹn 1 ngày. Card review có `version`; error review có `stage` để ngăn áp dụng lại lượt cũ.

`metrics`: word_count, paragraphs, sentences, average_sentence_words, sentence_length_stddev, unique_words, mtld, academic_word_ratio, lexical_sophistication, passive_signal, participial_signal, keyword_hits, linking_phrases, complex_structure_signals, has_overview, wpm, fillers, duration_sec, read_aloud (null or dictation result).

`heuristic`: `{estimated:true,scale,criteria:{task_response/coherence/lexical_resource/grammar:{low,high}},band_range:{low,high},point_estimate,feedback_vi:[],errors:[{category,original,correction,explanation_vi,count}],focused_errors:[],corrected_text,upgraded_text:null,next_exercises:[]}`. `point_estimate` là chỉ số nội bộ cho so sánh/regression, không biểu thị band chính xác đến 0.01. Speaking dùng `fluency_text_proxy`, `pronunciation:null`; không quy đổi TOEIC S/W chính thức. Dấu hiệu comma splice chưa chắc chắn không bị tự trừ điểm. Picture Writing nhận diện hai từ khóa/dạng từ và yêu cầu một câu; không tự xác minh nội dung ảnh. Bản nâng cấp offline dùng bài mẫu đối chiếu; bản viết lại cá nhân hóa thuộc AI tùy chọn.

`Resource.access` nhận `free`, `free_registration`, `free_limited`. Danh mục có 40 mục/10 nguồn trong `content/resources/websites.json`; `verified_at` là ngày kiểm tra liên kết, không phải giấy phép sử dụng lại. UI tự gợi ý paraphrase từ kho cặp được biên soạn, kiểm tra hai vế trong prompt/evidence và yêu cầu xác nhận ngữ cảnh trước khi ghi SRS.

Item có `audio_file?:null|string` dành cho tương thích nội dung MP3 trong tương lai: basename ASCII tối đa 120 ký tự, không đường dẫn. Hiện chưa có player/endpoint MP3; TTS vẫn là phương thức phát. Full mock che metadata này trước nộp.

`test`: `{attempt_id,exam,skill,mode,deadline:<Unix seconds>,server_now,duration_sec,section_windows:[{skill,starts_at,deadline}],answers,audio_claimed:[item_id],items:[public Item with audio_script removed before completion],result:null|result}`. `mode` trả về là `mock_mini`, `mock_full` hoặc `diagnostic`. Browser lưu nháp khi đổi đáp án và nộp khi hết giờ. Audio-only question text/options chỉ xuất hiện trong audio claim; labels có sẵn ban đầu.

Full riêng từng kỹ năng dùng toàn bộ thời lượng của kỹ năng đó. Full `general` khóa Nghe rồi Đọc: TOEIC 2700 + 4500 giây, IELTS 2400 + 3600 giây. Cửa sổ suy ra từ timestamp đã lưu; tải lại không reset. Draft/submit bỏ qua thay đổi của section chưa mở/đã khóa và giữ nháp cũ; audio ngoài cửa sổ Nghe trả 409. Diagnostic riêng Listening/Reading là 1800 giây mỗi kỹ năng; diagnostic `general` là sàng lọc ngắn chung 1800 giây. Mini/chẩn đoán dùng tổng thời gian. IELTS LR chưa phải overall; cần thêm ước tính W/S.

`result`: `{attempt_id,exam,skill,mode,correct,total,score:{value,estimated,note_vi},scores:{listening/reading:{correct,total,score}},feedback:[{item_id,id,response,correct,answer,evidence,explanation_vi,trap_vi,skill_tag}],expired,elapsed_sec,note_vi}`. Combined IELTS `score.value=null` intentionally; use `scores` and dashboard for overall.

Practice có `mode:'adaptive'|'mixed'|'drill'`, `item_id?:string`; ID cụ thể phải khớp exam/skill/section, không kết hợp mixed; bài không tồn tại trả 404. Bài nền tảng `foundation:true,section:'topic'` dùng chung hai profile, được mở bằng ID; không tham gia chọn bài tự động/thi thử. Attempt/answer lưu exam `foundation`, `score.value=null`, không cập nhật mastery. `evidence:{question_id:text}` bắt buộc cho câu Đọc có canonical evidence, trừ Part 5; thiếu trả 400, kể cả client cũ. Mỗi trích dẫn tối đa 4000 byte. Feedback có `selected_evidence`, `evidence_match`; kết quả có WPM ước tính theo đoạn đọc và thời gian server.

## Chủ đề và độ phủ

| Route | Input / output |
|---|---|
| GET /api/topics?domain=&q=&exam=&level=&skill= | `{domains:[Domain],total,ready,topics:[{topic,counts,ready,levels,progress}]}`; bộ lọc tùy chọn; q tìm theo tên Việt/Anh/keywords không dấu; level 1–5 là mức tối đa |
| GET /api/topics/coverage | `{domains:32,topics:160,ready,linked_resources,coverage:[summary]}`; độ phủ library đầy đủ, không dùng tiến độ cá nhân |
| GET /api/topics/{id}?exam=&level=&skill= | `{summary,materials:[{resource_type,id,title,exam,skill,level,entry,completed,latest_id}],course_word_ids:[string]}`; entry không lộ đáp án/sample, latest_id theo tài khoản |

`Domain={id,name_vi,name_en,order}`; `Topic={id,domain_id,title_vi,title_en,keywords,exam,level_min,level_max,order}`. Mapping `{topic_id,resource_type:'item'|'task'|'lesson'|'word'|'course_word'|'course_lesson',resource_id,level?}` kiểm orphan/duplicate và range. `counts` gồm reading/listening/writing/speaking/lesson/vocabulary. `ready` yêu cầu ít nhất 15 từ/cụm khác nghĩa (term + meaning) và đủ LRWS; một CourseLesson không tự đóng góp toàn bộ từ vào quota. `progress={completed_exercises,total_exercises,learned_vocabulary,total_vocabulary}` dựa vào bài đã nộp/thẻ của người đăng nhập, không tạo bảng tiến độ riêng.

Task nền tảng chỉ mở từ topic hoặc ID, không xuất hiện trong danh sách đề thi thông thường; dùng lại flow mẫu, bài nộp/bản sửa, transcript và phản hồi lỗi. Lưu submission exam `foundation`; từ chối `diagnostic:true` và chấm AI điểm thi; `heuristic.scale='language_practice'`, `band_range=null`, `point_estimate=null`, `criteria={}`. Sổ lỗi gồm kỳ thi hiện tại và bài nền tảng. Xem `TOPICS.md` để phân biệt taxonomy, nội dung tự soạn và liên kết gốc.

`line_index` của dictation/shadowing trỏ tới thứ tự phát của `practiceAudio`: `audio_script`, rồi với `options_audio_only`, prompt không rỗng và từng lựa chọn có nhãn (`A. ...`) của mỗi câu. Vì vậy Part 1 không có script riêng vẫn ôn được các lựa chọn; Part 2 ôn được cả câu hỏi và phản hồi.

Dictation categories: correct, ending_spelling, possible_homophone, missing_function_word, missing, extra, substitution. These are text comparison hints, not measured pronunciation/phoneme errors. TTS audio claim is one retrieval, not DRM or guaranteed playback prevention. AI request failures still consume one reserved daily slot to bound costs; repeated successful request returns saved grade.

## Học qua YouTube

Người học tìm video trong app (server đọc trang kết quả YouTube, không cần API key) hoặc dán link và phụ đề thủ công (copy từ "Hiện bản chép lời", SRT hoặc WebVTT). Mọi route lọc theo `user_id`, video của người khác trả 404. CSP thêm `frame-src https://www.youtube-nocookie.com` và `img-src 'self' https://i.ytimg.com`. Server chỉ gọi `YOUTUBE_BASE_URL` (mặc định `https://www.youtube.com`; test trỏ vào stub local): một `reqwest::Client` dùng chung, timeout 10 giây, không theo redirect, body ≤5 MB; URL phụ đề từ response chỉ được theo nếu cùng origin với base hoặc là `https://www.youtube.com` (chống SSRF). Cách này là scrape trang không chính thức nên có thể hỏng khi YouTube đổi giao diện hoặc chặn truy cập; luôn còn đường dán thủ công.

| Route | Input / output |
|---|---|
| POST /api/youtube/videos | `{url,title?,transcript,translation?}` → 201 `{id,video_id,title,line_count}`. URL: watch?v=, youtu.be/, shorts/, embed/, live/, m., youtube-nocookie; id đúng `[A-Za-z0-9_-]{11}`. Giới hạn 2000 dòng, 500 ký tự/dòng, 256 KB mỗi phụ đề, tiêu đề 120 ký tự, 100 video/tài khoản (body tối đa 640 KB). `translation` gán `vi` cho dòng có mốc giờ lệch ≤1,5 giây |
| GET /api/youtube/search?q= | q 1-100 ký tự → `{results:[{video_id,title,channel,duration,views,published,thumbnail}]}` (tối đa 24; bộ lọc "có phụ đề", bỏ video live; thumbnail do server dựng từ `video_id`). Cache 10 phút theo q (tối đa 200 mục), 30 lượt/phút/người dùng (429). Không nhận ra trang → 502 "YouTube đổi giao diện hoặc chặn truy cập; dán link trực tiếp" |
| POST /api/youtube/import | `{video_id,title?}` → 201 `{id,video_id,title,line_count,existing:false}`; đã có video này → 200 `existing:true` (không tạo trùng). Server gọi `youtubei/v1/player` (client ANDROID), ưu tiên phụ đề `en` thật rồi `en` tự động, thêm `vi` làm tham chiếu; phụ đề tự động được ghép thành câu ≤25 từ/15 giây. Mọi thất bại → 422 `{error,needs_transcript:true}` để dán tay. Dùng chung giới hạn 100 video và 30 lượt/phút |
| GET /api/youtube/videos | `{videos:[{id,video_id,title,line_count,created_at,attempts:{listen,speak,translate,read,write}}]}` |
| GET /api/youtube/videos/{id} | `{id,video_id,title,lines:[{index,start,end,text,has_vi,cloze:null\|{text,blanks}}]}`; cloze chỉ có câu đã che, không có đáp án |
| DELETE /api/youtube/videos/{id} | `{ok:true}`; xóa cả lượt làm bài |
| POST /api/youtube/videos/{id}/check | `{line_index,mode:'listen'\|'speak'\|'translate'\|'read'\|'write',input,prompt_kind?}` → `{attempt_id,mode,line_index,result}`; cộng 20 giây activity. `write`: `prompt_kind` bắt buộc `summary` (80-150 từ) hoặc `opinion` (120-200 từ), input ≤5000 ký tự và ≥5 từ, `line_index` bị bỏ qua (=0); `result` = `{prompt_kind,prompt,word_count,min_words,max_words,length:short\|ok\|long,band_range,scale,feedback_vi,errors,keywords:{covered,missing,ratio},note_vi}` chấm offline bằng heuristic Writing (`production::grade`) cộng độ phủ từ khóa của transcript, chỉ là gợi ý |
| POST /api/youtube/attempts/{id}/ai | Bài `translate` hoặc `write`. translate: `{model,grade:{accuracy:0-10,fluency:0-10,errors:[{span,issue_vi,fix_vi}],better_vi}}`; write: `{model,grade:{content:0-10,language:0-10,errors:[{span,issue_vi,fix_vi}],comment_vi}}`. Lưu lại và gọi lại trả bản đã lưu; dùng chung quota/trạng thái pending với chấm AI Writing/Speaking |

`result`: listen/speak = kết quả `word_diff` như dictation; read = `{correct,blanks:[{given,answer,correct}],text}` (input các chỗ trống ngăn bằng `|`, không phân biệt hoa/thường/nháy cong; 1–2 từ nội dung, ưu tiên từ có trong kho từ vựng); translate = `{reference?,overlap?,overlap_no_diacritics?,missing_keywords:[{word,meaning_vi}],note_vi}` — chỉ là gợi ý so khớp từ, không phải điểm dịch chính xác.
