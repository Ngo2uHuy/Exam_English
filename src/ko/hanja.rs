//! Hanja table `content/ko/hanja/hanja.json` (key `ko_hanja`, KOREAN_PLAN.md §2.2), checked by
//! `validate::hanja` before it is parsed here.
use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{Path, State},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KoHanja {
    pub ch: String,
    /// Korean readings, one syllable each.
    pub readings: Vec<String>,
    /// 훈음 as libhangul writes it (`배울 학`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hun: Option<String>,
    #[serde(default)]
    pub hanviet: Vec<String>,
    /// Lowest TOPIK 급 of the words using it.
    pub level: u8,
    /// Ids of the course words using it.
    pub words: Vec<String>,
    #[serde(default)]
    pub src: BTreeMap<String, String>,
}

/// `GET /api/ko/hanja/{ch}`: `{ch, readings, hun, hanviet, level, words:[{id, term, meaning_vi}]}`.
pub async fn hanja(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Path(ch): Path<String>,
) -> Result<Json<Value>, ApiError> {
    if ch.chars().count() != 1 || !crate::cjk::text::has_han(&ch) {
        return Err(ApiError::bad_request("Chỉ tra một chữ Hán"));
    }
    let h = s
        .library
        .ko_hanja
        .iter()
        .find(|h| h.ch == ch)
        .ok_or_else(ApiError::not_found)?;
    let words: Vec<Value> = h
        .words
        .iter()
        .filter_map(|id| s.library.course_word(id))
        .map(|w| json!({"id":w.id,"term":w.term,"meaning_vi":w.meaning_vi,"level":w.ko.as_deref().map(|k|k.topik)}))
        .collect();
    Ok(Json(json!({
        "ch":h.ch,"readings":h.readings,"hun":h.hun,"hanviet":h.hanviet,"level":h.level,"words":words
    })))
}
