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
    let j = w.ja.as_deref();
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

/// Search forms of one word, built once per library (`Library::ja_keys`).
pub(crate) struct WordKeys {
    hay: String,
    hay_long: String,
    hanviet: Option<String>,
    meaning: String,
}

fn word_keys(w: &CourseWord) -> Option<WordKeys> {
    let j = w.ja.as_deref().filter(|j| !j.is_kanji())?;
    let hay = kana::to_hiragana(&j.kana);
    Some(WordKeys {
        hay_long: kana::expand_choon(&hay),
        hay,
        hanviet: j.hanviet.as_deref().map(fold_search),
        meaning: fold_search(&w.meaning_vi),
    })
}

/// The query in every form `matches` compares, computed once per request.
struct Needle {
    normalized: String,
    kana: Vec<String>,
    folded: String,
}

impl Needle {
    fn new(q: &str) -> Needle {
        let normalized = normalize_ja(q);
        let kana = if kana::all_kana(&normalized) {
            vec![kana::to_hiragana(&normalized)]
        } else {
            kana::romaji_to_kana_all(&normalize_romaji(q))
                .into_iter()
                .filter(|k| kana::all_kana(k))
                .collect()
        };
        Needle {
            normalized,
            kana,
            folded: fold_search(q.trim()),
        }
    }
}

fn whole_word(k: &WordKeys, folded: &str) -> bool {
    let hit = |s: &str| s.split([' ', ',', ';']).any(|t| t == folded);
    k.hanviet.as_deref().is_some_and(hit) || hit(&k.meaning)
}

/// Does `w` match the query by kanji, kana (either script), romaji (Hepburn/kunrei/wāpuro,
/// macrons optional), Hán Việt or Vietnamese meaning?
fn matches(w: &CourseWord, keys: Option<&WordKeys>, n: &Needle) -> bool {
    let (Some(j), Some(k)) = (&w.ja, keys) else {
        return false;
    };
    if n.normalized.is_empty() {
        return true;
    }
    if w.term.contains(&n.normalized) || j.alt.iter().any(|a| a.contains(&n.normalized)) {
        return true;
    }
    n.kana
        .iter()
        .any(|q| k.hay.contains(q) || k.hay_long.contains(q))
        || k.hanviet.as_ref().is_some_and(|h| h.contains(&n.folded))
        || k.meaning.contains(&n.folded)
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
    let keys = s
        .library
        .ja_keys
        .get_or_init(|| s.library.course_words.iter().map(word_keys).collect());
    let needle = Needle::new(&q.q);
    let mut found: Vec<_> = crate::courses::course_index(&s.library)
        .lang_word_ids("ja")
        .iter()
        .map(|&i| (&s.library.course_words[i], keys[i].as_ref()))
        .filter(|(w, k)| {
            q.level
                .is_none_or(|l| w.ja.as_deref().is_some_and(|j| j.jlpt == l))
                && matches(w, *k, &needle)
        })
        .collect();
    // Folded substring search lets "thùy" hit every "thuyết"; whole-syllable hits go first so
    // the intended word is not pushed off the first page as levels grow.
    if !needle.folded.is_empty() {
        // Same tones before folded look-alikes ("thùy" 誰 before "thủy" 水), then easier levels.
        let exact = q.q.trim().to_lowercase();
        found.sort_by_cached_key(|(w, k)| {
            let j = w.ja.as_deref();
            let tones = j
                .and_then(|j| j.hanviet.as_deref())
                .is_some_and(|h| h.to_lowercase().split([' ', ',', ';']).any(|t| t == exact))
                || w.meaning_vi
                    .to_lowercase()
                    .split([' ', ',', ';'])
                    .any(|t| t == exact);
            (
                !tones,
                !k.is_some_and(|k| whole_word(k, &needle.folded)),
                std::cmp::Reverse(j.map_or(0, |j| j.jlpt)),
            )
        });
    }
    let found: Vec<_> = found.into_iter().map(|(w, _)| w).collect();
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
