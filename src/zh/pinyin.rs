//! Pinyin helpers. Đợt 1B adds tone mark ↔ number conversion, syllable splitting and
//! `normalize_pinyin`; validation calls `syllable_count` once it exists.

/// Base letter of a tone-marked pinyin vowel (ü folds to u so "lu" finds lǜ).
pub fn fold_char(c: char) -> Option<char> {
    Some(match c {
        'ā' | 'á' | 'ǎ' | 'à' => 'a',
        'ē' | 'é' | 'ě' | 'è' => 'e',
        'ī' | 'í' | 'ǐ' | 'ì' => 'i',
        'ō' | 'ó' | 'ǒ' | 'ò' => 'o',
        'ū' | 'ú' | 'ǔ' | 'ù' | 'ü' | 'ǖ' | 'ǘ' | 'ǚ' | 'ǜ' => 'u',
        'ń' | 'ň' | 'ǹ' => 'n',
        'ḿ' => 'm',
        _ => return None,
    })
}

/// Lowercase pinyin without tone marks, so searches can ignore tones.
pub fn fold(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
        .map(|c| fold_char(c).unwrap_or(c))
        .collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn fold_strips_tones_and_umlaut() {
        assert_eq!(super::fold("Àihào lǜsè Nǚ"), "aihao luse nu");
        assert_eq!(super::fold("ma\u{030C}"), "ma");
    }
}
