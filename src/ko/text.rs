//! Korean text helpers: answer normalisation, character counts (§3.1).

use super::hangul;
use crate::cjk::text::fold_fullwidth;

/// NFC for Hangul only: conjoining lead+vowel(+final) sequences become syllables. Lone jamo
/// stay as they are.
fn compose_jamo(s: &str) -> String {
    let mut out: Vec<char> = Vec::with_capacity(s.len());
    for c in s.chars() {
        let prev = out.last().copied();
        let joined = match c {
            '\u{1161}'..='\u{1175}' => prev
                .filter(|p| ('\u{1100}'..='\u{1112}').contains(p))
                .and_then(|p| hangul::compose(hangul::to_compat(p)?, hangul::to_compat(c)?, None)),
            '\u{11A8}'..='\u{11C2}' => {
                prev.and_then(hangul::decompose)
                    .and_then(|(l, v, t)| match t {
                        None => hangul::compose(l, v, hangul::to_compat(c)),
                        Some(_) => None,
                    })
            }
            _ => None,
        };
        match joined {
            Some(j) => *out.last_mut().expect("joined with a previous char") = j,
            None => out.push(c),
        }
    }
    out.into_iter().collect()
}

/// Normal form for comparing short typed answers: NFC, half-width, single spaces, no
/// sentence punctuation at the end.
pub fn normalize_ko(s: &str) -> String {
    let folded = fold_fullwidth(&compose_jamo(s));
    let joined = folded.split_whitespace().collect::<Vec<_>>().join(" ");
    joined
        .trim_end_matches([' ', '.', '?', '!', '。', '…'])
        .to_string()
}

/// Characters without any whitespace.
pub fn count_chars(s: &str) -> usize {
    compose_jamo(s)
        .chars()
        .filter(|c| !c.is_whitespace())
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalises_jamo_width_spaces_and_final_punctuation() {
        assert_eq!(normalize_ko("\u{1112}\u{1161}\u{11AB}"), "한");
        assert_eq!(normalize_ko("  학교에　 가요． "), "학교에 가요");
        assert_eq!(normalize_ko("Ａ？！"), "A");
        assert_eq!(normalize_ko("ㄱ"), "ㄱ");
    }

    #[test]
    fn counts_chars_without_spaces() {
        assert_eq!(count_chars("나는 학생이다."), 7);
    }
}
