//! Hangul table and drill (K1C, KOREAN_PLAN.md §1.4, §8.1 #1): `/api/ko/{hangul,drill,
//! drill/answer,pron}`. Answers go to `ko_drill_log` (migration 019), which the Hangul gate reads.
use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use rand::{Rng, RngExt, seq::SliceRandom};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{
    grade::{self, NearKind},
    hangul::{self, LEADS, Laryngeal, TAILS, VOWELS},
    pron, romaja,
    text::normalize_ko,
};
use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::Library,
};

/// One row of `content/ko/hangul/jamo.json` (key `ko_jamo`, §2.3).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KoJamo {
    pub jamo: String,
    pub name: String,
    /// `consonant` | `vowel`.
    pub kind: String,
    /// basic | aspirated | tense | vowel | compound_vowel | double_final.
    pub group: String,
    pub rr: Rr,
    /// Representative final sound (7 대표음); none for jamo that never end a syllable.
    pub rep_final: Option<String>,
    pub example: JamoExample,
    #[serde(default)]
    pub look_alike: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rr {
    pub initial: Option<String>,
    pub r#final: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JamoExample {
    pub syllable: String,
    pub word: String,
}

/// One row of `content/ko/pron/rules.json` (key `ko_pron_rules`, §2.3); `id` is the rule name
/// `pron` records in its steps.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PronRule {
    pub id: String,
    pub name_ko: String,
    pub name_vi: String,
    pub rule_vi: String,
    pub order: u8,
    pub level: u8,
    pub examples: Vec<PronExample>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PronExample {
    pub word: String,
    pub pron: String,
}

const MODES: [&str; 6] = ["read", "listen", "triplet", "build", "batchim", "write"];
/// Jamo sets in teaching order: basic letters, tense/aspirated triplets, compound vowels,
/// the 7 representative finals, 겹받침.
const SETS: [&str; 6] = ["basic", "triplet", "compound", "batchim", "double", "all"];
/// Sound groups Vietnamese learners keep confusing (§8.1 #2–3); `mixed` weighs by mistakes only.
const FOCUS: [&str; 4] = ["mixed", "laryngeal", "batchim", "vowel"];
const QUESTIONS: usize = 10;
/// Answers looked at to weight items: recent mistakes count, old ones fade out.
const RECENT_ANSWERS: u32 = 300;
const REPS: [&str; 7] = ["ㄱ", "ㄴ", "ㄷ", "ㄹ", "ㅁ", "ㅂ", "ㅇ"];
const EASY_LEADS: [char; 9] = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅈ', 'ㅎ'];
const EASY_VOWELS: [char; 6] = ['ㅏ', 'ㅓ', 'ㅗ', 'ㅜ', 'ㅡ', 'ㅣ'];
const COMPOUND_VOWELS: &str = "ㅐㅒㅔㅖㅘㅙㅚㅝㅞㅟㅢ";

fn first(s: &str) -> char {
    s.chars().next().unwrap_or(' ')
}

fn pick<T: Copy>(rng: &mut impl Rng, from: &[T]) -> T {
    from[rng.random_range(0..from.len())]
}

/// Log kind of a mode (migration 019): what the learner did, not what was shown.
fn kind_of(mode: &str) -> &'static str {
    match mode {
        "listen" | "triplet" => "listen",
        "build" => "build",
        "write" => "write",
        _ => "hangul",
    }
}

fn tensed_or_aspirated(c: char) -> bool {
    hangul::laryngeal(c).is_some_and(|x| x.1 != Laryngeal::Plain)
}

/// Sound group an answer is counted in, derived from the item so a client cannot pick it.
fn focus_of(mode: &str, item: &str) -> Option<&'static str> {
    match mode {
        "triplet" => return Some("laryngeal"),
        "batchim" => return Some("batchim"),
        _ => {}
    }
    let c = first(item);
    let (lead, vowel, tail) = hangul::decompose(c).unwrap_or((c, c, None));
    if tail.is_some() || (hangul::split(c).is_some() && TAILS.contains(&c)) {
        Some("batchim")
    } else if tensed_or_aspirated(lead) {
        Some("laryngeal")
    } else if COMPOUND_VOWELS.contains(vowel) {
        Some("vowel")
    } else {
        None
    }
}

fn in_set(j: &KoJamo, set: &str) -> bool {
    let c = first(&j.jamo);
    match set {
        "basic" => matches!(j.group.as_str(), "basic" | "vowel"),
        "triplet" => hangul::laryngeal(c).is_some(),
        "compound" => j.group == "compound_vowel",
        "batchim" => j.rep_final.is_some() && j.group != "double_final",
        "double" => j.group == "double_final",
        _ => true,
    }
}

fn in_focus(j: &KoJamo, focus: &str) -> bool {
    let c = first(&j.jamo);
    match focus {
        "laryngeal" => hangul::laryngeal(c).is_some(),
        "batchim" => TAILS.contains(&c),
        "vowel" => j.kind == "vowel",
        _ => true,
    }
}

/// Learner-visible syllable that drills `j`; as a final when the set or focus is about 받침.
fn syllable_for(j: &KoJamo, as_tail: bool, rng: &mut impl Rng) -> char {
    let c = first(&j.jamo);
    // Real syllables for 겹받침: a random one may hit an exception (밟 reads ㅂ, not ㄹ).
    if hangul::split(c).is_some() && TAILS.contains(&c) {
        return first(&j.example.syllable);
    }
    let compose = |l, v, t| hangul::compose(l, v, t).unwrap_or(first(&j.example.syllable));
    if as_tail && TAILS.contains(&c) {
        compose(pick(rng, &EASY_LEADS), pick(rng, &EASY_VOWELS), Some(c))
    } else if LEADS.contains(&c) {
        compose(c, pick(rng, &EASY_VOWELS), None)
    } else if VOWELS.contains(&c) {
        compose('ㅇ', c, None)
    } else {
        first(&j.example.syllable)
    }
}

fn look_alikes(lib: &Library, c: char) -> Vec<char> {
    lib.ko_jamo
        .iter()
        .find(|j| first(&j.jamo) == c)
        .map_or_else(Vec::new, |j| {
            j.look_alike.iter().map(|s| first(s)).collect()
        })
}

/// Plain, tense and aspirated consonants of one place (ㄱ ㄲ ㅋ; ㅅ ㅆ).
fn series(c: char) -> Vec<char> {
    let Some((base, _)) = hangul::laryngeal(c) else {
        return vec![c];
    };
    LEADS
        .iter()
        .copied()
        .filter(|&x| hangul::laryngeal(x).is_some_and(|y| y.0 == base))
        .collect()
}

/// Syllables one jamo away from `s` that learners mix it up with, most confusable first.
fn near_syllables(lib: &Library, s: char) -> Vec<char> {
    let Some((l, v, t)) = hangul::decompose(s) else {
        return vec![];
    };
    let mut out = Vec::new();
    let leads = series(l).into_iter().chain(look_alikes(lib, l));
    out.extend(leads.filter_map(|x| hangul::compose(x, v, t)));
    let vowels = VOWELS
        .iter()
        .copied()
        .filter(|&x| grade::confusable(v, x))
        .chain(look_alikes(lib, v));
    out.extend(vowels.filter_map(|x| hangul::compose(l, x, t)));
    if let Some(t) = t {
        let tails = look_alikes(lib, t).into_iter().chain(series(t));
        out.extend(tails.filter_map(|x| hangul::compose(l, v, Some(x))));
    }
    out.retain(|&x| x != s);
    out.dedup();
    out
}

/// `n` distinct options with `right` first and near misses before random fill, then shuffled.
fn options(right: String, near: Vec<String>, fill: Vec<String>, rng: &mut impl Rng) -> Vec<String> {
    let mut out = vec![right];
    for o in near.into_iter().chain(fill) {
        if out.len() == 4 {
            break;
        }
        if !out.contains(&o) {
            out.push(o);
        }
    }
    out.shuffle(rng);
    out
}

fn stroke_count(lib: &Library, item: &str) -> Option<usize> {
    let table = lib.strokes.get("ko")?;
    if let Some(s) = table.get(item) {
        return Some(s.strokes.len());
    }
    let c = first(item);
    if let Some((a, b)) = hangul::split(c) {
        let n = |x: char| table.get(&x.to_string()).map(|s| s.strokes.len());
        return Some(n(a)? + n(b)?);
    }
    crate::cjk::strokes::syllable_strokes(table, c).map(|s| s.strokes.len())
}

/// `(item, correct, focus)` of the last `n` gate-counted answers, newest first.
fn recent(
    c: &rusqlite::Connection,
    user: i64,
    n: u32,
) -> rusqlite::Result<Vec<(String, bool, Option<String>)>> {
    c.prepare_cached("SELECT item,correct,focus FROM ko_drill_log WHERE user_id=?1 AND kind IN ('hangul','listen','build','write') ORDER BY created_at DESC,id DESC LIMIT ?2")?
        .query_map(params![user, n], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect()
}

/// Hangul gate (§8.1 #1) over the newest `HANGUL_GATE.window` answers: all of them, and the
/// triplet + 받침 ones on their own. Accuracies are 0–1, null without attempts.
fn gate_json(rows: &[(String, bool, Option<String>)]) -> Value {
    let g = &crate::method::HANGUL_GATE;
    let window = &rows[..rows.len().min(g.window as usize)];
    let count = |it: &mut dyn Iterator<Item = &(String, bool, Option<String>)>| {
        it.fold((0i64, 0i64), |a, r| (a.0 + 1, a.1 + i64::from(r.1)))
    };
    let all = count(&mut window.iter());
    let hard = count(
        &mut window
            .iter()
            .filter(|r| matches!(r.2.as_deref(), Some("laryngeal" | "batchim"))),
    );
    let acc = |(n, ok): (i64, i64)| (n > 0).then(|| ok as f64 / n as f64);
    json!({
        "kind":"hangul",
        "passed":crate::method::gate_passed(g,all,hard),
        "window":g.window,
        "metrics":{"overall_acc":acc(all),"special_acc":acc(hard),"attempts":all.0,"special_attempts":hard.0},
        "thresholds":{"overall_acc":f64::from(g.main_pct)/100.0,"special_acc":f64::from(g.second_pct)/100.0,"min":g.main_min,"special_min":g.second_min},
    })
}

pub(crate) fn gate_progress(c: &rusqlite::Connection, user: i64) -> rusqlite::Result<Value> {
    Ok(gate_json(&recent(
        c,
        user,
        crate::method::HANGUL_GATE.window,
    )?))
}

/// Recent mistakes per jamo: every jamo of a missed item counts once.
fn misses(rows: &[(String, bool, Option<String>)]) -> HashMap<char, u32> {
    let mut out = HashMap::new();
    for (item, _, _) in rows.iter().filter(|r| !r.1) {
        let c = first(item);
        let parts = match hangul::decompose(c) {
            Some((l, v, t)) => vec![Some(l), Some(v), t],
            None => vec![Some(c)],
        };
        for p in parts.into_iter().flatten() {
            *out.entry(p).or_insert(0) += 1;
        }
    }
    out
}

/// Drill weight of a jamo: its own and its look-alikes' recent mistakes.
fn weight(j: &KoJamo, miss: &HashMap<char, u32>) -> u32 {
    let m = |c: char| miss.get(&c).copied().unwrap_or(0);
    1 + 3 * m(first(&j.jamo)) + 2 * j.look_alike.iter().map(|s| m(first(s))).sum::<u32>()
}

/// `n` jamo by weight, without repeats until the pool runs out.
fn pick_units<'a>(
    pool: &[&'a KoJamo],
    miss: &HashMap<char, u32>,
    n: usize,
    rng: &mut impl Rng,
) -> Vec<&'a KoJamo> {
    let fresh = || pool.iter().map(|j| weight(j, miss)).collect::<Vec<u32>>();
    let mut weights = fresh();
    let mut out = Vec::with_capacity(n);
    while out.len() < n && !pool.is_empty() {
        let total: u32 = weights.iter().sum();
        if total == 0 {
            weights = fresh();
            continue;
        }
        let mut roll = rng.random_range(0..total);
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
        out.push(pool[at]);
        weights[at] = 0;
    }
    out
}

/// Representative final of a syllable as the engine pronounces it alone (닭 → ㄱ, 밟 → ㅂ).
fn spoken_final(s: char) -> Option<char> {
    let spoken = pron::pron(&s.to_string()).text;
    hangul::decompose(first(&spoken))?.2
}

fn question(
    lib: &Library,
    mode: &str,
    j: &KoJamo,
    as_tail: bool,
    pool: &[&KoJamo],
    rng: &mut impl Rng,
) -> Value {
    // A few random letters of the set fill up the options; romanising the whole set per
    // question cost more than the rest of the request.
    let syllables = |rng: &mut _| -> Vec<String> {
        (0..6)
            .map(|_| syllable_for(pick(rng, pool), as_tail, rng).to_string())
            .collect()
    };
    match mode {
        "read" | "listen" => {
            let s = syllable_for(j, as_tail, rng);
            let near: Vec<String> = near_syllables(lib, s).iter().map(char::to_string).collect();
            let fill = syllables(rng);
            if mode == "read" {
                let rr = |x: &String| romaja::rr(x, false);
                let opts = options(
                    romaja::rr(&s.to_string(), false),
                    near.iter().map(rr).collect(),
                    fill.iter().map(rr).collect(),
                    rng,
                );
                json!({"mode":mode,"item":s.to_string(),"prompt":s.to_string(),"options":opts,"audio_text":Value::Null,"focus":focus_of(mode,&s.to_string())})
            } else {
                let opts = options(s.to_string(), near, fill, rng);
                json!({"mode":mode,"item":s.to_string(),"prompt":"Nghe và chọn chữ đúng","options":opts,"audio_text":s.to_string(),"focus":focus_of(mode,&s.to_string())})
            }
        }
        "triplet" => {
            let c = first(&j.jamo);
            let (lead, vowel) = if hangul::laryngeal(c).is_some() {
                (c, pick(rng, &EASY_VOWELS))
            } else {
                let vowel = if VOWELS.contains(&c) {
                    c
                } else {
                    pick(rng, &EASY_VOWELS)
                };
                (
                    pick(
                        rng,
                        &[
                            'ㄱ', 'ㄷ', 'ㅂ', 'ㅈ', 'ㄲ', 'ㄸ', 'ㅃ', 'ㅉ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅊ',
                        ],
                    ),
                    vowel,
                )
            };
            let syl = |x| hangul::compose(x, vowel, None).map(|s| s.to_string());
            let item = syl(lead).unwrap_or_default();
            let mut opts: Vec<String> = series(lead).into_iter().filter_map(syl).collect();
            opts.shuffle(rng);
            json!({"mode":mode,"item":item,"prompt":"Nghe và chọn âm đúng","options":opts,"audio_text":item,"focus":"laryngeal"})
        }
        "build" => {
            let s = syllable_for(j, as_tail, rng);
            let (l, v, t) = hangul::decompose(s).unwrap_or(('ㅇ', 'ㅏ', None));
            let tiles = |right: char, near: Vec<char>, rng: &mut _| -> Vec<String> {
                let mut v = vec![right.to_string()];
                for x in near {
                    if v.len() == 3 {
                        break;
                    }
                    if !v.contains(&x.to_string()) {
                        v.push(x.to_string());
                    }
                }
                v.shuffle(rng);
                v
            };
            let lead_near: Vec<char> = series(l).into_iter().chain(look_alikes(lib, l)).collect();
            let vowel_near: Vec<char> = VOWELS
                .iter()
                .copied()
                .filter(|&x| grade::confusable(v, x))
                .chain(look_alikes(lib, v))
                .chain(EASY_VOWELS)
                .collect();
            let tail = t.map(|t| {
                let mut v = tiles(
                    t,
                    look_alikes(lib, t).into_iter().chain(series(t)).collect(),
                    rng,
                );
                v.push(String::new());
                v
            });
            let tiles = json!({"lead":tiles(l, lead_near, rng),"vowel":tiles(v, vowel_near, rng),"tail":tail});
            json!({"mode":mode,"item":s.to_string(),"prompt":"Nghe rồi ghép chữ","options":[],"tiles":tiles,"audio_text":s.to_string(),"focus":focus_of(mode,&s.to_string())})
        }
        "batchim" => {
            let s = syllable_for(j, true, rng);
            json!({"mode":mode,"item":s.to_string(),"prompt":s.to_string(),"options":REPS,"audio_text":Value::Null,"focus":"batchim"})
        }
        _ => {
            let n = stroke_count(lib, &j.jamo);
            json!({"mode":mode,"item":j.jamo,"prompt":j.name,"options":[],"strokes":n,"audio_text":j.example.syllable,"focus":focus_of(mode,&j.jamo)})
        }
    }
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

/// `GET /api/ko/drill?mode=&set=&focus=`: 10 questions, weighted to the learner's mistakes.
pub async fn drill(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<DrillQuery>,
) -> Result<Json<Value>, ApiError> {
    let mode = q.mode.as_deref().unwrap_or("read");
    let set = q.set.as_deref().unwrap_or("basic");
    let focus = q.focus.as_deref().unwrap_or("mixed");
    if !MODES.contains(&mode) || !SETS.contains(&set) || !FOCUS.contains(&focus) {
        return Err(ApiError::bad_request("mode/set/focus không hợp lệ"));
    }
    let lib = &s.library;
    let usable = |j: &&KoJamo| match mode {
        "write" => {
            stroke_count(lib, &j.jamo).is_some()
                && hangul::split(first(&j.jamo)).is_none_or(|_| j.kind == "vowel")
        }
        "batchim" => TAILS.contains(&first(&j.jamo)),
        _ => true,
    };
    let base: Vec<&KoJamo> = lib
        .ko_jamo
        .iter()
        .filter(|j| in_set(j, set))
        .filter(usable)
        .collect();
    // A set with nothing for this mode (vowels for 받침) falls back to every letter.
    let base = if base.is_empty() {
        lib.ko_jamo.iter().filter(usable).collect()
    } else {
        base
    };
    let focused: Vec<&KoJamo> = base
        .iter()
        .copied()
        .filter(|j| in_focus(j, focus))
        .collect();
    let pool = if focused.is_empty() { base } else { focused };
    if pool.is_empty() {
        return Err(ApiError::not_found());
    }
    let rows = recent(&s.db.conn(), u, RECENT_ANSWERS)?;
    let miss = misses(&rows);
    let as_tail = matches!(set, "batchim" | "double") || focus == "batchim";
    let mut rng = rand::rng();
    let questions: Vec<Value> = pick_units(&pool, &miss, QUESTIONS, &mut rng)
        .into_iter()
        .map(|j| question(lib, mode, j, as_tail, &pool, &mut rng))
        .collect();
    Ok(Json(json!({
        "mode":mode,"set":set,"focus":focus,"questions":questions,"gate":gate_json(&rows)
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnswerInput {
    mode: String,
    item: String,
    #[serde(default)]
    answered: Option<String>,
    #[serde(default)]
    mistakes: Option<u32>,
    /// The contract's client-side copies: expected and focus are derived from the item here so
    /// a client cannot make the gate easier; `total` comes from the stroke table; `ms` has no
    /// column (migration 019).
    #[serde(default, rename = "expected")]
    _expected: Option<String>,
    #[serde(default, rename = "focus")]
    _focus: Option<String>,
    #[serde(default, rename = "total")]
    _total: Option<u32>,
    #[serde(default, rename = "ms")]
    _ms: Option<i64>,
}

/// A typed answer as one syllable: compatibility jamo typed one by one (ㄱ ㅏ ㅇ) are composed.
fn as_syllable(s: &str) -> String {
    let n = normalize_ko(s).replace(' ', "");
    let cs: Vec<char> = n.chars().collect();
    let composed = match cs.as_slice() {
        [l, v] => hangul::compose(*l, *v, None),
        [l, v, t] => hangul::compose(*l, *v, Some(*t)),
        _ => None,
    };
    composed.map_or(n, |c| c.to_string())
}

/// Wrong answer that only swaps a look-alike letter (ㅏ/ㅓ, ㄷ/ㄹ).
fn look_alike_slip(lib: &Library, expected: char, given: char) -> bool {
    let (Some(e), Some(g)) = (hangul::decompose(expected), hangul::decompose(given)) else {
        return look_alikes(lib, expected).contains(&given);
    };
    let pairs = [(e.0, g.0), (e.1, g.1)];
    let diff: Vec<_> = pairs.iter().filter(|p| p.0 != p.1).collect();
    e.2 == g.2 && diff.len() == 1 && look_alikes(lib, diff[0].0).contains(&diff[0].1)
}

fn note_vi(kind: &str, expected: &str) -> String {
    match kind {
        "ok" => "Đúng.".into(),
        "laryngeal" => format!(
            "Nhầm âm thường / căng / bật hơi (ㄱ ㄲ ㅋ). Âm căng không bật hơi, âm bật hơi có luồng hơi mạnh. Đáp án: {expected}."
        ),
        "batchim" => format!("Nhầm phụ âm cuối (받침). Đáp án: {expected}."),
        "vowel" => format!("Nhầm nguyên âm gần nhau (ㅓ/ㅗ, ㅐ/ㅔ, ㅡ/ㅜ). Đáp án: {expected}."),
        "liaison" => format!("Đã viết theo cách đọc (nối âm); chữ viết vẫn giữ 받침: {expected}."),
        "spacing" => "Chỉ khác khoảng trắng.".into(),
        "look_alike" => format!("Nhầm chữ trông giống nhau. Đáp án: {expected}."),
        "strokes" => "Sai nhiều nét: viết lại theo thứ tự nét.".into(),
        _ => format!("Chưa đúng. Đáp án: {expected}."),
    }
}

/// `(expected, answered, correct, feedback kind)` of one drill answer.
fn grade_answer(
    lib: &Library,
    input: &AnswerInput,
) -> Result<(String, String, bool, &'static str), ApiError> {
    let item = input.item.trim();
    let c = first(item);
    if item.chars().count() != 1 {
        return Err(ApiError::bad_request("item là một chữ Hangul"));
    }
    if input.mode == "write" {
        let strokes = stroke_count(lib, item).ok_or_else(ApiError::not_found)?;
        let mistakes = input
            .mistakes
            .ok_or_else(|| ApiError::bad_request("Thiếu mistakes"))?;
        let ok = grade::write_passes(mistakes as usize, strokes);
        let kind = if ok { "ok" } else { "strokes" };
        return Ok((item.into(), format!("{mistakes}/{strokes}"), ok, kind));
    }
    let given = input.answered.as_deref().unwrap_or("").trim();
    if given.is_empty() || given.chars().count() > 50 {
        return Err(ApiError::bad_request("Đáp án trống hoặc quá dài"));
    }
    let Some((_, _, tail)) = hangul::decompose(c) else {
        return Err(ApiError::bad_request("item là một âm tiết Hangul"));
    };
    match input.mode.as_str() {
        "read" => {
            let expected = romaja::rr(item, false);
            if romaja::latin_matches(item, given) {
                return Ok((expected, given.into(), true, "ok"));
            }
            let kind = romaja::romaja_to_hangul_all(given)
                .iter()
                .find_map(|h| grade::classify(item, h).map(NearKind::name))
                .or_else(|| {
                    romaja::romaja_to_hangul_all(given)
                        .iter()
                        .any(|h| h.chars().count() == 1 && look_alike_slip(lib, c, first(h)))
                        .then_some("look_alike")
                })
                .unwrap_or("wrong");
            Ok((expected, given.into(), false, kind))
        }
        "batchim" => {
            if tail.is_none() {
                return Err(ApiError::bad_request("item phải có 받침"));
            }
            let expected = spoken_final(c).map(String::from).unwrap_or_default();
            let ok = normalize_ko(given) == expected;
            Ok((
                expected,
                given.into(),
                ok,
                if ok { "ok" } else { "batchim" },
            ))
        }
        _ => {
            let answered = as_syllable(given);
            if answered == item {
                return Ok((item.into(), answered, true, "ok"));
            }
            let kind = grade::classify(item, &answered)
                .map(NearKind::name)
                .or_else(|| {
                    (answered.chars().count() == 1 && look_alike_slip(lib, c, first(&answered)))
                        .then_some("look_alike")
                })
                .unwrap_or("wrong");
            Ok((item.into(), answered, false, kind))
        }
    }
}

/// `POST /api/ko/drill/answer`: grade, log to `ko_drill_log`, return the gate progress.
pub async fn answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<AnswerInput>,
) -> Result<Json<Value>, ApiError> {
    if !MODES.contains(&input.mode.as_str()) {
        return Err(ApiError::bad_request("mode không hợp lệ"));
    }
    let (expected, answered, correct, kind) = grade_answer(&s.library, &input)?;
    let item = input.item.trim();
    let c = s.db.conn();
    c.execute_cached(
        "INSERT INTO ko_drill_log(user_id,kind,item,mode,focus,expected,answered,correct,feedback) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        params![u, kind_of(&input.mode), item, input.mode, focus_of(&input.mode, item), expected, answered, correct, kind],
    )?;
    Ok(Json(json!({
        "correct":correct,"expected":expected,"answered":answered,
        "feedback":{"kind":kind,"note_vi":note_vi(kind,&expected)},
        "gate":gate_progress(&c,u)?
    })))
}

/// `GET /api/ko/hangul`: the jamo table with stroke counts.
pub async fn table(State(s): State<AppState>, _u: CurrentUser) -> Json<Value> {
    let rows: Vec<Value> = s
        .library
        .ko_jamo
        .iter()
        .map(|j| {
            let mut v = json!(j);
            v["strokes"] = json!(stroke_count(&s.library, &j.jamo));
            v
        })
        .collect();
    Json(Value::Array(rows))
}

#[derive(Deserialize)]
pub struct PronQuery {
    #[serde(default)]
    text: String,
}

/// `GET /api/ko/pron?text=`: standard pronunciation with the rules applied. A course word
/// keeps the dictionary's form; when the engine disagrees (morpheme-dependent rules) the steps
/// are left out instead of explaining a different result.
pub async fn pronounce(
    State(s): State<AppState>,
    _u: CurrentUser,
    Query(q): Query<PronQuery>,
) -> Result<Json<Value>, ApiError> {
    let text = normalize_ko(&q.text);
    if text.is_empty() || text.chars().count() > 100 || !text.chars().any(hangul::is_syllable) {
        return Err(ApiError::bad_request("Nhập chữ Hangul (tối đa 100 ký tự)"));
    }
    let lib = &s.library;
    let word = crate::courses::course_index(lib)
        .lang_word_ids("ko")
        .iter()
        .map(|&i| &lib.course_words[i])
        .find(|w| w.term == text);
    let ko = word.and_then(|w| w.ko.as_deref());
    let engine = pron::pron(&text);
    let (said, source) = match ko.and_then(|k| Some((k, k.src.get("pron")?))) {
        Some((k, src)) if src != "rule" => {
            (k.pron.clone().unwrap_or_else(|| text.clone()), src.as_str())
        }
        _ => (engine.text.clone(), "rule"),
    };
    let exception = said != engine.text;
    let steps: Vec<Value> = if exception {
        vec![]
    } else {
        engine
            .steps
            .iter()
            .map(|st| {
                let rule = lib.ko_pron_rules.iter().find(|r| r.id == st.rule);
                json!({"rule":st.rule,"from":st.from,"to":st.to,"at":st.at,"name_vi":rule.map(|r|&r.name_vi),"name_ko":rule.map(|r|&r.name_ko)})
            })
            .collect()
    };
    let noun = ko.is_some_and(|k| k.pos == "명사");
    Ok(Json(json!({
        "text":text,"pron":said,"rr":romaja::rr(&text,noun),"translit":romaja::translit(&text,false),
        "steps":steps,"source":source,"exception":exception
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The whole content tree: stroke tables are keyed by the language folder.
    fn lib() -> &'static Library {
        static LIB: std::sync::OnceLock<Library> = std::sync::OnceLock::new();
        LIB.get_or_init(|| {
            Library::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content")).0
        })
    }

    fn input(mode: &str, item: &str, answered: &str) -> AnswerInput {
        serde_json::from_value(json!({"mode":mode,"item":item,"answered":answered,"expected":"x","focus":"vowel","ms":900})).unwrap()
    }

    #[test]
    fn focus_and_kind_come_from_the_item() {
        assert_eq!(focus_of("listen", "까"), Some("laryngeal"));
        assert_eq!(focus_of("read", "각"), Some("batchim"));
        assert_eq!(focus_of("read", "워"), Some("vowel"));
        assert_eq!(focus_of("read", "가"), None);
        assert_eq!(focus_of("triplet", "가"), Some("laryngeal"));
        assert_eq!(focus_of("write", "ㄺ"), Some("batchim"));
        assert_eq!(
            (kind_of("triplet"), kind_of("batchim")),
            ("listen", "hangul")
        );
        assert_eq!(series('ㄷ'), ['ㄷ', 'ㄸ', 'ㅌ']);
        assert_eq!(series('ㅅ'), ['ㅅ', 'ㅆ']);
        assert_eq!(as_syllable("ㄱㅏㅇ"), "강");
        assert_eq!(spoken_final('밟'), Some('ㅂ'));
        assert_eq!(spoken_final('닭'), Some('ㄱ'));
        assert_eq!(spoken_final('낮'), Some('ㄷ'));
    }

    #[test]
    fn answers_are_graded_with_named_slips() {
        let lib = lib();
        let g = |m: &str, i: &str, a: &str| grade_answer(lib, &input(m, i, a)).unwrap();
        assert_eq!(
            g("read", "가", "ga"),
            ("ga".into(), "ga".into(), true, "ok")
        );
        assert_eq!(g("read", "까", "ka").3, "laryngeal");
        assert_eq!(g("listen", "어", "오").3, "vowel");
        assert_eq!(g("triplet", "까", "카").3, "laryngeal");
        assert!(g("build", "강", "ㄱㅏㅇ").2);
        assert!(g("batchim", "닭", "ㄱ").2);
        assert_eq!(g("batchim", "낮", "ㅈ").3, "batchim");
        assert!(grade_answer(lib, &input("batchim", "가", "ㄱ")).is_err());
        assert!(grade_answer(lib, &input("read", "가나", "gana")).is_err());
        let w: AnswerInput =
            serde_json::from_value(json!({"mode":"write","item":"ㄱ","mistakes":0,"total":1}))
                .unwrap();
        assert!(grade_answer(lib, &w).unwrap().2);
    }

    #[test]
    fn every_mode_and_set_yields_ten_answerable_questions() {
        let lib = lib();
        let mut rng = rand::rng();
        for set in SETS {
            for mode in MODES {
                let pool: Vec<&KoJamo> = lib.ko_jamo.iter().filter(|j| in_set(j, set)).collect();
                for j in pick_units(&pool, &HashMap::new(), QUESTIONS, &mut rng) {
                    let q = question(lib, mode, j, set == "batchim", &pool, &mut rng);
                    let item = q["item"].as_str().unwrap();
                    assert_eq!(item.chars().count(), 1, "{set} {mode} {q}");
                    if matches!(mode, "read" | "listen" | "triplet" | "batchim") {
                        assert!(
                            q["options"].as_array().unwrap().len() >= 2,
                            "{set} {mode} {q}"
                        );
                    }
                    if mode == "listen" || mode == "triplet" {
                        assert!(q["options"].as_array().unwrap().iter().any(|o| o == item));
                    }
                }
            }
        }
    }

    #[test]
    fn mistakes_weigh_the_letter_and_its_look_alikes() {
        let rows = vec![
            ("까".to_string(), false, None),
            ("가".to_string(), true, None),
        ];
        let miss = misses(&rows);
        assert_eq!((miss[&'ㄲ'], miss[&'ㅏ']), (1, 1));
        let lib = lib();
        let j = |c: &str| lib.ko_jamo.iter().find(|j| j.jamo == c).unwrap();
        assert!(weight(j("ㄲ"), &miss) > weight(j("ㄱ"), &miss));
        assert!(weight(j("ㅓ"), &miss) > weight(j("ㅜ"), &miss));
    }

    #[test]
    fn gate_needs_enough_hard_sound_answers() {
        let row = |ok, f: Option<&str>| ("가".to_string(), ok, f.map(String::from));
        let mut rows: Vec<_> = (0..60).map(|_| row(true, None)).collect();
        assert_eq!(gate_json(&rows)["passed"], false);
        rows.extend((0..20).map(|_| row(true, Some("batchim"))));
        assert_eq!(gate_json(&rows)["passed"], true);
        rows.splice(0..10, (0..10).map(|_| row(false, Some("laryngeal"))));
        assert_eq!(gate_json(&rows)["passed"], false);
    }
}
