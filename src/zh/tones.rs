//! Tone drills logged to `zh_tone_log` (Đợt 1C).
use axum::{Json, extract::State};
use serde_json::Value;

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
};

/// `GET /api/zh/tones`: next tone drill (listen → pick tone, type pinyin, speak).
pub async fn drill(
    State(_s): State<AppState>,
    CurrentUser(_u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    Err(super::not_ready())
}

/// `POST /api/zh/tones/answer`: grade one answer and append to `zh_tone_log`.
pub async fn answer(
    State(_s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Json(_input): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    Err(super::not_ready())
}
