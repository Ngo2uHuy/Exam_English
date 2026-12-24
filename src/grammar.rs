//! Retrieval, contrastive feedback and spaced review; first answers are tracked
//! separately from within-session retries. This is practice, not an exam score.
use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{Library, normalize_answer},
    db,
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use rand::seq::SliceRandom;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Topic {
    pub id: String,
    pub name_vi: String,
    pub rule_vi: String,
    pub level: u8,
    pub order: u8,
    #[serde(default = "crate::courses::default_lang")]
    pub lang: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hsk: Option<u8>,
    /// JLPT N 1..5 for `lang:"ja"` topics.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jlpt: Option<u8>,
    /// TOPIK 급 1..6 for `lang:"ko"` topics.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub topik: Option<u8>,
    /// Field → source code (LEVELS_PLAN.md §4.6); `ai` entries stay `draft` until reviewed.
    #[serde(default, skip_serializing_if = "crate::content::SrcMap::is_empty")]
    pub src: crate::content::SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Exercise {
    pub id: String,
    pub topic_id: String,
    pub kind: String,
    pub prompt: String,
    pub level: u8,
    #[serde(default)]
    pub choices: Vec<String>,
    #[serde(default)]
    pub tokens: Vec<String>,
    pub answers: Vec<String>,
    pub explanation_vi: String,
    pub tip_vi: String,
    #[serde(default)]
    pub contrast_vi: String,
    /// Field → source code (LEVELS_PLAN.md §4.6); `ai` entries stay `draft` until reviewed.
    #[serde(default, skip_serializing_if = "crate::content::SrcMap::is_empty")]
    pub src: crate::content::SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
}
/// Answer comparison key per language: Japanese ignores spaces, 。 and kana script/width
/// (§3.3); Chinese ignores spaces, punctuation and traditional/simplified; every other
/// language keeps the English typography rules.
fn norm_lang(lang: &str, s: &str) -> String {
    if lang == "ja" {
        crate::ja::kana::to_hiragana(&crate::ja::text::normalize_ja(s))
    } else if lang == "zh" {
        crate::zh::text::normalize_zh(s)
    } else {
        norm(s)
    }
}
fn topic_lang<'a>(topics: &'a [Topic], id: &str) -> &'a str {
    topics
        .iter()
        .find(|t| t.id == id)
        .map_or("en", |t| t.lang.as_str())
}
fn norm(s: &str) -> String {
    normalize_answer(s)
        .replace(['\u{2018}', '\u{2019}'], "'")
        .replace(['.', ',', '!', '?', ';', ':'], "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn correction_normalizes_typography_but_preserves_grammar() {
        assert_eq!(
            norm("The train leaves at six o’clock."),
            norm("  the train leaves at six o'clock  ")
        );
        assert_eq!(
            norm("If it rains, we will stay."),
            norm("If it rains we will stay!")
        );
        assert_ne!(norm("She has finished."), norm("She have finished."));
        assert_ne!(
            norm("You must not park here."),
            norm("You do not have to park here.")
        );
    }
    #[test]
    fn japanese_answers_ignore_script_width_spaces_and_full_stop() {
        assert_eq!(
            norm_lang("ja", "ワタシハ　がくせい です。"),
            norm_lang("ja", "わたしはがくせいです")
        );
        assert_ne!(
            norm_lang("ja", "がくせいです"),
            norm_lang("ja", "がくせいます")
        );
    }
    #[test]
    fn chinese_answers_ignore_spaces_punctuation_and_traditional_forms() {
        assert_eq!(
            norm_lang("zh", "我 在 學校 學習。"),
            norm_lang("zh", "我在学校学习")
        );
        assert_eq!(norm_lang("zh", "你呢？"), norm_lang("zh", "你呢?"));
        assert_ne!(norm_lang("zh", "我比他高"), norm_lang("zh", "他比我高"));
    }
    #[test]
    fn grammar_validator_rejects_orphans_duplicate_options_and_inconsistent_builder() {
        let mut lib = Library::default();
        lib.grammar_topics = serde_json::from_value(
            json!([{"id":"topic","name_vi":"Thử","rule_vi":"Quy tắc","level":1,"order":1}]),
        )
        .unwrap();
        let e:Exercise=serde_json::from_value(json!({"id":"test","topic_id":"topic","kind":"choose","prompt":"She ___ ready.","level":1,"choices":["is","are","am"],"tokens":[],"answers":["is"],"explanation_vi":"She đi với is.","tip_vi":"Xác định chủ ngữ."})).unwrap();
        lib.grammar_exercises.push(e.clone());
        let mut errors = vec![];
        validate(&lib, &mut errors);
        assert!(errors.is_empty());
        lib.grammar_exercises[0].choices[1] = "is".into();
        lib.grammar_exercises[0].topic_id = "missing".into();
        let mut build = e;
        build.id = "build".into();
        build.kind = "build".into();
        build.tokens = vec!["She".into(), "are".into(), "ready".into()];
        build.answers = vec!["She is ready".into()];
        lib.grammar_exercises.push(build);
        errors.clear();
        validate(&lib, &mut errors);
        assert_eq!(errors.len(), 2);
    }
}
pub fn validate(lib: &Library, errors: &mut Vec<String>) {
    let mut topics = HashSet::new();
    for t in &lib.grammar_topics {
        if t.id.is_empty()
            || t.name_vi.trim().is_empty()
            || t.rule_vi.trim().is_empty()
            || !(1..=5).contains(&t.level)
            || !topics.insert(&t.id)
        {
            errors.push(format!("{}: grammar topic không hợp lệ/trùng", t.id));
        }
    }
    let mut ids = HashSet::new();
    for e in &lib.grammar_exercises {
        let mut valid = !e.id.is_empty()
            && ids.insert(&e.id)
            && topics.contains(&e.topic_id)
            && ["choose", "build", "fix"].contains(&e.kind.as_str())
            && (1..=5).contains(&e.level)
            && !e.prompt.trim().is_empty()
            && !e.answers.is_empty()
            && e.answers.iter().all(|a| !a.trim().is_empty())
            && !e.explanation_vi.trim().is_empty()
            && !e.tip_vi.trim().is_empty();
        if e.kind == "choose" {
            valid &= (3..=4).contains(&e.choices.len())
                && e.choices.iter().collect::<HashSet<_>>().len() == e.choices.len()
                && e.answers.len() == 1
                && e.choices.contains(&e.answers[0]);
        }
        if e.kind == "build" {
            valid &= (3..=14).contains(&e.tokens.len())
                && e.answers.iter().any(|a| {
                    let lang = topic_lang(&lib.grammar_topics, &e.topic_id);
                    norm_lang(lang, a) == norm_lang(lang, &e.tokens.join(" "))
                });
        }
        if !valid {
            errors.push(format!(
                "{}: grammar exercise không hợp lệ/trùng/mồ côi",
                e.id
            ));
        }
    }
}
#[derive(Serialize, Deserialize)]
struct Current {
    id: String,
    choices: Vec<String>,
    tokens: Vec<String>,
}
#[derive(Serialize, Deserialize)]
struct Session {
    queue: Vec<String>,
    seen: HashSet<String>,
    retries: HashMap<String, u8>,
    turn: u32,
    total: usize,
    first_correct: usize,
    current: Option<Current>,
    mode: String,
}
fn find<'a>(s: &'a AppState, id: &str) -> Result<&'a Exercise, ApiError> {
    s.library
        .grammar_exercises
        .iter()
        .find(|e| e.id == id)
        .ok_or_else(ApiError::not_found)
}
fn prepare(state: &mut Session, s: &AppState) -> Result<(), ApiError> {
    state.current = if let Some(id) = state.queue.first() {
        let e = find(s, id)?;
        let mut choices = e.choices.clone();
        let mut tokens = e.tokens.clone();
        choices.shuffle(&mut rand::rng());
        tokens.shuffle(&mut rand::rng());
        if tokens == e.tokens && tokens.len() > 1 {
            tokens.rotate_left(1);
        }
        Some(Current {
            id: id.clone(),
            choices,
            tokens,
        })
    } else {
        None
    };
    Ok(())
}
fn public(id: i64, state: &Session, s: &AppState) -> Result<Value, ApiError> {
    let question = if let Some(current) = &state.current {
        let e = find(s, &current.id)?;
        let topic = s
            .library
            .grammar_topics
            .iter()
            .find(|t| t.id == e.topic_id)
            .ok_or_else(ApiError::not_found)?;
        json!({"id":e.id,"topic_id":e.topic_id,"topic":topic.name_vi,"kind":e.kind,"prompt":e.prompt,"choices":current.choices,"tokens":current.tokens,"tip_vi":e.tip_vi,"retry":state.seen.contains(&e.id),"level":e.level})
    } else {
        Value::Null
    };
    Ok(
        json!({"id":id,"turn":state.turn,"mode":state.mode,"total":state.total,"answered_first":state.seen.len(),"first_correct":state.first_correct,"remaining":state.queue.len(),"question":question,"complete":state.queue.is_empty()}),
    )
}
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/grammar", get(hub))
        .route("/api/grammar/sessions", post(start))
        .route("/api/grammar/sessions/{id}", get(session))
        .route("/api/grammar/sessions/{id}/answer", post(answer))
}
#[derive(Deserialize)]
struct HubQuery {
    /// en/zh/ja; default the language of the active profile.
    lang: Option<String>,
}
/// Language of the grammar shown: the request's, else the active profile's, else English; a
/// language without any topic falls back to English so its learners are not left empty-handed.
fn effective_lang(s: &AppState, c: &rusqlite::Connection, u: i64, asked: Option<&str>) -> String {
    let lang = asked.map(str::to_string).unwrap_or_else(|| {
        crate::api::active_exam(c, u)
            .ok()
            .flatten()
            .map_or("en", |e| e.lang())
            .to_string()
    });
    if s.library.grammar_topics.iter().any(|t| t.lang == lang) {
        lang
    } else {
        "en".into()
    }
}
async fn hub(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<HubQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let lang = effective_lang(&s, &c, u, q.lang.as_deref());
    let today = db::today();
    let mut query=c.prepare_cached("SELECT exercise_id,attempts,correct,streak,last_correct,due_at FROM grammar_progress WHERE user_id=?1")?;
    let records: HashMap<String, (i64, i64, i64, bool, String)> = query
        .query_map([u], |r| {
            Ok((
                r.get(0)?,
                (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?),
            ))
        })?
        .collect::<Result<_, _>>()?;
    let mine: HashSet<&str> = s
        .library
        .grammar_exercises
        .iter()
        .filter(|e| topic_lang(&s.library.grammar_topics, &e.topic_id) == lang)
        .map(|e| e.id.as_str())
        .collect();
    let records: HashMap<String, (i64, i64, i64, bool, String)> = records
        .into_iter()
        .filter(|(id, _)| mine.contains(id.as_str()))
        .collect();
    let topics:Vec<_>=s.library.grammar_topics.iter().filter(|t|t.lang==lang).map(|t|{let ids:Vec<_>=s.library.grammar_exercises.iter().filter(|e|e.topic_id==t.id).map(|e|&e.id).collect();let p:Vec<_>=ids.iter().filter_map(|id|records.get(id.as_str())).collect();json!({"topic":t,"total":ids.len(),"practised":p.len(),"attempts":p.iter().map(|r|r.0).sum::<i64>(),"correct":p.iter().map(|r|r.1).sum::<i64>(),"mistakes":p.iter().filter(|r|!r.3).count(),"due":p.iter().filter(|r|r.4<=today).count()})}).collect();
    let resume:Option<i64>=c.query_row_cached("SELECT id FROM grammar_sessions WHERE user_id=?1 AND finished_at IS NULL AND started_at>=?2 ORDER BY id DESC LIMIT 1",params![u,chrono::Utc::now().timestamp()-86400],|r|r.get(0)).optional()?;
    Ok(Json(
        json!({"topics":topics,"lang":lang,"total":mine.len(),"due":records.values().filter(|r|r.4<=today).count(),"mistakes":records.values().filter(|r|!r.3).count(),"resume_id":resume}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    mode: String,
    topic_id: Option<String>,
    /// Default: language of the active profile.
    #[serde(default)]
    lang: Option<String>,
}
async fn start(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<Start>,
) -> Result<Json<Value>, ApiError> {
    if !["mix", "choose", "build", "fix", "review"].contains(&input.mode.as_str()) {
        return Err(ApiError::bad_request("Chọn mix/choose/build/fix/review"));
    }
    if input
        .topic_id
        .as_ref()
        .is_some_and(|id| !s.library.grammar_topics.iter().any(|t| &t.id == id))
    {
        return Err(ApiError::not_found());
    }
    let c = s.db.conn();
    // A named topic fixes the language itself.
    let named = input
        .topic_id
        .as_deref()
        .map(|id| topic_lang(&s.library.grammar_topics, id));
    let lang = effective_lang(&s, &c, u, named.or(input.lang.as_deref()));
    let mut query = c.prepare_cached(
        "SELECT exercise_id,last_correct,due_at FROM grammar_progress WHERE user_id=?1",
    )?;
    let progress: HashMap<String, (bool, String)> = query
        .query_map([u], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect::<Result<_, _>>()?;
    let today = db::today();
    let mut pool: Vec<_> = s
        .library
        .grammar_exercises
        .iter()
        .filter(|e| {
            input.topic_id.as_ref().is_none_or(|id| &e.topic_id == id)
                && topic_lang(&s.library.grammar_topics, &e.topic_id) == lang
                && (input.mode == "mix" || input.mode == "review" || input.mode == e.kind)
                && (input.mode != "review"
                    || progress
                        .get(&e.id)
                        .is_some_and(|(ok, due)| !ok || due <= &today))
        })
        .collect();
    pool.shuffle(&mut rand::rng());
    pool.sort_by_key(|e| match progress.get(&e.id) {
        Some((false, _)) => 0,
        Some((_, due)) if due <= &today => 1,
        None => 2,
        _ => 3,
    });
    if input.mode == "mix" {
        let mut mixed = Vec::new();
        let mut kinds = ["choose", "build", "fix"];
        kinds.shuffle(&mut rand::rng());
        while mixed.len() < 8 && !pool.is_empty() {
            for kind in kinds {
                if mixed.len() == 8 {
                    break;
                }
                if let Some(index) = pool.iter().position(|e| e.kind == kind) {
                    mixed.push(pool.remove(index));
                }
            }
        }
        pool = mixed;
    } else {
        pool.truncate(8);
    }
    if pool.is_empty() {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Chưa có câu phù hợp/đến hạn. Chọn một chủ điểm hoặc lượt học khác.".into(),
        ));
    }
    let mut state = Session {
        total: pool.len(),
        queue: pool.iter().map(|e| e.id.clone()).collect(),
        seen: HashSet::new(),
        retries: HashMap::new(),
        turn: 0,
        first_correct: 0,
        current: None,
        mode: input.mode,
    };
    prepare(&mut state, &s)?;
    c.execute_cached(
        "INSERT INTO grammar_sessions(user_id,state_json,started_at) VALUES(?1,?2,?3)",
        params![
            u,
            serde_json::to_string(&state)?,
            chrono::Utc::now().timestamp()
        ],
    )?;
    Ok(Json(public(c.last_insert_rowid(), &state, &s)?))
}
fn load(c: &rusqlite::Connection, u: i64, id: i64) -> Result<(Session, i64), ApiError> {
    let row: Option<(String, i64)> = c
        .query_row(
            "SELECT state_json,started_at FROM grammar_sessions WHERE id=?1 AND user_id=?2",
            params![id, u],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (json, started) = row.ok_or_else(ApiError::not_found)?;
    if chrono::Utc::now().timestamp() - started > 86400 {
        return Err(ApiError(
            StatusCode::GONE,
            "Lượt chơi quá 24 giờ; mở lượt mới để luyện lại.".into(),
        ));
    }
    Ok((serde_json::from_str(&json)?, started))
}
async fn session(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let (state, _) = load(&s.db.conn(), u, id)?;
    Ok(Json(public(id, &state, &s)?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    turn: u32,
    answer: Value,
}
async fn answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(input): Json<Input>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let (mut state, started) = load(&tx, u, id)?;
    if input.turn != state.turn || state.current.is_none() {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Câu hỏi đã đổi hoặc lượt chơi đã kết thúc; tải lại lượt chơi.".into(),
        ));
    }
    let current = state.current.as_ref().unwrap();
    let e = find(&s, &current.id)?;
    let response = if e.kind == "build" {
        let indices = input
            .answer
            .as_array()
            .filter(|v| v.len() == current.tokens.len())
            .ok_or_else(|| ApiError::bad_request("Xếp đủ các mảnh câu"))?;
        let mut unique = HashSet::new();
        let mut words = Vec::new();
        for index in indices {
            let i = index
                .as_u64()
                .and_then(|i| usize::try_from(i).ok())
                .filter(|i| *i < current.tokens.len() && unique.insert(*i))
                .ok_or_else(|| ApiError::bad_request("Mảnh câu bị thiếu/trùng/không hợp lệ"))?;
            words.push(current.tokens[i].as_str());
        }
        words.join(" ")
    } else {
        let response = input
            .answer
            .as_str()
            .filter(|a| !a.trim().is_empty() && a.len() <= 1500)
            .ok_or_else(|| ApiError::bad_request("Nhập/chọn đáp án tối đa 1500 byte"))?;
        if e.kind == "choose" && !current.choices.iter().any(|a| a == response) {
            return Err(ApiError::bad_request("Đáp án không thuộc các lựa chọn"));
        }
        response.to_string()
    };
    let lang = topic_lang(&s.library.grammar_topics, &e.topic_id);
    let correct = e
        .answers
        .iter()
        .any(|a| norm_lang(lang, a) == norm_lang(lang, &response));
    let first = state.seen.insert(e.id.clone());
    if first {
        state.first_correct += usize::from(correct);
        let old:Option<(i64,String,String)>=tx.query_row_cached("SELECT streak,last_review_day,due_at FROM grammar_progress WHERE user_id=?1 AND exercise_id=?2",params![u,e.id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
        let today = db::today();
        let old_streak = old.as_ref().map_or(0, |r| r.0);
        let streak = if correct {
            if old.as_ref().is_some_and(|r| r.1 == today) {
                old_streak
            } else {
                (old_streak + 1).min(5)
            }
        } else {
            0
        };
        let due = if correct && old.as_ref().is_some_and(|r| r.1 == today) {
            old.as_ref().unwrap().2.clone()
        } else {
            db::after_days([1, 1, 3, 7, 14, 30][streak as usize])
        };
        tx.execute_cached("INSERT INTO grammar_progress(user_id,exercise_id,attempts,correct,streak,last_correct,last_review_day,due_at) VALUES(?1,?2,1,?3,?4,?3,?5,?6) ON CONFLICT(user_id,exercise_id) DO UPDATE SET attempts=attempts+1,correct=grammar_progress.correct+excluded.correct,streak=excluded.streak,last_correct=excluded.last_correct,last_review_day=excluded.last_review_day,due_at=excluded.due_at",params![u,e.id,correct,streak,today,due])?;
    }
    state.queue.remove(0);
    let retries = state.retries.entry(e.id.clone()).or_default();
    let repeated = !correct && *retries < 2;
    if repeated {
        *retries += 1;
        state.queue.push(e.id.clone());
    }
    state.turn += 1;
    prepare(&mut state, &s)?;
    tx.execute_cached("UPDATE grammar_sessions SET state_json=?1,finished_at=CASE WHEN ?2 THEN ?3 ELSE finished_at END WHERE id=?4 AND user_id=?5",params![serde_json::to_string(&state)?,state.queue.is_empty(),chrono::Utc::now().timestamp(),id,u])?;
    if state.queue.is_empty() {
        let seconds = (chrono::Utc::now().timestamp() - started).clamp(0, 3600);
        tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),seconds])?;
    }
    tx.commit()?;
    Ok(Json(
        json!({"correct":correct,"first_attempt":first,"repeated":repeated,"answer":e.answers[0],"accepted_answers":e.answers,"explanation_vi":e.explanation_vi,"contrast_vi":e.contrast_vi,"next":public(id,&state,&s)?,"note_vi":"Theo dõi lần trả lời đầu; làm lại trong lượt không tăng điểm. Không quy đổi thành điểm thi."}),
    ))
}
