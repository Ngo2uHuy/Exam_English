use std::time::{Duration, Instant};

use axum::{
    Json, Router,
    extract::State,
    routing::{get, post},
};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    db,
};

const MAX_PER_BEAT: u64 = 60;
const SLACK: u64 = 5;
// Without a previous beat (fresh process) allow one normal interval, not a free minute.
const FIRST_BEAT: u64 = 35;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/timer/heartbeat", post(heartbeat))
        .route("/api/timer/today", get(today))
}

#[derive(Deserialize)]
struct Beat {
    seconds: u64,
    // Older clients send no page; their seconds still count, under "other".
    #[serde(default)]
    page: String,
}

/// Page names are client input stored as keys: keep them short and plain.
pub(crate) fn page_key(page: &str) -> &str {
    let ok = !page.is_empty()
        && page.len() <= 24
        && page.bytes().all(|b| b.is_ascii_lowercase() || b == b'_');
    if ok { page } else { "other" }
}

/// Claimed seconds are capped by the per-beat limit and by real time since the last beat.
fn accepted(claimed: u64, since_last: Option<Duration>) -> u64 {
    let real = since_last.map_or(FIRST_BEAT, |d| d.as_secs() + SLACK);
    claimed.min(MAX_PER_BEAT).min(real)
}

fn today_seconds(c: &rusqlite::Connection, u: i64, day: &str) -> Result<i64, rusqlite::Error> {
    Ok(c.query_row_cached(
        "SELECT seconds FROM study_time WHERE user_id=?1 AND day=?2",
        params![u, day],
        |r| r.get(0),
    )
    .optional()?
    .unwrap_or(0))
}

async fn heartbeat(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(b): Json<Beat>,
) -> Result<Json<Value>, ApiError> {
    let now = Instant::now();
    let add = {
        let mut seen = s.timer_seen.lock().unwrap_or_else(|e| e.into_inner());
        let add = accepted(b.seconds, seen.get(&u).map(|t| now.duration_since(*t)));
        seen.insert(u, now);
        add
    };
    let day = db::today();
    let c = s.db.conn();
    if add > 0 {
        c.execute_cached(
            "INSERT INTO study_time(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+?3",
            params![u, day, add as i64],
        )?;
        let lang = crate::api::active_exam(&c, u)?.map_or("en", |e| e.lang());
        c.execute_cached(
            "INSERT INTO study_time_lang(user_id,day,lang,seconds) VALUES(?1,?2,?3,?4) ON CONFLICT(user_id,day,lang) DO UPDATE SET seconds=seconds+?4",
            params![u, day, lang, add as i64],
        )?;
        c.execute_cached(
            "INSERT INTO study_time_page(user_id,day,lang,page,seconds) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(user_id,day,lang,page) DO UPDATE SET seconds=seconds+?5",
            params![u, day, lang, page_key(&b.page), add as i64],
        )?;
    }
    Ok(Json(
        json!({"accepted":add,"seconds":today_seconds(&c, u, &day)?}),
    ))
}

async fn today(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let minutes: Option<i64> = c
        .query_row(
            "SELECT daily_minutes FROM profiles WHERE user_id=?1",
            [u],
            |r| r.get(0),
        )
        .optional()?;
    Ok(Json(
        json!({"seconds":today_seconds(&c, u, &db::today())?,"daily_minutes":minutes}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claims_are_clamped_by_cap_and_real_time() {
        assert_eq!(accepted(500, Some(Duration::from_secs(300))), 60);
        assert_eq!(accepted(30, Some(Duration::from_secs(2))), 7);
        assert_eq!(accepted(30, Some(Duration::from_secs(40))), 30);
        assert_eq!(accepted(0, Some(Duration::from_secs(40))), 0);
        assert_eq!(accepted(60, None), 35);
        assert_eq!(accepted(10, None), 10);
    }

    #[test]
    fn page_keys_are_plain_or_other() {
        assert_eq!(page_key("practice"), "practice");
        assert_eq!(page_key("study_time"), "study_time");
        assert_eq!(page_key(""), "other");
        assert_eq!(page_key("Practice"), "other");
        assert_eq!(page_key("a'; DROP"), "other");
        assert_eq!(page_key(&"x".repeat(25)), "other");
    }

    #[test]
    fn study_time_is_per_user_and_cascades() {
        let db = db::Db::open_in_memory().unwrap();
        let c = db.conn();
        for n in ["a", "b"] {
            c.execute_cached(
                "INSERT INTO users(username,display_name,password_hash) VALUES(?1,?1,'x')",
                [n],
            )
            .unwrap();
        }
        c.execute_cached(
            "INSERT INTO study_time(user_id,day,seconds) VALUES(1,'2026-01-01',30)",
            [],
        )
        .unwrap();
        assert_eq!(today_seconds(&c, 1, "2026-01-01").unwrap(), 30);
        assert_eq!(today_seconds(&c, 2, "2026-01-01").unwrap(), 0);
        c.execute_cached("DELETE FROM users WHERE id=1", [])
            .unwrap();
        assert_eq!(today_seconds(&c, 1, "2026-01-01").unwrap(), 0);
    }
}
