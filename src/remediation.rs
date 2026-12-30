//! Targeted error repair (EFFECTIVENESS_PLAN.md §2.6, E6): review on isomorphic items, error
//! clusters turned into micro-lessons, and calibration of "sure / guess" ratings.

use std::collections::{HashMap, HashSet};

use axum::{
    Json, Router,
    extract::State,
    routing::{get, post},
};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Item, Library, Question, Skill},
    db,
};

/// Errors of one tag within this window that call for a micro-lesson.
const CLUSTER_MIN: i64 = 3;
const CLUSTER_DAYS: &str = "-14 days";
const MICRO_SAME: usize = 4;
const MICRO_NEAR: usize = 1;
/// Probability of being right that "sure" and "guess" stand for in the Brier score.
const P_SURE: f64 = 0.9;
const P_GUESS: f64 = 0.5;

/// One row of content/remediation/map.json.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    pub exam: String,
    pub tag: String,
    #[serde(default)]
    pub skill: Option<Skill>,
    /// Absent when no strategy lesson exists for the exam yet.
    #[serde(default)]
    pub lesson: Option<String>,
    #[serde(default)]
    pub near: Option<String>,
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/errors/micro", get(micro))
        .route("/api/errors/micro/answer", post(micro_answer))
        .route("/api/reports/calibration", get(calibration))
}

fn same_paper(a: &Item, b: &Item) -> bool {
    a.exam == b.exam
        && a.foundation == b.foundation
        && a.hsk_level == b.hsk_level
        && a.jlpt_level == b.jlpt_level
        && a.topik_level == b.topik_level
}

/// Questions that test the same thing as one of `original`: same section and tag, no harder.
/// Closest level first, so the order is stable between listing and answering.
fn isomorphs<'a>(lib: &'a Library, original: &Item, tag: &str) -> Vec<(&'a Item, &'a Question)> {
    let mut out: Vec<_> = lib
        .items
        .iter()
        .filter(|it| {
            it.id != original.id
                && it.section == original.section
                && it.level <= original.level
                && same_paper(it, original)
        })
        .filter_map(|it| {
            let q = it.questions.iter().find(|q| q.skill_tag == tag)?;
            Some((it, q))
        })
        .collect();
    out.sort_by(|a, b| b.0.level.cmp(&a.0.level).then_with(|| a.0.id.cmp(&b.0.id)));
    out
}

/// Whether the learner has met the item; remembered because many mistakes share candidates.
struct Seen<'c> {
    c: &'c Connection,
    u: i64,
    known: HashMap<String, bool>,
}

impl<'c> Seen<'c> {
    fn new(c: &'c Connection, u: i64) -> Self {
        Seen {
            c,
            u,
            known: HashMap::new(),
        }
    }
    fn has(&mut self, item: &str) -> rusqlite::Result<bool> {
        if let Some(&v) = self.known.get(item) {
            return Ok(v);
        }
        let v = self.c.query_row_cached(
            "SELECT EXISTS(SELECT 1 FROM answers WHERE user_id=?1 AND item_id=?2) OR EXISTS(SELECT 1 FROM remediation_log WHERE user_id=?1 AND asked_item_id=?2)",
            params![self.u, item],
            |r| r.get(0),
        )?;
        self.known.insert(item.to_string(), v);
        Ok(v)
    }
}

/// The last repetition (stage 2) asks the original question again.
fn uses_variant(stage: i64) -> bool {
    stage < 2
}

/// Gives every due mistake of the notebook an unseen isomorph in `ask`; rows without one keep the
/// original question. Two mistakes never share an isomorph.
pub fn assign_variants(
    c: &Connection,
    lib: &Library,
    u: i64,
    rows: &mut [Value],
    locked: &HashSet<String>,
) -> rusqlite::Result<()> {
    let today = db::today();
    let mut seen = Seen::new(c, u);
    let mut taken = HashSet::new();
    for row in rows {
        if row["due_at"].as_str().unwrap_or("") > today.as_str()
            || !uses_variant(row["stage"].as_i64().unwrap_or(0))
        {
            continue;
        }
        let Some(original) = row["item_id"].as_str().and_then(|id| lib.item(id)) else {
            continue;
        };
        let question_id = row["question_id"].as_str().unwrap_or("");
        let Some(q) = original.questions.iter().find(|q| q.id == question_id) else {
            continue;
        };
        for (item, q) in isomorphs(lib, original, &q.skill_tag) {
            if !taken.contains(item.id.as_str())
                && !locked.contains(&item.id)
                && !seen.has(&item.id)?
            {
                taken.insert(item.id.as_str());
                row["ask"] = json!({"item":content::item_public(item),"question_id":q.id});
                break;
            }
        }
    }
    Ok(())
}

/// The question a review of `original` may be answered on instead of the original.
pub fn variant<'a>(
    c: &Connection,
    lib: &'a Library,
    u: i64,
    original: (&Item, &Question),
    stage: i64,
    asked: (&str, &str),
) -> Result<(&'a Item, &'a Question), ApiError> {
    let found = isomorphs(lib, original.0, &original.1.skill_tag)
        .into_iter()
        .find(|(it, q)| it.id == asked.0 && q.id == asked.1);
    match found {
        Some(v) if uses_variant(stage) && !Seen::new(c, u).has(&v.0.id)? => Ok(v),
        _ => Err(ApiError::bad_request("Phiên ôn đã thay đổi; tải lại")),
    }
}

/// A right answer the learner only guessed: one light review (wrong_count 0) instead of the
/// three of a mistake. An open mistake stays as it is.
pub fn guessed(
    c: &Connection,
    u: i64,
    item: &str,
    question: &str,
    response: &str,
) -> rusqlite::Result<()> {
    c.execute_cached(
        "INSERT INTO error_log(user_id,item_id,question_id,last_response,due_at,wrong_count) VALUES(?1,?2,?3,?4,?5,0)
         ON CONFLICT(user_id,item_id,question_id) DO UPDATE SET last_response=excluded.last_response,stage=0,resolved=0,wrong_count=0,due_at=excluded.due_at,updated_at=datetime('now') WHERE resolved=1",
        params![u, item, question, response, db::after_days(3)],
    )?;
    Ok(())
}

/// item id -> question id -> sure.
pub type Confidence = HashMap<String, HashMap<String, bool>>;

/// Records the ratings of a graded mock and marks them in its feedback. True when anything changed.
pub fn rate_attempt(
    c: &Connection,
    u: i64,
    attempt: i64,
    ratings: &Confidence,
    result: &mut Value,
) -> rusqlite::Result<bool> {
    let Some(feedback) = result["feedback"].as_array_mut() else {
        return Ok(false);
    };
    let mut changed = false;
    for f in feedback {
        let item = f["item_id"].as_str().unwrap_or("").to_string();
        let question = f["id"].as_str().unwrap_or("").to_string();
        let Some(&sure) = ratings.get(&item).and_then(|q| q.get(&question)) else {
            continue;
        };
        c.execute_cached(
            "UPDATE answers SET confidence=?1 WHERE user_id=?2 AND item_id=?3 AND attempt_id=?4 AND question_id=?5",
            params![sure, u, item, attempt, question],
        )?;
        if !sure && f["correct"] == true {
            guessed(c, u, &item, &question, f["response"].as_str().unwrap_or(""))?;
        }
        f["sure"] = json!(sure);
        changed = true;
    }
    Ok(changed)
}

fn rule<'a>(lib: &'a Library, item: &Item, tag: &str) -> Option<&'a Rule> {
    let mut rules = lib
        .remediation
        .iter()
        .filter(|r| r.exam == item.exam.as_str() && r.tag == tag);
    let first = rules.clone().find(|r| r.skill == Some(item.skill));
    first.or_else(|| rules.find(|r| r.skill.is_none()))
}

/// Up to `n` questions of `tag` near the learner's mistake: same section, unseen and no harder first.
fn practice_set<'a>(
    lib: &'a Library,
    like: &Item,
    tag: &str,
    n: usize,
    seen: &mut Seen,
    skip: &HashSet<String>,
) -> rusqlite::Result<Vec<(&'a Item, &'a Question)>> {
    let mut found: Vec<_> = lib
        .items
        .iter()
        .filter(|it| it.id != like.id && same_paper(it, like) && !skip.contains(&it.id))
        .filter_map(|it| {
            let q = it.questions.iter().find(|q| q.skill_tag == tag)?;
            Some((it, q))
        })
        .collect();
    found.sort_by_key(|(it, _)| {
        (
            it.section != like.section,
            it.level > like.level,
            it.level.abs_diff(like.level),
            it.id.as_str(),
        )
    });
    let (mut fresh, mut old) = (Vec::new(), Vec::new());
    for c in found {
        if fresh.len() == n {
            break;
        }
        if !seen.has(&c.0.id)? {
            fresh.push(c);
        } else if old.len() < n {
            old.push(c);
        }
    }
    fresh.extend(old);
    fresh.truncate(n);
    Ok(fresh)
}

async fn micro(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let [exam, foundation] = crate::api::exam_codes(&c, u)?;
    // Mistakes made before the last finished micro-lesson of the tag no longer count.
    let mut st = c.prepare_cached(
        "SELECT a.skill_tag,COUNT(*) n,MAX(a.item_id) FROM answers a WHERE a.user_id=?1 AND a.correct=0 AND a.created_at>=datetime('now',?4) AND a.exam IN (?2,?3)
         AND a.created_at>COALESCE((SELECT r.created_at FROM remediation_log r WHERE r.user_id=?1 AND r.skill_tag=a.skill_tag AND r.stage=-1 ORDER BY r.created_at DESC LIMIT 1 OFFSET 2),'')
         GROUP BY a.skill_tag HAVING n>=?5 ORDER BY n DESC,a.skill_tag",
    )?;
    let clusters = st
        .query_map(
            params![u, exam, foundation, CLUSTER_DAYS, CLUSTER_MIN],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )?
        .collect::<Result<Vec<_>, _>>()?;
    let locked = crate::tests_api::locked_items(&c, u)?;
    let mut seen = Seen::new(&c, u);
    for (tag, count, item) in clusters {
        let Some(like) = s.library.item(&item) else {
            continue;
        };
        let mut same = practice_set(&s.library, like, &tag, MICRO_SAME + 1, &mut seen, &locked)?;
        // One question is the worked example; a micro-lesson needs three more to practise on.
        if same.len() < 4 {
            continue;
        }
        let (example, q) = same.remove(0);
        let rule = rule(&s.library, like, &tag);
        let near = match rule.and_then(|r| r.near.as_deref()) {
            Some(near) => practice_set(&s.library, like, near, MICRO_NEAR, &mut seen, &locked)?,
            None => Vec::new(),
        };
        let question = |(item, q): (&Item, &Question)| json!({"item":content::item_public(item),"question_id":q.id,"tag":q.skill_tag});
        let mut questions: Vec<Value> = same.into_iter().map(question).collect();
        for (i, other) in near.into_iter().enumerate() {
            questions.insert((2 + i * 3).min(questions.len()), question(other));
        }
        let lesson = rule
            .and_then(|r| r.lesson.as_deref())
            .and_then(|id| s.library.lessons.iter().find(|l| l.id == id))
            .map(|l| json!({"id":l.id,"title":l.title,"body_html":l.body_html}));
        let mut worked = question((example, q));
        worked["answer"] = json!(q.answer_display());
        worked["explanation_vi"] = json!(q.explanation_vi);
        worked["evidence"] = json!(q.evidence);
        return Ok(Json(json!({"micro":{
            "tag":tag,"errors":count,"lesson":lesson,"example":worked,"questions":questions
        }})));
    }
    Ok(Json(json!({"micro":null})))
}

#[derive(Deserialize)]
struct MicroAnswer {
    tag: String,
    item_id: String,
    question_id: String,
    response: String,
}

async fn micro_answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<MicroAnswer>,
) -> Result<Json<Value>, ApiError> {
    if i.response.len() > 1000 || i.tag.len() > 64 {
        return Err(ApiError::bad_request("Câu trả lời quá dài"));
    }
    let item = s.library.item(&i.item_id).ok_or_else(ApiError::not_found)?;
    let q = item
        .questions
        .iter()
        .find(|q| q.id == i.question_id)
        .ok_or_else(ApiError::not_found)?;
    let c = s.db.conn();
    crate::tests_api::ensure_unlocked(&c, u, &item.id)?;
    let correct = q.is_correct(&i.response);
    c.execute_cached(
        "INSERT INTO remediation_log(user_id,asked_item_id,asked_question_id,skill_tag,stage,correct) VALUES(?1,?2,?3,?4,-1,?5)",
        params![u, item.id, q.id, i.tag, correct],
    )?;
    Ok(Json(
        json!({"correct":correct,"answer":q.answer_display(),"explanation_vi":q.explanation_vi,"evidence":q.evidence}),
    ))
}

async fn calibration(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let [exam, foundation] = crate::api::exam_codes(&c, u)?;
    let mut st = c.prepare_cached(
        "SELECT confidence,COUNT(*),SUM(correct) FROM (SELECT confidence,correct FROM answers WHERE user_id=?1 AND confidence IS NOT NULL AND exam IN (?2,?3) ORDER BY id DESC LIMIT 500) GROUP BY confidence",
    )?;
    let rows = st
        .query_map(params![u, exam, foundation], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let (mut n, mut error) = (0, 0.);
    let mut out = json!({"sure":{"n":0,"accuracy":null},"guess":{"n":0,"accuracy":null}});
    for (sure, total, right) in rows {
        let (key, p) = if sure == 1 {
            ("sure", P_SURE)
        } else {
            ("guess", P_GUESS)
        };
        n += total;
        error += right as f64 * (1. - p).powi(2) + (total - right) as f64 * p * p;
        out[key] = json!({"n":total,"accuracy":(right as f64 / total as f64 * 100.).round()});
    }
    out["n"] = json!(n);
    out["brier"] = json!((n > 0).then(|| (error / n as f64 * 1000.).round() / 1000.));
    out["note_vi"] = json!(
        "Điểm Brier (0 là chuẩn nhất, càng thấp càng tốt) trên tối đa 500 câu tự đánh giá gần nhất; \"Chắc\" tính là 90%, \"Đoán\" là 50% khả năng đúng."
    );
    Ok(Json(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isomorphs_share_section_and_tag_and_are_no_harder() {
        let (lib, _) = Library::load(std::path::Path::new("content"));
        let (original, tag) = lib
            .items
            .iter()
            .flat_map(|it| it.questions.iter().map(move |q| (it, q.skill_tag.as_str())))
            .find(|(it, tag)| !isomorphs(&lib, it, tag).is_empty())
            .unwrap();
        for (it, q) in isomorphs(&lib, original, tag) {
            assert_ne!(it.id, original.id);
            assert_eq!(
                (&it.section, q.skill_tag.as_str()),
                (&original.section, tag)
            );
            assert!(it.level <= original.level);
        }
    }

    #[test]
    fn falls_back_to_the_original_when_nothing_is_unseen_or_at_the_last_stage() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let c = db.conn();
        c.execute_batch(
            "INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x')",
        )
        .unwrap();
        let (lib, _) = Library::load(std::path::Path::new("content"));
        let (original, q) = lib
            .items
            .iter()
            .flat_map(|it| it.questions.iter().map(move |q| (it, q)))
            .find(|(it, q)| !isomorphs(&lib, it, &q.skill_tag).is_empty())
            .unwrap();
        let row = |stage: i64| json!({"item_id":original.id,"question_id":q.id,"stage":stage,"due_at":"2000-01-01"});
        let mut rows = [row(0), row(2)];
        assign_variants(&c, &lib, 1, &mut rows, &HashSet::new()).unwrap();
        assert!(rows[0]["ask"].is_object());
        assert!(rows[1]["ask"].is_null());
        for (it, _) in isomorphs(&lib, original, &q.skill_tag) {
            c.execute(
                "INSERT INTO remediation_log(user_id,asked_item_id,asked_question_id,skill_tag,stage,correct) VALUES(1,?1,'q','t',0,1)",
                [&it.id],
            )
            .unwrap();
        }
        let mut rows = [row(0)];
        assign_variants(&c, &lib, 1, &mut rows, &HashSet::new()).unwrap();
        assert!(rows[0]["ask"].is_null());
    }
}
