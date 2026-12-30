use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Item, Skill, Task},
    db,
    ja::blueprint as jlpt_bp,
    ko::blueprint as topik_bp,
    scoring,
    zh::blueprint::{self, Part},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use rand::seq::SliceRandom;
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
/// Item ids the learner has answered before.
type Seen = HashSet<String>;
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/tests", get(history).post(start))
        .route("/api/tests/toeic-papers", get(toeic_papers))
        .route("/api/tests/ielts-papers", get(ielts_papers))
        .route("/api/tests/{id}", get(get_test))
        .route("/api/tests/{id}/draft", put(draft))
        .route("/api/tests/{id}/audio", post(audio))
        .route("/api/tests/{id}/submit", post(submit))
}
#[derive(Deserialize)]
struct HistoryQuery {
    exam: Exam,
    #[serde(default)]
    offset: u32,
}
async fn history(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<HistoryQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let total: i64 = c.query_row_cached("SELECT COUNT(*) FROM attempts WHERE user_id=?1 AND exam=?2 AND kind IN ('mock_full','mock_mini','diagnostic')",params![u,q.exam.as_str()],|r|r.get(0))?;
    let mut stmt=c.prepare_cached("SELECT id,kind,skill,started_at,finished_at,total,correct,deadline FROM attempts WHERE user_id=?1 AND exam=?2 AND kind IN ('mock_full','mock_mini','diagnostic') ORDER BY id DESC LIMIT 20 OFFSET ?3")?;
    let rows=stmt.query_map(params![u,q.exam.as_str(),q.offset],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"kind":r.get::<_,String>(1)?,"skill":r.get::<_,Option<String>>(2)?,"started_at":r.get::<_,String>(3)?,"finished_at":r.get::<_,Option<String>>(4)?,"total":r.get::<_,i64>(5)?,"correct":r.get::<_,i64>(6)?,"deadline":r.get::<_,Option<i64>>(7)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(
        json!({"attempts":rows,"total":total,"offset":q.offset,"limit":20}),
    ))
}
#[derive(Deserialize)]
struct Start {
    exam: Exam,
    #[serde(default = "combined_skill")]
    skill: Skill,
    mode: String,
    /// JLPT full mock: sit this authored set; without it the paper is drawn from the level pool.
    #[serde(default)]
    test_id: Option<String>,
    /// TOPIK full mock: `pbt` (default) or `ibt`.
    #[serde(default)]
    format: Option<String>,
    /// TOPIK full mock: paper `I` or `II`; without it the target 급 decides.
    #[serde(default)]
    paper: Option<String>,
}
fn combined_skill() -> Skill {
    Skill::General
}
type Answers = HashMap<String, HashMap<String, String>>;
#[derive(Deserialize)]
struct Input {
    #[serde(default)]
    answers: Answers,
    /// Submit only: client milliseconds spent per item, for the pacing report.
    #[serde(default)]
    times: Times,
    /// Submit only: "sure / guess" per question.
    #[serde(default)]
    confidence: crate::remediation::Confidence,
}
type Times = HashMap<String, u64>;

/// Loose scan of idx_answers_user: one seek per distinct item, however long the history.
fn seen_items(c: &rusqlite::Connection, u: i64) -> rusqlite::Result<Seen> {
    c.prepare_cached("WITH RECURSIVE t(i) AS (SELECT MIN(item_id) FROM answers WHERE user_id=?1 UNION ALL SELECT (SELECT MIN(item_id) FROM answers WHERE user_id=?1 AND item_id>t.i) FROM t WHERE i IS NOT NULL) SELECT i FROM t WHERE i IS NOT NULL")?
        .query_map([u], |r| r.get(0))?
        .collect()
}
fn fresh_questions(items: &[&Item], seen: &Seen) -> usize {
    items
        .iter()
        .filter(|it| !seen.contains(&it.id))
        .map(|it| it.questions.len())
        .sum()
}

/// Whole items summing to exactly `target` questions, as many of them unseen as possible.
fn select_exact<'a>(items: &[&'a Item], target: usize, seen: &Seen) -> Option<Vec<&'a Item>> {
    let mut paths: Vec<Option<(usize, Vec<usize>)>> = vec![None; target + 1];
    paths[0] = Some((0, vec![]));
    for (idx, item) in items.iter().enumerate() {
        let n = item.questions.len();
        if n == 0 || n > target {
            continue;
        }
        let new = if seen.contains(&item.id) { 0 } else { n };
        for sum in (n..=target).rev() {
            if let Some((score, p)) = &paths[sum - n]
                && paths[sum].as_ref().is_none_or(|(b, _)| score + new > *b)
            {
                let mut next = p.clone();
                next.push(idx);
                paths[sum] = Some((score + new, next))
            }
        }
    }
    paths[target]
        .as_ref()
        .map(|(_, ids)| ids.iter().map(|&i| items[i]).collect())
}
/// HSK content level of an item or task; 7–9 share band 7.
fn hsk_band(level: Option<u8>) -> Option<u8> {
    level.map(|l| l.min(7))
}
fn select_items<'a>(
    s: &'a AppState,
    i: &Start,
    hsk: Option<u8>,
    seen: &Seen,
) -> Result<Vec<&'a Item>, ApiError> {
    if i.skill == Skill::General {
        let mut items = vec![];
        for skill in [Skill::Listening, Skill::Reading] {
            let part = Start {
                exam: i.exam,
                skill,
                mode: i.mode.clone(),
                test_id: None,
                format: None,
                paper: None,
            };
            items.extend(select_items(s, &part, hsk, seen)?);
        }
        return Ok(items);
    }
    let mut available: Vec<_> = s
        .library
        .items_in(i.exam, Some(i.skill), None)
        .filter(|item| !item.id.starts_with("extensive-"))
        .filter(|item| hsk.is_none() || hsk_band(item.hsk_level) == hsk)
        .collect();
    available.shuffle(&mut rand::rng());
    // Stable: unseen items first, still random within each half.
    available.sort_by_key(|item| seen.contains(&item.id));
    if i.mode == "full" {
        if i.exam == Exam::Hsk {
            return Err(ApiError::internal("HSK full mocks follow the blueprint"));
        }
        if i.exam == Exam::Ielts {
            let required = if i.skill == Skill::Listening {
                vec!["section1", "section2", "section3", "section4"]
            } else {
                vec!["passage1", "passage2", "passage3"]
            };
            let mut best: Option<Vec<&Item>> = None;
            for group in s.library.test_ids(i.exam) {
                let items: Vec<_> = available
                    .iter()
                    .copied()
                    .filter(|x| x.test_id.as_deref() == Some(&group))
                    .collect();
                if items.iter().map(|x| x.questions.len()).sum::<usize>() == 40
                    && required
                        .iter()
                        .all(|sec| items.iter().any(|x| &x.section == sec))
                    && best
                        .as_ref()
                        .is_none_or(|b| fresh_questions(&items, seen) > fresh_questions(b, seen))
                {
                    best = Some(items);
                }
            }
            if let Some(items) = best {
                return Ok(items);
            }
            return Err(ApiError(StatusCode::CONFLICT,"Chưa đủ một đề IELTS đồng bộ 40 câu và đủ section; chọn mini hoặc thêm bộ JSON có cùng test_id rồi validate.".into()));
        }
        let required = if i.skill == Skill::Listening {
            vec![("part1", 6), ("part2", 25), ("part3", 39), ("part4", 30)]
        } else {
            vec![
                ("part5", 30),
                ("part6", 16),
                ("part7_single", 29),
                ("part7_multi", 25),
            ]
        };
        let mut result = vec![];
        for (section, count) in required {
            let candidates: Vec<_> = available
                .iter()
                .copied()
                .filter(|x| x.section == section)
                .collect();
            let group=select_exact(&candidates,count,seen).ok_or_else(||ApiError(StatusCode::CONFLICT,format!("Chưa ghép đủ {count} câu {section} nguyên bài; chọn mini hoặc bổ sung content JSON, chạy validate trước khi thi full.")))?;
            result.extend(group)
        }
        Ok(result)
    } else if i.exam == Exam::Ielts {
        // An IELTS item is a whole section/passage (10–14 questions). One per skill fits the
        // 20/30-minute mini and diagnostic budgets; one per section gave the full 40 questions.
        available.first().map(|item| vec![*item]).ok_or_else(|| {
            ApiError(
                StatusCode::CONFLICT,
                "Chưa có nội dung cho kỹ năng này".into(),
            )
        })
    } else {
        let mut result = vec![];
        let mut total = 0;
        let sections: Vec<_> = content::SECTIONS
            .iter()
            .filter(|x| x.exam == i.exam && x.skill == i.skill)
            .collect();
        for section in sections {
            if let Some(item) = available.iter().find(|it| it.section == section.code) {
                result.push(*item);
                total += item.questions.len();
            }
        }
        let target = if i.mode == "diagnostic" { 12 } else { 20 };
        for item in available {
            if total >= target {
                break;
            }
            if !result.iter().any(|old| old.id == item.id) {
                total += item.questions.len();
                result.push(item)
            }
        }
        if result.is_empty() {
            return Err(ApiError(
                StatusCode::CONFLICT,
                "Chưa có nội dung cho kỹ năng này".into(),
            ));
        }
        Ok(result)
    }
}
// Official paper order (Listening before Reading, TOEIC Part 7 single before multi);
// sorting section codes alphabetically would put IELTS passages before sections.
fn exam_order(it: &Item) -> usize {
    content::SECTIONS
        .iter()
        .position(|x| x.exam == it.exam && x.skill == it.skill && x.code == it.section)
        .unwrap_or(usize::MAX)
}
fn public_item(item: &Item, reveal: bool) -> Value {
    let mut v = content::item_public(item);
    if (item.collected_toeic() || item.collected_ielts()) && item.audio_file.is_some() {
        v["source_recording"] = json!(true);
    }
    if !reveal {
        v["audio_script"] = json!([]);
        v["audio_file"] = Value::Null;
        if item.options_audio_only
            && let Some(qs) = v["questions"].as_array_mut()
        {
            for q in qs {
                q["prompt"] = json!("");
                q["options"] = json!([]);
            }
        }
    }
    v
}
async fn start(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<Start>,
) -> Result<Json<Value>, ApiError> {
    let skill_ok = match (i.exam, i.skill) {
        (_, Skill::Listening | Skill::Reading | Skill::General) => true,
        (Exam::Hsk, Skill::Writing) => true,
        // HSKK is only sat as a whole paper.
        (Exam::Hsk, Skill::Speaking) => i.mode == "full",
        _ => false,
    };
    if !skill_ok || !["mini", "full", "diagnostic"].contains(&i.mode.as_str()) {
        return Err(ApiError::bad_request(
            "Mode mini/full/diagnostic và kỹ năng listening/reading (HSK thêm writing; speaking = thi thử HSKK full)",
        ));
    }
    let profile: Option<(String, f64)> =
        s.db.conn()
            .query_row(
                "SELECT exam,target FROM profiles WHERE user_id=?1",
                [u],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
    let Some((exam, target)) = profile.filter(|(exam, _)| exam == i.exam.as_str()) else {
        return Err(ApiError::bad_request("Lưu hồ sơ đúng kỳ thi trước"));
    };
    let seen = seen_items(&s.db.conn(), u)?;
    let built = if exam == Exam::Hsk.as_str() {
        build_hsk(&s, u, &i, crate::reports::hsk_level(target), &seen)?
    } else if exam == Exam::Jlpt.as_str() {
        build_jlpt(&s, &i, target.round().clamp(1.0, 5.0) as u8, &seen)?
    } else if matches!(i.exam, Exam::Toeic | Exam::Ielts)
        && let Some(test_id) = &i.test_id
    {
        if i.mode != "full" {
            return Err(ApiError::bad_request("Chọn đề nguồn ở chế độ đề đầy đủ"));
        }
        if i.exam == Exam::Toeic {
            build_toeic_source(&s, &i, test_id)?
        } else {
            build_ielts_source(&s, &i, test_id)?
        }
    } else if i.exam == Exam::Topik && i.mode == "full" {
        build_topik(&s, &i, target.round().clamp(1.0, 6.0) as u8, &seen)?
    } else {
        let mut items = select_items(&s, &i, None, &seen)?;
        items.sort_by_key(|it| exam_order(it));
        Built {
            items,
            tasks: vec![],
            paper: None,
            duration: en_duration(i.exam, i.skill, &i.mode),
        }
    };
    let deadline = chrono::Utc::now().timestamp() + built.duration;
    let ids: Vec<_> = built.items.iter().map(|x| x.id.clone()).collect();
    let questions: usize = built.items.iter().map(|x| x.questions.len()).sum();
    let new_share =
        (questions > 0).then(|| fresh_questions(&built.items, &seen) as f64 / questions as f64);
    let kind = if i.mode == "diagnostic" {
        "diagnostic".into()
    } else {
        format!("mock_{}", i.mode)
    };
    let id = {
        let c = s.db.conn();
        c.execute_cached("INSERT INTO attempts(user_id,kind,exam,skill,section,items_json,duration_sec,deadline,tasks_json,paper_json,new_share) VALUES(?1,?2,?3,?4,'mixed',?5,?6,?7,?8,?9,?10)",params![u,kind,i.exam.as_str(),i.skill.as_str(),json!(ids).to_string(),built.duration,deadline,json!(built.tasks).to_string(),built.paper.map(|p|p.to_string()),new_share])?;
        c.last_insert_rowid()
    };
    view(&s, u, id)
}
async fn toeic_papers(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    source_papers(&s, u, Exam::Toeic)
}

async fn ielts_papers(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    source_papers(&s, u, Exam::Ielts)
}

fn source_papers(s: &AppState, u: i64, exam: Exam) -> Result<Json<Value>, ApiError> {
    let kind = if exam == Exam::Toeic {
        "toeic_source"
    } else {
        "ielts_source"
    };
    let c = s.db.conn();
    let mut stmt = c.prepare_cached(
        "SELECT json_extract(paper_json,'$.test_id'),id,finished_at,correct,total,skill
         FROM attempts WHERE user_id=?1 AND exam=?2 AND kind='mock_full'
         AND json_extract(paper_json,'$.kind')=?3 ORDER BY finished_at DESC,id DESC",
    )?;
    let mut latest = HashMap::new();
    let mut completed = HashMap::new();
    for row in stmt.query_map(params![u, exam.as_str(), kind], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, Option<i64>>(3)?,
            r.get::<_, Option<i64>>(4)?,
            r.get::<_, Option<String>>(5)?,
        ))
    })? {
        let (paper, id, finished, correct, total, skill) = row?;
        latest
            .entry(paper.clone())
            .and_modify(|current: &mut i64| *current = (*current).max(id))
            .or_insert(id);
        if finished.is_some() {
            completed
                .entry(paper)
                .or_insert_with(|| json!({"id":id,"correct":correct,"total":total,"skill":skill}));
        }
    }
    let mut papers = std::collections::BTreeMap::new();
    for item in s
        .library
        .items
        .iter()
        .filter(|it| it.exam == exam && (it.collected_toeic() || it.collected_ielts()))
    {
        let Some(id) = item.test_id.as_deref() else {
            continue;
        };
        papers.entry(id).or_insert_with(|| {
            json!({
                "id": id, "title": item.title, "provider": item.topic,
                "skill": (exam == Exam::Ielts).then_some(item.skill),
                "latest_attempt_id": latest.get(id), "last_score": completed.get(id),
            })
        });
    }
    Ok(Json(
        json!({"papers": papers.into_values().collect::<Vec<_>>()}),
    ))
}

fn build_ielts_source<'a>(
    s: &'a AppState,
    input: &Start,
    test_id: &str,
) -> Result<Built<'a>, ApiError> {
    let mut items: Vec<_> = s
        .library
        .items
        .iter()
        .filter(|it| it.collected_ielts() && it.test_id.as_deref() == Some(test_id))
        .collect();
    let first = *items.first().ok_or_else(ApiError::not_found)?;
    if input.skill != first.skill {
        return Err(ApiError::bad_request(
            "Đề IELTS nguồn chỉ có một kỹ năng. Chọn Nghe hoặc Đọc phù hợp.",
        ));
    }
    items.sort_by_key(|it| exam_order(it));
    let expected: &[&str] = if input.skill == Skill::Reading {
        &["passage1", "passage2", "passage3"]
    } else {
        &["section1", "section2", "section3", "section4"]
    };
    if !items
        .iter()
        .map(|it| it.section.as_str())
        .eq(expected.iter().copied())
        || items.iter().any(|it| it.skill != first.skill)
        || items.iter().map(|it| it.questions.len()).sum::<usize>() != 40
    {
        return Err(conflict(
            "Đề IELTS nguồn thiếu câu hỏi hoặc phần thi".into(),
        ));
    }
    Ok(Built {
        items,
        tasks: vec![],
        paper: Some(
            json!({"kind":"ielts_source","test_id":test_id,"title":first.title,"provider":first.topic}),
        ),
        duration: en_duration(input.exam, input.skill, &input.mode),
    })
}

fn build_toeic_source<'a>(
    s: &'a AppState,
    input: &Start,
    test_id: &str,
) -> Result<Built<'a>, ApiError> {
    let mut items: Vec<_> = s
        .library
        .items
        .iter()
        .filter(|it| it.collected_toeic() && it.test_id.as_deref() == Some(test_id))
        .collect();
    let first = items.first().ok_or_else(ApiError::not_found)?;
    let title = &first.title;
    let provider = &first.topic;
    for skill in [Skill::Listening, Skill::Reading] {
        let count: usize = items
            .iter()
            .filter(|it| it.skill == skill)
            .map(|it| it.questions.len())
            .sum();
        if count != 100 {
            return Err(conflict("Đề TOEIC nguồn thiếu câu hỏi".into()));
        }
    }
    let mut listening_sec = 2700;
    if let Some((recording, seconds)) = items
        .iter()
        .find_map(|it| it.source_full_listening_sec.map(|seconds| (it, seconds)))
    {
        if items.iter().any(|it| {
            it.skill == Skill::Listening
                && (it.source_full_listening_sec != recording.source_full_listening_sec
                    || it.audio_file != recording.audio_file)
        }) {
            return Err(conflict("Bản ghi phần Nghe TOEIC không nhất quán".into()));
        }
        listening_sec = listening_sec.max(i64::from(seconds) + 30);
    }
    items.retain(|it| input.skill == Skill::General || it.skill == input.skill);
    items.sort_by_key(|it| &it.id);
    Ok(Built {
        items,
        tasks: vec![],
        paper: Some(
            json!({"kind":"toeic_source","test_id":test_id,"title":title,"provider":provider,"listening_sec":listening_sec}),
        ),
        duration: en_duration(input.exam, input.skill, &input.mode)
            + if input.skill == Skill::Reading {
                0
            } else {
                listening_sec - 2700
            },
    })
}

fn en_duration(exam: Exam, skill: Skill, mode: &str) -> i64 {
    let toeic = exam == Exam::Toeic;
    match (skill, mode) {
        (Skill::General, "diagnostic") => 1800,
        (Skill::General, "mini") => 2400,
        (Skill::General, _) if toeic => 7200,
        (Skill::General, _) => 6000,
        (_, "diagnostic") => 1800,
        (_, "mini") => 1200,
        (Skill::Listening, _) if toeic => 2700,
        (_, _) if toeic => 4500,
        (Skill::Listening, _) => 2400,
        _ => 3600,
    }
}
struct Built<'a> {
    items: Vec<&'a Item>,
    tasks: Vec<String>,
    /// HSK only: `{hsk_level, kind: hsk|hskk, parts:[{skill,no,label_vi,sections,count,ids,substituted}]}`.
    paper: Option<Value>,
    duration: i64,
}
fn conflict(msg: String) -> ApiError {
    ApiError(StatusCode::CONFLICT, msg)
}
/// Tasks of one blueprint part at the paper's level. Tasks whose samples the learner has not
/// opened come first; a diagnostic takes only those so the estimate stays blind.
fn pick_tasks(
    s: &AppState,
    seen: &std::collections::HashSet<String>,
    part: &Part,
    level: u8,
    used: &[String],
    blind: bool,
) -> Option<(Vec<String>, bool)> {
    for (codes, substituted) in [(part.sections, false), (part.fallback, true)] {
        let mut found: Vec<&Task> = s
            .library
            .tasks
            .iter()
            .filter(|t| {
                t.exam == Exam::Hsk
                    && !t.foundation
                    && t.skill == part.skill
                    && codes.contains(&t.section.as_str())
                    && hsk_band(t.hsk_level) == Some(level)
                    && (!part.prep || t.prep_seconds.is_some())
                    && !used.contains(&t.id)
                    && !(blind && seen.contains(&t.id))
            })
            .collect();
        found.shuffle(&mut rand::rng());
        found.sort_by_key(|t| seen.contains(&t.id));
        if found.len() >= part.count {
            return Some((
                found[..part.count].iter().map(|t| t.id.clone()).collect(),
                substituted,
            ));
        }
    }
    None
}
/// Fills every item part of a paper from one `test_id` set: each part takes whole items of
/// its section(s) summing to exactly its question count, in paper order. Returns the set
/// closest to complete as the reason when none fits.
/// A full HSK paper of `level` (item parts of the scored skills) can be assembled from the
/// library; the roadmap schedules HSK mocks only then.
pub(crate) fn hsk_full_ready(lib: &crate::content::Library, level: u8) -> bool {
    let paper = blueprint::paper(level);
    if paper.parts.is_empty() {
        return false;
    }
    let skills = paper.skills();
    let parts: Vec<&'static Part> = paper
        .parts
        .iter()
        .filter(|p| skills.contains(&p.skill))
        .collect();
    let pool: Vec<&Item> = lib
        .items
        .iter()
        .filter(|it| it.exam == Exam::Hsk && hsk_band(it.hsk_level) == Some(paper.level))
        .collect();
    let groups: Vec<String> = lib
        .test_ids(Exam::Hsk)
        .into_iter()
        .filter(|g| pool.iter().any(|it| it.test_id.as_deref() == Some(g)))
        .collect();
    assemble_paper(&parts, &pool, &groups, &Seen::new()).is_ok()
}
fn assemble_paper<'a>(
    parts: &[&'static Part],
    pool: &[&'a Item],
    groups: &[String],
    seen: &Seen,
) -> Result<Vec<(&'static Part, Vec<&'a Item>)>, String> {
    if parts.iter().all(|p| p.task) {
        return Ok(vec![]);
    }
    let mut best: Option<(usize, String)> = None;
    for group in groups {
        let left: Vec<&Item> = pool
            .iter()
            .copied()
            .filter(|it| it.test_id.as_deref() == Some(group))
            .collect();
        match fill_parts(parts, left, seen) {
            Ok(picked) => return Ok(picked),
            Err((short, missing)) => {
                if best.as_ref().is_none_or(|(n, _)| short < *n) {
                    best = Some((short, format!("{group}: {missing}")));
                }
            }
        }
    }
    Err(best.map_or_else(
        || "chưa có bộ câu nào của cấp này gom bằng test_id".to_string(),
        |(_, m)| m,
    ))
}
/// Fills every item part with whole items from `left` summing to exactly its question count,
/// in paper order; on failure returns how short it fell and which parts are missing.
#[allow(clippy::type_complexity)]
fn fill_parts<'a>(
    parts: &[&'static Part],
    mut left: Vec<&'a Item>,
    seen: &Seen,
) -> Result<Vec<(&'static Part, Vec<&'a Item>)>, (usize, String)> {
    left.shuffle(&mut rand::rng());
    left.sort_by_key(|x| seen.contains(&x.id));
    let (mut picked, mut missing, mut short) = (vec![], vec![], 0);
    for part in parts.iter().filter(|p| !p.task) {
        let mut candidates: Vec<&Item> = left.iter().copied().filter(|x| part.fits(x)).collect();
        // Items pinned to this part go first, so an unpinned item cannot crowd them out
        // and leave a later part sharing the form short.
        candidates.sort_by_key(|x| x.paper_part != Some(part.no));
        if let Some(sel) = select_exact(&candidates, part.count, seen) {
            left.retain(|x| !sel.iter().any(|y| y.id == x.id));
            picked.push((*part, sel));
        } else {
            let have: usize = candidates.iter().map(|x| x.questions.len()).sum();
            short += part.count.abs_diff(have).max(1);
            let qtypes: Vec<String> = part
                .qtypes
                .iter()
                .map(|q| json!(q).as_str().unwrap_or_default().to_string())
                .collect();
            missing.push(format!(
                "{} phần {} ({}, {} {}) cần {} câu, có {}",
                crate::reports::skill_vi(part.skill.as_str()),
                part.no,
                part.label_vi,
                part.sections.join("/"),
                qtypes.join("/"),
                part.count,
                have
            ));
        }
    }
    if missing.is_empty() {
        Ok(picked)
    } else {
        Err((short, missing.join("; ")))
    }
}
fn part_json(part: &Part, ids: &[String], substituted: bool) -> Value {
    json!({"skill":part.skill,"no":part.no,"label_vi":part.label_vi,"sections":part.sections,"qtypes":part.qtypes,"count":part.count,"task":part.task,"ids":ids,"substituted":substituted})
}
/// HSK attempts: full papers follow `zh::blueprint` part by part from one `test_id` set;
/// mini and diagnostic draw items of the target level only.
fn build_hsk<'a>(
    s: &'a AppState,
    u: i64,
    i: &Start,
    target: u8,
    answered: &Seen,
) -> Result<Built<'a>, ApiError> {
    let seen: std::collections::HashSet<String> = {
        let c = s.db.conn();
        let mut st = c.prepare_cached("SELECT task_id FROM model_views WHERE user_id=?1")?;
        st.query_map([u], |r| r.get::<_, String>(0))?
            .collect::<Result<_, _>>()?
    };
    if i.skill == Skill::Speaking {
        let sp = blueprint::speaking(target)
            .ok_or_else(|| ApiError::bad_request("Thi thử HSKK (nói) có ở mục tiêu HSK 3–6"))?;
        let (mut tasks, mut parts) = (vec![], vec![]);
        for part in sp.parts {
            let (ids, sub) = pick_tasks(s, &seen, part, sp.level, &tasks, false).ok_or_else(|| {
                conflict(format!(
                    "Chưa đủ đề HSKK {}: phần {} ({}) cần {} câu {}; bổ sung task rồi validate.",
                    sp.level, part.no, part.label_vi, part.count, part.sections.join("/")
                ))
            })?;
            parts.push(part_json(part, &ids, sub));
            tasks.extend(ids);
        }
        return Ok(Built {
            items: vec![],
            tasks,
            paper: Some(
                json!({"hsk_level":sp.level,"kind":"hskk","parts":parts,"max_score":sp.max_score,"pass_score":sp.pass_score}),
            ),
            duration: i64::from(sp.minutes) * 60,
        });
    }
    let paper = blueprint::paper(target);
    let level = paper.level;
    if i.skill == Skill::Writing && paper.writing_min == 0 {
        return Err(ApiError::bad_request("HSK 1 không có phần Viết"));
    }
    if i.mode != "full" {
        let mut items = select_items(s, i, Some(level), answered)?;
        let mut tasks = vec![];
        if i.skill == Skill::General && paper.writing_min > 0 {
            let w = Start {
                exam: i.exam,
                skill: Skill::Writing,
                mode: i.mode.clone(),
                test_id: None,
                format: None,
                paper: None,
            };
            // Objective writing items are optional here; levels without them still diagnose L/R.
            if let Ok(found) = select_items(s, &w, Some(level), answered) {
                items.extend(found);
            }
            if i.mode == "diagnostic" {
                let essay = paper
                    .parts
                    .iter()
                    .find(|p| p.task && p.skill == Skill::Writing);
                if let Some(part) = essay {
                    let one = Part { count: 1, ..*part };
                    if let Some((ids, _)) = pick_tasks(s, &seen, &one, level, &[], true) {
                        tasks = ids;
                    }
                }
            }
        }
        items.sort_by_key(|it| exam_order(it));
        let duration = match (i.skill, i.mode.as_str()) {
            (_, "diagnostic") => 1800,
            (Skill::General, _) => 2400,
            _ => 1200,
        };
        return Ok(Built {
            items,
            tasks,
            paper: Some(json!({"hsk_level":level,"kind":"hsk","parts":[]})),
            duration,
        });
    }
    if paper.parts.is_empty() {
        return Err(conflict(format!(
            "Cấu trúc đề HSK {} chưa được đối chiếu đề mẫu chính thức; dùng mini.",
            if level == 7 {
                "7–9".to_string()
            } else {
                level.to_string()
            }
        )));
    }
    let skills = if i.skill == Skill::General {
        paper.skills()
    } else {
        vec![i.skill]
    };
    let parts: Vec<&Part> = paper
        .parts
        .iter()
        .filter(|p| skills.contains(&p.skill))
        .collect();
    let pool: Vec<&Item> = s
        .library
        .items
        .iter()
        .filter(|it| it.exam == Exam::Hsk && hsk_band(it.hsk_level) == Some(level))
        .collect();
    let mut groups: Vec<String> = s
        .library
        .test_ids(Exam::Hsk)
        .into_iter()
        .filter(|g| pool.iter().any(|it| it.test_id.as_deref() == Some(g)))
        .collect();
    groups.shuffle(&mut rand::rng());
    // The set with most unseen questions is tried first.
    groups.sort_by_cached_key(|g| {
        let of: Vec<&Item> = pool
            .iter()
            .copied()
            .filter(|it| it.test_id.as_deref() == Some(g))
            .collect();
        std::cmp::Reverse(fresh_questions(&of, answered))
    });
    let chosen = assemble_paper(&parts, &pool, &groups, answered).map_err(|why| {
        conflict(format!(
            "Chưa ghép đủ đề full HSK {level} đúng cấu trúc đề mẫu ({why}). Chọn mini hoặc bổ sung bộ đề cùng test_id rồi validate."
        ))
    })?;
    let (mut items, mut tasks, mut layout) = (vec![], vec![], vec![]);
    // Paper order: parts as printed, not section-code order (HSK1 alternates picture/dialog).
    for part in &parts {
        if part.task {
            let (ids, sub) = pick_tasks(s, &seen, part, level, &tasks, false).ok_or_else(|| {
                conflict(format!(
                    "Chưa đủ đề cho {} phần {} ({}): cần {} đề {} HSK {level}.",
                    crate::reports::skill_vi(part.skill.as_str()),
                    part.no,
                    part.label_vi,
                    part.count,
                    part.sections.join("/")
                ))
            })?;
            layout.push(part_json(part, &ids, sub));
            tasks.extend(ids);
        } else if let Some((_, sel)) = chosen.iter().find(|(p, _)| std::ptr::eq(*p, *part)) {
            let ids: Vec<String> = sel.iter().map(|x| x.id.clone()).collect();
            layout.push(part_json(part, &ids, false));
            items.extend(sel.iter().copied());
        }
    }
    let duration = skills
        .iter()
        .map(|sk| i64::from(paper.minutes(*sk)) * 60)
        .sum();
    Ok(Built {
        items,
        tasks,
        paper: Some(
            json!({"hsk_level":level,"kind":"hsk","parts":layout,"max_score":paper.max_score,"pass_score":paper.pass_score}),
        ),
        duration,
    })
}
/// A paper cut to `1/divisor` of every mondai (at least one question), whole items only: when the
/// exact size does not fit, the next smaller one does. Mondai the pool cannot serve are skipped.
#[allow(clippy::type_complexity)]
fn fill_short<'a>(
    parts: &[&'static Part],
    pool: &[&'a Item],
    divisor: usize,
    seen: &Seen,
) -> Vec<(&'static Part, Vec<&'a Item>)> {
    let mut left = pool.to_vec();
    left.shuffle(&mut rand::rng());
    left.sort_by_key(|x| seen.contains(&x.id));
    let mut picked = vec![];
    for part in parts {
        let want = (part.count / divisor).max(1);
        let candidates: Vec<&Item> = left.iter().copied().filter(|x| part.fits(x)).collect();
        if let Some(sel) = (1..=want)
            .rev()
            .find_map(|n| select_exact(&candidates, n, seen))
        {
            left.retain(|x| !sel.iter().any(|y| y.id == x.id));
            picked.push((*part, sel));
        }
    }
    picked
}
/// JLPT mini/diagnostic: whole-mondai items (an N4 文法 item holds 13 questions) rarely fit a
/// mondai's share, so `fill_short` can leave a whole block empty. Each block is topped up with the
/// unused items whose question total comes closest to the block's share (ties: fewer questions),
/// and a block the pool can serve never stays empty.
#[allow(clippy::type_complexity)]
fn jlpt_top_up<'a>(
    blocks: &[&jlpt_bp::Block],
    pool: &[&'a Item],
    divisor: usize,
    mut short: Vec<(&'static Part, Vec<&'a Item>)>,
    seen: &Seen,
) -> Vec<(&'static Part, Vec<&'a Item>)> {
    for b in blocks {
        let in_block = |p: &Part| b.parts.iter().any(|x| std::ptr::eq(x, p));
        let share = (b.parts.iter().map(|p| p.count).sum::<usize>() + divisor / 2) / divisor;
        let got: usize = short
            .iter()
            .filter(|(p, _)| in_block(p))
            .flat_map(|(_, sel)| sel)
            .map(|x| x.questions.len())
            .sum();
        let used: std::collections::HashSet<&str> = short
            .iter()
            .flat_map(|(_, sel)| sel.iter().map(|x| x.id.as_str()))
            .collect();
        let mut free: Vec<(&'static Part, &'a Item)> = pool
            .iter()
            .filter(|x| !used.contains(x.id.as_str()) && !x.questions.is_empty())
            .filter_map(|x| b.parts.iter().find(|p| p.fits(x)).map(|p| (p, *x)))
            .collect();
        let share = share.max(1);
        if got >= share || free.is_empty() {
            continue;
        }
        free.shuffle(&mut rand::rng());
        free.sort_by_key(|(_, x)| seen.contains(&x.id));
        let gap = share - got;
        let cap = gap
            + free
                .iter()
                .map(|(_, x)| x.questions.len())
                .max()
                .unwrap_or(0);
        let mut paths: Vec<Option<Vec<usize>>> = vec![None; cap + 1];
        paths[0] = Some(vec![]);
        for (idx, (_, x)) in free.iter().enumerate() {
            let n = x.questions.len();
            for sum in (n..=cap).rev() {
                if paths[sum].is_none()
                    && let Some(p) = &paths[sum - n]
                {
                    let mut next = p.clone();
                    next.push(idx);
                    paths[sum] = Some(next);
                }
            }
        }
        let Some(best) = (usize::from(got == 0)..=cap)
            .filter(|&n| paths[n].is_some())
            .min_by_key(|&n| (n.abs_diff(gap), n))
        else {
            continue;
        };
        for &idx in paths[best].iter().flatten() {
            let (part, it) = free[idx];
            match short.iter_mut().find(|(p, _)| std::ptr::eq(*p, part)) {
                Some((_, sel)) => sel.push(it),
                None => short.push((part, vec![it])),
            }
        }
    }
    short
}
/// A full JLPT paper of `level` can be assembled from the level's pool; the roadmap schedules
/// JLPT mocks only then.
/// The 듣기 and 읽기 of the target's TOPIK paper (I for 급 1–2, II for 3–6) can be assembled from
/// one mock set; 쓰기 is not needed until it can be graded.
pub(crate) fn topik_full_ready(lib: &crate::content::Library, level: u8) -> bool {
    let two = level >= 3;
    let parts: Vec<&'static Part> = topik_bp::paper(two, false)
        .sections
        .iter()
        .map(|x| &x.part)
        .collect();
    let (pool, groups) = topik_sets(lib, two);
    assemble_paper(&parts, &pool, &groups, &Seen::new()).is_ok()
}
/// Mock items of TOPIK I (`two` false) or II and their sets; practice items carry no `test_id`
/// and never fill a paper.
fn topik_sets(lib: &crate::content::Library, two: bool) -> (Vec<&Item>, Vec<String>) {
    let pool: Vec<&Item> = lib
        .items_in(Exam::Topik, None, None)
        .filter(|it| it.test_id.is_some() && it.topik_level.is_some_and(|n| (n >= 3) == two))
        .collect();
    let groups = lib
        .test_ids(Exam::Topik)
        .into_iter()
        .filter(|g| pool.iter().any(|it| it.test_id.as_deref() == Some(g)))
        .collect();
    (pool, groups)
}
/// TOPIK full papers follow `ko::blueprint` section by section from one mock set, the set with
/// the most unseen questions first. Paper II leaves 쓰기 out until it can be graded (K5).
fn build_topik<'a>(
    s: &'a AppState,
    i: &Start,
    target: u8,
    seen: &Seen,
) -> Result<Built<'a>, ApiError> {
    let ibt = match i.format.as_deref() {
        None | Some("pbt") => false,
        Some("ibt") => true,
        _ => return Err(ApiError::bad_request("format phải là pbt hoặc ibt")),
    };
    let two = match i.paper.as_deref().unwrap_or(crate::ko::paper(target)) {
        "I" => false,
        "II" => true,
        _ => return Err(ApiError::bad_request("paper phải là I hoặc II")),
    };
    let paper = topik_bp::paper(two, ibt);
    let name = paper.paper;
    let sections: Vec<&'static topik_bp::Section> = paper
        .sections
        .iter()
        .filter(|x| !x.part.task && (i.skill == Skill::General || x.part.skill == i.skill))
        .collect();
    let parts: Vec<&'static Part> = sections.iter().map(|x| &x.part).collect();
    let (pool, mut groups) = topik_sets(&s.library, two);
    match &i.test_id {
        Some(t) if groups.contains(t) => groups = vec![t.clone()],
        Some(_) => {
            return Err(ApiError::bad_request(format!(
                "Không có bộ đề TOPIK {name} với test_id này"
            )));
        }
        None => {
            groups.shuffle(&mut rand::rng());
            groups.sort_by_cached_key(|g| {
                let of: Vec<&Item> = pool
                    .iter()
                    .copied()
                    .filter(|it| it.test_id.as_deref() == Some(g))
                    .collect();
                std::cmp::Reverse(fresh_questions(&of, seen))
            });
        }
    }
    let chosen = assemble_paper(&parts, &pool, &groups, seen).map_err(|why| {
        conflict(format!(
            "Chưa ghép đủ đề TOPIK {name} ({why}). Chọn mini hoặc bổ sung bộ đề rồi validate."
        ))
    })?;
    let rank = |it: &Item| {
        s.library
            .items
            .iter()
            .position(|x| std::ptr::eq(x, it))
            .unwrap_or(usize::MAX)
    };
    let (mut items, mut layout) = (vec![], vec![]);
    for x in &sections {
        if let Some((_, sel)) = chosen.iter().find(|(p, _)| std::ptr::eq(*p, &x.part)) {
            // Points are positional, so items keep their authored order inside a section.
            let mut sel = sel.clone();
            sel.sort_by_key(|it| rank(it));
            let ids: Vec<String> = sel.iter().map(|it| it.id.clone()).collect();
            let mut v = part_json(&x.part, &ids, false);
            v["points"] = json!(x.points);
            if x.part.skill == Skill::Listening {
                v["plays"] = json!(x.plays);
            }
            layout.push(v);
            items.extend(sel);
        }
    }
    let drafts = items
        .iter()
        .filter(|it| it.status.as_deref() != Some("reviewed"))
        .count();
    let test_id = items.first().and_then(|it| it.test_id.clone());
    let duration = sections
        .iter()
        .map(|x| x.part.skill)
        .collect::<HashSet<_>>()
        .into_iter()
        .map(|sk| i64::from(paper.minutes(sk)) * 60)
        .sum();
    let mut v = json!({"kind":"topik","paper":name,"format":paper.format,"test_id":test_id,"parts":layout,
        "max_score":paper.max_score,"plays":paper.plays,"unreviewed_items":drafts});
    if two {
        // 쓰기 has no tasks or grader yet: the sitting is 듣기 then 읽기, writing shows as ungraded.
        v["writing"] = json!({"status":"pending","minutes":paper.writing_min,
            "note_vi":"Phần Viết (câu 51–54) chưa có trong đề thi thử nên chưa chấm; tổng chỉ gồm Nghe + Đọc."});
    }
    Ok(Built {
        items,
        tasks: vec![],
        paper: Some(v),
        duration,
    })
}
pub(crate) fn jlpt_full_ready(lib: &crate::content::Library, level: u8) -> bool {
    let paper = jlpt_bp::paper(level);
    if !paper.checked() {
        return false;
    }
    let parts: Vec<&'static Part> = paper.blocks.iter().flat_map(|b| b.parts.iter()).collect();
    let pool: Vec<&Item> = lib
        .items_in(Exam::Jlpt, None, None)
        .filter(|it| it.jlpt_level == Some(paper.level) && !it.id.starts_with("extensive-"))
        .collect();
    fill_parts(&parts, pool, &Seen::new()).is_ok()
}
/// JLPT full papers follow `ja::blueprint` mondai by mondai for the blocks of the chosen skill:
/// from one authored `test_id` set when asked, otherwise from the level's whole pool (mock sets
/// and practice banks), so repeated mocks vary.
fn build_jlpt<'a>(
    s: &'a AppState,
    i: &Start,
    level: u8,
    seen: &Seen,
) -> Result<Built<'a>, ApiError> {
    let paper = jlpt_bp::paper(level);
    let level = paper.level;
    if !paper.checked() {
        return Err(conflict(format!(
            "Cấu trúc đề JLPT N{level} chưa được đối chiếu số câu từng mondai nên chưa có đề full; hiện có N5–N2."
        )));
    }
    let blocks: Vec<&jlpt_bp::Block> = paper.blocks_for(i.skill).collect();
    let parts: Vec<&'static Part> = blocks.iter().flat_map(|b| b.parts.iter()).collect();
    let pool: Vec<&Item> = s
        .library
        .items_in(Exam::Jlpt, None, None)
        .filter(|it| it.jlpt_level == Some(level) && !it.id.starts_with("extensive-"))
        .collect();
    // Mini and diagnostic keep every mondai in proportion at a third / a fifth of the questions.
    let divisor = match i.mode.as_str() {
        "mini" => 3,
        "diagnostic" => 5,
        _ => 1,
    };
    let chosen = if divisor > 1 {
        let short = fill_short(&parts, &pool, divisor, seen);
        let short = jlpt_top_up(&blocks, &pool, divisor, short, seen);
        if short.is_empty() {
            Err("kho câu của cấp này không ghép được mondai nào".to_string())
        } else {
            Ok(short)
        }
    } else {
        match &i.test_id {
            Some(t) => {
                if !pool.iter().any(|it| it.test_id.as_ref() == Some(t)) {
                    return Err(ApiError::bad_request(format!(
                        "Không có bộ đề JLPT N{level} với test_id này"
                    )));
                }
                assemble_paper(&parts, &pool, std::slice::from_ref(t), seen)
            }
            None => fill_parts(&parts, pool.clone(), seen)
                .map_err(|(_, m)| format!("kho câu N{level}: {m}")),
        }
    }
    .map_err(|why| {
        conflict(format!(
            "Chưa ghép đủ đề {} JLPT N{level} ({why}). Chọn bộ đề khác hoặc bổ sung câu hỏi rồi validate.",
            i.mode
        ))
    })?;
    // Library (file) order inside a mondai, as authored; the pool still mixes sets.
    let rank = |it: &Item| {
        s.library
            .items
            .iter()
            .position(|x| std::ptr::eq(x, it))
            .unwrap_or(usize::MAX)
    };
    let (mut items, mut layout) = (vec![], vec![]);
    for b in &blocks {
        for part in b.parts {
            if let Some((_, sel)) = chosen.iter().find(|(p, _)| std::ptr::eq(*p, part)) {
                let mut sel = sel.clone();
                sel.sort_by_key(|x| rank(x));
                let ids: Vec<String> = sel.iter().map(|x| x.id.clone()).collect();
                let mut v = part_json(part, &ids, false);
                v["block"] = json!(b.code);
                v["count"] = json!(sel.iter().map(|x| x.questions.len()).sum::<usize>());
                layout.push(v);
                items.extend(sel);
            }
        }
    }
    let drafts = items
        .iter()
        .filter(|it| it.status.as_deref() != Some("reviewed"))
        .count();
    let block_rows: Vec<Value> = blocks
        .iter()
        .map(|b| json!({"code":b.code,"label":b.label,"skill":b.skill,"minutes":b.minutes}))
        .collect();
    let sections: Vec<Value> = paper
        .sections
        .iter()
        .filter(|sc| i.skill == Skill::General || sc.skill == i.skill)
        .map(|sc| json!({"code":sc.code,"label":sc.label,"skill":sc.skill,"max":sc.max,"min":sc.min}))
        .collect();
    let full: i64 = blocks.iter().map(|b| i64::from(b.minutes) * 60).sum();
    let duration = if divisor > 1 {
        (full / divisor as i64).max(600)
    } else {
        full
    };
    Ok(Built {
        items,
        tasks: vec![],
        paper: Some(
            json!({"jlpt_level":level,"kind":"jlpt","test_id":i.test_id,"blocks":block_rows,"parts":layout,
            "sections":sections,"max_score":paper.max_score,"pass_score":paper.pass_score,"play_once":true,"unreviewed_items":drafts}),
        ),
        duration,
    })
}
/// Items in a test the learner is still sitting. Practice, study, dictation and the error
/// notebook would otherwise reveal their transcripts and answers mid-test.
pub fn locked_items(
    c: &rusqlite::Connection,
    u: i64,
) -> Result<std::collections::HashSet<String>, ApiError> {
    // Essay/speaking tasks of a running HSK mock are locked too: their samples stay hidden.
    let mut stmt = c.prepare_cached("SELECT items_json,tasks_json FROM attempts WHERE user_id=?1 AND kind IN ('mock_mini','mock_full','diagnostic') AND score_json IS NULL AND deadline>unixepoch('now')")?;
    let mut locked = std::collections::HashSet::new();
    for row in stmt.query_map([u], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })? {
        let (items, tasks) = row?;
        locked.extend(serde_json::from_str::<Vec<String>>(&items)?);
        locked.extend(serde_json::from_str::<Vec<String>>(&tasks)?);
    }
    Ok(locked)
}
/// An essay or speaking answer may join attempt `attempt_id` only while that attempt is
/// running, the task belongs to it, its skill window is open and it has no answer yet.
pub fn task_slot(
    c: &rusqlite::Connection,
    u: i64,
    attempt_id: i64,
    task_id: &str,
    skill: Skill,
) -> Result<(), ApiError> {
    let r = record(c, u, attempt_id)?;
    let now = chrono::Utc::now().timestamp();
    if r.score.is_some() || now >= r.deadline {
        return Err(conflict("Bài thi đã hết giờ hoặc đã nộp".into()));
    }
    if !r.tasks.iter().any(|t| t == task_id) {
        return Err(ApiError::bad_request("Đề viết/nói không thuộc bài thi"));
    }
    let (start, end) = section_window(&r, skill);
    if now < start || now >= end {
        return Err(conflict(format!(
            "Phần {} đang khóa hoặc đã hết giờ",
            crate::reports::skill_vi(skill.as_str())
        )));
    }
    if c.query_row_cached(
        "SELECT 1 FROM submissions WHERE attempt_id=?1 AND task_id=?2 AND user_id=?3",
        params![attempt_id, task_id, u],
        |_| Ok(()),
    )
    .optional()?
    .is_some()
    {
        return Err(conflict("Câu này đã nộp trong bài thi".into()));
    }
    Ok(())
}
pub fn ensure_unlocked(c: &rusqlite::Connection, u: i64, item_id: &str) -> Result<(), ApiError> {
    if locked_items(c, u)?.contains(item_id) {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Bài này đang nằm trong đề thi chưa nộp; nộp đề trước rồi luyện lại.".into(),
        ));
    }
    Ok(())
}
struct Record {
    ids: Vec<String>,
    score: Option<Value>,
    deadline: i64,
    draft: Answers,
    exam: Exam,
    skill: Skill,
    kind: String,
    duration: i64,
    tasks: Vec<String>,
    paper: Option<Value>,
}
impl Record {
    fn hsk_level(&self) -> u8 {
        self.paper
            .as_ref()
            .and_then(|p| p["hsk_level"].as_u64())
            .map_or(1, |l| l.clamp(1, 9) as u8)
    }
    /// Skill windows of a combined full mock in sitting order, with their lengths.
    fn segments(&self) -> Vec<(Skill, i64)> {
        match self.exam {
            Exam::Toeic => {
                let listening = self
                    .paper
                    .as_ref()
                    .filter(|paper| paper["kind"] == "toeic_source")
                    .and_then(|paper| paper["listening_sec"].as_i64())
                    .unwrap_or(2700);
                vec![
                    (Skill::Listening, listening),
                    (Skill::Reading, self.duration - listening),
                ]
            }
            Exam::Ielts => vec![
                (Skill::Listening, 2400),
                (Skill::Reading, self.duration - 2400),
            ],
            Exam::Hsk => {
                let p = blueprint::paper(self.hsk_level());
                p.skills()
                    .into_iter()
                    .map(|s| (s, i64::from(p.minutes(s)) * 60))
                    .collect()
            }
            // Reading-side blocks (文字・語彙, 文法・読解) come first, then 聴解.
            Exam::Jlpt => {
                let p = jlpt_bp::paper(self.jlpt_level());
                [Skill::Reading, Skill::Listening]
                    .into_iter()
                    .map(|s| (s, i64::from(p.minutes(s)) * 60))
                    .filter(|(_, len)| *len > 0)
                    .collect()
            }
            // 듣기 (I: 40 minutes on paper, 30 on computer; II: 60, 35), then 읽기; II 쓰기 is
            // not sat yet.
            Exam::Topik => {
                let listening =
                    i64::from(topik_bp::paper(self.topik_two(), self.ibt()).listening_min) * 60;
                vec![
                    (Skill::Listening, listening),
                    (Skill::Reading, self.duration - listening),
                ]
            }
        }
    }
    fn ibt(&self) -> bool {
        self.paper.as_ref().is_some_and(|p| p["format"] == "ibt")
    }
    fn topik_two(&self) -> bool {
        self.paper.as_ref().is_some_and(|p| p["paper"] == "II")
    }
    fn jlpt_level(&self) -> u8 {
        self.paper
            .as_ref()
            .and_then(|p| p["jlpt_level"].as_u64())
            .map_or(5, |l| l.clamp(1, 5) as u8)
    }
}
/// Timed blocks of a JLPT full mock with their windows, sat back to back from the start.
fn jlpt_windows(r: &Record) -> Vec<(&'static jlpt_bp::Block, i64, i64)> {
    let mut at = r.deadline - r.duration;
    jlpt_bp::paper(r.jlpt_level())
        .blocks_for(r.skill)
        .map(|b| {
            let start = at;
            at += i64::from(b.minutes) * 60;
            (b, start, at)
        })
        .collect()
}
/// Window in which an item may be answered (and its audio claimed). A JLPT full mock opens one
/// block at a time, so 文字・語彙 and 文法・読解 lock each other although both are reading.
fn item_window(r: &Record, it: &Item) -> (i64, i64) {
    if r.exam == Exam::Jlpt && r.kind == "mock_full" {
        let code = jlpt_bp::paper(r.jlpt_level())
            .block_of(&it.section)
            .map(|b| b.code);
        if let Some((_, start, end)) = jlpt_windows(r)
            .into_iter()
            .find(|(b, ..)| Some(b.code) == code)
        {
            return (start, end);
        }
    }
    section_window(r, it.skill)
}
// Combined full mocks have fixed consecutive windows (listening, reading, then HSK writing).
// Derive windows from persisted timestamps so reloads cannot reset any clock.
fn section_window(r: &Record, skill: Skill) -> (i64, i64) {
    let start = r.deadline - r.duration;
    if r.kind != "mock_full" || r.skill != Skill::General {
        return (start, r.deadline);
    }
    let mut at = start;
    for (s, len) in r.segments() {
        if s == skill {
            return (at, at + len);
        }
        at += len;
    }
    (start, r.deadline)
}
fn active_answers(
    s: &AppState,
    r: &Record,
    input: &Answers,
    now: i64,
) -> Result<Answers, ApiError> {
    validate(s, r, input)?;
    let mut result = r.draft.clone();
    for id in &r.ids {
        let item = s.library.item(id).ok_or_else(ApiError::not_found)?;
        let (start, end) = item_window(r, item);
        if now >= start
            && now < end
            && let Some(answers) = input.get(id)
        {
            result.insert(id.clone(), answers.clone());
        }
        // Keep the saved snapshot for locked sections. Late/out-of-order network
        // requests must not overwrite answers after their section deadline.
    }
    Ok(result)
}
fn record(c: &rusqlite::Connection, u: i64, id: i64) -> Result<Record, ApiError> {
    type AttemptRecord = (
        String,
        Option<String>,
        i64,
        String,
        String,
        String,
        String,
        i64,
        String,
        Option<String>,
    );
    let row:Option<AttemptRecord>=c.query_row_cached("SELECT items_json,score_json,deadline,draft_json,exam,skill,kind,duration_sec,tasks_json,paper_json FROM attempts WHERE id=?1 AND user_id=?2 AND kind IN ('mock_mini','mock_full','diagnostic')",params![id,u],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?,r.get(9)?))).optional()?;
    let (ids, score, deadline, draft, exam, skill, kind, duration, tasks, paper) =
        row.ok_or_else(ApiError::not_found)?;
    Ok(Record {
        ids: serde_json::from_str(&ids)?,
        score: score.map(|v| serde_json::from_str(&v)).transpose()?,
        deadline,
        draft: serde_json::from_str(&draft)?,
        exam: Exam::parse(&exam).ok_or_else(|| ApiError::internal("exam"))?,
        skill: Skill::parse(&skill).ok_or_else(|| ApiError::internal("skill"))?,
        kind,
        duration,
        tasks: serde_json::from_str(&tasks)?,
        paper: paper.map(|v| serde_json::from_str(&v)).transpose()?,
    })
}
fn validate(s: &AppState, r: &Record, input: &Answers) -> Result<(), ApiError> {
    for (item_id, answers) in input {
        if !r.ids.contains(item_id) {
            return Err(ApiError::bad_request("Item không thuộc bài thi"));
        }
        let it = s.library.item(item_id).ok_or_else(ApiError::not_found)?;
        if answers
            .iter()
            .any(|(id, a)| a.len() > 1000 || !it.questions.iter().any(|q| &q.id == id))
        {
            return Err(ApiError::bad_request("Câu trả lời không hợp lệ"));
        }
    }
    Ok(())
}
fn view(s: &AppState, u: i64, id: i64) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let mut r = record(&tx, u, id)?;
    if r.score.is_none() && chrono::Utc::now().timestamp() >= r.deadline {
        let result = finish(s, &tx, u, id, &r, &r.draft, &Times::new(), true)?;
        r.score = Some(result)
    }
    let claimed = {
        let mut st = tx.prepare_cached("SELECT item_id FROM audio_claims WHERE attempt_id=?1")?;
        st.query_map([id], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?
    };
    let skills: Vec<Skill> = if r.exam == Exam::Hsk {
        // HSK windows follow what the attempt holds (writing, HSKK speaking), in paper order.
        let held: Vec<Skill> = r
            .ids
            .iter()
            .filter_map(|id| s.library.item(id).map(|it| it.skill))
            .chain(
                r.tasks
                    .iter()
                    .filter_map(|id| s.library.task(id).map(|t| t.skill)),
            )
            .collect();
        [
            Skill::Listening,
            Skill::Reading,
            Skill::Writing,
            Skill::Speaking,
        ]
        .into_iter()
        .filter(|sk| held.contains(sk))
        .collect()
    } else {
        [Skill::Listening, Skill::Reading]
            .into_iter()
            .filter(|skill| r.skill == Skill::General || r.skill == *skill)
            .collect()
    };
    let windows: Vec<_> = if r.exam == Exam::Jlpt && r.kind == "mock_full" {
        // One window per timed block; two reading blocks share `skill`, so key on `block`.
        jlpt_windows(&r)
            .into_iter()
            .map(|(b, start, end)| json!({"skill":b.skill,"block":b.code,"label":b.label,"starts_at":start,"deadline":end}))
            .collect()
    } else {
        skills
            .into_iter()
            .map(|skill| {
                let (start, end) = section_window(&r, skill);
                json!({"skill":skill,"starts_at":start,"deadline":end})
            })
            .collect()
    };
    let mut result = json!({"attempt_id":id,"exam":r.exam,"skill":r.skill,"mode":r.kind,"deadline":r.deadline,"server_now":chrono::Utc::now().timestamp(),"duration_sec":r.duration,"section_windows":windows,"answers":r.draft,"audio_claimed":claimed,"items":r.ids.iter().filter_map(|id|s.library.item(id)).map(|it|public_item(it,r.score.is_some())).collect::<Vec<_>>(),"result":r.score});
    if matches!(r.exam, Exam::Toeic | Exam::Ielts)
        && let Some(paper) = &r.paper
    {
        result["paper"] = paper.clone();
    }
    if r.exam == Exam::Hsk {
        let submitted: HashMap<String, i64> = {
            let mut st = tx.prepare_cached(
                "SELECT task_id,id FROM submissions WHERE attempt_id=?1 AND user_id=?2",
            )?;
            st.query_map(params![id, u], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?
        };
        result["hsk_level"] = json!(r.hsk_level());
        result["paper"] = r.paper.clone().unwrap_or(Value::Null);
        result["tasks"] = json!(
            r.tasks
                .iter()
                .filter_map(|t| s.library.task(t))
                .map(|t| {
                    let mut v = content::task_public(t);
                    v["submission_id"] = json!(submitted.get(&t.id));
                    v
                })
                .collect::<Vec<_>>()
        );
    }
    if r.exam == Exam::Jlpt {
        let paper = jlpt_bp::paper(r.jlpt_level());
        result["jlpt_level"] = json!(r.jlpt_level());
        result["paper"] = r.paper.clone().unwrap_or(Value::Null);
        // JLPT listening is heard once (the audio endpoint grants one claim per item).
        if let Some(items) = result["items"].as_array_mut() {
            for v in items {
                let section = v["section"].as_str().unwrap_or_default();
                v["block"] = json!(paper.block_of(section).map(|b| b.code));
                v["play_once"] = json!(v["skill"] == json!("listening"));
            }
        }
    }
    if r.exam == Exam::Topik
        && let Some(paper) = &r.paper
    {
        result["paper"] = paper.clone();
        // One claim per item as elsewhere; the client plays what it gets `plays` times.
        if let Some(items) = result["items"].as_array_mut() {
            for v in items {
                v["play_once"] = json!(v["skill"] == json!("listening"));
            }
        }
    }
    tx.commit()?;
    Ok(Json(result))
}
async fn get_test(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    view(&s, u, id)
}
async fn draft(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<Input>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let r = record(&tx, u, id)?;
    if r.score.is_some() || chrono::Utc::now().timestamp() >= r.deadline {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Bài thi đã hết giờ hoặc đã nộp".into(),
        ));
    }
    let answers = active_answers(&s, &r, &i.answers, chrono::Utc::now().timestamp())?;
    tx.execute_cached(
        "UPDATE attempts SET draft_json=?1 WHERE id=?2 AND user_id=?3",
        params![json!(answers).to_string(), id, u],
    )?;
    tx.commit()?;
    Ok(Json(
        json!({"saved":true,"deadline":r.deadline,"answers":answers}),
    ))
}
#[derive(Deserialize)]
struct Audio {
    item_id: String,
}
async fn audio(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<Audio>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let r = record(&tx, u, id)?;
    if r.score.is_some() || chrono::Utc::now().timestamp() >= r.deadline {
        return Err(ApiError(StatusCode::CONFLICT, "Bài thi đã kết thúc".into()));
    }
    if !r.ids.contains(&i.item_id) {
        return Err(ApiError::not_found());
    }
    let it = s.library.item(&i.item_id).ok_or_else(ApiError::not_found)?;
    if it.skill != Skill::Listening {
        return Err(ApiError::bad_request("Item không có audio"));
    }
    let (start, end) = item_window(&r, it);
    let now = chrono::Utc::now().timestamp();
    if now < start || now >= end {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Phần Nghe đang khóa hoặc đã hết giờ".into(),
        ));
    }
    let claim_item_id = if it.source_full_listening_sec.is_some() {
        r.ids
            .iter()
            .find(|item_id| {
                s.library.item(item_id).is_some_and(|candidate| {
                    candidate.source_full_listening_sec.is_some()
                        && candidate.audio_file == it.audio_file
                })
            })
            .ok_or_else(ApiError::not_found)?
    } else {
        &i.item_id
    };
    if tx.execute_cached(
        "INSERT OR IGNORE INTO audio_claims(attempt_id,item_id) VALUES(?1,?2)",
        params![id, claim_item_id],
    )? == 0
    {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Audio đã được cấp một lần cho bài này".into(),
        ));
    }
    tx.commit()?;
    let script = if it.collected_toeic() || it.collected_ielts() {
        &[][..]
    } else {
        it.audio_script.as_slice()
    };
    Ok(Json(
        json!({"audio_file":it.audio_file,"audio_script":script,"questions":if it.options_audio_only{content::item_public(it)["questions"].clone()}else{json!([])},"note_vi":"Audio cấp một lần trong mỗi bài thi."}),
    ))
}
async fn submit(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<Input>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let r = record(&tx, u, id)?;
    if let Some(score) = r.score {
        return Ok(Json(score));
    }
    let expired = chrono::Utc::now().timestamp() >= r.deadline;
    let answers = if expired {
        r.draft.clone()
    } else {
        active_answers(&s, &r, &i.answers, chrono::Utc::now().timestamp())?
    };
    let mut result = finish(&s, &tx, u, id, &r, &answers, &i.times, expired)?;
    if crate::remediation::rate_attempt(&tx, u, id, &i.confidence, &mut result)? {
        tx.execute_cached(
            "UPDATE attempts SET score_json=?1 WHERE id=?2 AND user_id=?3",
            params![result.to_string(), id, u],
        )?;
    }
    tx.commit()?;
    Ok(Json(result))
}
/// Grades the attempt, then adds what every exam reports the same way: pace per part and how
/// much of the paper was new to the learner.
#[allow(clippy::too_many_arguments)]
fn finish(
    s: &AppState,
    c: &rusqlite::Connection,
    u: i64,
    id: i64,
    r: &Record,
    answers: &Answers,
    times: &Times,
    expired: bool,
) -> Result<Value, ApiError> {
    let per_question = question_ms(s, r, times);
    let mut result = grade(s, c, u, id, r, answers, expired, &per_question)?;
    result["pacing"] = crate::metrics::pacing(&s.library, r.exam, &per_question);
    let new_share: Option<f64> = c.query_row_cached(
        "SELECT new_share FROM attempts WHERE id=?1 AND user_id=?2",
        params![id, u],
        |r| r.get(0),
    )?;
    if let Some(share) = new_share {
        let low = share < crate::ability::MIN_NEW_SHARE;
        result["novelty"] = json!({"new_share":share,"low":low,"note_vi":low.then_some("Điểm có thể cao hơn thực tế: dưới 70% câu trong đề là câu bạn chưa gặp. Bài này không dùng để hiệu chỉnh điểm dự đoán.")});
    }
    c.execute_cached(
        "UPDATE attempts SET score_json=?1 WHERE id=?2 AND user_id=?3",
        params![result.to_string(), id, u],
    )?;
    Ok(result)
}
/// Measured milliseconds per question of each item the client timed; the items together never
/// claim more than the sitting lasted on the server clock.
fn question_ms<'a>(s: &'a AppState, r: &Record, times: &Times) -> HashMap<&'a str, (i64, usize)> {
    let sat = elapsed_sec(r);
    let timed: Vec<(&Item, f64)> = r
        .ids
        .iter()
        .filter_map(|id| s.library.item(id))
        .filter_map(|it| {
            let ms = *times.get(&it.id)?;
            Some((it, ms as f64))
        })
        .collect();
    let claimed: f64 = timed.iter().map(|x| x.1).sum();
    let scale = if claimed > sat as f64 * 1000.0 {
        sat as f64 * 1000.0 / claimed
    } else {
        1.0
    };
    timed
        .into_iter()
        .filter_map(|(it, ms)| {
            let n = it.questions.len();
            let each = crate::metrics::answer_ms(Some((ms * scale) as u64), sat, n)?;
            Some((it.id.as_str(), (each, n)))
        })
        .collect()
}
#[allow(clippy::too_many_arguments)]
fn grade(
    s: &AppState,
    c: &rusqlite::Connection,
    u: i64,
    id: i64,
    r: &Record,
    answers: &Answers,
    expired: bool,
    per_question: &HashMap<&str, (i64, usize)>,
) -> Result<Value, ApiError> {
    let mut correct = 0;
    let mut total = 0;
    let mut raw: HashMap<Skill, (usize, usize)> = HashMap::new();
    let mut per_item: HashMap<&str, usize> = HashMap::new();
    let mut feedback = vec![];
    // Elo replayed in memory: one read and one write per tag instead of two statements per
    // question; the sequence of updates, and so the stored values, are unchanged.
    let mut mastery: Vec<(Exam, &str, String, f64, i64, i64)> = Vec::new();
    // Answers of items the client did not time get the sitting's mean time per question.
    let questions: usize = r
        .ids
        .iter()
        .filter_map(|id| s.library.item(id))
        .map(|it| it.questions.len())
        .sum();
    let sat = chrono::Utc::now().timestamp().min(r.deadline) - (r.deadline - r.duration);
    let mean_ms = crate::metrics::answer_ms(None, sat, questions);
    for item_id in &r.ids {
        let it = s.library.item(item_id).ok_or_else(ApiError::not_found)?;
        let time_ms = per_question.get(it.id.as_str()).map(|x| x.0).or(mean_ms);
        let mut used_choices = vec![std::collections::HashSet::new(); it.unordered_answers.len()];
        // HSK Elo is kept per level (`tag@hN`, CHINESE_PLAN.md §1.2 Đợt 2B); answers keep the plain tag.
        for q in &it.questions {
            let tag = content::mastery_tag(it, &q.skill_tag);
            let response = answers
                .get(item_id)
                .and_then(|a| a.get(&q.id))
                .map(String::as_str)
                .unwrap_or("");
            let mut ok = q.is_correct(response);
            if ok
                && let Some(group) = it
                    .unordered_answers
                    .iter()
                    .position(|ids| ids.contains(&q.id))
            {
                ok = used_choices[group].insert(content::normalize_answer(response));
            }
            total += 1;
            correct += usize::from(ok);
            let counts = raw.entry(it.skill).or_default();
            counts.0 += usize::from(ok);
            counts.1 += 1;
            *per_item.entry(it.id.as_str()).or_default() += usize::from(ok);
            c.prepare_cached("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,time_ms) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)")?.execute(params![id,u,it.id,q.id,it.exam.as_str(),it.section,q.skill_tag,it.level,response,ok,time_ms])?;
            if !ok {
                c.prepare_cached("INSERT INTO error_log(user_id,item_id,question_id,last_response,due_at) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(user_id,item_id,question_id) DO UPDATE SET last_response=excluded.last_response,due_at=excluded.due_at,stage=0,resolved=0,wrong_count=wrong_count+1")?.execute(params![u,it.id,q.id,response,db::after_days(1)])?;
            }
            let slot = match mastery
                .iter()
                .position(|m| m.0 == it.exam && m.1 == it.section && m.2 == tag)
            {
                Some(i) => i,
                None => {
                    let rating:f64=c.prepare_cached("SELECT rating FROM mastery WHERE user_id=?1 AND exam=?2 AND section=?3 AND skill_tag=?4")?.query_row(params![u,it.exam.as_str(),it.section,tag],|r|r.get(0)).optional()?.unwrap_or(2.5);
                    mastery.push((it.exam, it.section.as_str(), tag, rating, 0, 0));
                    mastery.len() - 1
                }
            };
            let m = &mut mastery[slot];
            let expected = 1.0 / (1.0 + (f64::from(it.level) - m.3).exp());
            m.3 = (m.3 + 0.4 * (f64::from(ok) - expected)).clamp(0.0, 5.0);
            m.4 += 1;
            m.5 += i64::from(ok);
            feedback.push(json!({"item_id":it.id,"id":q.id,"response":response,"correct":ok,"answer":q.answer_display(),"evidence":q.evidence,"explanation_vi":q.explanation_vi,"trap_vi":q.trap_vi,"skill_tag":q.skill_tag}));
        }
    }
    for (exam, section, tag, rating, n, ok) in &mastery {
        c.prepare_cached("INSERT INTO mastery(user_id,exam,section,skill_tag,rating,n,correct) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(user_id,exam,section,skill_tag) DO UPDATE SET rating=excluded.rating,n=n+excluded.n,correct=mastery.correct+excluded.correct")?.execute(params![u,exam.as_str(),section,tag,rating,n,ok])?;
    }
    if r.exam == Exam::Hsk {
        return finish_hsk(s, c, u, id, r, answers, expired, raw, per_item, feedback);
    }
    if r.exam == Exam::Jlpt {
        return finish_jlpt(s, c, u, id, r, answers, expired, raw, per_item, feedback);
    }
    if r.exam == Exam::Topik && r.paper.is_some() {
        return finish_topik(s, c, u, id, r, answers, expired, raw, feedback);
    }
    let mut scores = serde_json::Map::new();
    for (skill, (correct, total)) in &raw {
        scores.insert(skill.as_str().into(),json!({"correct":correct,"total":total,"score":scoring::estimate(r.exam,*skill,*correct,*total)}));
    }
    // The practice note ("bài luyện ngắn") would misdescribe a timed mock; each exam gets its own.
    let score = if r.skill != Skill::General {
        let mut score = json!(scoring::estimate(r.exam, r.skill, correct, total));
        score["note_vi"] = json!(match r.exam {
            Exam::Toeic =>
                "Quy đổi ước tính theo tỉ lệ câu đúng (5–495); ETS quy đổi riêng từng đề nên đây không phải điểm chính thức.",
            Exam::Topik =>
                "Điểm phần ước tính 0–100 theo tỉ lệ câu đúng (thang PBT); không phải điểm TOPIK chính thức.",
            _ =>
                "Band ước tính theo bảng quy đổi số câu đúng /40; không phải điểm IELTS chính thức.",
        });
        score
    } else {
        json!({"value":match r.exam {Exam::Toeic | Exam::Hsk | Exam::Topik => Some(scores.values().filter_map(|v|v["score"]["value"].as_f64()).sum::<f64>()), Exam::Ielts | Exam::Jlpt => None},"estimated":true,"note_vi":match r.exam {Exam::Toeic => "Tổng = Nghe + Đọc quy đổi ước tính (10–990).", Exam::Topik => "Tổng = Nghe + Đọc thang PBT ước tính (0–200).", _ => "IELTS không cộng điểm Nghe + Đọc; overall chỉ có khi đủ bốn kỹ năng."}})
    };
    let elapsed = elapsed_sec(r);
    let result = json!({"attempt_id":id,"exam":r.exam,"skill":r.skill,"mode":r.kind,"correct":correct,"total":total,"score":score,"scores":scores,"feedback":feedback,"expired":expired,"elapsed_sec":elapsed,"note_vi":"Điểm ước tính từ bộ tự biên soạn; không phải điểm thi chính thức."});
    c.execute_cached("UPDATE attempts SET finished_at=datetime('now'),total=?1,correct=?2,score_json=?3,draft_json=?4 WHERE id=?5 AND user_id=?6",params![total as i64,correct as i64,result.to_string(),json!(answers).to_string(),id,u])?;
    if r.kind == "diagnostic" {
        for (skill, (correct, total)) in raw {
            let value = scoring::estimate(r.exam, skill, correct, total).value;
            set_estimate(c, u, r.exam, skill, value)?;
        }
        crate::production::update_diagnostic(c, u)?;
    }
    c.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),elapsed])?;
    Ok(result)
}
fn elapsed_sec(r: &Record) -> i64 {
    (chrono::Utc::now().timestamp() - (r.deadline - r.duration)).clamp(0, r.duration)
}
fn set_estimate(
    c: &rusqlite::Connection,
    u: i64,
    exam: Exam,
    skill: Skill,
    value: f64,
) -> Result<(), ApiError> {
    let sql = match skill {
        Skill::Listening => {
            "UPDATE exam_profiles SET est_listening=?1 WHERE user_id=?2 AND exam=?3"
        }
        Skill::Reading => "UPDATE exam_profiles SET est_reading=?1 WHERE user_id=?2 AND exam=?3",
        Skill::Writing => "UPDATE exam_profiles SET est_writing=?1 WHERE user_id=?2 AND exam=?3",
        Skill::Speaking => "UPDATE exam_profiles SET est_speaking=?1 WHERE user_id=?2 AND exam=?3",
        Skill::General => return Ok(()),
    };
    c.execute_cached(sql, params![value, u, exam.as_str()])?;
    Ok(())
}
/// JLPT scoring (JAPANESE_PLAN.md §3.5): each 得点区分 = its max × share correct, the total
/// passes at the level's pass mark only when every section reaches its 基準点; 参考情報 areas
/// get A/B/C. Sections the attempt did not hold are `missing` and leave pass/fail open.
#[allow(clippy::too_many_arguments)]
fn finish_jlpt(
    s: &AppState,
    c: &rusqlite::Connection,
    u: i64,
    id: i64,
    r: &Record,
    answers: &Answers,
    expired: bool,
    raw: HashMap<Skill, (usize, usize)>,
    per_item: HashMap<&str, usize>,
    feedback: Vec<Value>,
) -> Result<Value, ApiError> {
    let level = r.jlpt_level();
    let paper = jlpt_bp::paper(level);
    let mut sec: HashMap<&str, (usize, usize)> = HashMap::new();
    let mut area: HashMap<&str, (usize, usize)> = HashMap::new();
    let mut drafts = 0;
    for item_id in &r.ids {
        let it = s.library.item(item_id).ok_or_else(ApiError::not_found)?;
        let (k, n) = (
            per_item.get(it.id.as_str()).copied().unwrap_or(0),
            it.questions.len(),
        );
        drafts += usize::from(it.status.as_deref() != Some("reviewed"));
        for (map, code) in [
            (&mut sec, paper.section_of(&it.section).map(|x| x.code)),
            (&mut area, paper.area_of(&it.section).map(|x| x.code)),
        ] {
            if let Some(code) = code {
                let e = map.entry(code).or_default();
                e.0 += k;
                e.1 += n;
            }
        }
    }
    let note = "Ước tính: điểm phần = điểm tối đa × đúng/tổng; JLPT dùng 尺度得点 (thang cân bằng) nên chỉ tham khảo. Mốc đỗ và 基準点 theo JAPANESE_PLAN.md §2.6, chưa đối chiếu lại jlpt.jp (trang bảo trì 23/12/2026).";
    let mut values = vec![];
    let mut rows = vec![];
    let mut missing = vec![];
    let mut max = 0;
    for sc in paper.sections {
        match sec.get(sc.code) {
            Some(&(k, n)) => {
                let v = scoring::jlpt_section(k, n, sc.max);
                values.push(v);
                max += sc.max;
                rows.push(json!({"code":sc.code,"label":sc.label,"skill":sc.skill,"correct":k,"total":n,"value":v,"max":sc.max,"min":sc.min,"below_min":v < f64::from(sc.min)}));
            }
            None => {
                values.push(0.0);
                missing.push(sc.code);
            }
        }
    }
    let t = scoring::jlpt_total(level, &values);
    let failed: Vec<&str> = paper
        .sections
        .iter()
        .zip(&t.below_min)
        .filter(|(sc, below)| **below && !missing.contains(&sc.code))
        .map(|(sc, _)| sc.code)
        .collect();
    let score = json!({"value":t.value,"max":max,"pass":paper.pass_score,"passed":(missing.is_empty()&&r.kind=="mock_full").then_some(t.passed),
        "sections":rows,"failed_sections":failed,"missing":missing,
        "scale":format!("JLPT N{level} tổng 0–{} ({})", paper.max_score, paper.sections.iter().map(|x| format!("{} 0–{}", x.label, x.max)).collect::<Vec<_>>().join(", ")),
        "estimated":true,"note_vi":note});
    let reference: Vec<Value> = paper
        .areas
        .iter()
        .filter_map(|a| {
            area.get(a.code).map(|&(k, n)| {
                json!({"code":a.code,"label":a.label,"correct":k,"total":n,"grade":jlpt_bp::grade(k, n)})
            })
        })
        .collect();
    // Per skill so reports read listening/reading like the other exams; reading sums 言語知識・読解.
    let mut scores = serde_json::Map::new();
    let (mut correct, mut total) = (0, 0);
    for (skill, (k, n)) in &raw {
        correct += k;
        total += n;
        let value: f64 = rows
            .iter()
            .filter(|x| x["skill"] == json!(skill))
            .filter_map(|x| x["value"].as_f64())
            .sum();
        scores.insert(skill.as_str().into(), json!({"correct":k,"total":n,"score":scoring::Score{value,estimated:true,note_vi:note}}));
    }
    let layout: Vec<Value> = r
        .paper
        .as_ref()
        .and_then(|p| p["parts"].as_array())
        .map(|parts| {
            parts
                .iter()
                .map(|p| {
                    let ids: Vec<&str> = p["ids"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
                    let k: usize = ids.iter().map(|i| per_item.get(i).copied().unwrap_or(0)).sum();
                    let n: usize = ids.iter().filter_map(|i| s.library.item(i)).map(|i| i.questions.len()).sum();
                    json!({"block":p["block"],"skill":p["skill"],"no":p["no"],"label_vi":p["label_vi"],"correct":k,"total":n})
                })
                .collect()
        })
        .unwrap_or_default();
    let elapsed = elapsed_sec(r);
    let result = json!({"attempt_id":id,"exam":r.exam,"skill":r.skill,"mode":r.kind,"jlpt_level":level,"correct":correct,"total":total,"score":score,"scores":scores,
        "reference":reference,"parts":layout,"feedback":feedback,"expired":expired,"elapsed_sec":elapsed,"unreviewed_items":drafts,
        "note_vi":if drafts > 0 {"Điểm ước tính từ bộ tự biên soạn; đề có câu do AI soạn chưa được người rà (draft) nên có thể còn lỗi. Không phải điểm thi chính thức."} else {"Điểm ước tính từ bộ tự biên soạn; không phải điểm thi chính thức."}});
    c.execute_cached("UPDATE attempts SET finished_at=datetime('now'),total=?1,correct=?2,score_json=?3,draft_json=?4 WHERE id=?5 AND user_id=?6",params![total as i64,correct as i64,result.to_string(),json!(answers).to_string(),id,u])?;
    if r.kind == "diagnostic" {
        for (skill, (correct, total)) in &raw {
            let value = scoring::estimate(r.exam, *skill, *correct, *total).value;
            set_estimate(c, u, r.exam, *skill, value)?;
        }
        crate::production::update_diagnostic(c, u)?;
    }
    c.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),elapsed])?;
    Ok(result)
}
/// TOPIK I full paper (KOREAN_PLAN.md §2.5–2.6): each part is 0–100 (PBT: points earned, IBT:
/// share correct), the total (PBT /200, IBT /400) decides 1급, 2급 or neither. A sitting without
/// both parts gets no 급. TOPIK II scores 듣기 + 읽기 only until 쓰기 is graded, so it gets no 급.
#[allow(clippy::too_many_arguments)]
fn finish_topik(
    s: &AppState,
    c: &rusqlite::Connection,
    u: i64,
    id: i64,
    r: &Record,
    answers: &Answers,
    expired: bool,
    raw: HashMap<Skill, (usize, usize)>,
    feedback: Vec<Value>,
) -> Result<Value, ApiError> {
    let paper = r.paper.clone().unwrap_or(Value::Null);
    let ibt = r.ibt();
    let right: HashSet<(&str, &str)> = feedback
        .iter()
        .filter(|f| f["correct"] == json!(true))
        .filter_map(|f| Some((f["item_id"].as_str()?, f["id"].as_str()?)))
        .collect();
    // skill -> (points earned, points possible); IBT publishes no points, so a question is one.
    let mut earned: HashMap<Skill, (u64, u64)> = HashMap::new();
    let mut layout = vec![];
    for p in paper["parts"].as_array().into_iter().flatten() {
        let skill = p["skill"]
            .as_str()
            .and_then(Skill::parse)
            .ok_or_else(|| ApiError::internal("skill"))?;
        let (mut at, mut k, mut got, mut max) = (0, 0, 0, 0);
        for item_id in p["ids"].as_array().into_iter().flatten() {
            let it = item_id
                .as_str()
                .and_then(|x| s.library.item(x))
                .ok_or_else(ApiError::not_found)?;
            for q in &it.questions {
                let points = p["points"][at].as_u64().unwrap_or(1);
                at += 1;
                max += points;
                if right.contains(&(it.id.as_str(), q.id.as_str())) {
                    k += 1;
                    got += points;
                }
            }
        }
        let e = earned.entry(skill).or_default();
        e.0 += got;
        e.1 += max;
        let mut row = json!({"skill":p["skill"],"no":p["no"],"label_vi":p["label_vi"],"correct":k,"total":at});
        if !ibt {
            row["points"] = json!(got);
            row["points_max"] = json!(max);
        }
        layout.push(row);
    }
    let two = r.topik_two();
    let note = match (two, ibt) {
        (false, true) => {
            "Ước tính: NIIED không công bố thang điểm IBT; mỗi phần lấy theo tỉ lệ câu đúng, quy ra thang 400 (cấp 1 từ 121, cấp 2 từ 236)."
        }
        (false, false) => {
            "Ước tính: điểm từng câu theo một đề đã thi (chưa đối chiếu đáp án chính thức, có thể đổi theo kỳ); cấp 1 từ 80, cấp 2 từ 140 trên 200."
        }
        (true, true) => {
            "Ước tính: NIIED không công bố thang điểm IBT; Nghe/Đọc lấy theo tỉ lệ câu đúng, thang đầy đủ 600 (cấp 3 từ 191, 4 từ 291, 5 từ 361, 6 từ 431). Phần Viết chưa chấm nên chưa xét cấp; level_floor là cấp tối thiểu nếu Viết 0 điểm."
        }
        (true, false) => {
            "Ước tính: mỗi câu Nghe/Đọc TOPIK II 2 điểm; thang đầy đủ 300 (cấp 3 từ 120, 4 từ 150, 5 từ 190, 6 từ 230). Phần Viết chưa chấm nên chưa xét cấp; level_floor là cấp tối thiểu nếu Viết 0 điểm."
        }
    };
    let scale = if ibt { 2.0 } else { 1.0 };
    let (mut parts, mut sections, mut missing) = (vec![], vec![], vec![]);
    let mut lr = [0.0; 2];
    let mut scores = serde_json::Map::new();
    let (mut correct, mut total) = (0, 0);
    for (at, skill) in [Skill::Listening, Skill::Reading].into_iter().enumerate() {
        let Some(&(k, n)) = raw.get(&skill) else {
            missing.push(skill.as_str());
            continue;
        };
        let (got, max) = earned.get(&skill).copied().unwrap_or_default();
        let value = scoring::topik_section(got as f64, max as f64);
        parts.push(value);
        lr[at] = value;
        correct += k;
        total += n;
        scores.insert(skill.as_str().into(), json!({"correct":k,"total":n,"score":scoring::Score{value,estimated:true,note_vi:note}}));
        sections.push(json!({"skill":skill,"label":crate::reports::skill_vi(skill.as_str()),"correct":k,"total":n,"value":value*scale,"max":100.0*scale}));
    }
    let graded = missing.is_empty() && r.kind == "mock_full";
    let max = parts.len() as f64 * 100.0 * scale;
    let format = if ibt { "IBT" } else { "PBT" };
    let score = if two {
        // 쓰기 is out of the total until K5 grades it; the 급 it would reach with 0 in writing
        // is a floor, not a result.
        let t = scoring::topik_total(true, ibt, &[lr[0], 0.0, lr[1]]);
        json!({"value":t.value,"max":max,"level":null,"passed":null,"level_floor":t.level.filter(|_| graded),
            "sections":sections,"missing":missing,"pending":["writing"],
            "writing":{"status":"pending","label":"Viết","label_vi":"chưa chấm","max":100.0*scale},
            "scale":format!("TOPIK II {format}: Nghe + Đọc 0–{max}, Viết chưa chấm (thang đầy đủ 0–{})", 300.0 * scale),
            "estimated":true,"note_vi":note})
    } else {
        let t = scoring::topik_total(false, ibt, &parts);
        json!({"value":t.value,"max":max,"level":t.level.filter(|_| graded),"passed":graded.then_some(t.level.is_some()),
            "sections":sections,"missing":missing,"scale":format!("TOPIK I {format} tổng 0–{max}"),"estimated":true,"note_vi":note})
    };
    let elapsed = elapsed_sec(r);
    let drafts = paper["unreviewed_items"].as_u64().unwrap_or(0);
    let result = json!({"attempt_id":id,"exam":r.exam,"skill":r.skill,"mode":r.kind,"correct":correct,"total":total,"score":score,"scores":scores,
        "parts":layout,"feedback":feedback,"expired":expired,"elapsed_sec":elapsed,"unreviewed_items":drafts,
        "note_vi":if drafts > 0 {"Điểm ước tính từ bộ tự biên soạn; đề có câu do AI soạn chưa được người rà (draft) nên có thể còn lỗi. Không phải điểm thi chính thức."} else {"Điểm ước tính từ bộ tự biên soạn; không phải điểm thi chính thức."}});
    c.execute_cached("UPDATE attempts SET finished_at=datetime('now'),total=?1,correct=?2,score_json=?3,draft_json=?4 WHERE id=?5 AND user_id=?6",params![total as i64,correct as i64,result.to_string(),json!(answers).to_string(),id,u])?;
    c.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),elapsed])?;
    Ok(result)
}
/// HSK scoring: every part is 0..100 (objective questions plus essay/speaking tasks, a task
/// counting as one question worth its estimate), the total uses the level's paper and pass
/// mark, HSKK is its own 0..100 paper. Estimates go to the profile on the same 0..100 scale.
#[allow(clippy::too_many_arguments)]
fn finish_hsk(
    s: &AppState,
    c: &rusqlite::Connection,
    u: i64,
    id: i64,
    r: &Record,
    answers: &Answers,
    expired: bool,
    raw: HashMap<Skill, (usize, usize)>,
    per_item: HashMap<&str, usize>,
    feedback: Vec<Value>,
) -> Result<Value, ApiError> {
    let level = r.hsk_level();
    let (mut estimates, mut ids) = (HashMap::new(), HashMap::new());
    {
        let mut st = c.prepare_cached("SELECT task_id,COALESCE(json_extract(heuristic_json,'$.point_estimate'),0),id FROM submissions WHERE attempt_id=?1 AND user_id=?2")?;
        let rows = st.query_map(params![id, u], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, f64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (task, pe, sid) = row?;
            estimates.insert(task.clone(), pe);
            ids.insert(task, sid);
        }
    }
    // skill -> (objective correct, questions incl. tasks, task points)
    let mut parts: HashMap<Skill, (usize, usize, f64)> = raw
        .into_iter()
        .map(|(sk, (k, n))| (sk, (k, n, 0.0)))
        .collect();
    let mut task_rows = vec![];
    for task_id in &r.tasks {
        let t = s.library.task(task_id).ok_or_else(ApiError::not_found)?;
        // A task left unanswered scores 0, like a blank answer sheet.
        let pe = estimates
            .get(task_id)
            .copied()
            .unwrap_or(0.0)
            .clamp(0.0, 100.0);
        let e = parts.entry(t.skill).or_default();
        e.1 += 1;
        e.2 += pe / 100.0;
        task_rows.push(json!({"task_id":t.id,"section":t.section,"skill":t.skill,"submission_id":ids.get(task_id),"point_estimate":estimates.get(task_id),"submitted":ids.contains_key(task_id)}));
        // Results reveal samples; later diagnostics must not count this task as blind.
        c.execute_cached(
            "INSERT OR IGNORE INTO model_views(user_id,task_id) VALUES(?1,?2)",
            params![u, t.id],
        )?;
    }
    let note = "Mỗi phần 0–100 = tỷ lệ đúng; câu Viết/Nói tự luận tính theo điểm ước tính offline. CTI dùng thang chuẩn hóa nên đây chỉ là ước tính.";
    let mut scores = serde_json::Map::new();
    let mut part_value: HashMap<Skill, f64> = HashMap::new();
    let (mut correct, mut total, mut points) = (0usize, 0usize, 0.0f64);
    for (skill, (k, n, tp)) in &parts {
        let value = scoring::hsk_points(*k as f64 + tp, *n);
        part_value.insert(*skill, value);
        correct += k;
        total += n;
        points += *k as f64 + tp;
        scores.insert(skill.as_str().into(), json!({"correct":k,"total":n,"task_points":(tp*10.0).round()/10.0,"score":scoring::Score{value,estimated:true,note_vi:note}}));
    }
    let paper = blueprint::paper(level);
    let score = if r.skill == Skill::Speaking {
        let sp = blueprint::speaking(level);
        let value = part_value.get(&Skill::Speaking).copied().unwrap_or(0.0);
        let pass = sp.map_or(60, |p| p.pass_score);
        json!({"value":value,"max":100,"pass":pass,"passed":value >= f64::from(pass),"scale":"HSKK 0–100","estimated":true,"note_vi":"Ước tính offline từ bản ghi lời nói (không chấm phát âm); HSKK chính thức do giám khảo chấm."})
    } else if r.skill == Skill::General {
        let skills = paper.skills();
        let values: Vec<Option<f64>> = skills
            .iter()
            .map(|sk| part_value.get(sk).copied())
            .collect();
        let complete = values.iter().all(Option::is_some);
        let present: Vec<f64> = values.iter().flatten().copied().collect();
        let t = scoring::hsk_total(level, &present);
        json!({"value":t.value,"max":paper.max_score,"pass":paper.pass_score,"passed":if complete && r.kind == "mock_full" {t.passed} else {None},
            "missing":skills.iter().zip(&values).filter(|(_, v)| v.is_none()).map(|(sk, _)| sk.as_str()).collect::<Vec<_>>(),
            "scale":format!("HSK tổng {} điểm (mỗi phần 0–100)", paper.max_score),"estimated":true,"note_vi":note})
    } else {
        let value = part_value.get(&r.skill).copied().unwrap_or(0.0);
        json!(scoring::Score {
            value,
            estimated: true,
            note_vi: note
        })
    };
    // Per printed part, so the result page can show "Nghe phần 1: 4/5".
    let layout: Vec<Value> = r
        .paper
        .as_ref()
        .and_then(|p| p["parts"].as_array())
        .map(|parts| {
            parts
                .iter()
                .map(|p| {
                    let ids: Vec<&str> = p["ids"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
                    let (got, of) = if p["task"].as_bool().unwrap_or(false) {
                        let pts: f64 = ids.iter().map(|t| estimates.get(*t).copied().unwrap_or(0.0).clamp(0.0, 100.0) / 100.0).sum();
                        (pts, ids.len())
                    } else {
                        let k: usize = ids.iter().map(|i| per_item.get(i).copied().unwrap_or(0)).sum();
                        let n: usize = ids.iter().filter_map(|i| s.library.item(i)).map(|i| i.questions.len()).sum();
                        (k as f64, n)
                    };
                    json!({"skill":p["skill"],"no":p["no"],"label_vi":p["label_vi"],"substituted":p["substituted"],"correct":(got*10.0).round()/10.0,"total":of,"score":scoring::hsk_points(got, of)})
                })
                .collect()
        })
        .unwrap_or_default();
    let elapsed = elapsed_sec(r);
    let substituted = layout.iter().any(|p| p["substituted"] == json!(true));
    let result = json!({"attempt_id":id,"exam":r.exam,"skill":r.skill,"mode":r.kind,"hsk_level":level,"correct":correct,"total":total,"score":score,"scores":scores,"parts":layout,"tasks":task_rows,"feedback":feedback,"expired":expired,"elapsed_sec":elapsed,
        "note_vi":if substituted {"Điểm ước tính từ bộ tự biên soạn; một số phần dùng dạng câu gần nhất vì chưa có đúng dạng đề mẫu. Không phải điểm thi chính thức."} else {"Điểm ước tính từ bộ tự biên soạn; không phải điểm thi chính thức."}});
    // `correct` counts objective answers plus task points rounded, out of questions + tasks.
    c.execute_cached("UPDATE attempts SET finished_at=datetime('now'),total=?1,correct=?2,score_json=?3,draft_json=?4 WHERE id=?5 AND user_id=?6",params![total as i64,points.round() as i64,result.to_string(),json!(answers).to_string(),id,u])?;
    if r.kind == "diagnostic" {
        for (skill, value) in &part_value {
            set_estimate(c, u, r.exam, *skill, *value)?;
        }
        crate::production::update_diagnostic(c, u)?;
    }
    c.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),elapsed])?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::QType;
    #[test]
    fn only_unsubmitted_running_tests_lock_items() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let c = db.conn();
        c.execute_cached(
            "INSERT INTO users(username,display_name,password_hash) VALUES('u','u','x')",
            [],
        )
        .unwrap();
        let add = |items: &str, deadline: &str, score: Option<&str>| {
            c.execute_cached(&format!("INSERT INTO attempts(user_id,kind,exam,skill,items_json,deadline,score_json) VALUES(1,'mock_mini','toeic','listening',?1,{deadline},?2)"),params![items,score]).unwrap();
        };
        add(r#"["running"]"#, "unixepoch('now')+600", None);
        add(r#"["submitted"]"#, "unixepoch('now')+600", Some("{}"));
        add(r#"["expired"]"#, "unixepoch('now')-1", None);
        let locked = locked_items(&c, 1).unwrap();
        assert_eq!(locked.into_iter().collect::<Vec<_>>(), ["running"]);
        assert!(ensure_unlocked(&c, 1, "running").is_err());
        assert!(ensure_unlocked(&c, 1, "submitted").is_ok());
        assert!(locked_items(&c, 2).unwrap().is_empty());
    }
    #[test]
    fn exact_selection_never_truncates_items() {
        let (lib, _) = content::Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/library"),
        );
        let items: Vec<_> = lib.items.iter().collect();
        assert!(select_exact(&items, 10000, &Seen::new()).is_none());
        if let Some(it) = items.first() {
            assert_eq!(
                select_exact(&items, it.questions.len(), &Seen::new())
                    .unwrap()
                    .iter()
                    .map(|i| i.questions.len())
                    .sum::<usize>(),
                it.questions.len()
            );
        }
    }
    #[test]
    fn items_follow_official_paper_order() {
        let item = |exam: &str, skill: &str, section: &str| -> Item {
            serde_json::from_value(json!({"id":section,"exam":exam,"skill":skill,"section":section,"level":1,"title":"t","questions":[]})).unwrap()
        };
        let mut ielts = [
            item("ielts", "reading", "passage1"),
            item("ielts", "listening", "section2"),
            item("ielts", "listening", "section1"),
        ];
        ielts.sort_by_key(exam_order);
        assert_eq!(
            ielts.map(|i| i.section),
            ["section1", "section2", "passage1"]
        );
        let mut toeic = [
            item("toeic", "reading", "part7_multi"),
            item("toeic", "reading", "part7_single"),
            item("toeic", "listening", "part4"),
        ];
        toeic.sort_by_key(exam_order);
        assert_eq!(
            toeic.map(|i| i.section),
            ["part4", "part7_single", "part7_multi"]
        );
    }
    #[test]
    fn combined_full_section_boundaries_survive_reload() {
        let mut record = Record {
            ids: vec![],
            score: None,
            deadline: 17200,
            draft: Answers::new(),
            exam: Exam::Toeic,
            skill: Skill::General,
            kind: "mock_full".into(),
            duration: 7200,
            tasks: vec![],
            paper: None,
        };
        assert_eq!(section_window(&record, Skill::Listening), (10000, 12700));
        assert_eq!(section_window(&record, Skill::Reading), (12700, 17200));
        record.exam = Exam::Ielts;
        record.duration = 6000;
        record.deadline = 16000;
        assert_eq!(section_window(&record, Skill::Listening), (10000, 12400));
        assert_eq!(section_window(&record, Skill::Reading), (12400, 16000));
        record.kind = "mock_mini".into();
        assert_eq!(section_window(&record, Skill::Reading), (10000, 16000));
        // HSK3: listening 28' (incl. 5' answer sheet), reading 30', writing 20'.
        record.exam = Exam::Hsk;
        record.kind = "mock_full".into();
        record.duration = 78 * 60;
        record.deadline = 10000 + 78 * 60;
        record.paper = Some(json!({"hsk_level":3}));
        assert_eq!(section_window(&record, Skill::Listening), (10000, 11680));
        assert_eq!(section_window(&record, Skill::Reading), (11680, 13480));
        assert_eq!(section_window(&record, Skill::Writing), (13480, 14680));
        record.paper = Some(json!({"hsk_level":1}));
        record.duration = 35 * 60;
        record.deadline = 10000 + 35 * 60;
        assert_eq!(section_window(&record, Skill::Reading), (10900, 12100));
        assert_eq!(section_window(&record, Skill::Writing), (10000, 12100));
    }

    fn hsk_item(
        id: &str,
        test_id: &str,
        skill: &str,
        section: &str,
        qtype: &str,
        questions: usize,
    ) -> Item {
        let qs: Vec<Value> = (0..questions)
            .map(
                |q| json!({"id":format!("q{q}"),"type":qtype,"options":["A","B","C"],"answer":"A"}),
            )
            .collect();
        serde_json::from_value(json!({"id":id,"exam":"hsk","skill":skill,"section":section,"level":1,"hsk_level":1,"test_id":test_id,"title":"t","questions":qs})).unwrap()
    }

    /// One complete set laid out from the blueprint itself: a matching part comes as A–F
    /// groups of 5 questions, every other part as single-question items.
    fn set_from_blueprint(level: u8, test_id: &str) -> Vec<Item> {
        let mut items = vec![];
        for (i, part) in blueprint::paper(level)
            .parts
            .iter()
            .filter(|p| !p.task)
            .enumerate()
        {
            let qtype = json!(part.qtypes[0]).as_str().unwrap().to_string();
            let size = if qtype == "matching" { 5 } else { 1 };
            for n in 0..part.count / size {
                items.push(hsk_item(
                    &format!("{test_id}-{i}-{n}"),
                    test_id,
                    part.skill.as_str(),
                    part.sections[0],
                    &qtype,
                    size,
                ));
            }
        }
        items
    }

    #[test]
    fn hsk_full_paper_never_swaps_forms_between_parts() {
        for level in 1..=5 {
            let parts: Vec<&'static Part> = blueprint::paper(level).parts.iter().collect();
            let items = set_from_blueprint(level, "a");
            let pool: Vec<&Item> = items.iter().collect();
            // Selection shuffles; repeat so a lucky order cannot hide a swap.
            for _ in 0..40 {
                let paper = assemble_paper(&parts, &pool, &["a".into()], &Seen::new()).unwrap();
                for (part, sel) in &paper {
                    assert_eq!(
                        sel.iter().map(|i| i.questions.len()).sum::<usize>(),
                        part.count
                    );
                    for it in sel {
                        assert!(part.sections.contains(&it.section.as_str()));
                        assert!(
                            it.questions.iter().all(|q| part.qtypes.contains(&q.kind)),
                            "HSK{level} {:?} phần {}: {}",
                            part.skill,
                            part.no,
                            it.id
                        );
                    }
                }
                let mut ids: Vec<&str> = paper
                    .iter()
                    .flat_map(|(_, s)| s.iter().map(|i| i.id.as_str()))
                    .collect();
                let n = ids.len();
                ids.sort();
                ids.dedup();
                assert_eq!(ids.len(), n, "no item serves two parts");
            }
        }
        // HSK1 listening: part 1 is always "chọn 1 trong 3" (mcq), part 3 always A–F matching.
        let l = |no: u8| {
            blueprint::paper(1)
                .parts
                .iter()
                .find(|p| p.skill == Skill::Listening && p.no == no)
                .unwrap()
        };
        assert_eq!(
            (l(1).qtypes, l(3).qtypes),
            (&[QType::Mcq][..], &[QType::Matching][..])
        );
        let hsk2 = |no: u8| {
            blueprint::paper(2)
                .parts
                .iter()
                .find(|p| p.skill == Skill::Listening && p.no == no)
                .unwrap()
        };
        assert_eq!(
            (hsk2(1).qtypes, hsk2(2).qtypes),
            (&[QType::Mcq][..], &[QType::Matching][..])
        );
    }

    #[test]
    fn hsk_full_paper_refuses_the_wrong_form_and_honours_pinned_parts() {
        let parts: Vec<&'static Part> = blueprint::paper(1).parts.iter().collect();
        // Set "b": listening part 3 written as ten 3-option picture questions, no A–F group.
        let mut b: Vec<Item> = set_from_blueprint(1, "b")
            .into_iter()
            .filter(|i| !(i.section == "l_picture" && i.questions[0].kind == QType::Matching))
            .collect();
        for n in 0..5 {
            b.push(hsk_item(
                &format!("b-x{n}"),
                "b",
                "listening",
                "l_picture",
                "mcq",
                1,
            ));
        }
        let pool: Vec<&Item> = b.iter().collect();
        let why = assemble_paper(&parts, &pool, &["b".into()], &Seen::new())
            .err()
            .unwrap();
        assert!(
            why.starts_with(
                "b: Nghe phần 3 (Ghép hội thoại với tranh A–F, l_picture matching) cần 5 câu, có 0"
            ),
            "{why}"
        );
        // HSK1 Nghe 2 and 4 share section and type; `paper_part` keeps each item in its part.
        let mut a = set_from_blueprint(1, "a");
        for it in a.iter_mut().filter(|i| i.section == "l_dialog") {
            it.paper_part = Some(if it.id.contains("-1-") { 2 } else { 4 });
        }
        let pool: Vec<&Item> = a.iter().collect();
        for _ in 0..40 {
            let paper = assemble_paper(&parts, &pool, &["a".into()], &Seen::new()).unwrap();
            for (part, sel) in &paper {
                assert!(
                    sel.iter()
                        .all(|i| i.paper_part.is_none_or(|n| n == part.no))
                );
            }
        }
        assert!(assemble_paper(&parts, &pool, &[], &Seen::new()).is_err());
    }

    /// A JLPT set laid out like the authored content: a reading mondai is one item holding all
    /// its questions, listening is one item per question.
    fn jlpt_set(level: u8, test_id: &str) -> Vec<Item> {
        let mut items = vec![];
        for b in jlpt_bp::paper(level).blocks {
            for part in b.parts {
                let size = if b.skill == Skill::Listening {
                    1
                } else {
                    part.count
                };
                for n in 0..part.count / size {
                    let qs: Vec<Value> = (0..size).map(|q| json!({"id":format!("q{q}"),"type":"mcq","options":["1","2","3","4"],"answer":"1"})).collect();
                    items.push(serde_json::from_value(json!({"id":format!("{test_id}-{}-{n}",part.sections[0]),"exam":"jlpt","skill":b.skill,"section":part.sections[0],"level":1,"jlpt_level":level,"test_id":test_id,"title":"t","questions":qs})).unwrap());
                }
            }
        }
        items
    }

    #[test]
    fn jlpt_full_paper_has_exact_counts_per_mondai_and_refuses_when_short() {
        for (level, expect) in [(5u8, 67usize), (4, 85), (3, 101), (2, 101)] {
            let paper = jlpt_bp::paper(level);
            let parts: Vec<&'static Part> = paper
                .blocks_for(Skill::General)
                .flat_map(|b| b.parts.iter())
                .collect();
            let items = jlpt_set(level, "a");
            let pool: Vec<&Item> = items.iter().collect();
            for _ in 0..20 {
                let got = assemble_paper(&parts, &pool, &["a".into()], &Seen::new()).unwrap();
                assert_eq!(got.len(), parts.len());
                for (part, sel) in &got {
                    assert_eq!(
                        sel.iter().map(|i| i.questions.len()).sum::<usize>(),
                        part.count
                    );
                    assert!(
                        sel.iter()
                            .all(|i| part.sections.contains(&i.section.as_str()))
                    );
                }
                let n: usize = got
                    .iter()
                    .flat_map(|(_, s)| s.iter())
                    .map(|i| i.questions.len())
                    .sum();
                assert_eq!(n, expect, "N{level}");
            }
            // Pool mode takes the same items without a test_id filter.
            assert!(fill_parts(&parts, pool.clone(), &Seen::new()).is_ok());
            // One 即時応答 question short: refused with the mondai named.
            let short: Vec<&Item> = pool
                .iter()
                .copied()
                .filter(|i| i.id != "a-l_sokuji-0")
                .collect();
            let why = assemble_paper(&parts, &short, &["a".into()], &Seen::new())
                .err()
                .unwrap();
            assert!(why.contains("即時応答") && why.contains("có"), "{why}");
            assert!(fill_parts(&parts, short, &Seen::new()).is_err());
        }
        // An N4 set cannot fill an N5 paper (用法 is not on it, counts differ).
        let n5: Vec<&'static Part> = jlpt_bp::paper(5)
            .blocks_for(Skill::General)
            .flat_map(|b| b.parts.iter())
            .collect();
        let n4 = jlpt_set(4, "x");
        assert!(
            assemble_paper(
                &n5,
                &n4.iter().collect::<Vec<_>>(),
                &["x".into()],
                &Seen::new()
            )
            .is_err()
        );
    }

    #[test]
    fn full_readiness_follows_the_checked_blueprints() {
        let mut lib = crate::content::Library::default();
        lib.items = set_from_blueprint(4, "zh-hsk4-x");
        for it in &mut lib.items {
            it.hsk_level = Some(4);
        }
        lib.items.extend(jlpt_set(3, "ja-n3-x"));
        assert!(hsk_full_ready(&lib, 4) && jlpt_full_ready(&lib, 3));
        // A checked layout alone does not open a level: HSK5 and N2 need their own items.
        assert!(!hsk_full_ready(&lib, 5) && !jlpt_full_ready(&lib, 2));
        // HSK6 and N1 stay closed until their layouts are checked.
        assert!(!hsk_full_ready(&lib, 6) && !jlpt_full_ready(&lib, 1));
        lib.items
            .retain(|i| i.section != "r_sentence" && i.section != "l_gaiyo");
        assert!(!hsk_full_ready(&lib, 4) && !jlpt_full_ready(&lib, 3));
    }

    #[test]
    fn jlpt_blocks_open_one_at_a_time() {
        let mut r = Record {
            ids: vec![],
            score: None,
            deadline: 10000 + 90 * 60,
            draft: Answers::new(),
            exam: Exam::Jlpt,
            skill: Skill::General,
            kind: "mock_full".into(),
            duration: 90 * 60,
            tasks: vec![],
            paper: Some(json!({"jlpt_level":5})),
        };
        let item = |section: &str, skill: &str| -> Item {
            serde_json::from_value(json!({"id":section,"exam":"jlpt","skill":skill,"section":section,"level":1,"jlpt_level":5,"title":"t","questions":[]})).unwrap()
        };
        // N5: 文字・語彙 20', 文法・読解 40', 聴解 30'.
        assert_eq!(item_window(&r, &item("v_yomi", "reading")), (10000, 11200));
        assert_eq!(item_window(&r, &item("r_joho", "reading")), (11200, 13600));
        assert_eq!(
            item_window(&r, &item("l_kadai", "listening")),
            (13600, 15400)
        );
        assert_eq!(section_window(&r, Skill::Listening), (13600, 15400));
        assert_eq!(
            jlpt_windows(&r)
                .iter()
                .map(|(b, ..)| b.code)
                .collect::<Vec<_>>(),
            ["moji_goi", "bunpo_dokkai", "choukai"]
        );
        // A listening-only full mock is one 聴解 window.
        r.skill = Skill::Listening;
        r.duration = 30 * 60;
        r.deadline = 10000 + 30 * 60;
        assert_eq!(
            item_window(&r, &item("l_kadai", "listening")),
            (10000, 11800)
        );
    }

    #[test]
    fn hsk_tasks_and_items_of_a_running_mock_are_locked() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let c = db.conn();
        c.execute_cached(
            "INSERT INTO users(username,display_name,password_hash) VALUES('u','u','x')",
            [],
        )
        .unwrap();
        c.execute_cached("INSERT INTO attempts(user_id,kind,exam,skill,items_json,tasks_json,paper_json,duration_sec,deadline) VALUES(1,'mock_full','hsk','general','[\"i1\"]','[\"t1\"]','{\"hsk_level\":3}',4680,unixepoch('now')+600)",[]).unwrap();
        let locked = locked_items(&c, 1).unwrap();
        assert!(locked.contains("i1") && locked.contains("t1"));
        // 600 s left of 78': writing (last 20') is open, listening is over.
        assert!(task_slot(&c, 1, 1, "t1", Skill::Writing).is_ok());
        assert!(task_slot(&c, 1, 1, "t1", Skill::Listening).is_err());
        assert!(task_slot(&c, 1, 1, "t2", Skill::Writing).is_err());
        assert!(
            task_slot(&c, 2, 1, "t1", Skill::Writing).is_err(),
            "other users see nothing"
        );
        c.execute_cached("INSERT INTO submissions(user_id,task_id,exam,skill,section,text,attempt_id) VALUES(1,'t1','hsk','writing','w_sentence','我',1)",[]).unwrap();
        assert!(
            task_slot(&c, 1, 1, "t1", Skill::Writing).is_err(),
            "one answer per task"
        );
    }
}
