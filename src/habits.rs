//! Habits and the weekly plan (EFFECTIVENESS_PLAN.md §2.5, E5): the implementation intention, a
//! streak counted in weeks, feedback about ability instead of rewards, and at most three tasks for
//! next week ranked by expected score gain per hour.

use std::collections::{HashMap, HashSet};

use axum::{Json, Router, extract::State, routing::get};
use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Library, Skill},
    db::CachedExt,
    method, reports,
};

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/habits", get(overview).put(save))
}

const DEFAULT_DAYS: i64 = 5;
const MAX_CUE_CHARS: usize = 100;
/// Smallest weekly θ change worth reporting.
const MIN_DELTA: f64 = 0.05;
/// A backlog of this many due items (or more) weighs like a 1 θ gap on half of the exam.
const FULL_BACKLOG: i64 = 40;

fn settings(c: &Connection, u: i64) -> rusqlite::Result<(String, i64)> {
    Ok(c.query_row_cached(
        "SELECT intention,days_per_week FROM habits WHERE user_id=?1",
        [u],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .unwrap_or_else(|| (String::new(), DEFAULT_DAYS)))
}

fn monday_of(day: NaiveDate) -> NaiveDate {
    day - Duration::days(i64::from(day.weekday().num_days_from_monday()))
}

/// Consecutive weeks that reached the goal with at most one day missed. The week of `today`
/// counts once it is reached and never breaks the streak while it is still running.
fn week_streak(days: &[NaiveDate], today: NaiveDate, goal: i64) -> (i64, i64, bool) {
    let mut weeks: HashMap<NaiveDate, HashSet<NaiveDate>> = HashMap::new();
    for d in days.iter().filter(|d| **d <= today) {
        weeks.entry(monday_of(*d)).or_default().insert(*d);
    }
    let need = (goal - 1).max(1);
    let count = |monday: NaiveDate| weeks.get(&monday).map_or(0, |w| w.len() as i64);
    let this = monday_of(today);
    let met = count(this) >= need;
    let mut streak = i64::from(met);
    let mut week = this - Duration::days(7);
    while count(week) >= need {
        streak += 1;
        week -= Duration::days(7);
    }
    (streak, count(this), met)
}

/// Cue and weekly streak, cheap enough for the dashboard.
pub(crate) fn brief(c: &Connection, u: i64, today: NaiveDate) -> rusqlite::Result<Value> {
    let (intention, goal) = settings(c, u)?;
    let (weeks, days, met) = week_streak(&reports::active_days(c, u)?, today, goal);
    Ok(
        json!({"intention":intention,"days_per_week":goal,"weeks":weeks,"days_this_week":days,"met_this_week":met}),
    )
}

/// What the learner got better at in one week: θ change per skill and mistakes now fixed.
pub(crate) fn feedback(
    c: &Connection,
    u: i64,
    exam: Exam,
    monday: NaiveDate,
    sunday: NaiveDate,
) -> rusqlite::Result<Vec<String>> {
    let mut out = Vec::new();
    // Baseline: the last snapshot before the week, else the first one inside it.
    let mut st = c.prepare_cached(
        "SELECT skill,day,theta FROM ability_snapshots WHERE user_id=?1 AND exam=?2 AND day<=?3 AND n>0 ORDER BY skill,day",
    )?;
    let rows = st
        .query_map(params![u, exam.as_str(), sunday.to_string()], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, f64>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let start = monday.to_string();
    for skill in ["listening", "reading", "writing"] {
        let of = || rows.iter().filter(|r| r.0 == skill);
        let base = of().rfind(|r| r.1 < start).or_else(|| of().next());
        let (Some(base), Some(last)) = (base, of().next_back()) else {
            continue;
        };
        let delta = last.2 - base.2;
        if last.1 >= start && delta.abs() >= MIN_DELTA {
            let delta = format!("{delta:+.1}").replace('.', ",");
            out.push(format!("{}: θ {delta} tuần này", reports::skill_vi(skill)));
        }
    }
    let fixed: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM error_log WHERE user_id=?1 AND resolved=1 AND updated_at>=?2 AND updated_at<?3 AND EXISTS(SELECT 1 FROM answers a WHERE a.user_id=?1 AND a.item_id=error_log.item_id AND +a.exam IN (?4,?5))",
        params![
            u,
            reports::utc_at(monday),
            reports::utc_at(sunday + Duration::days(1)),
            exam.as_str(),
            exam.foundation_code()
        ],
        |r| r.get(0),
    )?;
    if fixed > 0 {
        out.push(format!("{fixed} lỗi đã sửa xong"));
    }
    Ok(out)
}

struct Task {
    score: f64,
    kind: &'static str,
    title: String,
    reason: String,
    minutes: u32,
    action: Value,
}

fn logit(correct: i64, n: i64) -> f64 {
    let p = (correct as f64 + 1.0) / (n as f64 + 2.0);
    (p / (1.0 - p)).ln()
}

fn vi(v: f64) -> String {
    format!("{v:.1}").replace('.', ",")
}

/// One task per exam section: θ gap to the level the target needs × the section's share of the total.
fn section_tasks(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &reports::Prof,
    today: NaiveDate,
    out: &mut Vec<Task>,
) -> rusqlite::Result<()> {
    let stats = crate::ability::refresh(c, lib, u, p.exam, today)?;
    let mastery: HashMap<String, (i64, i64)> = c
        .prepare_cached(
            "SELECT section,SUM(n),SUM(correct) FROM mastery WHERE user_id=?1 AND exam=?2 GROUP BY section",
        )?
        .query_map(params![u, p.exam.as_str()], |r| {
            Ok((r.get(0)?, (r.get(1)?, r.get(2)?)))
        })?
        .collect::<Result<_, _>>()?;
    let parts = crate::ability::target_parts(p.exam, p.target);
    let total: f64 = parts.iter().map(|(_, w, max, _)| w * max).sum();
    for (skill, weight, max, need) in parts {
        let Some(sk) = Skill::parse(skill) else {
            continue;
        };
        let share = weight * max / total;
        let objective = matches!(sk, Skill::Listening | Skill::Reading)
            || (p.exam == Exam::Hsk && sk == Skill::Writing);
        if !objective {
            // No Rasch θ for essays and speech: the score gap itself, 1/8 of the scale ≈ 1 θ.
            let est = p.est[if sk == Skill::Writing { 2 } else { 3 }];
            let gap = est.map_or(1.0, |e| ((need - e) / max * 8.0).clamp(0.0, 3.0));
            if gap > 0.0 {
                out.push(Task {
                    score: gap * share,
                    kind: "production",
                    title: format!("Luyện {}", reports::skill_vi(skill)),
                    reason: format!(
                        "{} · chiếm ~{:.0}% tổng điểm",
                        est.map_or("Chưa có ước lượng".into(), |e| format!(
                            "Ước lượng {} so với mức cần {}",
                            vi(e),
                            vi(need)
                        )),
                        share * 100.0
                    ),
                    minutes: 20,
                    action: json!({"page":skill,"params":{}}),
                });
            }
            continue;
        }
        let form = crate::ability::form(lib, p.exam, sk, p.target);
        // θ at which the expected part score reaches the part's share of the target.
        let (mut lo, mut hi) = (-2.0, 8.0);
        for _ in 0..30 {
            let mid = (lo + hi) / 2.0;
            if crate::ability::part_score(p.exam, sk, &form, mid, 0.0)[0] < need {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        let needed = hi;
        let sections: Vec<_> = content::SECTIONS
            .iter()
            .filter(|s| s.exam == p.exam && s.skill == sk)
            .map(|s| {
                let questions: usize = lib
                    .items_in(p.exam, Some(sk), Some(s.code))
                    .filter(|it| crate::session::fits(p, it))
                    .map(|it| it.questions.len())
                    .sum();
                (s, questions)
            })
            .filter(|(_, q)| *q > 0)
            .collect();
        let questions: usize = sections.iter().map(|(_, q)| q).sum();
        let measured = stats.get(skill).filter(|s| s.n > 0).map(|s| s.estimate().0);
        let theta = measured.unwrap_or(2.5);
        let (n, ok) = sections
            .iter()
            .filter_map(|(s, _)| mastery.get(s.code))
            .fold((0, 0), |a, m| (a.0 + m.0, a.1 + m.1));
        for (s, q) in sections {
            // A section is above or below its skill's θ by how its accuracy differs, shrunk
            // toward the skill while there are few answers.
            let own = mastery.get(s.code).map_or(0.0, |&(sn, sok)| {
                (logit(sok, sn) - logit(ok, n)) * sn as f64 / (sn as f64 + 10.0)
            });
            let gap = (needed - theta - own).clamp(0.0, 3.0);
            let part = share * q as f64 / questions as f64;
            if gap <= 0.0 {
                continue;
            }
            out.push(Task {
                score: gap * part,
                kind: "section",
                title: format!("{} · {}", reports::skill_vi(skill), s.name_vi),
                reason: format!(
                    "{} · cần θ {} · chiếm ~{:.0}% tổng điểm",
                    if measured.is_some() {
                        format!("θ {}", vi(theta + own))
                    } else {
                        "Chưa đo".into()
                    },
                    vi(needed),
                    part * 100.0
                ),
                minutes: 15,
                action: json!({"page":"practice","params":{"exam":p.exam.as_str(),"skill":skill,"section":s.code,
                    "mode":if mastery.contains_key(s.code) { "drill" } else { "adaptive" }}}),
            });
        }
    }
    Ok(())
}

/// At most three tasks for the coming week, best expected gain first.
pub(crate) fn tasks(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &reports::Prof,
    today: NaiveDate,
) -> Result<Vec<Value>, ApiError> {
    let mut out = Vec::new();
    section_tasks(c, lib, u, p, today, &mut out)?;
    let errors = crate::learning::errors_due(c, u)?;
    let cards: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM course_cards WHERE user_id=?1 AND lang=?2 AND due_at<=?3 AND lapses-leech_base<?4",
        params![u, p.exam.lang(), chrono::Utc::now().timestamp(), method::LEECH_LAPSES],
        |r| r.get(0),
    )?;
    if errors + cards > 0 {
        let backlog = (errors + cards).min(FULL_BACKLOG);
        out.push(Task {
            score: 0.5 * backlog as f64 / FULL_BACKLOG as f64,
            kind: "review",
            title: "Dọn phần ôn tồn".into(),
            reason: format!("{errors} lỗi và {cards} thẻ từ đến hạn"),
            minutes: u32::try_from((backlog + 2) / 3).unwrap_or(10).max(5),
            action: if errors > 0 {
                json!({"page":"errors","params":{}})
            } else {
                json!({"page":"courses","params":{"mode":"review"}})
            },
        });
    }
    // Adherence over the last full week, only once there is a history to compare with.
    let goal = settings(c, u)?.1;
    let days = reports::active_days(c, u)?;
    let this = monday_of(today);
    let last = this - Duration::days(7);
    let studied = days.iter().filter(|d| **d >= last && **d < this).count() as i64;
    if days.iter().any(|d| *d < this) && studied < goal - 1 {
        out.push(Task {
            score: 0.3 * (goal - studied) as f64 / goal as f64,
            kind: "adherence",
            title: format!("Học đủ {goal} ngày trong tuần"),
            reason: format!("Tuần trước học {studied}/{goal} ngày"),
            minutes: u32::try_from(p.daily_minutes.clamp(10, 120)).unwrap_or(30),
            action: json!({"page":"session","params":{}}),
        });
    }
    out.sort_by(|a, b| b.score.total_cmp(&a.score));
    Ok(out
        .into_iter()
        .take(3)
        .map(|t| json!({"kind":t.kind,"title_vi":t.title,"reason_vi":t.reason,"minutes":t.minutes,"action":t.action}))
        .collect())
}

async fn overview(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let today = reports::today();
    let mut out = brief(&c, u, today)?;
    let (mut list, mut notes) = (Vec::new(), Vec::new());
    if let Some(p) = reports::load_profile(&c, u)? {
        // Tasks first: they refresh the ability snapshots the feedback reads.
        list = tasks(&c, &s.library, u, &p, today)?;
        let monday = monday_of(today);
        notes = feedback(&c, u, p.exam, monday, monday + Duration::days(6))?;
    }
    out["tasks"] = json!(list);
    out["feedback"] = json!(notes);
    Ok(Json(out))
}

#[derive(Deserialize)]
struct SaveInput {
    intention: Option<String>,
    days_per_week: Option<i64>,
}

async fn save(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<SaveInput>,
) -> Result<Json<Value>, ApiError> {
    let cue = input.intention.as_deref().map(str::trim);
    if cue.is_some_and(|v| v.chars().count() > MAX_CUE_CHARS || v.chars().any(char::is_control)) {
        return Err(ApiError::bad_request(
            "Câu \"Khi…\" tối đa 100 ký tự, một dòng",
        ));
    }
    if input.days_per_week.is_some_and(|d| !(1..=7).contains(&d)) {
        return Err(ApiError::bad_request("Số ngày mỗi tuần từ 1 đến 7"));
    }
    let c = s.db.conn();
    c.execute_cached(
        "INSERT INTO habits(user_id,intention,days_per_week) VALUES(?1,COALESCE(?2,''),COALESCE(?3,?4))
         ON CONFLICT(user_id) DO UPDATE SET intention=COALESCE(?2,intention),days_per_week=COALESCE(?3,days_per_week)",
        params![u, cue, input.days_per_week, DEFAULT_DAYS],
    )?;
    Ok(Json(brief(&c, u, reports::today())?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn days(list: &[&str]) -> Vec<NaiveDate> {
        list.iter().map(|s| d(s)).collect()
    }

    #[test]
    fn one_missed_day_keeps_the_weekly_streak_and_the_running_week_never_breaks_it() {
        // Weeks of 7 and 14 December 2026: 5 days, then 4 (one missed); Monday 21 just started.
        let past = days(&[
            "2026-12-07",
            "2026-12-08",
            "2026-12-09",
            "2026-12-10",
            "2026-12-11",
            "2026-12-14",
            "2026-12-15",
            "2026-12-16",
            "2026-12-18",
            "2026-12-21",
        ]);
        assert_eq!(week_streak(&past, d("2026-12-21"), 5), (2, 1, false));
        // Two missed days end it; a lower goal accepts the same week.
        assert_eq!(week_streak(&past[..8], d("2026-12-21"), 5).0, 0);
        assert_eq!(week_streak(&past[..8], d("2026-12-21"), 4).0, 2);
        let mut full = past.clone();
        full.extend(days(&["2026-12-22", "2026-12-23", "2026-12-24"]));
        assert_eq!(week_streak(&full, d("2026-12-24"), 5), (3, 4, true));
    }
}
