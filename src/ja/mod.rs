//! Japanese (JLPT N5–N1) code, JAPANESE_PLAN.md. Shared files only hold hook points into
//! these modules so later waves can work here in parallel.
//! J0A: kana, ruby, kanji, text (char count), validate + `/api/ja/levels`. Later waves add
//! reading, conjugate, vocab_api, kana_drill, lookup, blueprint and grade next to them.

pub mod blueprint;
pub mod conjugate;
pub mod dictation;
pub mod kana;
pub mod kana_drill;
pub mod kanji;
pub mod lookup;
pub mod reading;
pub mod ruby;
pub mod text;
pub mod validate;
pub mod vocab_api;

use axum::{
    Json, Router,
    extract::State,
    routing::{get, post},
};
use serde_json::{Map, Value, json};

use crate::api::{ApiError, AppState};
use crate::auth::CurrentUser;

/// Difficulty rank of a JLPT level: N5 → 1 … N1 → 5. JLPT counts down, so every
/// "content ≤ target" comparison goes through this instead of comparing N directly.
pub fn rank(n: u8) -> u8 {
    6u8.saturating_sub(n)
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/ja/levels", get(levels))
        .route("/api/ja/words", get(vocab_api::words))
        .route("/api/ja/lookup", get(lookup::lookup))
        .route("/api/ja/kanji/{ch}", get(kanji::kanji))
        .route("/api/ja/kana", get(kana_drill::drill))
        .route("/api/ja/kana/answer", post(kana_drill::answer))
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
