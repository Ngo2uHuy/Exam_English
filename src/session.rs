//! "Học ngay" (EFFECTIVENESS_PLAN.md §2.3, E3): one tap assembles today's queue and the client
//! runs it step by step through the existing practice, course and error endpoints, so grading
//! stays where it is. The queue follows today's roadmap when there is one, otherwise the
//! learner's abilities: due reviews, the weakest sub-skill drill, new words, a short exam-format set.

use axum::{
    Json, Router,
    extract::{Path, State},
    routing::{get, post},
};
use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Library, Skill},
    db::{self, CachedExt},
    method, reports,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/session", get(current))
        .route("/api/session/today", post(today))
        .route("/api/session/{id}/next", post(next))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    /// FSRS course cards due (warm-up retrieval).
    Cards,
    /// English self-saved SM-2 cards due.
    Srs,
    Errors,
    Practice,
    NewWords,
    ExamSet,
    /// Any other roadmap activity, opened on its own page.
    Page,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Todo,
    Done,
    Skipped,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Step {
    kind: Kind,
    title: String,
    minutes: u32,
    /// Items (practice) or rounds (cards, words) that complete the step.
    items: u32,
    done: u32,
    status: Status,
    /// Same `{page, params}` shape as roadmap actions, so the client opens it with `runAction`.
    action: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    roadmap_session: Option<i64>,
}

impl Step {
    fn new(kind: Kind, title: impl Into<String>, minutes: u32, items: u32, action: Value) -> Step {
        Step {
            kind,
            title: title.into(),
            minutes: minutes.max(1),
            items: items.max(1),
            done: 0,
            status: Status::Todo,
            action,
            roadmap_session: None,
        }
    }
}

/// Minutes one practice item takes: an IELTS item is a whole passage or recording.
fn item_minutes(exam: Exam) -> u32 {
    if exam == Exam::Ielts { 15 } else { 3 }
}

fn practice(
    kind: Kind,
    exam: Exam,
    title: String,
    minutes: u32,
    skill: &str,
    section: Option<&str>,
    mode: &str,
) -> Step {
    Step::new(
        kind,
        title,
        minutes,
        (minutes / item_minutes(exam)).clamp(1, 10),
        json!({"page":"practice","params":{"exam":exam.as_str(),"skill":skill,"section":section,"mode":mode}}),
    )
}

fn skill_vi(skill: &str) -> &'static str {
    match skill {
        "listening" => "Nghe",
        "reading" => "Đọc",
        _ => "Kỹ năng",
    }
}

const NEW_WORDS_MINUTES: u32 = 8;

struct Inputs<'a> {
    exam: Exam,
    minutes: u32,
    cards_due: i64,
    sm2_due: i64,
    errors_due: i64,
    /// Irregular verbs due for review (English only).
    irregular_due: i64,
    /// Objective skills weakest first: (skill, section to drill, measured).
    weak: Vec<(&'static str, &'static str, bool)>,
    /// Today's roadmap sessions still to do.
    roadmap: &'a [Value],
}

fn warm_up(due: i64) -> u32 {
    // About five cards a minute, never more than five minutes before the main block.
    u32::try_from((due + 4) / 5).unwrap_or(5).clamp(1, 5)
}

fn cards_step(due: i64) -> Step {
    Step::new(
        Kind::Cards,
        "Khởi động: ôn thẻ từ đến hạn",
        warm_up(due),
        1,
        json!({"page":"courses","params":{"mode":"review"}}),
    )
}

/// Queue without a roadmap: reviews, the weakest drill, errors, new words, then an exam-format set.
fn from_ability(i: &Inputs) -> Vec<Step> {
    let mut steps = Vec::new();
    let mut left = i64::from(i.minutes);
    if i.cards_due > 0 {
        let s = cards_step(i.cards_due);
        left -= i64::from(s.minutes);
        steps.push(s);
    }
    if i.sm2_due > 0 {
        let m = warm_up(i.sm2_due);
        left -= i64::from(m);
        steps.push(Step::new(
            Kind::Srs,
            "Ôn thẻ tự lưu đến hạn",
            m,
            1,
            json!({"page":"srs","params":{}}),
        ));
    }
    if i.irregular_due > 0 {
        let m = warm_up(i.irregular_due);
        left -= i64::from(m);
        steps.push(Step::new(
            Kind::Page,
            "Ôn động từ bất quy tắc đến hạn",
            m,
            1,
            json!({"page":"grammar","params":{"irregular":"irr-review"}}),
        ));
    }
    let errors = if i.errors_due > 0 {
        (i.errors_due * 2).clamp(2, 10)
    } else {
        0
    };
    let rest = (left - errors - i64::from(NEW_WORDS_MINUTES)).max(10);
    let drill = (rest * 3 / 5).max(6) as u32;
    let set = (rest - i64::from(drill)).max(4) as u32;
    if let Some(&(skill, section, measured)) = i.weak.first() {
        let name = content::section_info(
            i.exam,
            Skill::parse(skill).unwrap_or(Skill::Reading),
            section,
        )
        .map_or(section, |s| s.name_vi);
        steps.push(practice(
            Kind::Practice,
            i.exam,
            format!("Drill phần yếu nhất · {}: {name}", skill_vi(skill)),
            drill,
            skill,
            Some(section),
            if measured { "drill" } else { "adaptive" },
        ));
    }
    if errors > 0 {
        steps.push(Step::new(
            Kind::Errors,
            "Sửa lỗi sai đến hạn",
            errors as u32,
            1,
            json!({"page":"errors","params":{}}),
        ));
    }
    steps.push(Step::new(
        Kind::NewWords,
        "Từ mới",
        NEW_WORDS_MINUTES,
        1,
        json!({"page":"courses","params":{"mode":"learn"}}),
    ));
    // The set probes the other skill, so both are seen every day.
    if let Some(&(skill, _, _)) = i.weak.get(1).or(i.weak.first()) {
        steps.push(practice(
            Kind::ExamSet,
            i.exam,
            format!("Đề ngắn đúng dạng thi · {}", skill_vi(skill)),
            set,
            skill,
            Some("mixed"),
            "mixed",
        ));
    }
    steps
}

/// Queue from today's roadmap: warm-up reviews, the main practice blocks, errors, new words,
/// then the rest in the roadmap's own order.
fn from_roadmap(i: &Inputs) -> Vec<Step> {
    let rank = |s: &&Value| match s["activity"].as_str().unwrap_or("") {
        "flashcards" => 0,
        "adaptive" | "drill" | "mixed" => 1,
        "error_review" => 2,
        "new_words" => 3,
        _ => 4,
    };
    let mut list: Vec<&Value> = i.roadmap.iter().collect();
    list.sort_by_key(rank);
    let mut steps = Vec::new();
    if i.cards_due > 0 && !list.iter().any(|s| s["activity"] == "flashcards") {
        steps.push(cards_step(i.cards_due));
    }
    for s in list {
        let minutes = u32::try_from(s["minutes"].as_i64().unwrap_or(10)).unwrap_or(10);
        let title = s["title"].as_str().unwrap_or("Buổi học").to_string();
        let action = s["action"].clone();
        let mut step = match s["activity"].as_str().unwrap_or("") {
            "flashcards" => Step::new(
                Kind::Cards,
                title,
                minutes,
                1,
                json!({"page":"courses","params":{"mode":"review"}}),
            ),
            "adaptive" | "drill" | "mixed" => Step::new(
                Kind::Practice,
                title,
                minutes,
                (minutes / item_minutes(i.exam)).clamp(1, 10),
                action,
            ),
            "error_review" => Step::new(Kind::Errors, title, minutes, 1, action),
            "new_words" => Step::new(Kind::NewWords, title, minutes, 1, action),
            _ => Step::new(Kind::Page, title, minutes, 1, action),
        };
        step.roadmap_session = s["id"].as_i64();
        steps.push(step);
    }
    steps
}

fn build(i: &Inputs) -> (&'static str, Vec<Step>) {
    if i.roadmap.is_empty() {
        ("ability", from_ability(i))
    } else {
        ("roadmap", from_roadmap(i))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    /// One practice item finished; the step ends once its items are done.
    Item,
    Done,
    Skip,
    /// Only records taps and time (the learner pressed Dừng).
    Pause,
}

fn advance(steps: &mut [Step], at: &mut usize, outcome: Outcome) {
    let Some(step) = steps.get_mut(*at) else {
        return;
    };
    match outcome {
        Outcome::Pause => return,
        Outcome::Item => {
            step.done += 1;
            if step.done < step.items {
                return;
            }
            step.status = Status::Done;
        }
        Outcome::Done => step.status = Status::Done,
        Outcome::Skip => step.status = Status::Skipped,
    }
    *at += 1;
}

struct Run {
    id: i64,
    day: String,
    exam: String,
    source: String,
    steps: Vec<Step>,
    step: usize,
    status: String,
}

fn run_json(r: &Run) -> Value {
    let total: u32 = r.steps.iter().map(|s| s.minutes).sum();
    let done: u32 = r
        .steps
        .iter()
        .map(|s| match s.status {
            Status::Done => s.minutes,
            Status::Skipped => 0,
            Status::Todo => s.minutes * s.done.min(s.items) / s.items,
        })
        .sum();
    json!({"id":r.id,"day":r.day,"exam":r.exam,"source":r.source,"status":r.status,"step":r.step,
        "steps":r.steps,"total_minutes":total,"done_minutes":done})
}

const RUN_SQL: &str = "SELECT id,day,exam,source,steps_json,step,status FROM study_runs";

fn run_of(r: &rusqlite::Row) -> rusqlite::Result<(Run, String)> {
    Ok((
        Run {
            id: r.get(0)?,
            day: r.get(1)?,
            exam: r.get(2)?,
            source: r.get(3)?,
            steps: Vec::new(),
            step: r.get::<_, i64>(5)?.max(0) as usize,
            status: r.get(6)?,
        },
        r.get(4)?,
    ))
}

fn parse(row: Option<(Run, String)>) -> Result<Option<Run>, ApiError> {
    row.map(|(mut run, steps)| {
        run.steps = serde_json::from_str(&steps)?;
        Ok(run)
    })
    .transpose()
}

fn load_today(c: &Connection, u: i64, exam: Exam, day: &str) -> Result<Option<Run>, ApiError> {
    parse(
        c.query_row_cached(
            &format!("{RUN_SQL} WHERE user_id=?1 AND exam=?2 AND day=?3 ORDER BY id DESC LIMIT 1"),
            params![u, exam.as_str(), day],
            run_of,
        )
        .optional()?,
    )
}

/// Dashboard summary of today's run, so the button can say where the learner is.
pub(crate) fn brief(c: &Connection, u: i64, exam: Option<Exam>) -> Result<Value, ApiError> {
    let Some(exam) = exam else {
        return Ok(Value::Null);
    };
    Ok(load_today(c, u, exam, &db::today())?.map_or(
        Value::Null,
        |r| json!({"id":r.id,"status":r.status,"step":r.step,"steps":r.steps.len()}),
    ))
}

/// Whether an item is at or below the level the learner aims at.
pub(crate) fn fits(p: &reports::Prof, it: &content::Item) -> bool {
    match p.exam {
        Exam::Hsk => it.hsk_level.is_none_or(|h| {
            crate::levels::paper(Exam::Hsk, h) <= crate::levels::paper(Exam::Hsk, p.target as u8)
        }),
        Exam::Jlpt => it
            .jlpt_level
            .is_none_or(|n| crate::ja::rank(n) <= crate::ja::rank(p.target as u8)),
        Exam::Topik => it.topik_level.is_none_or(|l| l <= p.target as u8),
        Exam::Toeic | Exam::Ielts => true,
    }
}

/// Objective skills weakest first. Unmeasured skills lead (they need a first measure), then
/// the lowest θ; each comes with its lowest-rated section that has items at the learner's level.
fn weakest(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &reports::Prof,
    today: NaiveDate,
) -> rusqlite::Result<Vec<(&'static str, &'static str, bool)>> {
    let stats = crate::ability::refresh(c, lib, u, p.exam, today)?;
    let weak: Vec<String> = c
        .prepare_cached(
            "SELECT section FROM mastery WHERE user_id=?1 AND exam=?2 AND n>=3 GROUP BY section ORDER BY MIN(rating)",
        )?
        .query_map(params![u, p.exam.as_str()], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut out = Vec::new();
    for skill in [Skill::Listening, Skill::Reading] {
        let usable: Vec<&'static str> = content::SECTIONS
            .iter()
            .filter(|s| s.exam == p.exam && s.skill == skill)
            .filter(|s| {
                lib.items_in(p.exam, Some(skill), Some(s.code))
                    .any(|it| fits(p, it))
            })
            .map(|s| s.code)
            .collect();
        let measured = weak.iter().find_map(|w| usable.iter().find(|s| **s == w));
        let Some(section) = measured.or(usable.first()) else {
            continue;
        };
        let theta = stats
            .get(skill.as_str())
            .filter(|s| s.n > 0)
            .map(|s| s.estimate().0);
        out.push((skill.as_str(), *section, measured.is_some(), theta));
    }
    out.sort_by(|a, b| match (a.3, b.3) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, Some(_)) => std::cmp::Ordering::Less,
        (Some(_), None) => std::cmp::Ordering::Greater,
        (Some(x), Some(y)) => x.total_cmp(&y),
    });
    Ok(out.into_iter().map(|(s, sec, m, _)| (s, sec, m)).collect())
}

fn assemble(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &reports::Prof,
) -> Result<(&'static str, Vec<Step>), ApiError> {
    let today = chrono::Local::now().date_naive();
    let lang = p.exam.lang();
    let now = chrono::Utc::now().timestamp();
    let cards_due: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM course_cards WHERE user_id=?1 AND lang=?2 AND due_at<=?3 AND lapses-leech_base<?4",
        params![u, lang, now, method::LEECH_LAPSES],
        |r| r.get(0),
    )?;
    // SM-2 cards are English-only; rows without an exam come from the shared word list.
    let sm2_due: i64 = if lang == "en" {
        c.query_row_cached(
            "SELECT COUNT(*) FROM review_cards WHERE user_id=?1 AND due_at<=?2 AND (exam=?3 OR exam IS NULL)",
            params![u, db::today(), p.exam.as_str()],
            |r| r.get(0),
        )?
    } else {
        0
    };
    let roadmap: Vec<Value> = crate::roadmap::plan_today(c, lib, u)?
        .and_then(|mut plan| plan.get_mut("sessions").map(Value::take))
        .and_then(|s| serde_json::from_value::<Vec<Value>>(s).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|s| matches!(s["status"].as_str(), Some("planned" | "moved")))
        .collect();
    let inputs = Inputs {
        exam: p.exam,
        minutes: u32::try_from(p.daily_minutes.clamp(15, 120)).unwrap_or(45),
        cards_due,
        sm2_due,
        errors_due: crate::learning::errors_due(c, u)?,
        irregular_due: if lang == "en" {
            crate::grammar::irregular_due(c, u)?
        } else {
            0
        },
        weak: weakest(c, lib, u, p, today)?,
        roadmap: &roadmap,
    };
    Ok(build(&inputs))
}

async fn current(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let Some(exam) = crate::api::active_exam(&c, u)? else {
        return Ok(Json(json!({"run":null})));
    };
    let run = load_today(&c, u, exam, &db::today())?;
    Ok(Json(json!({"run":run.as_ref().map(run_json)})))
}

#[derive(Deserialize)]
struct TodayInput {
    /// Start a new run after today's is finished.
    #[serde(default)]
    again: bool,
}

async fn today(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<TodayInput>,
) -> Result<Json<Value>, ApiError> {
    let conn = s.db.conn();
    let p = reports::load_profile(&conn, u)?
        .ok_or_else(|| ApiError::bad_request("Lưu hồ sơ mục tiêu trước khi học"))?;
    let day = db::today();
    if let Some(run) = load_today(&conn, u, p.exam, &day)?
        && (run.status == "active" || !input.again)
    {
        return Ok(Json(run_json(&run)));
    }
    // No outer transaction: the ability refresh and the roadmap sync commit their own writes,
    // and the one connection is held for the whole request.
    let (source, steps) = assemble(&conn, &s.library, u, &p)?;
    conn.execute_cached(
        "INSERT INTO study_runs(user_id,exam,day,source,steps_json) VALUES(?1,?2,?3,?4,?5)",
        params![
            u,
            p.exam.as_str(),
            day,
            source,
            serde_json::to_string(&steps)?
        ],
    )?;
    let run = Run {
        id: conn.last_insert_rowid(),
        day,
        exam: p.exam.as_str().to_string(),
        source: source.to_string(),
        steps,
        step: 0,
        status: "active".into(),
    };
    Ok(Json(run_json(&run)))
}

#[derive(Deserialize)]
struct NextInput {
    /// The step the client finished; a stale value (double tap, retry) changes nothing.
    step: usize,
    outcome: Outcome,
    #[serde(default)]
    nav_taps: i64,
    #[serde(default)]
    flow_taps: i64,
    #[serde(default)]
    active_ms: i64,
}

async fn next(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(input): Json<NextInput>,
) -> Result<Json<Value>, ApiError> {
    let mut conn = s.db.conn();
    let tx = conn.transaction()?;
    let row: Option<(Run, String, i64, i64)> = tx
        .query_row_cached(
            "SELECT id,day,exam,source,steps_json,step,status,nav_taps,active_ms FROM study_runs WHERE id=?1 AND user_id=?2",
            params![id, u],
            |r| Ok((run_of(r)?, r.get(7)?, r.get(8)?)),
        )
        .optional()?
        .map(|((run, steps), nav, ms)| (run, steps, nav, ms));
    let (run, steps, nav, ms) = row.ok_or_else(ApiError::not_found)?;
    let mut run = parse(Some((run, steps)))?.ok_or_else(ApiError::not_found)?;
    if run.status != "active" || input.step != run.step {
        return Ok(Json(run_json(&run)));
    }
    // Client counts: bounded so a broken page cannot skew M5.
    let nav_taps = input.nav_taps.clamp(0, 100);
    let flow_taps = input.flow_taps.clamp(0, 100);
    let active_ms = input.active_ms.clamp(0, 3_600_000);
    advance(&mut run.steps, &mut run.step, input.outcome);
    let finished = run.step >= run.steps.len();
    if finished {
        run.status = "done".into();
        tx.execute_cached(
            "INSERT INTO ux_events(user_id,kind,page,ms,taps) VALUES(?1,'session','session',?2,?3)",
            params![u, ms + active_ms, nav + nav_taps],
        )?;
    }
    tx.execute_cached(
        "UPDATE study_runs SET steps_json=?3,step=?4,status=?5,nav_taps=nav_taps+?6,flow_taps=flow_taps+?7,active_ms=active_ms+?8,
         updated_at=datetime('now'),finished_at=CASE WHEN ?5='done' THEN datetime('now') END WHERE id=?1 AND user_id=?2",
        params![id, u, serde_json::to_string(&run.steps)?, run.step as i64, run.status, nav_taps, flow_taps, active_ms],
    )?;
    tx.commit()?;
    Ok(Json(run_json(&run)))
}

/// M5 for whole sessions: navigation taps per 35 minutes of active study in "Học ngay" runs.
pub(crate) fn metrics_json(
    c: &Connection,
    u: i64,
    exam: Exam,
    from_utc: &str,
) -> rusqlite::Result<Value> {
    let (runs, done, nav, flow, ms): (i64, i64, i64, i64, i64) = c.query_row_cached(
        "SELECT COUNT(*),COALESCE(SUM(status='done'),0),COALESCE(SUM(nav_taps),0),COALESCE(SUM(flow_taps),0),COALESCE(SUM(active_ms),0)
         FROM study_runs WHERE user_id=?1 AND exam=?2 AND started_at>=?3",
        params![u, exam.as_str(), from_utc],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )?;
    let per35 = |n: i64| {
        (ms >= 60_000).then(|| (n as f64 * 35.0 * 60_000.0 / ms as f64 * 10.0).round() / 10.0)
    };
    Ok(json!({"runs":runs,"done":done,"active_minutes":ms / 60_000,
        "nav_taps_per_35min":per35(nav),"flow_taps_per_35min":per35(flow)}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inputs(roadmap: &[Value]) -> Inputs<'_> {
        Inputs {
            exam: Exam::Toeic,
            minutes: 45,
            cards_due: 12,
            sm2_due: 0,
            errors_due: 3,
            irregular_due: 0,
            weak: vec![("reading", "part5", true), ("listening", "part2", false)],
            roadmap,
        }
    }

    #[test]
    fn ability_queue_orders_reviews_drill_errors_words_then_exam_set() {
        let (source, steps) = build(&inputs(&[]));
        assert_eq!(source, "ability");
        let kinds: Vec<Kind> = steps.iter().map(|s| s.kind).collect();
        assert_eq!(
            kinds,
            [
                Kind::Cards,
                Kind::Practice,
                Kind::Errors,
                Kind::NewWords,
                Kind::ExamSet
            ]
        );
        // Warm-up stays short; the day's minutes are spent, not exceeded by much.
        assert_eq!(steps[0].minutes, 3);
        let total: u32 = steps.iter().map(|s| s.minutes).sum();
        assert!((40..=50).contains(&total), "{total}");
        assert_eq!(steps[1].action["params"]["section"], "part5");
        assert_eq!(steps[1].action["params"]["mode"], "drill");
        assert!(steps[1].items >= 2);
        // The exam-format set probes the other skill.
        assert_eq!(steps[4].action["params"]["skill"], "listening");
        assert_eq!(steps[4].action["params"]["mode"], "mixed");
    }

    #[test]
    fn nothing_due_and_no_data_still_gives_a_drill_words_and_a_set() {
        let mut i = inputs(&[]);
        (i.cards_due, i.errors_due) = (0, 0);
        i.weak = vec![("listening", "part1", false)];
        let (_, steps) = build(&i);
        let kinds: Vec<Kind> = steps.iter().map(|s| s.kind).collect();
        assert_eq!(kinds, [Kind::Practice, Kind::NewWords, Kind::ExamSet]);
        assert_eq!(steps[0].action["params"]["mode"], "adaptive");
    }

    #[test]
    fn roadmap_queue_follows_the_plan_with_reviews_first() {
        let plan = vec![
            json!({"id":7,"activity":"new_words","minutes":10,"title":"Từ mới","status":"planned","action":{"page":"courses","params":{"mode":"learn","new_words":8}}}),
            json!({"id":5,"activity":"adaptive","minutes":20,"title":"Nghe","status":"planned","action":{"page":"practice","params":{"skill":"listening","mode":"adaptive"}}}),
            json!({"id":6,"activity":"grammar","minutes":10,"title":"Ngữ pháp","status":"moved","action":{"page":"grammar","params":{}}}),
        ];
        let (source, steps) = build(&inputs(&plan));
        assert_eq!(source, "roadmap");
        let kinds: Vec<Kind> = steps.iter().map(|s| s.kind).collect();
        assert_eq!(
            kinds,
            [Kind::Cards, Kind::Practice, Kind::NewWords, Kind::Page]
        );
        assert_eq!(steps[1].roadmap_session, Some(5));
        assert_eq!(steps[1].items, 6);
        assert_eq!(steps[2].action["params"]["new_words"], 8);
        assert_eq!(steps[3].action["page"], "grammar");
    }

    #[test]
    fn advancing_counts_items_and_ignores_pauses() {
        let (_, mut steps) = build(&inputs(&[]));
        let mut at = 0;
        advance(&mut steps, &mut at, Outcome::Pause);
        assert_eq!(at, 0);
        advance(&mut steps, &mut at, Outcome::Done);
        assert_eq!((at, steps[0].status), (1, Status::Done));
        let items = steps[1].items;
        for _ in 1..items {
            advance(&mut steps, &mut at, Outcome::Item);
        }
        assert_eq!(at, 1);
        advance(&mut steps, &mut at, Outcome::Item);
        assert_eq!(at, 2);
        advance(&mut steps, &mut at, Outcome::Skip);
        assert_eq!(steps[2].status, Status::Skipped);
        for _ in 0..10 {
            advance(&mut steps, &mut at, Outcome::Done);
        }
        assert_eq!(at, steps.len());
    }
}
