//! Korean (TOPIK 1–6) code, KOREAN_PLAN.md. Shared files only hold hook points into these
//! modules so later waves can work here in parallel.
//! K0A: validate + `/api/ko/levels`. K1B: hangul, romaja, pron, text, grade. K1C: drill
//! (Hangul table, drill, pron API), vocab_api, hanja. K2C: dictation, lookup, conjugate. Later
//! waves add blueprint and writing next to them.

pub mod blueprint;
pub mod conjugate;
pub mod dictation;
pub mod drill;
pub mod grade;
pub mod hangul;
pub mod hanja;
pub mod lookup;
pub mod pron;
pub mod romaja;
pub mod text;
pub mod validate;
pub mod vocab_api;

use axum::{
    Json, Router,
    extract::State,
    routing::{get, post},
};
use serde_json::{Value, json};

use crate::api::{ApiError, AppState};
use crate::auth::CurrentUser;
use crate::content::Exam;

/// TOPIK I covers 급 1–2, TOPIK II 급 3–6.
pub fn paper(level: u8) -> &'static str {
    if level <= 2 { "I" } else { "II" }
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/ko/levels", get(levels))
        .route("/api/ko/words", get(vocab_api::words))
        .route("/api/ko/hangul", get(drill::table))
        .route("/api/ko/drill", get(drill::drill))
        .route("/api/ko/drill/answer", post(drill::answer))
        .route("/api/ko/pron", get(drill::pronounce))
        .route("/api/ko/hanja/{ch}", get(hanja::hanja))
        .route("/api/ko/lookup", get(lookup::lookup))
        .route("/api/ko/conjugate", get(conjugate::endpoint))
        .route("/api/ko/dictation", post(dictation::endpoint))
}

/// `[{level, paper, words, grammar, items, reviewed}]` for 급 1–6, so the shell can show how
/// much content each level has before later waves fill it in.
async fn levels(State(s): State<AppState>, _u: CurrentUser) -> Result<Json<Value>, ApiError> {
    let lib = &s.library;
    let rows: Vec<Value> = (1..=6u8)
        .map(|level| {
            let words = lib
                .course_words
                .iter()
                .filter_map(|w| w.ko.as_deref())
                .filter(|k| k.topik == level);
            let (words, reviewed) = words.fold((0, 0), |(n, r), k| {
                (n + 1, r + usize::from(k.status == "reviewed"))
            });
            let grammar = lib
                .grammar_topics
                .iter()
                .filter(|t| t.lang == "ko" && t.topik == Some(level))
                .count();
            let items = lib
                .items
                .iter()
                .filter(|i| i.exam == Exam::Topik && i.topik_level == Some(level))
                .count();
            json!({"level":level,"paper":paper(level),"words":words,"grammar":grammar,"items":items,"reviewed":reviewed})
        })
        .collect();
    Ok(Json(Value::Array(rows)))
}

#[cfg(test)]
mod tests {
    #[test]
    fn levels_split_into_two_papers() {
        assert_eq!(
            (1..=6).map(super::paper).collect::<Vec<_>>(),
            ["I", "I", "II", "II", "II", "II"]
        );
    }
}
