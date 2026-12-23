//! Tap-to-look-up for graded reading (Đợt 2B): max-match segmentation over the HSK lexicon.
//! Segmentation is `zh::text::Lexicon`; `matches_at` also lists shorter matches for a tap.
use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    courses::CourseWord,
    zh::{
        text::{CharDiff, Lexicon},
        vocab_api::entry_json,
    },
};

#[derive(Deserialize)]
pub struct LookupQuery {
    #[serde(default)]
    q: String,
    /// Character index of the tap; without it the whole text is segmented.
    #[serde(default)]
    at: Option<usize>,
}

struct Dict<'a> {
    by_text: HashMap<&'a str, Vec<&'a CourseWord>>,
    max_len: usize,
    seg: Lexicon,
}

fn lexicon(lib: &crate::content::Library) -> Dict<'_> {
    let mut by_text: HashMap<&str, Vec<&CourseWord>> = HashMap::new();
    for w in lib
        .course_words
        .iter()
        .filter(|w| w.zh.is_some() && !w.is_handwriting())
    {
        by_text.entry(w.term.as_str()).or_default().push(w);
        if let Some(t) = w.zh.as_ref().and_then(|z| z.trad.as_deref()) {
            by_text.entry(t).or_default().push(w);
        }
    }
    let max_len = by_text.keys().map(|k| k.chars().count()).max().unwrap_or(1);
    let seg = Lexicon::new(by_text.keys());
    Dict {
        by_text,
        max_len,
        seg,
    }
}

/// Matches starting at `from`, longest first.
fn matches_at<'b, 'a>(
    lex: &'b Dict<'a>,
    chars: &[char],
    from: usize,
) -> Vec<(String, &'b Vec<&'a CourseWord>)> {
    (1..=lex.max_len.min(chars.len() - from))
        .rev()
        .filter_map(|n| {
            let key: String = chars[from..from + n].iter().collect();
            lex.by_text.get(key.as_str()).map(|e| (key, e))
        })
        .collect()
}

fn entries(list: &[&CourseWord]) -> Vec<Value> {
    list.iter().map(|w| entry_json(w)).collect()
}

/// `GET /api/zh/lookup?q=&at=`: dictionary entries for tapped text, longest match first.
pub async fn lookup(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Query(q): Query<LookupQuery>,
) -> Result<Json<Value>, ApiError> {
    let chars: Vec<char> = q.q.chars().collect();
    if chars.is_empty() || chars.len() > 2000 {
        return Err(ApiError::bad_request("q cần 1–2000 ký tự"));
    }
    let lex = lexicon(&s.library);
    if let Some(at) = q.at {
        if at >= chars.len() {
            return Err(ApiError::bad_request("at nằm ngoài đoạn văn"));
        }
        let found: Vec<_> = matches_at(&lex, &chars, at)
            .into_iter()
            .map(|(text, e)| json!({"text":text,"entries":entries(e)}))
            .collect();
        return Ok(Json(json!({"at":at,"matches":found})));
    }
    // Lexicon::segment drops whitespace; re-insert it so the segments always join back to `q`.
    let (mut segments, mut i) = (Vec::new(), 0);
    for tok in lex.seg.segment(&q.q) {
        while chars[i].is_whitespace() {
            segments.push(json!({"text":chars[i].to_string(),"start":i,"entries":[]}));
            i += 1;
        }
        let found = lex
            .by_text
            .get(tok.as_str())
            .map_or_else(Vec::new, |e| entries(e));
        segments.push(json!({"text":tok,"start":i,"entries":found}));
        i += tok.chars().count();
    }
    while i < chars.len() {
        segments.push(json!({"text":chars[i].to_string(),"start":i,"entries":[]}));
        i += 1;
    }
    Ok(Json(json!({"segments":segments})))
}

/// Pinyin readings per character, from the character table, for `text::diff_chars`.
pub fn char_readings(lib: &crate::content::Library) -> HashMap<char, Vec<String>> {
    lib.zh_chars
        .iter()
        .filter_map(|z| {
            let c = z.char.chars().next()?;
            Some((c, z.readings.iter().map(|r| r.pinyin.clone()).collect()))
        })
        .collect()
}

/// Per-character diff as API rows: `category` is correct | homophone | tone_only |
/// substitution | missing | extra.
pub fn diff_rows(diff: &[CharDiff]) -> Vec<Value> {
    diff.iter()
        .map(|d| {
            let (cat, e, a) = match d {
                CharDiff::Same(c) => ("correct", Some(*c), Some(*c)),
                CharDiff::Homophone { expected, got } => ("homophone", Some(*expected), Some(*got)),
                CharDiff::ToneOnly { expected, got } => ("tone_only", Some(*expected), Some(*got)),
                CharDiff::Wrong { expected, got } => ("substitution", Some(*expected), Some(*got)),
                CharDiff::Missing(c) => ("missing", Some(*c), None),
                CharDiff::Extra(c) => ("extra", None, Some(*c)),
            };
            json!({"expected":e.map(String::from).unwrap_or_default(),"actual":a.map(String::from).unwrap_or_default(),"category":cat})
        })
        .collect()
}
