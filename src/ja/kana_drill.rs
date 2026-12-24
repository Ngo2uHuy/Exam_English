//! Kana drill (J1C): listen / type / read items, logged to `ja_drill_log` (migration 016).
use axum::{
    Json,
    extract::{Query, State},
};
use rand::{RngExt, seq::SliceRandom};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    kana::{self, BASIC, DAKUTEN, YOON},
    reading::{NearKind, ReadingGrade, grade_reading},
};
use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
};

const MODES: [&str; 3] = ["listen", "type", "read"];
const SETS: [&str; 3] = ["hira", "kata", "both"];
/// `special` mixes the special sounds (voicing, yōon, sokuon, long vowels) by recent mistakes.
const FOCUS: [&str; 6] = ["basic", "dakuten", "yoon", "sokuon", "choon", "special"];
/// Sound groups that stay hard for Vietnamese learners (JAPANESE_PLAN.md §10.1 #2).
const SPECIAL: [&str; 4] = ["dakuten", "yoon", "sokuon", "choon"];

/// Look-alike pairs (hiragana key, shown for katakana too).
const LOOK_ALIKE: &[(&str, &str)] = &[
    ("し", "つ"),
    ("そ", "ん"),
    ("ぬ", "め"),
    ("ね", "れ"),
    ("わ", "れ"),
    ("さ", "き"),
    ("は", "ほ"),
    ("る", "ろ"),
    ("あ", "お"),
    ("い", "り"),
    ("こ", "に"),
    ("ち", "さ"),
    ("ま", "ほ"),
    ("ふ", "ぷ"),
    ("う", "ら"),
    ("く", "へ"),
];
/// Whole-word pairs for the sokuon and long-vowel focuses.
const WORD_PAIRS: &[(&str, &str, &str)] = &[
    ("sokuon", "かき", "かっき"),
    ("sokuon", "いた", "いった"),
    ("sokuon", "ざし", "ざっし"),
    ("sokuon", "きて", "きって"),
    ("sokuon", "おと", "おっと"),
    ("choon", "おばさん", "おばあさん"),
    ("choon", "おじさん", "おじいさん"),
    ("choon", "ゆき", "ゆうき"),
    ("choon", "とる", "とおる"),
    ("choon", "ここ", "こうこう"),
];

fn items(focus: &str) -> Vec<(String, Option<String>)> {
    let kana_rows = |t: &[(&str, &str)]| -> Vec<(String, Option<String>)> {
        t.iter()
            .map(|(k, _)| (k.to_string(), look_pair(k)))
            .collect()
    };
    match focus {
        "dakuten" => kana_rows(DAKUTEN),
        "yoon" => kana_rows(YOON),
        "special" => SPECIAL.iter().flat_map(|f| items(f)).collect(),
        "sokuon" | "choon" => WORD_PAIRS
            .iter()
            .filter(|p| p.0 == focus)
            .flat_map(|p| {
                [
                    (p.1.to_string(), Some(p.2.to_string())),
                    (p.2.to_string(), Some(p.1.to_string())),
                ]
            })
            .collect(),
        _ => kana_rows(BASIC),
    }
}

fn look_pair(k: &str) -> Option<String> {
    LOOK_ALIKE
        .iter()
        .find_map(|(a, b)| {
            if *a == k {
                Some(*b)
            } else if *b == k {
                Some(*a)
            } else {
                None
            }
        })
        .map(String::from)
}

fn romaji_of(k: &str) -> String {
    kana::to_romaji(k, kana::Style::Hepburn)
}

/// Item shown in the chosen script; `both` mixes per call.
fn shown(k: &str, set: &str) -> String {
    let kata = set == "kata" || (set == "both" && rand::rng().random_bool(0.5));
    if kata {
        kana::to_katakana(k)
    } else {
        k.to_string()
    }
}

/// Sound group of a drill item: one of `SPECIAL`, else `basic`.
fn group_of(item: &str) -> &'static str {
    SPECIAL
        .iter()
        .copied()
        .find(|f| items(f).iter().any(|p| p.0 == item))
        .unwrap_or("basic")
}

/// (item, correct) of the last `n` kana answers, newest first.
fn last_answers(
    c: &rusqlite::Connection,
    user: i64,
    n: u32,
) -> rusqlite::Result<Vec<(String, bool)>> {
    c.prepare_cached("SELECT item,correct FROM ja_drill_log WHERE user_id=?1 AND kind='kana' ORDER BY id DESC LIMIT ?2")?
        .query_map(params![user, n], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect()
}

/// Kana gate (JAPANESE_PLAN.md §10.1 #1): all recent kana and the special sounds among them.
pub(crate) fn gate_passed(c: &rusqlite::Connection, user: i64) -> rusqlite::Result<bool> {
    let g = &crate::method::KANA_GATE;
    let rows = last_answers(c, user, g.window)?;
    let count = |it: &mut dyn Iterator<Item = &(String, bool)>| {
        it.fold((0i64, 0i64), |a, r| (a.0 + 1, a.1 + i64::from(r.1)))
    };
    let all = count(&mut rows.iter());
    let special = count(&mut rows.iter().filter(|r| group_of(&r.0) != "basic"));
    Ok(crate::method::gate_passed(g, all, special))
}

/// Gate progress for the roadmap and the drill: accuracies (0–1, null without attempts) over
/// the same window as `gate_passed`.
pub(crate) fn gate_progress(
    c: &rusqlite::Connection,
    user: i64,
) -> rusqlite::Result<serde_json::Value> {
    let g = &crate::method::KANA_GATE;
    let rows = last_answers(c, user, g.window)?;
    let count = |it: &mut dyn Iterator<Item = &(String, bool)>| {
        it.fold((0i64, 0i64), |a, r| (a.0 + 1, a.1 + i64::from(r.1)))
    };
    let all = count(&mut rows.iter());
    let special = count(&mut rows.iter().filter(|r| group_of(&r.0) != "basic"));
    let acc = |(n, ok): (i64, i64)| (n > 0).then(|| ok as f64 / n as f64);
    Ok(json!({
        "kind":"kana",
        "passed":crate::method::gate_passed(g,all,special),
        "window":g.window,
        "metrics":{"overall_acc":acc(all),"special_acc":acc(special),"attempts":all.0,"special_attempts":special.0},
        "thresholds":{"overall_acc":f64::from(g.main_pct)/100.0,"special_acc":f64::from(g.second_pct)/100.0,"min":g.main_min,"special_min":g.second_min},
    }))
}

/// Answers looked at to weight items: recent mistakes count, old ones fade out.
const RECENT_ANSWERS: u32 = 300;

/// Drill weight of an item: its own and its pair's recent mistakes; special sounds missed
/// often come back more.
fn item_weight(
    item: &str,
    pair: Option<&str>,
    wrong: &std::collections::HashMap<String, u32>,
) -> u32 {
    let miss = |k: &str| wrong.get(k).copied().unwrap_or(0);
    1 + 3 * miss(item) + 2 * pair.map_or(0, miss)
}

fn stats(c: &rusqlite::Connection, user: i64) -> Result<Value, ApiError> {
    let (total, correct): (i64, i64) = c.query_row_cached(
        "SELECT COUNT(*),COALESCE(SUM(correct),0) FROM ja_drill_log WHERE user_id=?1 AND kind='kana'",
        params![user],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut st = c.prepare_cached("SELECT item,answered,COUNT(*) FROM ja_drill_log WHERE user_id=?1 AND kind='kana' AND correct=0 GROUP BY item,answered ORDER BY COUNT(*) DESC,item,answered LIMIT 10")?;
    let confusions = st
        .query_map(params![user], |r| {
            Ok(json!({"item":r.get::<_,String>(0)?,"answered":r.get::<_,String>(1)?,"count":r.get::<_,i64>(2)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut by_type = serde_json::Map::new();
    for f in ["basic", "dakuten", "yoon", "sokuon", "choon"] {
        by_type.insert(f.into(), json!({"total":0,"correct":0}));
    }
    let mut st = c.prepare_cached("SELECT item,COUNT(*),COALESCE(SUM(correct),0) FROM ja_drill_log WHERE user_id=?1 AND kind='kana' GROUP BY item")?;
    for r in st.query_map(params![user], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })? {
        let (item, n, ok) = r?;
        let g = &mut by_type[group_of(&item)];
        g["total"] = json!(g["total"].as_i64().unwrap_or(0) + n);
        g["correct"] = json!(g["correct"].as_i64().unwrap_or(0) + ok);
    }
    Ok(json!({"total":total,"correct":correct,"confusions":confusions,"by_type":by_type}))
}

#[derive(Deserialize)]
pub struct DrillQuery {
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    set: Option<String>,
    #[serde(default)]
    focus: Option<String>,
}

/// `GET /api/ja/kana?mode=&set=&focus=`.
pub async fn drill(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<DrillQuery>,
) -> Result<Json<Value>, ApiError> {
    let mode = q.mode.as_deref().unwrap_or("read");
    let set = q.set.as_deref().unwrap_or("hira");
    let focus = q.focus.as_deref().unwrap_or("basic");
    if !MODES.contains(&mode) || !SETS.contains(&set) || !FOCUS.contains(&focus) {
        return Err(ApiError::bad_request("mode/set/focus không hợp lệ"));
    }
    let pool = items(focus);
    let mut rng = rand::rng();
    let mut wrong = std::collections::HashMap::new();
    for (item, ok) in last_answers(&s.db.conn(), u, RECENT_ANSWERS)? {
        *wrong.entry(item).or_insert(0) += u32::from(!ok);
    }
    let weights: Vec<u32> = pool
        .iter()
        .map(|(k, p)| item_weight(k, p.as_deref(), &wrong))
        .collect();
    let mut roll = rng.random_range(0..weights.iter().sum::<u32>().max(1));
    let at = weights
        .iter()
        .position(|w| {
            if roll < *w {
                true
            } else {
                roll -= w;
                false
            }
        })
        .unwrap_or(0);
    let (item, pair) = pool[at].clone();
    let display = shown(&item, set);
    let mut options = Vec::new();
    if mode == "listen" {
        options.push(display.clone());
        let mut others: Vec<&(String, Option<String>)> =
            pool.iter().filter(|p| p.0 != item).collect();
        others.shuffle(&mut rng);
        if let Some(p) = &pair {
            options.push(
                if kana::is_katakana(display.chars().next().unwrap_or(' ')) {
                    kana::to_katakana(p)
                } else {
                    p.clone()
                },
            );
        }
        for p in others {
            if options.len() >= 4 {
                break;
            }
            let o = if kana::is_katakana(display.chars().next().unwrap_or(' ')) {
                kana::to_katakana(&p.0)
            } else {
                p.0.clone()
            };
            if !options.contains(&o) {
                options.push(o);
            }
        }
        options.shuffle(&mut rng);
    }
    Ok(Json(json!({
        "item":item,"kana":display,"mode":mode,"options":options,"audio_text":display,
        "romaji":if mode=="type"{Some(romaji_of(&item))}else{None},
        "pair":pair,"stats":stats(&s.db.conn(),u)?,"gate":gate_progress(&s.db.conn(),u)?
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnswerInput {
    item: String,
    mode: String,
    answer: String,
}

/// `POST /api/ja/kana/answer`: grade (kana or romaji accepted) and log.
pub async fn answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<AnswerInput>,
) -> Result<Json<Value>, ApiError> {
    if !MODES.contains(&input.mode.as_str()) {
        return Err(ApiError::bad_request("mode phải là listen/type/read"));
    }
    if input.answer.trim().is_empty() || input.answer.len() > 200 {
        return Err(ApiError::bad_request("Đáp án trống hoặc quá dài"));
    }
    let item = kana::to_hiragana(&input.item);
    if !FOCUS.iter().any(|f| items(f).iter().any(|p| p.0 == item)) {
        return Err(ApiError::not_found());
    }
    // Type mode prompts in romaji: retyping the prompt must not count, so only kana is graded
    // (and nothing is logged, so the kana gate keeps measuring kana).
    if input.mode == "type" && !kana::all_kana(&super::text::normalize_ja(&input.answer)) {
        return Err(ApiError::bad_request(
            "Chế độ này cần gõ kana: bật bộ gõ tiếng Nhật (IME) rồi gõ lại.",
        ));
    }
    let mut g = grade_reading(&input.answer, &item);
    // ぢ/づ sound like じ/ず and their romaji prompt is ji/zu: neither by ear nor from the prompt
    // can a learner tell them apart, so the same-sound kana counts.
    let same_sound = item.replace('ぢ', "じ").replace('づ', "ず");
    if same_sound != item && grade_reading(&input.answer, &same_sound).is_correct() {
        g = ReadingGrade::Correct;
    }
    let given = kana::to_hiragana(&super::text::normalize_ja(&input.answer));
    let feedback = match g {
        ReadingGrade::Correct => "ok",
        ReadingGrade::Near {
            kind: NearKind::LongVowel,
            ..
        } => "long",
        ReadingGrade::Near {
            kind: NearKind::Sokuon,
            ..
        } => "sokuon",
        ReadingGrade::Near {
            kind: NearKind::Voicing,
            ..
        } => "voicing",
        ReadingGrade::Near { .. } => "small",
        ReadingGrade::Wrong
            if look_pair(&item).is_some_and(|p| grade_reading(&input.answer, &p).is_correct()) =>
        {
            "look_alike"
        }
        ReadingGrade::Wrong => "wrong",
    };
    let correct = g.is_correct();
    let c = s.db.conn();
    c.execute_cached(
        "INSERT INTO ja_drill_log(user_id,kind,item,mode,expected,answered,correct) VALUES(?1,'kana',?2,?3,?4,?5,?6)",
        params![u, item, input.mode, item, given, correct],
    )?;
    Ok(Json(
        json!({"correct":correct,"feedback":feedback,"expected":item,"answered":given,"stats":stats(&c,u)?}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn special_sounds_group_and_missed_pairs_weigh_more() {
        assert_eq!(group_of("かっき"), "sokuon");
        assert_eq!(group_of("おばあさん"), "choon");
        assert_eq!(group_of("あ"), "basic");
        assert!(items("special").iter().all(|p| group_of(&p.0) != "basic"));
        let mut wrong = std::collections::HashMap::new();
        wrong.insert("おばあさん".to_string(), 4);
        let missed = item_weight("おばあさん", Some("おばさん"), &wrong);
        let pair = item_weight("おばさん", Some("おばあさん"), &wrong);
        let other = item_weight("かき", Some("かっき"), &wrong);
        assert!(missed > pair && pair > other && other == 1);
    }
}
