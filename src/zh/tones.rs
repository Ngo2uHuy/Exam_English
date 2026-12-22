//! Tone drills logged to `zh_tone_log` (Đợt 1C).
use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use rand::{RngExt, seq::SliceRandom};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    courses::CourseWord,
    zh::pinyin::{PinyinGrade, grade_pinyin, split_syllables},
};

fn digit(tone: u8) -> char {
    char::from(b'0' + if tone == 0 { 5 } else { tone })
}

/// `ok|wrong_tone|wrong`; a missing tone counts as a wrong tone.
pub(crate) fn feedback(g: &PinyinGrade) -> &'static str {
    match g {
        PinyinGrade::Correct => "ok",
        PinyinGrade::ToneOnly { .. } => "wrong_tone",
        PinyinGrade::Wrong => "wrong",
    }
}

/// A two-syllable word usable for drills.
struct Cand<'a> {
    word: &'a CourseWord,
    combo: String,
    base: String,
}

fn candidates(lib: &crate::content::Library) -> Vec<Cand<'_>> {
    lib.course_words
        .iter()
        .filter(|w| lib.course_word_lang(w) == "zh")
        .filter_map(|w| {
            let z = w.zh.as_ref()?;
            let han = w.term.chars().count() == 2 && crate::zh::text::count_han(&w.term) == 2;
            let syl = split_syllables(&z.pinyin).unwrap_or_default();
            (han && syl.len() == 2 && syl.iter().all(|s| s.tone <= 4)).then(|| Cand {
                word: w,
                combo: syl.iter().map(|s| digit(s.tone)).collect(),
                base: syl
                    .iter()
                    .map(|s| s.base.as_str())
                    .collect::<Vec<_>>()
                    .join(" "),
            })
        })
        .collect()
}

/// The 20 tone pairs: first syllable 1-4, second 1-5 (5 = neutral).
fn all_combos() -> Vec<String> {
    (1..=4)
        .flat_map(|a| (1..=5).map(move |b| format!("{a}{b}")))
        .collect()
}

/// attempts/correct per expected combo, and the most frequent mistakes.
fn stats(c: &rusqlite::Connection, user: i64) -> Result<Value, ApiError> {
    let mut by: HashMap<String, (i64, i64)> = HashMap::new();
    let mut st = c.prepare("SELECT expected,COUNT(*),COALESCE(SUM(correct),0) FROM zh_tone_log WHERE user_id=?1 GROUP BY expected")?;
    for r in st.query_map(params![user], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })? {
        let (k, a, ok) = r?;
        by.insert(k, (a, ok));
    }
    let mut st = c.prepare("SELECT expected,answered,COUNT(*) FROM zh_tone_log WHERE user_id=?1 AND correct=0 GROUP BY expected,answered ORDER BY COUNT(*) DESC,expected,answered LIMIT 10")?;
    let confusions = st
        .query_map(params![user], |r| {
            Ok(json!({"expected":r.get::<_,String>(0)?,"answered":r.get::<_,String>(1)?,"count":r.get::<_,i64>(2)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let combos: Vec<_> = all_combos()
        .into_iter()
        .map(|k| {
            let (a, ok) = by.get(&k).copied().unwrap_or((0, 0));
            json!({"combo":k,"attempts":a,"correct":ok})
        })
        .collect();
    let (total, correct) = by.values().fold((0, 0), |s, v| (s.0 + v.0, s.1 + v.1));
    Ok(
        json!({"total":total,"correct":correct,"covered":by.len(),"combos":combos,"confusions":confusions}),
    )
}

fn word_json(w: &CourseWord) -> Value {
    let z = w.zh.as_ref();
    json!({"word_id":w.id,"term":w.term,"pinyin":z.map(|z|&z.pinyin),"hanviet":z.and_then(|z|z.hanviet.as_ref()),"meaning_vi":w.meaning_vi})
}

#[derive(Deserialize)]
pub struct DrillQuery {
    #[serde(default)]
    mode: Option<String>,
    /// Force one tone pair such as "43" (e.g. to repeat a weak one).
    #[serde(default)]
    combo: Option<String>,
}

const MODES: [&str; 3] = ["listen", "type", "speak"];

/// `GET /api/zh/tones?mode=&combo=`: next drill word, weighted toward weak or unseen tone pairs.
/// `listen` offers `options` (tone pairs) to pick from; `type`/`speak` only need `term`.
pub async fn drill(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<DrillQuery>,
) -> Result<Json<Value>, ApiError> {
    let mode = q.mode.as_deref().unwrap_or("listen");
    if !MODES.contains(&mode) {
        return Err(ApiError::bad_request("mode phải là listen/type/speak"));
    }
    let combos = all_combos();
    if q.combo.as_ref().is_some_and(|k| !combos.contains(k)) {
        return Err(ApiError::bad_request("combo phải gồm 2 thanh, vd 43"));
    }
    let stats = stats(&s.db.conn(), u)?;
    let cands = candidates(&s.library);
    let weight = |k: &str| -> u32 {
        stats["combos"]
            .as_array()
            .and_then(|a| a.iter().find(|c| c["combo"] == k))
            .map_or(1, |c| {
                let (a, ok) = (
                    c["attempts"].as_i64().unwrap_or(0),
                    c["correct"].as_i64().unwrap_or(0),
                );
                1 + 3 * (a - ok) as u32 + if a == 0 { 4 } else { 0 }
            })
    };
    let mut rng = rand::rng();
    let pool: Vec<&str> = combos
        .iter()
        .map(String::as_str)
        .filter(|k| q.combo.as_deref().is_none_or(|f| f == *k))
        .filter(|k| cands.iter().any(|c| c.combo == *k))
        .collect();
    let total: u32 = pool.iter().map(|k| weight(k)).sum();
    if total == 0 {
        return Err(ApiError::not_found());
    }
    let mut roll = rng.random_range(0..total);
    let combo = pool
        .iter()
        .find(|k| {
            let w = weight(k);
            if roll < w {
                true
            } else {
                roll -= w;
                false
            }
        })
        .copied()
        .unwrap_or(pool[0]);
    let same: Vec<_> = cands.iter().filter(|c| c.combo == combo).collect();
    let pick = same[rng.random_range(0..same.len())];
    // Minimal pair: same syllables, other tones.
    let pairs: Vec<_> = cands
        .iter()
        .filter(|c| c.base == pick.base && c.combo != pick.combo)
        .collect();
    let pair = (!pairs.is_empty()).then(|| {
        let p = pairs[rng.random_range(0..pairs.len())];
        json!({"word":word_json(p.word),"combo":p.combo})
    });
    let mut options = vec![pick.combo.clone()];
    for p in &pairs {
        if !options.contains(&p.combo) && options.len() < 4 {
            options.push(p.combo.clone());
        }
    }
    let mut fill = combos.clone();
    fill.shuffle(&mut rng);
    for k in fill {
        if options.len() >= 4 {
            break;
        }
        if !options.contains(&k) {
            options.push(k);
        }
    }
    options.shuffle(&mut rng);
    let mut out = word_json(pick.word);
    out["mode"] = json!(mode);
    out["base"] = json!(pick.base);
    out["audio_text"] = json!(pick.word.term);
    out["options"] = json!(if mode == "listen" {
        options
    } else {
        Vec::new()
    });
    out["pair"] = pair.unwrap_or(Value::Null);
    out["stats"] = stats;
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnswerInput {
    word_id: String,
    mode: String,
    /// listen: tone digits ("43", "4-3"); type: pinyin; speak: recognised text (hanzi or pinyin).
    answer: String,
}

/// `POST /api/zh/tones/answer`: grade one answer and append to `zh_tone_log`.
pub async fn answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<AnswerInput>,
) -> Result<Json<Value>, ApiError> {
    if !MODES.contains(&input.mode.as_str()) {
        return Err(ApiError::bad_request("mode phải là listen/type/speak"));
    }
    if input.answer.trim().is_empty() || input.answer.len() > 200 {
        return Err(ApiError::bad_request("Đáp án trống hoặc quá dài"));
    }
    let cands = candidates(&s.library);
    let target = cands
        .iter()
        .find(|c| c.word.id == input.word_id)
        .ok_or_else(ApiError::not_found)?;
    let z = target.word.zh.as_ref().ok_or_else(ApiError::not_found)?;
    let (correct, answered, feedback) = if input.mode == "listen" {
        let digits: String = input
            .answer
            .chars()
            .filter(|c| ('1'..='5').contains(c))
            .collect();
        if digits.len() != 2
            || input
                .answer
                .chars()
                .any(|c| c.is_alphanumeric() && !c.is_ascii_digit())
        {
            return Err(ApiError::bad_request("Chọn 2 thanh, vd 43"));
        }
        let ok = digits == target.combo;
        (ok, digits, if ok { "ok" } else { "wrong_tone" })
    } else if crate::zh::text::has_han(&input.answer) {
        let norm: String = crate::zh::text::fold_fullwidth(&input.answer)
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        let ok = norm == target.word.term || z.trad.as_deref() == Some(norm.as_str());
        let heard = cands
            .iter()
            .find(|c| c.word.term == norm)
            .map_or_else(|| "?".to_string(), |c| c.combo.clone());
        (
            ok,
            if ok { target.combo.clone() } else { heard },
            if ok { "ok" } else { "wrong" },
        )
    } else {
        let g = grade_pinyin(&input.answer, &z.pinyin, Some(&target.word.term));
        let answered = match split_syllables(&input.answer) {
            Some(syl) if syl.len() == 2 => syl.iter().map(|s| digit(s.tone)).collect(),
            _ => "?".to_string(),
        };
        (g == PinyinGrade::Correct, answered, feedback(&g))
    };
    let c = s.db.conn();
    c.execute(
        "INSERT INTO zh_tone_log(user_id,word_id,expected,answered,mode,correct) VALUES(?1,?2,?3,?4,?5,?6)",
        params![u, target.word.id, target.combo, answered, input.mode, correct],
    )?;
    Ok(Json(json!({
        "correct":correct,"feedback":feedback,"expected":target.combo,"answered":answered,
        "word":word_json(target.word),"stats":stats(&c,u)?
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone_digits(p: &str) -> String {
        split_syllables(p)
            .unwrap()
            .iter()
            .map(|s| digit(s.tone))
            .collect()
    }

    #[test]
    fn splits_marked_numbered_and_neutral_pinyin() {
        assert_eq!(tone_digits("àihào"), "44");
        assert_eq!(tone_digits("ai4hao4"), "44");
        assert_eq!(tone_digits("māma"), "15");
        assert_eq!(tone_digits("nǚ'ér"), "32");
    }

    #[test]
    fn feedback_exact_wrong_tone_and_wrong() {
        let f = |a| feedback(&grade_pinyin(a, "àihào", None));
        assert_eq!(f("ai4 hao4"), "ok");
        assert_eq!(f("aihao"), "wrong_tone");
        assert_eq!(f("ài háo"), "wrong_tone");
        assert_eq!(f("ài hǎn"), "wrong");
    }

    #[test]
    fn combos_cover_twenty_pairs() {
        let c = all_combos();
        assert_eq!(c.len(), 20);
        assert!(c.contains(&"45".to_string()) && !c.contains(&"51".to_string()));
    }
}
