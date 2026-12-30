//! Smarter scheduling of course cards: personal FSRS-6 parameters trained from the learner's own
//! `course_reviews`, desired retention by exam date and leeches. Numbers live in method.rs.
use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{NaiveDate, Utc};
use fsrs::{
    ComputeParametersInput, ComputeParametersVersion, FSRS, FSRS6_DEFAULT_PARAMETERS, FSRSItem,
    FSRSReview, MemoryState, check_and_fill_parameters, compute_parameters,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{Exam, LANGS, Library},
    db::Db,
    method,
};

/// The optimiser returns its input untrained below this many items (fsrs 7 `MIN_ITEMS_TO_TRAIN`).
const MIN_TRAIN_ITEMS: usize = 64;

/// Ranges the FSRS-6 optimiser clips its weights to (fsrs 7 `clip_fsrs6_parameters`, one
/// relearning step); the crate itself accepts any finite vector.
const FSRS6_BOUNDS: [(f32, f32); 21] = [
    (0.0001, 100.0),
    (0.0001, 100.0),
    (0.0001, 100.0),
    (0.0001, 100.0),
    (1.0, 10.0),
    (0.001, 4.0),
    (0.001, 4.0),
    (0.001, 0.75),
    (0.0, 4.5),
    (0.0, 0.8),
    (0.001, 3.5),
    (0.001, 5.0),
    (0.001, 0.25),
    (0.001, 0.9),
    (0.0, 4.0),
    (0.0, 1.0),
    (1.0, 6.0),
    (0.0, 2.0),
    (0.0, 2.0),
    (0.0, 0.8),
    (0.1, 0.8),
];

// GET /api/srs is the SM-2 flashcard list (learning.rs); this status lives beside it.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/srs/status", get(status))
        .route("/api/srs/optimize", post(optimize))
        .route("/api/srs/leeches", get(leeches))
        .route("/api/srs/leeches/{card}/reset", post(reset_leech))
}

/// Parameters and desired retention one learner's cards of one language are scheduled with.
pub struct Scheduling {
    /// None: FSRS-6 defaults.
    pub params: Option<Vec<f32>>,
    pub retention: f32,
}

impl Default for Scheduling {
    fn default() -> Self {
        Self {
            params: None,
            retention: method::RETENTION_BASE,
        }
    }
}

impl Scheduling {
    pub fn fsrs(&self) -> fsrs::Result<FSRS> {
        FSRS::new(self.params.as_deref().unwrap_or(&FSRS6_DEFAULT_PARAMETERS))
    }
}

/// Personal parameters only when they are 21 finite FSRS-6 weights within the optimiser's
/// ranges, accepted unchanged by the crate, that schedule finite, positive intervals.
pub fn validate_params(p: &[f32]) -> Option<Vec<f32>> {
    if p.len() != FSRS6_BOUNDS.len()
        || p.iter()
            .zip(FSRS6_BOUNDS)
            .any(|(v, (low, high))| !v.is_finite() || *v < low || *v > high)
    {
        return None;
    }
    if check_and_fill_parameters(p).ok()? != p {
        return None;
    }
    let fsrs = FSRS::new(p).ok()?;
    let first = fsrs.next_states(None, method::RETENTION_BASE, 0).ok()?;
    let memory = MemoryState {
        stability: first.good.memory.stability,
        difficulty: first.good.memory.difficulty,
        stability_fast: first.good.memory.stability,
    };
    let later = fsrs
        .next_states(Some(memory), method::RETENTION_MAX, 3)
        .ok()?;
    [first.good, later.again, later.good, later.easy]
        .iter()
        .all(|s| s.interval.is_finite() && s.interval > 0.0 && s.memory.stability.is_finite())
        .then(|| p.to_vec())
}

fn stored_params(c: &Connection, u: i64, lang: &str) -> rusqlite::Result<Option<Vec<f32>>> {
    let json: Option<Option<String>> = c
        .query_row(
            "SELECT params_json FROM srs_params WHERE user_id=?1 AND lang=?2",
            params![u, lang],
            |r| r.get(0),
        )
        .optional()?;
    Ok(json
        .flatten()
        .and_then(|j| serde_json::from_str::<Vec<f32>>(&j).ok())
        .and_then(|p| validate_params(&p)))
}

/// Exam date of the learner's profile for `lang`: the active one first, else the nearest one
/// still ahead.
fn exam_date(c: &Connection, u: i64, lang: &str) -> rusqlite::Result<Option<NaiveDate>> {
    let codes = json!(Exam::codes_for_lang(lang)).to_string();
    let date: Option<String> = c
        .query_row(
            "SELECT exam_date FROM exam_profiles WHERE user_id=?1 AND exam IN (SELECT value FROM json_each(?2)) AND exam_date IS NOT NULL AND exam_date>=?3 ORDER BY exam=(SELECT active_exam FROM users WHERE id=?1) DESC,exam_date LIMIT 1",
            params![u, codes, crate::db::today()],
            |r| r.get(0),
        )
        .optional()?;
    Ok(date.and_then(|d| NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok()))
}

fn days_to(date: Option<NaiveDate>) -> Option<i64> {
    let today = NaiveDate::parse_from_str(&crate::db::today(), "%Y-%m-%d").ok()?;
    date.map(|d| (d - today).num_days())
}

/// Scheduling of `u`'s `lang` cards; stored parameters that no longer validate fall back to
/// the defaults.
pub fn scheduling(c: &Connection, u: i64, lang: &str) -> rusqlite::Result<Scheduling> {
    Ok(Scheduling {
        params: stored_params(c, u, lang)?,
        retention: method::desired_retention(days_to(exam_date(c, u, lang)?)),
    })
}

/// Word ids of `u`'s leeches in `lang`, kept out of normal review.
pub fn leech_ids(c: &Connection, u: i64, lang: &str) -> rusqlite::Result<HashSet<String>> {
    let mut st = c.prepare_cached(
        "SELECT word_id,lapses,leech_base FROM course_cards WHERE user_id=?1 AND lang=?2 AND lapses>=?3",
    )?;
    let rows = st.query_map(params![u, lang, method::LEECH_LAPSES], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, u32>(1)?,
            r.get::<_, u32>(2)?,
        ))
    })?;
    let mut ids = HashSet::new();
    for row in rows {
        let (id, lapses, base) = row?;
        if method::is_leech(lapses, base) {
            ids.insert(id);
        }
    }
    Ok(ids)
}

/// `u`'s leeches, most forgotten first; every language when `lang` is None.
pub fn leech_list(
    c: &Connection,
    lib: &Library,
    u: i64,
    lang: Option<&str>,
) -> rusqlite::Result<Vec<Value>> {
    let mut st = c.prepare_cached(
        "SELECT word_id,lang,lapses,last_review FROM course_cards WHERE user_id=?1 AND (?2 IS NULL OR lang=?2) AND lapses-leech_base>=?3 ORDER BY lapses DESC,word_id",
    )?;
    st.query_map(params![u, lang, method::LEECH_LAPSES], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, i64>(3)?,
        ))
    })?
    .map(|row| {
        let (id, lang, lapses, last_review) = row?;
        let word = lib.course_word(&id);
        Ok(json!({
            "card": id,
            "lang": lang,
            "term": word.map_or(id.as_str(), |w| w.term.as_str()),
            "meaning_vi": word.map(|w| w.meaning_vi.as_str()),
            "lapses": lapses,
            "last_review": last_review,
        }))
    })
    .collect()
}

/// FSRS training items from `(card, rating, reviewed_at)` rows sorted by card then time: one
/// item per later review a day or more after the previous one (whole days, as `schedule`
/// counts them), ordered by review time because the optimiser weights recent items more.
pub fn training_items(rows: &[(String, u32, i64)]) -> Vec<FSRSItem> {
    let mut items: Vec<(i64, FSRSItem)> = Vec::new();
    let mut card: Vec<FSRSReview> = Vec::new();
    for (i, (id, rating, at)) in rows.iter().enumerate() {
        let delta_t = match i.checked_sub(1).map(|p| &rows[p]) {
            Some((prev, _, prev_at)) if prev == id => ((at - prev_at).max(0) / 86400) as f32,
            _ => {
                card.clear();
                0.0
            }
        };
        card.push(FSRSReview {
            rating: (*rating).clamp(1, 4),
            delta_t,
        });
        if card.len() > 1 && delta_t > 0.0 {
            items.push((
                *at,
                FSRSItem {
                    reviews: card.clone(),
                },
            ));
        }
    }
    items.sort_by_key(|(at, _)| *at);
    items.into_iter().map(|(_, item)| item).collect()
}

/// Personal parameters, or None when the data is too thin, training fails, or they do not
/// predict this learner's recalls better than the defaults (lower log loss).
pub fn train(items: Vec<FSRSItem>) -> Option<Vec<f32>> {
    if items.len() < MIN_TRAIN_ITEMS {
        return None;
    }
    let trained = compute_parameters(ComputeParametersInput {
        train_set: items.clone(),
        model_version: ComputeParametersVersion::Fsrs6,
        // One 10-minute relearning step (courses::schedule_with).
        num_relearning_steps: Some(1),
        ..Default::default()
    })
    .map_err(|e| tracing::warn!("FSRS optimiser: {e}"))
    .ok()?;
    let trained = validate_params(&trained)?;
    let loss = |p: &[f32]| {
        FSRS::new(p)
            .and_then(|f| f.evaluate(items.clone(), |_| true))
            .map(|e| e.log_loss)
            .ok()
            .filter(|l| l.is_finite())
    };
    match (loss(&trained), loss(&FSRS6_DEFAULT_PARAMETERS)) {
        (Some(personal), Some(default)) if personal < default => Some(trained),
        _ => None,
    }
}

fn review_count(c: &Connection, u: i64, lang: &str) -> rusqlite::Result<i64> {
    c.query_row_cached(
        "SELECT COUNT(*) FROM course_reviews WHERE user_id=?1 AND lang=?2",
        params![u, lang],
        |r| r.get(0),
    )
}

/// (user, lang) pairs being trained; a second request waits for the first.
fn running() -> &'static Mutex<HashSet<(i64, &'static str)>> {
    static RUNNING: OnceLock<Mutex<HashSet<(i64, &'static str)>>> = OnceLock::new();
    RUNNING.get_or_init(Default::default)
}

struct Running(i64, &'static str);

impl Running {
    fn claim(u: i64, lang: &'static str) -> Option<Running> {
        let mut set = running().lock().unwrap_or_else(|e| e.into_inner());
        set.insert((u, lang)).then_some(Running(u, lang))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        running()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&(self.0, self.1));
    }
}

fn is_running(u: i64, lang: &str) -> bool {
    running()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .any(|(id, l)| *id == u && *l == lang)
}

/// Loads, trains and stores on a blocking thread so neither the runtime nor the shared
/// connection waits for the optimiser. Returns whether personal parameters were stored; a
/// failed or worse training still records the attempt (params_json NULL) so automatic
/// re-training waits for new reviews.
fn run_training(db: &Db, u: i64, lang: &str) -> rusqlite::Result<bool> {
    let (rows, count) = {
        let c = db.conn();
        let mut st = c.prepare_cached(
            "SELECT word_id,rating,reviewed_at FROM course_reviews WHERE user_id=?1 AND lang=?2 ORDER BY word_id,reviewed_at,id",
        )?;
        let rows: Vec<(String, u32, i64)> = st
            .query_map(params![u, lang], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        let count = rows.len() as i64;
        (rows, count)
    };
    let trained = train(training_items(&rows));
    let json = trained
        .as_ref()
        .map(|p| serde_json::to_string(p).unwrap_or_default());
    db.conn().execute_cached(
        "INSERT INTO srs_params(user_id,lang,params_json,review_count,trained_at) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(user_id,lang) DO UPDATE SET params_json=excluded.params_json,review_count=excluded.review_count,trained_at=excluded.trained_at",
        params![u, lang, json, count, Utc::now().timestamp()],
    )?;
    Ok(trained.is_some())
}

/// Starts background re-training when due: first at 400 reviews, then at most once a week
/// after 400 more. The session keeps the current parameters until the new ones are stored.
pub fn retrain_if_due(db: &Db, c: &Connection, u: i64, lang: &'static str) -> rusqlite::Result<()> {
    let last: Option<(i64, i64)> = c
        .query_row(
            "SELECT review_count,trained_at FROM srs_params WHERE user_id=?1 AND lang=?2",
            params![u, lang],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let count = review_count(c, u, lang)?;
    let due = match last {
        None => count >= method::SRS_MIN_REVIEWS,
        Some((trained_on, at)) => {
            Utc::now().timestamp() - at >= method::SRS_RETRAIN_DAYS * 86400
                && count - trained_on >= method::SRS_RETRAIN_REVIEWS
        }
    };
    if !due {
        return Ok(());
    }
    let Some(guard) = Running::claim(u, lang) else {
        return Ok(());
    };
    let db = db.clone();
    tokio::task::spawn_blocking(move || {
        let _guard = guard;
        if let Err(e) = run_training(&db, u, lang) {
            tracing::warn!("SRS re-training of user {u} ({lang}): {e}");
        }
    });
    Ok(())
}

#[derive(Deserialize)]
struct LangQuery {
    #[serde(default)]
    lang: Option<String>,
    #[serde(default)]
    exam: Option<Exam>,
}

fn status_json(c: &Connection, u: i64, lang: &str) -> rusqlite::Result<Value> {
    let row: Option<(Option<String>, i64, i64)> = c
        .query_row(
            "SELECT params_json,review_count,trained_at FROM srs_params WHERE user_id=?1 AND lang=?2",
            params![u, lang],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let s = scheduling(c, u, lang)?;
    let date = exam_date(c, u, lang)?;
    Ok(json!({
        "lang": lang,
        "params_source": if s.params.is_some() { "personal" } else { "default" },
        "review_count": review_count(c, u, lang)?,
        "min_reviews": method::SRS_MIN_REVIEWS,
        "trained_reviews": row.as_ref().map(|r| r.1),
        "trained_at": row.as_ref().map(|r| r.2),
        "optimizing": is_running(u, lang),
        // f32 → f64 would print 0.8999999761581421.
        "desired_retention": (f64::from(s.retention) * 1000.0).round() / 1000.0,
        "exam_date": date.map(|d| d.to_string()),
        "days_to_exam": days_to(date),
        "leeches": leech_ids(c, u, lang)?.len(),
    }))
}

async fn status(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<LangQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let lang = crate::courses::scope_lang(&c, u, q.lang.as_deref(), q.exam)?;
    Ok(Json(status_json(&c, u, lang)?))
}

async fn optimize(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<LangQuery>,
) -> Result<Json<Value>, ApiError> {
    let lang = {
        let c = s.db.conn();
        let lang = crate::courses::scope_lang(&c, u, q.lang.as_deref(), q.exam)?;
        let count = review_count(&c, u, lang)?;
        if count < method::SRS_MIN_REVIEWS {
            return Err(ApiError::bad_request(format!(
                "Cần ít nhất {} lượt ôn thẻ để cá nhân hoá lịch ôn (hiện có {count})",
                method::SRS_MIN_REVIEWS
            )));
        }
        lang
    };
    let guard = Running::claim(u, lang).ok_or_else(|| {
        ApiError(
            StatusCode::CONFLICT,
            "Đang tối ưu lịch ôn; thử lại sau ít phút".into(),
        )
    })?;
    let db = s.db.clone();
    let improved = tokio::task::spawn_blocking(move || {
        let _guard = guard;
        run_training(&db, u, lang)
    })
    .await
    .map_err(ApiError::internal)??;
    let mut out = status_json(&s.db.conn(), u, lang)?;
    out["improved"] = json!(improved);
    Ok(Json(out))
}

#[derive(Deserialize)]
struct LeechQuery {
    #[serde(default)]
    lang: Option<String>,
}

async fn leeches(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<LeechQuery>,
) -> Result<Json<Value>, ApiError> {
    if q.lang.as_deref().is_some_and(|l| !LANGS.contains(&l)) {
        return Err(ApiError::bad_request("lang phải là en, zh hoặc ja"));
    }
    let c = s.db.conn();
    let list = leech_list(&c, &s.library, u, q.lang.as_deref())?;
    Ok(Json(
        json!({"lang":q.lang,"threshold":method::LEECH_LAPSES,"leeches":list}),
    ))
}

async fn reset_leech(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(card): Path<String>,
) -> Result<Json<Value>, ApiError> {
    // Back into review right away; the lapse counter is kept for reports.
    let changed = s.db.conn().execute_cached(
        "UPDATE course_cards SET leech_base=lapses,due_at=MIN(due_at,?3) WHERE user_id=?1 AND word_id=?2 AND lapses-leech_base>=?4",
        params![u, card, Utc::now().timestamp(), method::LEECH_LAPSES],
    )?;
    if changed == 0 {
        return Err(ApiError::not_found());
    }
    Ok(Json(json!({"card":card,"reset":true})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn params_validation_rejects_bad_vectors() {
        assert!(validate_params(&FSRS6_DEFAULT_PARAMETERS).is_some());
        assert!(validate_params(&FSRS6_DEFAULT_PARAMETERS[..19]).is_none());
        assert!(validate_params(&[]).is_none());
        let mut p = FSRS6_DEFAULT_PARAMETERS.to_vec();
        p[3] = f32::NAN;
        assert!(validate_params(&p).is_none());
        p[3] = f32::INFINITY;
        assert!(validate_params(&p).is_none());
        // Out of the crate's clamp range: it would be silently changed, so refuse it.
        p[3] = -5.0;
        assert!(validate_params(&p).is_none());
    }

    #[test]
    fn items_skip_same_day_reviews_and_follow_review_time() {
        let day = 86400;
        let rows: Vec<(String, u32, i64)> = vec![
            ("a".into(), 3, 0),
            ("a".into(), 3, 600),
            ("a".into(), 1, 3 * day),
            ("a".into(), 3, 3 * day + 600),
            ("a".into(), 3, 10 * day),
            ("b".into(), 4, day),
            ("b".into(), 3, 2 * day + 5),
        ];
        let items = training_items(&rows);
        let shape: Vec<Vec<(u32, f32)>> = items
            .iter()
            .map(|i| i.reviews.iter().map(|r| (r.rating, r.delta_t)).collect())
            .collect();
        assert_eq!(
            shape,
            vec![
                vec![(4, 0.0), (3, 1.0)],
                vec![(3, 0.0), (3, 0.0), (1, 2.0)],
                vec![(3, 0.0), (3, 0.0), (1, 2.0), (3, 0.0), (3, 6.0)],
            ]
        );
        assert!(train(items).is_none());
    }

    /// Learner who forgets more than FSRS-6 defaults expect: deterministic history whose
    /// recall depends on the default model's retrievability, shifted down.
    fn weak_memory_history() -> Vec<(String, u32, i64)> {
        let fsrs = FSRS::new(&FSRS6_DEFAULT_PARAMETERS).unwrap();
        let mut seed: u64 = 7;
        let mut rows = Vec::new();
        for card in 0..120 {
            let mut t = card * 3600;
            let mut memory: Option<MemoryState> = None;
            let mut elapsed = 0u32;
            for _ in 0..6 {
                seed = seed
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                let roll = (seed >> 33) as f32 / (1u64 << 31) as f32;
                let recall = memory.map_or(1.0, |m| fsrs.current_retrievability(m, elapsed as f32));
                let rating = if memory.is_none() || roll < recall * 0.7 {
                    3
                } else {
                    1
                };
                rows.push((format!("c{card:03}"), rating, t));
                let next = fsrs.next_states(memory, 0.9, elapsed).unwrap();
                let state = if rating == 1 { next.again } else { next.good };
                memory = Some(state.memory);
                elapsed = state.interval.round().max(1.0) as u32;
                t += i64::from(elapsed) * 86400;
            }
        }
        rows
    }

    #[test]
    fn optimiser_personalises_a_weak_memory() {
        let rows = weak_memory_history();
        assert!(rows.len() as i64 >= method::SRS_MIN_REVIEWS);
        let p = train(training_items(&rows)).expect("personal parameters");
        assert_eq!(validate_params(&p).as_deref(), Some(p.as_slice()));
        assert_ne!(p, FSRS6_DEFAULT_PARAMETERS.to_vec());
        // Forgetting more means shorter intervals than the defaults after a Good.
        let interval = |params: &[f32]| {
            let f = FSRS::new(params).unwrap();
            let first = f.next_states(None, 0.9, 0).unwrap().good.memory;
            f.next_states(Some(first), 0.9, 3).unwrap().good.interval
        };
        assert!(interval(&p) < interval(&FSRS6_DEFAULT_PARAMETERS));
    }

    #[test]
    fn scheduling_reads_exam_date_and_ignores_invalid_params() {
        let db = Db::open_in_memory().unwrap();
        let c = db.conn();
        c.execute_batch(
            "INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x'),(2,'b','B','x');",
        )
        .unwrap();
        crate::db::set_profile(&c, 1, "hsk", 3.0, 30);
        c.execute_cached(
            "UPDATE exam_profiles SET exam_date=?1 WHERE user_id=1",
            [crate::db::after_days(7)],
        )
        .unwrap();
        let s = scheduling(&c, 1, "zh").unwrap();
        assert!((s.retention - 0.925).abs() < 1e-6);
        assert!(s.params.is_none());
        // Another language and another user keep the base retention.
        assert_eq!(scheduling(&c, 1, "en").unwrap().retention, 0.90);
        assert_eq!(scheduling(&c, 2, "zh").unwrap().retention, 0.90);
        c.execute_cached(
            "INSERT INTO srs_params(user_id,lang,params_json,review_count,trained_at) VALUES(1,'zh','[1,2,3]',500,0)",
            [],
        )
        .unwrap();
        assert!(scheduling(&c, 1, "zh").unwrap().params.is_none());
        let good = serde_json::to_string(&FSRS6_DEFAULT_PARAMETERS.to_vec()).unwrap();
        c.execute_cached(
            "UPDATE srs_params SET params_json=?1 WHERE user_id=1",
            [&good],
        )
        .unwrap();
        assert!(scheduling(&c, 1, "zh").unwrap().params.is_some());
        assert!(scheduling(&c, 2, "zh").unwrap().params.is_none());
    }
}
