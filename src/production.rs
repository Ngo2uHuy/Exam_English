use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Skill, Task},
    db,
    learning::{tokens, word_diff},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashSet;
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/tasks", get(tasks))
        .route("/api/tasks/{id}", get(task))
        .route("/api/tasks/{id}/model", get(model))
        .route("/api/submissions", get(history).post(submit))
        .route("/api/submissions/{id}", get(get_submission))
}
#[derive(Deserialize)]
struct TaskQuery {
    exam: Exam,
    skill: Skill,
    section: Option<String>,
}
async fn tasks(
    State(s): State<AppState>,
    _: CurrentUser,
    Query(q): Query<TaskQuery>,
) -> Json<Value> {
    Json(
        json!({"tasks":s.library.tasks.iter().filter(|t|!t.foundation && (t.exam==q.exam || (t.id.starts_with("pronunciation-") && t.exam.lang()==q.exam.lang()))&&t.skill==q.skill&&q.section.as_ref().is_none_or(|sec|&t.section==sec)).map(|t| {let mut value=content::task_public(t); if t.id.starts_with("pronunciation-") {value["exam"]=json!(q.exam);value["shared"]=json!(true);} value}).collect::<Vec<_>>()}),
    )
}
async fn task(
    State(s): State<AppState>,
    _: CurrentUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(content::task_public(
        s.library.task(&id).ok_or_else(ApiError::not_found)?,
    )))
}

async fn model(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let task = s.library.task(&id).ok_or_else(ApiError::not_found)?;
    crate::tests_api::ensure_unlocked(&s.db.conn(), u, &task.id)?;
    s.db.conn().execute_cached(
        "INSERT OR IGNORE INTO model_views(user_id,task_id) VALUES(?1,?2)",
        params![u, task.id],
    )?;
    Ok(Json(
        json!({"samples":task.samples,"note_vi":"Chế độ học theo mẫu; không dùng làm chẩn đoán đầu vào."}),
    ))
}

fn mtld_direction(words: &[String]) -> f64 {
    let mut types = HashSet::new();
    let mut length = 0;
    let mut factors = 0.0;
    for word in words {
        length += 1;
        types.insert(word);
        if types.len() as f64 / length as f64 <= 0.72 {
            factors += 1.0;
            length = 0;
            types.clear();
        }
    }
    if length > 0 {
        factors += (1.0 - types.len() as f64 / length as f64) / (1.0 - 0.72)
    }
    if factors <= 0.0 {
        words.len() as f64
    } else {
        words.len() as f64 / factors
    }
}
pub fn mtld(words: &[String]) -> f64 {
    let reversed: Vec<_> = words.iter().rev().cloned().collect();
    (mtld_direction(words) + mtld_direction(&reversed)) / 2.0
}

// Small inflection hint for picture-task keywords, not a grammar or meaning parser.
fn keyword_stem(word: &str) -> String {
    let irregular = match word {
        "men" => "man",
        "women" => "woman",
        "people" => "person",
        "stood" => "stand",
        "sat" => "sit",
        "shook" | "shaken" => "shake",
        other => other,
    };
    let mut stem = irregular.to_string();
    if stem.ends_with("ies") || stem.ends_with("ied") {
        stem.truncate(stem.len() - 3);
        stem.push('y');
    } else if (stem.len() > 4 && stem.ends_with("ing")) || (stem.len() > 3 && stem.ends_with("ed"))
    {
        let n = if stem.ends_with("ing") { 3 } else { 2 };
        stem.truncate(stem.len() - n);
        let tail: Vec<_> = stem.chars().rev().take(2).collect();
        if tail.len() == 2 && tail[0] == tail[1] && !"aeiou".contains(tail[0]) {
            stem.pop();
        }
    } else if stem.len() > 3 && stem.ends_with('s') && !stem.ends_with("ss") {
        stem.pop();
    }
    if stem.ends_with('e') && stem.len() > 2 {
        stem.pop();
    }
    stem
}

fn keyword_present(words: &[String], keyword: &str) -> bool {
    let expected: Vec<_> = tokens(keyword).iter().map(|w| keyword_stem(w)).collect();
    !expected.is_empty()
        && words.windows(expected.len()).any(|span| {
            span.iter()
                .map(|w| keyword_stem(w))
                .eq(expected.iter().cloned())
        })
}

// Whole-word matches only: "a information" must not fire inside "media information".
fn pattern_starts<'a>(lower: &'a str, original: &'a str) -> impl Iterator<Item = usize> + 'a {
    let word_end = original.ends_with(char::is_alphanumeric);
    lower
        .match_indices(original)
        .map(|(start, _)| start)
        .filter(move |&start| {
            !lower[..start]
                .chars()
                .next_back()
                .is_some_and(char::is_alphanumeric)
                && !(word_end
                    && lower[start + original.len()..]
                        .chars()
                        .next()
                        .is_some_and(char::is_alphanumeric))
        })
}

fn replace_english_pattern(text: &str, original: &str, replacement: &str) -> String {
    // ASCII case folding preserves byte offsets even when the surrounding text is Unicode.
    let lower = text.to_ascii_lowercase();
    let mut result = String::with_capacity(text.len());
    let mut end = 0;
    for start in pattern_starts(&lower, original) {
        result.push_str(&text[end..start]);
        let source = &text[start..start + original.len()];
        let letters: Vec<_> = source.chars().filter(char::is_ascii_alphabetic).collect();
        if !letters.is_empty() && letters.iter().all(char::is_ascii_uppercase) {
            result.push_str(&replacement.to_ascii_uppercase());
        } else if source
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_uppercase())
        {
            let mut chars = replacement.chars();
            if let Some(first) = chars.next() {
                result.push(first.to_ascii_uppercase());
            }
            result.push_str(chars.as_str());
        } else {
            result.push_str(replacement);
        }
        end = start + original.len();
    }
    result.push_str(&text[end..]);
    result
}

/// The passage of a read-aloud task. The prompt opens with the instruction, which nobody reads out.
pub(crate) fn read_aloud_text(task: &Task) -> &str {
    task.data.as_deref().unwrap_or_else(|| {
        task.prompt
            .split_once("\n\n")
            .map_or(task.prompt.as_str(), |(_, passage)| passage)
    })
}

pub fn grade(task: &Task, text: &str, duration: u32, library: &content::Library) -> Value {
    if task.exam == Exam::Hsk {
        return crate::zh::grade::grade_zh(task, text, duration, library);
    }
    let words = tokens(text);
    let count = words.len();
    let unique = words.iter().collect::<HashSet<_>>().len();
    let lexical = mtld(&words);
    let sentences: Vec<_> = text
        .split(['.', '!', '?'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let lengths: Vec<f64> = sentences.iter().map(|s| tokens(s).len() as f64).collect();
    let average = count as f64 / sentences.len().max(1) as f64;
    let variance =
        lengths.iter().map(|n| (n - average).powi(2)).sum::<f64>() / lengths.len().max(1) as f64;
    let paragraphs = text.split("\n\n").filter(|p| !p.trim().is_empty()).count();
    let lower = text.to_lowercase();
    let linking = [
        "however",
        "therefore",
        "although",
        "furthermore",
        "in contrast",
        "for example",
        "as a result",
        "in addition",
        "whereas",
        "because",
    ]
    .iter()
    .filter(|p| lower.contains(**p))
    .count();
    let complex = [
        "although", "because", "whereas", "which", "who", "if", "unless", "while", "that", "whose",
        "whether", "despite",
    ]
    .iter()
    .filter(|p| words.iter().any(|w| w == **p))
    .count();
    let academic = words
        .iter()
        .filter(|w| library.word(w).is_some_and(|entry| entry.level >= 3))
        .count();
    let prompt_words: HashSet<_> = tokens(&task.prompt).into_iter().collect();
    let content_types: HashSet<_> = words
        .iter()
        .filter(|w| w.is_ascii() && w.len() > 3 && !prompt_words.contains(*w))
        .collect();
    let sophistication = content_types.iter().filter(|w| w.len() >= 8).count() as f64
        / content_types.len().max(1) as f64;
    let academic_ratio = academic as f64 / count.max(1) as f64;
    let passive = words.windows(2).any(|w| {
        ["is", "are", "was", "were", "be", "been", "being"].contains(&w[0].as_str())
            && (w[1].ends_with("ed")
                || [
                    "made", "built", "given", "known", "shown", "seen", "taken", "written", "held",
                    "sold",
                ]
                .contains(&w[1].as_str()))
    });
    let participial = lower
        .split(',')
        .skip(1)
        .filter_map(|s| s.split_whitespace().next())
        .any(|w| {
            [
                "making",
                "allowing",
                "leading",
                "reducing",
                "increasing",
                "enabling",
                "providing",
                "resulting",
                "leaving",
                "reflecting",
                "illustrating",
                "suggesting",
            ]
            .contains(&w)
        });
    let fillers = words
        .iter()
        .filter(|w| ["um", "uh", "erm", "like"].contains(&w.as_str()))
        .count();
    let wpm = if duration > 0 {
        count as f64 * 60.0 / duration as f64
    } else {
        0.0
    };
    let overview =
        lower.contains("overall") || lower.contains("in general") || lower.contains("it is clear");
    let patterns = [
        (
            "uncountable",
            "informations",
            "information",
            "Information là danh từ không đếm được; bỏ -s.",
        ),
        (
            "uncountable",
            "advices",
            "advice",
            "Advice không dùng dạng số nhiều -s.",
        ),
        (
            "uncountable",
            "equipments",
            "equipment",
            "Equipment không dùng -s.",
        ),
        (
            "linking",
            "in the other hand",
            "on the other hand",
            "Dùng on the other hand khi đối chiếu.",
        ),
        (
            "agreement",
            "people is",
            "people are",
            "People đi với động từ số nhiều.",
        ),
        (
            "agreement",
            "he go ",
            "he goes ",
            "Hiện tại đơn ngôi thứ ba cần -s.",
        ),
        (
            "article",
            "a information",
            "information",
            "Không dùng a với information.",
        ),
        ("article", "a advice", "advice", "Không dùng a với advice."),
    ];
    let mut errors = vec![];
    for (category, original, correction, explanation) in patterns {
        let occurrences = pattern_starts(&lower, original).count();
        if occurrences > 0 {
            errors.push(json!({"category":category,"original":original,"correction":correction,"explanation_vi":explanation,"count":occurrences}));
        }
    }
    for h in crate::english_rules::find(text) {
        errors.push(json!({"category":h.category,"original":h.original,"correction":h.corrected,"explanation_vi":h.explanation_vi,"count":1}));
    }
    let commas = sentences
        .iter()
        .filter(|s| s.contains(", I ") || s.contains(", it is ") || s.contains(", they "))
        .count();
    if commas > 0 {
        errors.push(json!({"category":"sentence_boundary","original":"Hai mệnh đề có thể nối bằng dấu phẩy","correction":"Kiểm tra; dùng dấu chấm, chấm phẩy hoặc liên từ phù hợp","explanation_vi":"Đây là tín hiệu cần tự kiểm tra, không phải kết luận lỗi ngữ pháp.","count":commas}));
    }
    let expected = task
        .min_chars
        .or(task.min_words)
        .unwrap_or(if task.skill == Skill::Speaking {
            40
        } else {
            100
        }) as usize;
    let coverage = (count as f64 / expected.max(1) as f64).min(1.0);
    let penalty = errors
        .iter()
        .filter(|e| e["category"] != "sentence_boundary")
        .map(|e| e["count"].as_u64().unwrap_or(0))
        .sum::<u64>() as f64
        * 0.25;
    let lex = (4.0
        + (lexical / 80.0).min(1.8)
        + (sophistication * 4.0).min(2.0)
        + (academic_ratio * 5.0).min(0.5)
        + (unique as f64 / count.max(1) as f64) * 0.5)
        .clamp(1.0, 8.0);
    let grammar = (4.0
        + complex.min(7) as f64 * 0.3
        + f64::from(passive) * 0.35
        + f64::from(participial) * 0.35
        + variance.sqrt().min(10.0) * 0.06
        - penalty)
        .clamp(1.0, 8.0);
    // Explicit linkers are one signal; do not reward mechanical linker stuffing.
    let coherence = (4.0 + linking.min(3) as f64 * 0.2 + if paragraphs >= 3 { 0.8 } else { 0.0 })
        .clamp(1.0, 8.0);
    let mut response = (2.5
        + coverage * 3.5
        + if task.section == "task1_academic" && overview {
            0.5
        } else {
            0.0
        })
    .clamp(1.0, 8.0);
    let keyword_hits = task
        .keywords
        .as_ref()
        .map(|keys| keys.iter().filter(|k| keyword_present(&words, k)).count())
        .unwrap_or(0);
    let picture = task.section == "w_picture";
    if picture {
        let required = task.keywords.as_ref().map(Vec::len).unwrap_or(2).max(1);
        response = (2.5
            + 3.5 * keyword_hits as f64 / required as f64
            + if sentences.len() == 1 { 0.5 } else { 0.0 })
        .min(8.0);
    }
    let floor = if count < if picture { 3 } else { 10 } {
        1.0
    } else if count > 30 && unique * 10 < count {
        2.0
    } else {
        9.0
    };
    let fluency = (3.0
        + coverage * 2.0
        + if (80.0..=180.0).contains(&wpm) {
            1.0
        } else {
            0.0
        }
        - (fillers as f64 / count.max(1) as f64) * 5.0)
        .clamp(1.0, 7.0);
    let aggregate = if task.skill == Skill::Writing {
        (response + coherence + lex + grammar) / 4.0
    } else {
        (fluency + lex + grammar) / 3.0
    };
    let range = |value: f64| json!({"low":((value.min(floor)-0.75).max(0.0)*2.0).floor()/2.0,"high":((value.min(floor)+0.75).min(9.0)*2.0).ceil()/2.0});
    let criteria = if task.skill == Skill::Writing {
        json!({"task_response":range(response),"coherence":range(coherence),"lexical_resource":range(lex),"grammar":range(grammar)})
    } else {
        json!({"fluency_text_proxy":range(fluency),"lexical_resource":range(lex),"grammar":range(grammar),"pronunciation":Value::Null})
    };
    let mut feedback=vec!["Khoảng tham khảo từ dấu hiệu văn bản; không thay thế giám khảo và không xác minh đúng nội dung đề.".to_string()];
    if picture {
        feedback.push(format!("Nhận diện {keyword_hits}/{} từ khóa theo dạng từ thông dụng; {} câu. Tự kiểm tra nội dung có đúng ảnh và câu đã đủ chủ ngữ/động từ hay chưa.", task.keywords.as_ref().map(Vec::len).unwrap_or(0), sentences.len()));
    }
    if count < expected {
        feedback.push(format!(
            "Bài có {count}/{expected} từ theo yêu cầu/gợi ý; phát triển thêm ý và ví dụ."
        ))
    }
    if task.skill == Skill::Speaking {
        feedback.push("WPM dùng thời lượng tự báo; transcript không đo khoảng dừng thật, trọng âm hay phát âm. Hãy nghe lại bản ghi.".into())
    } else if paragraphs < 3 && expected >= 150 {
        feedback.push("Tách đoạn theo chức năng: mở bài, luận điểm, kết luận hoặc overview.".into())
    }
    if task.section == "task1_academic" && !overview {
        feedback
            .push("Chưa thấy tín hiệu overview; kiểm tra câu khái quát xu hướng nổi bật.".into())
    }
    feedback.push("Chọn tối đa ba nhóm lỗi dưới đây, sửa rồi nộp lại cùng đề.".into());
    let mut revised = text.to_string();
    for h in crate::english_rules::find(text).iter().rev() {
        revised.replace_range(h.start..h.start + h.original.len(), &h.corrected);
    }
    for error in &errors {
        if let (Some(a), Some(b)) = (error["original"].as_str(), error["correction"].as_str())
            && a.len() < 40
        {
            revised = replace_english_pattern(&revised, a, b)
        }
    }
    let read_aloud = if task.section == "s_read_aloud" {
        Some(word_diff(read_aloud_text(task), text))
    } else {
        None
    };
    json!({"metrics":{"word_count":count,"paragraphs":paragraphs,"sentences":sentences.len(),"average_sentence_words":average,"sentence_length_stddev":variance.sqrt(),"unique_words":unique,"mtld":lexical,"academic_word_ratio":academic_ratio,"lexical_sophistication":sophistication,"passive_signal":passive,"participial_signal":participial,"keyword_hits":keyword_hits,"linking_phrases":linking,"complex_structure_signals":complex,"has_overview":overview,"wpm":wpm,"fillers":fillers,"duration_sec":duration,"read_aloud":read_aloud},"heuristic":{"estimated":true,"scale":"IELTS-like text rubric; TOEIC is not converted to official S/W score","criteria":criteria,"band_range":range(aggregate),"point_estimate":(aggregate.min(floor)*100.0).round()/100.0,"feedback_vi":feedback,"errors":errors,"focused_errors":[],"corrected_text":revised,"upgraded_text":Value::Null,"next_exercises":["Sửa lại một đoạn tập trung vào nhóm lỗi thường gặp.","Viết hoặc nói lại cùng ý bằng hai collocation mới.","Đối chiếu bài mẫu sau nộp, rồi nộp bản sửa."]}})
}

#[derive(Deserialize)]
struct SubmissionInput {
    task_id: String,
    text: String,
    duration_sec: Option<u32>,
    parent_id: Option<i64>,
    #[serde(default)]
    diagnostic: bool,
    #[serde(default)]
    self_review: String,
    #[serde(default)]
    outline: String,
    client_id: Option<String>,
    /// HSK mock this answer belongs to (`/api/tests`); graded with the attempt.
    attempt_id: Option<i64>,
    pauses: Option<Pauses>,
}
/// Silences the browser measured in the recording; the audio itself never leaves the device.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pauses {
    count: u32,
    pause_sec: f64,
    speech_sec: f64,
}
/// Utterance fluency: pause rate, mean pause and speed while actually speaking. `None` when the
/// numbers do not fit the reported duration (edited by hand, or another take).
fn pause_metrics(p: &Pauses, duration: u32, units: f64) -> Option<Value> {
    let total = p.pause_sec + p.speech_sec;
    let sane = p.pause_sec.is_finite()
        && p.speech_sec.is_finite()
        && p.pause_sec >= 0.0
        && p.speech_sec >= 1.0
        && total <= f64::from(duration) + 2.0
        && p.count <= 2000;
    sane.then(|| {
        json!({"count":p.count,"per_min":f64::from(p.count)*60.0/total,
            "mean_sec":if p.count>0 {p.pause_sec/f64::from(p.count)} else {0.0},
            "articulation_per_min":units*60.0/p.speech_sec})
    })
}
async fn submit(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<SubmissionInput>,
) -> Result<Json<Value>, ApiError> {
    let task = s.library.task(&i.task_id).ok_or_else(ApiError::not_found)?;
    if i.text.trim().is_empty()
        || i.text.len() > 30_000
        || i.duration_sec.is_some_and(|d| d > 14400)
        || i.self_review.len() > 2000
        || i.outline.len() > 8000
    {
        return Err(ApiError::bad_request(
            "Bài cần nội dung, tối đa 30000 byte; thời lượng tối đa 4 giờ",
        ));
    }
    if i.client_id.as_deref().is_some_and(|id| {
        !(8..=64).contains(&id.len()) || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) {
        return Err(ApiError::bad_request(
            "client_id gồm 8–64 ký tự chữ, số hoặc dấu gạch ngang",
        ));
    }
    if task.skill == Skill::Speaking && i.duration_sec.unwrap_or(0) == 0 {
        return Err(ApiError::bad_request("Nhập thời lượng nói lớn hơn 0"));
    }
    let mut result = grade(task, &i.text, i.duration_sec.unwrap_or(0), &s.library);
    result["heuristic"]["self_review"] = json!(i.self_review);
    result["heuristic"]["outline"] = json!(i.outline.trim());
    if let Some(p) = i.pauses.as_ref().filter(|_| task.skill == Skill::Speaking) {
        let m = &result["metrics"];
        let units = m["char_count"].as_f64().or(m["word_count"].as_f64());
        result["metrics"]["pauses"] =
            json!(pause_metrics(p, i.duration_sec.unwrap_or(0), units.unwrap_or(0.0)));
    }
    if task.foundation {
        result["heuristic"]["band_range"] = Value::Null;
        result["heuristic"]["point_estimate"] = Value::Null;
        result["heuristic"]["scale"] = json!("language_practice");
        result["heuristic"]["criteria"] = json!({});
        result["heuristic"]["feedback_vi"] = json!([
            "Bài nền tảng theo chủ đề: phản hồi ngôn ngữ, không quy đổi thành điểm thi. Kiểm tra nội dung và ý nghĩa bằng dàn ý, bài mẫu."
        ]);
    }
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    // Same transaction and single connection: a concurrent resend sees the first insert and returns it.
    if let Some(cid) = &i.client_id
        && let Some(id) = tx
            .query_row(
                "SELECT id FROM submissions WHERE user_id=?1 AND client_id=?2",
                params![u, cid],
                |r| r.get::<_, i64>(0),
            )
            .optional()?
    {
        drop(tx);
        drop(c);
        return replay(&s, u, id).map(Json);
    }
    if let Some(attempt) = i.attempt_id {
        if i.diagnostic || i.parent_id.is_some() {
            return Err(ApiError::bad_request(
                "Bài trong đề thi không kèm diagnostic hay parent_id",
            ));
        }
        crate::tests_api::task_slot(&tx, u, attempt, &task.id, task.skill)?;
    } else {
        // Tasks of a running mock stay closed to practice until it is submitted.
        crate::tests_api::ensure_unlocked(&tx, u, &task.id)?;
    }
    let profile: Option<String> = tx
        .query_row("SELECT exam FROM profiles WHERE user_id=?1", [u], |r| {
            r.get(0)
        })
        .optional()?;
    let shared = task.foundation || task.id.starts_with("pronunciation-");
    if shared && i.diagnostic {
        return Err(ApiError::bad_request(
            "Bài nền tảng/phát âm chung không dùng làm chẩn đoán kỳ thi",
        ));
    }
    if i.diagnostic
        && i.parent_id.is_none()
        && tx
            .query_row(
                "SELECT 1 FROM model_views WHERE user_id=?1 AND task_id=?2",
                params![u, task.id],
                |_| Ok(()),
            )
            .optional()?
            .is_some()
    {
        return Err(ApiError::bad_request(
            "Bạn đã xem bài mẫu của đề này; chọn đề khác để chẩn đoán",
        ));
    }
    // Shared practice is shared within one language only, never across EN and ZH.
    let same_lang = profile
        .as_deref()
        .and_then(Exam::parse)
        .is_some_and(|p| p.lang() == task.exam.lang());
    if !same_lang || (!shared && profile.as_deref() != Some(task.exam.as_str())) {
        return Err(ApiError::bad_request("Lưu hồ sơ đúng kỳ thi trước khi nộp"));
    }
    let submission_exam = if task.foundation {
        task.exam.foundation_code()
    } else if shared {
        profile.as_deref().unwrap_or(task.exam.as_str())
    } else {
        task.exam.as_str()
    };
    let parent = if let Some(id) = i.parent_id {
        Some(tx.query_row_cached("SELECT metrics_json,heuristic_json FROM submissions WHERE id=?1 AND user_id=?2 AND task_id=?3",params![id,u,i.task_id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?.ok_or_else(ApiError::not_found)?)
    } else {
        None
    };
    let all_errors = result["heuristic"]["errors"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for e in &all_errors {
        tx.execute_cached("INSERT INTO error_profile(user_id,category,count) VALUES(?1,?2,?3) ON CONFLICT(user_id,category) DO UPDATE SET count=count+excluded.count",params![u,e["category"].as_str().unwrap_or("other"),e["count"].as_i64().unwrap_or(1)])?;
    }
    let profile_errors = {
        let mut st = tx.prepare_cached(
            "SELECT category,count FROM error_profile WHERE user_id=?1 ORDER BY count DESC LIMIT 3",
        )?;
        st.query_map([u], |r| {
            Ok(json!({"category":r.get::<_,String>(0)?,"count":r.get::<_,i64>(1)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?
    };
    let focused: Vec<_> = profile_errors
        .iter()
        .filter_map(|p| {
            all_errors
                .iter()
                .find(|e| e["category"] == p["category"])
                .cloned()
        })
        .take(3)
        .collect();
    result["heuristic"]["focused_errors"] = json!(focused);
    result["heuristic"]["error_profile"] = json!(profile_errors);
    if !focused.is_empty() {
        result["heuristic"]["next_exercises"] = json!(focused.iter().map(|e| match e["category"].as_str().unwrap_or("") {
            "uncountable" => "Viết lại: These equipments provide useful informations. Sau đó đặt hai câu với advice và information.",
            "agreement" => "Sửa và giải thích: People is ready. He go to work daily. Sau đó đổi chủ ngữ sang they.",
            "article" => "Sửa: I need a information and a advice. Viết hai câu có a/an với danh từ đếm được.",
            "linking" => "Viết hai ý đối lập bằng on the other hand; nối lại bằng although.",
            "sentence_boundary" => "Tách hai mệnh đề: The service is fast, I use it daily. Ghép lại bằng because hoặc so.",
            _ => "Tự sửa câu của chính bạn ở mục Tự sửa, rồi đặt một câu mới có cùng cấu trúc."
        }).collect::<Vec<_>>());
    }
    result["error_profile"] = json!(profile_errors);
    tx.execute_cached("INSERT INTO submissions(user_id,task_id,exam,skill,section,text,duration_sec,metrics_json,heuristic_json,parent_id,diagnostic,client_id,attempt_id) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",params![u,task.id,submission_exam,task.skill.as_str(),task.section,i.text,i.duration_sec,result["metrics"].to_string(),result["heuristic"].to_string(),i.parent_id,i.diagnostic,i.client_id,i.attempt_id])?;
    let id = tx.last_insert_rowid();
    if i.attempt_id.is_none() && task.exam.lang() == "en" {
        let fixes: Vec<_> = all_errors
            .iter()
            .filter(|e| e["category"] != "sentence_boundary")
            .map(|e| crate::corrections::Fix {
                category: e["category"].as_str().unwrap_or("other"),
                original: e["original"].as_str().unwrap_or(""),
                corrected: e["correction"].as_str().unwrap_or(""),
                explanation_vi: e["explanation_vi"].as_str().unwrap_or(""),
            })
            .collect();
        crate::corrections::record(&tx, u, id, &i.text, &fixes, "offline")?;
        result["corrections"] = json!(crate::corrections::of_submission(&tx, u, id)?);
    }
    if i.diagnostic {
        let low = result["heuristic"]["band_range"]["low"]
            .as_f64()
            .unwrap_or(0.0);
        let high = result["heuristic"]["band_range"]["high"]
            .as_f64()
            .unwrap_or(0.0);
        // HSK parts are 0..100: the clamped ±10 range is not centred near 0 or 100, so use
        // the point estimate rather than the band midpoint.
        let value = if task.exam == Exam::Hsk {
            result["heuristic"]["point_estimate"]
                .as_f64()
                .unwrap_or((low + high) / 2.0)
                .clamp(0.0, 100.0)
        } else {
            (low + high) / 2.0
        };
        let sql = if task.skill == Skill::Writing {
            "UPDATE exam_profiles SET est_writing=?1 WHERE user_id=?2 AND exam=?3"
        } else {
            "UPDATE exam_profiles SET est_speaking=?1 WHERE user_id=?2 AND exam=?3"
        };
        tx.execute_cached(sql, params![value, u, task.exam.as_str()])?;
        update_diagnostic(&tx, u)?;
    }
    // Mock answers: the attempt logs its own elapsed time and reveals samples only once submitted.
    if i.attempt_id.is_none() {
        tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),i.duration_sec.unwrap_or(60).min(7200)])?;
        // The response below shows the samples, so later diagnostics on this task are no longer blind.
        tx.execute_cached(
            "INSERT OR IGNORE INTO model_views(user_id,task_id) VALUES(?1,?2)",
            params![u, task.id],
        )?;
    }
    tx.commit()?;
    result["id"] = json!(id);
    result["task"] = content::task_public(task);
    result["task"]["exam"] = json!(submission_exam);
    result["task"]["shared"] = json!(shared);
    result["text"] = json!(i.text);
    result["attempt_id"] = json!(i.attempt_id);
    let hidden = i.attempt_id.is_some();
    result["samples"] = if hidden {
        json!([])
    } else {
        json!(task.samples)
    };
    result["references"] = if hidden {
        json!([])
    } else {
        json!(task.references)
    };
    result["parent_id"] = json!(i.parent_id);
    result["comparison"]=parent.map(|(metrics,heuristic)|json!({"before_metrics":serde_json::from_str::<Value>(&metrics).unwrap_or(Value::Null),"before_heuristic":serde_json::from_str::<Value>(&heuristic).unwrap_or(Value::Null),"after_metrics":result["metrics"],"after_heuristic":result["heuristic"]})).unwrap_or(Value::Null);
    Ok(Json(result))
}
/// Stored result of an earlier identical submission, shaped like a fresh response.
fn replay(s: &AppState, u: i64, id: i64) -> Result<Value, ApiError> {
    let mut out = submission(s, u, id)?;
    out["duplicate"] = json!(true);
    out["comparison"] = match out["parent_id"].as_i64() {
        Some(parent) => {
            let before = submission(s, u, parent)?;
            json!({"before_metrics":before["metrics"],"before_heuristic":before["heuristic"],"after_metrics":out["metrics"],"after_heuristic":out["heuristic"]})
        }
        None => Value::Null,
    };
    Ok(out)
}
pub fn update_diagnostic(c: &rusqlite::Connection, u: i64) -> Result<(), rusqlite::Error> {
    let target: Option<(String, f64)> = c
        .query_row(
            "SELECT exam,target FROM profiles WHERE user_id=?1",
            [u],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((exam, target)) = target else {
        return Ok(());
    };
    // HSK: the parts of the target level's paper (HSK1 has no writing); HSKK speaking is a
    // separate exam and never blocks the diagnostic.
    let sql = match Exam::parse(&exam) {
        Some(Exam::Hsk)
            if crate::zh::blueprint::paper(crate::reports::hsk_level(target)).writing_min == 0 =>
        {
            "UPDATE exam_profiles SET diagnostic_done=(est_listening IS NOT NULL AND est_reading IS NOT NULL) WHERE user_id=?1 AND exam=?2"
        }
        Some(Exam::Hsk) => {
            "UPDATE exam_profiles SET diagnostic_done=(est_listening IS NOT NULL AND est_reading IS NOT NULL AND est_writing IS NOT NULL) WHERE user_id=?1 AND exam=?2"
        }
        // JLPT has no Speaking/Writing paper (JAPANESE_PLAN.md §0.4). TOPIK writing is only
        // estimated once a TOPIK II learner has written (KOREAN_PLAN.md §1.3), so it never blocks.
        Some(Exam::Jlpt | Exam::Topik) => {
            "UPDATE exam_profiles SET diagnostic_done=(est_listening IS NOT NULL AND est_reading IS NOT NULL) WHERE user_id=?1 AND exam=?2"
        }
        Some(Exam::Toeic | Exam::Ielts) | None => {
            "UPDATE exam_profiles SET diagnostic_done=(est_listening IS NOT NULL AND est_reading IS NOT NULL AND est_writing IS NOT NULL AND est_speaking IS NOT NULL) WHERE user_id=?1 AND exam=?2"
        }
    };
    c.execute_cached(sql, params![u, exam])?;
    Ok(())
}
pub fn submission(s: &AppState, u: i64, id: i64) -> Result<Value, ApiError> {
    let c = s.db.conn();
    type SubmissionRecord = (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<i64>,
        String,
        String,
        Option<i64>,
        bool,
    );
    // `running`: the answer belongs to a mock still being sat, so its samples stay hidden.
    let record:Option<SubmissionRecord>=c.query_row_cached("SELECT task_id,text,metrics_json,heuristic_json,ai_json,parent_id,created_at,exam,attempt_id,COALESCE((SELECT a.score_json IS NULL FROM attempts a WHERE a.id=submissions.attempt_id AND a.user_id=?2),0) FROM submissions WHERE id=?1 AND user_id=?2",params![id,u],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?,r.get(9)?))).optional()?;
    let (t, text, metrics, heuristic, ai, parent, created, exam, attempt, running) =
        record.ok_or_else(ApiError::not_found)?;
    let task = s.library.task(&t).ok_or_else(ApiError::not_found)?;
    let mut public_task = content::task_public(task);
    public_task["exam"] = json!(exam);
    public_task["shared"] = json!(task.foundation || task.id.starts_with("pronunciation-"));
    let (samples, references) = if running {
        (json!([]), json!([]))
    } else {
        (json!(task.samples), json!(task.references))
    };
    Ok(
        json!({"id":id,"text":text,"task":public_task,"samples":samples,"references":references,"metrics":serde_json::from_str::<Value>(&metrics)?,"heuristic":serde_json::from_str::<Value>(&heuristic)?,"ai":ai.map(|v|serde_json::from_str::<Value>(&v)).transpose()?,"parent_id":parent,"created_at":created,"attempt_id":attempt,"corrections":if attempt.is_some() {vec![]} else {crate::corrections::of_submission(&c, u, id)?}}),
    )
}
async fn get_submission(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(submission(&s, u, id)?))
}
async fn history(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    // Only the active language: English and Chinese submissions never share one list.
    let lang = crate::api::active_exam(&c, u)?.map_or("en", Exam::lang);
    let codes = serde_json::to_string(&Exam::codes_for_lang(lang))?;
    let mut st=c.prepare_cached("SELECT id,task_id,exam,skill,section,parent_id,created_at,metrics_json,heuristic_json FROM submissions WHERE user_id=?1 AND exam IN (SELECT value FROM json_each(?2)) ORDER BY id DESC LIMIT 100")?;
    let rows=st.query_map(params![u,codes],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"task_id":r.get::<_,String>(1)?,"exam":r.get::<_,String>(2)?,"skill":r.get::<_,String>(3)?,"section":r.get::<_,String>(4)?,"parent_id":r.get::<_,Option<i64>>(5)?,"created_at":r.get::<_,String>(6)?,"metrics":serde_json::from_str::<Value>(&r.get::<_,String>(7)?).unwrap_or(Value::Null),"heuristic":serde_json::from_str::<Value>(&r.get::<_,String>(8)?).unwrap_or(Value::Null)})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(json!({"submissions":rows})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mtld_rewards_variety_and_is_finite() {
        let varied = tokens(
            "The development of sustainable infrastructure requires careful planning and investment in local communities.",
        );
        let repeated = tokens("the the the the the the the the the the the the");
        assert!(mtld(&varied) > mtld(&repeated));
        assert_eq!(mtld(&[]), 0.0);
    }
    #[test]
    fn authored_samples_and_repeated_text_regression() {
        let (lib, report) = content::Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"),
        );
        assert!(report.errors.is_empty());
        let task = lib.task("ielts-w2-001").unwrap();
        let low = task
            .samples
            .iter()
            .find(|s| s.score.contains("6.5"))
            .unwrap();
        let high = task.samples.iter().find(|s| s.score.contains('8')).unwrap();
        let g1 = grade(task, &low.text, 2400, &lib);
        let g2 = grade(task, &high.text, 2400, &lib);
        let midpoint = |v: &Value| {
            v["heuristic"]["band_range"]["low"].as_f64().unwrap()
                + v["heuristic"]["band_range"]["high"].as_f64().unwrap()
        };
        assert!(midpoint(&g2) > midpoint(&g1), "6.5={g1}, 8={g2}");
        let repeated = grade(task, &"information ".repeat(300), 2400, &lib);
        assert!(midpoint(&repeated) < midpoint(&g2));
    }

    #[test]
    fn writing_calibration_orders_all_authored_pairs_without_sample_lookup() {
        let (library, report) = content::Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"),
        );
        assert!(report.errors.is_empty());
        let mut pairs = 0;
        for task in library
            .tasks
            .iter()
            .filter(|t| t.exam == content::Exam::Ielts && t.skill == Skill::Writing)
        {
            let low = task
                .samples
                .iter()
                .find(|s| s.score.contains("6.5"))
                .unwrap();
            let high = task.samples.iter().find(|s| s.score.contains('8')).unwrap();
            let a = grade(task, &low.text, 2400, &library);
            let b = grade(task, &high.text, 2400, &library);
            assert!(
                b["heuristic"]["point_estimate"].as_f64().unwrap()
                    > a["heuristic"]["point_estimate"].as_f64().unwrap(),
                "{}: low={a}, high={b}",
                task.id
            );
            pairs += 1;
        }
        assert_eq!(pairs, 21);
    }

    #[test]
    fn short_picture_sentence_uses_keywords_and_their_inflections() {
        let (library, _) = content::Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"),
        );
        let task = library.task("toeic-w-pic-001").unwrap();
        let correct = grade(task, "A man uses a laptop at a table.", 60, &library);
        let plural = grade(
            task,
            "Two men are using laptops at a cafe table.",
            60,
            &library,
        );
        let missing = grade(
            task,
            "A man sits at a table beside the window.",
            60,
            &library,
        );
        assert_eq!(correct["metrics"]["keyword_hits"], 2);
        assert_eq!(plural["metrics"]["keyword_hits"], 2);
        assert_eq!(missing["metrics"]["keyword_hits"], 1);
        assert!(keyword_present(&tokens("The men used laptops."), "use"));
        assert!(correct["heuristic"]["band_range"]["high"].as_f64().unwrap() > 2.0);
        assert!(
            correct["heuristic"]["criteria"]["task_response"]["low"]
                .as_f64()
                .unwrap()
                > missing["heuristic"]["criteria"]["task_response"]["low"]
                    .as_f64()
                    .unwrap()
        );
    }

    #[test]
    fn uncertain_comma_hint_does_not_penalize_a_valid_dependent_clause() {
        let (library, _) = content::Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"),
        );
        let task = library.task("ielts-w2-001").unwrap();
        let text = "If a town invests carefully, I believe residents will benefit from better public services.";
        let with_comma = grade(task, text, 60, &library);
        let without_comma = grade(task, &text.replace(", ", " "), 60, &library);
        assert_eq!(
            with_comma["heuristic"]["point_estimate"],
            without_comma["heuristic"]["point_estimate"]
        );
    }

    #[test]
    fn corrections_handle_sentence_initial_capitals_and_uppercase_words() {
        let (library, _) = content::Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"),
        );
        let task = library.task("ielts-w2-001").unwrap();
        let result = grade(
            task,
            "He go to work daily. In the other hand, people is sharing informations.",
            60,
            &library,
        );
        assert_eq!(
            result["heuristic"]["corrected_text"],
            "He goes to work daily. On the other hand, people are sharing information."
        );
        let result = grade(task, "INFORMATIONS", 60, &library);
        assert_eq!(result["heuristic"]["corrected_text"], "INFORMATION");
        let text =
            "Social media information spreads fast; the go ahead came and people issued rules.";
        let result = grade(task, text, 60, &library);
        assert_eq!(result["heuristic"]["corrected_text"], text);
        assert_eq!(result["heuristic"]["errors"], json!([]));
    }

    #[test]
    fn client_id_is_unique_per_user_only() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let c = db.conn();
        for name in ["a", "b"] {
            c.execute_cached(
                "INSERT INTO users(username,display_name,password_hash) VALUES(?1,?1,'x')",
                [name],
            )
            .unwrap();
        }
        let add = |u: i64, cid: Option<&str>| {
            c.execute_cached("INSERT INTO submissions(user_id,task_id,exam,skill,section,text,metrics_json,heuristic_json,client_id) VALUES(?1,'t','toeic','writing','w','x','{}','{}',?2)", params![u, cid])
        };
        add(1, Some("abcd-1234")).unwrap();
        assert!(add(1, Some("abcd-1234")).is_err());
        add(2, Some("abcd-1234")).unwrap();
        add(1, None).unwrap();
        add(1, None).unwrap();
    }
}
