//! HSK 3.0 paper layout per level (CHINESE_PLAN.md §2.5). Only counts and timings live here,
//! never exam content; Đợt 4A checks every row against the official sample papers.

// Score and writing fields are reserved for HSK mocks and reports (Đợt 4).
#[allow(dead_code)]
pub struct Paper {
    /// 1..6; 7 stands for the shared 7–9 paper.
    pub level: u8,
    pub listening_min: u32,
    pub reading_min: u32,
    pub writing_min: u32,
    /// Maximum total score and pass mark; 7–9 reports per-section scores only.
    pub max_score: u32,
    pub pass_score: Option<u32>,
}

const fn p(level: u8, l: u32, r: u32, w: u32, max: u32, pass: Option<u32>) -> Paper {
    Paper {
        level,
        listening_min: l,
        reading_min: r,
        writing_min: w,
        max_score: max,
        pass_score: pass,
    }
}

// Listening minutes include the answer-sheet transfer time.
pub const PAPERS: [Paper; 7] = [
    p(1, 15, 20, 0, 200, Some(120)),
    p(2, 20, 25, 10, 300, Some(180)),
    p(3, 28, 30, 20, 300, Some(180)),
    p(4, 25, 30, 25, 300, Some(180)),
    p(5, 30, 35, 40, 300, Some(180)),
    p(6, 35, 40, 45, 300, Some(180)),
    p(7, 33, 50, 55, 300, None),
];

/// Paper for a target level; 7, 8 and 9 sit the same paper.
pub fn paper(level: u8) -> &'static Paper {
    &PAPERS[usize::from(level.clamp(1, 7)) - 1]
}

/// Listening part of a combined listening+reading mock, found from its total length
/// (each level has a distinct total, so no level needs to be stored on the attempt).
pub fn listening_seconds(total_seconds: i64) -> i64 {
    PAPERS
        .iter()
        .find(|p| i64::from(p.listening_min + p.reading_min) * 60 == total_seconds)
        .map_or(total_seconds / 2, |p| i64::from(p.listening_min) * 60)
}

/// Suggested Elo difficulty (`level` 1..5) for content of an HSK level.
pub fn difficulty_band(hsk: u8) -> (u8, u8) {
    match hsk {
        1 => (1, 1),
        2 => (1, 2),
        3 => (2, 3),
        4 => (3, 3),
        5 => (3, 4),
        6 => (4, 4),
        _ => (5, 5),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn levels_seven_to_nine_share_a_paper() {
        assert_eq!(super::paper(9).level, 7);
        assert_eq!(super::paper(1).max_score, 200);
        assert_eq!(super::paper(0).level, 1);
        assert_eq!(super::listening_seconds(35 * 60), 15 * 60);
    }
}
