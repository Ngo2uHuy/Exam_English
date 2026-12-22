//! Tap-to-look-up for graded reading (Đợt 2B): max-match segmentation over the HSK lexicon.
use axum::{Json, extract::State};
use serde_json::Value;

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
};

/// `GET /api/zh/lookup?q=`: entries starting at the tapped character.
pub async fn lookup(
    State(_s): State<AppState>,
    CurrentUser(_u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    Err(super::not_ready())
}
