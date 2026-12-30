//! Character table `content/zh/hanzi/chars.json` (key `zh_chars`, CHINESE_PLAN.md §2.2).
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ZhChar {
    pub char: String,
    pub strokes: u8,
    /// Kangxi radical number 1..214.
    pub radical: u16,
    #[serde(default)]
    pub radical_vi: Option<String>,
    #[serde(default)]
    pub readings: Vec<Reading>,
    #[serde(default)]
    pub trad: Vec<String>,
    #[serde(default)]
    pub hsk_read: Option<u8>,
    #[serde(default)]
    pub hsk_write: Option<u8>,
    pub status: String,
    #[serde(default, skip_serializing_if = "crate::content::SrcMap::is_empty")]
    pub src: crate::content::SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reading {
    pub pinyin: String,
    #[serde(default)]
    pub hanviet: Option<String>,
}
