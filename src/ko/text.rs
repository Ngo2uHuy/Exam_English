//! Korean text helpers: answer normalisation, 원고지 cells and sentence-ending style (§3.1).
#![allow(dead_code)]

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

fn is_punct(c: char) -> bool {
    c.is_ascii_punctuation() || matches!(c, '。' | '、' | '…' | '·' | '“' | '”' | '‘' | '’')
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

/// 원고지 cells: one per syllable, space or punctuation mark; digits and lower-case Latin
/// letters go two to a cell. Line breaks take none.
pub fn count_cells(s: &str) -> usize {
    let mut cells = 0;
    let mut half_open = false;
    for c in compose_jamo(s).chars() {
        if c == '\n' || c == '\r' {
            half_open = false;
        } else if c.is_ascii_digit() || c.is_ascii_lowercase() {
            cells += usize::from(!half_open);
            half_open = !half_open;
        } else {
            cells += 1;
            half_open = false;
        }
    }
    cells
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Style {
    /// 합니다체.
    Formal,
    /// 해요체.
    Polite,
    /// 한다체, expected in TOPIK II essays.
    Plain,
    Other,
}

/// Ending style of each sentence, in order.
pub fn endings(s: &str) -> Vec<Style> {
    compose_jamo(s)
        .split(['.', '?', '!', '。', '？', '！', '\n'])
        .filter_map(|sentence| {
            let mut rev = sentence
                .chars()
                .rev()
                .skip_while(|&c| c.is_whitespace() || is_punct(c));
            let last = rev.next()?;
            let before = rev.next().and_then(hangul::decompose);
            Some(match last {
                '다' | '까' if before.is_some_and(|b| b.1 == 'ㅣ' && b.0 == 'ㄴ') => {
                    // 니다/니까 is formal only after a ㅂ final (합니다, 습니다).
                    match rev.next().and_then(hangul::decompose) {
                        Some((_, _, Some('ㅂ'))) => Style::Formal,
                        _ if last == '다' => Style::Plain,
                        _ => Style::Other,
                    }
                }
                '다' => Style::Plain,
                '요' | '죠' => Style::Polite,
                _ => Style::Other,
            })
        })
        .collect()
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
    fn counts_manuscript_cells() {
        assert_eq!(count_cells("나는 학생이다."), 8);
        assert_eq!(count_cells("2024년"), 3);
        assert_eq!(count_cells("abc A\n"), 4);
        assert_eq!(count_chars("나는 학생이다."), 7);
    }

    #[test]
    fn classifies_endings() {
        use Style::*;
        assert_eq!(
            endings("갑니다. 먹었습니까? 좋아요! 간다. 아니다. 다니다. 네"),
            [Formal, Formal, Polite, Plain, Plain, Plain, Other]
        );
    }
}
