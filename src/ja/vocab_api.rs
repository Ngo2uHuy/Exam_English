//! JLPT word list API (J1C).
use axum::{
    Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    kana,
    text::{normalize_ja, normalize_romaji},
};
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    courses::CourseWord,
    topics::fold_search,
};

/// Compact word card shared by the kanji and lookup responses.
pub(crate) fn entry_json(w: &CourseWord) -> Value {
    let j = w.ja.as_ref();
    json!({"id":w.id,"term":w.term,"kana":j.map(|j|&j.kana),"hanviet":j.and_then(|j|j.hanviet.as_ref()),"jlpt":j.map(|j|j.jlpt),"pos":j.map(|j|&j.pos),"meaning_vi":w.meaning_vi})
}

#[derive(Deserialize)]
pub struct WordsQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    level: Option<u8>,
    #[serde(default)]
    offset: usize,
    #[serde(default)]
    limit: Option<usize>,
}

/// Does `w` match the query by kanji, kana (either script), romaji (Hepburn/kunrei/wāpuro,
/// macrons optional), Hán Việt or Vietnamese meaning?
fn matches(w: &CourseWord, q: &str) -> bool {
    let Some(j) = &w.ja else { return false };
    if j.is_kanji() {
        return false;
    }
    let nq = normalize_ja(q);
    if nq.is_empty() {
        return true;
    }
    if w.term.contains(&nq) || j.alt.iter().any(|a| a.contains(&nq)) {
        return true;
    }
    let needles: Vec<String> = if kana::all_kana(&nq) {
        vec![kana::to_hiragana(&nq)]
    } else {
        kana::romaji_to_kana_all(&normalize_romaji(q))
            .into_iter()
            .filter(|k| kana::all_kana(k))
            .collect()
    };
    let hay = kana::to_hiragana(&j.kana);
    let hay_long = kana::expand_choon(&hay);
    let folded = fold_search(q.trim());
    needles
        .iter()
        .any(|n| hay.contains(n) || hay_long.contains(n))
        || j.hanviet
            .as_ref()
            .is_some_and(|h| fold_search(h).contains(&folded))
        || fold_search(&w.meaning_vi).contains(&folded)
}

/// `GET /api/ja/words?level=&q=&offset=&limit=`: JLPT words with the learner's progress.
pub async fn words(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<WordsQuery>,
) -> Result<Json<Value>, ApiError> {
    if q.level.is_some_and(|l| !(1..=5).contains(&l)) {
        return Err(ApiError::bad_request("level phải từ 1 đến 5"));
    }
    if q.q.chars().count() > 100 {
        return Err(ApiError::bad_request("Từ khóa quá dài"));
    }
    // Only punctuation, symbols or emoji: nothing to search for, not "everything".
    if !q.q.trim().is_empty() && !q.q.chars().any(char::is_alphanumeric) {
        return Ok(Json(json!({"lang":"ja","total":0,"words":[]})));
    }
    let progress = crate::courses::learning_progress(&s.db.conn(), u)?;
    let found: Vec<_> = s
        .library
        .course_words
        .iter()
        .filter(|w| {
            s.library.course_word_lang(w) == "ja"
                && q.level
                    .is_none_or(|l| w.ja.as_ref().is_some_and(|j| j.jlpt == l))
                && matches(w, &q.q)
        })
        .collect();
    let rows: Vec<_> = found
        .iter()
        .skip(q.offset)
        .take(q.limit.unwrap_or(50).clamp(1, 200))
        .map(|w| {
            let mut v = json!(w);
            v["progress"] = progress.get(&w.id).cloned().unwrap_or(Value::Null);
            v
        })
        .collect();
    Ok(Json(json!({"lang":"ja","total":found.len(),"words":rows})))
}
