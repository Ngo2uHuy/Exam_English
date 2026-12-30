//! Kanji table `content/ja/kanji/kanji.json` (key `ja_kanji`, JAPANESE_PLAN.md §2.2).
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JaKanji {
    pub char: String,
    /// JLPT N 1..5.
    pub jlpt: u8,
    #[serde(default)]
    pub joyo: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grade: Option<u8>,
    pub strokes: u8,
    /// Kangxi radical number 1..214.
    pub radical: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radical_vi: Option<String>,
    /// On readings in katakana.
    #[serde(default)]
    pub on: Vec<String>,
    /// Kun readings in hiragana, okurigana after a dot: `た.べる`.
    #[serde(default)]
    pub kun: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hanviet: Option<String>,
    /// Hán Việt per On reading when it differs from `hanviet` (楽: ガク → nhạc).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub on_hv: BTreeMap<String, String>,
    #[serde(default)]
    pub meaning_vi: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "crate::content::SrcMap::is_empty")]
    pub src: crate::content::SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
}

use axum::{
    Json,
    extract::{Path, State},
};
use serde_json::{Value, json};

use super::{kana, vocab_api::entry_json};
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
};

/// Comparison key of a reading: no okurigana dot or hyphen, hiragana (イ and い are the same).
pub fn reading_key(r: &str) -> String {
    kana::to_hiragana(&r.replace(['.', '-', '・', ' '], ""))
}

/// Every reading of a kanji as stored (on in katakana, kun with a dot before okurigana).
pub fn readings(k: &JaKanji) -> impl Iterator<Item = &String> {
    k.on.iter().chain(&k.kun)
}

/// `(own, others)` readings for the "pick the reading" card: `others` are distinct from every
/// reading of `ch`, so any listed `own` reading is the only right kind of option.
pub fn reading_choices(table: &[JaKanji], ch: &str) -> Option<(Vec<String>, Vec<String>)> {
    let k = table.iter().find(|k| k.char == ch)?;
    let own: Vec<String> = readings(k).cloned().collect();
    if own.is_empty() {
        return None;
    }
    let keys: Vec<String> = own.iter().map(|r| reading_key(r)).collect();
    let mut others: Vec<String> = Vec::new();
    for r in table.iter().filter(|o| o.char != ch).flat_map(readings) {
        let key = reading_key(r);
        if !keys.contains(&key) && !others.iter().any(|o| reading_key(o) == key) {
            others.push(r.clone());
        }
    }
    Some((own, others))
}

/// `GET /api/ja/kanji/{ch}`: one kanji from content/ja/kanji/kanji.json plus words using it.
pub async fn kanji(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Path(ch): Path<String>,
) -> Result<Json<Value>, ApiError> {
    if ch.chars().count() != 1 || !crate::cjk::text::has_han(&ch) {
        return Err(ApiError::bad_request("Chỉ tra một chữ kanji"));
    }
    let card = s
        .library
        .ja_kanji
        .iter()
        .find(|k| k.char == ch)
        .ok_or_else(ApiError::not_found)?;
    let mut used: Vec<_> = s
        .library
        .course_words
        .iter()
        .filter(|w| w.ja.as_deref().is_some_and(|j| !j.is_kanji()) && w.term.contains(&ch))
        .collect();
    // Easier levels first (N5 before N1).
    used.sort_by_key(|w| std::cmp::Reverse(w.ja.as_deref().map_or(0, |j| j.jlpt)));
    Ok(Json(json!({
        "kanji":card,"total_words":used.len(),
        "words":used.into_iter().take(30).map(entry_json).collect::<Vec<_>>()
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn k(ch: &str, on: &[&str], kun: &[&str]) -> JaKanji {
        serde_json::from_value(json!({"char":ch,"jlpt":5,"strokes":9,"radical":9,
            "on":on,"kun":kun,"meaning_vi":"x","status":"draft"}))
        .unwrap()
    }

    #[test]
    fn reading_choices_exclude_own_readings() {
        let table = [
            k("食", &["ショク"], &["た.べる"]),
            k("人", &["ジン", "ニン"], &["ひと"]),
            k("会", &["カイ"], &["あ.う", "しょく"]),
        ];
        let (own, others) = reading_choices(&table, "食").unwrap();
        assert_eq!(own, ["ショク", "た.べる"]);
        assert!(others.contains(&"ジン".to_string()) && others.contains(&"あ.う".to_string()));
        assert!(
            !others.iter().any(|o| reading_key(o) == "しょく"),
            "same sound as ショク is not a distractor"
        );
        assert_eq!(reading_key("た.べる"), "たべる");
        assert!(reading_choices(&table, "山").is_none());
    }
}
