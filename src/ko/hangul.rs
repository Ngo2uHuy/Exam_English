//! Hangul syllable arithmetic (KOREAN_PLAN.md §3.1). Jamo are handled in their compatibility
//! form (U+3131–318E) everywhere, the same form as `content/ko/strokes/jamo.json`.
// Consumers (courses, drills, APIs) arrive in K1C.
#![allow(dead_code)]

pub const LEADS: [char; 19] = [
    'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ',
    'ㅌ', 'ㅍ', 'ㅎ',
];
pub const VOWELS: [char; 21] = [
    'ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ',
    'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ',
];
/// Finals in code point order; syllables without a final come first in the Unicode block.
pub const TAILS: [char; 27] = [
    'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ',
    'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];
const BASE: u32 = 0xAC00;

/// (lead, vowel, final) of one syllable.
pub type Jamo = (char, char, Option<char>);

pub fn is_syllable(c: char) -> bool {
    ('가'..='힣').contains(&c)
}

pub fn decompose(c: char) -> Option<Jamo> {
    if !is_syllable(c) {
        return None;
    }
    let n = (c as u32 - BASE) as usize;
    let tail = (n % 28).checked_sub(1).map(|i| TAILS[i]);
    Some((LEADS[n / 588], VOWELS[n / 28 % 21], tail))
}

pub fn compose(lead: char, vowel: char, tail: Option<char>) -> Option<char> {
    let l = LEADS.iter().position(|&c| c == lead)?;
    let v = VOWELS.iter().position(|&c| c == vowel)?;
    let t = match tail {
        Some(t) => TAILS.iter().position(|&c| c == t)? + 1,
        None => 0,
    };
    char::from_u32(BASE + ((l * 21 + v) * 28 + t) as u32)
}

/// Conjoining jamo (U+1100…, as produced by NFD or some IMEs) to compatibility jamo.
pub fn to_compat(c: char) -> Option<char> {
    let i = |base: u32| (c as u32 - base) as usize;
    match c {
        '\u{1100}'..='\u{1112}' => Some(LEADS[i(0x1100)]),
        '\u{1161}'..='\u{1175}' => Some(VOWELS[i(0x1161)]),
        '\u{11A8}'..='\u{11C2}' => Some(TAILS[i(0x11A8)]),
        _ => None,
    }
}

/// 겹받침 and compound vowels as their two written parts.
pub fn split(c: char) -> Option<(char, char)> {
    Some(match c {
        'ㄳ' => ('ㄱ', 'ㅅ'),
        'ㄵ' => ('ㄴ', 'ㅈ'),
        'ㄶ' => ('ㄴ', 'ㅎ'),
        'ㄺ' => ('ㄹ', 'ㄱ'),
        'ㄻ' => ('ㄹ', 'ㅁ'),
        'ㄼ' => ('ㄹ', 'ㅂ'),
        'ㄽ' => ('ㄹ', 'ㅅ'),
        'ㄾ' => ('ㄹ', 'ㅌ'),
        'ㄿ' => ('ㄹ', 'ㅍ'),
        'ㅀ' => ('ㄹ', 'ㅎ'),
        'ㅄ' => ('ㅂ', 'ㅅ'),
        'ㅘ' => ('ㅗ', 'ㅏ'),
        'ㅙ' => ('ㅗ', 'ㅐ'),
        'ㅚ' => ('ㅗ', 'ㅣ'),
        'ㅝ' => ('ㅜ', 'ㅓ'),
        'ㅞ' => ('ㅜ', 'ㅔ'),
        'ㅟ' => ('ㅜ', 'ㅣ'),
        'ㅢ' => ('ㅡ', 'ㅣ'),
        _ => return None,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Laryngeal {
    Plain,
    Tense,
    Aspirated,
}

/// Place group (identified by its plain consonant) and laryngeal series of an obstruent.
pub fn laryngeal(c: char) -> Option<(char, Laryngeal)> {
    use Laryngeal::*;
    Some(match c {
        'ㄱ' | 'ㄷ' | 'ㅂ' | 'ㅈ' | 'ㅅ' => (c, Plain),
        'ㄲ' => ('ㄱ', Tense),
        'ㄸ' => ('ㄷ', Tense),
        'ㅃ' => ('ㅂ', Tense),
        'ㅉ' => ('ㅈ', Tense),
        'ㅆ' => ('ㅅ', Tense),
        'ㅋ' => ('ㄱ', Aspirated),
        'ㅌ' => ('ㄷ', Aspirated),
        'ㅍ' => ('ㅂ', Aspirated),
        'ㅊ' => ('ㅈ', Aspirated),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compose_inverts_decompose_for_every_syllable() {
        let mut n = 0;
        for c in '가'..='힣' {
            let (l, v, t) = decompose(c).unwrap();
            assert_eq!(compose(l, v, t), Some(c));
            n += 1;
        }
        assert_eq!(n, 11_172);
    }

    #[test]
    fn splits_and_maps_jamo() {
        assert_eq!(decompose('값'), Some(('ㄱ', 'ㅏ', Some('ㅄ'))));
        assert_eq!(split('ㄳ'), Some(('ㄱ', 'ㅅ')));
        assert_eq!(split('ㅘ'), Some(('ㅗ', 'ㅏ')));
        assert_eq!(to_compat('\u{1112}'), Some('ㅎ'));
        assert_eq!(to_compat('\u{11AB}'), Some('ㄴ'));
        assert_eq!(laryngeal('ㅋ'), Some(('ㄱ', Laryngeal::Aspirated)));
        assert_eq!(compose('ㄳ', 'ㅏ', None), None);
    }
}
