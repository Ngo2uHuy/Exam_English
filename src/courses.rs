//! EnglishMoMo's course-based vocabulary learning, independent of exam flashcards.
use std::collections::{HashMap, HashSet};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use chrono::Utc;
use fsrs::MemoryState;
use rand::{RngExt, seq::SliceRandom};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{Exam, LANGS, Library, SrcMap},
    method::{self, Learner},
    srs::Scheduling,
};

/// Ids of the generated handwriting deck (CHINESE_PLAN.md §10.3): one card per character of
/// the HSK handwriting lists, self-rated after writing on paper.
pub const HANDWRITING_PREFIX: &str = "zhw:";
/// Course of the handwriting deck, opened by the roadmap's `handwriting` sessions.
pub const HANDWRITING_COURSE: &str = "zh-handwriting";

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
    pub zh: Option<Box<ZhWord>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ja: Option<Box<JaWord>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ko: Option<Box<KoWord>>,
    /// Field → source code (LEVELS_PLAN.md §4.6), nested fields as `zh.hanviet`; absent means
    /// `legacy`. Korean keeps its own map in `ko.src`.
    #[serde(default, skip_serializing_if = "SrcMap::is_empty")]
    pub src: SrcMap,
    /// Native reviewer, written from `reviews.txt` only: agents never set it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
    /// `recognize`: the low-frequency tail is drilled meaning-only (§4.4).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drill: Option<String>,
    /// `draft` | `reviewed` for English words, which have no language block to carry it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}
/// Korean-only fields of a course word (KOREAN_PLAN.md §2.1); validated by ko::validate.
/// `src` maps each field to the catalog id (or self/rule/template/ai-norm/ai) it came from.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KoWord {
    /// TOPIK 급 1..6, matching the `topik{n}.json` file name.
    pub topik: u8,
    /// 품사 as krdict writes it (명사, 동사…).
    pub pos: String,
    /// Standard pronunciation in Hangul, only when it differs from the spelling.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pron: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hanja: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hanviet: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hv_trap: Option<String>,
    /// Irregular conjugation class: ㄷ ㅂ ㅅ ㅎ 르 러 우.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conj: Option<String>,
    #[serde(default)]
    pub examples: Vec<KoExample>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub semcat: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub krdict_id: Option<u32>,
    pub src: std::collections::BTreeMap<String, String>,
    /// `draft` | `reviewed`.
    pub status: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KoExample {
    pub ko: String,
    #[serde(default)]
    pub vi: String,
    #[serde(default)]
    pub src: std::collections::BTreeMap<String, String>,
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
impl CourseWord {
    /// Handwriting card of the generated deck, not an HSK word.
    pub fn is_handwriting(&self) -> bool {
        self.id.starts_with(HANDWRITING_PREFIX)
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JaExample {
    pub ja: String,
    pub furigana: String,
    pub vi: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vi_src: Option<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vi_src: Option<String>,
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
        .route("/api/sources", get(sources))
}

/// Source registry for the provenance line of word cards; public like the README credits.
async fn sources(State(state): State<AppState>) -> Json<Value> {
    Json(crate::content::provenance::sources_json(&state.library))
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
    let mut stmt = db.prepare_cached("SELECT word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version FROM course_cards WHERE user_id=?1 AND (?2 IS NULL OR lang=?2)")?;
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

// Defaults: same FSRS-6 weights, 90% retention and 1m/10m learning, 10m relearning
// as ts-fsrs 5.4.2 in the original app. Intervals are deterministic (no fuzz).
#[cfg(test)]
fn schedule(old: Option<&Card>, rating: u8, now: i64) -> Result<Card, ApiError> {
    schedule_with(old, rating, now, &Scheduling::default())
}
/// `srs`: the learner's personal weights and exam-date retention (srs.rs).
fn schedule_with(
    old: Option<&Card>,
    rating: u8,
    now: i64,
    srs: &Scheduling,
) -> Result<Card, ApiError> {
    let fsrs = srs.fsrs().map_err(ApiError::internal)?;
    let elapsed = old.map_or(0, |c| ((now - c.last_review).max(0) / 86400) as u32);
    let memory = old.map(|c| MemoryState {
        stability: c.stability,
        difficulty: c.difficulty,
        stability_fast: c.stability,
    });
    let states = fsrs
        .next_states(memory, srs.retention, elapsed)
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
    c.execute_cached("INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14) ON CONFLICT(user_id,word_id) DO UPDATE SET stability=excluded.stability,difficulty=excluded.difficulty,state=excluded.state,learning_step=excluded.learning_step,reps=excluded.reps,lapses=excluded.lapses,correct_count=excluded.correct_count,wrong_count=excluded.wrong_count,last_review=excluded.last_review,due_at=excluded.due_at,version=excluded.version",params![u,word_id,card.stability,card.difficulty,card.state,card.learning_step,card.reps,card.lapses,card.correct_count,card.wrong_count,card.last_review,card.due_at,card.version,lang])?;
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
pub(crate) fn scope_lang(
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
            .ok_or_else(|| ApiError::bad_request("lang phải là en, zh, ja hoặc ko"));
    }
    if let Some(exam) = exam {
        return Ok(exam.lang());
    }
    Ok(crate::api::active_exam(c, u)?.map_or("en", Exam::lang))
}
/// Words per lesson and per course, built once per library: the course pages counted them by
/// scanning every word of every language for each course or lesson.
pub(crate) struct CourseIndex {
    /// Word indexes (content order) per lesson id.
    words_by_lesson: HashMap<String, Vec<usize>>,
    /// Distinct lesson count and word indexes (content order) per course id.
    by_course: HashMap<String, (usize, Vec<usize>)>,
    /// Word indexes (content order) per `Library::course_word_lang`.
    by_lang: HashMap<String, Vec<usize>>,
    /// Frequency list and rank of the English high-frequency terms (lowercase), NGSL first.
    en_rank: HashMap<String, (&'static str, u32)>,
}
/// NGSL or TSL rank of an English word; the list files are in rank order.
pub(crate) fn frequency(lib: &Library, term: &str) -> Option<(&'static str, u32)> {
    course_index(lib).en_rank.get(&term.to_lowercase()).copied()
}

pub(crate) fn course_index(lib: &crate::content::Library) -> &CourseIndex {
    lib.course_index.get_or_init(|| {
        let mut words_by_lesson: HashMap<String, Vec<usize>> = HashMap::new();
        let mut by_lang: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, w) in lib.course_words.iter().enumerate() {
            words_by_lesson
                .entry(w.lesson_id.clone())
                .or_default()
                .push(i);
            by_lang
                .entry(lib.course_word_lang(w).to_owned())
                .or_default()
                .push(i);
        }
        let mut by_course = HashMap::new();
        for c in &lib.courses {
            let lessons: HashSet<&String> = lib
                .course_lessons
                .iter()
                .filter(|l| l.course_id == c.id)
                .map(|l| &l.id)
                .collect();
            // Through the lesson index: a scan of every word per course grows as courses × words.
            let mut words: Vec<usize> = lessons
                .iter()
                .filter_map(|l| words_by_lesson.get(*l))
                .flatten()
                .copied()
                .collect();
            words.sort_unstable();
            by_course.insert(c.id.clone(), (lessons.len(), words));
        }
        let mut en_rank = HashMap::new();
        for (list, prefix) in [("NGSL", "ngsl-"), ("TSL", "tsl-")] {
            let words = lib
                .course_words
                .iter()
                .filter(|w| w.lesson_id.starts_with(prefix));
            for (rank, w) in (1..).zip(words) {
                en_rank.entry(w.term.to_lowercase()).or_insert((list, rank));
            }
        }
        CourseIndex {
            words_by_lesson,
            by_course,
            by_lang,
            en_rank,
        }
    })
}

impl CourseIndex {
    /// Indexes of the words whose `course_word_lang` is `lang`, in content order.
    pub(crate) fn lang_word_ids(&self, lang: &str) -> &[usize] {
        self.by_lang.get(lang).map_or(&[], Vec::as_slice)
    }
    pub(crate) fn lesson_word_ids(&self, lesson_id: &str) -> &[usize] {
        self.words_by_lesson
            .get(lesson_id)
            .map_or(&[], Vec::as_slice)
    }
    pub(crate) fn lesson_words<'a>(
        &'a self,
        lib: &'a crate::content::Library,
        lesson_id: &str,
    ) -> impl Iterator<Item = &'a CourseWord> + 'a {
        self.words_by_lesson
            .get(lesson_id)
            .into_iter()
            .flatten()
            .map(|&i| &lib.course_words[i])
    }
}

async fn courses(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<LangQuery>,
) -> Result<Json<Value>, ApiError> {
    let (lang, cards, leeches) = {
        let c = s.db.conn();
        let lang = scope_lang(&c, u, q.lang.as_deref(), q.exam)?;
        (
            lang,
            cards(&c, u, Some(lang))?,
            crate::srs::leech_ids(&c, u, lang)?,
        )
    };
    let now = Utc::now().timestamp();
    // Leeches wait for a reset (srs.rs), so they are not counted as due.
    let due = |id: &String, c: &Card| c.due_at <= now && !leeches.contains(id);
    let index = course_index(&s.library);
    let rows:Vec<_>=s.library.courses.iter().filter(|c| c.lang == lang).map(|c| {
        let (lessons, words) = index.by_course.get(&c.id).map_or((0, Vec::new()), |(n, w)| (*n, w.iter().map(|&i| &s.library.course_words[i]).collect()));
        let mut row = json!({"course":c,"lessons":lessons,"words":words.len(),"learned":words.iter().filter(|w|cards.contains_key(&w.id)).count(),"due":words.iter().filter(|w|cards.get(&w.id).is_some_and(|c|due(&w.id,c))).count()});
        // Japanese has word and kanji courses; en/zh rows keep their shape.
        if c.lang == "ja" {
            let kanji = words.iter().any(|w| w.ja.as_deref().is_some_and(JaWord::is_kanji));
            row["kind"] = json!(if kanji { "kanji" } else { "word" });
        }
        row
    }).collect();
    Ok(Json(
        json!({"lang":lang,"courses":rows,"learned":cards.len(),"due":cards.iter().filter(|(id,c)|due(id,c)).count()}),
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
    let index = course_index(&s.library);
    let rows:Vec<_>=s.library.course_lessons.iter().filter(|l|l.course_id==id).map(|l| {
        let words:Vec<_>=index.lesson_words(&s.library, &l.id).collect();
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
    let words: Vec<_> = course_index(&s.library)
        .lesson_words(&s.library, &id)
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
                    || w.zh.as_deref().is_some_and(|z| {
                        crate::topics::fold_search(&z.pinyin).contains(&query)
                            || z.hanviet
                                .as_ref()
                                .is_some_and(|hv| crate::topics::fold_search(hv).contains(&query))
                    })
                    || w.ja.as_deref().is_some_and(|j| {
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
    /// Exam context for card kinds; sessions saved before it existed use the uniform ladder.
    #[serde(default)]
    learner: Learner,
}
#[derive(Serialize, Deserialize)]
struct Question {
    word_id: String,
    kind: String,
    options: Vec<String>,
    shown_at: i64,
    /// Card stability level when asked (furigana/pinyin display).
    #[serde(default)]
    level: u8,
}
/// Exam context of a learner for one language: the HSK/JLPT profile, the English profile that
/// is active (else the latest one), the tone gate and the handwriting option.
fn learner_for(c: &rusqlite::Connection, u: i64, lang: &str) -> Result<Learner, ApiError> {
    let exam = match lang {
        "zh" => Some(Exam::Hsk),
        "ja" => Some(Exam::Jlpt),
        "ko" => Some(Exam::Topik),
        _ => c
            .query_row(
                "SELECT exam FROM exam_profiles WHERE user_id=?1 AND exam IN ('toeic','ielts') ORDER BY exam=(SELECT active_exam FROM users WHERE id=?1) DESC,updated_at DESC LIMIT 1",
                [u],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .and_then(|e| Exam::parse(&e)),
    };
    let Some(exam) = exam else {
        return Ok(Learner::default());
    };
    let target: Option<f64> = c
        .query_row(
            "SELECT target FROM exam_profiles WHERE user_id=?1 AND exam=?2",
            params![u, exam.as_str()],
            |r| r.get(0),
        )
        .optional()?;
    let level = match (exam, target) {
        (Exam::Hsk, Some(t)) => crate::reports::hsk_level(t),
        (Exam::Jlpt, Some(t)) => t.round().clamp(1.0, 5.0) as u8,
        (Exam::Topik, Some(t)) => t.round().clamp(1.0, 6.0) as u8,
        _ => 0,
    };
    let zh = exam == Exam::Hsk;
    Ok(Learner {
        exam: Some(exam),
        level,
        tone_gate: zh && crate::zh::tones::gate_passed(c, u)?,
        handwriting: zh && crate::roadmap::handwriting_on(c, u, level)?,
    })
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
    let leeches = crate::srs::leech_ids(&c, u, lang)?;
    // Background re-training; this session keeps the parameters stored now.
    crate::srs::retrain_if_due(&s.db, &c, u, lang)?;
    let learner = learner_for(&c, u, lang)?;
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
    let mut words: Vec<_> = course_index(&s.library)
        .lang_word_ids(lang)
        .iter()
        .map(|&i| &s.library.course_words[i])
        .filter(|w| {
            if input.mode == "learn" {
                topic_words.as_ref().map_or_else(
                    || Some(&w.lesson_id) == input.lesson_id.as_ref(),
                    |ids| ids.contains(&w.id),
                ) && !cards.contains_key(&w.id)
            } else {
                topic_words.as_ref().is_none_or(|ids| ids.contains(&w.id))
                    && cards.get(&w.id).is_some_and(|c| c.due_at <= now)
                    && !leeches.contains(&w.id)
            }
        })
        .collect();
    if input.mode == "review" {
        words.sort_by_key(|w| cards[&w.id].due_at);
    }
    words.truncate(if input.mode == "learn" { 5 } else { 30 });
    if input.mode == "learn" && lang == "ja" {
        let today = crate::reports::unix_at(crate::reports::today());
        let kanji = attach_kanji(
            &s.library,
            &words,
            &cards,
            kanji_learned_since(&c, u, today)?,
        );
        words.extend(kanji);
    }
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
        learner,
    };
    let next = card_mode(&c, u, &state.queue)?;
    make_question(&mut state, &s.library, &cards, next)?;
    c.execute_cached(
        "INSERT INTO course_sessions(user_id,state_json,created_at) VALUES(?1,?2,?3)",
        params![u, serde_json::to_string(&state)?, now],
    )?;
    let id = c.last_insert_rowid();
    let preview: Vec<_> = words
        .iter()
        .map(|w| {
            let card = cards.get(&w.id);
            let mut v = word_view(w, card);
            display_flags(&mut v, w, &learner, card.map_or(1, level));
            v
        })
        .collect();
    Ok(Json(json!({"id":id,"mode":state.mode,"preview":preview})))
}
/// Kanji learned since `since` (first review of a `jak:` card).
fn kanji_learned_since(c: &rusqlite::Connection, u: i64, since: i64) -> Result<u32, ApiError> {
    Ok(c.query_row_cached(
        "SELECT COUNT(*) FROM (SELECT MIN(reviewed_at) f FROM course_reviews WHERE user_id=?1 AND lang='ja' AND word_id LIKE 'jak:%' GROUP BY word_id) WHERE f>=?2",
        params![u, since],
        |r| r.get(0),
    )?)
}
/// Kanji cards for the characters of words being learned that the learner has no card for
/// yet: at most `KANJI_PER_ROUND` a round and `KANJI_CEILING` a day (JAPANESE_PLAN.md §10.1 #3).
fn attach_kanji<'a>(
    lib: &'a Library,
    words: &[&'a CourseWord],
    cards: &HashMap<String, Card>,
    today: u32,
) -> Vec<&'a CourseWord> {
    let room = (method::KANJI_CEILING.saturating_sub(today) as usize).min(method::KANJI_PER_ROUND);
    let mut out: Vec<&CourseWord> = Vec::new();
    for ch in words
        .iter()
        .filter(|w| w.ja.as_deref().is_some_and(|j| !j.is_kanji()))
        .flat_map(|w| w.term.chars())
    {
        if out.len() >= room {
            break;
        }
        let Some(k) = lib.course_word(&format!("jak:{ch}")) else {
            continue;
        };
        if !cards.contains_key(&k.id)
            && !out.iter().any(|o| o.id == k.id)
            && !words.iter().any(|w| w.id == k.id)
        {
            out.push(k);
        }
    }
    out
}
/// Reading aids by method: furigana until stability 3 (ja), pinyin by HSK level (zh).
fn display_flags(v: &mut Value, w: &CourseWord, l: &Learner, card_level: u8) {
    if w.ja.is_some() {
        v["show_furigana"] = json!(method::show_furigana(card_level));
    } else if w.zh.is_some() {
        v["show_pinyin"] = json!(method::show_pinyin(l.level, card_level));
    }
}
/// How the next card is asked (E7).
#[derive(Clone, Copy)]
struct CardMode {
    competitive: bool,
    /// Rated Good twice: recall by typing instead of recognising among options.
    typed: bool,
}
/// The `e7_ab` user flag keeps half of the learner's words on the old cards, to compare them.
fn card_mode(c: &rusqlite::Connection, u: i64, queue: &[String]) -> Result<CardMode, ApiError> {
    let Some(id) = queue.first() else {
        return Ok(CardMode {
            competitive: false,
            typed: false,
        });
    };
    if crate::metrics::flag(c, u, "e7_ab")? && crate::metrics::arm(u, "e7", id) == 0 {
        return Ok(CardMode {
            competitive: false,
            typed: false,
        });
    }
    let goods: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM (SELECT 1 FROM course_reviews WHERE user_id=?1 AND word_id=?2 AND rating>=3 LIMIT 2)",
        params![u, id],
        |r| r.get(0),
    )?;
    Ok(CardMode {
        competitive: true,
        typed: goods >= 2,
    })
}
fn make_question(
    state: &mut Session,
    lib: &Library,
    cards: &HashMap<String, Card>,
    mode: CardMode,
) -> Result<(), ApiError> {
    let Some(id) = state.queue.first() else {
        state.question = None;
        return Ok(());
    };
    let w = lib.course_word(id).ok_or_else(ApiError::not_found)?;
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
    let ja = w.ja.as_deref();
    // Japanese gets its own kinds so it never falls into the English typing branch. Weights
    // follow the learner's exam (method.rs); kinds without content fall back below.
    let kinds = method::card_kinds(
        lib.course_word_lang(w),
        &state.learner,
        lv,
        ja.is_some_and(JaWord::is_kanji),
        w.is_handwriting(),
    );
    let mut rng = rand::rng();
    let mut kind = method::pick(&kinds, rng.random_range(0.0f32..1.0));
    if kind == "write" {
        state.question = Some(Question {
            word_id: w.id.clone(),
            kind: kind.into(),
            options: vec![],
            shown_at: 0,
            level: lv,
        });
        return Ok(());
    }
    let mut reading_options = None;
    if let Some(j) = ja {
        let han = crate::cjk::text::has_han(&w.term);
        kind = match kind {
            "reading" if !han || j.kana.is_empty() => "ja2vi",
            "hyoki" if !han => "ja2vi",
            "cloze" if ja_cloze_example(w).is_none() => "vi2ja",
            "kanji_reading" => match crate::ja::kanji::reading_choices(&lib.ja_kanji, &w.term) {
                Some((own, mut others)) => {
                    let mut options = vec![own[rng.random_range(0..own.len())].clone()];
                    others.shuffle(&mut rng);
                    options.extend(others.into_iter().take(3));
                    reading_options = Some(options);
                    kind
                }
                None => "kanji2vi",
            },
            k => k,
        };
    } else if let Some(k) = w.ko.as_deref() {
        // KOREAN_PLAN.md §8.3: kinds a word has no content for fall back.
        kind = match kind {
            "hv2ko" if k.hanviet.is_none() => "ko2vi",
            "pron" => match ko_pron_options(w) {
                Some(options) => {
                    reading_options = Some(options);
                    kind
                }
                None => "ko2vi",
            },
            "cloze" if ko_cloze_example(w).is_none() => "ko2vi",
            "dictation" if k.examples.is_empty() => "listen",
            k => k,
        };
    } else if kind == "cloze" && zh && cloze_example(w).is_none() {
        kind = "zh2vi";
    } else if kind == "cloze" && !zh && en_cloze(w).is_none() {
        kind = "en2vi";
    }
    if mode.typed
        && !method::is_typing(kind)
        && w.drill.as_deref() != Some("recognize")
        && !ja.is_some_and(JaWord::is_kanji)
    {
        let typed = if ja.is_some() {
            Some("vi2ja")
        } else if w.ko.is_some() {
            Some("vi2ko")
        } else if zh {
            // Typed pinyin only once the tone gate is passed (method.rs).
            state.learner.tone_gate.then_some("pinyin")
        } else {
            Some("vi2en")
        };
        if let Some(typed) = typed {
            kind = typed;
            reading_options = None;
        }
    }
    let by_meaning = matches!(kind, "en2vi" | "zh2vi" | "ja2vi" | "kanji2vi" | "ko2vi");
    // Words of the course's lessons in content order, without scanning every word.
    let index = course_index(lib);
    let mut pool: Vec<usize> = lessons
        .iter()
        .flat_map(|l| index.lesson_word_ids(l))
        .copied()
        .collect();
    pool.sort_unstable();
    let (term, meaning) = (w.term.to_lowercase(), w.meaning_vi.to_lowercase());
    let mut candidates: Vec<_> = pool
        .into_iter()
        .map(|i| &lib.course_words[i])
        .filter(|p| {
            p.id != w.id && p.term.to_lowercase() != term && p.meaning_vi.to_lowercase() != meaning
        })
        .collect();
    if kind == "hyoki" {
        candidates.retain(|p| crate::cjk::text::has_han(&p.term));
    }
    if kind == "hv2ko" {
        // Only Sino-Korean words, and none read the same in Hán Việt.
        let hv = |p: &CourseWord| p.ko.as_deref().and_then(|k| k.hanviet.clone());
        let own = hv(w);
        candidates.retain(|p| hv(p).is_some() && hv(p) != own);
    }
    if mode.competitive {
        crate::distractors::rank(w, &mut candidates, &mut rng);
    } else {
        candidates.shuffle(&mut rng);
    }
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
    if let Some(o) = reading_options {
        options = o;
    }
    if options.len() < 2 && kind != "reading" {
        kind = if zh {
            "pinyin"
        } else if ja.is_some() {
            "vi2ja"
        } else if w.ko.is_some() {
            "vi2ko"
        } else {
            "vi2en"
        };
    }
    if matches!(
        kind,
        "vi2en" | "pinyin" | "vi2ja" | "reading" | "vi2ko" | "dictation"
    ) {
        options.clear();
    } else {
        options.shuffle(&mut rng);
    }
    state.question = Some(Question {
        word_id: w.id.clone(),
        kind: kind.into(),
        options,
        shown_at: 0,
        level: lv,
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
        tx.execute_cached(
            "UPDATE course_sessions SET state_json=?1 WHERE id=?2 AND user_id=?3",
            params![serde_json::to_string(&state)?, id, u],
        )?;
    }
    tx.commit()?;
    let question = state.question.as_ref().and_then(|q| {
        s.library
            .course_word(&q.word_id)
            .map(|w| question_view(&s.library, q, w, &state.learner))
    });
    Ok(Json(
        json!({"id":id,"mode":state.mode,"total":state.total,"completed":state.completed,"turn":state.turn,"question":question}),
    ))
}
/// First example sentence that contains the term, for the fill-in-the-blank kind.
fn cloze_example(w: &CourseWord) -> Option<&ZhExample> {
    w.zh.as_deref()?
        .examples
        .iter()
        .find(|e| e.zh.contains(&w.term))
}
/// First Japanese example sentence that contains the term, for the cloze kind.
fn ja_cloze_example(w: &CourseWord) -> Option<&JaExample> {
    w.ja.as_deref()?
        .examples
        .iter()
        .find(|e| e.ja.contains(&w.term))
}
/// First Korean example sentence that holds the term as written, for the cloze kind.
fn ko_cloze_example(w: &CourseWord) -> Option<&KoExample> {
    w.ko.as_deref()?
        .examples
        .iter()
        .find(|e| e.ko.contains(&w.term))
}
/// Choices for the `pron` kind, the standard pronunciation first: the spelling and the
/// engine's partial results are where learners stop (학교 → 학교).
fn ko_pron_options(w: &CourseWord) -> Option<Vec<String>> {
    let said = w.ko.as_deref()?.pron.clone()?;
    let engine = crate::ko::pron::pron(&w.term);
    let mut out = vec![said];
    for o in std::iter::once(w.term.clone())
        .chain(engine.stages)
        .chain([engine.text])
    {
        if out.len() == 4 {
            break;
        }
        if !out.contains(&o) {
            out.push(o);
        }
    }
    (out.len() >= 2).then_some(out)
}
/// Byte range of the first whole-word, case-insensitive match of `term` in an English sentence.
fn en_gap(sentence: &str, term: &str) -> Option<(usize, usize)> {
    let (hay, needle) = (
        sentence.to_ascii_lowercase(),
        term.trim().to_ascii_lowercase(),
    );
    if needle.is_empty() {
        return None;
    }
    let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '\'' || c == '-');
    hay.match_indices(&needle)
        .map(|(i, m)| (i, i + m.len()))
        .find(|(a, b)| !word(hay[..*a].chars().next_back()) && !word(hay[*b..].chars().next()))
}
/// English fill-in-the-blank (TOEIC Part 5/6): the example sentence when it holds the term.
fn en_cloze(w: &CourseWord) -> Option<(String, String)> {
    if w.zh.is_some() || w.ja.is_some() {
        return None;
    }
    let (a, b) = en_gap(&w.example_en, &w.term)?;
    Some((
        format!("{}_____{}", &w.example_en[..a], &w.example_en[b..]),
        w.example_vi.clone(),
    ))
}
fn question_view(lib: &Library, q: &Question, w: &CourseWord, l: &Learner) -> Value {
    if q.kind == "write" {
        let z = w.zh.as_deref();
        let ch = lib.zh_chars.iter().find(|c| c.char == w.term);
        // A word that holds the character, with the character hidden.
        let context = z
            .and_then(|z| z.examples.first())
            .map(|e| json!({"text":e.zh.replace(&w.term, "＿"),"pinyin":e.pinyin,"vi":e.vi}));
        return json!({"word_id":w.id,"kind":q.kind,"lang":lib.course_word_lang(w),"options":q.options,
            "prompt":z.map_or("", |z| z.pinyin.as_str()),"hint":w.meaning_vi,"audio_text":Value::Null,
            "context":context,"self_rated":true,"answers":["again","good"],
            "reveal":{"term":w.term,"strokes":ch.map(|c| c.strokes),"radical_vi":ch.and_then(|c| c.radical_vi.as_ref()),"hanviet":z.and_then(|z| z.hanviet.as_ref())}});
    }
    let (prompt, hint) = match q.kind.as_str() {
        "reading" | "kanji_reading" => (w.term.clone(), Some(w.meaning_vi.clone())),
        "hyoki" => (
            w.ja.as_deref().map_or(w.term.clone(), |j| j.kana.clone()),
            Some(w.meaning_vi.clone()),
        ),
        "cloze" if w.ja.is_some() => ja_cloze_example(w).map_or_else(
            || (w.term.clone(), None),
            |e| (e.ja.replacen(&w.term, "＿＿", 1), Some(e.vi.clone())),
        ),
        "en2vi" | "zh2vi" | "ja2vi" | "kanji2vi" | "ko2vi" => (w.term.clone(), None),
        "pron" => (w.term.clone(), Some(w.meaning_vi.clone())),
        "hv2ko" => {
            let k = w.ko.as_deref();
            let hv = k.and_then(|k| k.hanviet.clone()).unwrap_or_default();
            let prompt = match k.and_then(|k| k.hanja.as_ref()) {
                Some(h) => format!("{hv} ({h})"),
                None => hv,
            };
            (prompt, Some(w.meaning_vi.clone()))
        }
        "cloze" if w.ko.is_some() => ko_cloze_example(w).map_or_else(
            || (w.term.clone(), None),
            |e| (e.ko.replacen(&w.term, "＿＿", 1), Some(e.vi.clone())),
        ),
        "dictation" => (
            "Nghe và gõ lại câu".to_string(),
            w.ko.as_deref()
                .and_then(|k| k.examples.first())
                .map(|e| e.vi.clone()),
        ),
        "listen" => ("Nghe và chọn từ đúng".to_string(), None),
        "pinyin" => (w.term.clone(), Some(w.meaning_vi.clone())),
        "cloze" if w.zh.is_some() => cloze_example(w).map_or_else(
            || (w.term.clone(), None),
            |e| (e.zh.replacen(&w.term, "＿＿", 1), Some(e.vi.clone())),
        ),
        "cloze" => en_cloze(w).map_or_else(|| (w.term.clone(), None), |(p, h)| (p, Some(h))),
        _ => (w.meaning_vi.clone(), None),
    };
    let mut v = json!({"word_id":w.id,"kind":q.kind,"lang":lib.course_word_lang(w),"options":q.options,"prompt":prompt,"hint":hint,"audio_text":if q.kind=="listen"{Some(&w.term)}else{None}});
    // Kana of a Japanese word so TTS cannot pick a homophone or the wrong kanji reading.
    if q.kind == "listen"
        && let Some(j) = w.ja.as_deref().filter(|j| !j.kana.is_empty())
    {
        v["audio_reading"] = json!(j.kana);
    }
    if q.kind == "dictation"
        && let Some(e) = w.ko.as_deref().and_then(|k| k.examples.first())
    {
        v["audio_text"] = json!(e.ko);
    }
    display_flags(&mut v, w, l, q.level.max(1));
    v
}
/// Chinese answers ignore spacing and full-width forms; traditional is accepted for the term.
fn zh_term_eq(w: &CourseWord, given: &str) -> bool {
    // Terms are all Han; an IME's trailing 。/！ must not turn a right answer wrong.
    let norm = crate::zh::text::normalize_zh;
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
    use crate::ja::{kana, reading::grade_reading, text::normalize_ja};
    let g = normalize_ja(given);
    if g.is_empty() {
        return false;
    }
    let Some(j) = w.ja.as_deref() else {
        return g == normalize_ja(&w.term);
    };
    g == normalize_ja(&w.term)
        || j.alt.iter().any(|a| g == normalize_ja(a))
        || (!j.kana.is_empty()
            && (kana::to_hiragana(&g) == kana::to_hiragana(&normalize_ja(&j.kana))
                // Romaji: `g` has `-` as ー and lost the n' apostrophe, so grade the raw answer.
                || (g.chars().all(|c| c.is_ascii_alphabetic() || c == 'ー')
                    && grade_reading(given, &j.kana).is_correct())))
}
/// (correct, feedback) for one answer; feedback only distinguishes pinyin tone slips.
fn grade(lib: &Library, kind: &str, w: &CourseWord, given: &str) -> (bool, Option<&'static str>) {
    use crate::zh::pinyin::{PinyinGrade, grade_pinyin};
    match kind {
        // Self-rated after writing on paper: the learner says whether it came back.
        "write" => (given.trim() == "good", None),
        "zh2vi" | "ja2vi" | "kanji2vi" | "ko2vi" => (typed(given) == typed(&w.meaning_vi), None),
        _ if w.ko.is_some() => ko_grade(kind, w, given),
        "reading" if w.ja.is_some() => {
            let g =
                w.ja.as_deref()
                    .map_or(crate::ja::reading::ReadingGrade::Wrong, |j| {
                        crate::ja::reading::grade_reading(given, &j.kana)
                    });
            (g.is_correct(), Some(g.feedback()))
        }
        "kanji_reading" => {
            let key = crate::ja::kanji::reading_key(given);
            let ok = lib
                .ja_kanji
                .iter()
                .find(|k| k.char == w.term)
                .is_some_and(|k| {
                    crate::ja::kanji::readings(k).any(|r| crate::ja::kanji::reading_key(r) == key)
                });
            (ok, None)
        }
        "cloze" if w.ja.is_some() => (ja_term_eq(w, given), None),
        "vi2zh" | "listen" | "cloze" if w.zh.is_some() => (zh_term_eq(w, given), None),
        "vi2ja" | "listen" if w.ja.is_some() => (ja_term_eq(w, given), None),
        "pinyin" => match w.zh.as_deref().map_or(PinyinGrade::Wrong, |z| {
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
/// Korean kinds (KOREAN_PLAN.md §3.4). Near misses of typed answers are still recalled: their
/// feedback (`KO_HARD`) makes the rating Hard; a spacing slip is right with a reminder.
fn ko_grade(kind: &str, w: &CourseWord, given: &str) -> (bool, Option<&'static str>) {
    use crate::ko::{
        grade::{Verdict, dictation_accuracy, dictation_verdict, grade_typed},
        text::normalize_ko,
    };
    let verdict = |v: Verdict| match v {
        Verdict::Correct => (true, Some("ok")),
        Verdict::Near(k) => (true, Some(k.name())),
        Verdict::Hard => (true, Some("partial")),
        Verdict::Wrong => (false, Some("wrong")),
    };
    let Some(k) = w.ko.as_deref() else {
        return (false, None);
    };
    match kind {
        "vi2ko" => verdict(grade_typed(&w.term, given, true)),
        "dictation" => k.examples.first().map_or((false, None), |e| {
            verdict(dictation_verdict(dictation_accuracy(&e.ko, given)))
        }),
        "pron" => (
            normalize_ko(given) == normalize_ko(k.pron.as_deref().unwrap_or(&w.term)),
            None,
        ),
        _ => (normalize_ko(given) == normalize_ko(&w.term), None),
    }
}
/// Korean feedback that rates a recalled answer Hard.
const KO_HARD: [&str; 5] = ["laryngeal", "batchim", "vowel", "liaison", "partial"];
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
        .course_word(&q.word_id)
        .ok_or_else(ApiError::not_found)?;
    if q.kind == "write" && !matches!(input.answer.trim(), "again" | "good") {
        return Err(ApiError::bad_request(
            "Thẻ viết tay trả lời again hoặc good",
        ));
    }
    let (correct, feedback) = grade(&s.library, &q.kind, word, &input.answer);
    let expected_kana = (q.kind == "reading")
        .then(|| word.ja.as_deref().map(|j| j.kana.clone()))
        .flatten();
    let elapsed = (Utc::now().timestamp_millis() - q.shown_at).clamp(0, 600000);
    // Typing (IME, pinyin) gets more time before an answer counts as Hard (method.rs).
    let near = word.ko.is_some() && feedback.is_some_and(|f| KO_HARD.contains(&f));
    let rating = if !correct {
        1
    } else if near || method::hard_after_ms(&q.kind).is_some_and(|limit| elapsed > limit) {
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
    let mut leech = false;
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
        let srs = crate::srs::scheduling(&tx, u, lang)?;
        let card = schedule_with(old, rating, now, &srs)?;
        save_card(&tx, u, &word.id, lang, &card)?;
        tx.execute_cached("INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at,lang) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![u,word.id,id,rating,elapsed,now,lang])?;
        // Only a lapse can make a leech; it leaves review rotation from the next session.
        leech = card.lapses > old.map_or(0, |c| c.lapses)
            && crate::srs::leech_ids(&tx, u, lang)?.contains(&word.id);
        cards.insert(word.id.clone(), card);
    }
    if first {
        tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,crate::db::today(),((elapsed+999)/1000).clamp(1,600)])?;
    }
    state.queue.remove(0);
    if correct {
        state.completed += 1;
    } else {
        state.queue.push(word.id.clone());
    }
    state.turn += 1;
    let next = card_mode(&tx, u, &state.queue)?;
    make_question(&mut state, &s.library, &cards, next)?;
    tx.execute_cached(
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
        json!({"correct":correct,"feedback":feedback,"expected_kana":expected_kana,"entry":word,"rating":if should_schedule{Some(rating)}else{None},"leech":leech,"completed":state.completed,"total":state.total,"done":state.queue.is_empty()}),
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
    fn en_word(term: &str, example: &str) -> CourseWord {
        CourseWord {
            id: format!("t-{term}"),
            lesson_id: "l".into(),
            term: term.into(),
            ipa: String::new(),
            part_of_speech: String::new(),
            meaning_vi: "nghĩa".into(),
            example_en: example.into(),
            example_vi: "câu Việt".into(),
            image_url: None,
            zh: None,
            ja: None,
            ko: None,
            src: Default::default(),
            reviewed_by: None,
            drill: None,
            status: None,
        }
    }

    fn ko_word(term: &str, pron: Option<&str>, example: Option<&str>) -> CourseWord {
        let examples: Vec<Value> = example
            .into_iter()
            .map(|e| json!({"ko":e,"vi":"câu"}))
            .collect();
        serde_json::from_value(
            json!({"id":format!("ko:{term}"),"lesson_id":"l","term":term,
            "meaning_vi":"trường học","image_url":null,"ko":{"topik":1,"pos":"명사","pron":pron,
            "examples":examples,"src":{},"status":"reviewed"}}),
        )
        .unwrap()
    }

    #[test]
    fn korean_kinds_grade_near_misses_as_hard_and_fall_back_without_content() {
        let lib = Library::default();
        let w = ko_word("학교", Some("학꾜"), Some("학교에 가요."));
        let g = |kind: &str, given: &str| grade(&lib, kind, &w, given);
        assert_eq!(g("vi2ko", "학교"), (true, Some("ok")));
        assert_eq!(g("vi2ko", "hakgyo"), (true, Some("ok")));
        assert_eq!(g("vi2ko", "학꾜"), (true, Some("liaison")));
        assert_eq!(g("vi2ko", "나무"), (false, Some("wrong")));
        assert_eq!(g("dictation", "학교에가요"), (true, Some("ok")));
        assert_eq!(g("dictation", "학교 가요"), (true, Some("partial")));
        assert_eq!(g("pron", "학꾜"), (true, None));
        assert_eq!(g("pron", "학교"), (false, None));
        assert_eq!(g("listen", " 학교 "), (true, None));
        assert_eq!(g("ko2vi", "trường học"), (true, None));
        assert!(["liaison", "partial"].iter().all(|f| KO_HARD.contains(f)));
        assert!(!KO_HARD.contains(&"spacing"));
        let options = ko_pron_options(&w).unwrap();
        assert_eq!(options[0], "학꾜");
        assert!(options.contains(&"학교".to_string()));
        assert!(ko_pron_options(&ko_word("나무", None, None)).is_none());
        assert!(ko_cloze_example(&w).is_some());
        assert!(ko_cloze_example(&ko_word("가다", None, Some("학교에 가요."))).is_none());
    }

    #[test]
    fn english_cloze_needs_the_whole_word_in_the_example() {
        let w = en_word("Book", "Please book a table for two.");
        let (prompt, hint) = en_cloze(&w).unwrap();
        assert_eq!(prompt, "Please _____ a table for two.");
        assert_eq!(hint, "câu Việt");
        assert!(en_cloze(&en_word("book", "She has three notebooks.")).is_none());
        assert!(en_cloze(&en_word("book", "")).is_none());
        let phrase = en_word("break someone's heart", "Don't break someone's heart, Tom.");
        assert_eq!(en_cloze(&phrase).unwrap().0, "Don't _____, Tom.");
    }

    #[test]
    fn chinese_typed_terms_ignore_ime_punctuation_and_width() {
        let (lib, _) =
            Library::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"));
        let w = lib.course_word("zh:你好:ni3hao3").expect("你好");
        for given in ["你好", " 你 好 ", "你好。", "你好！"] {
            assert_eq!(grade(&lib, "vi2zh", w, given), (true, None), "{given}");
        }
        assert_eq!(grade(&lib, "vi2zh", w, "。"), (false, None));
        assert_eq!(grade(&lib, "vi2zh", w, "你"), (false, None));
    }

    #[test]
    fn handwriting_cards_are_self_rated_and_kanji_ride_on_new_words() {
        let (lib, _) =
            Library::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"));
        let w = lib.course_word("zhw:一").expect("handwriting deck");
        assert!(w.is_handwriting());
        assert_eq!(grade(&lib, "write", w, "good"), (true, None));
        assert_eq!(grade(&lib, "write", w, "again"), (false, None));
        let l = Learner {
            exam: Some(Exam::Hsk),
            level: 2,
            ..Learner::default()
        };
        assert_eq!(
            method::card_kinds("zh", &l, 3, false, true),
            vec![("write", 1.0)]
        );
        // Words of a learning round bring at most 3 new kanji, fewer near the daily ceiling.
        let words: Vec<&CourseWord> = lib
            .course_words
            .iter()
            .filter(|w| {
                w.ja.as_deref().is_some_and(|j| !j.is_kanji())
                    && w.term
                        .chars()
                        .any(|c| lib.course_word(&format!("jak:{c}")).is_some())
            })
            .take(5)
            .collect();
        assert_eq!(words.len(), 5);
        let none = HashMap::new();
        let kanji = attach_kanji(&lib, &words, &none, 0);
        assert!(!kanji.is_empty() && kanji.len() <= method::KANJI_PER_ROUND);
        assert!(kanji.iter().all(|k| k.id.starts_with("jak:")
            && words.iter().any(|w| w.term.contains(&k.term))));
        assert!(attach_kanji(&lib, &words, &none, method::KANJI_CEILING).is_empty());
        assert_eq!(attach_kanji(&lib, &words, &none, 4).len(), 1);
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
        let card = schedule_with(None, 4, now, &crate::srs::scheduling(&tx, u, lang)?)?;
        save_card(&tx, u, &input.word_id, lang, &card)?;
        tx.execute_cached("INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at,lang) VALUES(?1,?2,?3,4,0,?4,?5)",params![u,input.word_id,id,now,lang])?;
        cards.insert(input.word_id.clone(), card);
        tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,1) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+1",params![u,crate::db::today()])?;
    }
    state.queue.retain(|w| w != &input.word_id);
    state.seen.insert(input.word_id);
    state.completed += 1;
    state.turn += 1;
    let next = card_mode(&tx, u, &state.queue)?;
    make_question(&mut state, &s.library, &cards, next)?;
    tx.execute_cached(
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
    let mut st=c.prepare_cached("SELECT u.id,u.display_name,COUNT(*) FROM course_cards c JOIN users u ON u.id=c.user_id WHERE c.lang=?1 GROUP BY u.id ORDER BY COUNT(*) DESC,u.id LIMIT 20")?;
    let rows=st.query_map([lang],|r|Ok(json!({"mine":r.get::<_,i64>(0)?==u,"display_name":r.get::<_,String>(1)?,"learned":r.get::<_,i64>(2)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(json!({"lang":lang,"ranking":rows})))
}
