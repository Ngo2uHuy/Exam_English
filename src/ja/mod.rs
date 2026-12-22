//! Japanese (JLPT N5–N1) code, JAPANESE_PLAN.md. Shared files only hold hook points into
//! these modules so later waves can work here in parallel.
//! J0A: kana, ruby, kanji, text (char count), validate + `/api/ja/levels`. Later waves add
//! reading, conjugate, vocab_api, kana_drill, lookup, blueprint and grade next to them.

pub mod kana;
pub mod kanji;
pub mod ruby;
pub mod text;
pub mod validate;

use axum::{Json, Router, extract::State, routing::get};
use serde_json::{Map, Value, json};

use crate::api::{ApiError, AppState};
use crate::auth::CurrentUser;

/// Difficulty rank of a JLPT level: N5 → 1 … N1 → 5. JLPT counts down, so every
/// "content ≤ target" comparison goes through this instead of comparing N directly.
pub fn rank(n: u8) -> u8 {
    6u8.saturating_sub(n)
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/ja/levels", get(levels))
}

/// `{kanji:{"食":5,…}}` for the "only above my level" furigana mode.
async fn levels(State(s): State<AppState>, _u: CurrentUser) -> Result<Json<Value>, ApiError> {
    let kanji: Map<String, Value> = s
        .library
        .ja_kanji
        .iter()
        .map(|k| (k.char.clone(), json!(k.jlpt)))
        .collect();
    Ok(Json(json!({ "kanji": kanji })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn rank_reverses_jlpt_levels() {
        assert_eq!((super::rank(5), super::rank(1)), (1, 5));
        assert!(super::rank(3) > super::rank(4));
    }
}
