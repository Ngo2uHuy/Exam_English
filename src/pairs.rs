//! English minimal-pair listening with many voices (HVPT, EFFECTIVENESS_PLAN.md §2.9). The pairs
//! are found in the course words by their IPA: two words that differ in exactly one sound
//! Vietnamese learners confuse. Nothing is authored here.
use std::collections::{BTreeMap, HashMap, HashSet};

use axum::{
    Json, Router,
    extract::{Query, State},
    routing::{get, post},
};
use rand::RngExt;
use rusqlite::{Connection, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::Library,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/en/pairs", get(drill))
        .route("/api/en/pairs/answer", post(answer))
}

struct Contrast {
    code: &'static str,
    label_vi: &'static str,
    /// Normalized sounds; an empty `b` means the final sound of `a` is dropped.
    a: &'static str,
    b: &'static str,
}

const CONTRASTS: [Contrast; 18] = [
    c("i", "/ɪ/ và /iː/", "ɪ", "I"),
    c("u", "/ʊ/ và /uː/", "ʊ", "U"),
    c("ae", "/e/ và /æ/", "e", "æ"),
    c("uh", "/ʌ/ và /æ/", "ʌ", "æ"),
    c("ei", "/e/ và /eɪ/", "e", "E"),
    c("ths", "/θ/ và /s/", "θ", "s"),
    c("tht", "/θ/ và /t/", "θ", "t"),
    c("dh", "/ð/ và /d/", "ð", "d"),
    c("sz", "/s/ và /z/", "s", "z"),
    c("pb", "/p/ và /b/", "p", "b"),
    c("kg", "/k/ và /g/", "k", "g"),
    c("shs", "/ʃ/ và /s/", "ʃ", "s"),
    c("shch", "/ʃ/ và /tʃ/", "ʃ", "C"),
    c("lr", "/l/ và /r/", "l", "r"),
    c("end_t", "Âm cuối /t/", "t", ""),
    c("end_d", "Âm cuối /d/", "d", ""),
    c("end_s", "Âm cuối /s/, /z/", "s", ""),
    c("end_k", "Âm cuối /k/", "k", ""),
];

const fn c(
    code: &'static str,
    label_vi: &'static str,
    a: &'static str,
    b: &'static str,
) -> Contrast {
    Contrast {
        code,
        label_vi,
        a,
        b,
    }
}

/// Pairs kept per contrast, the most frequent words of the library first.
const PER_CONTRAST: usize = 16;
const RECENT: i64 = 30;
/// Same spelling, two pronunciations: a synthetic voice may read the other one.
const HETERONYMS: &[&str] = &[
    "bass", "bow", "close", "does", "dove", "excuse", "house", "lead", "live", "read", "row", "sow",
    "tear", "use", "wind", "wound",
];

pub struct Pair {
    contrast: usize,
    words: [usize; 2],
}

/// One character per sound, without stress, syllable marks or the British/American spelling of r.
fn sounds(ipa: &str) -> String {
    let first = ipa.split([',', ';']).next().unwrap_or("");
    let mut s: String = first
        .chars()
        .filter(|c| !matches!(c, '/' | '[' | ']' | 'ˈ' | 'ˌ' | '\'' | '.' | '(' | ')') && !c.is_whitespace())
        .collect();
    for (from, to) in [
        ("ɡ", "g"), ("əʊ", "O"), ("oʊ", "O"), ("eɪ", "E"), ("aɪ", "A"), ("aʊ", "W"), ("ɔɪ", "Y"),
        ("tʃ", "C"), ("dʒ", "J"), ("iː", "I"), ("i:", "I"), ("uː", "U"), ("u:", "U"), ("ː", ""),
        (":", ""), ("ɹ", "r"),
    ] {
        s = s.replace(from, to);
    }
    s
}

pub(crate) fn build(lib: &Library) -> Vec<Pair> {
    #[derive(Default)]
    struct Entry {
        index: usize,
        uses: usize,
        sounds: HashSet<String>,
    }
    let mut words: BTreeMap<&str, Entry> = BTreeMap::new();
    for (i, w) in lib.course_words.iter().enumerate() {
        let term = w.term.as_str();
        if term.len() < 2
            || w.ipa.is_empty()
            || w.meaning_vi.is_empty()
            || !term.bytes().all(|b| b.is_ascii_lowercase())
            || HETERONYMS.contains(&term)
            || lib.course_word_lang(w) != "en"
        {
            continue;
        }
        let e = words.entry(term).or_insert_with(|| Entry {
            index: i,
            ..Entry::default()
        });
        e.uses += 1;
        e.sounds.insert(sounds(&w.ipa));
    }
    let mut by_sound: HashMap<&str, Vec<&str>> = HashMap::new();
    for (term, e) in &words {
        for s in &e.sounds {
            by_sound.entry(s).or_default().push(term);
        }
    }
    let mut out = Vec::new();
    for (k, contrast) in CONTRASTS.iter().enumerate() {
        let mut found: Vec<(usize, &str, &str)> = Vec::new();
        for (term, e) in &words {
            for s in &e.sounds {
                let mut others: Vec<String> = Vec::new();
                if contrast.b.is_empty() {
                    let cut = s
                        .strip_suffix(contrast.a)
                        .or_else(|| (contrast.a == "s").then(|| s.strip_suffix('z')).flatten());
                    others.extend(cut.map(str::to_string));
                } else {
                    others.extend(s.match_indices(contrast.a).map(|(at, _)| {
                        format!("{}{}{}", &s[..at], contrast.b, &s[at + contrast.a.len()..])
                    }));
                }
                // Short words only: long ones differ in stress and are easy to tell apart.
                for o in others.iter().filter(|o| (2..=5).contains(&o.chars().count())) {
                    for other in by_sound.get(o.as_str()).into_iter().flatten() {
                        // Homophones in either accent (one source writes them alike) are no contrast.
                        if other != term && words[other].sounds.is_disjoint(&e.sounds) {
                            found.push((e.uses.min(words[other].uses), term, other));
                        }
                    }
                }
            }
        }
        found.sort_by(|x, y| y.0.cmp(&x.0).then(x.1.cmp(y.1)).then(x.2.cmp(y.2)));
        found.dedup();
        // Each word once per contrast, so one familiar word cannot fill the list.
        let mut used = HashSet::new();
        out.extend(
            found
                .into_iter()
                .filter(|(_, a, b)| {
                    let fresh = !used.contains(a) && !used.contains(b);
                    if fresh {
                        used.extend([*a, *b]);
                    }
                    fresh
                })
                .take(PER_CONTRAST)
                .map(|(_, a, b)| Pair {
                    contrast: k,
                    words: [words[a].index, words[b].index],
                }),
        );
    }
    out
}

fn pairs(lib: &Library) -> &[Pair] {
    lib.en_pairs.get_or_init(|| build(lib))
}

/// (attempts, correct) of the last answers per contrast.
fn recent(c: &Connection, u: i64) -> rusqlite::Result<HashMap<String, (i64, i64)>> {
    c.prepare_cached("SELECT contrast,COUNT(*),SUM(correct) FROM (SELECT contrast,correct,ROW_NUMBER() OVER (PARTITION BY contrast ORDER BY id DESC) rn FROM en_pair_log WHERE user_id=?1) WHERE rn<=?2 GROUP BY contrast")?
        .query_map(params![u, RECENT], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect()
}

/// Unheard contrasts and recent mistakes first; a mastered one still comes back now and then.
fn weight(recent: Option<&(i64, i64)>) -> u32 {
    match recent {
        None => 6,
        Some((n, ok)) => 1 + 2 * u32::try_from(n - ok).unwrap_or(0),
    }
}

fn stats_json(lib: &Library, by: &HashMap<String, (i64, i64)>) -> Value {
    let list = pairs(lib);
    let rows: Vec<Value> = CONTRASTS
        .iter()
        .enumerate()
        .filter(|(k, _)| list.iter().any(|p| p.contrast == *k))
        .map(|(_, c)| {
            let (n, ok) = by.get(c.code).copied().unwrap_or((0, 0));
            json!({"code":c.code,"label_vi":c.label_vi,"attempts":n,"correct":ok})
        })
        .collect();
    json!(rows)
}

fn word_json(lib: &Library, i: usize) -> Value {
    let w = &lib.course_words[i];
    json!({"term":w.term,"ipa":w.ipa,"meaning_vi":w.meaning_vi})
}

#[derive(Deserialize)]
struct DrillQuery {
    contrast: Option<String>,
}

async fn drill(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<DrillQuery>,
) -> Result<Json<Value>, ApiError> {
    let wanted = match q.contrast.as_deref().filter(|c| !c.is_empty()) {
        Some(code) => Some(
            CONTRASTS
                .iter()
                .position(|c| c.code == code)
                .ok_or_else(|| ApiError::bad_request("Cặp âm không có trong danh sách"))?,
        ),
        None => None,
    };
    let by = recent(&s.db.conn(), u)?;
    let list = pairs(&s.library);
    let open: Vec<usize> = (0..CONTRASTS.len())
        .filter(|k| wanted.is_none_or(|w| w == *k) && list.iter().any(|p| p.contrast == *k))
        .collect();
    let mut rng = rand::rng();
    let total: u32 = open.iter().map(|&k| weight(by.get(CONTRASTS[k].code))).sum();
    if total == 0 {
        return Err(ApiError::not_found());
    }
    let mut roll = rng.random_range(0..total);
    let k = open
        .iter()
        .copied()
        .find(|&k| {
            let w = weight(by.get(CONTRASTS[k].code));
            if roll < w {
                return true;
            }
            roll -= w;
            false
        })
        .unwrap_or(open[0]);
    let same: Vec<&Pair> = list.iter().filter(|p| p.contrast == k).collect();
    let pair = same[rng.random_range(0..same.len())];
    let target = rng.random_range(0..2usize);
    Ok(Json(json!({
        "contrast":CONTRASTS[k].code,"label_vi":CONTRASTS[k].label_vi,
        "options":pair.words.map(|w| &s.library.course_words[w].term),
        "audio_text":s.library.course_words[pair.words[target]].term,
        // The client maps this number to one of the voices it has, so every item can change speaker.
        "voice":rng.random_range(0..1000u32),
        "stats":stats_json(&s.library,&by),
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AnswerInput {
    contrast: String,
    expected: String,
    answered: String,
}

async fn answer(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<AnswerInput>,
) -> Result<Json<Value>, ApiError> {
    let term = |w: usize| s.library.course_words[w].term.as_str();
    let pair = pairs(&s.library)
        .iter()
        .find(|p| {
            let [a, b] = p.words.map(term);
            CONTRASTS[p.contrast].code == i.contrast
                && [a, b].contains(&i.expected.as_str())
                && [a, b].contains(&i.answered.as_str())
        })
        .ok_or_else(|| ApiError::bad_request("Cặp từ không hợp lệ"))?;
    let correct = i.expected == i.answered;
    let c = s.db.conn();
    c.execute_cached(
        "INSERT INTO en_pair_log(user_id,contrast,expected,answered,correct) VALUES(?1,?2,?3,?4,?5)",
        params![u, i.contrast, i.expected, i.answered, correct],
    )?;
    let by = recent(&c, u)?;
    Ok(Json(json!({
        "correct":correct,"words":pair.words.map(|w| word_json(&s.library, w)),
        "stats":stats_json(&s.library,&by),
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_ipa_to_one_character_per_sound() {
        assert_eq!(sounds("/ʃiːp/"), "ʃIp");
        assert_eq!(sounds("ˈt͡ʃeɪn".replace('͡', "").as_str()), "CEn");
        assert_eq!(sounds("/ɡəʊ/, /ɡoʊ/"), "gO");
    }

    #[test]
    fn weights_favor_unheard_and_weak_contrasts() {
        assert!(weight(None) > weight(Some(&(20, 20))));
        assert!(weight(Some(&(20, 5))) > weight(None));
    }

    #[test]
    fn library_pairs_differ_in_one_sound_and_never_sound_alike() {
        let (lib, _) = Library::load(std::path::Path::new("content"));
        let list = pairs(&lib);
        for (k, c) in CONTRASTS.iter().enumerate() {
            let n = list.iter().filter(|p| p.contrast == k).count();
            assert!(n >= 3, "{}: {n}", c.code);
        }
        for p in list {
            let [a, b] = p.words.map(|w| &lib.course_words[w]);
            assert_ne!(a.term, b.term);
            assert_ne!(sounds(&a.ipa), sounds(&b.ipa));
        }
    }
}
