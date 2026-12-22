//! HSK word list and character card API (Đợt 1C).
use axum::{
    Json,
    extract::{Path, State},
};
use serde_json::Value;

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
};

/// `GET /api/zh/words?level=&q=`: HSK words of the active language with progress.
pub async fn words(
    State(_s): State<AppState>,
    CurrentUser(_u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    Err(super::not_ready())
}

/// `GET /api/zh/hanzi/{ch}`: one character from content/zh/hanzi/chars.json.
pub async fn hanzi(
    State(_s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Path(_ch): Path<String>,
) -> Result<Json<Value>, ApiError> {
    Err(super::not_ready())
}
