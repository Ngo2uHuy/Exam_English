use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Item, Skill},
    db, scoring,
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use rand::seq::SliceRandom;
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/tests", get(history).post(start))
        .route("/api/tests/{id}", get(get_test))
        .route("/api/tests/{id}/draft", put(draft))
        .route("/api/tests/{id}/audio", post(audio))
        .route("/api/tests/{id}/submit", post(submit))
}
#[derive(Deserialize)]
struct HistoryQuery {
    exam: Exam,
    #[serde(default)]
    offset: u32,
}
async fn history(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<HistoryQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let total: i64 = c.query_row("SELECT COUNT(*) FROM attempts WHERE user_id=?1 AND exam=?2 AND kind IN ('mock_full','mock_mini','diagnostic')",params![u,q.exam.as_str()],|r|r.get(0))?;
    let mut stmt=c.prepare("SELECT id,kind,skill,started_at,finished_at,total,correct,deadline FROM attempts WHERE user_id=?1 AND exam=?2 AND kind IN ('mock_full','mock_mini','diagnostic') ORDER BY id DESC LIMIT 20 OFFSET ?3")?;
    let rows=stmt.query_map(params![u,q.exam.as_str(),q.offset],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"kind":r.get::<_,String>(1)?,"skill":r.get::<_,Option<String>>(2)?,"started_at":r.get::<_,String>(3)?,"finished_at":r.get::<_,Option<String>>(4)?,"total":r.get::<_,i64>(5)?,"correct":r.get::<_,i64>(6)?,"deadline":r.get::<_,Option<i64>>(7)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(
        json!({"attempts":rows,"total":total,"offset":q.offset,"limit":20}),
    ))
}
#[derive(Deserialize)]
struct Start {
    exam: Exam,
    #[serde(default = "combined_skill")]
    skill: Skill,
    mode: String,
}
fn combined_skill() -> Skill {
    Skill::General
}
type Answers = HashMap<String, HashMap<String, String>>;
#[derive(Deserialize)]
struct Input {
    #[serde(default)]
    answers: Answers,
}

fn select_exact<'a>(items: &[&'a Item], target: usize) -> Option<Vec<&'a Item>> {
    let mut paths: Vec<Option<Vec<usize>>> = vec![None; target + 1];
    paths[0] = Some(vec![]);
    for (idx, item) in items.iter().enumerate() {
        let n = item.questions.len();
        if n == 0 || n > target {
            continue;
        }
        for sum in (n..=target).rev() {
            if paths[sum].is_none()
                && let Some(p) = &paths[sum - n]
            {
                let mut next = p.clone();
                next.push(idx);
                paths[sum] = Some(next)
            }
        }
    }
    paths[target]
        .as_ref()
        .map(|ids| ids.iter().map(|&i| items[i]).collect())
}
fn select_items<'a>(s: &'a AppState, i: &Start) -> Result<Vec<&'a Item>, ApiError> {
    if i.skill == Skill::General {
        let mut items = select_items(
            s,
            &Start {
                exam: i.exam,
                skill: Skill::Listening,
                mode: i.mode.clone(),
            },
        )?;
        items.extend(select_items(
            s,
            &Start {
                exam: i.exam,
                skill: Skill::Reading,
                mode: i.mode.clone(),
            },
        )?);
        return Ok(items);
    }
    let mut available: Vec<_> = s
        .library
        .items_in(i.exam, Some(i.skill), None)
        .filter(|item| !item.id.starts_with("extensive-"))
        .collect();
    available.shuffle(&mut rand::rng());
    if i.mode == "full" {
        if i.exam == Exam::Hsk {
            return Err(ApiError(
                StatusCode::CONFLICT,
                "Đề full HSK chờ blueprint đã đối chiếu đề mẫu (Đợt 4)".into(),
            ));
        }
        if i.exam == Exam::Ielts {
            let required = if i.skill == Skill::Listening {
                vec!["section1", "section2", "section3", "section4"]
            } else {
                vec!["passage1", "passage2", "passage3"]
            };
            for group in s.library.test_ids(i.exam) {
                let items: Vec<_> = available
                    .iter()
                    .copied()
                    .filter(|x| x.test_id.as_deref() == Some(&group))
                    .collect();
                if items.iter().map(|x| x.questions.len()).sum::<usize>() == 40
                    && required
                        .iter()
                        .all(|sec| items.iter().any(|x| &x.section == sec))
                {
                    return Ok(items);
                }
            }
            return Err(ApiError(StatusCode::CONFLICT,"Chưa đủ một đề IELTS đồng bộ 40 câu và đủ section; chọn mini hoặc thêm bộ JSON có cùng test_id rồi validate.".into()));
        }
        let required = if i.skill == Skill::Listening {
            vec![("part1", 6), ("part2", 25), ("part3", 39), ("part4", 30)]
        } else {
            vec![
                ("part5", 30),
                ("part6", 16),
                ("part7_single", 29),
                ("part7_multi", 25),
            ]
        };
        let mut result = vec![];
        for (section, count) in required {
            let candidates: Vec<_> = available
                .iter()
                .copied()
                .filter(|x| x.section == section)
                .collect();
            let group=select_exact(&candidates,count).ok_or_else(||ApiError(StatusCode::CONFLICT,format!("Chưa ghép đủ {count} câu {section} nguyên bài; chọn mini hoặc bổ sung content JSON, chạy validate trước khi thi full.")))?;
            result.extend(group)
        }
        Ok(result)
    } else {
        let mut result = vec![];
        let mut total = 0;
        let sections: Vec<_> = content::SECTIONS
            .iter()
            .filter(|x| x.exam == i.exam && x.skill == i.skill)
            .collect();
        for section in sections {
            if let Some(item) = available.iter().find(|it| it.section == section.code) {
                result.push(*item);
                total += item.questions.len();
            }
        }
        let target = if i.mode == "diagnostic" { 12 } else { 20 };
        for item in available {
            if total >= target {
                break;
            }
            if !result.iter().any(|old| old.id == item.id) {
                total += item.questions.len();
                result.push(item)
            }
        }
        if result.is_empty() {
            return Err(ApiError(
                StatusCode::CONFLICT,
                "Chưa có nội dung cho kỹ năng này".into(),
            ));
        }
        Ok(result)
    }
}
// Official paper order (Listening before Reading, TOEIC Part 7 single before multi);
// sorting section codes alphabetically would put IELTS passages before sections.
fn exam_order(it: &Item) -> usize {
    content::SECTIONS
        .iter()
        .position(|x| x.exam == it.exam && x.skill == it.skill && x.code == it.section)
        .unwrap_or(usize::MAX)
}
fn public_item(item: &Item, reveal: bool) -> Value {
    let mut v = content::item_public(item);
    if !reveal {
        v["audio_script"] = json!([]);
        v["audio_file"] = Value::Null;
        if item.options_audio_only
            && let Some(qs) = v["questions"].as_array_mut()
        {
            for q in qs {
                q["prompt"] = json!("");
                q["options"] = json!([]);
            }
        }
    }
    v
}
async fn start(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<Start>,
) -> Result<Json<Value>, ApiError> {
    if !matches!(i.skill, Skill::Listening | Skill::Reading | Skill::General)
        || !["mini", "full", "diagnostic"].contains(&i.mode.as_str())
    {
        return Err(ApiError::bad_request(
            "Mode mini/full/diagnostic và kỹ năng listening/reading",
        ));
    }
    let profile: Option<(String, f64)> =
        s.db.conn()
            .query_row(
                "SELECT exam,target FROM profiles WHERE user_id=?1",
                [u],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
    let Some((exam, target)) = profile.filter(|(exam, _)| exam == i.exam.as_str()) else {
        return Err(ApiError::bad_request("Lưu hồ sơ đúng kỳ thi trước"));
    };
    // Item selection below is TOEIC/IELTS-shaped and ignores hsk_level; Đợt 4 builds HSK papers.
    if exam == Exam::Hsk.as_str() {
        return Err(ApiError::bad_request(
            "Thi thử và chẩn đoán HSK sẽ có khi blueprint đề được đối chiếu (Đợt 4)",
        ));
    }
    let paper = crate::zh::blueprint::paper(target as u8);
    let mut items = select_items(&s, &i)?;
    items.sort_by_key(|it| exam_order(it));
    let duration = match (i.exam, i.skill, i.mode.as_str()) {
        (_, Skill::General, "diagnostic") => 1800,
        (_, Skill::General, "mini") => 2400,
        (Exam::Toeic, Skill::General, _) => 7200,
        (Exam::Ielts, Skill::General, _) => 6000,
        (Exam::Hsk, Skill::General, _) => i64::from(paper.listening_min + paper.reading_min) * 60,
        (_, _, "diagnostic") => 1800,
        (_, _, "mini") => 1200,
        (Exam::Toeic, Skill::Listening, _) => 2700,
        (Exam::Toeic, _, _) => 4500,
        (Exam::Ielts, Skill::Listening, _) => 2400,
        (Exam::Ielts, _, _) => 3600,
        (Exam::Hsk, Skill::Listening, _) => i64::from(paper.listening_min) * 60,
        (Exam::Hsk, _, _) => i64::from(paper.reading_min) * 60,
    };
    let deadline = chrono::Utc::now().timestamp() + duration;
    let ids: Vec<_> = items.iter().map(|x| x.id.clone()).collect();
    let kind = if i.mode == "diagnostic" {
        "diagnostic".into()
    } else {
        format!("mock_{}", i.mode)
    };
    let id = {
        let c = s.db.conn();
        c.execute("INSERT INTO attempts(user_id,kind,exam,skill,section,items_json,duration_sec,deadline) VALUES(?1,?2,?3,?4,'mixed',?5,?6,?7)",params![u,kind,i.exam.as_str(),i.skill.as_str(),json!(ids).to_string(),duration,deadline])?;
        c.last_insert_rowid()
    };
    view(&s, u, id)
}
/// Items in a test the learner is still sitting. Practice, study, dictation and the error
/// notebook would otherwise reveal their transcripts and answers mid-test.
pub fn locked_items(
    c: &rusqlite::Connection,
    u: i64,
) -> Result<std::collections::HashSet<String>, ApiError> {
    let mut stmt = c.prepare("SELECT items_json FROM attempts WHERE user_id=?1 AND kind IN ('mock_mini','mock_full','diagnostic') AND score_json IS NULL AND deadline>unixepoch('now')")?;
    let mut locked = std::collections::HashSet::new();
    for ids in stmt.query_map([u], |r| r.get::<_, String>(0))? {
        locked.extend(serde_json::from_str::<Vec<String>>(&ids?)?);
    }
    Ok(locked)
}
pub fn ensure_unlocked(c: &rusqlite::Connection, u: i64, item_id: &str) -> Result<(), ApiError> {
    if locked_items(c, u)?.contains(item_id) {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Bài này đang nằm trong đề thi chưa nộp; nộp đề trước rồi luyện lại.".into(),
        ));
    }
    Ok(())
}
struct Record {
    ids: Vec<String>,
    score: Option<Value>,
    deadline: i64,
    draft: Answers,
    exam: Exam,
    skill: Skill,
    kind: String,
    duration: i64,
}
// Combined full mocks have a fixed listening window followed by reading.
// Derive windows from persisted timestamps so reloads cannot reset either clock.
fn section_window(r: &Record, skill: Skill) -> (i64, i64) {
    let start = r.deadline - r.duration;
    if r.kind != "mock_full" || r.skill != Skill::General {
        return (start, r.deadline);
    }
    let split = start
        + match r.exam {
            Exam::Toeic => 2700,
            Exam::Ielts => 2400,
            Exam::Hsk => crate::zh::blueprint::listening_seconds(r.duration),
        };
    if skill == Skill::Listening {
        (start, split)
    } else {
        (split, r.deadline)
    }
}
fn active_answers(
    s: &AppState,
    r: &Record,
    input: &Answers,
    now: i64,
) -> Result<Answers, ApiError> {
    validate(s, r, input)?;
    let mut result = r.draft.clone();
    for id in &r.ids {
        let item = s.library.item(id).ok_or_else(ApiError::not_found)?;
        let (start, end) = section_window(r, item.skill);
        if now >= start
            && now < end
            && let Some(answers) = input.get(id)
        {
            result.insert(id.clone(), answers.clone());
        }
        // Keep the saved snapshot for locked sections. Late/out-of-order network
        // requests must not overwrite answers after their section deadline.
    }
    Ok(result)
}
fn record(c: &rusqlite::Connection, u: i64, id: i64) -> Result<Record, ApiError> {
    type AttemptRecord = (
        String,
        Option<String>,
        i64,
        String,
        String,
        String,
        String,
        i64,
    );
    let row:Option<AttemptRecord>=c.query_row("SELECT items_json,score_json,deadline,draft_json,exam,skill,kind,duration_sec FROM attempts WHERE id=?1 AND user_id=?2 AND kind IN ('mock_mini','mock_full','diagnostic')",params![id,u],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?))).optional()?;
    let (ids, score, deadline, draft, exam, skill, kind, duration) =
        row.ok_or_else(ApiError::not_found)?;
    Ok(Record {
        ids: serde_json::from_str(&ids)?,
        score: score.map(|v| serde_json::from_str(&v)).transpose()?,
        deadline,
        draft: serde_json::from_str(&draft)?,
        exam: Exam::parse(&exam).ok_or_else(|| ApiError::internal("exam"))?,
        skill: Skill::parse(&skill).ok_or_else(|| ApiError::internal("skill"))?,
        kind,
        duration,
    })
}
fn validate(s: &AppState, r: &Record, input: &Answers) -> Result<(), ApiError> {
    for (item_id, answers) in input {
        if !r.ids.contains(item_id) {
            return Err(ApiError::bad_request("Item không thuộc bài thi"));
        }
        let it = s.library.item(item_id).ok_or_else(ApiError::not_found)?;
        if answers
            .iter()
            .any(|(id, a)| a.len() > 1000 || !it.questions.iter().any(|q| &q.id == id))
        {
            return Err(ApiError::bad_request("Câu trả lời không hợp lệ"));
        }
    }
    Ok(())
}
fn view(s: &AppState, u: i64, id: i64) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let mut r = record(&tx, u, id)?;
    if r.score.is_none() && chrono::Utc::now().timestamp() >= r.deadline {
        let result = finish(s, &tx, u, id, &r, &r.draft, true)?;
        r.score = Some(result)
    }
    let claimed = {
        let mut st = tx.prepare("SELECT item_id FROM audio_claims WHERE attempt_id=?1")?;
        st.query_map([id], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?
    };
    let windows: Vec<_> = [Skill::Listening, Skill::Reading]
        .into_iter()
        .filter(|skill| r.skill == Skill::General || r.skill == *skill)
        .map(|skill| {
            let (start, end) = section_window(&r, skill);
            json!({"skill":skill,"starts_at":start,"deadline":end})
        })
        .collect();
    let result = json!({"attempt_id":id,"exam":r.exam,"skill":r.skill,"mode":r.kind,"deadline":r.deadline,"server_now":chrono::Utc::now().timestamp(),"duration_sec":r.duration,"section_windows":windows,"answers":r.draft,"audio_claimed":claimed,"items":r.ids.iter().filter_map(|id|s.library.item(id)).map(|it|public_item(it,r.score.is_some())).collect::<Vec<_>>(),"result":r.score});
    tx.commit()?;
    Ok(Json(result))
}
async fn get_test(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    view(&s, u, id)
}
async fn draft(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<Input>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let r = record(&tx, u, id)?;
    if r.score.is_some() || chrono::Utc::now().timestamp() >= r.deadline {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Bài thi đã hết giờ hoặc đã nộp".into(),
        ));
    }
    let answers = active_answers(&s, &r, &i.answers, chrono::Utc::now().timestamp())?;
    tx.execute(
        "UPDATE attempts SET draft_json=?1 WHERE id=?2 AND user_id=?3",
        params![json!(answers).to_string(), id, u],
    )?;
    tx.commit()?;
    Ok(Json(
        json!({"saved":true,"deadline":r.deadline,"answers":answers}),
    ))
}
#[derive(Deserialize)]
struct Audio {
    item_id: String,
}
async fn audio(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<Audio>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let r = record(&tx, u, id)?;
    if r.score.is_some() || chrono::Utc::now().timestamp() >= r.deadline {
        return Err(ApiError(StatusCode::CONFLICT, "Bài thi đã kết thúc".into()));
    }
    if !r.ids.contains(&i.item_id) {
        return Err(ApiError::not_found());
    }
    let it = s.library.item(&i.item_id).ok_or_else(ApiError::not_found)?;
    if it.skill != Skill::Listening {
        return Err(ApiError::bad_request("Item không có audio"));
    }
    let (start, end) = section_window(&r, it.skill);
    let now = chrono::Utc::now().timestamp();
    if now < start || now >= end {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Phần Nghe đang khóa hoặc đã hết giờ".into(),
        ));
    }
    if tx.execute(
        "INSERT OR IGNORE INTO audio_claims(attempt_id,item_id) VALUES(?1,?2)",
        params![id, i.item_id],
    )? == 0
    {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Audio đã được cấp một lần cho bài này".into(),
        ));
    }
    tx.commit()?;
    Ok(Json(
        json!({"audio_script":it.audio_script,"questions":if it.options_audio_only{content::item_public(it)["questions"].clone()}else{json!([])},"note_vi":"Audio TTS cấp một lần; trình duyệt không thể ngăn lưu hoặc ghi lại âm thanh."}),
    ))
}
async fn submit(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<Input>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let r = record(&tx, u, id)?;
    if let Some(score) = r.score {
        return Ok(Json(score));
    }
    let expired = chrono::Utc::now().timestamp() >= r.deadline;
    let answers = if expired {
        r.draft.clone()
    } else {
        active_answers(&s, &r, &i.answers, chrono::Utc::now().timestamp())?
    };
    let result = finish(&s, &tx, u, id, &r, &answers, expired)?;
    tx.commit()?;
    Ok(Json(result))
}
fn finish(
    s: &AppState,
    c: &rusqlite::Connection,
    u: i64,
    id: i64,
    r: &Record,
    answers: &Answers,
    expired: bool,
) -> Result<Value, ApiError> {
    let mut correct = 0;
    let mut total = 0;
    let mut raw: HashMap<Skill, (usize, usize)> = HashMap::new();
    let mut feedback = vec![];
    for item_id in &r.ids {
        let it = s.library.item(item_id).ok_or_else(ApiError::not_found)?;
        for q in &it.questions {
            let response = answers
                .get(item_id)
                .and_then(|a| a.get(&q.id))
                .map(String::as_str)
                .unwrap_or("");
            let ok = q.is_correct(response);
            total += 1;
            correct += usize::from(ok);
            let counts = raw.entry(it.skill).or_default();
            counts.0 += usize::from(ok);
            counts.1 += 1;
            c.execute("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",params![id,u,it.id,q.id,it.exam.as_str(),it.section,q.skill_tag,it.level,response,ok])?;
            if !ok {
                c.execute("INSERT INTO error_log(user_id,item_id,question_id,last_response,due_at) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(user_id,item_id,question_id) DO UPDATE SET last_response=excluded.last_response,due_at=excluded.due_at,stage=0,resolved=0,wrong_count=wrong_count+1",params![u,it.id,q.id,response,db::after_days(1)])?;
            }
            let rating:f64=c.query_row("SELECT rating FROM mastery WHERE user_id=?1 AND exam=?2 AND section=?3 AND skill_tag=?4",params![u,it.exam.as_str(),it.section,q.skill_tag],|r|r.get(0)).optional()?.unwrap_or(2.5);
            let expected = 1.0 / (1.0 + (f64::from(it.level) - rating).exp());
            let next = (rating + 0.4 * (f64::from(ok) - expected)).clamp(0.0, 5.0);
            c.execute("INSERT INTO mastery(user_id,exam,section,skill_tag,rating,n,correct) VALUES(?1,?2,?3,?4,?5,1,?6) ON CONFLICT(user_id,exam,section,skill_tag) DO UPDATE SET rating=excluded.rating,n=n+1,correct=mastery.correct+excluded.correct",params![u,it.exam.as_str(),it.section,q.skill_tag,next,ok])?;
            feedback.push(json!({"item_id":it.id,"id":q.id,"response":response,"correct":ok,"answer":q.answer_display(),"evidence":q.evidence,"explanation_vi":q.explanation_vi,"trap_vi":q.trap_vi,"skill_tag":q.skill_tag}));
        }
    }
    let mut scores = serde_json::Map::new();
    for (skill, (correct, total)) in &raw {
        scores.insert(skill.as_str().into(),json!({"correct":correct,"total":total,"score":scoring::estimate(r.exam,*skill,*correct,*total)}));
    }
    let score = if r.skill != Skill::General {
        json!(scoring::estimate(r.exam, r.skill, correct, total))
    } else {
        json!({"value":match r.exam {Exam::Toeic | Exam::Hsk => Some(scores.values().filter_map(|v|v["score"]["value"].as_f64()).sum::<f64>()), Exam::Ielts => None},"estimated":true,"note_vi":"Mô phỏng Nghe + Đọc; chưa áp giới hạn chuyển phần riêng. IELTS overall chỉ có khi đủ bốn kỹ năng."})
    };
    let elapsed = (chrono::Utc::now().timestamp() - (r.deadline - r.duration)).clamp(0, r.duration);
    let result = json!({"attempt_id":id,"exam":r.exam,"skill":r.skill,"mode":r.kind,"correct":correct,"total":total,"score":score,"scores":scores,"feedback":feedback,"expired":expired,"elapsed_sec":elapsed,"note_vi":"Điểm ước tính từ bộ tự biên soạn; không phải điểm thi chính thức."});
    c.execute("UPDATE attempts SET finished_at=datetime('now'),total=?1,correct=?2,score_json=?3,draft_json=?4 WHERE id=?5 AND user_id=?6",params![total as i64,correct as i64,result.to_string(),json!(answers).to_string(),id,u])?;
    if r.kind == "diagnostic" {
        for (skill, (correct, total)) in raw {
            let sql = if skill == Skill::Listening {
                "UPDATE exam_profiles SET est_listening=?1 WHERE user_id=?2 AND exam=?3"
            } else {
                "UPDATE exam_profiles SET est_reading=?1 WHERE user_id=?2 AND exam=?3"
            };
            c.execute(
                sql,
                params![
                    scoring::estimate(r.exam, skill, correct, total).value,
                    u,
                    r.exam.as_str()
                ],
            )?;
        }
        crate::production::update_diagnostic(c, u)?;
    }
    c.execute("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),elapsed])?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_unsubmitted_running_tests_lock_items() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let c = db.conn();
        c.execute(
            "INSERT INTO users(username,display_name,password_hash) VALUES('u','u','x')",
            [],
        )
        .unwrap();
        let add = |items: &str, deadline: &str, score: Option<&str>| {
            c.execute(&format!("INSERT INTO attempts(user_id,kind,exam,skill,items_json,deadline,score_json) VALUES(1,'mock_mini','toeic','listening',?1,{deadline},?2)"),params![items,score]).unwrap();
        };
        add(r#"["running"]"#, "unixepoch('now')+600", None);
        add(r#"["submitted"]"#, "unixepoch('now')+600", Some("{}"));
        add(r#"["expired"]"#, "unixepoch('now')-1", None);
        let locked = locked_items(&c, 1).unwrap();
        assert_eq!(locked.into_iter().collect::<Vec<_>>(), ["running"]);
        assert!(ensure_unlocked(&c, 1, "running").is_err());
        assert!(ensure_unlocked(&c, 1, "submitted").is_ok());
        assert!(locked_items(&c, 2).unwrap().is_empty());
    }
    #[test]
    fn exact_selection_never_truncates_items() {
        let (lib, _) = content::Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/library"),
        );
        let items: Vec<_> = lib.items.iter().collect();
        assert!(select_exact(&items, 10000).is_none());
        if let Some(it) = items.first() {
            assert_eq!(
                select_exact(&items, it.questions.len())
                    .unwrap()
                    .iter()
                    .map(|i| i.questions.len())
                    .sum::<usize>(),
                it.questions.len()
            );
        }
    }
    #[test]
    fn items_follow_official_paper_order() {
        let item = |exam: &str, skill: &str, section: &str| -> Item {
            serde_json::from_value(json!({"id":section,"exam":exam,"skill":skill,"section":section,"level":1,"title":"t","questions":[]})).unwrap()
        };
        let mut ielts = [
            item("ielts", "reading", "passage1"),
            item("ielts", "listening", "section2"),
            item("ielts", "listening", "section1"),
        ];
        ielts.sort_by_key(exam_order);
        assert_eq!(
            ielts.map(|i| i.section),
            ["section1", "section2", "passage1"]
        );
        let mut toeic = [
            item("toeic", "reading", "part7_multi"),
            item("toeic", "reading", "part7_single"),
            item("toeic", "listening", "part4"),
        ];
        toeic.sort_by_key(exam_order);
        assert_eq!(
            toeic.map(|i| i.section),
            ["part4", "part7_single", "part7_multi"]
        );
    }
    #[test]
    fn combined_full_section_boundaries_survive_reload() {
        let mut record = Record {
            ids: vec![],
            score: None,
            deadline: 17200,
            draft: Answers::new(),
            exam: Exam::Toeic,
            skill: Skill::General,
            kind: "mock_full".into(),
            duration: 7200,
        };
        assert_eq!(section_window(&record, Skill::Listening), (10000, 12700));
        assert_eq!(section_window(&record, Skill::Reading), (12700, 17200));
        record.exam = Exam::Ielts;
        record.duration = 6000;
        record.deadline = 16000;
        assert_eq!(section_window(&record, Skill::Listening), (10000, 12400));
        assert_eq!(section_window(&record, Skill::Reading), (12400, 16000));
        record.kind = "mock_mini".into();
        assert_eq!(section_window(&record, Skill::Reading), (10000, 16000));
    }
}
