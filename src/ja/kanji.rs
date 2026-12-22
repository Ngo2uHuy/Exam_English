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
}
