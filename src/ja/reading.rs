//! Reading grading (JAPANESE_PLAN.md §3.2): kana or romaji answers against an expected kana reading.
use super::{kana, text::normalize_romaji};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NearKind {
    LongVowel,
    Sokuon,
    Voicing,
    Yoon,
    Small,
}

impl NearKind {
    /// Feedback key shared with the course API.
    pub fn key(self) -> &'static str {
        match self {
            NearKind::LongVowel => "long_vowel",
            NearKind::Sokuon => "sokuon",
            NearKind::Voicing => "voicing",
            NearKind::Yoon | NearKind::Small => "yoon",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadingGrade {
    Correct,
    /// Wrong in exactly one systematic way; `pos` is the char index of the first difference.
    Near {
        kind: NearKind,
        pos: usize,
    },
    Wrong,
}

impl ReadingGrade {
    pub fn is_correct(self) -> bool {
        self == ReadingGrade::Correct
    }

    /// `ok|long_vowel|sokuon|voicing|yoon|wrong`.
    pub fn feedback(self) -> &'static str {
        match self {
            ReadingGrade::Correct => "ok",
            ReadingGrade::Near { kind, .. } => kind.key(),
            ReadingGrade::Wrong => "wrong",
        }
    }
}

/// Reading in the form used for comparison: hiragana, ー expanded to a vowel.
fn canon(s: &str) -> String {
    kana::expand_choon(&kana::to_hiragana(s))
}

/// Long vowels written as a vowel kana or ー collapse: こうひい = こおひい = こひ.
fn squash_long(s: &str) -> String {
    let mut out = String::new();
    for c in canon(s).chars() {
        let v = kana::vowel_kana(c);
        let prev = out.chars().last().and_then(kana::vowel_kana);
        let extends = matches!(
            (prev, c),
            (Some('あ'), 'あ')
                | (Some('い' | 'え'), 'い')
                | (Some('う'), 'う')
                | (Some('お'), 'う' | 'お')
                | (Some('え'), 'え')
        );
        if !(extends && v.is_some()) {
            out.push(c);
        }
    }
    out
}

fn strip(s: &str, drop: &[char]) -> String {
    canon(s).chars().filter(|c| !drop.contains(c)).collect()
}

fn fold_small(s: &str, set: &[(char, char)]) -> String {
    canon(s)
        .chars()
        .map(|c| {
            set.iter()
                .find(|(small, _)| *small == c)
                .map_or(c, |(_, big)| *big)
        })
        .collect()
}

fn fold_zu(s: &str) -> String {
    canon(s)
        .chars()
        .map(|c| match c {
            'ぢ' => 'じ',
            'づ' => 'ず',
            c => c,
        })
        .collect()
}

const YOON_PAIRS: &[(char, char)] = &[('ゃ', 'や'), ('ゅ', 'ゆ'), ('ょ', 'よ')];
const SMALL_PAIRS: &[(char, char)] = &[
    ('っ', 'つ'),
    ('ぁ', 'あ'),
    ('ぃ', 'い'),
    ('ぅ', 'う'),
    ('ぇ', 'え'),
    ('ぉ', 'お'),
];

fn first_diff(a: &str, b: &str) -> usize {
    let (a, b) = (canon(a), canon(b));
    a.chars()
        .zip(b.chars())
        .position(|(x, y)| x != y)
        .unwrap_or_else(|| a.chars().count().min(b.chars().count()))
}

/// Compares two kana strings; the difference must be one kind of slip to count as `Near`.
pub fn compare_kana(given: &str, expected: &str) -> ReadingGrade {
    let (g, e) = (canon(given), canon(expected));
    if g == e {
        return ReadingGrade::Correct;
    }
    let kind = if squash_long(&g) == squash_long(&e) {
        NearKind::LongVowel
    } else if strip(&g, &['っ']) == strip(&e, &['っ']) {
        NearKind::Sokuon
    } else if fold_zu(&g) == fold_zu(&e) || kana::fold_voicing(&g) == kana::fold_voicing(&e) {
        NearKind::Voicing
    } else if fold_small(&g, YOON_PAIRS) == fold_small(&e, YOON_PAIRS) {
        NearKind::Yoon
    } else if fold_small(&g, SMALL_PAIRS) == fold_small(&e, SMALL_PAIRS) {
        NearKind::Small
    } else {
        return ReadingGrade::Wrong;
    };
    ReadingGrade::Near {
        kind,
        pos: first_diff(&g, &e),
    }
}

/// Grades a typed reading (kana of either script, or romaji in Hepburn/kunrei/wāpuro).
/// `expected` is the dictionary kana. A macron romaji is tried as both おう and おお.
pub fn grade_reading(given: &str, expected: &str) -> ReadingGrade {
    let g = normalize_romaji(given);
    if g.is_empty() {
        return ReadingGrade::Wrong;
    }
    let romaji = !kana::all_kana(&g);
    let candidates = if !romaji {
        vec![g]
    } else {
        kana::romaji_to_kana_all(&g)
            .into_iter()
            .filter(|k| kana::all_kana(k))
            .collect()
    };
    let rank = |r: &ReadingGrade| match r {
        ReadingGrade::Correct => 0,
        ReadingGrade::Near { .. } => 1,
        ReadingGrade::Wrong => 2,
    };
    candidates
        .iter()
        .map(|c| match compare_kana(c, expected) {
            // Hepburn writes ぢ/づ as ji/zu (続く tsuzuku), so romaji cannot tell them from じ/ず.
            ReadingGrade::Near { .. } if romaji && fold_zu(c) == fold_zu(expected) => {
                ReadingGrade::Correct
            }
            r => r,
        })
        .min_by_key(rank)
        .unwrap_or(ReadingGrade::Wrong)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ReadingGrade::*;

    fn kind(g: ReadingGrade) -> Option<NearKind> {
        match g {
            Near { kind, .. } => Some(kind),
            _ => None,
        }
    }

    #[test]
    fn accepts_kana_and_every_romaji_style() {
        for given in ["がっこう", "ガッコウ", "gakkou", "gakkō", "ｶﾞｯｺｳ", "ga kkou"]
        {
            assert_eq!(grade_reading(given, "がっこう"), Correct, "{given}");
        }
        assert_eq!(grade_reading("sinbun", "しんぶん"), Correct);
        assert_eq!(grade_reading("hanadi", "はなぢ"), Correct);
        assert_eq!(grade_reading("kōhī", "コーヒー"), Correct);
        // ō reads as おう or おお: whichever matches wins.
        assert_eq!(grade_reading("tōkyō", "とうきょう"), Correct);
        assert_eq!(grade_reading("tōkyō", "とおきょお"), Correct);
    }

    #[test]
    fn classifies_one_kind_of_slip() {
        assert_eq!(
            kind(grade_reading("おばさん", "おばあさん")),
            Some(NearKind::LongVowel)
        );
        assert_eq!(
            kind(grade_reading("toukyo", "とうきょう")),
            Some(NearKind::LongVowel)
        );
        assert_eq!(
            kind(grade_reading("がこう", "がっこう")),
            Some(NearKind::Sokuon)
        );
        assert_eq!(kind(grade_reading("かぜ", "かぜ")), None);
        assert_eq!(
            kind(grade_reading("てんき", "でんき")),
            Some(NearKind::Voicing)
        );
        assert_eq!(
            kind(grade_reading("はなじ", "はなぢ")),
            Some(NearKind::Voicing)
        );
        assert_eq!(
            kind(grade_reading("びよういん", "びょういん")),
            Some(NearKind::Yoon)
        );
        assert_eq!(
            kind(grade_reading("まつち", "まっち")),
            Some(NearKind::Small)
        );
        assert_eq!(
            grade_reading("おばさん", "おばあさん").feedback(),
            "long_vowel"
        );
        // two different slips are not "near".
        assert_eq!(grade_reading("てんこう", "でんきょう"), Wrong);
        assert_eq!(grade_reading("", "あ"), Wrong);
        assert_eq!(grade_reading("xyz!", "あ"), Wrong);
    }

    #[test]
    fn reports_first_difference() {
        assert_eq!(
            grade_reading("がこう", "がっこう"),
            Near {
                kind: NearKind::Sokuon,
                pos: 1
            }
        );
    }
}
