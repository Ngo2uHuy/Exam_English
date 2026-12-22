//! Japanese text helpers. Normalisation for grading (§3.1) joins in a later wave.
use super::kana;
use crate::cjk::text::is_han;

/// 文字数: every kanji, kana and alphanumeric character. `zh::text::units` would count a kana
/// run as one word, so Japanese reading speed and length checks go through this instead.
pub fn count_chars(s: &str) -> usize {
    s.chars()
        .filter(|&c| is_han(c) || c == '々' || kana::is_kana(c) || c.is_alphanumeric())
        .count()
}

#[cfg(test)]
mod tests {
    #[test]
    fn counts_kana_and_kanji() {
        assert_eq!(super::count_chars("私は コーヒーを飲みます。"), 11);
    }
}
