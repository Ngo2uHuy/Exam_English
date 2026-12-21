# Backend API bổ sung

Mọi route cần session; POST/PUT cần JSON + `X-Exam-Request: 1`. Lỗi `{error:string}`. Không gửi key AI qua browser.

| Route | Input / output |
|---|---|
| GET /api/dashboard | `{profile:{exam,target,listening,reading,writing,speaking,diagnostic_done,daily_minutes},overall_estimate,estimated:true,streak,activity:[{day,seconds}],weak_tags:[{skill_tag,section,rating,n,correct}],srs_due,errors_due,plan,reflections:[{reason,count}]}` |
| GET /api/plan | `{day,phase,days_remaining,gap_estimate,tasks:[{id,kind,title,minutes,done,payload:{exam,skill}}]}` |
| POST /api/plan/{id}/done | `{}` → `{ok:true}` |
| GET /api/srs?exam=toeic | `{cards:[{word,direction:'en_vi'|'vi_en',context,due_at,version,ef,interval_days,reps,entry:<Word>}]}` |
| POST /api/srs | `{word,context?,source_item?}` → `{ok:true}`; creates both directions, repeats preserve schedule |
| POST /api/srs/review | `{word,direction,quality:0..5,version}` → `{ef,interval_days,reps,due_at,version}`; stale/not-due 409 |
| GET /api/errors | `{errors:[{item_id,question_id,stage,due_at,wrong_count,item:<public Item>,due:bool}]}` |
| POST /api/errors/review | `{item_id,question_id,response,stage}` → `{correct,answer,explanation_vi,evidence,stage,due_at,resolved}` |
| GET /api/tasks?exam=ielts&skill=writing&section=task2 | `{tasks:[<Task without samples; has_samples bool>]}`; section optional |
| GET /api/tasks/{id} | public Task |
| POST /api/submissions | `{task_id,text,duration_sec?,parent_id?,diagnostic?:false}` → submission below; speaking requires duration >0 |
| GET /api/submissions/{id} | `{id,text,task:<public Task>,samples,metrics,heuristic,ai,parent_id,created_at}` |
| GET /api/submissions | `{submissions:[{id,task_id,exam,skill,section,parent_id,created_at,metrics,heuristic}]}` |
| POST /api/tests | `{exam,skill:'listening'|'reading'|'general',mode:'mini'|'full'|'diagnostic'}`; omitted skill means combined LR |
| GET /api/tests/{id} | test below; expired attempts automatically grade saved draft |
| PUT /api/tests/{id}/draft | `{answers:{item_id:{question_id:response}}}` → `{saved:true,deadline}` |
| POST /api/tests/{id}/audio | `{item_id}` → `{audio_script,questions,note_vi}`; questions only for audio-only choices; second claim 409 |
| POST /api/tests/{id}/submit | `{answers:{item_id:{question_id:response}}}` → result below; after deadline ignores incoming answers, uses saved draft |
| POST /api/dictation | `{item_id,line_index,text}` → `{accuracy:0..1,diff:[{expected,actual,category}],note_vi}` |
| POST /api/reflections | `{attempt_id? OR submission_id?,reason:'listening'|'vocabulary'|'time'|'trap'|'grammar'|'other',note?}` → `{ok:true}` |
| GET /api/ai/status | `{enabled,model,effort,daily_limit,used,remaining,note_vi}` |
| POST /api/submissions/{id}/ai | `{}` → `{estimated:true,model,grade:{criteria:[{name,low,high,reason_vi}],errors:[{original,corrected,explanation_vi}],upgraded_text,exercises:[3 strings],limitations_vi}}`; explicit paid action only |
| GET /api/resources?exam=toeic&skill=reading&kind=mock&q=... | `{resources:[Resource],total}`; only exam required |

POST submission additionally returns `error_profile:[{category,count}]`, `comparison:null|{before_metrics,before_heuristic,after_metrics,after_heuristic}`. Parent must belong to same user and task.

`metrics`: word_count, paragraphs, sentences, average_sentence_words, sentence_length_stddev, unique_words, mtld, academic_word_ratio, linking_phrases, complex_structure_signals, has_overview, wpm, fillers, duration_sec, read_aloud (null or dictation result).

`heuristic`: `{estimated:true,scale,criteria:{task_response/coherence/lexical_resource/grammar:{low,high}},band_range:{low,high},feedback_vi:[],errors:[{category,original,correction,explanation_vi,count}],focused_errors:[],corrected_text,upgraded_text:null,next_exercises:[]}`. Speaking uses `fluency_text_proxy` and `pronunciation:null`. All are heuristic text proxies; no official TOEIC S/W conversion. Offline comparison uses samples; only AI can provide an upgraded rewrite.

`test`: `{attempt_id,exam,skill,mode,deadline:<Unix seconds>,server_now,duration_sec,answers,audio_claimed:[item_id],items:[public Item with audio_script removed before completion],result:null|result}`. The browser should autosave draft on answer changes and submit at deadline. Audio-only question text/options arrive in audio claim response; labels remain available initially. Full listening/reading means complete section. Combined LR uses a total timer (not enforced separate section timers); IELTS combined LR is not overall until W/S diagnostic estimates exist.

`result`: `{attempt_id,exam,skill,mode,correct,total,score:{value,estimated,note_vi},scores:{listening/reading:{correct,total,score}},feedback:[{item_id,id,response,correct,answer,evidence,explanation_vi,trap_vi,skill_tag}],expired,elapsed_sec,note_vi}`. Combined IELTS `score.value=null` intentionally; use `scores` and dashboard for overall.

Practice adds optional `mode:'adaptive'|'mixed'|'drill'`; mixed may use any section of the skill. Existing response shape retained. Submit optional `evidence:{question_id:text}` enables required reading evidence (except Part5/empty canonical evidence), feedback includes `selected_evidence` and `evidence_match`. Legacy clients without evidence remain compatible.

Dictation categories: correct, ending_spelling, possible_homophone, missing_function_word, missing, extra, substitution. These are text comparison hints, not measured pronunciation/phoneme errors. TTS audio claim is one retrieval, not DRM or guaranteed playback prevention. AI request failures still consume one reserved daily slot to bound costs; repeated successful request returns saved grade.
