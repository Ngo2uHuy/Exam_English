//! Reviewed topic links reuse original material IDs and existing learning progress.
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{Exam, ExamScope, Library},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Domain {
    pub id: String,
    pub name_vi: String,
    pub name_en: String,
    pub order: i32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Topic {
    pub id: String,
    pub domain_id: String,
    pub title_vi: String,
    pub title_en: String,
    #[serde(default)]
    pub keywords: Vec<String>,
    pub exam: ExamScope,
    pub level_min: u8,
    pub level_max: u8,
    pub order: i32,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Item,
    Task,
    Lesson,
    Word,
    CourseWord,
    CourseLesson,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    pub topic_id: String,
    pub resource_type: Kind,
    pub resource_id: String,
    #[serde(default)]
    pub level: Option<u8>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 160
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}
pub fn validate(lib: &Library, errors: &mut Vec<String>) {
    let mut domains = HashSet::new();
    for d in &lib.topic_domains {
        if !valid_id(&d.id)
            || d.name_vi.trim().is_empty()
            || d.name_en.trim().is_empty()
            || !domains.insert(&d.id)
        {
            errors.push(format!("{}: topic domain không hợp lệ/trùng", d.id));
        }
    }
    let mut topics = HashSet::new();
    for t in &lib.topics {
        if !valid_id(&t.id)
            || !domains.contains(&t.domain_id)
            || t.title_vi.trim().is_empty()
            || t.title_en.trim().is_empty()
            || t.keywords.len() > 30
            || t.keywords
                .iter()
                .any(|k| k.trim().is_empty() || k.len() > 250)
            || !(1..=5).contains(&t.level_min)
            || !(t.level_min..=5).contains(&t.level_max)
            || !topics.insert(&t.id)
        {
            errors.push(format!("{}: topic không hợp lệ/trùng/mồ côi", t.id));
        }
    }
    let mut links = HashSet::new();
    for link in &lib.topic_links {
        let id = if link.resource_type == Kind::Word {
            link.resource_id.to_lowercase()
        } else {
            link.resource_id.clone()
        };
        if !topics.contains(&link.topic_id)
            || link.level.is_some_and(|l| !(1..=5).contains(&l))
            || material(lib, link).is_none()
            || !links.insert((&link.topic_id, link.resource_type, id))
        {
            errors.push(format!(
                "{}: topic link {:?}/{} không hợp lệ/trùng/mồ côi",
                link.topic_id, link.resource_type, link.resource_id
            ));
        }
    }
}

// Vietnamese and pinyin search without another dependency. Pinyin tone marks fold first
// (ǎ, ǚ are not Vietnamese letters); precomposed Vietnamese letters and đ are folded explicitly.
pub fn fold_search(text: &str) -> String {
    crate::zh::pinyin::fold(text)
        .chars()
        .filter_map(|c| {
            Some(match c {
                'á' | 'à' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ắ' | 'ằ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ấ'
                | 'ầ' | 'ẩ' | 'ẫ' | 'ậ' => 'a',
                'é' | 'è' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ế' | 'ề' | 'ể' | 'ễ' | 'ệ' => {
                    'e'
                }
                'í' | 'ì' | 'ỉ' | 'ĩ' | 'ị' => 'i',
                'ó' | 'ò' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ố' | 'ồ' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ớ'
                | 'ờ' | 'ở' | 'ỡ' | 'ợ' => 'o',
                'ú' | 'ù' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ứ' | 'ừ' | 'ử' | 'ữ' | 'ự' => {
                    'u'
                }
                'ý' | 'ỳ' | 'ỷ' | 'ỹ' | 'ỵ' => 'y',
                'đ' => 'd',
                '\u{0300}'..='\u{036f}' => return None,
                c if c.is_alphanumeric() => c,
                _ => ' ',
            })
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn material(lib: &Library, link: &Link) -> Option<Value> {
    let (title, exam, skill, level, entry, key) = match link.resource_type {
        Kind::Item => {
            let r = lib.item(&link.resource_id)?;
            (
                r.title.clone(),
                if r.foundation {
                    json!(ExamScope::Both)
                } else {
                    json!(r.exam)
                },
                r.skill.as_str(),
                r.level,
                crate::content::item_public(r),
                None,
            )
        }
        Kind::Task => {
            let r = lib.task(&link.resource_id)?;
            (
                r.title.clone(),
                if r.foundation {
                    json!(ExamScope::Both)
                } else {
                    json!(r.exam)
                },
                r.skill.as_str(),
                r.level,
                crate::content::task_public(r),
                None,
            )
        }
        Kind::Lesson => {
            let r = lib.lessons.iter().find(|r| r.id == link.resource_id)?;
            (
                r.title.clone(),
                json!(r.exam),
                "lesson",
                r.level_min,
                json!(r),
                None,
            )
        }
        Kind::Word => {
            let r = lib.word(&link.resource_id)?;
            (
                r.word.clone(),
                json!(r.exam),
                "vocabulary",
                r.level,
                json!(r),
                Some(format!(
                    "{}\0{}",
                    r.word.to_lowercase(),
                    r.meaning_vi.to_lowercase()
                )),
            )
        }
        Kind::CourseWord => {
            let r = lib.course_word(&link.resource_id)?;
            (
                r.term.clone(),
                json!(ExamScope::Both),
                "vocabulary",
                link.level.unwrap_or(3),
                json!(r),
                Some(format!(
                    "{}\0{}",
                    r.term.to_lowercase(),
                    r.meaning_vi.to_lowercase()
                )),
            )
        }
        Kind::CourseLesson => {
            let r = lib
                .course_lessons
                .iter()
                .find(|r| r.id == link.resource_id)?;
            (
                r.title.clone(),
                json!(ExamScope::Both),
                "lesson",
                link.level.unwrap_or(3),
                Value::Null,
                None,
            )
        }
    };
    Some(
        json!({"resource_type":link.resource_type,"id":link.resource_id,"title":title,"exam":exam,"skill":skill,"level":level,"entry":entry,"vocabulary_key":key}),
    )
}

#[derive(Default)]
struct Progress {
    items: HashMap<String, i64>,
    tasks: HashMap<String, i64>,
    words: HashSet<String>,
    course_words: HashMap<String, Value>,
}
fn progress(s: &AppState, u: i64) -> Result<Progress, ApiError> {
    let c = s.db.conn();
    let items = c
        .prepare_cached(
            "SELECT item_id,MAX(attempt_id) FROM answer_groups WHERE user_id=?1 GROUP BY item_id",
        )?
        .query_map([u], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let tasks = c
        .prepare_cached(
            "SELECT task_id,MAX(id) FROM submissions WHERE user_id=?1 GROUP BY task_id",
        )?
        .query_map([u], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let words=c.prepare_cached("SELECT DISTINCT LOWER(word) FROM review_cards WHERE user_id=?1 AND (reps>0 OR lapses>0)")?.query_map([u],|r|r.get(0))?.collect::<Result<_,_>>()?;
    let course_words = crate::courses::learning_progress(&c, u)?;
    Ok(Progress {
        items,
        tasks,
        words,
        course_words,
    })
}
fn resources(
    lib: &Library,
    topic: &str,
    p: &Progress,
    exam: Option<Exam>,
    level: Option<u8>,
) -> Vec<Value> {
    lib.topic_links
        .iter()
        .filter(|l| l.topic_id == topic)
        .filter_map(|link| {
            let mut m = material(lib, link)?;
            if exam.is_some_and(|e| m["exam"] != e.as_str() && m["exam"] != "both")
                || level.is_some_and(|l| m["level"].as_u64().unwrap_or(5) > u64::from(l))
            {
                return None;
            }
            let completed = match link.resource_type {
                Kind::Item => p.items.contains_key(&link.resource_id),
                Kind::Task => p.tasks.contains_key(&link.resource_id),
                Kind::Word => p.words.contains(&link.resource_id.to_lowercase()),
                Kind::CourseWord => p.course_words.contains_key(&link.resource_id),
                _ => false,
            };
            m["completed"] = json!(completed);
            m["latest_id"] = match link.resource_type {
                Kind::Item => json!(p.items.get(&link.resource_id)),
                Kind::Task => json!(p.tasks.get(&link.resource_id)),
                _ => Value::Null,
            };
            if link.resource_type == Kind::CourseWord {
                m["entry"]["progress"] = p
                    .course_words
                    .get(&link.resource_id)
                    .cloned()
                    .unwrap_or(Value::Null);
            }
            Some(m)
        })
        .collect()
}
fn summary(topic: &Topic, resources: &[Value]) -> Value {
    let mut counts = HashMap::from([
        ("reading", 0),
        ("listening", 0),
        ("writing", 0),
        ("speaking", 0),
        ("lesson", 0),
        ("vocabulary", 0),
    ]);
    let mut vocabulary = HashSet::new();
    let mut learned = HashSet::new();
    let mut completed = 0;
    let mut exercises = 0;
    let mut levels = HashSet::new();
    for r in resources {
        if let Some(level) = r["level"].as_u64() {
            levels.insert(level);
        }
        let skill = r["skill"].as_str().unwrap_or("");
        if skill == "vocabulary" {
            if let Some(key) = r["vocabulary_key"].as_str() {
                vocabulary.insert(key);
                if r["completed"] == true {
                    learned.insert(key);
                }
            }
        } else if let Some(n) = counts.get_mut(skill) {
            *n += 1;
            if skill != "lesson" {
                exercises += 1;
                if r["completed"] == true {
                    completed += 1;
                }
            }
        }
    }
    counts.insert("vocabulary", vocabulary.len());
    let ready = vocabulary.len() >= 15
        && ["reading", "listening", "writing", "speaking"]
            .iter()
            .all(|s| counts[s] > 0);
    let mut levels: Vec<_> = levels.into_iter().collect();
    levels.sort_unstable();
    json!({"topic":topic,"counts":counts,"ready":ready,"levels":levels,"progress":{"completed_exercises":completed,"total_exercises":exercises,"learned_vocabulary":learned.len(),"total_vocabulary":vocabulary.len()}})
}
pub fn course_word_ids(lib: &Library, topic: &str) -> HashSet<String> {
    lib.topic_links
        .iter()
        .filter(|l| l.topic_id == topic && l.resource_type == Kind::CourseWord)
        .map(|l| l.resource_id.clone())
        .collect()
}
#[derive(Deserialize, Default)]
struct Filters {
    domain: Option<String>,
    q: Option<String>,
    exam: Option<Exam>,
    level: Option<u8>,
    skill: Option<String>,
}
fn valid_filters(q: &Filters) -> Result<(), ApiError> {
    if q.level.is_some_and(|n| !(1..=5).contains(&n))
        || q.skill.as_ref().is_some_and(|s| {
            ![
                "reading",
                "listening",
                "writing",
                "speaking",
                "vocabulary",
                "lesson",
            ]
            .contains(&s.as_str())
        })
        || q.q.as_ref().is_some_and(|s| s.len() > 300)
    {
        return Err(ApiError::bad_request("Bộ lọc chủ đề không hợp lệ"));
    }
    Ok(())
}
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/topics", get(catalog))
        .route("/api/topics/coverage", get(coverage))
        .route("/api/topics/{id}", get(detail))
}
async fn catalog(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<Filters>,
) -> Result<Json<Value>, ApiError> {
    valid_filters(&q)?;
    let p = progress(&s, u)?;
    let search = fold_search(q.q.as_deref().unwrap_or(""));
    let mut rows = Vec::new();
    let mut topics: Vec<_> = s.library.topics.iter().collect();
    topics.sort_by_key(|t| {
        (
            s.library
                .topic_domains
                .iter()
                .find(|d| d.id == t.domain_id)
                .map_or(i32::MAX, |d| d.order),
            t.order,
        )
    });
    for t in topics {
        if q.domain.as_ref().is_some_and(|d| d != &t.domain_id)
            || q.exam.is_some_and(|e| !t.exam.matches(e))
        {
            continue;
        }
        let domain = s.library.topic_domains.iter().find(|d| d.id == t.domain_id);
        let haystack = fold_search(&format!(
            "{} {} {} {} {}",
            t.title_vi,
            t.title_en,
            domain.map_or("", |d| d.name_vi.as_str()),
            domain.map_or("", |d| d.name_en.as_str()),
            t.keywords.join(" ")
        ));
        if !search.split_whitespace().all(|word| {
            haystack
                .split_whitespace()
                .any(|text| text.starts_with(word))
        }) {
            continue;
        }
        let resources = resources(&s.library, &t.id, &p, q.exam, q.level);
        if q.skill
            .as_ref()
            .is_some_and(|skill| !resources.iter().any(|r| r["skill"] == skill.as_str()))
        {
            continue;
        }
        rows.push(summary(t, &resources));
    }
    let mut domains = s.library.topic_domains.clone();
    domains.sort_by_key(|d| d.order);
    Ok(Json(
        json!({"domains":domains,"total":rows.len(),"ready":rows.iter().filter(|r|r["ready"]==true).count(),"topics":rows}),
    ))
}
async fn detail(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<String>,
    Query(q): Query<Filters>,
) -> Result<Json<Value>, ApiError> {
    valid_filters(&q)?;
    let topic = s
        .library
        .topics
        .iter()
        .find(|t| t.id == id)
        .ok_or_else(ApiError::not_found)?;
    let p = progress(&s, u)?;
    let mut rows = resources(&s.library, &id, &p, q.exam, q.level);
    let summary = summary(topic, &rows);
    if let Some(skill) = q.skill {
        rows.retain(|r| r["skill"] == skill);
    }
    for r in &mut rows {
        r.as_object_mut().unwrap().remove("vocabulary_key");
    }
    Ok(Json(
        json!({"summary":summary,"materials":rows,"course_word_ids":course_word_ids(&s.library,&id)}),
    ))
}
async fn coverage(State(s): State<AppState>, _user: CurrentUser) -> Json<Value> {
    let p = Progress::default();
    let rows: Vec<_> = s
        .library
        .topics
        .iter()
        .map(|t| summary(t, &resources(&s.library, &t.id, &p, None, None)))
        .collect();
    Json(
        json!({"domains":s.library.topic_domains.len(),"topics":rows.len(),"ready":rows.iter().filter(|r|r["ready"]==true).count(),"linked_resources":s.library.topic_links.len(),"coverage":rows}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vietnamese_search_handles_accents_case_and_decomposed_text() {
        assert_eq!(fold_search("  SỨC KHỎE, Đời sống! "), "suc khoe doi song");
        assert_eq!(fold_search("sư\u{0301}c kho\u{0309}e"), "suc khoe");
        assert_eq!(fold_search("AI / Everyday Life"), "ai everyday life");
    }

    #[test]
    fn coverage_deduplicates_vocabulary_and_requires_all_skills() {
        let topic: Topic = serde_json::from_value(json!({"id":"test","domain_id":"test","title_vi":"Thử","title_en":"Test","exam":"both","level_min":1,"level_max":5,"order":1})).unwrap();
        let mut rows: Vec<_> = (0..15).map(|n| json!({"skill":"vocabulary","vocabulary_key":n.to_string(),"completed":false,"level":2})).collect();
        rows.push(rows[0].clone());
        for skill in ["reading", "listening", "writing"] {
            rows.push(json!({"skill":skill,"completed":false,"level":2}));
        }
        assert_eq!(summary(&topic, &rows)["counts"]["vocabulary"], 15);
        assert_eq!(summary(&topic, &rows)["ready"], false);
        rows.push(json!({"skill":"speaking","completed":true,"level":3}));
        let result = summary(&topic, &rows);
        assert_eq!(result["ready"], true);
        assert_eq!(result["progress"]["completed_exercises"], 1);
    }

    #[test]
    fn bundled_packages_validate_and_foundation_never_enters_exam_pools() {
        let (mut lib, report) =
            Library::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"));
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        // AI-authored HSK items stay draft until reviewed; their per-level count is expected.
        // Collected papers keep the gaps of their source and are only served as full mocks;
        // Korean words without a sourced Hán Việt reading say so instead of guessing.
        let unexpected: Vec<_> = report
            .warnings
            .iter()
            .filter(|w| {
                !(w.ends_with("bài draft (chưa rà soát)")
                    || w.starts_with("collected-")
                    || ((w.starts_with("ko:")
                        || w.starts_with("ko\\hanja")
                        || w.starts_with("ko/hanja"))
                        && (w.ends_with("thiếu Hán Việt")
                            || w.ends_with("câu ví dụ không chứa từ"))))
            })
            .collect();
        assert!(unexpected.is_empty(), "{unexpected:?}");
        assert_eq!(lib.topic_domains.len(), 32);
        assert_eq!(lib.topics.len(), 160);
        for exam in [Exam::Toeic, Exam::Ielts] {
            assert!(lib.items_in(exam, None, None).all(|i| !i.foundation));
        }
        let p = Progress::default();
        assert!(
            lib.topics
                .iter()
                .all(|t| summary(t, &resources(&lib, &t.id, &p, None, None))["ready"] == true)
        );
        lib.topic_domains.push(lib.topic_domains[0].clone());
        lib.topic_links.push(lib.topic_links[0].clone());
        let mut orphan = lib.topic_links[0].clone();
        orphan.resource_id = "missing-source".into();
        lib.topic_links.push(orphan);
        lib.topics[0].domain_id = "orphan".into();
        lib.topics[1].level_max = 6;
        let mut errors = vec![];
        validate(&lib, &mut errors);
        assert!(errors.len() >= 5, "{errors:?}");
    }
}
