//! TOPIK word list API (K1C): `GET /api/ko/words`.
use axum::{
    Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{romaja, text::normalize_ko};
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    courses::CourseWord,
    topics::fold_search,
};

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

/// Search forms of one word, built once per library (`Library::ko_keys`).
pub(crate) struct WordKeys {
    hay: String,
    /// Revised Romanization and transliteration, letters only.
    latin: String,
    hanviet: Option<String>,
    meaning: String,
}

fn letters(s: &str) -> String {
    s.chars()
        .filter(char::is_ascii_alphabetic)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn word_keys(w: &CourseWord) -> Option<WordKeys> {
    let k = w.ko.as_deref()?;
    let term = w.term.replace('-', "");
    let mut hay = normalize_ko(&term).replace(' ', "");
    if let Some(p) = &k.pron {
        hay.push('\n');
        hay.push_str(&p.replace(' ', ""));
    }
    if let Some(h) = &k.hanja {
        hay.push('\n');
        hay.push_str(h);
    }
    let latin = format!(
        "{}\n{}",
        letters(&romaja::rr(&term, k.pos == "명사")),
        letters(&romaja::translit(&term, false))
    );
    Some(WordKeys {
        hay,
        latin,
        hanviet: k.hanviet.as_deref().map(fold_search),
        meaning: fold_search(&w.meaning_vi),
    })
}

/// The query in every form `matches` compares, computed once per request.
struct Needle {
    korean: Vec<String>,
    latin: String,
    folded: String,
}

impl Needle {
    fn new(q: &str) -> Needle {
        let q = q.trim();
        let typed = normalize_ko(q).replace(' ', "");
        let latin = letters(q);
        // Hangul and Hanja are searched as typed; Latin also through its Hangul readings.
        let korean = if !typed.is_ascii() {
            vec![typed]
        } else if latin.len() == q.chars().filter(|c| !c.is_whitespace()).count() {
            romaja::romaja_to_hangul_all(&latin)
        } else {
            vec![]
        };
        Needle {
            korean,
            latin: if q.is_ascii() { latin } else { String::new() },
            folded: fold_search(q),
        }
    }
}

/// Does `w` match the query by Hangul, pronunciation, Hanja, romanisation, Hán Việt or
/// Vietnamese meaning (diacritics optional)?
fn matches(keys: &WordKeys, n: &Needle) -> bool {
    n.korean
        .iter()
        .any(|q| !q.is_empty() && keys.hay.contains(q.as_str()))
        || (!n.latin.is_empty() && keys.latin.contains(&n.latin))
        || (!n.folded.is_empty()
            && (keys.meaning.contains(&n.folded)
                || keys.hanviet.as_ref().is_some_and(|h| h.contains(&n.folded))))
}

/// `GET /api/ko/words?level=&q=&offset=&limit=`: TOPIK words with the learner's progress.
pub async fn words(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<WordsQuery>,
) -> Result<Json<Value>, ApiError> {
    if q.level.is_some_and(|l| !(1..=6).contains(&l)) {
        return Err(ApiError::bad_request("level phải từ 1 đến 6"));
    }
    if q.q.chars().count() > 100 {
        return Err(ApiError::bad_request("Từ khóa quá dài"));
    }
    // Only punctuation, symbols or emoji: nothing to search for, not "everything".
    if !q.q.trim().is_empty() && !q.q.chars().any(char::is_alphanumeric) {
        return Ok(Json(json!({"lang":"ko","total":0,"words":[]})));
    }
    let progress = crate::courses::learning_progress(&s.db.conn(), u)?;
    let keys = s
        .library
        .ko_keys
        .get_or_init(|| s.library.course_words.iter().map(word_keys).collect());
    let all = q.q.trim().is_empty();
    let needle = Needle::new(&q.q);
    let found: Vec<&CourseWord> = crate::courses::course_index(&s.library)
        .lang_word_ids("ko")
        .iter()
        .filter_map(|&i| Some((&s.library.course_words[i], keys[i].as_ref()?)))
        .filter(|(w, k)| {
            q.level
                .is_none_or(|l| w.ko.as_deref().is_some_and(|ko| ko.topik == l))
                && (all || matches(k, &needle))
        })
        .map(|(w, _)| w)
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
    Ok(Json(json!({"lang":"ko","total":found.len(),"words":rows})))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(term: &str, meaning: &str, hanviet: Option<&str>) -> CourseWord {
        serde_json::from_value(
            json!({"id":format!("ko:{term}"),"lesson_id":"l","term":term,
            "meaning_vi":meaning,"image_url":null,"ko":{"topik":1,"pos":"명사","hanviet":hanviet,
            "src":{},"status":"reviewed"}}),
        )
        .unwrap()
    }

    #[test]
    fn matches_hangul_latin_hanviet_and_meaning() {
        let w = word("학교", "trường học", Some("học hiệu"));
        let k = word_keys(&w).unwrap();
        for q in [
            "학교",
            "학",
            "hakgyo",
            "haggyo",
            "hoc hieu",
            "truong hoc",
            "trường",
        ] {
            assert!(matches(&k, &Needle::new(q)), "{q}");
        }
        for q in ["학생", "xyzq", "bac si"] {
            assert!(!matches(&k, &Needle::new(q)), "{q}");
        }
    }
}
