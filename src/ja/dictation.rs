//! Japanese dictation (JAPANESE_PLAN.md §3.3): the expected line is cut into ruby units and
//! aligned to what was typed. A unit is right when the typed text equals its base or its reading,
//! so kana typed for kanji still counts (the answer note suggests the kanji spelling).
//! Diff categories: ok | substitution | homophone (other kanji with the same reading, e.g. 合う for
//! 会う; carries `hint_vi`) | missing | extra.
use serde_json::{Value, json};

use super::{
    kana,
    kanji::{JaKanji, reading_key, readings},
    ruby,
    text::normalize_ja,
};
use crate::{cjk::text::is_han, content::Library, courses::CourseWord};

/// Comparison form: width/punctuation folded, katakana read as hiragana. Kanji stay as they are.
fn fold(s: &str) -> Vec<char> {
    kana::to_hiragana(&normalize_ja(s)).chars().collect()
}

struct Unit {
    base: String,
    reading: Option<String>,
    alts: Vec<Vec<char>>,
    weight: usize,
    /// Char offset of `base` in the expected text.
    start: usize,
}

fn units(text: &str, furigana: Option<&str>) -> Vec<Unit> {
    let segments = furigana
        .and_then(|f| ruby::parse(f).ok())
        .filter(|s| ruby::plain(s) == text)
        .unwrap_or_else(|| {
            vec![ruby::Segment {
                base: text.to_string(),
                reading: None,
            }]
        });
    let mut out = Vec::new();
    let mut pos = 0usize;
    for seg in segments {
        let start = pos;
        pos += seg.base.chars().count();
        match seg.reading {
            Some(r) => {
                let base = fold(&seg.base);
                let mut alts = vec![base.clone()];
                if fold(&r) != base {
                    alts.push(fold(&r));
                }
                out.push(Unit {
                    weight: base.len().max(1),
                    base: seg.base,
                    reading: Some(r),
                    alts,
                    start,
                });
            }
            None => {
                for (n, c) in seg.base.chars().enumerate() {
                    let f = fold(&c.to_string());
                    if !f.is_empty() {
                        out.push(Unit {
                            base: c.to_string(),
                            reading: None,
                            alts: vec![f],
                            weight: 1,
                            start: start + n,
                        });
                    }
                }
            }
        }
    }
    out
}

#[derive(Clone, Copy)]
enum Op {
    Match(usize),
    Sub(usize),
    Missing,
    Extra,
}

/// Weighted edit alignment of units against typed characters.
pub fn grade(text: &str, furigana: Option<&str>, typed: &str, lib: &Library) -> Value {
    grade_with(
        text,
        furigana,
        typed,
        &Lexicon {
            kanji: &lib.ja_kanji,
            words: &lib.course_words,
        },
    )
}

/// Kanji and vocabulary used to tell a same-reading kanji mix-up (会う / 合う) from a plain error.
struct Lexicon<'a> {
    kanji: &'a [JaKanji],
    words: &'a [CourseWord],
}

fn ja_word<'a>(lex: &Lexicon<'a>, term: &str) -> Option<&'a CourseWord> {
    lex.words
        .iter()
        .find(|w| w.term == term && w.ja.as_deref().is_some_and(|j| !j.is_kanji()))
}

/// Does the typed kanji text read like the expected unit's reading? One kanji: any on/kun reading
/// (kun stem before the okurigana dot included); longer text: a vocabulary word with that kana.
fn same_reading(lex: &Lexicon, reading: &str, actual: &str) -> bool {
    let key = reading_key(reading);
    if key.is_empty() {
        return false;
    }
    if actual.chars().count() == 1 {
        return lex.kanji.iter().filter(|k| k.char == actual).any(|k| {
            readings(k).any(|r| {
                reading_key(r) == key || r.split('.').next().is_some_and(|s| reading_key(s) == key)
            })
        });
    }
    lex.words.iter().any(|w| {
        w.term == actual
            && w.ja
                .as_ref()
                .is_some_and(|j| !j.is_kanji() && reading_key(&j.kana) == key)
    })
}

fn homophone_hint(lex: &Lexicon, u: &Unit, actual: &str, text: &[char]) -> Option<String> {
    let reading = u.reading.as_deref()?;
    if actual == u.base
        || !actual.chars().any(is_han)
        || !u.base.chars().any(is_han)
        || !same_reading(lex, reading, actual)
    {
        return None;
    }
    let tail_at = u.start + u.base.chars().count();
    let tail: Vec<char> = text
        .iter()
        .skip(tail_at)
        .take_while(|c| ('\u{3041}'..='\u{309f}').contains(*c))
        .take(8)
        .copied()
        .collect();
    // Name a real word: the unit plus okurigana when listed (会う), else the dictionary form
    // behind an inflected tail (会いましょう → 会う), else the kanji alone, never "会いまし".
    let word = (1..=tail.len()).rev().find_map(|k| {
        let surface = format!("{}{}", u.base, tail[..k].iter().collect::<String>());
        if ja_word(lex, &surface).is_some() {
            return Some(surface);
        }
        super::conjugate::deinflect_if(&surface, |b| ja_word(lex, b).is_some())
            .into_iter()
            .map(|d| d.base)
            .find(|b| b.starts_with(&u.base))
    });
    let (want, wrong) = match word {
        Some(w) => {
            let rest = &w[u.base.len()..];
            (w.clone(), format!("{actual}{rest}"))
        }
        None => (u.base.clone(), actual.to_string()),
    };
    let meaning = ja_word(lex, &want)
        .map(|w| w.meaning_vi.as_str())
        .or_else(|| {
            lex.kanji
                .iter()
                .find(|k| k.char == u.base)
                .map(|k| k.meaning_vi.as_str())
        })
        .filter(|m| !m.is_empty());
    Some(match meaning {
        Some(m) => format!("Đồng âm: cần viết {want} ({m}), không phải {wrong}"),
        None => format!("Đồng âm: cần viết {want}, không phải {wrong}"),
    })
}

fn grade_with(text: &str, furigana: Option<&str>, typed: &str, lex: &Lexicon) -> Value {
    let units = units(text, furigana);
    let got = fold(typed);
    let (n, m) = (units.len(), got.len());
    let inf = usize::MAX / 2;
    let mut cost = vec![vec![inf; m + 1]; n + 1];
    let mut from: Vec<Vec<Option<Op>>> = vec![vec![None; m + 1]; n + 1];
    cost[0][0] = 0;
    for i in 0..=n {
        for j in 0..=m {
            let c = cost[i][j];
            if c >= inf {
                continue;
            }
            let mut relax = |ni: usize, nj: usize, add: usize, op: Op| {
                if c + add < cost[ni][nj] {
                    cost[ni][nj] = c + add;
                    from[ni][nj] = Some(op);
                }
            };
            if i < n {
                let u = &units[i];
                for (k, a) in u.alts.iter().enumerate() {
                    if j + a.len() <= m && got[j..j + a.len()] == a[..] {
                        relax(i + 1, j + a.len(), 0, Op::Match(k));
                    }
                }
                let longest = u.alts.iter().map(Vec::len).max().unwrap_or(1);
                for k in [1, longest] {
                    if k >= 1 && j + k <= m {
                        relax(i + 1, j + k, u.weight, Op::Sub(k));
                    }
                }
                relax(i + 1, j, u.weight, Op::Missing);
            }
            if j < m {
                relax(i, j + 1, 1, Op::Extra);
            }
        }
    }
    let (mut i, mut j) = (n, m);
    let mut rows: Vec<Value> = Vec::new();
    let mut matched = 0usize;
    let mut kana_for_kanji: Vec<Value> = Vec::new();
    let mut homophones: Vec<String> = Vec::new();
    let text_chars: Vec<char> = text.chars().collect();
    while i > 0 || j > 0 {
        let Some(op) = from[i][j] else { break };
        match op {
            Op::Match(k) => {
                let u = &units[i - 1];
                let len = u.alts[k].len();
                matched += u.weight;
                let via_reading = k == 1;
                if via_reading && u.base.chars().any(is_han) {
                    kana_for_kanji.push(json!({"base":u.base,"reading":u.reading}));
                }
                let actual: String = got[j - len..j].iter().collect();
                rows.push(json!({"expected":u.base,"actual":actual,"category":"ok","via":if via_reading {"reading"} else {"text"}}));
                i -= 1;
                j -= len;
            }
            Op::Sub(k) => {
                let u = &units[i - 1];
                let actual: String = got[j - k..j].iter().collect();
                if let Some(h) = homophone_hint(lex, u, &actual, &text_chars) {
                    rows.push(json!({"expected":u.base,"actual":actual,"category":"homophone","reading":u.reading,"hint_vi":h}));
                    homophones.push(h);
                } else {
                    rows.push(json!({"expected":u.base,"actual":actual,"category":"substitution","reading":u.reading}));
                }
                i -= 1;
                j -= k;
            }
            Op::Missing => {
                let u = &units[i - 1];
                rows.push(
                    json!({"expected":u.base,"actual":"","category":"missing","reading":u.reading}),
                );
                i -= 1;
            }
            Op::Extra => {
                rows.push(
                    json!({"expected":"","actual":got[j - 1].to_string(),"category":"extra"}),
                );
                j -= 1;
            }
        }
    }
    rows.reverse();
    kana_for_kanji.reverse();
    homophones.reverse();
    let total: usize = units.iter().map(|u| u.weight).sum();
    let accuracy = if total == 0 {
        f64::from(u8::from(m == 0))
    } else {
        matched as f64 / total as f64
    };
    let hint = kana_for_kanji
        .first()
        .map(|k| {
            format!(
                "Đúng cách đọc; trong bài nên viết {}",
                k["base"].as_str().unwrap_or("")
            )
        })
        .or_else(|| homophones.into_iter().next());
    json!({"lang":"ja","accuracy":accuracy,"diff":rows,"expected":text,"furigana":furigana,
        "chars":total,"kana_for_kanji":kana_for_kanji,"hint_vi":hint,
        "note_vi":"So khớp theo đoạn furigana: gõ kana thay kanji vẫn đúng; bỏ qua dấu câu, khoảng trắng; katakana so như hiragana."})
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{Lexicon, grade_with};

    fn grade(text: &str, furigana: Option<&str>, typed: &str) -> Value {
        grade_with(
            text,
            furigana,
            typed,
            &Lexicon {
                kanji: &[],
                words: &[],
            },
        )
    }

    #[test]
    fn same_reading_kanji_is_a_homophone_with_hint() {
        let kanji: Vec<super::JaKanji> = serde_json::from_value(json!([
            {"char":"会","jlpt":4,"strokes":6,"radical":9,"on":["カイ"],"kun":["あ.う"],"meaning_vi":"gặp","status":"draft"},
            {"char":"合","jlpt":4,"strokes":6,"radical":9,"on":["ゴウ"],"kun":["あ.う"],"meaning_vi":"hợp","status":"draft"},
            {"char":"学","jlpt":5,"strokes":8,"radical":39,"on":["ガク"],"kun":["まな.ぶ"],"meaning_vi":"học","status":"draft"}
        ]))
        .unwrap();
        let words: Vec<super::CourseWord> = serde_json::from_value(json!([
            {"id":"w1","lesson_id":"l","term":"会う","meaning_vi":"gặp","ja":{"kana":"あう","jlpt":5}}
        ]))
        .unwrap();
        let lex = Lexicon {
            kanji: &kanji,
            words: &words,
        };
        let f = Some("友達に{会|あ}う。");
        let r = grade_with("友達に会う。", f, "友達に合う。", &lex);
        let row = r["diff"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["category"] == "homophone")
            .unwrap();
        assert_eq!(row["expected"], "会");
        assert_eq!(
            row["hint_vi"],
            "Đồng âm: cần viết 会う (gặp), không phải 合う"
        );
        assert_eq!(r["hint_vi"], row["hint_vi"]);
        // A kanji with another reading stays a plain substitution.
        let r = grade_with("友達に会う。", f, "友達に学う。", &lex);
        let diff = r["diff"].as_array().unwrap();
        assert!(diff.iter().all(|d| d["category"] != "homophone"));
        assert!(diff.iter().any(|d| d["category"] == "substitution"));
    }

    #[test]
    fn kana_for_kanji_is_accepted_and_wrong_kanji_is_not() {
        let f = Some("{私|わたし}は{学校|がっこう}へ{行|い}きます。");
        let text = "私は学校へ行きます。";
        assert_eq!(grade(text, f, "私は学校へ行きます")["accuracy"], 1.0);
        let kana = grade(text, f, "わたしはがっこうへいきます");
        assert_eq!(kana["accuracy"], 1.0);
        assert_eq!(kana["kana_for_kanji"].as_array().unwrap().len(), 3);
        assert_eq!(grade(text, f, "ワタシは学校へ行きます")["accuracy"], 1.0);
        let wrong = grade(text, f, "私は学枚へ行きます");
        assert!(wrong["accuracy"].as_f64().unwrap() < 1.0);
        assert!(
            wrong["diff"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["category"] == "substitution" && d["expected"] == "学校")
        );
        assert!(
            grade(text, None, "私は学校へ")["accuracy"]
                .as_f64()
                .unwrap()
                < 1.0
        );
    }
}
