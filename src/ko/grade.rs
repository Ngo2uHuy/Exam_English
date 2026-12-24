//! Grading of typed Korean answers (§3.4): exact, a named near miss, or wrong.
#![allow(dead_code)]

use super::{hangul, pron, romaja, text::normalize_ko};
use crate::cjk::text::{Align, accuracy, align};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NearKind {
    Laryngeal,
    Batchim,
    Vowel,
    /// Written the way it sounds.
    Liaison,
    Spacing,
}

impl NearKind {
    /// Feedback code shown to the client, as serialized.
    pub fn name(self) -> &'static str {
        match self {
            NearKind::Laryngeal => "laryngeal",
            NearKind::Batchim => "batchim",
            NearKind::Vowel => "vowel",
            NearKind::Liaison => "liaison",
            NearKind::Spacing => "spacing",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Correct,
    /// Counts as recalled with difficulty, except `Spacing`, which is correct with a reminder.
    Near(NearKind),
    /// A partly right dictation.
    Hard,
    Wrong,
}

/// Vowels learners confuse by ear.
pub(crate) fn confusable(a: char, b: char) -> bool {
    ["ㅓㅗ", "ㅐㅔ", "ㅡㅜ", "ㅢㅣ", "ㅚㅙㅞ"]
        .iter()
        .any(|set| set.contains(a) && set.contains(b))
}

fn same_series(a: char, b: char) -> bool {
    matches!((hangul::laryngeal(a), hangul::laryngeal(b)), (Some(x), Some(y)) if x.0 == y.0)
}

/// Kind of the single jamo that differs between two equally long words.
fn one_jamo(expected: &str, given: &str) -> Option<NearKind> {
    if expected.chars().count() != given.chars().count() {
        return None;
    }
    let mut found = None;
    for (e, g) in expected.chars().zip(given.chars()).filter(|(e, g)| e != g) {
        let ((el, ev, et), (gl, gv, gt)) = (hangul::decompose(e)?, hangul::decompose(g)?);
        if found.is_some()
            || [el != gl, ev != gv, et != gt]
                .iter()
                .filter(|d| **d)
                .count()
                != 1
        {
            return None;
        }
        found = Some(if el != gl {
            same_series(el, gl).then_some(NearKind::Laryngeal)?
        } else if ev != gv {
            confusable(ev, gv).then_some(NearKind::Vowel)?
        } else {
            match (et, gt) {
                (Some(a), Some(b)) if pron::final_sound(a) == pron::final_sound(b) => {
                    NearKind::Batchim
                }
                (Some(a), Some(b)) => same_series(a, b).then_some(NearKind::Laryngeal)?,
                _ => NearKind::Batchim,
            }
        });
    }
    found
}

/// Why a wrong answer is close; `None` when it is not (or is not wrong).
pub fn classify(expected: &str, given: &str) -> Option<NearKind> {
    let (expected, given) = (normalize_ko(expected), normalize_ko(given));
    if expected == given {
        return None;
    }
    let squeeze = |s: &str| s.replace(' ', "");
    if squeeze(&expected) == squeeze(&given) {
        return Some(NearKind::Spacing);
    }
    let spoken = pron::pron(&expected);
    if spoken.stages.iter().any(|s| squeeze(s) == squeeze(&given)) {
        return Some(NearKind::Liaison);
    }
    one_jamo(&expected, &given)
}

/// A typed `vi2ko` answer. `latin` allows romanised input (Hangul stage, or the learner's
/// setting).
pub fn grade_typed(expected: &str, given: &str, latin: bool) -> Verdict {
    let (e, g) = (normalize_ko(expected), normalize_ko(given));
    if e == g || (latin && romaja::latin_matches(&e, &g)) {
        return Verdict::Correct;
    }
    classify(&e, &g).map_or(Verdict::Wrong, Verdict::Near)
}

/// Share of expected syllables written, ignoring spaces and punctuation.
pub fn dictation_accuracy(expected: &str, given: &str) -> f64 {
    let strip = |s: &str| -> String {
        normalize_ko(s)
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect()
    };
    let steps = align(&strip(expected), &strip(given));
    let same = steps.iter().filter(|s| matches!(s, Align::Same(_))).count();
    let wanted = steps
        .iter()
        .filter(|s| !matches!(s, Align::Extra(_)))
        .count();
    accuracy(same, wanted, steps.len())
}

/// ≥ 0.9 correct, 0.7–0.9 hard, below that wrong.
pub fn dictation_verdict(acc: f64) -> Verdict {
    if acc >= 0.9 {
        Verdict::Correct
    } else if acc >= 0.7 {
        Verdict::Hard
    } else {
        Verdict::Wrong
    }
}

/// Handwriting passes with at most one mistake per three strokes.
pub fn write_passes(mistakes: usize, strokes: usize) -> bool {
    mistakes <= strokes / 3
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn near_kinds() {
        use NearKind::*;
        for (e, g, kind) in [
            ("달", "탈", Some(Laryngeal)),
            ("자다", "짜다", Some(Laryngeal)),
            ("낮", "낫", Some(Batchim)),
            ("밥", "바", Some(Batchim)),
            ("머리", "모리", Some(Vowel)),
            ("게", "개", Some(Vowel)),
            ("음악", "으막", Some(Liaison)),
            ("학교", "학꾜", Some(Liaison)),
            ("합니다", "함니다", Some(Liaison)),
            ("한 번", "한번", Some(Spacing)),
            ("나무", "너무", None),
            ("나무", "바다", None),
            ("학교", "학교.", None),
        ] {
            assert_eq!(classify(e, g), kind, "{e} {g}");
        }
    }

    #[test]
    fn typed_answers() {
        assert_eq!(grade_typed("학교", " 학교. ", false), Verdict::Correct);
        assert_eq!(grade_typed("학교", "hakgyo", true), Verdict::Correct);
        assert_eq!(grade_typed("학교", "haggyo", true), Verdict::Correct);
        assert_eq!(grade_typed("학교", "hakgyo", false), Verdict::Wrong);
        assert_eq!(
            grade_typed("머리", "모리", false),
            Verdict::Near(NearKind::Vowel)
        );
        assert_eq!(grade_typed("학교", "", true), Verdict::Wrong);
    }

    #[test]
    fn dictation_and_writing_thresholds() {
        assert_eq!(dictation_accuracy("학교에 가요.", "학교에가요"), 1.0);
        assert_eq!(dictation_accuracy("학교에 가요", "학교 가요"), 0.8);
        assert_eq!(dictation_verdict(0.8), Verdict::Hard);
        assert_eq!(dictation_verdict(0.5), Verdict::Wrong);
        assert!(write_passes(1, 3) && !write_passes(2, 5));
    }
}
