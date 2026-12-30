//! Neutral text core: Han detection, width folding, LCS alignment, chrF and max-match.
//! Normalisation (t2s for Chinese, kana folding for Japanese) stays in the language module
//! and is applied before calling in here.
use std::collections::{HashMap, HashSet};

/// CJK unified ideographs (basic, extensions A–F and compatibility block).
pub fn is_han(c: char) -> bool {
    matches!(c,
        '\u{4E00}'..='\u{9FFF}'
        | '\u{3400}'..='\u{4DBF}'
        | '\u{F900}'..='\u{FAFF}'
        | '\u{20000}'..='\u{2EBEF}'
        | '\u{30000}'..='\u{3134F}')
}

pub fn has_han(s: &str) -> bool {
    s.chars().any(is_han)
}

pub fn count_han(s: &str) -> usize {
    s.chars().filter(|&c| is_han(c)).count()
}

/// Full-width ASCII (U+FF01–FF5E) and the ideographic space become their half-width forms.
pub fn fold_fullwidth(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            '\u{3000}' => ' ',
            c => c,
        })
        .collect()
}

/// One step of a character alignment. `Sub` pairs an expected character with the one typed
/// in its place; the caller classifies it (homophone, tone, long vowel…).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Same(char),
    Sub(char, char),
    Missing(char),
    Extra(char),
}

/// LCS alignment of two already-normalised strings. Characters between matches are paired by
/// position; leftovers become Missing, then Extra.
pub fn align(expected: &str, got: &str) -> Vec<Align> {
    let e: Vec<char> = expected.chars().collect();
    let g: Vec<char> = got.chars().collect();
    let mut lcs = vec![vec![0usize; g.len() + 1]; e.len() + 1];
    for i in (0..e.len()).rev() {
        for j in (0..g.len()).rev() {
            lcs[i][j] = if e[i] == g[j] {
                lcs[i + 1][j + 1] + 1
            } else {
                lcs[i + 1][j].max(lcs[i][j + 1])
            };
        }
    }
    let mut out = Vec::new();
    let (mut dels, mut ins): (Vec<char>, Vec<char>) = (Vec::new(), Vec::new());
    let flush = |out: &mut Vec<Align>, dels: &mut Vec<char>, ins: &mut Vec<char>| {
        let pairs = dels.len().min(ins.len());
        for k in 0..pairs {
            out.push(Align::Sub(dels[k], ins[k]));
        }
        out.extend(dels.drain(..).skip(pairs).map(Align::Missing));
        out.extend(ins.drain(..).skip(pairs).map(Align::Extra));
        dels.clear();
        ins.clear();
    };
    let (mut i, mut j) = (0, 0);
    while i < e.len() || j < g.len() {
        if i < e.len() && j < g.len() && e[i] == g[j] {
            flush(&mut out, &mut dels, &mut ins);
            out.push(Align::Same(e[i]));
            i += 1;
            j += 1;
        } else if j >= g.len() || (i < e.len() && lcs[i + 1][j] >= lcs[i][j + 1]) {
            dels.push(e[i]);
            i += 1;
        } else {
            ins.push(g[j]);
            j += 1;
        }
    }
    flush(&mut out, &mut dels, &mut ins);
    out
}

/// Share of expected characters matched, 0.0–1.0 (`expected` excludes Extra steps).
pub fn accuracy(same: usize, expected: usize, steps: usize) -> f64 {
    if expected == 0 {
        return if steps == 0 { 1.0 } else { 0.0 };
    }
    same as f64 / expected as f64
}

fn ngram_counts(c: &[char], n: usize) -> HashMap<&[char], usize> {
    let mut m = HashMap::new();
    for w in c.windows(n) {
        *m.entry(w).or_insert(0) += 1;
    }
    m
}

/// chrF (character n-grams n = 1–3, β = 2) of two already-normalised texts, 0.0–1.0.
pub fn chrf_chars(h: &[char], r: &[char]) -> f64 {
    if h.is_empty() || r.is_empty() {
        return if h.is_empty() && r.is_empty() {
            1.0
        } else {
            0.0
        };
    }
    let (mut p_sum, mut r_sum, mut used) = (0.0, 0.0, 0.0);
    for n in 1..=3 {
        if h.len() < n || r.len() < n {
            continue;
        }
        let (hc, rc) = (ngram_counts(h, n), ngram_counts(r, n));
        let overlap: usize = hc
            .iter()
            .map(|(k, &v)| v.min(rc.get(k).copied().unwrap_or(0)))
            .sum();
        p_sum += overlap as f64 / (h.len() - n + 1) as f64;
        r_sum += overlap as f64 / (r.len() - n + 1) as f64;
        used += 1.0;
    }
    if used == 0.0 {
        return 0.0;
    }
    let (p, rc) = (p_sum / used, r_sum / used);
    if p + rc == 0.0 {
        0.0
    } else {
        5.0 * p * rc / (4.0 * p + rc)
    }
}

/// Longest-match-first segmentation of runs of `unit` characters against `words`; unknown
/// characters become one-char tokens, runs of other characters stay whole, whitespace drops.
pub fn max_match(
    s: &str,
    words: &HashSet<String>,
    max_len: usize,
    unit: impl Fn(char) -> bool,
) -> Vec<String> {
    let cs: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < cs.len() {
        if cs[i].is_whitespace() {
            i += 1;
        } else if !unit(cs[i]) {
            let start = i;
            while i < cs.len() && !unit(cs[i]) && !cs[i].is_whitespace() {
                i += 1;
            }
            out.push(cs[start..i].iter().collect());
        } else {
            let mut len = max_len.min(cs.len() - i);
            while len > 1 {
                let w: String = cs[i..i + len].iter().collect();
                if cs[i..i + len].iter().all(|&c| unit(c)) && words.contains(&w) {
                    break;
                }
                len -= 1;
            }
            out.push(cs[i..i + len].iter().collect());
            i += len;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn align_pairs_gaps_by_position() {
        use Align::*;
        assert_eq!(
            align("abcd", "axd"),
            vec![Same('a'), Sub('b', 'x'), Missing('c'), Same('d')]
        );
        assert_eq!(align("", "ab"), vec![Extra('a'), Extra('b')]);
        assert_eq!(accuracy(0, 0, 0), 1.0);
        assert_eq!(accuracy(0, 0, 2), 0.0);
    }

    #[test]
    fn chrf_and_max_match_are_language_neutral() {
        let k: Vec<char> = "たべる".chars().collect();
        assert_eq!(chrf_chars(&k, &k), 1.0);
        let words: HashSet<String> = ["日本".to_string()].into();
        assert_eq!(
            max_match("日本人 abc", &words, 2, is_han),
            vec!["日本", "人", "abc"]
        );
        assert_eq!(fold_fullwidth("ＡＢ　1"), "AB 1");
    }
}
