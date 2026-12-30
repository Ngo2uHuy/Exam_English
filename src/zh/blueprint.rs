//! HSK 3.0 paper layout per level (CHINESE_PLAN.md §2.5). Only counts, question forms and
//! timings live here, never exam content. Levels 1–5 and HSKK 3–6 were checked against the
//! official sample papers (HSK3.0.zip, CTI 2026); levels 6–9 keep timings only until their
//! part layout is checked, so full mocks there are refused.

pub use crate::content::paper::Part;
use crate::content::{QType, Skill};

pub struct Paper {
    /// 1..6; 7 stands for the shared 7–9 paper.
    pub level: u8,
    pub listening_min: u32,
    pub reading_min: u32,
    pub writing_min: u32,
    /// Maximum total score and pass mark; 7–9 reports per-section scores only.
    pub max_score: u32,
    pub pass_score: Option<u32>,
    /// Empty until the level's layout is checked against an official sample.
    pub parts: &'static [Part],
}

/// HSK speaking test (HSKK, registered together with HSK 3–6), scored 0..100.
pub struct Speaking {
    pub level: u8,
    pub minutes: u32,
    pub max_score: u32,
    pub pass_score: u32,
    pub parts: &'static [Part],
}

const fn item(
    skill: Skill,
    no: u8,
    label_vi: &'static str,
    sections: &'static [&'static str],
    qtypes: &'static [QType],
    count: usize,
) -> Part {
    Part {
        skill,
        no,
        label_vi,
        sections,
        qtypes,
        fallback: &[],
        count,
        task: false,
        prep: false,
    }
}

const fn task(
    skill: Skill,
    no: u8,
    label_vi: &'static str,
    sections: &'static [&'static str],
    fallback: &'static [&'static str],
    count: usize,
    prep: bool,
) -> Part {
    Part {
        skill,
        no,
        label_vi,
        sections,
        qtypes: &[],
        fallback,
        count,
        task: true,
        prep,
    }
}

use QType::{Gap, Matching, Mcq, Order};
use Skill::{Listening as L, Reading as R, Speaking as S, Writing as W};

// Parts sharing a section differ by question type: "chọn 1 trong 3" is `mcq`, a shared A–F
// bank (pictures, replies, word box) is `matching`. HSK1 Nghe 2 and 4 share both; items pin
// one of them with `paper_part` (see `fits`).
const HSK1: &[Part] = &[
    item(
        L,
        1,
        "Nghe, chọn tranh (3 tranh)",
        &["l_picture"],
        &[Mcq],
        5,
    ),
    item(L, 2, "Nghe câu hỏi, chọn câu đáp", &["l_dialog"], &[Mcq], 5),
    item(
        L,
        3,
        "Ghép hội thoại với tranh A–F",
        &["l_picture"],
        &[Matching],
        5,
    ),
    item(
        L,
        4,
        "Nghe câu và câu hỏi, chọn đáp án",
        &["l_dialog"],
        &[Mcq],
        5,
    ),
    item(
        R,
        1,
        "Ghép câu với tranh A–F",
        &["r_picture"],
        &[Matching],
        5,
    ),
    item(
        R,
        2,
        "Ghép câu hỏi với câu trả lời",
        &["r_match"],
        &[Matching],
        5,
    ),
    item(R, 3, "Chọn từ điền trống", &["r_gap"], &[Matching], 5),
    item(R, 4, "Đọc câu, trả lời câu hỏi", &["r_passage"], &[Mcq], 5),
];

const HSK2: &[Part] = &[
    item(
        L,
        1,
        "Nghe, chọn tranh (3 tranh)",
        &["l_picture"],
        &[Mcq],
        5,
    ),
    item(
        L,
        2,
        "Ghép hội thoại với tranh A–F",
        &["l_picture"],
        &[Matching],
        10,
    ),
    item(
        L,
        3,
        "Hội thoại ngắn, chọn đáp án",
        &["l_dialog"],
        &[Mcq],
        10,
    ),
    item(
        R,
        1,
        "Ghép câu với tranh A–F",
        &["r_picture"],
        &[Matching],
        5,
    ),
    item(R, 2, "Chọn từ điền trống", &["r_gap"], &[Matching], 5),
    item(R, 3, "Ghép câu", &["r_match"], &[Matching], 10),
    item(
        R,
        4,
        "Đọc đoạn ngắn, trả lời câu hỏi",
        &["r_passage"],
        &[Mcq],
        5,
    ),
    item(W, 1, "Chọn bộ phận chữ", &["w_component"], &[Mcq], 5),
    item(W, 2, "Nhìn pinyin viết chữ", &["w_pinyin"], &[Gap], 5),
];

const HSK3: &[Part] = &[
    item(
        L,
        1,
        "Ghép hội thoại với tranh A–F",
        &["l_picture"],
        &[Matching],
        10,
    ),
    item(
        L,
        2,
        "Hội thoại ngắn, chọn đáp án",
        &["l_dialog"],
        &[Mcq],
        10,
    ),
    item(
        L,
        3,
        "Hội thoại/đoạn nói dài hơn, chọn đáp án",
        &["l_long"],
        &[Mcq],
        10,
    ),
    item(R, 1, "Ghép câu", &["r_match"], &[Matching], 10),
    item(R, 2, "Chọn từ điền trống", &["r_gap"], &[Matching], 10),
    item(
        R,
        3,
        "Đọc đoạn ngắn, trả lời câu hỏi",
        &["r_passage"],
        &[Mcq],
        10,
    ),
    item(W, 1, "Nhìn pinyin viết chữ", &["w_pinyin"], &[Gap], 5),
    task(
        W,
        2,
        "Đặt câu theo tranh với từ cho sẵn",
        &["w_sentence"],
        &[],
        5,
        false,
    ),
];

// The sample paper prints no listening script; 1–14 are short dialogues, 15–32 longer
// dialogues and talks with 1–2 questions each, all with four options.
const HSK4: &[Part] = &[
    item(
        L,
        1,
        "Hội thoại ngắn, chọn đáp án (4 phương án)",
        &["l_dialog"],
        &[Mcq],
        14,
    ),
    item(
        L,
        2,
        "Hội thoại/đoạn nói dài hơn, chọn đáp án",
        &["l_long"],
        &[Mcq],
        18,
    ),
    item(
        R,
        1,
        "Chọn từ điền trống (mỗi nhóm có 1 từ nhiễu)",
        &["r_gap"],
        &[Matching],
        10,
    ),
    item(
        R,
        2,
        "Đọc đoạn văn, chọn đáp án",
        &["r_passage"],
        &[Mcq],
        15,
    ),
    item(R, 3, "Chọn câu điền trống", &["r_sentence"], &[Mcq], 7),
    task(
        W,
        1,
        "Nhìn tranh, dùng từ cho sẵn đặt câu",
        &["w_sentence"],
        &[],
        5,
        false,
    ),
    task(W, 2, "Viết đoạn văn ≥ 80 chữ", &["w_short"], &[], 1, false),
];

// 1–19 short dialogues, 20–35 longer dialogues and talks; 36–45 gaps inside short passages.
const HSK5: &[Part] = &[
    item(
        L,
        1,
        "Hội thoại ngắn, chọn đáp án (4 phương án)",
        &["l_dialog"],
        &[Mcq],
        19,
    ),
    item(
        L,
        2,
        "Hội thoại/đoạn nói dài hơn, chọn đáp án",
        &["l_long"],
        &[Mcq],
        16,
    ),
    item(R, 1, "Chọn từ điền vào đoạn văn", &["r_gap"], &[Mcq], 10),
    item(R, 2, "Sắp xếp đoạn", &["r_order"], &[Order], 10),
    item(
        R,
        3,
        "Đọc đoạn văn, chọn đáp án",
        &["r_passage"],
        &[Mcq],
        15,
    ),
    task(
        W,
        1,
        "Viết theo 4 tranh ≥ 100 chữ",
        &["w_pic_story"],
        &[],
        1,
        false,
    ),
    task(W, 2, "Viết luận ≥ 200 chữ", &["w_essay"], &[], 1, false),
];

// Listening minutes include the answer-sheet transfer time.
pub const PAPERS: [Paper; 7] = [
    p(1, 15, 20, 0, 200, Some(120), HSK1),
    p(2, 20, 25, 10, 300, Some(180), HSK2),
    p(3, 28, 30, 20, 300, Some(180), HSK3),
    p(4, 25, 30, 25, 300, Some(180), HSK4),
    p(5, 30, 35, 40, 300, Some(180), HSK5),
    p(6, 35, 40, 45, 300, Some(180), &[]),
    p(7, 33, 50, 55, 300, None, &[]),
];

const fn p(
    level: u8,
    l: u32,
    r: u32,
    w: u32,
    max: u32,
    pass: Option<u32>,
    parts: &'static [Part],
) -> Paper {
    Paper {
        level,
        listening_min: l,
        reading_min: r,
        writing_min: w,
        max_score: max,
        pass_score: pass,
        parts,
    }
}

// HSKK 3 answers with prep: 3 min prep + 1.5 min answer. Picture and repeat parts have none.
const HSKK3: &[Part] = &[
    task(
        S,
        1,
        "Nghe rồi nhắc lại (10 giây/câu)",
        &["s_repeat"],
        &[],
        8,
        false,
    ),
    task(
        S,
        2,
        "Nhìn tranh nói (15 giây/câu)",
        &["s_picture"],
        &["s_answer"],
        5,
        false,
    ),
    task(
        S,
        3,
        "Trả lời câu hỏi (chuẩn bị 3', nói 1,5')",
        &["s_answer"],
        &["s_view"],
        2,
        true,
    ),
];
const HSKK4: &[Part] = &[
    task(S, 1, "Nghe rồi kể lại", &["s_retell"], &[], 2, false),
    task(
        S,
        2,
        "Nhìn tranh nói (chuẩn bị 3', nói 2')",
        &["s_picture"],
        &[],
        1,
        true,
    ),
    task(
        S,
        3,
        "Trả lời câu hỏi (chuẩn bị 3,5')",
        &["s_answer"],
        &["s_view"],
        2,
        true,
    ),
];

pub const SPEAKING: [Speaking; 4] = [
    Speaking {
        level: 3,
        minutes: 15,
        max_score: 100,
        pass_score: 60,
        parts: HSKK3,
    },
    Speaking {
        level: 4,
        minutes: 20,
        max_score: 100,
        pass_score: 60,
        parts: HSKK4,
    },
    Speaking {
        level: 5,
        minutes: 23,
        max_score: 100,
        pass_score: 60,
        parts: HSKK4,
    },
    Speaking {
        level: 6,
        minutes: 23,
        max_score: 100,
        pass_score: 60,
        parts: HSKK4,
    },
];

/// Paper for a target level; 7, 8 and 9 sit the same paper.
pub fn paper(level: u8) -> &'static Paper {
    &PAPERS[usize::from(level.clamp(1, 7)) - 1]
}

/// HSKK paper for HSK 3–6; 1–2 have none and 7–9 speaking is part of the one 7–9 paper.
pub fn speaking(level: u8) -> Option<&'static Speaking> {
    SPEAKING.iter().find(|s| s.level == level)
}

impl Paper {
    /// Minutes of one skill's window in a combined mock.
    pub fn minutes(&self, skill: Skill) -> u32 {
        match skill {
            Skill::Listening => self.listening_min,
            Skill::Reading => self.reading_min,
            Skill::Writing => self.writing_min,
            Skill::Speaking | Skill::General => 0,
        }
    }

    /// Skills on the paper in sitting order (HSK1 has no writing).
    pub fn skills(&self) -> Vec<Skill> {
        [Skill::Listening, Skill::Reading, Skill::Writing]
            .into_iter()
            .filter(|s| self.minutes(*s) > 0)
            .collect()
    }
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
    use super::*;

    fn count(level: u8, skill: Skill) -> usize {
        paper(level)
            .parts
            .iter()
            .filter(|p| p.skill == skill)
            .map(|p| p.count)
            .sum()
    }

    #[test]
    fn levels_seven_to_nine_share_a_paper() {
        assert_eq!(paper(9).level, 7);
        assert_eq!(paper(1).max_score, 200);
        assert_eq!(paper(0).level, 1);
        assert_eq!(paper(1).skills(), [Skill::Listening, Skill::Reading]);
        assert_eq!(paper(3).skills().len(), 3);
    }

    #[test]
    fn checked_levels_match_the_official_sample_papers() {
        // HSK1 40 questions/35', HSK2 60/55', HSK3 70/78', HSK4 70/80' (sample paper covers,
        // CTI notice); HSK5 72/105' (LEVELS_PLAN.md §2.4).
        let expect = [
            (1, [20, 20, 0], 35),
            (2, [25, 25, 10], 55),
            (3, [30, 30, 10], 78),
            (4, [32, 32, 6], 80),
            (5, [35, 35, 2], 105),
        ];
        for (level, [l, r, w], minutes) in expect {
            assert_eq!(count(level, Skill::Listening), l, "HSK{level} listening");
            assert_eq!(count(level, Skill::Reading), r, "HSK{level} reading");
            assert_eq!(count(level, Skill::Writing), w, "HSK{level} writing");
            let p = paper(level);
            assert_eq!(p.listening_min + p.reading_min + p.writing_min, minutes);
        }
        assert_eq!(
            paper(2)
                .parts
                .iter()
                .filter(|p| p.skill == Skill::Reading)
                .map(|p| p.count)
                .collect::<Vec<_>>(),
            [5, 5, 10, 5]
        );
        // Part numbers run 1.. inside each skill, in paper order.
        for p in &PAPERS {
            for skill in [Skill::Listening, Skill::Reading, Skill::Writing] {
                let nos: Vec<u8> = p
                    .parts
                    .iter()
                    .filter(|x| x.skill == skill)
                    .map(|x| x.no)
                    .collect();
                assert!(
                    nos.iter()
                        .enumerate()
                        .all(|(i, n)| usize::from(*n) == i + 1)
                );
            }
        }
        // 33–42 two word boxes, 43–57 passages, 58–64 sentence gaps.
        assert_eq!(
            paper(4)
                .parts
                .iter()
                .filter(|p| p.skill == Skill::Reading)
                .map(|p| p.count)
                .collect::<Vec<_>>(),
            [10, 15, 7]
        );
        assert!(
            paper(6).parts.is_empty(),
            "unchecked levels refuse full mocks"
        );
    }

    #[test]
    fn hskk_matches_the_official_sample() {
        let s = speaking(3).unwrap();
        assert_eq!(
            s.parts.iter().map(|p| p.count).collect::<Vec<_>>(),
            [8, 5, 2]
        );
        assert_eq!((s.minutes, s.max_score, s.pass_score), (15, 100, 60));
        assert_eq!(
            speaking(4)
                .unwrap()
                .parts
                .iter()
                .map(|p| p.count)
                .sum::<usize>(),
            5
        );
        assert!(speaking(2).is_none() && speaking(7).is_none());
    }
}
