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

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    courses::CourseWord,
    zh::pinyin::{PinyinGrade, grade_pinyin, split_syllables},
};

fn digit(tone: u8) -> char {
    char::from(b'0' + if tone == 0 { 5 } else { tone })
}

/// Tone pair a two-syllable word is actually pronounced with (3-3, 一 and 不 sandhi), when it
/// differs from the citation pair. The listening drill plays the spoken form, so it must accept it.
pub(crate) fn spoken_combo(term: &str, combo: &str) -> Option<String> {
    let first = term.chars().next()?;
    let b = combo.as_bytes();
    Some(match (first, b.first()?, b.get(1)?) {
        (_, b'3', b'3') => "23".to_string(),
        ('一', b'1', b'4') | ('不', b'4', b'4') => "24".to_string(),
        ('一', b'1', &t @ b'1'..=b'3') => format!("4{}", char::from(t)),
        _ => return None,
    })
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
    combo: &'a str,
    base: &'a str,
}

/// Drill words found once per library (`Library::zh_tone_words`): pinyin is split for every
/// Chinese word, too slow to repeat per request.
pub(crate) struct ToneWord {
    word: usize,
    combo: String,
    base: String,
}

fn candidates(lib: &crate::content::Library) -> Vec<Cand<'_>> {
    lib.zh_tone_words
        .get_or_init(|| {
            lib.course_words
                .iter()
                .enumerate()
                .filter(|(_, w)| lib.course_word_lang(w) == "zh")
                .filter_map(|(i, w)| {
                    let z = w.zh.as_ref()?;
                    let han =
                        w.term.chars().count() == 2 && crate::zh::text::count_han(&w.term) == 2;
                    let syl = split_syllables(&z.pinyin).unwrap_or_default();
                    (han && syl.len() == 2 && syl.iter().all(|s| s.tone <= 4)).then(|| ToneWord {
                        word: i,
                        combo: syl.iter().map(|s| digit(s.tone)).collect(),
                        base: syl
                            .iter()
                            .map(|s| s.base.as_str())
                            .collect::<Vec<_>>()
                            .join(" "),
                    })
                })
                .collect()
        })
        .iter()
        .map(|t| Cand {
            word: &lib.course_words[t.word],
            combo: &t.combo,
            base: &t.base,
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
    let mut st = c.prepare_cached("SELECT expected,COUNT(*),COALESCE(SUM(correct),0) FROM zh_tone_log WHERE user_id=?1 GROUP BY expected")?;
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
    let mut st = c.prepare_cached("SELECT expected,answered,COUNT(*) FROM zh_tone_log WHERE user_id=?1 AND correct=0 GROUP BY expected,answered ORDER BY COUNT(*) DESC,expected,answered LIMIT 10")?;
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

/// (attempts, correct) of the last `window` answers in one mode.
fn recent(
    c: &rusqlite::Connection,
    user: i64,
    mode: &str,
    window: u32,
) -> rusqlite::Result<(i64, i64)> {
    c.query_row_cached(
        "SELECT COUNT(*),COALESCE(SUM(correct),0) FROM (SELECT correct FROM zh_tone_log WHERE user_id=?1 AND mode=?2 ORDER BY id DESC LIMIT ?3)",
        params![user, mode, window],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
}

/// Tone gate (CHINESE_PLAN.md §10.1 #1): recent listening and typed tones both above threshold.
pub(crate) fn gate_passed(c: &rusqlite::Connection, user: i64) -> rusqlite::Result<bool> {
    let g = &crate::method::TONE_GATE;
    Ok(crate::method::gate_passed(
        g,
        recent(c, user, "listen", g.window)?,
        recent(c, user, "type", g.window)?,
    ))
}

/// Gate progress shown by the roadmap and the drill: accuracies (0–1, null without attempts)
/// over the same window as `gate_passed`.
pub(crate) fn gate_progress(c: &rusqlite::Connection, user: i64) -> rusqlite::Result<Value> {
    let g = &crate::method::TONE_GATE;
    let (la, lc) = recent(c, user, "listen", g.window)?;
    let (ta, tc) = recent(c, user, "type", g.window)?;
    let acc = |n: i64, ok: i64| (n > 0).then(|| ok as f64 / n as f64);
    Ok(json!({
        "kind":"tone",
        "passed":crate::method::gate_passed(g,(la,lc),(ta,tc)),
        "window":g.window,
        "metrics":{"listen_acc":acc(la,lc),"typing_acc":acc(ta,tc),"listen_attempts":la,"typing_attempts":ta},
        "thresholds":{"listen_acc":f64::from(g.main_pct)/100.0,"typing_acc":f64::from(g.second_pct)/100.0,"listen_min":g.main_min,"typing_min":g.second_min},
    }))
}

/// Answers per tone pair counted for drill weights; older mistakes stop counting.
const RECENT_PER_COMBO: i64 = 50;
/// Attempts during which pairs with tone 1 or 4 weigh double: the hard tones for Vietnamese
/// learners [NC] Pelzl 2022.
const EARLY_ATTEMPTS: i64 = 100;

/// Drill weight of a tone pair from its last 50 answers: wrong answers and unseen pairs first.
pub(crate) fn combo_weight(combo: &str, recent: Option<(i64, i64)>, total: i64) -> u32 {
    let (a, ok) = recent.unwrap_or((0, 0));
    let mut w = 1 + 3 * (a - ok).max(0) as u32 + if a == 0 { 4 } else { 0 };
    if total < EARLY_ATTEMPTS && combo.contains(['1', '4']) {
        w *= 2;
    }
    w
}

fn recent_by_combo(
    c: &rusqlite::Connection,
    user: i64,
) -> rusqlite::Result<HashMap<String, (i64, i64)>> {
    let mut st = c.prepare_cached("SELECT expected,COUNT(*),COALESCE(SUM(correct),0) FROM (SELECT expected,correct,ROW_NUMBER() OVER (PARTITION BY expected ORDER BY id DESC) rn FROM zh_tone_log WHERE user_id=?1) WHERE rn<=?2 GROUP BY expected")?;
    st.query_map(params![user, RECENT_PER_COMBO], |r| {
        Ok((r.get(0)?, (r.get(1)?, r.get(2)?)))
    })?
    .collect()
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
    let (stats, recent) = {
        let c = s.db.conn();
        (stats(&c, u)?, recent_by_combo(&c, u)?)
    };
    let total_attempts = stats["total"].as_i64().unwrap_or(0);
    let cands = candidates(&s.library);
    let weight = |k: &str| -> u32 { combo_weight(k, recent.get(k).copied(), total_attempts) };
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
    let mut options = vec![pick.combo.to_owned()];
    for p in &pairs {
        if !options.iter().any(|o| o == p.combo) && options.len() < 4 {
            options.push(p.combo.to_owned());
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
    // Many voices help tone categories generalise (HVPT); the frontend speaks with this one.
    let voices = &crate::speech::ZH_VOICES;
    out["voice"] = json!(voices[usize::try_from(total_attempts).unwrap_or(0) % voices.len()]);
    out["stats"] = stats;
    out["gate"] = gate_progress(&s.db.conn(), u)?;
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
    let spoken = spoken_combo(&target.word.term, target.combo);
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
        let ok = digits == target.combo || spoken.as_deref() == Some(digits.as_str());
        (ok, digits, if ok { "ok" } else { "wrong_tone" })
    } else if crate::zh::text::has_han(&input.answer) {
        // ASR transcripts often end with 。 or ？; normalize_zh drops punctuation and folds traditional forms.
        let norm = crate::zh::text::normalize_zh(&input.answer);
        let ok = norm == crate::zh::text::normalize_zh(&target.word.term)
            || z.trad.as_deref() == Some(norm.as_str());
        let heard = cands
            .iter()
            .find(|c| c.word.term == norm)
            .map_or_else(|| "?".to_string(), |c| c.combo.to_owned());
        (
            ok,
            if ok { target.combo.to_owned() } else { heard },
            if ok { "ok" } else { "wrong" },
        )
    } else {
        let g = grade_pinyin(&input.answer, &z.pinyin, Some(&target.word.term));
        // Toneless input is logged as "?", not as a neutral-neutral confusion.
        let answered = match split_syllables(&input.answer) {
            Some(syl) if syl.len() == 2 && syl.iter().any(|s| s.marked) => {
                syl.iter().map(|s| digit(s.tone)).collect()
            }
            _ => "?".to_string(),
        };
        (g == PinyinGrade::Correct, answered, feedback(&g))
    };
    let c = s.db.conn();
    c.execute_cached(
        "INSERT INTO zh_tone_log(user_id,word_id,expected,answered,mode,correct) VALUES(?1,?2,?3,?4,?5,?6)",
        params![u, target.word.id, target.combo, answered, input.mode, correct],
    )?;
    Ok(Json(json!({
        "correct":correct,"feedback":feedback,"expected":target.combo,"spoken":spoken,"answered":answered,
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
    fn recent_errors_weigh_and_early_t1_t4_pairs_double() {
        // A pair missed often long ago but right in its last 50 answers is back to base.
        assert_eq!(combo_weight("32", Some((50, 50)), 500), 1);
        assert_eq!(combo_weight("32", Some((50, 45)), 500), 16);
        assert_eq!(combo_weight("32", None, 500), 5);
        assert_eq!(combo_weight("41", Some((10, 10)), 50), 2);
        assert_eq!(combo_weight("32", Some((10, 10)), 50), 1);
    }

    #[test]
    fn spoken_pair_applies_sandhi() {
        assert_eq!(spoken_combo("你好", "33").as_deref(), Some("23"));
        assert_eq!(spoken_combo("一下", "14").as_deref(), Some("24"));
        assert_eq!(spoken_combo("一起", "13").as_deref(), Some("43"));
        assert_eq!(spoken_combo("不要", "44").as_deref(), Some("24"));
        assert_eq!(spoken_combo("不同", "42"), None);
        assert_eq!(spoken_combo("第一", "41"), None);
        assert_eq!(spoken_combo("一些", "15").as_deref(), None);
    }

    #[test]
    fn combos_cover_twenty_pairs() {
        let c = all_combos();
        assert_eq!(c.len(), 20);
        assert!(c.contains(&"45".to_string()) && !c.contains(&"51".to_string()));
    }
}
