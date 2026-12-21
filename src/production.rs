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
        json!({"tasks":s.library.tasks.iter().filter(|t|(t.exam==q.exam || t.id.starts_with("pronunciation-"))&&t.skill==q.skill&&q.section.as_ref().is_none_or(|sec|&t.section==sec)).map(|t| {let mut value=content::task_public(t); if t.id.starts_with("pronunciation-") {value["exam"]=json!(q.exam);value["shared"]=json!(true);} value}).collect::<Vec<_>>()}),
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
    _: CurrentUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let task = s.library.task(&id).ok_or_else(ApiError::not_found)?;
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

pub fn grade(task: &Task, text: &str, duration: u32, library: &content::Library) -> Value {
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
        "although", "because", "whereas", "which", "who", "if", "unless", "while",
    ]
    .iter()
    .filter(|p| words.iter().any(|w| w == **p))
    .count();
    let academic = words
        .iter()
        .filter(|w| library.word(w).is_some_and(|entry| entry.level >= 3))
        .count();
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
        let occurrences = lower.matches(original).count();
        if occurrences > 0 {
            errors.push(json!({"category":category,"original":original,"correction":correction,"explanation_vi":explanation,"count":occurrences}));
        }
    }
    let commas = sentences
        .iter()
        .filter(|s| s.contains(", I ") || s.contains(", it is ") || s.contains(", they "))
        .count();
    if commas > 0 {
        errors.push(json!({"category":"sentence_boundary","original":"Hai mệnh đề có thể nối bằng dấu phẩy","correction":"Kiểm tra; dùng dấu chấm, chấm phẩy hoặc liên từ phù hợp","explanation_vi":"Đây là tín hiệu cần tự kiểm tra, không phải kết luận lỗi ngữ pháp.","count":commas}));
    }
    let expected = task.min_words.unwrap_or(if task.skill == Skill::Speaking {
        40
    } else {
        100
    }) as usize;
    let coverage = (count as f64 / expected.max(1) as f64).min(1.0);
    let penalty = errors
        .iter()
        .map(|e| e["count"].as_u64().unwrap_or(0))
        .sum::<u64>() as f64
        * 0.25;
    let lex = (3.5 + (lexical / 60.0).min(3.0) + ((unique as f64 / count.max(1) as f64) * 0.5))
        .clamp(1.0, 8.0);
    let grammar = (4.0 + complex.min(4) as f64 * 0.45 + variance.sqrt().min(10.0) * 0.08 - penalty)
        .clamp(1.0, 8.0);
    let coherence = (3.5 + linking.min(5) as f64 * 0.45 + if paragraphs >= 3 { 0.75 } else { 0.0 })
        .clamp(1.0, 8.0);
    let response = (2.5
        + coverage * 3.5
        + if task.section == "task1_academic" && overview {
            0.5
        } else {
            0.0
        })
    .clamp(1.0, 8.0);
    let floor = if count < 10 { 1.0 } else { 9.0 };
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
    for error in &errors {
        if let (Some(a), Some(b)) = (error["original"].as_str(), error["correction"].as_str())
            && a.len() < 40
        {
            revised = revised.replace(a, b)
        }
    }
    let read_aloud = if task.section == "s_read_aloud" {
        Some(word_diff(
            task.data.as_deref().unwrap_or(&task.prompt),
            text,
        ))
    } else {
        None
    };
    json!({"metrics":{"word_count":count,"paragraphs":paragraphs,"sentences":sentences.len(),"average_sentence_words":average,"sentence_length_stddev":variance.sqrt(),"unique_words":unique,"mtld":lexical,"academic_word_ratio":academic as f64/count.max(1) as f64,"linking_phrases":linking,"complex_structure_signals":complex,"has_overview":overview,"wpm":wpm,"fillers":fillers,"duration_sec":duration,"read_aloud":read_aloud},"heuristic":{"estimated":true,"scale":"IELTS-like text rubric; TOEIC is not converted to official S/W score","criteria":criteria,"band_range":range(aggregate),"feedback_vi":feedback,"errors":errors,"focused_errors":[],"corrected_text":revised,"upgraded_text":Value::Null,"next_exercises":["Sửa lại một đoạn tập trung vào nhóm lỗi thường gặp.","Viết hoặc nói lại cùng ý bằng hai collocation mới.","Đối chiếu bài mẫu sau nộp, rồi nộp bản sửa."]}})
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
    {
        return Err(ApiError::bad_request(
            "Bài cần nội dung, tối đa 30000 byte; thời lượng tối đa 4 giờ",
        ));
    }
    if task.skill == Skill::Speaking && i.duration_sec.unwrap_or(0) == 0 {
        return Err(ApiError::bad_request("Nhập thời lượng nói lớn hơn 0"));
    }
    let mut result = grade(task, &i.text, i.duration_sec.unwrap_or(0), &s.library);
    result["heuristic"]["self_review"] = json!(i.self_review);
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let profile: Option<String> = tx
        .query_row("SELECT exam FROM profiles WHERE user_id=?1", [u], |r| {
            r.get(0)
        })
        .optional()?;
    let shared = task.id.starts_with("pronunciation-");
    if shared && i.diagnostic {
        return Err(ApiError::bad_request(
            "Bài phát âm chung không dùng làm chẩn đoán kỳ thi",
        ));
    }
    if profile.is_none() || (!shared && profile.as_deref() != Some(task.exam.as_str())) {
        return Err(ApiError::bad_request("Lưu hồ sơ đúng kỳ thi trước khi nộp"));
    }
    let submission_exam = if shared {
        profile.as_deref().unwrap_or(task.exam.as_str())
    } else {
        task.exam.as_str()
    };
    let parent = if let Some(id) = i.parent_id {
        Some(tx.query_row("SELECT metrics_json,heuristic_json FROM submissions WHERE id=?1 AND user_id=?2 AND task_id=?3",params![id,u,i.task_id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?.ok_or_else(ApiError::not_found)?)
    } else {
        None
    };
    let all_errors = result["heuristic"]["errors"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for e in &all_errors {
        tx.execute("INSERT INTO error_profile(user_id,category,count) VALUES(?1,?2,?3) ON CONFLICT(user_id,category) DO UPDATE SET count=count+excluded.count",params![u,e["category"].as_str().unwrap_or("other"),e["count"].as_i64().unwrap_or(1)])?;
    }
    let profile_errors = {
        let mut st = tx.prepare(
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
            _ => "Tách hai mệnh đề: The service is fast, I use it daily. Ghép lại bằng because hoặc so."
        }).collect::<Vec<_>>());
    }
    result["error_profile"] = json!(profile_errors);
    tx.execute("INSERT INTO submissions(user_id,task_id,exam,skill,section,text,duration_sec,metrics_json,heuristic_json,parent_id,diagnostic) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",params![u,task.id,submission_exam,task.skill.as_str(),task.section,i.text,i.duration_sec,result["metrics"].to_string(),result["heuristic"].to_string(),i.parent_id,i.diagnostic])?;
    let id = tx.last_insert_rowid();
    if i.diagnostic {
        let low = result["heuristic"]["band_range"]["low"]
            .as_f64()
            .unwrap_or(0.0);
        let high = result["heuristic"]["band_range"]["high"]
            .as_f64()
            .unwrap_or(0.0);
        let value = (low + high) / 2.0;
        let sql = if task.skill == Skill::Writing {
            "UPDATE profiles SET est_writing=?1 WHERE user_id=?2 AND exam=?3"
        } else {
            "UPDATE profiles SET est_speaking=?1 WHERE user_id=?2 AND exam=?3"
        };
        tx.execute(sql, params![value, u, task.exam.as_str()])?;
        update_diagnostic(&tx, u)?;
    }
    tx.execute("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),i.duration_sec.unwrap_or(60).min(7200)])?;
    tx.commit()?;
    result["id"] = json!(id);
    result["task"] = content::task_public(task);
    result["task"]["exam"] = json!(submission_exam);
    result["task"]["shared"] = json!(shared);
    result["text"] = json!(i.text);
    result["samples"] = json!(task.samples);
    result["parent_id"] = json!(i.parent_id);
    result["comparison"]=parent.map(|(metrics,heuristic)|json!({"before_metrics":serde_json::from_str::<Value>(&metrics).unwrap_or(Value::Null),"before_heuristic":serde_json::from_str::<Value>(&heuristic).unwrap_or(Value::Null),"after_metrics":result["metrics"],"after_heuristic":result["heuristic"]})).unwrap_or(Value::Null);
    Ok(Json(result))
}
pub fn update_diagnostic(c: &rusqlite::Connection, u: i64) -> Result<(), rusqlite::Error> {
    c.execute("UPDATE profiles SET diagnostic_done=(est_listening IS NOT NULL AND est_reading IS NOT NULL AND est_writing IS NOT NULL AND est_speaking IS NOT NULL) WHERE user_id=?1",[u])?;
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
    );
    let record:Option<SubmissionRecord>=c.query_row("SELECT task_id,text,metrics_json,heuristic_json,ai_json,parent_id,created_at,exam FROM submissions WHERE id=?1 AND user_id=?2",params![id,u],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?))).optional()?;
    let (t, text, metrics, heuristic, ai, parent, created, exam) =
        record.ok_or_else(ApiError::not_found)?;
    let task = s.library.task(&t).ok_or_else(ApiError::not_found)?;
    let mut public_task = content::task_public(task);
    public_task["exam"] = json!(exam);
    public_task["shared"] = json!(task.id.starts_with("pronunciation-"));
    Ok(
        json!({"id":id,"text":text,"task":public_task,"samples":task.samples,"metrics":serde_json::from_str::<Value>(&metrics)?,"heuristic":serde_json::from_str::<Value>(&heuristic)?,"ai":ai.map(|v|serde_json::from_str::<Value>(&v)).transpose()?,"parent_id":parent,"created_at":created}),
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
    let mut st=c.prepare("SELECT id,task_id,exam,skill,section,parent_id,created_at,metrics_json,heuristic_json FROM submissions WHERE user_id=?1 ORDER BY id DESC LIMIT 100")?;
    let rows=st.query_map([u],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"task_id":r.get::<_,String>(1)?,"exam":r.get::<_,String>(2)?,"skill":r.get::<_,String>(3)?,"section":r.get::<_,String>(4)?,"parent_id":r.get::<_,Option<i64>>(5)?,"created_at":r.get::<_,String>(6)?,"metrics":serde_json::from_str::<Value>(&r.get::<_,String>(7)?).unwrap_or(Value::Null),"heuristic":serde_json::from_str::<Value>(&r.get::<_,String>(8)?).unwrap_or(Value::Null)})))?.collect::<Result<Vec<_>,_>>()?;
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
}
