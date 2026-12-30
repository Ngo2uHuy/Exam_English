//! Learning metrics (EFFECTIVENESS_PLAN.md §3): computed on request from the learner's own rows,
//! never sent anywhere.

use axum::{
    Json, Router,
    extract::{Query, State},
    routing::{get, post},
};
use chrono::{Duration, Local};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Library, Skill},
    method,
    reports::{unix_at, utc_at},
};

/// Longest time one answer may claim; a tab left open overnight must not skew the pace.
const MAX_ANSWER_MS: i64 = 30 * 60 * 1000;
/// Pages where the heartbeat counts as navigation or planning rather than study.
const NON_STUDY: &[&str] = &["dashboard", "roadmap", "reports", "profile", "other"];
const DAY: i64 = 86_400;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/metrics", get(summary))
        .route("/api/metrics/event", post(event))
        .route("/api/metrics/pacing", get(pacing_report))
}

/// Milliseconds per question: the client's time on the item when it sent one, bounded by the
/// server clock since the attempt started, shared evenly by the item's questions.
pub fn answer_ms(client_ms: Option<u64>, server_seconds: i64, questions: usize) -> Option<i64> {
    let server = server_seconds.max(0).saturating_mul(1000);
    // One second of slack: the server clock has whole-second resolution.
    let total = client_ms.map_or(server, |c| {
        i64::try_from(c).unwrap_or(i64::MAX).min(server + 1000)
    });
    let total = total.min(MAX_ANSWER_MS);
    (questions > 0 && total > 0).then(|| total / questions as i64)
}

/// Target seconds per question of a reading part (§2.4). Listening is paced by the audio.
fn target_seconds(exam: Exam, section: &str) -> Option<u32> {
    let pick = |prefix: &str| section.starts_with(prefix);
    Some(match exam {
        Exam::Toeic => match section {
            "part5" | "part6" => 30,
            "part7_single" => 60,
            "part7_multi" => 65,
            _ => return None,
        },
        Exam::Ielts if pick("passage") => 90,
        Exam::Hsk if section == "r_passage" => 90,
        Exam::Hsk if pick("r_") => 60,
        Exam::Jlpt if pick("v_") => 30,
        Exam::Jlpt if section == "g_bunsho" => 60,
        Exam::Jlpt if pick("g_") => 40,
        Exam::Jlpt if pick("r_") => 90,
        Exam::Topik if pick("r1_") => 60,
        Exam::Topik if pick("r2_") => 70,
        _ => return None,
    })
}

/// Seconds per question of each part, from (ms per question, questions) of the timed items.
fn part_rows(exam: Exam, parts: impl IntoIterator<Item = (usize, i64, usize)>) -> Value {
    // Keyed by position in SECTIONS, which is paper order.
    let mut sum: std::collections::BTreeMap<usize, (i64, usize)> = Default::default();
    for (at, ms, n) in parts {
        let e = sum.entry(at).or_default();
        e.0 += ms;
        e.1 += n;
    }
    json!(
        sum.into_iter()
            .filter(|(_, (_, n))| *n > 0)
            .map(|(at, (ms, n))| {
                let s = &content::SECTIONS[at];
                json!({"section":s.code,"skill":s.skill,"label_vi":s.name_vi,"questions":n,
                    "seconds_per_question":(ms as f64 / n as f64 / 100.0).round() / 10.0,
                    "target_seconds":target_seconds(exam, s.code)})
            })
            .collect::<Vec<_>>()
    )
}

fn section_at(exam: Exam, section: &str) -> Option<usize> {
    content::SECTIONS
        .iter()
        .position(|s| s.exam == exam && s.code == section)
}

/// Pace per part of one attempt.
pub fn pacing(lib: &Library, exam: Exam, items: &HashMap<&str, (i64, usize)>) -> Value {
    part_rows(
        exam,
        items.iter().filter_map(|(id, &(ms, n))| {
            let at = section_at(exam, &lib.item(id)?.section)?;
            Some((at, ms * n as i64, n))
        }),
    )
}

#[derive(Deserialize)]
struct PacingQuery {
    exam: Exam,
}

/// Pace per part over the last 10 finished mocks, and the reading parts that have a timed drill.
async fn pacing_report(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<PacingQuery>,
) -> Result<Json<Value>, ApiError> {
    let mut parts = Vec::new();
    {
        let c = s.db.conn();
        // The WHERE matches idx_attempts_mock_done.
        let mut st = c.prepare_cached("SELECT json_extract(score_json,'$.pacing') FROM attempts WHERE user_id=?1 AND exam=?2 AND kind IN ('diagnostic','mock_mini','mock_full') AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 10")?;
        let rows = st.query_map(params![u, q.exam.as_str()], |r| {
            r.get::<_, Option<String>>(0)
        })?;
        for row in rows {
            let Some(list) = row?.and_then(|v| serde_json::from_str::<Vec<Value>>(&v).ok()) else {
                continue;
            };
            for p in list {
                let at = p["section"].as_str().and_then(|x| section_at(q.exam, x));
                if let (Some(at), Some(n), Some(sec)) = (
                    at,
                    p["questions"].as_u64(),
                    p["seconds_per_question"].as_f64(),
                ) {
                    parts.push((at, (sec * 1000.0 * n as f64) as i64, n as usize));
                }
            }
        }
    }
    let drills: Vec<Value> = content::SECTIONS
        .iter()
        .filter(|x| x.exam == q.exam && x.skill == Skill::Reading)
        .filter(|x| {
            s.library
                .items_in(q.exam, Some(x.skill), Some(x.code))
                .next()
                .is_some()
        })
        .filter_map(|x| {
            let target = target_seconds(q.exam, x.code)?;
            Some(json!({"section":x.code,"skill":x.skill,"label_vi":x.name_vi,"target_seconds":target}))
        })
        .collect();
    Ok(Json(
        json!({"sections":part_rows(q.exam, parts),"drills":drills}),
    ))
}

/// Questions a minute for dose checks: the learner's median time on recent answers once there
/// are enough of them, one a minute before that (EFFECTIVENESS_PLAN.md §2.1).
pub fn pace_per_minute(c: &Connection, u: i64) -> rusqlite::Result<f64> {
    // A rowid window keeps this bounded however long the history: newest 5000 answers of all users.
    let mut times: Vec<i64> = c
        .prepare_cached(
            "SELECT time_ms FROM answers WHERE id>(SELECT COALESCE(MAX(id),0)-5000 FROM answers) AND +user_id=?1 AND time_ms>0 ORDER BY id DESC LIMIT 200",
        )?
        .query_map([u], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    if times.len() < 20 {
        return Ok(1.0);
    }
    times.sort_unstable();
    Ok((60_000.0 / times[times.len() / 2] as f64).clamp(0.5, 3.0))
}

/// Stable experiment arm (0 or 1) of one unit for a learner: within-learner randomisation
/// (§3.3 option 2) needs no stored assignment. FNV-1a, so arms survive Rust upgrades.
pub fn arm(user: i64, flag: &str, unit: &str) -> u8 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in format!("{user}:{flag}:{unit}").bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    // FNV's last multiply barely mixes the final byte into any one bit; fmix64 spreads it.
    h ^= h >> 33;
    h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
    h ^= h >> 33;
    (h & 1) as u8
}

/// Per-learner flag; off unless a row turns it on (decision 4: A/B flags default off).
pub fn flag(c: &Connection, u: i64, flag: &str) -> rusqlite::Result<bool> {
    Ok(c.query_row_cached(
        "SELECT value FROM user_flags WHERE user_id=?1 AND flag=?2",
        params![u, flag],
        |r| r.get::<_, i64>(0),
    )
    .optional()?
    .is_some_and(|v| v != 0))
}

/// Rasch ability on the mastery scale, P(correct) = 1/(1+e^(level−θ)). MAP with a N(2.5, 1.5²)
/// prior keeps all-right or all-wrong histories finite. Returns (θ, standard error).
pub fn theta(responses: &[(f64, bool)]) -> (f64, f64) {
    const MU: f64 = 2.5;
    const VAR: f64 = 2.25;
    let p = |b: f64, t: f64| 1.0 / (1.0 + (b - t).exp());
    let mut t = MU;
    for _ in 0..50 {
        let (mut g, mut h) = (-(t - MU) / VAR, 1.0 / VAR);
        for &(b, ok) in responses {
            let pr = p(b, t);
            g += f64::from(u8::from(ok)) - pr;
            h += pr * (1.0 - pr);
        }
        let step = (g / h).clamp(-1.0, 1.0);
        t += step;
        if step.abs() < 1e-6 {
            break;
        }
    }
    let info: f64 = responses
        .iter()
        .map(|&(b, _)| p(b, t) * (1.0 - p(b, t)))
        .sum::<f64>()
        + 1.0 / VAR;
    (t, 1.0 / info.sqrt())
}

fn median(v: &mut [i64]) -> Option<i64> {
    v.sort_unstable();
    v.get(v.len() / 2).copied()
}

#[derive(Deserialize)]
struct Days {
    days: Option<i64>,
}

async fn summary(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<Days>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let exam = crate::api::active_exam(&c, u)?
        .ok_or_else(|| ApiError::bad_request("Chưa có hồ sơ thi"))?;
    let days = q.days.unwrap_or(28).clamp(1, 90);
    Ok(Json(compute(&c, u, exam, days, Local::now().date_naive())?))
}

pub(crate) fn compute(
    c: &Connection,
    u: i64,
    exam: Exam,
    days: i64,
    today: chrono::NaiveDate,
) -> rusqlite::Result<Value> {
    let from = today - Duration::days(days - 1);
    let (lang, e, fe) = (exam.lang(), exam.as_str(), exam.foundation_code());
    let (from_day, today_day) = (from.to_string(), today.to_string());
    let (from_utc, from_x) = (utc_at(from), unix_at(from));
    let now = chrono::Utc::now().timestamp();

    // M1 baseline: weekly θ from the answer history (week 0 is the latest).
    let mut weeks: Vec<Vec<(f64, bool)>> = vec![Vec::new(); (days as usize).div_ceil(7)];
    let mut times: Vec<i64> = Vec::new();
    let mut answers = 0i64;
    {
        let mut st = c.prepare_cached(
            "SELECT CAST((julianday('now')-julianday(created_at))/7 AS INTEGER),level,correct,time_ms FROM answers WHERE user_id=?1 AND exam IN (?2,?3) AND created_at>=?4",
        )?;
        let rows = st.query_map(params![u, e, fe, from_utc], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, f64>(1)?,
                r.get::<_, bool>(2)?,
                r.get::<_, Option<i64>>(3)?,
            ))
        })?;
        for row in rows {
            let (week, level, ok, ms) = row?;
            answers += 1;
            times.extend(ms);
            if let Some(w) = weeks.get_mut(week.max(0) as usize) {
                w.push((level, ok));
            }
        }
    }
    let timed = times.len() as i64;
    let theta_weeks: Vec<Value> = weeks
        .iter()
        .enumerate()
        .filter(|(_, r)| !r.is_empty())
        .map(|(w, r)| {
            let (t, se) = theta(r);
            json!({"weeks_ago":w,"theta":(t * 100.0).round() / 100.0,"se":(se * 100.0).round() / 100.0,"n":r.len()})
        })
        .collect();

    // M2: FSRS recall on reviews 6–8 and 25–35 days after the previous one.
    let m2: (i64, i64, i64, i64) = c.query_row_cached(
        "SELECT COALESCE(SUM(gap BETWEEN 6*86400 AND 8*86400),0),COALESCE(SUM(gap BETWEEN 6*86400 AND 8*86400 AND rating>1),0),
                COALESCE(SUM(gap BETWEEN 25*86400 AND 35*86400),0),COALESCE(SUM(gap BETWEEN 25*86400 AND 35*86400 AND rating>1),0)
         FROM (SELECT reviewed_at,rating,reviewed_at-LAG(reviewed_at) OVER (PARTITION BY word_id ORDER BY reviewed_at) gap
               FROM course_reviews WHERE user_id=?1 AND lang=?2 AND reviewed_at>=?3)
         WHERE reviewed_at>=?4",
        params![u, lang, from_x - 40 * DAY, from_x],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let rate = |n: i64, k: i64| (n > 0).then(|| (k as f64 * 1000.0 / n as f64).round() / 1000.0);

    // E7: share of first reviews rated Good, to set against the 7-day recall ("false Good").
    let first: (i64, i64) = c.query_row_cached(
        "SELECT COUNT(*),COALESCE(SUM(rating>=3),0) FROM (SELECT reviewed_at,rating,ROW_NUMBER() OVER (PARTITION BY word_id ORDER BY reviewed_at,id) n FROM course_reviews WHERE user_id=?1 AND lang=?2) WHERE n=1 AND reviewed_at>=?3",
        params![u, lang, from_x],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let e7_arms = if flag(c, u, "e7_ab")? {
        let mut n = [[0i64; 2]; 2];
        let mut st = c.prepare_cached(
            "SELECT word_id,rating FROM (SELECT word_id,reviewed_at,rating,reviewed_at-LAG(reviewed_at) OVER (PARTITION BY word_id ORDER BY reviewed_at) gap FROM course_reviews WHERE user_id=?1 AND lang=?2 AND reviewed_at>=?3) WHERE reviewed_at>=?4 AND gap BETWEEN 6*86400 AND 8*86400",
        )?;
        let rows = st.query_map(params![u, lang, from_x - 40 * DAY, from_x], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?;
        for row in rows {
            let (word, rating) = row?;
            let a = &mut n[usize::from(arm(u, "e7", &word))];
            a[0] += 1;
            a[1] += i64::from(rating > 1);
        }
        // Arm 0 keeps the old cards, arm 1 gets competitive distractors and typed recall.
        Some(n.map(|[n, k]| json!({"n_7d": n, "recall_7d": (n > 0).then(|| (k as f64 * 1000.0 / n as f64).round() / 1000.0)})))
    } else {
        None
    };

    // M3: review load now and over the next 7 days, and new words against reviews.
    let (cards_due, cards_week): (i64, i64) = c.query_row_cached(
        "SELECT COALESCE(SUM(due_at<=?3),0),COUNT(*) FROM course_cards WHERE user_id=?1 AND lang=?2 AND due_at<=?3+7*86400 AND lapses-leech_base<?4",
        params![u, lang, now, method::LEECH_LAPSES],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let errors_due: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM error_log WHERE user_id=?1 AND resolved=0 AND due_at<=?2 AND EXISTS(SELECT 1 FROM answers a WHERE a.user_id=?1 AND a.item_id=error_log.item_id AND +a.exam IN (?3,?4))",
        params![u, today_day, e, fe],
        |r| r.get(0),
    )?;
    let (reviews, new_words): (i64, i64) = c.query_row_cached(
        "SELECT COUNT(*),COALESCE(SUM(first),0) FROM (SELECT reviewed_at=MIN(reviewed_at) OVER (PARTITION BY word_id) first,reviewed_at FROM course_reviews WHERE user_id=?1 AND lang=?2) WHERE reviewed_at>=?3",
        params![u, lang, from_x],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    // Heartbeat seconds by page, against the day totals over the days pages were recorded.
    let pages: Vec<(String, i64)> = c
        .prepare_cached(
            "SELECT page,SUM(seconds) FROM study_time_page WHERE user_id=?1 AND lang=?2 AND day>=?3 GROUP BY page ORDER BY 2 DESC",
        )?
        .query_map(params![u, lang, from_day], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let page_total: i64 = pages.iter().map(|p| p.1).sum();
    let study_seconds: i64 = pages
        .iter()
        .filter(|p| !NON_STUDY.contains(&p.0.as_str()))
        .map(|p| p.1)
        .sum();
    let (day_total, study_days): (i64, i64) = c.query_row_cached(
        "SELECT COALESCE(SUM(CASE WHEN day>=COALESCE((SELECT MIN(day) FROM study_time_page WHERE user_id=?1 AND lang=?2),'9') THEN seconds END),0),
                COALESCE(SUM(seconds>=60),0)
         FROM study_time_lang WHERE user_id=?1 AND lang=?2 AND day>=?3",
        params![u, lang, from_day],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    // M4: roadmap sessions of finished days and the minutes really studied on them.
    let m4: (i64, i64, i64, i64, i64) = c.query_row_cached(
        "SELECT COUNT(*),COALESCE(SUM(status='done'),0),COALESCE(SUM(done_source='auto'),0),COALESCE(SUM(minutes),0),
                COALESCE((SELECT SUM(t.seconds) FROM study_time_lang t WHERE t.user_id=?1 AND t.lang=?5 AND t.day IN
                    (SELECT day FROM roadmap_sessions WHERE roadmap_id=r.id AND day>=?3 AND day<?4)),0)
         FROM roadmaps r JOIN roadmap_sessions s ON s.roadmap_id=r.id
         WHERE r.user_id=?1 AND r.exam=?2 AND s.day>=?3 AND s.day<?4 AND s.status!='skipped'",
        params![u, e, from_day, today_day, lang],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )?;

    // M5: taps and time from opening the app to the first question.
    let (mut ttfq_ms, mut ttfq_taps) = (Vec::new(), Vec::new());
    {
        let mut st = c.prepare_cached(
            "SELECT ms,taps FROM ux_events WHERE user_id=?1 AND kind='ttfq' AND created_at>=?2",
        )?;
        let rows = st.query_map(params![u, from_utc], |r| {
            Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<i64>>(1)?))
        })?;
        for row in rows {
            let (ms, taps) = row?;
            ttfq_ms.extend(ms);
            ttfq_taps.extend(taps);
        }
    }
    let one_tap = ttfq_taps.iter().filter(|t| **t <= 1).count() as i64;

    Ok(json!({
        "exam": e, "days": days, "from": from_day,
        "m1_baseline": {"theta_weekly": theta_weeks},
        "m1": crate::ability::m1_json(c, u, exam, today)?,
        "m2": {"recall_7d": rate(m2.0, m2.1), "n_7d": m2.0, "recall_30d": rate(m2.2, m2.3), "n_30d": m2.2,
               "first_good_rate": rate(first.0, first.1), "n_first": first.0, "e7_arms": e7_arms},
        "m3": {"cards_due": cards_due, "cards_due_7d": cards_week, "errors_due": errors_due,
               "reviews": reviews, "new_words": new_words, "review_per_new": (new_words > 0).then(|| (reviews - new_words) as f64 / new_words as f64)},
        "m4": {"sessions": m4.0, "done": m4.1, "auto_done": m4.2, "done_rate": rate(m4.0, m4.1),
               "planned_minutes": m4.3, "studied_minutes": m4.4 / 60, "minutes_rate": rate(m4.3, m4.4 / 60)},
        "m5": {"n": ttfq_ms.len(), "p50_ms": median(&mut ttfq_ms), "p50_taps": median(&mut ttfq_taps), "one_tap_rate": rate(ttfq_taps.len() as i64, one_tap),
               "session": crate::session::metrics_json(c, u, exam, &from_utc)?},
        "pace": {"answers": answers, "timed": timed, "timed_rate": rate(answers, timed), "median_ms": median(&mut times)},
        "time": {"pages": pages.iter().map(|(p, s)| json!({"page": p, "seconds": s})).collect::<Vec<_>>(),
                 "page_seconds": page_total, "day_seconds": day_total, "study_rate": rate(page_total, study_seconds),
                 "study_days": study_days, "study_days_per_week": (study_days as f64 * 7.0 / days as f64 * 10.0).round() / 10.0},
    }))
}

#[derive(Deserialize)]
struct Event {
    kind: String,
    #[serde(default)]
    page: String,
    ms: Option<i64>,
    taps: Option<i64>,
}

async fn event(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(ev): Json<Event>,
) -> Result<Json<Value>, ApiError> {
    if ev.kind != "ttfq" {
        return Err(ApiError::bad_request("Loại sự kiện không hợp lệ"));
    }
    let c = s.db.conn();
    // Client-sent rows: cap them so a looping page cannot grow the table without bound.
    let recent: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM ux_events WHERE user_id=?1 AND kind=?2 AND created_at>=datetime('now','-1 day')",
        params![u, ev.kind],
        |r| r.get(0),
    )?;
    if recent >= 200 {
        return Ok(Json(json!({"recorded": false})));
    }
    c.execute_cached(
        "INSERT INTO ux_events(user_id,kind,page,ms,taps) VALUES(?1,?2,?3,?4,?5)",
        params![
            u,
            ev.kind,
            crate::timer::page_key(&ev.page),
            ev.ms.map(|m| m.clamp(0, 600_000)),
            ev.taps.map(|t| t.clamp(0, 100))
        ],
    )?;
    Ok(Json(json!({"recorded": true})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answer_time_is_bounded_by_the_server_clock_and_shared() {
        assert_eq!(answer_ms(Some(20_000), 60, 4), Some(5_000));
        // A client claiming more than the server saw gets the server time plus slack.
        assert_eq!(answer_ms(Some(500_000), 10, 1), Some(11_000));
        assert_eq!(answer_ms(None, 90, 3), Some(30_000));
        assert_eq!(answer_ms(None, 7_200, 1), Some(MAX_ANSWER_MS));
        assert_eq!(answer_ms(Some(0), 5, 1), None);
        assert_eq!(answer_ms(None, 5, 0), None);
        assert_eq!(answer_ms(Some(u64::MAX), -3, 1), Some(1_000));
    }

    #[test]
    fn theta_follows_accuracy_and_stays_finite() {
        let mixed: Vec<(f64, bool)> = (0..40).map(|i| (3.0, i % 2 == 0)).collect();
        let (t, se) = theta(&mixed);
        assert!((t - 3.0).abs() < 0.2, "{t}");
        assert!(se < 0.4);
        let (hi, _) = theta(&[(2.0, true); 30]);
        let (lo, _) = theta(&[(2.0, false); 30]);
        assert!(hi.is_finite() && lo.is_finite() && hi > 4.0 && lo < 0.5);
        assert_eq!(theta(&[]), (2.5, 1.5));
    }

    #[test]
    fn arms_are_stable_and_balanced() {
        assert_eq!(arm(1, "hints", "w1"), arm(1, "hints", "w1"));
        let ones: u32 = (0..1000)
            .map(|i| u32::from(arm(1, "hints", &format!("w{i}"))))
            .sum();
        assert!((400..600).contains(&ones), "{ones}");
    }

    fn setup() -> (crate::db::Db, i64, i64) {
        let db = crate::db::Db::open_in_memory().unwrap();
        {
            let c = db.conn();
            for n in ["a", "b"] {
                c.execute(
                    "INSERT INTO users(username,display_name,password_hash) VALUES(?1,?1,'x')",
                    [n],
                )
                .unwrap();
                let id = c.last_insert_rowid();
                crate::db::set_profile(&c, id, "toeic", 700.0, 45);
            }
        }
        (db, 1, 2)
    }

    #[test]
    fn pace_needs_enough_timed_answers_and_is_clamped() {
        let (db, a, b) = setup();
        let c = db.conn();
        c.execute("INSERT INTO attempts(id,user_id,kind,exam,skill) VALUES(1,1,'practice','toeic','reading')", []).unwrap();
        let add = |u: i64, n: usize, ms: i64| {
            for i in 0..n {
                c.execute("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,time_ms) VALUES(1,?1,'i',?2,'toeic','part5','t',2,'A',1,?3)", params![u, format!("q{i}"), ms]).unwrap();
            }
        };
        add(a, 19, 30_000);
        assert_eq!(pace_per_minute(&c, a).unwrap(), 1.0);
        add(a, 1, 30_000);
        assert_eq!(pace_per_minute(&c, a).unwrap(), 2.0);
        // Another learner's answers never set this one's pace.
        add(b, 50, 5_000);
        assert_eq!(pace_per_minute(&c, a).unwrap(), 2.0);
        assert_eq!(pace_per_minute(&c, b).unwrap(), 3.0);
        assert!(flag(&c, a, "predictor_v2").is_ok_and(|on| !on));
        c.execute(
            "INSERT INTO user_flags(user_id,flag,value) VALUES(1,'predictor_v2',1)",
            [],
        )
        .unwrap();
        assert!(flag(&c, a, "predictor_v2").unwrap());
        assert!(!flag(&c, b, "predictor_v2").unwrap());
    }

    #[test]
    fn summary_reports_each_metric_for_the_learner_only() {
        let (db, a, b) = setup();
        let c = db.conn();
        let today = Local::now().date_naive();
        let day = today.to_string();
        c.execute_batch(&format!(
            "INSERT INTO attempts(id,user_id,kind,exam,skill) VALUES(1,1,'practice','toeic','reading'),(2,2,'practice','toeic','reading');
             INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,time_ms) VALUES
               (1,1,'i','q1','toeic','part5','t',2,'A',1,20000),(1,1,'i','q2','toeic','part5','t',2,'A',0,40000),
               (1,1,'i','q3','toeic','part5','t',2,'A',1,NULL),(2,2,'i','q1','toeic','part5','t',2,'A',1,1);
             INSERT INTO study_time_lang(user_id,day,lang,seconds) VALUES(1,'{day}','en',600),(2,'{day}','en',900);
             INSERT INTO study_time_page(user_id,day,lang,page,seconds) VALUES(1,'{day}','en','practice',480),(1,'{day}','en','dashboard',120),(2,'{day}','en','practice',900);
             INSERT INTO ux_events(user_id,kind,ms,taps) VALUES(1,'ttfq',800,1),(1,'ttfq',1600,3),(1,'ttfq',1200,1),(2,'ttfq',99999,9);"
        ))
        .unwrap();
        let m = compute(&c, a, Exam::Toeic, 28, today).unwrap();
        assert_eq!(m["pace"]["answers"], 3);
        assert_eq!(m["pace"]["timed"], 2);
        assert_eq!(m["pace"]["median_ms"], 40000);
        assert_eq!(m["time"]["page_seconds"], 600);
        assert_eq!(m["time"]["day_seconds"], 600);
        assert_eq!(m["time"]["study_rate"], 0.8);
        assert_eq!(m["m5"]["n"], 3);
        assert_eq!(m["m5"]["p50_ms"], 1200);
        assert_eq!(m["m5"]["p50_taps"], 1);
        assert_eq!(m["m1_baseline"]["theta_weekly"][0]["n"], 3);
        assert!(m["m2"]["recall_7d"].is_null());
        assert_eq!(m["m4"]["sessions"], 0);
        let other = compute(&c, b, Exam::Toeic, 28, today).unwrap();
        assert_eq!(other["pace"]["answers"], 1);
        assert_eq!(other["m5"]["p50_ms"], 99999);
    }
}
