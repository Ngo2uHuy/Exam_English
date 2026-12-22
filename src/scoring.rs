use serde::Serialize;

use crate::content::{Exam, Skill};

#[derive(Debug, Serialize)]
pub struct Score {
    pub value: f64,
    pub estimated: bool,
    pub note_vi: &'static str,
}

/// Approximate TOEIC LR conversion; ETS equates each test separately.
#[cfg(test)]
pub fn toeic(correct: usize, total: usize) -> f64 {
    toeic_section(correct, total, Skill::Listening)
}

/// Approximate practice lookup anchors; ETS equating varies with each form.
pub fn toeic_section(correct: usize, total: usize, skill: Skill) -> f64 {
    if total == 0 {
        return 5.0;
    }
    let raw = correct.min(total) as f64 * 100.0 / total as f64;
    let anchors: &[(f64, f64)] = if skill == Skill::Listening {
        &[
            (0., 5.),
            (10., 25.),
            (20., 75.),
            (30., 125.),
            (40., 180.),
            (50., 240.),
            (60., 300.),
            (70., 360.),
            (80., 415.),
            (90., 465.),
            (100., 495.),
        ]
    } else {
        &[
            (0., 5.),
            (10., 5.),
            (20., 45.),
            (30., 100.),
            (40., 155.),
            (50., 215.),
            (60., 275.),
            (70., 335.),
            (80., 395.),
            (90., 455.),
            (100., 495.),
        ]
    };
    for pair in anchors.windows(2) {
        if raw <= pair[1].0 {
            return ((pair[0].1
                + (raw - pair[0].0) / (pair[1].0 - pair[0].0) * (pair[1].1 - pair[0].1))
                / 5.)
                .round()
                * 5.;
        }
    }
    495.0
}

pub fn ielts(correct: usize, total: usize, skill: Skill) -> f64 {
    if total == 0 {
        return 0.0;
    }
    let raw = (correct.min(total) as f64 * 40.0 / total as f64).round() as usize;
    let boundaries: &[(usize, f64)] = if skill == Skill::Listening {
        &[
            (39, 9.0),
            (37, 8.5),
            (35, 8.0),
            (32, 7.5),
            (30, 7.0),
            (26, 6.5),
            (23, 6.0),
            (18, 5.5),
            (16, 5.0),
            (13, 4.5),
            (10, 4.0),
            (8, 3.5),
            (6, 3.0),
            (4, 2.5),
            (2, 2.0),
            (1, 1.0),
        ]
    } else {
        &[
            (39, 9.0),
            (37, 8.5),
            (35, 8.0),
            (33, 7.5),
            (30, 7.0),
            (27, 6.5),
            (23, 6.0),
            (19, 5.5),
            (15, 5.0),
            (13, 4.5),
            (10, 4.0),
            (8, 3.5),
            (6, 3.0),
            (4, 2.5),
            (2, 2.0),
            (1, 1.0),
        ]
    };
    boundaries
        .iter()
        .find(|(minimum, _)| raw >= *minimum)
        .map(|(_, band)| *band)
        .unwrap_or(0.0)
}

/// HSK section score 0..100. CTI scales scores, so this proportion is only an estimate.
pub fn hsk(correct: usize, total: usize) -> f64 {
    if total == 0 {
        return 0.0;
    }
    (100.0 * correct.min(total) as f64 / total as f64).round()
}

pub fn overall(bands: [f64; 4]) -> f64 {
    (bands.iter().sum::<f64>() / 4.0 * 2.0).round() / 2.0
}

pub fn estimate(exam: Exam, skill: Skill, correct: usize, total: usize) -> Score {
    Score {
        value: match exam {
            Exam::Toeic => toeic_section(correct, total, skill),
            Exam::Ielts => ielts(correct, total, skill),
            Exam::Hsk => hsk(correct, total),
        },
        estimated: true,
        note_vi: "Ước tính tham khảo từ bài luyện ngắn; không phải điểm thi chính thức hay chẩn đoán đầy đủ.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toeic_is_bounded_and_monotonic() {
        assert_eq!(toeic(0, 100), 5.0);
        assert_eq!(toeic(100, 100), 495.0);
        assert_eq!(toeic(101, 100), 495.0);
        for raw in 1..=100 {
            assert!(toeic(raw, 100) >= toeic(raw - 1, 100));
        }
        assert_eq!(toeic(5, 10), toeic(50, 100));
    }

    #[test]
    fn ielts_academic_boundaries_and_overall_rounding() {
        assert_eq!(ielts(30, 40, Skill::Listening), 7.0);
        assert_eq!(ielts(26, 40, Skill::Listening), 6.5);
        assert_eq!(ielts(26, 40, Skill::Reading), 6.0);
        assert_eq!(ielts(0, 40, Skill::Reading), 0.0);
        assert_eq!(ielts(40, 40, Skill::Reading), 9.0);
        assert_eq!(overall([6.0, 6.0, 6.0, 7.0]), 6.5);
        assert_eq!(overall([6.0, 7.0, 7.0, 7.0]), 7.0);
        assert_eq!(overall([6.0, 6.0, 6.0, 6.0]), 6.0);
    }

    #[test]
    fn hsk_sections_are_percentages() {
        assert_eq!(hsk(0, 0), 0.0);
        assert_eq!(hsk(15, 20), 75.0);
        assert_eq!(hsk(25, 20), 100.0);
        assert_eq!(estimate(Exam::Hsk, Skill::Reading, 1, 3).value, 33.0);
    }
}
