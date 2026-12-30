//! HSK word list and character card API (Đợt 1C).
use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    courses::CourseWord,
    topics::fold_search,
};

/// Compact word card shared by the list, hanzi and lookup responses.
pub(crate) fn entry_json(w: &CourseWord) -> Value {
    let z = w.zh.as_deref();
    json!({"id":w.id,"term":w.term,"pinyin":z.map(|z|&z.pinyin),"hanviet":z.and_then(|z|z.hanviet.as_ref()),"trad":z.and_then(|z|z.trad.as_ref()),"hsk":z.map(|z|z.hsk),"pos":z.map(|z|&z.pos),"meaning_vi":w.meaning_vi})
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

/// Search forms of one word, built once per library (`Library::zh_keys`).
pub(crate) struct WordKeys {
    py: String,
    py_folded: String,
    numbered: String,
    hanviet: Option<String>,
    meaning: String,
}

fn word_keys(w: &CourseWord) -> Option<WordKeys> {
    let z = w.zh.as_deref()?;
    let py = z.pinyin.to_lowercase().replace([' ', '\''], "");
    Some(WordKeys {
        py_folded: fold_search(&py),
        py,
        numbered: super::pinyin::split_syllables(&z.pinyin)
            .unwrap_or_default()
            .iter()
            .map(|s| format!("{}{}", s.base, if s.tone == 0 { 5 } else { s.tone }))
            .collect(),
        hanviet: z.hanviet.as_deref().map(fold_search),
        meaning: fold_search(&w.meaning_vi),
    })
}

/// The query in every form `matches` compares, computed once per request.
struct Needle {
    compact: String,
    folded: String,
    folded_u: String,
    numbered: Option<String>,
    text: String,
}

impl Needle {
    fn new(q: &str) -> Needle {
        let compact: String = q
            .to_lowercase()
            .chars()
            .filter(|c| !c.is_whitespace() && !matches!(c, '\'' | '-'))
            .collect();
        Needle {
            folded: fold_search(&compact),
            // ü typed as v or u: ("lv", "nu:") folds to u like the stored lǜ/nǚ.
            folded_u: fold_search(&compact.replace("u:", "u").replace('v', "u")),
            numbered: compact
                .chars()
                .any(|c| c.is_ascii_digit())
                .then(|| compact.replace("u:", "v")),
            text: fold_search(q.trim()),
            compact,
        }
    }
}

/// Does `w` match the query by hanzi, pinyin (marked, numbered or toneless), Hán Việt or meaning?
fn matches(w: &CourseWord, keys: Option<&WordKeys>, n: &Needle) -> bool {
    let (Some(z), Some(k)) = (&w.zh, keys) else {
        return false;
    };
    if n.compact.is_empty() {
        return true;
    }
    w.term.contains(&n.compact)
        || z.trad.as_ref().is_some_and(|t| t.contains(&n.compact))
        || k.py.contains(&n.compact)
        || k.py_folded.contains(&n.folded)
        || k.py_folded.contains(&n.folded_u)
        || n.numbered.as_ref().is_some_and(|q| k.numbered.contains(q))
        || k.hanviet.as_ref().is_some_and(|h| h.contains(&n.text))
        || k.meaning.contains(&n.text)
}

/// `GET /api/zh/words?level=&q=&offset=&limit=`: HSK words with the learner's progress.
pub async fn words(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<WordsQuery>,
) -> Result<Json<Value>, ApiError> {
    if q.level.is_some_and(|l| !(1..=7).contains(&l)) {
        return Err(ApiError::bad_request("level phải từ 1 đến 7"));
    }
    if q.q.chars().count() > 100 {
        return Err(ApiError::bad_request("Từ khóa quá dài"));
    }
    let progress = crate::courses::learning_progress(&s.db.conn(), u)?;
    let keys = s
        .library
        .zh_keys
        .get_or_init(|| s.library.course_words.iter().map(word_keys).collect());
    let needle = Needle::new(&q.q);
    let found: Vec<_> = crate::courses::course_index(&s.library)
        .lang_word_ids("zh")
        .iter()
        .map(|&i| (&s.library.course_words[i], keys[i].as_ref()))
        .filter(|(w, k)| {
            !w.is_handwriting()
                && q.level
                    .is_none_or(|l| w.zh.as_deref().is_some_and(|z| z.hsk == l))
                && matches(w, *k, &needle)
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
    Ok(Json(json!({"lang":"zh","total":found.len(),"words":rows})))
}

/// `GET /api/zh/hanzi/{ch}`: one character from content/zh/hanzi/chars.json plus words using it.
pub async fn hanzi(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Path(ch): Path<String>,
) -> Result<Json<Value>, ApiError> {
    if ch.chars().count() != 1 {
        return Err(ApiError::bad_request("Chỉ tra một chữ Hán"));
    }
    let card = s
        .library
        .zh_chars
        .iter()
        .find(|c| c.char == ch)
        .ok_or_else(ApiError::not_found)?;
    let mut used: Vec<_> = s
        .library
        .course_words
        .iter()
        .filter(|w| w.zh.is_some() && !w.is_handwriting() && w.term.contains(&ch))
        .collect();
    used.sort_by_key(|w| w.zh.as_deref().map_or(9, |z| z.hsk));
    Ok(Json(json!({
        "char":card,"total_words":used.len(),
        "words":used.into_iter().take(30).map(entry_json).collect::<Vec<_>>()
    })))
}
