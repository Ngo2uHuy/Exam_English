//! Chinese (HSK 3.0) code. Shared files only hold hook points into these modules, so the
//! later waves can work here in parallel without touching api.rs or main.rs.
//! Owners: pinyin/text → 1B, vocab_api/tones → 1C, lookup → 2B, grade → 3A, blueprint → 4A.

pub mod blueprint;
pub mod grade;
pub mod hanzi;
pub mod lookup;
pub mod pinyin;
pub mod text;
pub mod tones;
pub mod validate;
pub mod vocab_api;

use axum::{
    Router,
    routing::{get, post},
};

use crate::api::{ApiError, AppState};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/zh/words", get(vocab_api::words))
        .route("/api/zh/hanzi/{ch}", get(vocab_api::hanzi))
        .route("/api/zh/lookup", get(lookup::lookup))
        .route("/api/zh/tones", get(tones::drill))
        .route("/api/zh/tones/answer", post(tones::answer))
}

/// Endpoints reserved in the router before their wave lands.
pub(crate) fn not_ready() -> ApiError {
    ApiError(
        axum::http::StatusCode::NOT_IMPLEMENTED,
        "Tính năng tiếng Trung này chưa sẵn sàng".into(),
    )
}
