//! Chinese text helpers shared by validation, grading and counting.
//! Đợt 1B extends this with normalize_zh, t2s, character diff, max-match and chrF.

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
}
