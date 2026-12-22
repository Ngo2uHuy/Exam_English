//! EnglishMoMo's course-based vocabulary learning, independent of exam flashcards.
use std::collections::{HashMap, HashSet};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use chrono::Utc;
use fsrs::{FSRS, FSRS6_DEFAULT_PARAMETERS, MemoryState};
use rand::{RngExt, seq::SliceRandom};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{Exam, LANGS, Library},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Course {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub goal: String,
    pub description: String,
    pub order: i32,
    /// `en` | `zh`; cards, reviews and rankings are filtered by it.
    #[serde(default = "default_lang")]
    pub lang: String,
}
pub fn default_lang() -> String {
    "en".into()
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CourseLesson {
    pub id: String,
    pub course_id: String,
    pub title: String,
    pub subtitle: String,
    pub emoji: String,
    pub image_url: Option<String>,
    pub order: i32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CourseWord {
    pub id: String,
    pub lesson_id: String,
    pub term: String,
    #[serde(default)]
    pub ipa: String,
    #[serde(default)]
    pub part_of_speech: String,
    pub meaning_vi: String,
    #[serde(default)]
    pub example_en: String,
    #[serde(default)]
    pub example_vi: String,
    pub image_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zh: Option<ZhWord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ja: Option<JaWord>,
}
/// Japanese-only fields of a course word or kanji card (`kind:"kanji"`, id `jak:<字>`);
/// validated by ja::validate. Kanji cards carry only `kind` and `jlpt`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JaWord {
    /// `word` (default) | `kanji`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub kana: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hanviet: Option<String>,
    /// JLPT N 1..5 (5 = N5).
    pub jlpt: u8,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pos: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub alt: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub usually_kana: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trans: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pair: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub examples: Vec<JaExample>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pitch: Vec<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hv_trap: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note_vi: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}
impl JaWord {
    pub fn is_kanji(&self) -> bool {
        self.kind.as_deref() == Some("kanji")
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JaExample {
    pub ja: String,
    pub furigana: String,
    pub vi: String,
}
/// Chinese-only fields of a course word; validated by zh::validate.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ZhWord {
    pub pinyin: String,
    #[serde(default)]
    pub hanviet: Option<String>,
    #[serde(default)]
    pub trad: Option<String>,
    /// 1..6, 7 = band 7–9 (2025 syllabus).
    pub hsk: u8,
    #[serde(default)]
    pub hsk2021: Option<u8>,
    #[serde(default)]
    pub pos: Vec<String>,
    #[serde(default)]
    pub examples: Vec<ZhExample>,
    #[serde(default)]
    pub measure: Option<String>,
    #[serde(default)]
    pub hv_trap: Option<String>,
    #[serde(default)]
    pub note_vi: Option<String>,
    pub status: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ZhExample {
    pub zh: String,
    pub pinyin: String,
    pub vi: String,
}

pub fn validate(lib: &Library, errors: &mut Vec<String>) {
    let mut courses = HashSet::new();
    let mut slugs = HashSet::new();
    for c in &lib.courses {
        if c.id.is_empty()
            || c.title.trim().is_empty()
            || c.slug.is_empty()
            || !courses.insert(&c.id)
            || !slugs.insert(&c.slug)
        {
            errors.push(format!("{}: course không hợp lệ/trùng", c.id));
        }
    }
    let mut lessons = HashSet::new();
    for l in &lib.course_lessons {
        if l.id.is_empty()
            || l.title.trim().is_empty()
            || !courses.contains(&l.course_id)
            || !lessons.insert(&l.id)
        {
            errors.push(format!("{}: course lesson không hợp lệ/trùng/mồ côi", l.id));
        }
    }
    let mut words = HashSet::new();
    for w in &lib.course_words {
        if w.id.is_empty()
            || w.term.trim().is_empty()
            || w.meaning_vi.trim().is_empty()
            || !lessons.contains(&w.lesson_id)
            || !words.insert(&w.id)
        {
            errors.push(format!("{}: course word không hợp lệ/trùng/mồ côi", w.id));
        }
    }
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/courses", get(courses))
        .route("/api/courses/notebook", get(notebook))
        .route("/api/courses/ranking", get(ranking))
        .route("/api/courses/{id}", get(course))
        .route("/api/course-lessons/{id}", get(lesson))
        .route("/api/course-sessions", post(start))
        .route("/api/course-sessions/{id}", get(session))
        .route("/api/course-sessions/{id}/answer", post(answer))
        .route("/api/course-sessions/{id}/known", post(known))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Card {
    stability: f32,
    difficulty: f32,
    state: u8,
    learning_step: u8,
    reps: u32,
    lapses: u32,
    correct_count: u32,
    wrong_count: u32,
    last_review: i64,
    due_at: i64,
    version: i64,
}
/// Cards of one language, or of all when `lang` is None.
fn cards(
    db: &rusqlite::Connection,
    user: i64,
    lang: Option<&str>,
) -> Result<HashMap<String, Card>, ApiError> {
    let mut stmt = db.prepare("SELECT word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version FROM course_cards WHERE user_id=?1 AND (?2 IS NULL OR lang=?2)")?;
    Ok(stmt
        .query_map(params![user, lang], |r| {
            Ok((
                r.get(0)?,
                Card {
                    stability: r.get(1)?,
                    difficulty: r.get(2)?,
                    state: r.get(3)?,
                    learning_step: r.get(4)?,
                    reps: r.get(5)?,
                    lapses: r.get(6)?,
                    correct_count: r.get(7)?,
                    wrong_count: r.get(8)?,
                    last_review: r.get(9)?,
                    due_at: r.get(10)?,
                    version: r.get(11)?,
                },
            ))
        })?
        .collect::<Result<_, _>>()?)
}
fn level(card: &Card) -> u8 {
    if card.state != 2 || card.stability < 1.0 {
        1
    } else if card.stability < 3.0 {
        2
    } else if card.stability < 7.0 {
        3
    } else if card.stability < 21.0 {
        4
    } else {
        5
    }
}

// Same FSRS-6 weights, 90% retention and 1m/10m learning, 10m relearning
// as ts-fsrs 5.4.2 in the original app. Intervals are deterministic (no fuzz).
fn schedule(old: Option<&Card>, rating: u8, now: i64) -> Result<Card, ApiError> {
    let fsrs = FSRS::new(&FSRS6_DEFAULT_PARAMETERS).map_err(ApiError::internal)?;
    let elapsed = old.map_or(0, |c| ((now - c.last_review).max(0) / 86400) as u32);
    let memory = old.map(|c| MemoryState {
        stability: c.stability,
        difficulty: c.difficulty,
        stability_fast: c.stability,
    });
    let states = fsrs
        .next_states(memory, 0.9, elapsed)
        .map_err(ApiError::internal)?;
    let next = match rating {
        1 => states.again,
        2 => states.hard,
        3 => states.good,
        _ => states.easy,
    };
    let prior_state = old.map_or(0, |c| c.state);
    let step = old.map_or(0, |c| c.learning_step);
    let (state, learning_step, seconds) = match (prior_state, rating, step) {
        (0 | 1, 1, _) => (1, 0, 60),
        (0 | 1, 2, _) => (1, step, 360),
        (0 | 1, 3, 0) => (1, 1, 600),
        (2 | 3, 1, _) => (3, 0, 600),
        (3, 2, _) => (3, 0, 900),
        _ => (
            2,
            0,
            (next.interval.round().clamp(1.0, 36500.0) as i64) * 86400,
        ),
    };
    Ok(Card {
        stability: next.memory.stability,
        difficulty: next.memory.difficulty,
        state,
        learning_step,
        reps: old.map_or(1, |c| c.reps + 1),
        lapses: old.map_or(0, |c| c.lapses + u32::from(rating == 1 && c.state == 2)),
        correct_count: old.map_or(0, |c| c.correct_count) + u32::from(rating > 1),
        wrong_count: old.map_or(0, |c| c.wrong_count) + u32::from(rating == 1),
        last_review: now,
        due_at: now + seconds,
        version: old.map_or(1, |c| c.version + 1),
    })
}
fn card_progress(c: &Card) -> Value {
    json!({"level":level(c),"due_at":c.due_at,"reps":c.reps,"correct":c.correct_count,"wrong":c.wrong_count})
}
pub(crate) fn learning_progress(
    c: &rusqlite::Connection,
    u: i64,
) -> Result<HashMap<String, Value>, ApiError> {
    Ok(cards(c, u, None)?
        .into_iter()
        .map(|(id, card)| (id, card_progress(&card)))
        .collect())
}
fn word_view(w: &CourseWord, card: Option<&Card>) -> Value {
    let mut value = json!(w);
    value["progress"] = card.map_or(Value::Null, card_progress);
    value
}
fn save_card(
    c: &rusqlite::Connection,
    u: i64,
    word_id: &str,
    lang: &str,
    card: &Card,
) -> Result<(), ApiError> {
    c.execute("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14) ON CONFLICT(user_id,word_id) DO UPDATE SET stability=excluded.stability,difficulty=excluded.difficulty,state=excluded.state,learning_step=excluded.learning_step,reps=excluded.reps,lapses=excluded.lapses,correct_count=excluded.correct_count,wrong_count=excluded.wrong_count,last_review=excluded.last_review,due_at=excluded.due_at,version=excluded.version",params![u,word_id,card.stability,card.difficulty,card.state,card.learning_step,card.reps,card.lapses,card.correct_count,card.wrong_count,card.last_review,card.due_at,card.version,lang])?;
    Ok(())
}
#[derive(Deserialize)]
struct LangQuery {
    #[serde(default)]
    lang: Option<String>,
    #[serde(default)]
    exam: Option<Exam>,
}
/// Explicit `lang`, else the language of `exam` (offline caches are keyed by it), else the
/// active profile's language. English when the learner has no profile yet.
fn scope_lang(
    c: &rusqlite::Connection,
    u: i64,
    lang: Option<&str>,
    exam: Option<Exam>,
) -> Result<&'static str, ApiError> {
    if let Some(lang) = lang {
        return LANGS
            .iter()
            .copied()
            .find(|l| *l == lang)
            .ok_or_else(|| ApiError::bad_request("lang phải là en, zh hoặc ja"));
    }
    if let Some(exam) = exam {
        return Ok(exam.lang());
    }
    Ok(crate::api::active_exam(c, u)?.map_or("en", Exam::lang))
}
async fn courses(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<LangQuery>,
) -> Result<Json<Value>, ApiError> {
    let (lang, cards) = {
        let c = s.db.conn();
        let lang = scope_lang(&c, u, q.lang.as_deref(), q.exam)?;
        (lang, cards(&c, u, Some(lang))?)
    };
    let now = Utc::now().timestamp();
    let rows:Vec<_>=s.library.courses.iter().filter(|c| c.lang == lang).map(|c| {
        let lessons:HashSet<_>=s.library.course_lessons.iter().filter(|l|l.course_id==c.id).map(|l|&l.id).collect();
        let words:Vec<_>=s.library.course_words.iter().filter(|w|lessons.contains(&w.lesson_id)).collect();
        let mut row = json!({"course":c,"lessons":lessons.len(),"words":words.len(),"learned":words.iter().filter(|w|cards.contains_key(&w.id)).count(),"due":words.iter().filter(|w|cards.get(&w.id).is_some_and(|c|c.due_at<=now)).count()});
        // Japanese has word and kanji courses; en/zh rows keep their shape.
        if c.lang == "ja" {
            let kanji = words.iter().any(|w| w.ja.as_ref().is_some_and(JaWord::is_kanji));
            row["kind"] = json!(if kanji { "kanji" } else { "word" });
        }
        row
    }).collect();
    Ok(Json(
        json!({"lang":lang,"courses":rows,"learned":cards.len(),"due":cards.values().filter(|c|c.due_at<=now).count()}),
    ))
}
async fn course(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let c = s
        .library
        .courses
        .iter()
        .find(|c| c.id == id)
        .ok_or_else(ApiError::not_found)?;
    let cards = cards(&s.db.conn(), u, Some(&c.lang))?;
    let rows:Vec<_>=s.library.course_lessons.iter().filter(|l|l.course_id==id).map(|l| {
        let words:Vec<_>=s.library.course_words.iter().filter(|w|w.lesson_id==l.id).collect();
        json!({"lesson":l,"words":words.len(),"learned":words.iter().filter(|w|cards.contains_key(&w.id)).count()})
    }).collect();
    Ok(Json(json!({"course":c,"lessons":rows})))
}
async fn lesson(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let l = s
        .library
        .course_lessons
        .iter()
        .find(|l| l.id == id)
        .ok_or_else(ApiError::not_found)?;
    let lang = s
        .library
        .courses
        .iter()
        .find(|c| c.id == l.course_id)
        .map_or("en", |c| c.lang.as_str());
    let cards = cards(&s.db.conn(), u, Some(lang))?;
    let words: Vec<_> = s
        .library
        .course_words
        .iter()
        .filter(|w| w.lesson_id == id)
        .map(|w| word_view(w, cards.get(&w.id)))
        .collect();
    Ok(Json(json!({"lesson":l,"words":words})))
}
#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
    #[serde(default)]
    offset: usize,
    #[serde(default)]
    level: Option<u8>,
    #[serde(default)]
    lang: Option<String>,
    #[serde(default)]
    exam: Option<Exam>,
}
async fn notebook(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<Search>,
) -> Result<Json<Value>, ApiError> {
    let (lang, cards) = {
        let c = s.db.conn();
        let lang = scope_lang(&c, u, q.lang.as_deref(), q.exam)?;
        (lang, cards(&c, u, Some(lang))?)
    };
    let query = crate::topics::fold_search(&q.q);
    let words: Vec<_> = s
        .library
        .course_words
        .iter()
        .filter(|w| {
            s.library.course_word_lang(w) == lang
                && cards
                    .get(&w.id)
                    .is_some_and(|c| q.level.is_none_or(|l| level(c) == l))
                && (crate::topics::fold_search(&w.term).contains(&query)
                    || crate::topics::fold_search(&w.meaning_vi).contains(&query)
                    || w.zh.as_ref().is_some_and(|z| {
                        crate::topics::fold_search(&z.pinyin).contains(&query)
                            || z.hanviet
                                .as_ref()
                                .is_some_and(|hv| crate::topics::fold_search(hv).contains(&query))
                    })
                    || w.ja.as_ref().is_some_and(|j| {
                        crate::topics::fold_search(&j.kana).contains(&query)
                            || j.hanviet
                                .as_ref()
                                .is_some_and(|hv| crate::topics::fold_search(hv).contains(&query))
                    }))
        })
        .collect();
    Ok(Json(
        json!({"total":words.len(),"words":words.into_iter().skip(q.offset).take(50).map(|w|word_view(w,cards.get(&w.id))).collect::<Vec<_>>()}),
    ))
}

#[derive(Serialize, Deserialize)]
struct Session {
    mode: String,
    queue: Vec<String>,
    seen: HashSet<String>,
    versions: HashMap<String, i64>,
    total: usize,
    completed: usize,
    turn: u32,
    question: Option<Question>,
}
#[derive(Serialize, Deserialize)]
struct Question {
    word_id: String,
    kind: String,
    options: Vec<String>,
    shown_at: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    mode: String,
    lesson_id: Option<String>,
    topic_id: Option<String>,
    /// Review language; defaults to the active profile's. Lessons carry their own.
    #[serde(default)]
    lang: Option<String>,
}
async fn start(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<Start>,
) -> Result<Json<Value>, ApiError> {
    if !["learn", "review"].contains(&input.mode.as_str()) {
        return Err(ApiError::bad_request("mode phải là learn/review"));
    }
    let c = s.db.conn();
    let lesson_lang = input
        .lesson_id
        .as_ref()
        .and_then(|id| s.library.course_lessons.iter().find(|l| &l.id == id))
        .and_then(|l| s.library.courses.iter().find(|c| c.id == l.course_id))
        .map(|c| c.lang.as_str());
    let lang = match (lesson_lang, &input.topic_id) {
        (Some(lang), _) => scope_lang(&c, u, Some(lang), None)?,
        // Topic word lists are English-only in v1.
        (None, Some(_)) => "en",
        (None, None) => scope_lang(&c, u, input.lang.as_deref(), None)?,
    };
    let cards = cards(&c, u, Some(lang))?;
    let now = Utc::now().timestamp();
    if input.lesson_id.is_some() && input.topic_id.is_some() {
        return Err(ApiError::bad_request(
            "Chọn bài học hoặc chủ đề, không chọn đồng thời",
        ));
    }
    let topic_words = if let Some(id) = &input.topic_id {
        if !s.library.topics.iter().any(|t| &t.id == id) {
            return Err(ApiError::not_found());
        }
        Some(crate::topics::course_word_ids(&s.library, id))
    } else {
        None
    };
    if input.mode == "learn"
        && input.topic_id.is_none()
        && !s
            .library
            .course_lessons
            .iter()
            .any(|l| Some(&l.id) == input.lesson_id.as_ref())
    {
        return Err(ApiError::not_found());
    }
    if topic_words.as_ref().is_some_and(HashSet::is_empty) {
        return Err(ApiError::bad_request(
            "Chủ đề chưa có từ được biên tập để học/ôn",
        ));
    }
    let mut words: Vec<_> = s
        .library
        .course_words
        .iter()
        .filter(|w| s.library.course_word_lang(w) == lang)
        .filter(|w| {
            if input.mode == "learn" {
                topic_words.as_ref().map_or_else(
                    || Some(&w.lesson_id) == input.lesson_id.as_ref(),
                    |ids| ids.contains(&w.id),
                ) && !cards.contains_key(&w.id)
            } else {
                topic_words.as_ref().is_none_or(|ids| ids.contains(&w.id))
                    && cards.get(&w.id).is_some_and(|c| c.due_at <= now)
            }
        })
        .collect();
    if input.mode == "review" {
        words.sort_by_key(|w| cards[&w.id].due_at);
    }
    words.truncate(if input.mode == "learn" { 5 } else { 30 });
    if words.is_empty() {
        return Err(ApiError::bad_request(if input.mode == "learn" {
            "Đã học hết từ mới trong bài này"
        } else {
            "Chưa có từ đến hạn"
        }));
    }
    let mut state = Session {
        mode: input.mode,
        queue: words.iter().map(|w| w.id.clone()).collect(),
        seen: HashSet::new(),
        versions: words
            .iter()
            .filter_map(|w| cards.get(&w.id).map(|c| (w.id.clone(), c.version)))
            .collect(),
        total: words.len(),
        completed: 0,
        turn: 0,
        question: None,
    };
    make_question(&mut state, &s.library, &cards)?;
    c.execute(
        "INSERT INTO course_sessions(user_id,state_json,created_at) VALUES(?1,?2,?3)",
        params![u, serde_json::to_string(&state)?, now],
    )?;
    let id = c.last_insert_rowid();
    Ok(Json(
        json!({"id":id,"mode":state.mode,"preview":words.iter().map(|w|word_view(w,cards.get(&w.id))).collect::<Vec<_>>()}),
    ))
}
fn make_question(
    state: &mut Session,
    lib: &Library,
    cards: &HashMap<String, Card>,
) -> Result<(), ApiError> {
    let Some(id) = state.queue.first() else {
        state.question = None;
        return Ok(());
    };
    let w = lib
        .course_words
        .iter()
        .find(|w| &w.id == id)
        .ok_or_else(ApiError::not_found)?;
    let lesson = lib
        .course_lessons
        .iter()
        .find(|l| l.id == w.lesson_id)
        .ok_or_else(ApiError::not_found)?;
    let lessons: HashSet<_> = lib
        .course_lessons
        .iter()
        .filter(|l| l.course_id == lesson.course_id)
        .map(|l| &l.id)
        .collect();
    let lv = cards.get(id).map_or(1, level);
    let zh = w.zh.is_some();
    let ja = w.ja.as_ref();
    // Japanese gets its own kinds so it never falls into the English typing branch; the
    // reading/hyoki/cloze kinds come with the ja vocabulary wave.
    let types: &[&str] = match (zh, ja, lv) {
        (_, Some(j), _) if j.is_kanji() => &["kanji2vi"],
        (_, Some(_), 1 | 2) => &["ja2vi", "listen"],
        (_, Some(_), 3) => &["ja2vi", "listen", "vi2ja"],
        (_, Some(_), _) => &["listen", "vi2ja"],
        (false, None, 1 | 2) => &["en2vi", "listen"],
        (false, None, 3) => &["en2vi", "listen", "vi2en"],
        (false, None, _) => &["listen", "vi2en"],
        (true, None, 1 | 2) => &["zh2vi", "listen"],
        (true, None, 3) => &["zh2vi", "listen", "vi2zh", "pinyin"],
        (true, None, _) => &["listen", "vi2zh", "pinyin", "cloze"],
    };
    let mut rng = rand::rng();
    let mut kind = types[rng.random_range(0..types.len())];
    if kind == "cloze" && cloze_example(w).is_none() {
        kind = "zh2vi";
    }
    let by_meaning = matches!(kind, "en2vi" | "zh2vi" | "ja2vi" | "kanji2vi");
    let mut candidates: Vec<_> = lib
        .course_words
        .iter()
        .filter(|p| {
            lessons.contains(&p.lesson_id)
                && p.id != w.id
                && p.term.to_lowercase() != w.term.to_lowercase()
                && p.meaning_vi.to_lowercase() != w.meaning_vi.to_lowercase()
        })
        .collect();
    candidates.shuffle(&mut rng);
    let mut options = vec![if by_meaning {
        w.meaning_vi.clone()
    } else {
        w.term.clone()
    }];
    for p in candidates {
        let value = if by_meaning { &p.meaning_vi } else { &p.term };
        if !options
            .iter()
            .any(|v| v.to_lowercase() == value.to_lowercase())
        {
            options.push(value.clone());
        }
        if options.len() == 4 {
            break;
        }
    }
    if options.len() < 2 {
        kind = if zh {
            "pinyin"
        } else if ja.is_some() {
            "vi2ja"
        } else {
            "vi2en"
        };
    }
    if matches!(kind, "vi2en" | "pinyin" | "vi2ja") {
        options.clear();
    } else {
        options.shuffle(&mut rng);
    }
    state.question = Some(Question {
        word_id: w.id.clone(),
        kind: kind.into(),
        options,
        shown_at: 0,
    });
    Ok(())
}
fn load_session(c: &rusqlite::Connection, id: i64, user: i64) -> Result<Session, ApiError> {
    let row: Option<(String, i64)> = c
        .query_row(
            "SELECT state_json,created_at FROM course_sessions WHERE id=?1 AND user_id=?2",
            params![id, user],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (data, created) = row.ok_or_else(ApiError::not_found)?;
    if Utc::now().timestamp() - created > 86400 {
        return Err(ApiError::bad_request(
            "Phiên học đã hết hạn, hãy mở lượt mới",
        ));
    }
    Ok(serde_json::from_str(&data)?)
}
async fn session(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let mut state = load_session(&tx, id, u)?;
    if let Some(q) = state.question.as_mut()
        && q.shown_at == 0
    {
        q.shown_at = Utc::now().timestamp_millis();
        tx.execute(
            "UPDATE course_sessions SET state_json=?1 WHERE id=?2 AND user_id=?3",
            params![serde_json::to_string(&state)?, id, u],
        )?;
    }
    tx.commit()?;
    let question = state.question.as_ref().and_then(|q| {
        s.library
            .course_words
            .iter()
            .find(|w| w.id == q.word_id)
            .map(|w| question_view(&s.library, q, w))
    });
    Ok(Json(
        json!({"id":id,"mode":state.mode,"total":state.total,"completed":state.completed,"turn":state.turn,"question":question}),
    ))
}
/// First example sentence that contains the term, for the fill-in-the-blank kind.
fn cloze_example(w: &CourseWord) -> Option<&ZhExample> {
    w.zh.as_ref()?
        .examples
        .iter()
        .find(|e| e.zh.contains(&w.term))
}
fn question_view(lib: &Library, q: &Question, w: &CourseWord) -> Value {
    let (prompt, hint) = match q.kind.as_str() {
        "en2vi" | "zh2vi" | "ja2vi" | "kanji2vi" => (w.term.clone(), None),
        "listen" => ("Nghe và chọn từ đúng".to_string(), None),
        "pinyin" => (w.term.clone(), Some(w.meaning_vi.clone())),
        "cloze" => cloze_example(w).map_or_else(
            || (w.term.clone(), None),
            |e| (e.zh.replacen(&w.term, "＿＿", 1), Some(e.vi.clone())),
        ),
        _ => (w.meaning_vi.clone(), None),
    };
    json!({"word_id":w.id,"kind":q.kind,"lang":lib.course_word_lang(w),"options":q.options,"prompt":prompt,"hint":hint,"audio_text":if q.kind=="listen"{Some(&w.term)}else{None}})
}
/// Chinese answers ignore spacing and full-width forms; traditional is accepted for the term.
fn zh_term_eq(w: &CourseWord, given: &str) -> bool {
    let norm = |s: &str| -> String {
        crate::zh::text::fold_fullwidth(s)
            .chars()
            .filter(|c| !c.is_whitespace())
            .flat_map(char::to_lowercase)
            .collect()
    };
    let g = norm(given);
    g == norm(&w.term)
        || w.zh
            .as_ref()
            .and_then(|z| z.trad.as_deref())
            .is_some_and(|t| g == norm(t))
}
/// Japanese answers: the written form, its kana or an accepted variant, ignoring spacing and
/// full-width forms. Kana-only typing is accepted because IMEs and learners often skip kanji.
fn ja_term_eq(w: &CourseWord, given: &str) -> bool {
    let norm = |s: &str| -> String {
        crate::cjk::text::fold_fullwidth(s)
            .chars()
            .filter(|c| !c.is_whitespace())
            .flat_map(char::to_lowercase)
            .collect()
    };
    let g = norm(given);
    !g.is_empty()
        && (g == norm(&w.term)
            || w.ja.as_ref().is_some_and(|j| {
                (!j.kana.is_empty() && g == norm(&j.kana)) || j.alt.iter().any(|a| g == norm(a))
            }))
}
/// (correct, feedback) for one answer; feedback only distinguishes pinyin tone slips.
fn grade(kind: &str, w: &CourseWord, given: &str) -> (bool, Option<&'static str>) {
    use crate::zh::pinyin::{PinyinGrade, grade_pinyin};
    match kind {
        "zh2vi" | "ja2vi" | "kanji2vi" => (typed(given) == typed(&w.meaning_vi), None),
        "vi2zh" | "listen" | "cloze" if w.zh.is_some() => (zh_term_eq(w, given), None),
        "vi2ja" | "listen" if w.ja.is_some() => (ja_term_eq(w, given), None),
        "pinyin" => match w.zh.as_ref().map_or(PinyinGrade::Wrong, |z| {
            grade_pinyin(given, &z.pinyin, Some(&w.term))
        }) {
            PinyinGrade::Correct => (true, Some("ok")),
            PinyinGrade::ToneOnly { .. } => (false, Some("wrong_tone")),
            PinyinGrade::Wrong => (false, Some("wrong")),
        },
        k => {
            let expected = if k == "en2vi" { &w.meaning_vi } else { &w.term };
            (typed(given) == typed(expected), None)
        }
    }
}
// Mobile keyboards type curly apostrophes and doubled spaces; 75 terms contain "'".
fn typed(s: &str) -> String {
    s.replace(['\u{2018}', '\u{2019}'], "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    turn: u32,
    answer: String,
}
async fn answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(input): Json<Answer>,
) -> Result<Json<Value>, ApiError> {
    if input.answer.len() > 2000 {
        return Err(ApiError::bad_request("Đáp án quá dài"));
    }
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let mut state = load_session(&tx, id, u)?;
    if state.turn != input.turn {
        return Err(ApiError(
            axum::http::StatusCode::CONFLICT,
            "Câu hỏi đã được trả lời; tải lại phiên học".into(),
        ));
    }
    let q = state
        .question
        .as_ref()
        .ok_or_else(|| ApiError::bad_request("Đã hoàn thành phiên"))?;
    if q.shown_at == 0 {
        return Err(ApiError::bad_request("Hãy mở câu hỏi trước khi trả lời"));
    }
    let word = s
        .library
        .course_words
        .iter()
        .find(|w| w.id == q.word_id)
        .ok_or_else(ApiError::not_found)?;
    let (correct, feedback) = grade(&q.kind, word, &input.answer);
    let elapsed = (Utc::now().timestamp_millis() - q.shown_at).clamp(0, 600000);
    let rating = if !correct {
        1
    } else if elapsed > 10000 {
        2
    } else {
        3
    };
    let lang = s.library.course_word_lang(word);
    let mut cards = cards(&tx, u, Some(lang))?;
    let first = state.seen.insert(word.id.clone());
    let should_schedule = if state.mode == "review" {
        first
    } else {
        correct && !cards.contains_key(&word.id)
    };
    if should_schedule {
        let old = cards.get(&word.id);
        if state.mode == "review" && old.map(|c| c.version) != state.versions.get(&word.id).copied()
        {
            return Err(ApiError(
                axum::http::StatusCode::CONFLICT,
                "Từ đã được ôn trong phiên khác; mở lượt ôn mới".into(),
            ));
        }
        let now = Utc::now().timestamp();
        let card = schedule(old, rating, now)?;
        save_card(&tx, u, &word.id, lang, &card)?;
        tx.execute("INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at,lang) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![u,word.id,id,rating,elapsed,now,lang])?;
        cards.insert(word.id.clone(), card);
    }
    if first {
        tx.execute("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,crate::db::today(),((elapsed+999)/1000).clamp(1,600)])?;
    }
    state.queue.remove(0);
    if correct {
        state.completed += 1;
    } else {
        state.queue.push(word.id.clone());
    }
    state.turn += 1;
    make_question(&mut state, &s.library, &cards)?;
    tx.execute(
        "UPDATE course_sessions SET state_json=?1,finished_at=?2 WHERE id=?3 AND user_id=?4",
        params![
            serde_json::to_string(&state)?,
            if state.queue.is_empty() {
                Some(Utc::now().timestamp())
            } else {
                None
            },
            id,
            u
        ],
    )?;
    tx.commit()?;
    Ok(Json(
        json!({"correct":correct,"feedback":feedback,"entry":word,"rating":if should_schedule{Some(rating)}else{None},"completed":state.completed,"total":state.total,"done":state.queue.is_empty()}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_original_ts_fsrs6_reference_sequence() {
        // Generated offline from EnglishMoMo's ts-fsrs 5.4.2, fuzz disabled.
        let reference = [
            (3, 2.3065, 2.11810397, 1, 1600),
            (3, 2.3065, 2.11121424, 2, 174400),
            (3, 10.97104786, 2.1043314, 2, 1124800),
            (1, 1.5390125, 7.38997579, 3, 1125400),
            (2, 1.5390125, 8.25257267, 3, 1126300),
            (3, 1.57184156, 8.23954847, 2, 1299100),
        ];
        let mut old = None;
        let mut now = 1000;
        for (rating, stability, difficulty, state, due) in reference {
            let card = schedule(old.as_ref(), rating, now).unwrap();
            assert!(
                (card.stability as f64 - stability).abs() < 0.0001,
                "stability {} != {}",
                card.stability,
                stability
            );
            assert!((card.difficulty as f64 - difficulty).abs() < 0.0001);
            assert_eq!((card.state, card.due_at), (state, due));
            now = card.due_at;
            old = Some(card);
        }
    }
    #[test]
    fn fsrs_learning_relearning_and_levels() {
        let first = schedule(None, 3, 1000).unwrap();
        assert_eq!(
            (first.state, first.learning_step, first.due_at),
            (1, 1, 1600)
        );
        let graduated = schedule(Some(&first), 3, 1600).unwrap();
        assert_eq!(graduated.state, 2);
        assert!(graduated.due_at >= 1600 + 86400);
        let forgotten = schedule(Some(&graduated), 1, graduated.due_at).unwrap();
        assert_eq!(
            (forgotten.state, forgotten.lapses, forgotten.due_at),
            (3, 1, graduated.due_at + 600)
        );
        let restored = schedule(Some(&forgotten), 3, forgotten.due_at).unwrap();
        assert_eq!(restored.state, 2);
        assert_eq!(restored.reps, 4);
        assert_eq!(level(&forgotten), 1);
    }
    #[test]
    fn typed_answers_accept_curly_apostrophes_and_spacing() {
        assert_eq!(
            typed(" Break  someone’s heart "),
            typed("break someone's heart")
        );
        assert_ne!(typed("break someone heart"), typed("break someone's heart"));
        assert!(
            crate::topics::fold_search("Sức khỏe tốt")
                .contains(&crate::topics::fold_search("suc khoe"))
        );
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Known {
    word_id: String,
}
async fn known(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(input): Json<Known>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let mut state = load_session(&tx, id, u)?;
    if state.mode != "learn"
        || !state.queue.contains(&input.word_id)
        || state.seen.contains(&input.word_id)
        || state.question.as_ref().is_some_and(|q| q.shown_at != 0)
    {
        return Err(ApiError::bad_request(
            "Chỉ đánh dấu từ đã thuộc trong lúc xem thẻ mới",
        ));
    }
    let lang = s
        .library
        .course_word(&input.word_id)
        .map_or("en", |w| s.library.course_word_lang(w));
    let mut cards = cards(&tx, u, Some(lang))?;
    if !cards.contains_key(&input.word_id) {
        let now = Utc::now().timestamp();
        let card = schedule(None, 4, now)?;
        save_card(&tx, u, &input.word_id, lang, &card)?;
        tx.execute("INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at,lang) VALUES(?1,?2,?3,4,0,?4,?5)",params![u,input.word_id,id,now,lang])?;
        cards.insert(input.word_id.clone(), card);
        tx.execute("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,1) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+1",params![u,crate::db::today()])?;
    }
    state.queue.retain(|w| w != &input.word_id);
    state.seen.insert(input.word_id);
    state.completed += 1;
    state.turn += 1;
    make_question(&mut state, &s.library, &cards)?;
    tx.execute(
        "UPDATE course_sessions SET state_json=?1,finished_at=?2 WHERE id=?3 AND user_id=?4",
        params![
            serde_json::to_string(&state)?,
            if state.queue.is_empty() {
                Some(Utc::now().timestamp())
            } else {
                None
            },
            id,
            u
        ],
    )?;
    tx.commit()?;
    Ok(Json(
        json!({"completed":state.completed,"total":state.total}),
    ))
}

async fn ranking(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<LangQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let lang = scope_lang(&c, u, q.lang.as_deref(), q.exam)?;
    let mut st=c.prepare("SELECT u.id,u.display_name,COUNT(*) FROM course_cards c JOIN users u ON u.id=c.user_id WHERE c.lang=?1 GROUP BY u.id ORDER BY COUNT(*) DESC,u.id LIMIT 20")?;
    let rows=st.query_map([lang],|r|Ok(json!({"mine":r.get::<_,i64>(0)?==u,"display_name":r.get::<_,String>(1)?,"learned":r.get::<_,i64>(2)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(json!({"lang":lang,"ranking":rows})))
}
