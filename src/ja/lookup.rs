//! Tap-to-look-up for Japanese text (JAPANESE_PLAN.md §3.4): max-match over the JLPT word list
//! where an inflected surface (食べました) also finds its dictionary form via `conjugate::deinflect`.
use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    conjugate::{Deinflected, class_from_pos, deinflect_if},
    kana,
    vocab_api::entry_json,
};
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    cjk::text::is_han,
    courses::CourseWord,
};

/// Longest surface tried at one position: stem + okurigana + endings (食べさせられませんでした).
const WINDOW: usize = 12;
/// Longest text segmented in one request (without `at`).
const SEGMENT_MAX: usize = 200;
const ENTRY_CACHE_MAX: usize = 20_000;

#[derive(Deserialize)]
pub struct LookupQuery {
    #[serde(default)]
    q: String,
    /// Character index of the tap; without it the whole text is segmented.
    #[serde(default)]
    at: Option<usize>,
}

/// Built once per library (`Library::ja_dict`); word lists hold indexes into `course_words`.
pub(crate) struct DictIndex {
    by_term: HashMap<String, Vec<usize>>,
    /// Keyed by the hiragana reading.
    by_kana: HashMap<String, Vec<usize>>,
    entries: std::sync::Mutex<HashMap<String, Vec<Value>>>,
}

struct Dict<'a> {
    words: &'a [CourseWord],
    cache: &'a std::sync::Mutex<HashMap<String, Vec<Value>>>,
    by_term: &'a HashMap<String, Vec<usize>>,
    by_kana: &'a HashMap<String, Vec<usize>>,
}

fn dict(lib: &crate::content::Library) -> Dict<'_> {
    let idx = lib.ja_dict.get_or_init(|| {
        let mut d = DictIndex {
            by_term: HashMap::new(),
            by_kana: HashMap::new(),
            entries: std::sync::Mutex::new(HashMap::new()),
        };
        for (i, w) in lib.course_words.iter().enumerate() {
            let Some(j) = w.ja.as_deref().filter(|j| !j.is_kanji()) else {
                continue;
            };
            d.by_term.entry(w.term.clone()).or_default().push(i);
            for a in &j.alt {
                d.by_term.entry(a.clone()).or_default().push(i);
            }
            d.by_kana
                .entry(kana::to_hiragana(&j.kana))
                .or_default()
                .push(i);
        }
        d
    });
    Dict {
        words: &lib.course_words,
        cache: &idx.entries,
        by_term: &idx.by_term,
        by_kana: &idx.by_kana,
    }
}

fn is_word_char(c: char) -> bool {
    is_han(c) || c == '々' || kana::is_kana(c)
}

impl Dict<'_> {
    fn find(&self, s: &str) -> Vec<&CourseWord> {
        let words = self.words;
        let mut out: Vec<&CourseWord> = self
            .by_term
            .get(s)
            .map(|e| e.iter().map(|&i| &words[i]).collect())
            .unwrap_or_default();
        if kana::all_kana(s) {
            for w in self
                .by_kana
                .get(&kana::to_hiragana(s))
                .into_iter()
                .flatten()
                .map(|&i| &words[i])
            {
                if !out.iter().any(|o| o.id == w.id) {
                    out.push(w);
                }
            }
        }
        out
    }

    /// Entries for `surface`: the word itself, then dictionary forms whose part of speech can
    /// take the matched ending.
    /// `entries` depends only on the content, so results are kept across requests; the cap
    /// bounds memory against arbitrary pasted text.
    fn entries(&self, surface: &str) -> Vec<Value> {
        if let Some(hit) = self.cache.lock().ok().and_then(|c| c.get(surface).cloned()) {
            return hit;
        }
        let out = self.entries_uncached(surface);
        if let Ok(mut c) = self.cache.lock() {
            if c.len() >= ENTRY_CACHE_MAX {
                c.clear();
            }
            c.insert(surface.to_owned(), out.clone());
        }
        out
    }

    fn entries_uncached(&self, surface: &str) -> Vec<Value> {
        let mut out: Vec<Value> = self
            .find(surface)
            .into_iter()
            .map(|w| {
                let mut v = entry_json(w);
                v["deinflected"] = Value::Null;
                v
            })
            .collect();
        if surface.chars().last().is_some_and(kana::is_kana) {
            let has = |s: &str| {
                self.by_term.contains_key(s)
                    || (kana::all_kana(s) && self.by_kana.contains_key(&kana::to_hiragana(s)))
            };
            let known = |b: &str| {
                has(b)
                    || b.strip_suffix("する")
                        .is_some_and(|s| !s.is_empty() && has(s))
            };
            for d in deinflect_if(surface, known) {
                for w in self.bases(&d) {
                    if out.iter().any(|v| v["id"] == json!(w.id)) {
                        continue;
                    }
                    let mut v = entry_json(w);
                    v["deinflected"] =
                        json!({"base":d.base,"form":d.form.label_vi(),"rule_vi":d.rule_vi()});
                    out.push(v);
                }
            }
        }
        out
    }

    /// Words equal to the guessed base whose `pos` agrees with the guessed conjugation class.
    fn bases(&self, d: &Deinflected) -> Vec<&CourseWord> {
        let ok = |w: &&CourseWord| {
            w.ja.as_deref()
                .is_some_and(|j| class_from_pos(&j.pos) == Some(d.class))
        };
        let mut found: Vec<&CourseWord> = self.find(&d.base).into_iter().filter(ok).collect();
        // Suru compounds are listed by their noun (勉強, pos vs).
        if let Some(stem) = d.base.strip_suffix("する").filter(|s| !s.is_empty()) {
            found.extend(self.find(stem).into_iter().filter(|w| {
                w.ja.as_deref()
                    .is_some_and(|j| j.pos.iter().any(|p| p == "vs"))
            }));
        }
        found
    }

    /// Matches starting at `from`, longest first, built lazily: segmenting needs only the first.
    fn matches_from<'s>(
        &'s self,
        chars: &'s [char],
        from: usize,
    ) -> impl Iterator<Item = (String, Vec<Value>)> + 's {
        let reach = chars[from..]
            .iter()
            .take(WINDOW)
            .take_while(|c| is_word_char(**c))
            .count();
        (1..=reach).rev().filter_map(move |n| {
            let s: String = chars[from..from + n].iter().collect();
            let e = self.entries(&s);
            (!e.is_empty()).then_some((s, e))
        })
    }
}

/// `GET /api/ja/lookup?q=&at=`: dictionary entries for tapped text, longest match first.
pub async fn lookup(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Query(q): Query<LookupQuery>,
) -> Result<Json<Value>, ApiError> {
    let chars: Vec<char> = q.q.chars().collect();
    if chars.is_empty() || chars.len() > 1000 {
        return Err(ApiError::bad_request("q cần 1–1000 ký tự"));
    }
    let dict = dict(&s.library);
    if let Some(at) = q.at {
        if at >= chars.len() {
            return Err(ApiError::bad_request("at nằm ngoài đoạn văn"));
        }
        let found: Vec<_> = dict
            .matches_from(&chars, at)
            .map(|(text, entries)| json!({"text":text,"entries":entries}))
            .collect();
        return Ok(Json(json!({"at":at,"matches":found})));
    }
    // Segmenting tries every substring at every position; a long text would hold a worker for seconds.
    if chars.len() > SEGMENT_MAX {
        return Err(ApiError::bad_request(format!(
            "Tách từ cả đoạn chỉ nhận tối đa {SEGMENT_MAX} ký tự; gửi kèm vị trí at để tra một từ"
        )));
    }
    let (mut segments, mut i) = (Vec::new(), 0);
    while i < chars.len() {
        match dict.matches_from(&chars, i).next() {
            Some((text, entries)) => {
                let n = text.chars().count();
                segments.push(json!({"text":text,"start":i,"entries":entries}));
                i += n;
            }
            None => {
                segments.push(json!({"text":chars[i].to_string(),"start":i,"entries":[]}));
                i += 1;
            }
        }
    }
    Ok(Json(json!({"segments":segments})))
}
