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
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IrregularGroup {
    pub id: String,
    pub name_vi: String,
    pub rule_vi: String,
    pub order: u8,
    #[serde(default, skip_serializing_if = "crate::content::SrcMap::is_empty")]
    pub src: crate::content::SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IrregularVerb {
    /// `irr:<base>`: shares `grammar_progress` with the exercises without colliding.
    pub id: String,
    pub base: String,
    /// Accepted V2 / V3 spellings, the preferred one first.
    pub past: Vec<String>,
    pub participle: Vec<String>,
    pub group: String,
    /// Frequency rank, lower is more common.
    pub rank: u32,
    pub meaning_vi: String,
    pub example_en: String,
    /// The word of `example_en` that the gap game blanks out.
    pub example_form: String,
    pub example_vi: String,
    #[serde(default, skip_serializing_if = "crate::content::SrcMap::is_empty")]
    pub src: crate::content::SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
}
/// The example with the first occurrence of the whole word `form` blanked.
fn gap_sentence(sentence: &str, form: &str) -> Option<String> {
    let inside = |c: char| c.is_alphabetic() || c == '\'' || c == '-';
    let lower = sentence.to_ascii_lowercase();
    lower.match_indices(form).find_map(|(i, m)| {
        let end = i + m.len();
        (!sentence[..i].chars().next_back().is_some_and(inside)
            && !sentence[end..].chars().next().is_some_and(inside))
        .then(|| format!("{}___{}", &sentence[..i], &sentence[end..]))
    })
}
/// Answer comparison key per language: Japanese ignores spaces, 。 and kana script/width
/// (§3.3); Chinese ignores spaces, punctuation and traditional/simplified; every other
/// language keeps the English typography rules.
fn norm_lang(lang: &str, s: &str) -> String {
    if lang == "ja" {
        crate::ja::kana::to_hiragana(&crate::ja::text::normalize_ja(s))
    } else if lang == "zh" {
        crate::zh::text::normalize_zh(s)
    } else if lang == "ko" {
        // NFC first: some IMEs send decomposed jamo. Spacing stays significant in Korean.
        norm(&crate::ko::text::normalize_ko(s))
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
    fn irregular_answers_accept_listed_variants_and_blank_whole_words_only() {
        let got = ["got".to_string(), "gotten".to_string()];
        assert!(matches_form("  Gotten ", &got) && matches_form("got/gotten", &got));
        assert!(!matches_form("got/goten", &got) && !matches_form(" / ", &got));
        assert_eq!(
            gap_sentence("I outran him and ran home.", "ran").as_deref(),
            Some("I outran him and ___ home.")
        );
        assert_eq!(gap_sentence("I outran him.", "ran"), None);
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
fn validate_irregular(lib: &Library, errors: &mut Vec<String>) {
    let mut groups = HashSet::new();
    for g in &lib.irregular_groups {
        if g.id.is_empty()
            || g.name_vi.trim().is_empty()
            || g.rule_vi.trim().is_empty()
            || !groups.insert(g.id.as_str())
        {
            errors.push(format!(
                "{}: nhóm động từ bất quy tắc không hợp lệ/trùng",
                g.id
            ));
        }
    }
    let mut ids = HashSet::new();
    for v in &lib.irregular_verbs {
        let forms = |f: &[String]| {
            !f.is_empty()
                && f.iter()
                    .all(|w| !w.is_empty() && w.chars().all(|c| c.is_ascii_lowercase()))
        };
        if v.base.is_empty()
            || v.id != format!("irr:{}", v.base)
            || !ids.insert(v.id.as_str())
            || !forms(&v.past)
            || !forms(&v.participle)
            || !groups.contains(v.group.as_str())
            || v.rank == 0
            || v.meaning_vi.trim().is_empty()
            || v.example_vi.trim().is_empty()
            || !(v.past.contains(&v.example_form) || v.participle.contains(&v.example_form))
            || gap_sentence(&v.example_en, &v.example_form).is_none()
        {
            errors.push(format!("{}: động từ bất quy tắc không hợp lệ/trùng", v.id));
        }
    }
}
pub fn validate(lib: &Library, errors: &mut Vec<String>) {
    validate_irregular(lib, errors);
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
    /// Irregular multiple choice: asks V3 instead of V2.
    #[serde(default)]
    participle: bool,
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
    /// Server clock (Unix ms) that ends a sprint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    deadline: Option<i64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    missed: Vec<String>,
}
impl Session {
    fn irregular(&self) -> bool {
        self.mode.starts_with("irr-")
    }
    fn expired(&self, grace_ms: i64) -> bool {
        self.deadline
            .is_some_and(|d| chrono::Utc::now().timestamp_millis() > d + grace_ms)
    }
}
fn find<'a>(s: &'a AppState, id: &str) -> Result<&'a Exercise, ApiError> {
    s.library
        .grammar_exercises
        .iter()
        .find(|e| e.id == id)
        .ok_or_else(ApiError::not_found)
}
fn prepare(state: &mut Session, s: &AppState) -> Result<(), ApiError> {
    if state.irregular() {
        return irregular_prepare(state, s);
    }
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
            participle: false,
        })
    } else {
        None
    };
    Ok(())
}
fn public(id: i64, state: &Session, s: &AppState) -> Result<Value, ApiError> {
    if state.irregular() {
        return irregular_public(id, state, s);
    }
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
        .route("/api/grammar/irregular", get(irregular_hub))
        .route("/api/grammar/irregular/sessions", post(irregular_start))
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
    let resume:Option<i64>=c.query_row_cached("SELECT id FROM grammar_sessions WHERE user_id=?1 AND finished_at IS NULL AND started_at>=?2 AND COALESCE(json_extract(state_json,'$.mode'),'') NOT LIKE 'irr-%' ORDER BY id DESC LIMIT 1",params![u,chrono::Utc::now().timestamp()-86400],|r|r.get(0)).optional()?;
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
        deadline: None,
        missed: Vec::new(),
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
/// First answer of a round moves the item on the review ladder; `item` is an exercise or verb id.
fn review(c: &rusqlite::Connection, u: i64, item: &str, correct: bool) -> Result<(), ApiError> {
    let old:Option<(i64,String,String)>=c.query_row_cached("SELECT streak,last_review_day,due_at FROM grammar_progress WHERE user_id=?1 AND exercise_id=?2",params![u,item],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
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
    c.execute_cached("INSERT INTO grammar_progress(user_id,exercise_id,attempts,correct,streak,last_correct,last_review_day,due_at) VALUES(?1,?2,1,?3,?4,?3,?5,?6) ON CONFLICT(user_id,exercise_id) DO UPDATE SET attempts=attempts+1,correct=grammar_progress.correct+excluded.correct,streak=excluded.streak,last_correct=excluded.last_correct,last_review_day=excluded.last_review_day,due_at=excluded.due_at",params![u,item,correct,streak,today,due])?;
    Ok(())
}
/// Saves the session and, once it is over, counts its time as study activity.
fn finish(
    tx: &rusqlite::Connection,
    u: i64,
    id: i64,
    state: &Session,
    started: i64,
) -> Result<(), ApiError> {
    tx.execute_cached("UPDATE grammar_sessions SET state_json=?1,finished_at=CASE WHEN ?2 THEN ?3 ELSE finished_at END WHERE id=?4 AND user_id=?5",params![serde_json::to_string(&state)?,state.queue.is_empty(),chrono::Utc::now().timestamp(),id,u])?;
    if state.queue.is_empty() {
        let seconds = (chrono::Utc::now().timestamp() - started).clamp(0, 3600);
        tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),seconds])?;
    }
    Ok(())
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
    if state.irregular() {
        let reply = irregular_answer(&tx, &s, u, id, &mut state, &input)?;
        finish(&tx, u, id, &state, started)?;
        tx.commit()?;
        return Ok(Json(reply));
    }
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
        review(&tx, u, &e.id, correct)?;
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
    finish(&tx, u, id, &state, started)?;
    tx.commit()?;
    Ok(Json(
        json!({"correct":correct,"first_attempt":first,"repeated":repeated,"answer":e.answers[0],"accepted_answers":e.answers,"explanation_vi":e.explanation_vi,"contrast_vi":e.contrast_vi,"next":public(id,&state,&s)?,"note_vi":"Theo dõi lần trả lời đầu; làm lại trong lượt không tăng điểm. Không quy đổi thành điểm thi."}),
    ))
}

// Irregular verbs: the same sessions, ladder and server grading as above, over `irr:` items.

const ROUND: usize = 10;
const SPRINT_ROUND: usize = 80;
const SPRINT_MS: i64 = 60_000;
/// An answer sent just before the buzzer still counts.
const SPRINT_GRACE_MS: i64 = 1_500;
const IRREGULAR_MODES: [&str; 7] = [
    "irr-type",
    "irr-choose",
    "irr-listen",
    "irr-gap",
    "irr-sprint",
    "irr-group",
    "irr-review",
];

pub(crate) fn irregular_due(c: &rusqlite::Connection, u: i64) -> rusqlite::Result<i64> {
    // `;` follows `:`, so the range is exactly the `irr:` prefix and stays on the primary key.
    c.query_row_cached(
        "SELECT COUNT(*) FROM grammar_progress WHERE user_id=?1 AND exercise_id>='irr:' AND exercise_id<'irr;' AND due_at<=?2",
        params![u, db::today()],
        |r| r.get(0),
    )
}
fn verb<'a>(s: &'a AppState, id: &str) -> Result<&'a IrregularVerb, ApiError> {
    s.library
        .irregular_verbs
        .iter()
        .find(|v| v.id == id)
        .ok_or_else(ApiError::not_found)
}
fn kind_of(mode: &str) -> &'static str {
    match mode {
        "irr-choose" | "irr-sprint" => "choose",
        "irr-listen" => "listen",
        "irr-gap" => "gap",
        _ => "forms",
    }
}
/// The right spelling plus the mistakes learners make: the regular ending, the other slot,
/// then forms of verbs from the same pattern group.
fn distractors(s: &AppState, v: &IrregularVerb, participle: bool) -> Vec<String> {
    let (right, other) = if participle {
        (&v.participle, &v.past)
    } else {
        (&v.past, &v.participle)
    };
    let regular = if v.base.ends_with('e') {
        format!("{}d", v.base)
    } else {
        format!("{}ed", v.base)
    };
    let mut near: Vec<&IrregularVerb> = s
        .library
        .irregular_verbs
        .iter()
        .filter(|o| o.group == v.group && o.id != v.id)
        .collect();
    near.shuffle(&mut rand::rng());
    let mut out = vec![right[0].clone()];
    for w in [regular, other[0].clone(), v.base.clone()]
        .into_iter()
        .chain(near.iter().map(|o| o.past[0].clone()))
        .chain(near.iter().map(|o| o.participle[0].clone()))
    {
        if out.len() == 4 {
            break;
        }
        if !right.contains(&w) && !out.contains(&w) {
            out.push(w);
        }
    }
    out.shuffle(&mut rand::rng());
    out
}
fn irregular_prepare(state: &mut Session, s: &AppState) -> Result<(), ApiError> {
    state.current = match state.queue.first() {
        Some(id) => {
            let v = verb(s, id)?;
            let participle = kind_of(&state.mode) == "choose" && rand::random::<bool>();
            let choices = if kind_of(&state.mode) == "choose" {
                distractors(s, v, participle)
            } else {
                Vec::new()
            };
            Some(Current {
                id: id.clone(),
                choices,
                tokens: Vec::new(),
                participle,
            })
        }
        None => None,
    };
    Ok(())
}
fn verb_json(v: &IrregularVerb) -> Value {
    json!({"base":v.base,"past":v.past,"participle":v.participle,"meaning_vi":v.meaning_vi,"example_en":v.example_en,"example_vi":v.example_vi})
}
fn irregular_public(id: i64, state: &Session, s: &AppState) -> Result<Value, ApiError> {
    let over = state.queue.is_empty() || state.expired(0);
    let question = match &state.current {
        Some(current) if !over => {
            let v = verb(s, &current.id)?;
            let group = s.library.irregular_groups.iter().find(|g| g.id == v.group);
            let kind = kind_of(&state.mode);
            let mut q = json!({"id":v.id,"kind":kind,"group":v.group,"group_name":group.map(|g|&g.name_vi),"tip_vi":group.map(|g|&g.rule_vi),"meaning_vi":v.meaning_vi,"retry":state.seen.contains(&v.id)});
            match kind {
                // Spoken by the client, so the forms travel with the question; the base does not.
                "listen" => q["say"] = json!(format!("{}. {}.", v.past[0], v.participle[0])),
                "gap" => {
                    q["base"] = json!(v.base);
                    q["sentence"] = json!(gap_sentence(&v.example_en, &v.example_form));
                    q["sentence_vi"] = json!(v.example_vi);
                }
                "choose" => {
                    q["base"] = json!(v.base);
                    q["slot"] = json!(if current.participle {
                        "participle"
                    } else {
                        "past"
                    });
                    q["choices"] = json!(current.choices);
                }
                _ => q["base"] = json!(v.base),
            }
            q
        }
        _ => Value::Null,
    };
    let missed = if over {
        state
            .missed
            .iter()
            .map(|id| verb(s, id).map(verb_json))
            .collect::<Result<Vec<_>, _>>()?
    } else {
        Vec::new()
    };
    Ok(
        json!({"id":id,"turn":state.turn,"mode":state.mode,"total":state.total,"answered_first":state.seen.len(),"first_correct":state.first_correct,"remaining":state.queue.len(),"question":question,"complete":over,"deadline":state.deadline,"server_now":chrono::Utc::now().timestamp_millis(),"missed":missed}),
    )
}
async fn irregular_hub(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let today = db::today();
    let mut query = c.prepare_cached("SELECT exercise_id,attempts,correct,last_correct,due_at FROM grammar_progress WHERE user_id=?1 AND exercise_id>='irr:' AND exercise_id<'irr;'")?;
    let records: HashMap<String, (i64, i64, bool, String)> = query
        .query_map([u], |r| {
            Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
        })?
        .collect::<Result<_, _>>()?;
    let groups: Vec<_> = s
        .library
        .irregular_groups
        .iter()
        .map(|g| {
            let verbs: Vec<_> = s.library.irregular_verbs.iter().filter(|v| v.group == g.id).collect();
            let p: Vec<_> = verbs.iter().filter_map(|v| records.get(&v.id)).collect();
            let examples: Vec<_> = verbs.iter().take(3).map(|v| format!("{} – {} – {}", v.base, v.past[0], v.participle[0])).collect();
            json!({"id":g.id,"name_vi":g.name_vi,"rule_vi":g.rule_vi,"examples":examples,"total":verbs.len(),"practised":p.len(),"attempts":p.iter().map(|r|r.0).sum::<i64>(),"correct":p.iter().map(|r|r.1).sum::<i64>(),"mistakes":p.iter().filter(|r|!r.2).count(),"due":p.iter().filter(|r|r.3<=today).count()})
        })
        .collect();
    // A sprint cannot be resumed: its clock kept running.
    let resume: Option<i64> = c.query_row_cached("SELECT id FROM grammar_sessions WHERE user_id=?1 AND finished_at IS NULL AND started_at>=?2 AND json_extract(state_json,'$.mode') LIKE 'irr-%' AND json_extract(state_json,'$.deadline') IS NULL ORDER BY id DESC LIMIT 1", params![u, chrono::Utc::now().timestamp() - 86400], |r| r.get(0)).optional()?;
    Ok(Json(
        json!({"groups":groups,"total":s.library.irregular_verbs.len(),"due":records.values().filter(|r|r.3<=today).count(),"mistakes":records.values().filter(|r|!r.2).count(),"resume_id":resume}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IrregularStart {
    mode: String,
    group: Option<String>,
}
async fn irregular_start(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<IrregularStart>,
) -> Result<Json<Value>, ApiError> {
    if !IRREGULAR_MODES.contains(&input.mode.as_str()) {
        return Err(ApiError::bad_request("Chế độ luyện động từ không hợp lệ"));
    }
    if input.mode == "irr-group" && input.group.is_none() {
        return Err(ApiError::bad_request("Chọn một nhóm động từ"));
    }
    if input
        .group
        .as_ref()
        .is_some_and(|id| !s.library.irregular_groups.iter().any(|g| &g.id == id))
    {
        return Err(ApiError::not_found());
    }
    let c = s.db.conn();
    let mut query = c.prepare_cached(
        "SELECT exercise_id,last_correct,due_at FROM grammar_progress WHERE user_id=?1 AND exercise_id>='irr:' AND exercise_id<'irr;'",
    )?;
    let progress: HashMap<String, (bool, String)> = query
        .query_map([u], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect::<Result<_, _>>()?;
    let today = db::today();
    let mut pool: Vec<_> = s
        .library
        .irregular_verbs
        .iter()
        .filter(|v| {
            input.group.as_ref().is_none_or(|g| &v.group == g)
                // "read" is heard as "red", which is not how it is spelled.
                && (input.mode != "irr-listen" || v.base != "read")
                && (input.mode != "irr-review"
                    || progress.get(&v.id).is_some_and(|(ok, due)| !ok || due <= &today))
        })
        .collect();
    pool.shuffle(&mut rand::rng());
    // Mistakes, then due, then new verbs from the most common frequency band.
    pool.sort_by_key(|v| match progress.get(&v.id) {
        Some((false, _)) => (0, 0),
        Some((_, due)) if due <= &today => (1, 0),
        None => (2, v.rank / 500),
        _ => (3, 0),
    });
    let sprint = input.mode == "irr-sprint";
    pool.truncate(if sprint { SPRINT_ROUND } else { ROUND });
    if pool.is_empty() {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Chưa có động từ sai hoặc đến hạn ôn. Chọn một chế độ khác.".into(),
        ));
    }
    let mut state = Session {
        total: pool.len(),
        queue: pool.iter().map(|v| v.id.clone()).collect(),
        seen: HashSet::new(),
        retries: HashMap::new(),
        turn: 0,
        first_correct: 0,
        current: None,
        mode: input.mode,
        deadline: sprint.then(|| chrono::Utc::now().timestamp_millis() + SPRINT_MS),
        missed: Vec::new(),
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
/// One typed form against the accepted spellings; "was/were" may be typed as one answer.
fn matches_form(typed: &str, accepted: &[String]) -> bool {
    let typed = typed.to_lowercase();
    let mut parts = typed
        .split(['/', ','])
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .peekable();
    parts.peek().is_some() && parts.all(|p| accepted.iter().any(|a| a == p))
}
fn typed(v: Option<&Value>) -> Result<&str, ApiError> {
    v.and_then(Value::as_str)
        .filter(|a| !a.trim().is_empty() && a.len() <= 100)
        .ok_or_else(|| ApiError::bad_request("Nhập đủ đáp án"))
}
fn irregular_answer(
    tx: &rusqlite::Connection,
    s: &AppState,
    u: i64,
    id: i64,
    state: &mut Session,
    input: &Input,
) -> Result<Value, ApiError> {
    if input.turn != state.turn || state.current.is_none() {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Câu hỏi đã đổi hoặc lượt chơi đã kết thúc; tải lại lượt chơi.".into(),
        ));
    }
    if state.expired(SPRINT_GRACE_MS) {
        state.queue.clear();
        state.current = None;
        state.turn += 1;
        return Ok(json!({"expired":true,"next":irregular_public(id,state,s)?}));
    }
    let current = state.current.as_ref().unwrap();
    let v = verb(s, &current.id)?;
    let (correct, parts, answer) = match kind_of(&state.mode) {
        "choose" => {
            let response = typed(Some(&input.answer))?;
            if !current.choices.iter().any(|c| c == response) {
                return Err(ApiError::bad_request("Đáp án không thuộc các lựa chọn"));
            }
            let right = if current.participle {
                &v.participle
            } else {
                &v.past
            };
            (
                right.iter().any(|a| a == response),
                Value::Null,
                right.join("/"),
            )
        }
        "gap" => {
            // Variants of the same slot fit the sentence too, except was/were.
            let mut accepted = vec![v.example_form.clone()];
            for slot in [&v.past, &v.participle] {
                if v.base != "be" && slot.contains(&v.example_form) {
                    accepted.extend(slot.iter().cloned());
                }
            }
            let response = typed(Some(&input.answer))?;
            (
                matches_form(response, &accepted),
                Value::Null,
                v.example_form.clone(),
            )
        }
        _ => {
            let pair = input
                .answer
                .as_array()
                .filter(|a| a.len() == 2)
                .ok_or_else(|| ApiError::bad_request("Nhập cả V2 và V3"))?;
            let past = matches_form(typed(pair.first())?, &v.past);
            let participle = matches_form(typed(pair.get(1))?, &v.participle);
            (
                past && participle,
                json!([past, participle]),
                format!(
                    "{} – {} – {}",
                    v.base,
                    v.past.join("/"),
                    v.participle.join("/")
                ),
            )
        }
    };
    let first = state.seen.insert(v.id.clone());
    if first {
        state.first_correct += usize::from(correct);
        if !correct {
            state.missed.push(v.id.clone());
        }
        review(tx, u, &v.id, correct)?;
    }
    state.queue.remove(0);
    let retries = state.retries.entry(v.id.clone()).or_default();
    // A sprint never repeats: the clock is the limit, missed verbs go to the review ladder.
    let repeated = !correct && *retries < 2 && state.deadline.is_none();
    if repeated {
        *retries += 1;
        state.queue.push(v.id.clone());
    }
    state.turn += 1;
    irregular_prepare(state, s)?;
    Ok(
        json!({"correct":correct,"first_attempt":first,"repeated":repeated,"parts":parts,"answer":answer,"verb":verb_json(v),"next":irregular_public(id,state,s)?}),
    )
}
