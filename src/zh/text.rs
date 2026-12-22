//! Chinese text helpers shared by validation, grading and counting.
//! Also: normalize_zh, t2s, character diff, max-match segmentation and chrF.
// Public API is consumed by later phases (roadmap, scoring, speech); not every item is used yet.
#![allow(dead_code)]
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

// The language-neutral core lives in crate::cjk; these names stay so callers need no change.
use crate::cjk::text::{self as core, Align};
pub use crate::cjk::text::{count_han, fold_fullwidth, has_han, is_han};

/// Splits text into counting units: each Han character is one unit, other runs split on
/// whitespace. Chinese has no spaces, so whitespace counting would see a paragraph as one word.
pub fn units(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    for c in s.chars() {
        if is_han(c) || c.is_whitespace() {
            if !word.is_empty() {
                out.push(std::mem::take(&mut word));
            }
            if is_han(c) {
                out.push(c.to_string());
            }
        } else {
            word.push(c);
        }
    }
    if !word.is_empty() {
        out.push(word);
    }
    out
}

/// Half-width punctuation directly next to a Han character (HSK text uses full-width marks).
pub fn halfwidth_punct_near_han(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    chars.iter().enumerate().any(|(i, &c)| {
        matches!(c, ',' | '.' | '?' | '!' | ':' | ';')
            && (i > 0 && is_han(chars[i - 1]) || chars.get(i + 1).is_some_and(|&n| is_han(n)))
    })
}

fn t2s_map() -> &'static HashMap<char, char> {
    static MAP: OnceLock<HashMap<char, char>> = OnceLock::new();
    MAP.get_or_init(|| {
        include_str!("t2s.tsv")
            .lines()
            .filter(|l| !l.starts_with('#'))
            .filter_map(|l| {
                let (t, s) = l.split_once('\t')?;
                Some((t.chars().next()?, s.chars().next()?))
            })
            .collect()
    })
}

/// Traditional → simplified, character by character (table from the HSK character list).
pub fn t2s(s: &str) -> String {
    let m = t2s_map();
    s.chars().map(|c| *m.get(&c).unwrap_or(&c)).collect()
}

/// Comparison form of a Chinese answer: half-width, no whitespace or punctuation, simplified,
/// lowercase Latin. Tone-mark combining characters survive so pinyin is not mangled.
pub fn normalize_zh(s: &str) -> String {
    t2s(&fold_fullwidth(s))
        .chars()
        .filter(|&c| c.is_alphanumeric() || ('\u{0300}'..='\u{036f}').contains(&c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// Outcome of comparing one expected character with what was typed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CharDiff {
    Same(char),
    /// Different character, identical pinyin (e.g. 在 / 再).
    Homophone {
        expected: char,
        got: char,
    },
    /// Different character, same syllable but another tone (e.g. 妈 / 马).
    ToneOnly {
        expected: char,
        got: char,
    },
    Wrong {
        expected: char,
        got: char,
    },
    Missing(char),
    Extra(char),
}

fn pinyin_keys(c: char, readings: &dyn Fn(char) -> Vec<String>) -> Vec<(String, u8)> {
    readings(c)
        .iter()
        .filter_map(|r| super::pinyin::split_syllables(r))
        .filter_map(|v| v.into_iter().next())
        .map(|s| (s.base, s.tone))
        .collect()
}

fn classify(e: char, g: char, readings: &dyn Fn(char) -> Vec<String>) -> CharDiff {
    let (ke, kg) = (pinyin_keys(e, readings), pinyin_keys(g, readings));
    if ke.iter().any(|a| kg.contains(a)) {
        CharDiff::Homophone {
            expected: e,
            got: g,
        }
    } else if ke.iter().any(|a| kg.iter().any(|b| a.0 == b.0)) {
        CharDiff::ToneOnly {
            expected: e,
            got: g,
        }
    } else {
        CharDiff::Wrong {
            expected: e,
            got: g,
        }
    }
}

/// Character diff via LCS. Characters between matches are paired by position and classified
/// with `readings` (all pinyin readings of a character); leftovers are Missing / Extra.
/// Inputs should already be `normalize_zh`-ed.
pub fn diff_chars(
    expected: &str,
    got: &str,
    readings: &dyn Fn(char) -> Vec<String>,
) -> Vec<CharDiff> {
    core::align(expected, got)
        .into_iter()
        .map(|a| match a {
            Align::Same(c) => CharDiff::Same(c),
            Align::Sub(e, g) => classify(e, g, readings),
            Align::Missing(c) => CharDiff::Missing(c),
            Align::Extra(c) => CharDiff::Extra(c),
        })
        .collect()
}

/// Share of expected characters typed correctly (LCS-based), 0.0–1.0.
pub fn char_accuracy(diff: &[CharDiff]) -> f64 {
    let expected = diff
        .iter()
        .filter(|d| !matches!(d, CharDiff::Extra(_)))
        .count();
    let same = diff
        .iter()
        .filter(|d| matches!(d, CharDiff::Same(_)))
        .count();
    core::accuracy(same, expected, diff.len())
}

/// Max-match word segmenter over a word list (e.g. all HSK terms).
pub struct Lexicon {
    words: HashSet<String>,
    max_len: usize,
}

impl Lexicon {
    pub fn new<I, S>(words: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let words: HashSet<String> = words.into_iter().map(|w| w.as_ref().to_string()).collect();
        let max_len = words.iter().map(|w| w.chars().count()).max().unwrap_or(1);
        Self { words, max_len }
    }

    /// Longest-match-first segmentation of Han runs (unknown characters become one-char tokens);
    /// runs of other characters stay whole, whitespace is dropped.
    pub fn segment(&self, s: &str) -> Vec<String> {
        core::max_match(s, &self.words, self.max_len, is_han)
    }
}

/// chrF (character n-grams n = 1–3, β = 2) between two texts after `normalize_zh`, 0.0–1.0.
pub fn chrf(hyp: &str, reference: &str) -> f64 {
    let (h, r): (Vec<char>, Vec<char>) = (
        normalize_zh(hyp).chars().collect(),
        normalize_zh(reference).chars().collect(),
    );
    core::chrf_chars(&h, &r)
}

/// chrF against the closest of several reference translations.
pub fn chrf_best(hyp: &str, references: &[&str]) -> f64 {
    references.iter().map(|r| chrf(hyp, r)).fold(0.0, f64::max)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn han_counting_and_fullwidth_folding() {
        assert_eq!(count_han("我爱AA制, T恤。"), 4);
        assert_eq!(fold_fullwidth("ＢＡＣ，１\u{3000}x"), "BAC,1 x");
        assert_eq!(units("我是 student 。"), vec!["我", "是", "student", "。"]);
        assert!(halfwidth_punct_near_han("你好,我"));
        assert!(!halfwidth_punct_near_han("你好，我。 ok, fine"));
    }

    fn readings(c: char) -> Vec<String> {
        match c {
            '在' | '再' => vec!["zài".into()],
            '妈' => vec!["mā".into()],
            '马' => vec!["mǎ".into()],
            '好' => vec!["hǎo".into(), "hào".into()],
            '号' => vec!["hào".into()],
            '我' => vec!["wǒ".into()],
            '你' => vec!["nǐ".into()],
            _ => vec![],
        }
    }

    #[test]
    fn t2s_and_normalize() {
        assert_eq!(t2s("學習漢語"), "学习汉语");
        assert_eq!(t2s("hello 你好"), "hello 你好");
        assert_eq!(normalize_zh("　我，愛 学习！ABC ｄｅ。"), "我爱学习abcde");
        assert_eq!(normalize_zh("Hello, World."), "helloworld");
        assert_eq!(normalize_zh("？！、"), "");
    }

    #[test]
    fn t2s_table_is_single_chars() {
        let m = t2s_map();
        assert!(m.len() > 500, "{}", m.len());
        assert_eq!(m.get(&'兒'), Some(&'儿'));
    }

    #[test]
    fn diff_classifies_errors() {
        let d = diff_chars("我在家", "我再家", &readings);
        assert_eq!(
            d,
            vec![
                CharDiff::Same('我'),
                CharDiff::Homophone {
                    expected: '在',
                    got: '再'
                },
                CharDiff::Same('家')
            ]
        );
        assert_eq!(
            diff_chars("妈", "马", &readings),
            vec![CharDiff::ToneOnly {
                expected: '妈',
                got: '马'
            }]
        );
        assert_eq!(
            diff_chars("你", "我", &readings),
            vec![CharDiff::Wrong {
                expected: '你',
                got: '我'
            }]
        );
        // multi-reading: 好 hào vs 号 hào are homophones
        assert!(matches!(
            diff_chars("好", "号", &readings)[0],
            CharDiff::Homophone { .. }
        ));
        assert_eq!(
            diff_chars("你好吗", "你吗", &readings),
            vec![
                CharDiff::Same('你'),
                CharDiff::Missing('好'),
                CharDiff::Same('吗')
            ]
        );
        assert_eq!(
            diff_chars("你好", "你好吗", &readings),
            vec![
                CharDiff::Same('你'),
                CharDiff::Same('好'),
                CharDiff::Extra('吗')
            ]
        );
        assert_eq!(diff_chars("", "", &readings), vec![]);
    }

    #[test]
    fn accuracy_from_diff() {
        let d = diff_chars("你好吗", "你吗", &readings);
        assert!((char_accuracy(&d) - 2.0 / 3.0).abs() < 1e-9);
        assert_eq!(char_accuracy(&diff_chars("你好", "你好", &readings)), 1.0);
        assert_eq!(char_accuracy(&diff_chars("你好", "", &readings)), 0.0);
        let extra = diff_chars("你", "你好好", &readings);
        assert_eq!(char_accuracy(&extra), 1.0);
        assert_eq!(char_accuracy(&[]), 1.0);
    }

    #[test]
    fn max_match_segments_by_lexicon() {
        let lx = Lexicon::new(["你好", "学生", "大学", "大学生", "我", "是"]);
        assert_eq!(lx.segment("我是大学生"), vec!["我", "是", "大学生"]);
        assert_eq!(lx.segment("你好 abc，学生"), vec!["你好", "abc，", "学生"]);
        assert_eq!(lx.segment("他学生"), vec!["他", "学生"]);
        assert_eq!(lx.segment(""), Vec::<String>::new());
        assert_eq!(
            Lexicon::new(Vec::<&str>::new()).segment("你好"),
            vec!["你", "好"]
        );
    }

    #[test]
    fn chrf_scores() {
        assert_eq!(chrf("我爱你。", "我 爱 你"), 1.0);
        assert_eq!(chrf("", ""), 1.0);
        assert_eq!(chrf("我", ""), 0.0);
        assert_eq!(chrf("我爱你", "他们"), 0.0);
        let near = chrf("我很爱学习汉语", "我爱学习汉语");
        let far = chrf("我喜欢吃苹果", "我爱学习汉语");
        assert!(near > 0.7 && near < 1.0, "{near}");
        assert!(far < near);
        assert_eq!(chrf("學習", "学习"), 1.0);
        assert_eq!(chrf_best("我爱你", &["他们", "我爱你"]), 1.0);
        assert_eq!(chrf_best("我爱你", &[]), 0.0);
    }
}
