//! Self-correction queue: the learner rewrites their own wrong sentences before seeing the answer,
//! then again after 1, 3 and 7 days. Focused feedback (PLAN.md "Viết") needs the learner to
//! produce the fix, not only read it.
use axum::{
    Json, Router,
    extract::{Path, State},
    routing::{get, post},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    db, english_rules,
    learning::{tokens, word_diff},
};

/// Sentences kept per submission: a few focused fixes, never every mistake.
const PER_SUBMISSION: usize = 5;
const MAX_SENTENCE: usize = 400;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/corrections", get(due))
        .route("/api/corrections/{id}/answer", post(answer))
}

/// One mistake quoted from the text with its replacement.
pub struct Fix<'a> {
    pub category: &'a str,
    pub original: &'a str,
    pub corrected: &'a str,
    pub explanation_vi: &'a str,
}

#[derive(Debug, PartialEq)]
struct Row {
    category: &'static str,
    sentence: String,
    expected: String,
    explanation_vi: String,
}

/// Groups the fixes by the sentence they sit in, so one exercise asks for one whole sentence.
fn rows(text: &str, fixes: &[Fix]) -> Vec<Row> {
    let lower = text.to_ascii_lowercase();
    let mut out: Vec<Row> = Vec::new();
    for f in fixes {
        let quote = f.original.trim();
        if quote.is_empty() || quote == f.corrected.trim() {
            continue;
        }
        let Some(at) = text
            .find(quote)
            .or_else(|| lower.find(&quote.to_ascii_lowercase()))
        else {
            continue;
        };
        let stop = ['.', '!', '?', '\n'];
        let start = text[..at].rfind(stop).map_or(0, |i| i + 1);
        let tail = at + quote.len();
        // A quote that already ends its sentence must not pull in the next one.
        let end = if text[at..tail].ends_with(stop) {
            tail
        } else {
            text[tail..].find(stop).map_or(text.len(), |i| tail + i + 1)
        };
        let sentence = text[start..end].trim();
        if sentence.len() > MAX_SENTENCE {
            continue;
        }
        let found = &text[at..tail];
        match out.iter().position(|r| r.sentence == sentence) {
            Some(k) => {
                let r = &mut out[k];
                if r.expected.contains(found) {
                    r.expected = r.expected.replacen(found, f.corrected.trim(), 1);
                    if !r.explanation_vi.contains(f.explanation_vi) {
                        r.explanation_vi = format!("{} {}", r.explanation_vi, f.explanation_vi);
                    }
                }
            }
            None if out.len() < PER_SUBMISSION => out.push(Row {
                category: english_rules::category(f.category),
                sentence: sentence.to_string(),
                expected: sentence.replacen(found, f.corrected.trim(), 1),
                explanation_vi: f.explanation_vi.to_string(),
            }),
            None => {}
        }
    }
    // Punctuation-only fixes cannot be graded by words.
    out.retain(|r| tokens(&r.sentence) != tokens(&r.expected) && !tokens(&r.expected).is_empty());
    out
}

/// Stores the exercises of one submission. The AI sees more context than the offline rules, so
/// its version of a sentence replaces theirs and never the other way round.
pub fn record(
    c: &Connection,
    u: i64,
    submission: i64,
    text: &str,
    fixes: &[Fix],
    source: &str,
) -> rusqlite::Result<()> {
    for r in rows(text, fixes) {
        c.execute_cached(
            "INSERT INTO corrections(user_id,submission_id,source,category,sentence,expected,explanation_vi,due_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
             ON CONFLICT(user_id,sentence) DO UPDATE SET submission_id=excluded.submission_id,
               category=CASE WHEN excluded.source='ai' OR source='offline' THEN excluded.category ELSE category END,
               expected=CASE WHEN excluded.source='ai' OR source='offline' THEN excluded.expected ELSE expected END,
               explanation_vi=CASE WHEN excluded.source='ai' OR source='offline' THEN excluded.explanation_vi ELSE explanation_vi END,
               source=CASE WHEN excluded.source='ai' THEN 'ai' ELSE source END,
               stage=0,resolved=0,due_at=excluded.due_at",
            params![u, submission, source, r.category, r.sentence, r.expected, r.explanation_vi, db::after_days(1)],
        )?;
    }
    Ok(())
}

fn list(c: &Connection, sql: &str, args: impl rusqlite::Params) -> rusqlite::Result<Vec<Value>> {
    let mut st = c.prepare_cached(sql)?;
    st.query_map(args, |r| {
        let category: String = r.get(1)?;
        Ok(json!({"id":r.get::<_,i64>(0)?,"category_vi":english_rules::label_vi(&category),
            "sentence":r.get::<_,String>(2)?,"stage":r.get::<_,i64>(3)?,"due_at":r.get::<_,String>(4)?}))
    })?
    .collect()
}

/// Open exercises of one submission; the answer stays on the server until the learner tries.
pub fn of_submission(c: &Connection, u: i64, submission: i64) -> rusqlite::Result<Vec<Value>> {
    list(
        c,
        "SELECT id,category,sentence,stage,due_at FROM corrections WHERE user_id=?1 AND submission_id=?2 AND resolved=0 ORDER BY id",
        params![u, submission],
    )
}

/// Corrections belong to English whatever the exam (TOEIC or IELTS).
pub fn due_count(c: &Connection, u: i64) -> rusqlite::Result<i64> {
    c.query_row_cached(
        "SELECT COUNT(*) FROM corrections WHERE user_id=?1 AND resolved=0 AND due_at<=?2",
        params![u, db::today()],
        |r| r.get(0),
    )
}

async fn due(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    if crate::api::active_exam(&c, u)?.is_some_and(|e| e.lang() != "en") {
        return Ok(Json(json!({"corrections":[]})));
    }
    let rows = list(
        &c,
        "SELECT id,category,sentence,stage,due_at FROM corrections WHERE user_id=?1 AND resolved=0 AND due_at<=?2 ORDER BY due_at,id LIMIT 20",
        params![u, db::today()],
    )?;
    Ok(Json(json!({"corrections":rows})))
}

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Verdict {
    /// The learner compared both versions and judges their own different wording correct.
    MineOk,
    Wrong,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    text: String,
    stage: i64,
    /// Sent with the second request, after a different wording was shown next to the answer.
    verdict: Option<Verdict>,
}

async fn answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<Answer>,
) -> Result<Json<Value>, ApiError> {
    if i.text.trim().is_empty() || i.text.len() > 2000 {
        return Err(ApiError::bad_request("Nhập câu đã sửa, tối đa 2000 byte"));
    }
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let (sentence, expected, why, stage, due_at): (String, String, String, i64, String) = tx
        .query_row_cached(
            "SELECT sentence,expected,explanation_vi,stage,due_at FROM corrections WHERE id=?1 AND user_id=?2 AND resolved=0",
            params![id, u],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?
        .ok_or_else(ApiError::not_found)?;
    if stage != i.stage {
        return Err(ApiError::bad_request("Phiên ôn đã thay đổi; tải lại"));
    }
    let typed = tokens(&i.text);
    let exact = typed == tokens(&expected);
    // Resubmitting the wrong sentence unchanged is never an accepted alternative.
    let correct = exact || (i.verdict == Some(Verdict::MineOk) && typed != tokens(&sentence));
    // Several wordings can fix one sentence, so a mismatch waits for the learner's verdict.
    let settled = exact || i.verdict.is_some();
    // Trying again right after the essay is practice; only a due review moves the schedule.
    let moves = settled && due_at.as_str() <= db::today().as_str();
    let (next, due_at) = match (moves, correct) {
        (false, _) => (stage, due_at),
        (true, true) => (stage + 1, db::after_days(if stage == 0 { 3 } else { 7 })),
        (true, false) => (0, db::after_days(1)),
    };
    if moves {
        tx.execute_cached(
            "UPDATE corrections SET stage=?1,due_at=?2,resolved=?3 WHERE id=?4 AND user_id=?5",
            params![next, due_at, next >= 3, id, u],
        )?;
    }
    tx.commit()?;
    Ok(Json(json!({
        "correct":correct,"settled":settled,"expected":expected,"explanation_vi":why,"stage":next,"due_at":due_at,
        "resolved":next>=3,"diff":word_diff(&expected,&i.text),
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fix<'a>(original: &'a str, corrected: &'a str) -> Fix<'a> {
        Fix {
            category: "agreement",
            original,
            corrected,
            explanation_vi: "vì",
        }
    }

    #[test]
    fn one_exercise_per_sentence_with_every_fix_applied() {
        let text = "I am fine. She have a informations, and he go home! Bye.";
        let got = rows(
            text,
            &[
                fix("She have", "She has"),
                fix("a informations", "information"),
                fix("he go", "he goes"),
                fix("not in the text", "x"),
                fix("Bye", "Bye,"),
            ],
        );
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].sentence, "She have a informations, and he go home!");
        assert_eq!(got[0].expected, "She has information, and he goes home!");
    }

    #[test]
    fn quotes_survive_unicode_case_and_sentence_ends() {
        let got = rows("Café is nice. people is kind.", &[fix("People is kind.", "People are kind.")]);
        assert_eq!(got[0].sentence, "people is kind.");
        assert_eq!(got[0].expected, "People are kind.");
        assert!(rows(&"a ".repeat(300), &[fix("a a", "b")]).is_empty());
    }
}
