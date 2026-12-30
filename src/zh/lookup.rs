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

/// Built once per library (`Library::zh_dict`); word lists hold indexes into `course_words`.
pub(crate) struct DictIndex {
    by_text: HashMap<String, Vec<usize>>,
    max_len: usize,
    seg: Lexicon,
}

struct Dict<'a> {
    words: &'a [CourseWord],
    idx: &'a DictIndex,
}

impl<'a> Dict<'a> {
    fn get(&self, text: &str) -> Option<Vec<&'a CourseWord>> {
        let words = self.words;
        self.idx
            .by_text
            .get(text)
            .map(|e| e.iter().map(|&i| &words[i]).collect())
    }
}

fn lexicon(lib: &crate::content::Library) -> Dict<'_> {
    let idx = lib.zh_dict.get_or_init(|| {
        let mut by_text: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, w) in lib.course_words.iter().enumerate() {
            if w.zh.is_none() || w.is_handwriting() {
                continue;
            }
            by_text.entry(w.term.clone()).or_default().push(i);
            if let Some(t) = w.zh.as_deref().and_then(|z| z.trad.as_deref()) {
                by_text.entry(t.to_owned()).or_default().push(i);
            }
        }
        let max_len = by_text.keys().map(|k| k.chars().count()).max().unwrap_or(1);
        let seg = Lexicon::new(by_text.keys());
        DictIndex {
            by_text,
            max_len,
            seg,
        }
    });
    Dict {
        words: &lib.course_words,
        idx,
    }
}

/// Matches starting at `from`, longest first.
fn matches_at<'a>(
    lex: &Dict<'a>,
    chars: &[char],
    from: usize,
) -> Vec<(String, Vec<&'a CourseWord>)> {
    (1..=lex.idx.max_len.min(chars.len() - from))
        .rev()
        .filter_map(|n| {
            let key: String = chars[from..from + n].iter().collect();
            lex.get(&key).map(|e| (key, e))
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
            .map(|(text, e)| json!({"text":text,"entries":entries(&e)}))
            .collect();
        return Ok(Json(json!({"at":at,"matches":found})));
    }
    // Lexicon::segment drops whitespace; re-insert it so the segments always join back to `q`.
    let (mut segments, mut i) = (Vec::new(), 0);
    for tok in lex.idx.seg.segment(&q.q) {
        while chars[i].is_whitespace() {
            segments.push(json!({"text":chars[i].to_string(),"start":i,"entries":[]}));
            i += 1;
        }
        let found = lex.get(&tok).map_or_else(Vec::new, |e| entries(&e));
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
