use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Skill},
    db,
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/dashboard", get(dashboard))
        .route("/api/plan", get(plan))
        .route("/api/plan/{id}/done", post(plan_done))
        .route("/api/srs", get(cards).post(add_card))
        .route("/api/srs/review", post(review_card))
        .route("/api/errors", get(errors))
        .route("/api/errors/review", post(review_error))
        .merge(crate::remediation::routes())
        .route("/api/dictation", post(dictation))
        .route("/api/reflections", post(reflect))
        .route("/api/resources", get(resources))
        .route("/api/study", get(study_materials).post(start_study))
        .route("/api/study/{id}/finish", post(finish_study))
}

pub fn sm2(ef: f64, interval: i64, reps: i64, quality: u8) -> (f64, i64, i64) {
    let next_ef = (ef + 0.1 - (5 - quality) as f64 * (0.08 + (5 - quality) as f64 * 0.02)).max(1.3);
    if quality < 3 {
        (next_ef, 1, 0)
    } else {
        (
            next_ef,
            match reps {
                0 => 1,
                1 => 6,
                _ => (interval as f64 * ef).round() as i64,
            },
            reps + 1,
        )
    }
}
#[derive(Deserialize)]
struct ExamQuery {
    exam: Exam,
}
async fn cards(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<ExamQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let mut st=c.prepare_cached("SELECT word,direction,context,due_at,version,ef,interval_days,reps,entry_json,exam FROM review_cards WHERE user_id=?1 AND due_at<=?2 ORDER BY due_at,word,direction")?;
    let rows=st.query_map(params![u,db::today()],|r|Ok(json!({"word":r.get::<_,String>(0)?,"direction":r.get::<_,String>(1)?,"context":r.get::<_,String>(2)?,"due_at":r.get::<_,String>(3)?,"version":r.get::<_,i64>(4)?,"ef":r.get::<_,f64>(5)?,"interval_days":r.get::<_,i64>(6)?,"reps":r.get::<_,i64>(7)?,"custom_entry":r.get::<_,Option<String>>(8)?,"exam":r.get::<_,Option<String>>(9)?})))?.collect::<Result<Vec<_>,_>>()?;
    let mut cards: Vec<_> = rows
        .into_iter()
        .filter_map(|mut v| {
            if let Some(entry) = v["custom_entry"].as_str() {
                if v["exam"].as_str() != Some(q.exam.as_str()) {
                    return None;
                }
                v["entry"] = serde_json::from_str(entry).ok()?;
            } else {
                let w = s.library.word(v["word"].as_str()?)?;
                if !w.exam.matches(q.exam) {
                    return None;
                }
                v["entry"] = json!(w);
            }
            Some(v)
        })
        .collect();
    // Among cards due the same day, high-frequency words (NGSL, then TSL) come first.
    cards.sort_by_cached_key(|v| {
        let word = v["word"].as_str().unwrap_or_default().to_string();
        let (tier, rank) = match crate::courses::frequency(&s.library, &word) {
            Some(("NGSL", rank)) => (0, rank),
            Some((_, rank)) => (1, rank),
            None => (2, 0),
        };
        let due = v["due_at"].as_str().unwrap_or_default().to_string();
        (due, tier, rank, word)
    });
    cards.truncate(100);
    Ok(Json(json!({"cards":cards})))
}
#[derive(Deserialize)]
struct AddCard {
    word: String,
    #[serde(default)]
    context: String,
    source_item: Option<String>,
    meaning_vi: Option<String>,
    exam: Option<Exam>,
}
async fn add_card(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<AddCard>,
) -> Result<Json<Value>, ApiError> {
    let w = s.library.word(i.word.trim());
    let custom = if w.is_none() {
        let meaning = i.meaning_vi.as_deref().unwrap_or("").trim();
        if i.word.trim().is_empty()
            || i.word.len() > 300
            || meaning.is_empty()
            || meaning.len() > 1000
            || i.exam.is_none()
        {
            return Err(ApiError::bad_request(
                "Cụm tự thêm cần nghĩa/diễn giải, kỳ thi; tối đa 300/1000 byte",
            ));
        }
        Some(json!({"word":i.word.trim(),"meaning_vi":meaning,"example":i.context,"collocations":[i.word.trim()],"ipa":"","example_vi":""}).to_string())
    } else {
        None
    };
    if i.context.len() > 2000 {
        return Err(ApiError::bad_request("Ngữ cảnh quá dài"));
    }
    if let Some(id) = &i.source_item
        && s.library.item(id).is_none()
    {
        return Err(ApiError::not_found());
    }
    let context = if i.context.trim().is_empty() {
        w.map(|w| format!("{} — {}", w.collocations.join("; "), w.example))
            .unwrap_or_default()
    } else {
        i.context
    };
    let mut c = s.db.conn();
    save_cards(
        &mut c,
        u,
        w.map(|w| w.word.as_str()).unwrap_or(i.word.trim()),
        &context,
        i.source_item.as_deref(),
        custom.as_deref(),
        i.exam,
    )?;
    Ok(Json(json!({"ok":true})))
}
/// Both directions of a card; shared with the reading lookup so every source schedules cards alike.
pub fn save_cards(
    c: &mut rusqlite::Connection,
    u: i64,
    word: &str,
    context: &str,
    source_item: Option<&str>,
    custom: Option<&str>,
    exam: Option<Exam>,
) -> Result<(), rusqlite::Error> {
    let tx = c.transaction()?;
    for direction in ["en_vi", "vi_en"] {
        tx.execute_cached("INSERT INTO review_cards(user_id,word,direction,context,source_item,due_at,entry_json,exam) VALUES(?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(user_id,word,direction) DO UPDATE SET context=excluded.context,source_item=excluded.source_item,entry_json=excluded.entry_json,exam=excluded.exam",params![u,word,direction,context,source_item,db::today(),custom,exam.map(|e|e.as_str())])?;
    }
    tx.commit()
}
#[derive(Deserialize)]
struct CardReview {
    word: String,
    direction: String,
    quality: u8,
    version: i64,
}
async fn review_card(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<CardReview>,
) -> Result<axum::response::Response, ApiError> {
    use axum::response::IntoResponse;
    if i.quality > 5 {
        return Err(ApiError::bad_request("Quality phải từ 0 đến 5"));
    }
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let row:Option<(f64,i64,i64,i64,String)>=tx.query_row_cached("SELECT ef,interval_days,reps,version,due_at FROM review_cards WHERE user_id=?1 AND word=?2 AND direction=?3",params![u,i.word,i.direction],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional()?;
    let (ef, interval, reps, version, due) = row.ok_or_else(ApiError::not_found)?;
    // A newer version means this review (or a later one) already landed: an offline replay
    // whose first response was lost can then be dropped quietly.
    if version > i.version {
        return Ok((
            axum::http::StatusCode::CONFLICT,
            Json(json!({"error":"Thẻ đã được ôn; tải lại danh sách","applied":true})),
        )
            .into_response());
    }
    if version != i.version || due > db::today() {
        return Err(ApiError(
            axum::http::StatusCode::CONFLICT,
            "Thẻ đã được ôn hoặc chưa đến hạn; tải lại danh sách".into(),
        ));
    }
    let (ef, interval, reps) = sm2(ef, interval, reps, i.quality);
    let due = db::after_days(interval);
    tx.execute_cached("UPDATE review_cards SET ef=?1,interval_days=?2,reps=?3,lapses=lapses+?4,due_at=?5,version=version+1 WHERE user_id=?6 AND word=?7 AND direction=?8",params![ef,interval,reps,i.quality<3,due,u,i.word,i.direction])?;
    tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,30) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+30",params![u,db::today()])?;
    tx.commit()?;
    let body =
        json!({"ef":ef,"interval_days":interval,"reps":reps,"due_at":due,"version":version+1});
    Ok(Json(body).into_response())
}
/// Unresolved mistakes due today in the active language. Items of a running mock are left out,
/// as /api/errors hides them; the count must match what the notebook can show.
pub fn errors_due(c: &rusqlite::Connection, u: i64) -> Result<i64, ApiError> {
    let [exam, foundation] = crate::api::exam_codes(c, u)?;
    let locked = json!(crate::tests_api::locked_items(c, u)?).to_string();
    // +exam keeps SQLite probing idx_answers_user(user_id,item_id) per mistake instead of reading
    // every answer of the exam (tests/perf.bench.cjs, long history).
    let mistakes: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM error_log WHERE user_id=?1 AND resolved=0 AND due_at<=?2 AND item_id NOT IN (SELECT value FROM json_each(?5)) AND EXISTS(SELECT 1 FROM answers a WHERE a.user_id=?1 AND a.item_id=error_log.item_id AND +a.exam IN (?3,?4))",
        params![u, db::today(), exam, foundation, locked],
        |r| r.get(0),
    )?;
    // The notebook also lists the learner's own sentences to rewrite (corrections.rs).
    let sentences = match crate::api::active_exam(c, u)? {
        Some(e) if e.lang() == "en" => crate::corrections::due_count(c, u)?,
        _ => 0,
    };
    Ok(mistakes + sentences)
}
async fn errors(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let [exam, foundation] = crate::api::exam_codes(&c, u)?;
    let mut st=c.prepare_cached("SELECT item_id,question_id,stage,due_at,wrong_count FROM error_log WHERE user_id=?1 AND resolved=0 AND item_id IN (SELECT item_id FROM answers WHERE user_id=?1 AND exam IN (?2,?3)) ORDER BY due_at LIMIT 100")?;
    let mut rows=st.query_map(params![u,exam,foundation],|r|Ok(json!({"item_id":r.get::<_,String>(0)?,"question_id":r.get::<_,String>(1)?,"stage":r.get::<_,i64>(2)?,"due_at":r.get::<_,String>(3)?,"wrong_count":r.get::<_,i64>(4)?})))?.collect::<Result<Vec<_>,_>>()?;
    let locked = crate::tests_api::locked_items(&c, u)?;
    rows.retain(|v| !locked.contains(v["item_id"].as_str().unwrap_or("")));
    crate::remediation::assign_variants(&c, &s.library, u, &mut rows, &locked)?;
    Ok(Json(
        json!({"errors":rows.into_iter().map(|mut v|{v["item"]=s.library.item(v["item_id"].as_str().unwrap_or("")).map(content::item_public).unwrap_or(Value::Null);v["due"]=json!(v["due_at"].as_str().unwrap_or("")<=db::today().as_str());v["line_index"]=json!(missed_line(&s.library,&v));v}).collect::<Vec<_>>()}),
    ))
}
/// Audio line holding the evidence of a missed listening question, so dictation opens on it.
fn missed_line(lib: &content::Library, row: &Value) -> Option<usize> {
    let item = lib.item(row["item_id"].as_str()?)?;
    let question = item
        .questions
        .iter()
        .find(|q| Some(q.id.as_str()) == row["question_id"].as_str())?;
    let evidence = tokens(&question.evidence).join(" ");
    if evidence.is_empty() {
        return None;
    }
    content::practice_audio(item).iter().position(|line| {
        let spoken = tokens(&line.text);
        let text = spoken.join(" ");
        format!(" {text} ").contains(&format!(" {evidence} "))
            || spoken.len() >= 3 && format!(" {evidence} ").contains(&format!(" {text} "))
    })
}
#[derive(Deserialize)]
struct ErrorReview {
    item_id: String,
    question_id: String,
    response: String,
    stage: i64,
    /// The isomorphic question answered instead of the original.
    asked_item_id: Option<String>,
    asked_question_id: Option<String>,
}
async fn review_error(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<ErrorReview>,
) -> Result<Json<Value>, ApiError> {
    if i.response.len() > 1000 {
        return Err(ApiError::bad_request("Câu trả lời quá dài"));
    }
    let item = s.library.item(&i.item_id).ok_or_else(ApiError::not_found)?;
    let q = item
        .questions
        .iter()
        .find(|q| q.id == i.question_id)
        .ok_or_else(ApiError::not_found)?;
    let mut c = s.db.conn();
    crate::tests_api::ensure_unlocked(&c, u, &item.id)?;
    let tx = c.transaction()?;
    let row:Option<(i64,i64)>=tx.query_row_cached("SELECT stage,wrong_count FROM error_log WHERE user_id=?1 AND item_id=?2 AND question_id=?3 AND resolved=0 AND due_at<=?4",params![u,i.item_id,i.question_id,db::today()],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let (stage, wrong_count) =
        row.ok_or_else(|| ApiError::bad_request("Câu sai chưa đến hạn hoặc đã hoàn thành"))?;
    if stage != i.stage {
        return Err(ApiError::bad_request("Phiên ôn đã thay đổi; tải lại"));
    }
    let (asked_item, asked) = match (&i.asked_item_id, &i.asked_question_id) {
        (Some(a), Some(b)) if *a != item.id => {
            crate::tests_api::ensure_unlocked(&tx, u, a)?;
            crate::remediation::variant(&tx, &s.library, u, (item, q), stage, (a, b))?
        }
        _ => (item, q),
    };
    let correct = asked.is_correct(&i.response);
    // A guessed-right entry (no mistake behind it) is closed by one successful review.
    let next = match correct {
        true if wrong_count == 0 => 3,
        true => stage + 1,
        false => 0,
    };
    tx.execute_cached("INSERT INTO remediation_log(user_id,item_id,question_id,asked_item_id,asked_question_id,skill_tag,stage,correct) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![u,item.id,q.id,asked_item.id,asked.id,q.skill_tag,stage,correct])?;
    let days = if correct {
        if next == 1 { 3 } else { 7 }
    } else {
        1
    };
    let due = db::after_days(days);
    tx.execute_cached("UPDATE error_log SET stage=?1,due_at=?2,resolved=?3,last_response=?4,wrong_count=wrong_count+?5,updated_at=datetime('now') WHERE user_id=?6 AND item_id=?7 AND question_id=?8",params![next,due,next>=3,i.response,!correct,u,i.item_id,i.question_id])?;
    tx.commit()?;
    Ok(Json(
        json!({"correct":correct,"answer":asked.answer_display(),"explanation_vi":asked.explanation_vi,"evidence":asked.evidence,"stage":next,"due_at":due,"resolved":next>=3,"star_order":asked.star_order}),
    ))
}

/// Words for counting and diffs; each Han character counts as one word.
pub fn tokens(text: &str) -> Vec<String> {
    crate::zh::text::units(text)
        .into_iter()
        .map(|w| {
            w.trim_matches(|c: char| !c.is_alphanumeric() && c != '\'')
                .to_lowercase()
        })
        .filter(|w| !w.is_empty())
        .collect()
}
pub fn word_diff(expected: &str, actual: &str) -> Value {
    let a = tokens(expected);
    let b = tokens(actual);
    let mut dp = vec![vec![0; b.len() + 1]; a.len() + 1];
    for (i, row) in dp.iter_mut().enumerate() {
        row[0] = i
    }
    for (j, value) in dp[0].iter_mut().enumerate() {
        *value = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            dp[i][j] = (dp[i - 1][j] + 1)
                .min(dp[i][j - 1] + 1)
                .min(dp[i - 1][j - 1] + usize::from(a[i - 1] != b[j - 1]));
        }
    }
    let (mut i, mut j) = (a.len(), b.len());
    let mut diff = vec![];
    while i > 0 || j > 0 {
        if i > 0 && j > 0 && dp[i][j] == dp[i - 1][j - 1] + usize::from(a[i - 1] != b[j - 1]) {
            let category = if a[i - 1] == b[j - 1] {
                "correct"
            } else if a[i - 1].trim_end_matches('s') == b[j - 1].trim_end_matches('s')
                || a[i - 1].trim_end_matches("ed") == b[j - 1].trim_end_matches("ed")
            {
                "ending_spelling"
            } else if [
                "to", "too", "two", "there", "their", "they're", "hear", "here",
            ]
            .contains(&a[i - 1].as_str())
            {
                "possible_homophone"
            } else {
                "substitution"
            };
            diff.push(json!({"expected":a[i-1],"actual":b[j-1],"category":category}));
            i -= 1;
            j -= 1
        } else if i > 0 && dp[i][j] == dp[i - 1][j] + 1 {
            let cat = if ["a", "an", "the", "to", "of", "and"].contains(&a[i - 1].as_str()) {
                "missing_function_word"
            } else {
                "missing"
            };
            diff.push(json!({"expected":a[i-1],"actual":"","category":cat}));
            i -= 1
        } else {
            diff.push(json!({"expected":"","actual":b[j-1],"category":"extra"}));
            j -= 1
        }
    }
    diff.reverse();
    json!({"accuracy":if a.is_empty(){0.0}else{(1.0-dp[a.len()][b.len()] as f64/a.len() as f64).max(0.0)},"diff":diff,"note_vi":"So khớp văn bản; nhãn chỉ gợi ý lỗi chữ, không đo âm vị hay phát âm từ transcript."})
}
/// Chinese dictation: LCS over characters after normalize_zh, so punctuation, spacing and
/// traditional forms never cost points. Errors are classed homophone / tone_only / substitution /
/// missing / extra; `accuracy` is the share of expected characters typed correctly.
fn zh_dictation(lib: &content::Library, line: &content::AudioLine, typed: &str) -> Value {
    use crate::zh::{lookup, text};
    let readings = lookup::char_readings(lib);
    let expected = text::normalize_zh(&line.text);
    let got = text::normalize_zh(typed);
    let diff = text::diff_chars(&expected, &got, &|c| {
        readings.get(&c).cloned().unwrap_or_default()
    });
    let traditional = text::t2s(typed) != typed;
    json!({"lang":"zh","accuracy":text::char_accuracy(&diff),"diff":lookup::diff_rows(&diff),
        "expected":line.text,"pinyin":line.pinyin,"chars":expected.chars().count(),"traditional_typed":traditional,
        "note_vi":"So khớp theo ký tự; bỏ qua dấu câu, khoảng trắng và phồn/giản. Nhãn homophone/tone_only chỉ gợi ý lỗi chữ cùng âm, không đo phát âm."})
}
#[derive(Deserialize)]
struct DictationInput {
    item_id: String,
    line_index: usize,
    text: String,
}
async fn dictation(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<DictationInput>,
) -> Result<Json<Value>, ApiError> {
    if i.text.len() > 4000 {
        return Err(ApiError::bad_request("Tối đa 4000 byte"));
    }
    let item = s.library.item(&i.item_id).ok_or_else(ApiError::not_found)?;
    let lines = content::practice_audio(item);
    let line = lines.get(i.line_index).ok_or_else(ApiError::not_found)?;
    if tokens(&line.text).len() > 500 {
        return Err(ApiError::bad_request("Chọn đoạn ngắn hơn"));
    }
    let c = s.db.conn();
    crate::tests_api::ensure_unlocked(&c, u, &item.id)?;
    let result = if item.exam.lang() == "zh" {
        zh_dictation(&s.library, line, &i.text)
    } else if item.exam == Exam::Jlpt {
        crate::ja::dictation::grade(&line.text, line.furigana.as_deref(), &i.text, &s.library)
    } else if item.exam == Exam::Topik {
        crate::ko::dictation::grade(&line.text, &i.text)
    } else {
        word_diff(&line.text, &i.text)
    };
    c.execute_cached("INSERT INTO dictation_logs(user_id,item_id,line_index,text,result_json,lang) VALUES(?1,?2,?3,?4,?5,?6)",params![u,i.item_id,i.line_index as i64,i.text,result.to_string(),item.exam.lang()])?;
    Ok(Json(result))
}
#[derive(Deserialize)]
struct Reflection {
    attempt_id: Option<i64>,
    submission_id: Option<i64>,
    reason: String,
    #[serde(default)]
    note: String,
}
async fn reflect(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<Reflection>,
) -> Result<Json<Value>, ApiError> {
    if ![
        "listening",
        "vocabulary",
        "time",
        "trap",
        "grammar",
        "other",
    ]
    .contains(&i.reason.as_str())
        || i.note.len() > 2000
        || i.attempt_id.is_some() == i.submission_id.is_some()
    {
        return Err(ApiError::bad_request(
            "Chọn một bài đã nộp và nguyên nhân hợp lệ",
        ));
    }
    let c = s.db.conn();
    let owned: bool = if let Some(id) = i.attempt_id {
        c.query_row_cached("SELECT EXISTS(SELECT 1 FROM attempts WHERE id=?1 AND user_id=?2 AND finished_at IS NOT NULL)",params![id,u],|r|r.get(0))?
    } else {
        c.query_row_cached(
            "SELECT EXISTS(SELECT 1 FROM submissions WHERE id=?1 AND user_id=?2)",
            params![i.submission_id, u],
            |r| r.get(0),
        )?
    };
    if !owned {
        return Err(ApiError::not_found());
    }
    c.execute_cached("INSERT INTO reflections(user_id,attempt_id,submission_id,reason,note) VALUES(?1,?2,?3,?4,?5)",params![u,i.attempt_id,i.submission_id,i.reason,i.note])?;
    Ok(Json(json!({"ok":true})))
}

// Legacy daily plan, kept for old clients/data. Only /api/plan generates tasks;
// the dashboard (generate=false) just reads rows that already exist.
fn make_plan(s: &AppState, u: i64, generate: bool) -> Result<Value, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    type PlanProfile = (
        String,
        f64,
        Option<String>,
        i64,
        Option<f64>,
        Option<f64>,
        Option<f64>,
        Option<f64>,
    );
    let profile:Option<PlanProfile>=tx.query_row_cached("SELECT exam,target,exam_date,daily_minutes,est_listening,est_reading,est_writing,est_speaking FROM profiles WHERE user_id=?1",[u],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?))).optional()?;
    let Some((exam, target, date, minutes, l, r, w, sp)) = profile else {
        return Ok(json!({"tasks":[],"phase":"onboarding"}));
    };
    // This legacy daily plan only knows TOEIC/IELTS scales; HSK days come from the roadmap.
    let toeic = match Exam::parse(&exam) {
        Some(Exam::Toeic) => true,
        Some(Exam::Ielts) => false,
        Some(Exam::Hsk | Exam::Jlpt | Exam::Topik) => {
            return Ok(json!({"tasks":[],"phase":"Lộ trình"}));
        }
        None => return Err(ApiError::internal("invalid stored exam")),
    };
    let days = date
        .and_then(|d| chrono::NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok())
        .map(|d| (d - chrono::Local::now().date_naive()).num_days())
        .unwrap_or(90)
        .max(0);
    let current = if toeic {
        l.zip(r).map(|(l, r)| l + r)
    } else {
        l.zip(r)
            .zip(w.zip(sp))
            .map(|((l, r), (w, sp))| crate::scoring::overall([l, r, w, sp]))
    };
    let gap = current.map(|v| (target - v).max(0.0));
    let phase = if days <= 14 {
        "Luyện đề"
    } else if days <= 42 || gap.is_some_and(|g| g < if toeic { 120.0 } else { 1.0 }) {
        "Kỹ năng"
    } else {
        "Nền tảng"
    };
    let day = chrono::Local::now().date_naive();
    use chrono::Datelike;
    let rotation = ["listening", "reading", "writing", "speaking"][(day.ordinal0() % 4) as usize];
    let existing_skill: Option<String> = tx.query_row_cached("SELECT json_extract(payload_json,'$.skill') FROM plan_tasks WHERE user_id=?1 AND day=?2 AND json_extract(payload_json,'$.exam')=?3 LIMIT 1",params![u,day.to_string(),exam],|r|r.get(0)).optional()?;
    let weakest = [
        ("listening", l.map(|v| if toeic { v / 55.0 } else { v })),
        ("reading", r.map(|v| if toeic { v / 55.0 } else { v })),
        ("writing", w),
        ("speaking", sp),
    ]
    .into_iter()
    .filter_map(|(skill, score)| score.map(|v| (skill, v)))
    .min_by(|a, b| a.1.total_cmp(&b.1))
    .map(|(skill, _)| skill)
    .unwrap_or(rotation);
    // With a training roadmap, today's main skill comes from its schedule.
    let roadmap = crate::roadmap::plan_today(&tx, &s.library, u)?;
    let skill = existing_skill
        .as_deref()
        .or(roadmap.as_ref().and_then(|r| r["main_skill"].as_str()))
        .unwrap_or(if day.ordinal0().is_multiple_of(3) {
            rotation
        } else {
            weakest
        });
    let (title, follow) = match skill {
        "listening" => (
            "Nghe: dự đoán → trả lời → đối chiếu transcript",
            "Chép câu sai và shadowing 0.8× → 1.0× → 1.1×",
        ),
        "reading" => (
            "Đọc: skim → scan → chọn bằng chứng",
            "Paraphrase bằng chứng và ôn từ theo ngữ cảnh",
        ),
        "writing" => (
            "Viết: dàn ý → bản nháp → tự kiểm tra",
            "Sửa 2–3 nhóm lỗi và nộp bản sửa",
        ),
        _ => (
            "Nói: chuẩn bị → ghi âm → tự nghe lại",
            "Lặp cùng chủ đề 2 phút → 90 giây → 1 phút",
        ),
    };
    let allocations = [
        ("srs", "Ôn từ và sổ lỗi đến hạn", minutes / 5),
        (skill, title, minutes * 3 / 5),
        ("followup", follow, minutes - minutes / 5 - minutes * 3 / 5),
    ];
    for (kind, title, m) in allocations.into_iter().filter(|_| generate) {
        let title = format!("{} · {}", exam.to_uppercase(), title);
        tx.execute_cached("INSERT INTO plan_tasks(user_id,day,kind,title,payload_json,minutes) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(user_id,day,kind,title) DO UPDATE SET minutes=CASE WHEN plan_tasks.done=0 THEN excluded.minutes ELSE plan_tasks.minutes END,payload_json=excluded.payload_json",params![u,day.to_string(),kind,title,json!({"exam":exam,"skill":skill,"mode":if phase=="Luyện đề" && matches!(skill,"listening"|"reading") {"mock"} else if phase=="Nền tảng" {"foundation"} else {"adaptive"}}).to_string(),m])?;
    }
    let tasks = {
        let mut st=tx.prepare_cached("SELECT id,kind,title,minutes,done,payload_json FROM plan_tasks WHERE user_id=?1 AND day=?2 AND json_extract(payload_json,'$.exam')=?3 ORDER BY id")?;
        st.query_map(params![u,day.to_string(),exam],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"kind":r.get::<_,String>(1)?,"title":r.get::<_,String>(2)?,"minutes":r.get::<_,i64>(3)?,"done":r.get::<_,bool>(4)?,"payload":serde_json::from_str::<Value>(&r.get::<_,String>(5)?).unwrap_or(Value::Null)})))?.collect::<Result<Vec<_>,_>>()?
    };
    tx.commit()?;
    Ok(
        json!({"day":day.to_string(),"phase":roadmap.as_ref().and_then(|r| r["phase_vi"].as_str()).unwrap_or(phase),"days_remaining":days,"gap_estimate":gap,"tasks":tasks,"roadmap":roadmap}),
    )
}
async fn plan(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    if crate::api::active_exam(&s.db.conn(), u)? == Some(Exam::Hsk) {
        return Err(ApiError::bad_request(
            "Kế hoạch ngày cũ chỉ dành cho TOEIC/IELTS; HSK dùng Lộ trình",
        ));
    }
    if crate::api::active_exam(&s.db.conn(), u)? == Some(Exam::Jlpt) {
        return Err(ApiError::bad_request(
            "Kế hoạch ngày cũ chỉ dành cho TOEIC/IELTS; JLPT dùng Lộ trình",
        ));
    }
    if crate::api::active_exam(&s.db.conn(), u)? == Some(Exam::Topik) {
        return Err(ApiError::bad_request(
            "Kế hoạch ngày cũ chỉ dành cho TOEIC/IELTS; TOPIK dùng Lộ trình",
        ));
    }
    Ok(Json(make_plan(&s, u, true)?))
}
async fn plan_done(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    if s.db.conn().execute_cached(
        "UPDATE plan_tasks SET done=1 WHERE id=?1 AND user_id=?2",
        params![id, u],
    )? == 0
    {
        return Err(ApiError::not_found());
    }
    Ok(Json(json!({"ok":true})))
}
async fn dashboard(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let plan = make_plan(&s, u, false)?;
    let c = s.db.conn();
    let profile=c.query_row_cached("SELECT exam,target,est_listening,est_reading,est_writing,est_speaking,diagnostic_done,daily_minutes FROM profiles WHERE user_id=?1",[u],|r|Ok(json!({"exam":r.get::<_,String>(0)?,"target":r.get::<_,f64>(1)?,"listening":r.get::<_,Option<f64>>(2)?,"reading":r.get::<_,Option<f64>>(3)?,"writing":r.get::<_,Option<f64>>(4)?,"speaking":r.get::<_,Option<f64>>(5)?,"diagnostic_done":r.get::<_,bool>(6)?,"daily_minutes":r.get::<_,i64>(7)?}))).optional()?;
    let mut st = c.prepare_cached(
        "SELECT day,seconds FROM activity WHERE user_id=?1 ORDER BY day DESC LIMIT 120",
    )?;
    let activity = st
        .query_map([u], |r| {
            Ok(json!({"day":r.get::<_,String>(0)?,"seconds":r.get::<_,i64>(1)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut streak = 0;
    let mut expected = chrono::Local::now().date_naive();
    if activity
        .first()
        .is_some_and(|a| a["day"] != json!(expected.to_string()))
    {
        expected -= chrono::Duration::days(1)
    }
    for a in &activity {
        if a["day"] == json!(expected.to_string()) {
            streak += 1;
            expected -= chrono::Duration::days(1)
        } else {
            break;
        }
    }
    let mut st=c.prepare_cached("SELECT skill_tag,section,rating,n,correct FROM mastery WHERE user_id=?1 AND exam=(SELECT exam FROM profiles WHERE user_id=?1) ORDER BY rating LIMIT 8")?;
    let weak=st.query_map([u],|r|Ok(json!({"skill_tag":r.get::<_,String>(0)?,"section":r.get::<_,String>(1)?,"rating":r.get::<_,f64>(2)?,"n":r.get::<_,i64>(3)?,"correct":r.get::<_,i64>(4)?})))?.collect::<Result<Vec<_>,_>>()?;
    let current_exam = profile
        .as_ref()
        .and_then(|p| p["exam"].as_str())
        .and_then(Exam::parse);
    let mut cards = c.prepare_cached(
        "SELECT word,entry_json,exam FROM review_cards WHERE user_id=?1 AND due_at<=?2",
    )?;
    let srs = cards
        .query_map(params![u, db::today()], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .iter()
        .filter(|(word, entry, exam)| {
            current_exam.is_some_and(|current| {
                if entry.is_some() {
                    exam.as_deref() == Some(current.as_str())
                } else {
                    s.library
                        .word(word)
                        .is_some_and(|word| word.exam.matches(current))
                }
            })
        })
        .count();
    let errors = errors_due(&c, u)?;
    let mut st=c.prepare_cached("SELECT reason,COUNT(*) FROM reflections WHERE user_id=?1 GROUP BY reason ORDER BY COUNT(*) DESC")?;
    let reflections = st
        .query_map([u], |r| {
            Ok(json!({"reason":r.get::<_,String>(0)?,"count":r.get::<_,i64>(1)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let overall = profile.as_ref().and_then(|p| {
        if p["exam"] != "ielts" {
            return None;
        }
        Some(crate::scoring::overall([
            p["listening"].as_f64()?,
            p["reading"].as_f64()?,
            p["writing"].as_f64()?,
            p["speaking"].as_f64()?,
        ]))
    });
    let mut st = c.prepare_cached(
        "SELECT category,n FROM dictation_categories WHERE user_id=?1 AND lang=?2 ORDER BY n DESC",
    )?;
    let lang = current_exam.map_or("en", Exam::lang);
    let dictation_errors = st
        .query_map(params![u, lang], |r| {
            Ok(json!({"category":r.get::<_,String>(0)?,"count":r.get::<_,i64>(1)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut st = c.prepare_cached(
        "SELECT category,count FROM error_profile WHERE user_id=?1 ORDER BY count DESC LIMIT 8",
    )?;
    let error_profile = st
        .query_map([u], |r| {
            Ok(json!({"category":r.get::<_,String>(0)?,"count":r.get::<_,i64>(1)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut st = c.prepare_cached("SELECT item_id,mode,seconds,words,finished_at FROM study_sessions WHERE user_id=?1 AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 20")?;
    let study = st.query_map([u],|r|Ok(json!({"item_id":r.get::<_,String>(0)?,"mode":r.get::<_,String>(1)?,"seconds":r.get::<_,i64>(2)?,"words":r.get::<_,i64>(3)?,"finished_at":r.get::<_,String>(4)?})))?.collect::<Result<Vec<_>,_>>()?;
    // Leeches sit outside review rotation, so they are not "due" (as in /api/courses).
    let leeches = crate::srs::leech_ids(&c, u, lang)?;
    let mut st =
        c.prepare_cached("SELECT word_id,due_at FROM course_cards WHERE user_id=?1 AND lang=?2")?;
    let (mut learned, mut due) = (0, 0);
    let now = chrono::Utc::now().timestamp();
    for row in st.query_map(params![u, lang], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })? {
        let (word, due_at) = row?;
        learned += 1;
        due += i64::from(due_at <= now && !leeches.contains(&word));
    }
    let courses = json!({"learned":learned,"due":due});
    // SM-2 flashcards are English-only; zh/ja use FSRS course cards.
    let sm2 = if lang == "en" { srs as i64 } else { 0 };
    let due_all = json!({"fsrs":due,"sm2":sm2,"total":due + sm2});
    let has_roadmap = match current_exam {
        Some(e) => c.query_row_cached(
            "SELECT EXISTS(SELECT 1 FROM roadmaps WHERE user_id=?1 AND exam=?2)",
            params![u, e.as_str()],
            |r| r.get::<_, bool>(0),
        )?,
        None => false,
    };
    Ok(Json(
        json!({"profile":profile,"overall_estimate":overall,"estimate_scales":{"listening":"TOEIC5–495 hoặc IELTS0–9 theo kỳ thi","reading":"TOEIC5–495 hoặc IELTS0–9 theo kỳ thi","writing":"0–9 text proxy; không phải TOEIC0–200 hoặc band giám khảo","speaking":"0–9 text proxy; thiếu đo phát âm, không phải band Speaking đầy đủ"},"overall_note_vi":"IELTS overall tham khảo kết hợp L/R và hai text proxy W/S; chưa đo phát âm, không thay thế chấm thi.","estimated":true,"streak":streak,"activity":activity,"weak_tags":weak,"srs_due":srs,"errors_due":errors,"plan":plan,"reflections":reflections,"error_profile":error_profile,"dictation_errors":dictation_errors,"study":study,"courses":courses,"due":due_all,"has_roadmap":has_roadmap,"habits":crate::habits::brief(&c,u,crate::reports::today())?,"session":crate::session::brief(&c,u,current_exam)?}),
    ))
}
#[derive(Deserialize)]
struct ResourceQuery {
    exam: Exam,
    skill: Option<Skill>,
    kind: Option<String>,
    q: Option<String>,
}
async fn resources(
    State(s): State<AppState>,
    _: CurrentUser,
    Query(q): Query<ResourceQuery>,
) -> Json<Value> {
    let resources: Vec<_> = s
        .library
        .resources
        .iter()
        .filter(|r| {
            r.exam.matches(q.exam)
                && q.skill
                    .is_none_or(|sk| r.skill == sk || r.skill == Skill::General)
                && q.kind.as_ref().is_none_or(|k| &r.kind == k)
                && q.q.as_ref().is_none_or(|q| {
                    format!("{} {} {}", r.title, r.provider, r.description_vi)
                        .to_lowercase()
                        .contains(&q.to_lowercase())
                })
        })
        .collect();
    Json(json!({"total":resources.len(),"resources":resources}))
}

#[derive(Deserialize)]
struct StudyQuery {
    exam: Exam,
    skill: Skill,
    level: Option<u8>,
    /// HSK only: items up to this HSK level (7 = the shared 7–9 paper).
    hsk_level: Option<u8>,
}
async fn study_materials(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<StudyQuery>,
) -> Result<Json<Value>, ApiError> {
    let locked = crate::tests_api::locked_items(&s.db.conn(), u)?;
    let mut items: Vec<_> = s
        .library
        .items
        .iter()
        .filter(|it| {
            !it.foundation
                && !locked.contains(&it.id)
                // Extensive reading is shared across exams of one language only.
                && (it.exam == q.exam
                    || (it.id.starts_with("extensive-") && it.exam.lang() == q.exam.lang()))
                && it.skill == q.skill
                && q.level.is_none_or(|level| it.level <= level)
                && q.hsk_level.is_none_or(|cap| {
                    it.hsk_level.is_none_or(|h| h.min(7) <= cap.min(7))
                })
                && (!it.passages.is_empty() || !it.audio_script.is_empty())
        })
        .collect();
    items.sort_by_key(|it| (!it.id.starts_with("extensive-"), it.level));
    Ok(Json(
        json!({"items":items.into_iter().take(100).map(content::item_public).collect::<Vec<_>>()}),
    ))
}
#[derive(Deserialize)]
struct StudyStart {
    item_id: String,
    mode: String,
}
async fn start_study(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<StudyStart>,
) -> Result<Json<Value>, ApiError> {
    let item = s.library.item(&i.item_id).ok_or_else(ApiError::not_found)?;
    if !["extensive", "skim", "scan"].contains(&i.mode.as_str())
        || !matches!(item.skill, Skill::Reading | Skill::Listening)
    {
        return Err(ApiError::bad_request(
            "Chọn extensive/skim/scan và bài Nghe/Đọc",
        ));
    }
    let c = s.db.conn();
    crate::tests_api::ensure_unlocked(&c, u, &item.id)?;
    let now = chrono::Utc::now().timestamp();
    c.execute_cached(
        "INSERT INTO study_sessions(user_id,item_id,mode,started_at) VALUES(?1,?2,?3,?4)",
        params![u, item.id, i.mode, now],
    )?;
    Ok(Json(json!({"id":c.last_insert_rowid(),"started_at":now})))
}
#[derive(Deserialize)]
struct StudyFinish {
    seconds: u32,
}
async fn finish_study(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<StudyFinish>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let row: Option<(String,i64,Option<i64>,Option<i64>)> = tx.query_row_cached("SELECT item_id,started_at,seconds,words FROM study_sessions WHERE id=?1 AND user_id=?2",params![id,u],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional()?;
    let (item_id, started, old_seconds, old_words) = row.ok_or_else(ApiError::not_found)?;
    let item = s.library.item(&item_id).ok_or_else(ApiError::not_found)?;
    // Japanese counts 文字 (kana + kanji); units() would see a kana run as one word.
    let count = |t: &str| {
        if item.exam == Exam::Jlpt {
            crate::ja::text::count_chars(t) as i64
        } else {
            tokens(t).len() as i64
        }
    };
    let words = old_words.unwrap_or_else(|| {
        if item.skill == Skill::Listening {
            item.audio_script.iter().map(|p| count(&p.text)).sum()
        } else {
            item.passages.iter().map(|p| count(&p.text)).sum()
        }
    });
    let seconds = old_seconds.unwrap_or(
        i.seconds
            .min(7200)
            .min((chrono::Utc::now().timestamp() - started).max(0) as u32) as i64,
    );
    if old_seconds.is_none() {
        if seconds == 0 {
            return Err(ApiError::bad_request("Phiên học cần ít nhất một giây"));
        }
        tx.execute_cached(
            "UPDATE study_sessions SET seconds=?1,words=?2,finished_at=datetime('now') WHERE id=?3",
            params![seconds, words, id],
        )?;
        tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),seconds])?;
    }
    tx.commit()?;
    Ok(Json(
        json!({"id":id,"seconds":seconds,"words":words,"wpm":words as f64*60.0/seconds.max(1) as f64,
            "unit":if item.exam.lang()!="en" {"char"} else {"word"},"cpm":words as f64*60.0/seconds.max(1) as f64}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sm2_schedule_and_reset() {
        let (e, i, r) = sm2(2.5, 0, 0, 5);
        assert_eq!((i, r), (1, 1));
        let (e, i, r) = sm2(e, i, r, 5);
        assert_eq!((i, r), (6, 2));
        assert!(sm2(e, i, r, 5).1 >= 16);
        assert_eq!(sm2(1.3, 30, 5, 0), (1.3, 1, 0));
    }
    #[test]
    fn diff_aligns_insertions_and_endings() {
        let r = word_diff("She walks to the office", "she walk to office");
        assert_eq!(r["diff"][1]["category"], "ending_spelling");
        assert_eq!(r["diff"][3]["category"], "missing_function_word");
    }
}
