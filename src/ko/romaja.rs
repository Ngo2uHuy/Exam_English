//! Romanisation both ways (§3.2): reversible transliteration (RR ch. 3 §8), standard Revised
//! Romanization over the pronunciation, and typed Latin back to Hangul.
#![allow(dead_code)]

use super::{
    hangul::{self, LEADS, TAILS, VOWELS},
    pron,
};

// Each table follows the order of the matching `hangul` array.
const T_LEADS: [&str; 19] = [
    "g", "kk", "n", "d", "tt", "l", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p",
    "h",
];
const VOWEL_ROMA: [&str; 21] = [
    "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we",
    "wi", "yu", "eu", "ui", "i",
];
const T_TAILS: [&str; 27] = [
    "g", "kk", "gs", "n", "nj", "nh", "d", "l", "lg", "lm", "lb", "ls", "lt", "lp", "lh", "m", "b",
    "bs", "s", "ss", "ng", "j", "ch", "k", "t", "p", "h",
];
/// Candidate cap: ambiguous input grows exponentially and the caller only previews or searches.
const MAX_CANDIDATES: usize = 32;

fn index(table: &[char], c: char) -> usize {
    table.iter().position(|&x| x == c).expect("jamo in table")
}

/// Spelling-based transliteration. With `hyphen`, a silent ㅇ inside a word is written `-`.
pub fn translit(s: &str, hyphen: bool) -> String {
    let mut out = String::new();
    let mut in_word = false;
    let mut prev_tail = None;
    let syllables = table(false);
    for c in s.chars() {
        let Some((l, v, t)) = hangul::decompose(c) else {
            out.push(c);
            in_word = false;
            prev_tail = None;
            continue;
        };
        // `-` marks a silent ㅇ, and any boundary that would otherwise be read another way
        // (없었습니다 eobs-eoss-seubnida).
        let misread = || {
            prev_tail.is_some_and(|p| {
                let run = format!("{}{}", T_TAILS[index(&TAILS, p)], T_LEADS[index(&LEADS, l)]);
                splits(&run, &syllables).first() != Some(&(Some(p), l))
            })
        };
        if hyphen && in_word && (l == 'ㅇ' || misread()) {
            out.push('-');
        }
        out.push_str(T_LEADS[index(&LEADS, l)]);
        out.push_str(VOWEL_ROMA[index(&VOWELS, v)]);
        if let Some(t) = t {
            out.push_str(T_TAILS[index(&TAILS, t)]);
        }
        in_word = true;
        prev_tail = t;
    }
    out
}

/// Standard Revised Romanization: romanises the pronunciation, but without 경음화, which RR
/// does not write. Nouns keep ㅎ after ㄱ, ㄷ, ㅂ (묵호 Mukho).
pub fn rr(s: &str, noun: bool) -> String {
    let spoken = pron::pron_for_rr(s, noun).text;
    let mut out = String::new();
    let mut prev_tail = None;
    for c in spoken.chars() {
        let Some((l, v, t)) = hangul::decompose(c) else {
            out.push(c);
            prev_tail = None;
            continue;
        };
        out.push_str(match l {
            'ㄹ' if prev_tail == Some('ㄹ') => "l",
            'ㄹ' => "r",
            _ => T_LEADS[index(&LEADS, l)],
        });
        out.push_str(VOWEL_ROMA[index(&VOWELS, v)]);
        out.push_str(match t {
            Some('ㄱ') => "k",
            Some('ㄷ') => "t",
            Some('ㅂ') => "p",
            Some(t) => T_TAILS[index(&TAILS, t)],
            None => "",
        });
        prev_tail = t;
    }
    out
}

struct Table {
    leads: Vec<(&'static str, char)>,
    tails: Vec<(&'static str, char)>,
}

fn table(rr: bool) -> Table {
    let mut leads: Vec<(&str, char)> = T_LEADS
        .into_iter()
        .zip(LEADS)
        .filter(|(s, _)| !s.is_empty())
        .collect();
    let mut tails: Vec<(&str, char)> = T_TAILS.into_iter().zip(TAILS).collect();
    if rr {
        leads.push(("r", 'ㄹ'));
        // RR finals k, t, p are pronunciation spellings of ㄱ, ㄷ, ㅂ.
        tails.retain(|(s, _)| !matches!(*s, "k" | "t" | "p"));
        tails.extend([("k", 'ㄱ'), ("t", 'ㄷ'), ("p", 'ㅂ')]);
    }
    Table { leads, tails }
}

/// Splits one consonant run between vowels into (final, initial), best first: the longest
/// initial wins.
fn splits(run: &str, table: &Table) -> Vec<(Option<char>, char)> {
    if run.is_empty() {
        return vec![(None, 'ㅇ')];
    }
    let mut out: Vec<(usize, Option<char>, char)> = Vec::new();
    for &(s, lead) in &table.leads {
        let Some(rest) = run.strip_suffix(s) else {
            continue;
        };
        if rest.is_empty() {
            out.push((s.len(), None, lead));
        } else if let Some(&(_, t)) = table.tails.iter().find(|(x, _)| *x == rest) {
            out.push((s.len(), Some(t), lead));
        }
    }
    out.sort_by_key(|x| std::cmp::Reverse(x.0));
    out.into_iter().map(|(_, t, l)| (t, l)).collect()
}

/// All readings of one hyphen-free chunk; empty when it is not romanised Korean.
fn parse_chunk(chunk: &str, table: &Table) -> Vec<String> {
    let mut runs = vec![String::new()];
    let mut vowels = Vec::new();
    let mut rest = chunk;
    while !rest.is_empty() {
        let vowel = VOWEL_ROMA
            .iter()
            .zip(VOWELS)
            .filter(|(s, _)| rest.starts_with(**s))
            .max_by_key(|(s, _)| s.len());
        if let Some((s, v)) = vowel {
            vowels.push(v);
            runs.push(String::new());
            rest = &rest[s.len()..];
        } else {
            let mut chars = rest.chars();
            runs.last_mut().expect("never empty").extend(chars.next());
            rest = chars.as_str();
        }
    }
    if vowels.is_empty() {
        return Vec::new();
    }
    let first = if runs[0].is_empty() {
        'ㅇ'
    } else {
        match table.leads.iter().find(|(s, _)| *s == runs[0]) {
            Some(&(_, l)) => l,
            None => return Vec::new(),
        }
    };
    let last_run = &runs[vowels.len()];
    let last = if last_run.is_empty() {
        None
    } else {
        match table.tails.iter().find(|(s, _)| s == last_run) {
            Some(&(_, t)) => Some(t),
            None => return Vec::new(),
        }
    };
    let mut partial = vec![(String::new(), first)];
    for (i, &v) in vowels.iter().enumerate() {
        let choices = if i + 1 < vowels.len() {
            splits(&runs[i + 1], table)
        } else {
            vec![(last, 'ㅇ')]
        };
        let mut next = Vec::new();
        for (text, lead) in &partial {
            for &(tail, following) in &choices {
                if let Some(c) = hangul::compose(*lead, v, tail) {
                    next.push((format!("{text}{c}"), following));
                }
            }
        }
        next.truncate(MAX_CANDIDATES);
        partial = next;
    }
    partial.into_iter().map(|(text, _)| text).collect()
}

/// Cartesian product of per-part readings, capped.
fn product(parts: Vec<Vec<String>>, sep: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    for (i, part) in parts.iter().enumerate() {
        let mut next = Vec::new();
        for head in &out {
            for tail in part {
                let sep = if i == 0 { "" } else { sep };
                next.push(format!("{head}{sep}{tail}"));
            }
        }
        next.truncate(MAX_CANDIDATES);
        out = next;
    }
    out
}

fn parse(s: &str, table: &Table) -> Vec<String> {
    let words = s
        .split_whitespace()
        .map(|w| {
            product(
                w.split('-')
                    .filter(|c| !c.is_empty())
                    .map(|c| parse_chunk(c, table))
                    .collect(),
                "",
            )
        })
        .collect();
    product(words, " ")
}

/// Spellings that would be pronounced like `s`: undoes 연음 (으막 -> 음악) and 비음화
/// (함니 -> 합니) at every syllable boundary, the unchanged form first.
fn spellings(s: &str) -> Vec<String> {
    let mut out = vec![s.chars().collect::<Vec<char>>()];
    let len = out[0].len();
    for i in 1..len {
        let mut more = Vec::new();
        for form in &out {
            let (Some((l1, v1, t1)), Some((l2, v2, t2))) =
                (hangul::decompose(form[i - 1]), hangul::decompose(form[i]))
            else {
                continue;
            };
            let mut push = |a: Option<char>, b: Option<char>| {
                if let (Some(a), Some(b)) = (a, b) {
                    let mut f = form.clone();
                    f[i - 1] = a;
                    f[i] = b;
                    more.push(f);
                }
            };
            if t1.is_none() && l2 != 'ㅇ' && TAILS.contains(&l2) {
                push(
                    hangul::compose(l1, v1, Some(l2)),
                    hangul::compose('ㅇ', v2, t2),
                );
            }
            let plain = match (t1, l2) {
                (Some('ㅇ'), 'ㄴ' | 'ㅁ') => Some('ㄱ'),
                (Some('ㄴ'), 'ㄴ' | 'ㅁ') => Some('ㄷ'),
                (Some('ㅁ'), 'ㄴ' | 'ㅁ') => Some('ㅂ'),
                _ => None,
            };
            if plain.is_some() {
                push(hangul::compose(l1, v1, plain), Some(form[i]));
            }
        }
        out.append(&mut more);
        out.truncate(MAX_CANDIDATES);
    }
    out.into_iter().map(|f| f.into_iter().collect()).collect()
}

/// Hangul candidates for typed Latin: transliteration readings first, then spellings behind
/// a standard romanisation. For input preview and search only, never for grading.
pub fn romaja_to_hangul_all(s: &str) -> Vec<String> {
    let s = s.to_lowercase();
    let mut out = parse(&s, &table(false));
    out.extend(parse(&s, &table(true)).iter().flat_map(|h| spellings(h)));
    let mut seen = std::collections::HashSet::new();
    out.retain(|c| seen.insert(c.clone()));
    out.truncate(MAX_CANDIDATES);
    out
}

fn squash(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphabetic())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

/// A typed romanisation is right when it is the transliteration or the standard romanisation
/// of `expected`, ignoring hyphens, spaces and case.
pub fn latin_matches(expected: &str, typed: &str) -> bool {
    let typed = squash(typed);
    !typed.is_empty()
        && [
            translit(expected, false),
            rr(expected, false),
            rr(expected, true),
        ]
        .iter()
        .any(|a| squash(a) == typed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Fixture {
        translit: Vec<(String, String)>,
        rr: Vec<(String, String)>,
        rr_noun: Vec<(String, String)>,
        input: Vec<(String, String)>,
    }

    #[test]
    fn fixture_cases() {
        let f: Fixture = serde_json::from_str(include_str!("fixtures/romaja.json")).unwrap();
        for (ko, roma) in &f.translit {
            assert_eq!(&translit(ko, true), roma, "{ko}");
            assert_eq!(&romaja_to_hangul_all(roma)[0], ko, "{roma}");
            assert!(latin_matches(ko, roma), "{ko} {roma}");
        }
        for (cases, noun) in [(&f.rr, false), (&f.rr_noun, true)] {
            for (ko, roma) in cases {
                assert_eq!(rr(ko, noun), roma.to_lowercase(), "{ko}");
                assert!(latin_matches(ko, roma), "{ko} {roma}");
            }
        }
        for (roma, ko) in &f.input {
            let all = romaja_to_hangul_all(roma);
            assert!(all.contains(ko), "{roma} -> {ko}: {all:?}");
        }
    }

    #[test]
    fn transliteration_round_trips_every_final_before_a_vowel_or_consonant() {
        for t in TAILS {
            let first = hangul::compose('ㄱ', 'ㅏ', Some(t)).unwrap();
            for next in ['아', '다'] {
                let word = format!("{first}{next}");
                let all = romaja_to_hangul_all(&translit(&word, true));
                assert!(all.contains(&word), "{word}: {all:?}");
            }
        }
    }

    #[test]
    fn rejects_non_korean_input() {
        assert!(romaja_to_hangul_all("xyz").is_empty());
        assert!(!latin_matches("집", ""));
        assert!(!latin_matches("집", "jim"));
    }
}
