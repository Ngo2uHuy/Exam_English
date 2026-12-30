//! Japanese text helpers: character count and answer normalisation (§3.1).
use super::kana;
use crate::cjk::text::{fold_fullwidth, is_han};

/// 文字数: every kanji, kana and alphanumeric character. `zh::text::units` would count a kana
/// run as one word, so Japanese reading speed and length checks go through this instead.
pub fn count_chars(s: &str) -> usize {
    s.chars()
        .filter(|&c| is_han(c) || c == '々' || kana::is_kana(c) || c.is_alphanumeric())
        .count()
}

/// Normal form for comparing typed answers: half-width kana and ASCII folded to full-width kana
/// and half-width ASCII, NFD voicing marks joined, 〜/～ and ー/－ unified, spaces and
/// punctuation dropped, Latin lower-cased. Kanji and kana scripts are left alone.
pub fn normalize_ja(s: &str) -> String {
    let joined = kana::compose_voicing(&kana::halfwidth_to_full(s));
    fold_fullwidth(&joined)
        .chars()
        .filter(|c| {
            !c.is_whitespace()
                && !matches!(
                    c,
                    '、' | '。'
                        | '・'
                        | '「'
                        | '」'
                        | '『'
                        | '』'
                        | '（'
                        | '）'
                        | '！'
                        | '？'
                        | '…'
                        | ','
                        | '.'
                        | '!'
                        | '?'
                        | '('
                        | ')'
                        | '['
                        | ']'
                        | '"'
                        | '\''
                )
        })
        .map(|c| match c {
            '~' | '～' => '〜',
            '-' | '－' | '−' | '―' => 'ー',
            c => c,
        })
        .flat_map(char::to_lowercase)
        .collect()
}

/// `normalize_ja` for romaji input: keeps `'`, which separates ん from a following vowel or y
/// (ten'in, hon'ya) and would otherwise be dropped as punctuation.
pub fn normalize_romaji(s: &str) -> String {
    s.split(['\'', '’', '＇'])
        .map(normalize_ja)
        .collect::<Vec<_>>()
        .join("'")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_kana_and_kanji() {
        assert_eq!(count_chars("私は コーヒーを飲みます。"), 11);
    }

    #[test]
    fn normalises_width_marks_and_punctuation() {
        assert_eq!(normalize_ja("ｶﾞｯｺｳ"), "ガッコウ");
        assert_eq!(normalize_ja("か\u{3099}っこう"), "がっこう");
        assert_eq!(normalize_ja("Ｔａｂｅｒｕ！"), "taberu");
        assert_eq!(normalize_ja("「食べる」、 です。"), "食べるです");
        assert_eq!(normalize_ja("コ－ヒ－"), "コーヒー");
        assert_eq!(normalize_ja("１０時～"), "10時〜");
        assert_eq!(normalize_ja("食べ　る"), "食べる");
    }
}
