//! Japanese dictation (JAPANESE_PLAN.md §3.3): the expected line is cut into ruby units and
//! aligned to what was typed. A unit is right when the typed text equals its base or its reading,
//! so kana typed for kanji still counts (the answer note suggests the kanji spelling).
use serde_json::{Value, json};

use super::{kana, ruby, text::normalize_ja};
use crate::cjk::text::is_han;

/// Comparison form: width/punctuation folded, katakana read as hiragana. Kanji stay as they are.
fn fold(s: &str) -> Vec<char> {
    kana::to_hiragana(&normalize_ja(s)).chars().collect()
}

struct Unit {
    base: String,
    reading: Option<String>,
    alts: Vec<Vec<char>>,
    weight: usize,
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
    for seg in segments {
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
                });
            }
            None => {
                for c in seg.base.chars() {
                    let f = fold(&c.to_string());
                    if !f.is_empty() {
                        out.push(Unit {
                            base: c.to_string(),
                            reading: None,
                            alts: vec![f],
                            weight: 1,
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
pub fn grade(text: &str, furigana: Option<&str>, typed: &str) -> Value {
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
                rows.push(json!({"expected":u.base,"actual":actual,"category":"substitution","reading":u.reading}));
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
    let total: usize = units.iter().map(|u| u.weight).sum();
    let accuracy = if total == 0 {
        f64::from(u8::from(m == 0))
    } else {
        matched as f64 / total as f64
    };
    let hint = kana_for_kanji.first().map(|k| {
        format!(
            "Đúng cách đọc; trong bài nên viết {}",
            k["base"].as_str().unwrap_or("")
        )
    });
    json!({"lang":"ja","accuracy":accuracy,"diff":rows,"expected":text,"furigana":furigana,
        "chars":total,"kana_for_kanji":kana_for_kanji,"hint_vi":hint,
        "note_vi":"So khớp theo đoạn furigana: gõ kana thay kanji vẫn đúng; bỏ qua dấu câu, khoảng trắng; katakana so như hiragana."})
}

#[cfg(test)]
mod tests {
    use super::grade;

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
