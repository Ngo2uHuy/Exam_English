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
    hsk_points(correct as f64, total)
}

/// HSK part score 0..100 when essay/speaking tasks share the part with objective questions:
/// each task counts as one question worth its 0..100 estimate / 100. CTI does not publish the
/// weight of each writing question, so equal weights are an assumption (CHINESE_PLAN.md §2.5).
pub fn hsk_points(points: f64, total: usize) -> f64 {
    if total == 0 {
        return 0.0;
    }
    (100.0 * points.clamp(0.0, total as f64) / total as f64).round()
}

pub struct HskTotal {
    pub value: f64,
    /// Pass mark of the level's paper; HSK 7–9 has none (results are per part only).
    pub passed: Option<bool>,
}

/// Total of the part scores (each 0..100) of a level's paper. HSKK speaking is never a part.
pub fn hsk_total(level: u8, parts: &[f64]) -> HskTotal {
    let paper = crate::zh::blueprint::paper(level);
    let value = parts.iter().map(|v| v.clamp(0.0, 100.0)).sum::<f64>();
    HskTotal {
        value,
        passed: paper.pass_score.map(|p| value >= f64::from(p)),
    }
}

/// JLPT part estimate from the share correct: 聴解 0..60, 言語知識・読解 0..120. JEES equates
/// scores (尺度得点), so this is a placeholder until the per-level JLPT scale (J3).
pub fn jlpt(correct: usize, total: usize, skill: Skill) -> f64 {
    let max = if skill == Skill::Listening {
        60.0
    } else {
        120.0
    };
    if total == 0 {
        return 0.0;
    }
    (max * correct.min(total) as f64 / total as f64).round()
}

/// JLPT 得点区分 estimate: `max` × share correct (JAPANESE_PLAN.md §3.5). JEES equates scores
/// (尺度得点), so this is only an estimate.
pub fn jlpt_section(correct: usize, total: usize, max: u32) -> f64 {
    if total == 0 {
        return 0.0;
    }
    (f64::from(max) * correct.min(total) as f64 / total as f64).round()
}

pub struct JlptTotal {
    pub value: f64,
    /// Total ≥ the level's pass mark and every section ≥ its 基準点.
    pub passed: bool,
    /// Per section of the level's paper, in order: below its 基準点.
    pub below_min: Vec<bool>,
}

/// Total of the section scores of an N level, given in `ja::blueprint` section order. A
/// missing section counts as 0, so it fails its 基準点.
pub fn jlpt_total(level: u8, sections: &[f64]) -> JlptTotal {
    let paper = crate::ja::blueprint::paper(level);
    let values: Vec<f64> = paper
        .sections
        .iter()
        .enumerate()
        .map(|(i, s)| {
            sections
                .get(i)
                .copied()
                .unwrap_or(0.0)
                .clamp(0.0, f64::from(s.max))
        })
        .collect();
    let below_min: Vec<bool> = paper
        .sections
        .iter()
        .zip(&values)
        .map(|(s, v)| *v < f64::from(s.min))
        .collect();
    let value = values.iter().sum::<f64>();
    JlptTotal {
        value,
        passed: value >= f64::from(paper.pass_score) && !below_min.contains(&true),
        below_min,
    }
}

/// TOPIK part score on the PBT scale 0–100 from points earned out of `max` (KOREAN_PLAN.md §3.5).
pub fn topik_section(points: f64, max: f64) -> f64 {
    if max <= 0.0 {
        return 0.0;
    }
    (100.0 * points.clamp(0.0, max) / max).round()
}

pub struct TopikTotal {
    pub value: f64,
    /// 급 the total reaches; None below 1급 (paper I) or 3급 (paper II).
    pub level: Option<u8>,
}

/// PBT total a 급 needs (§2.6): 1 → 80, 2 → 140, 3 → 120, 4 → 150, 5 → 190, 6 → 230.
pub fn topik_cut(level: u8) -> f64 {
    match level {
        0 | 1 => 80.0,
        2 => 140.0,
        3 => 120.0,
        4 => 150.0,
        5 => 190.0,
        _ => 230.0,
    }
}

/// Total of the part scores (0–100 each, PBT scale) of TOPIK I (listening, reading) or II
/// (listening, writing, reading), with the 급 cut-offs of §2.6. A missing part counts as 0.
/// IBT totals are a linear estimate: NIIED does not publish the raw-to-scale mapping.
pub fn topik_total(paper_two: bool, ibt: bool, parts: &[f64]) -> TopikTotal {
    let n = if paper_two { 3 } else { 2 };
    let pbt: f64 = (0..n)
        .map(|i| parts.get(i).copied().unwrap_or(0.0).clamp(0.0, 100.0))
        .sum();
    let scale = if ibt { 2.0 } else { 1.0 };
    let value = (pbt * scale).round();
    let cuts: &[(f64, u8)] = match (paper_two, ibt) {
        (false, false) => &[(140.0, 2), (80.0, 1)],
        (false, true) => &[(236.0, 2), (121.0, 1)],
        (true, false) => &[(230.0, 6), (190.0, 5), (150.0, 4), (120.0, 3)],
        (true, true) => &[(431.0, 6), (361.0, 5), (291.0, 4), (191.0, 3)],
    };
    TopikTotal {
        value,
        level: cuts.iter().find(|(min, _)| value >= *min).map(|c| c.1),
    }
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
            Exam::Jlpt => jlpt(correct, total, skill),
            Exam::Topik => topik_section(correct as f64, total as f64),
        },
        estimated: true,
        note_vi: "Ước tính tham khảo từ bài luyện ngắn; không phải điểm thi chính thức hay chẩn đoán đầy đủ.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn topik_total_maps_to_levels() {
        assert_eq!(topik_section(3.0, 4.0), 75.0);
        assert_eq!(topik_section(5.0, 0.0), 0.0);
        let t = topik_total(false, false, &[70.0, 70.0]);
        assert_eq!((t.value, t.level), (140.0, Some(2)));
        assert_eq!(topik_total(false, false, &[40.0, 39.0]).level, None);
        for (total, level) in [
            (79.0, None),
            (80.0, Some(1)),
            (139.0, Some(1)),
            (140.0, Some(2)),
        ] {
            let t = topik_total(false, false, &[total - 40.0, 40.0]);
            assert_eq!(t.level, level, "{total}");
        }
        assert_eq!(topik_total(true, false, &[50.0, 50.0, 50.0]).level, Some(4));
        assert_eq!(
            topik_total(true, false, &[100.0, 100.0, 30.0]).level,
            Some(6)
        );
        assert_eq!(topik_total(true, false, &[60.0, 59.0]).level, None);
        let ibt = topik_total(true, true, &[50.0, 50.0, 50.0]);
        assert_eq!((ibt.value, ibt.level), (300.0, Some(4)));
        // IBT I: 2 × PBT, 급 cuts 121 / 236 of 400.
        assert_eq!(topik_total(false, true, &[60.0, 60.0]).level, Some(2));
        assert_eq!(topik_total(false, true, &[30.0, 30.0]).level, None);
    }

    #[test]
    fn topik_two_cut_offs_on_300_and_600() {
        // PBT II: 3급 120, 4급 150, 5급 190, 6급 230 of 300 (KOREAN_PLAN.md §2.6).
        for (total, level) in [
            (119.0, None),
            (120.0, Some(3)),
            (149.0, Some(3)),
            (150.0, Some(4)),
            (189.0, Some(4)),
            (190.0, Some(5)),
            (229.0, Some(5)),
            (230.0, Some(6)),
            (300.0, Some(6)),
        ] {
            let l = f64::min(total, 100.0);
            let w = f64::min(total - l, 100.0);
            let t = topik_total(true, false, &[l, w, total - l - w]);
            assert_eq!((t.value, t.level), (total, level), "{total}");
        }
        // IBT II: 191 / 291 / 361 / 431 of 600; parts double from the PBT scale.
        for (pbt, level) in [
            (95.0_f64, None),
            (95.5, Some(3)),
            (145.0, Some(3)),
            (145.5, Some(4)),
            (180.0, Some(4)),
            (180.5, Some(5)),
            (215.0, Some(5)),
            (215.5, Some(6)),
        ] {
            let parts = [0.0, 100.0, 200.0].map(|from| (pbt - from).clamp(0.0, 100.0));
            assert_eq!(topik_total(true, true, &parts).level, level, "{pbt}");
        }
        for (level, cut) in [(3, 120.0), (4, 150.0), (5, 190.0), (6, 230.0)] {
            assert_eq!(topik_cut(level), cut);
        }
    }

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
        // 5 pinyin questions (4 right) + 5 sentences estimated 60/100 each.
        assert_eq!(hsk_points(4.0 + 5.0 * 0.6, 10), 70.0);
        assert_eq!(hsk_points(12.0, 10), 100.0);
        assert_eq!(hsk_points(-1.0, 10), 0.0);
    }

    #[test]
    fn hsk_total_uses_the_level_pass_mark() {
        // HSK1 has two parts out of 200 and passes at 120; HSK2–6 pass at 180/300.
        assert_eq!(hsk_total(1, &[60.0, 60.0]).passed, Some(true));
        assert_eq!(hsk_total(1, &[60.0, 59.0]).passed, Some(false));
        let t = hsk_total(3, &[70.0, 60.0, 49.0]);
        assert_eq!((t.value, t.passed), (179.0, Some(false)));
        assert_eq!(hsk_total(3, &[120.0, 60.0, 0.0]).value, 160.0);
        // 7–9 reports part scores only.
        assert_eq!(hsk_total(9, &[90.0, 90.0, 90.0]).passed, None);
    }

    #[test]
    fn jlpt_needs_the_pass_mark_and_every_section_minimum() {
        // N5: pass 80/180; 言語知識・読解 ≥ 38/120, 聴解 ≥ 19/60.
        let t = jlpt_total(5, &[50.0, 30.0]);
        assert_eq!((t.value, t.passed), (80.0, true));
        assert!(!jlpt_total(5, &[50.0, 29.0]).passed, "79 is one short");
        let t = jlpt_total(5, &[110.0, 18.0]);
        assert_eq!(
            (t.value, t.passed, t.below_min),
            (128.0, false, vec![false, true])
        );
        assert!(jlpt_total(5, &[38.0, 60.0]).passed);
        assert!(!jlpt_total(5, &[37.0, 60.0]).passed, "基準点 38");
        assert!(!jlpt_total(5, &[120.0]).passed, "missing 聴解 counts as 0");
        // N4 passes at 90.
        assert!(!jlpt_total(4, &[60.0, 29.0]).passed);
        assert!(jlpt_total(4, &[60.0, 30.0]).passed);
        // N3: 95 reached but 読解 under 19.
        let t = jlpt_total(3, &[60.0, 18.0, 60.0]);
        assert_eq!((t.value, t.passed), (138.0, false));
        assert!(jlpt_total(3, &[38.0, 19.0, 38.0]).passed);
        assert!(!jlpt_total(3, &[38.0, 19.0, 37.0]).passed, "94 < 95");
        assert_eq!(jlpt_section(0, 0, 60), 0.0);
        assert_eq!(jlpt_section(43, 43, 120), 120.0);
        assert_eq!(jlpt_section(12, 24, 60), 30.0);
        assert_eq!(jlpt_section(30, 24, 60), 60.0);
    }
}
