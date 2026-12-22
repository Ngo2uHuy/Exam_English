//! Kana classes and folding. The drill tables (§2.3) join in J1.

pub fn is_hiragana(c: char) -> bool {
    matches!(c, '\u{3041}'..='\u{3096}' | 'ゝ' | 'ゞ')
}

pub fn is_katakana(c: char) -> bool {
    matches!(c, '\u{30A1}'..='\u{30FA}' | 'ヽ' | 'ヾ' | '\u{31F0}'..='\u{31FF}')
}

/// Hiragana, katakana or the long-vowel mark ー.
pub fn is_kana(c: char) -> bool {
    is_hiragana(c) || is_katakana(c) || c == 'ー'
}

pub fn all_kana(s: &str) -> bool {
    !s.is_empty() && s.chars().all(is_kana)
}

/// Katakana → hiragana (ヴ → ゔ); other characters unchanged. Readings compare in this form.
pub fn to_hiragana(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\u{30A1}'..='\u{30F6}' => char::from_u32(c as u32 - 0x60).unwrap_or(c),
            c => c,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kana_classes_and_folding() {
        assert!(all_kana("コーヒー") && all_kana("たべる"));
        assert!(!all_kana("食べる") && !all_kana(""));
        assert_eq!(to_hiragana("コーヒー"), "こーひー");
        assert!(is_katakana('ヴ') && !is_hiragana('ヴ'));
    }
}
