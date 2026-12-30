//! TOPIK I and II paper layouts (KOREAN_PLAN.md §2.5–2.6): question forms in printed order,
//! timings and the points of each question. Only counts, points and timings live here, never
//! exam content.
//!
//! PBT points follow the 91st paper as copied by a secondary source; the official answer PDF
//! was not checked and points can move between sittings, so they stay plain data here. NIIED
//! publishes neither the IBT mapping of question forms nor its points: the 26 + 26 split
//! below mirrors the PBT proportions and IBT scores are estimated from the share correct.
//!
//! PBT II: every 듣기/읽기 question is worth 2 points; 쓰기 51/52/53/54 are worth 10/10/30/50
//! (◐, NIIED 2024 marking guide via a prep site). IBT II (30 + 30 + 3) mirrors the PBT II
//! proportions the same way; its writing tasks are not mapped to 51–54 (❓), so they stay out.
//! How many times a TOPIK II passage plays is disputed (❓): 1–20 once, 21–50 twice here.

use crate::content::{QType, Skill, paper::Part};

pub struct Section {
    pub part: Part,
    /// Points of each question in printed order; empty on IBT (not published).
    pub points: &'static [u8],
    /// Times each listening passage of the part is played.
    pub plays: u8,
}

pub struct Paper {
    /// `I` (급 1–2) or `II` (급 3–6).
    pub paper: &'static str,
    pub format: &'static str,
    pub listening_min: u32,
    pub reading_min: u32,
    /// 0 on TOPIK I, which has no 쓰기.
    pub writing_min: u32,
    /// Total of the reported score (I: PBT 200, IBT 400; II: PBT 300, IBT 600).
    pub max_score: u32,
    /// Most times a listening passage is played (a part may play it fewer times).
    pub plays: u8,
    pub sections: &'static [Section],
}

impl Paper {
    pub fn minutes(&self, skill: Skill) -> u32 {
        match skill {
            Skill::Listening => self.listening_min,
            Skill::Reading => self.reading_min,
            Skill::Writing => self.writing_min,
            _ => 0,
        }
    }
}

const fn part(
    skill: Skill,
    no: u8,
    label_vi: &'static str,
    sections: &'static [&'static str],
    count: usize,
    points: &'static [u8],
) -> Section {
    Section {
        part: Part {
            skill,
            no,
            label_vi,
            sections,
            qtypes: &[QType::Mcq],
            fallback: &[],
            count,
            task: false,
            prep: false,
        },
        points,
        plays: 2,
    }
}

/// TOPIK II 듣기 1–20 are played once.
const fn once(mut s: Section) -> Section {
    s.plays = 1;
    s
}

/// One 쓰기 task (51–54): written answers, never assembled from items.
const fn task(
    no: u8,
    label_vi: &'static str,
    sections: &'static [&'static str],
    points: &'static [u8],
) -> Section {
    let mut s = part(W, no, label_vi, sections, 1, points);
    s.part.qtypes = &[];
    s.part.task = true;
    s
}

use Skill::{Listening as L, Reading as R, Writing as W};

const PBT: &[Section] = &[
    part(
        L,
        1,
        "Nghe · câu trả lời phù hợp",
        &["l1_answer"],
        4,
        &[4, 4, 3, 3],
    ),
    part(L, 2, "Nghe · câu nói tiếp", &["l1_next"], 2, &[4, 3]),
    part(L, 3, "Nghe · địa điểm", &["l1_place"], 4, &[3, 3, 3, 4]),
    part(L, 4, "Nghe · chủ đề", &["l1_topic"], 4, &[3, 3, 4, 3]),
    part(L, 5, "Nghe · chọn tranh", &["l1_picture"], 2, &[4, 4]),
    part(
        L,
        6,
        "Nghe · nội dung đúng",
        &["l1_detail"],
        5,
        &[3, 3, 3, 3, 3],
    ),
    part(L, 7, "Nghe · ý chính", &["l1_main"], 3, &[3, 3, 3]),
    part(
        L,
        8,
        "Nghe · đoạn ghép cặp",
        &["l1_pair"],
        6,
        &[3, 4, 3, 4, 3, 4],
    ),
    part(R, 1, "Đọc · chủ đề", &["r1_topic"], 3, &[2, 2, 2]),
    part(
        R,
        2,
        "Đọc · điền trống",
        &["r1_blank"],
        6,
        &[2, 2, 2, 3, 3, 2],
    ),
    part(
        R,
        3,
        "Đọc · câu không đúng",
        &["r1_not_true"],
        3,
        &[3, 3, 3],
    ),
    part(R, 4, "Đọc · nội dung đúng", &["r1_true"], 3, &[3, 2, 3]),
    part(R, 5, "Đọc · ý chính", &["r1_main"], 3, &[3, 3, 2]),
    part(
        R,
        6,
        "Đọc · đoạn ghép cặp",
        &["r1_pair"],
        8,
        &[2, 2, 3, 2, 2, 3, 2, 3],
    ),
    part(R, 7, "Đọc · sắp xếp câu", &["r1_order"], 2, &[3, 2]),
    part(
        R,
        8,
        "Đọc · đoạn dài ghép cặp",
        &["r1_pair_long"],
        12,
        &[2, 3, 2, 2, 2, 3, 2, 3, 3, 3, 3, 3],
    ),
];

const IBT: &[Section] = &[
    part(L, 1, "Nghe · câu trả lời phù hợp", &["l1_answer"], 3, &[]),
    part(L, 2, "Nghe · câu nói tiếp", &["l1_next"], 2, &[]),
    part(L, 3, "Nghe · địa điểm", &["l1_place"], 4, &[]),
    part(L, 4, "Nghe · chủ đề", &["l1_topic"], 3, &[]),
    part(L, 5, "Nghe · chọn tranh", &["l1_picture"], 2, &[]),
    part(L, 6, "Nghe · nội dung đúng", &["l1_detail"], 4, &[]),
    part(L, 7, "Nghe · ý chính", &["l1_main"], 2, &[]),
    part(L, 8, "Nghe · đoạn ghép cặp", &["l1_pair"], 6, &[]),
    part(R, 1, "Đọc · chủ đề", &["r1_topic"], 2, &[]),
    part(R, 2, "Đọc · điền trống", &["r1_blank"], 4, &[]),
    part(R, 3, "Đọc · câu không đúng", &["r1_not_true"], 2, &[]),
    part(R, 4, "Đọc · nội dung đúng", &["r1_true"], 2, &[]),
    part(R, 5, "Đọc · ý chính", &["r1_main"], 2, &[]),
    part(R, 6, "Đọc · đoạn ghép cặp", &["r1_pair"], 6, &[]),
    part(R, 7, "Đọc · sắp xếp câu", &["r1_order"], 2, &[]),
    part(R, 8, "Đọc · đoạn dài ghép cặp", &["r1_pair_long"], 6, &[]),
];

const PBT_II_SECTIONS: &[Section] = &[
    once(part(
        L,
        1,
        "Nghe · tranh, biểu đồ",
        &["l2_picture"],
        3,
        &[2; 3],
    )),
    once(part(L, 2, "Nghe · câu nói tiếp", &["l2_next"], 5, &[2; 5])),
    once(part(
        L,
        3,
        "Nghe · hành động tiếp theo",
        &["l2_action"],
        4,
        &[2; 4],
    )),
    once(part(
        L,
        4,
        "Nghe · nội dung đúng",
        &["l2_detail"],
        4,
        &[2; 4],
    )),
    once(part(L, 5, "Nghe · ý chính", &["l2_main"], 4, &[2; 4])),
    part(L, 6, "Nghe · đoạn ghép cặp", &["l2_pair"], 16, &[2; 16]),
    part(
        L,
        7,
        "Nghe · bài giảng, phỏng vấn",
        &["l2_lecture"],
        14,
        &[2; 14],
    ),
    task(1, "Viết · câu 51", &["w_51"], &[10]),
    task(2, "Viết · câu 52", &["w_52"], &[10]),
    task(3, "Viết · câu 53", &["w_53"], &[30]),
    task(4, "Viết · câu 54", &["w_54"], &[50]),
    part(
        R,
        1,
        "Đọc · ngữ pháp điền trống",
        &["r2_grammar"],
        2,
        &[2; 2],
    ),
    part(
        R,
        2,
        "Đọc · biểu hiện tương đương",
        &["r2_similar"],
        2,
        &[2; 2],
    ),
    part(R, 3, "Đọc · văn bản nói về gì", &["r2_topic"], 4, &[2; 4]),
    part(R, 4, "Đọc · nội dung đúng", &["r2_true"], 4, &[2; 4]),
    part(R, 5, "Đọc · sắp xếp câu", &["r2_order"], 3, &[2; 3]),
    part(R, 6, "Đọc · điền trống", &["r2_blank"], 3, &[2; 3]),
    part(R, 7, "Đọc · đoạn ghép cặp", &["r2_pair"], 6, &[2; 6]),
    part(R, 8, "Đọc · tít báo", &["r2_headline"], 3, &[2; 3]),
    part(
        R,
        9,
        "Đọc · điền trống văn bản dài",
        &["r2_blank_long"],
        4,
        &[2; 4],
    ),
    part(
        R,
        10,
        "Đọc · nội dung đúng văn bản dài",
        &["r2_true_long"],
        3,
        &[2; 3],
    ),
    part(R, 11, "Đọc · chủ đề", &["r2_main"], 4, &[2; 4]),
    part(R, 12, "Đọc · vị trí câu", &["r2_insert"], 3, &[2; 3]),
    part(R, 13, "Đọc · tiểu thuyết", &["r2_novel"], 2, &[2; 2]),
    part(
        R,
        14,
        "Đọc · văn bản dài ghép cặp",
        &["r2_long"],
        7,
        &[2; 7],
    ),
];

const IBT_II_SECTIONS: &[Section] = &[
    once(part(L, 1, "Nghe · tranh, biểu đồ", &["l2_picture"], 2, &[])),
    once(part(L, 2, "Nghe · câu nói tiếp", &["l2_next"], 3, &[])),
    once(part(
        L,
        3,
        "Nghe · hành động tiếp theo",
        &["l2_action"],
        2,
        &[],
    )),
    once(part(L, 4, "Nghe · nội dung đúng", &["l2_detail"], 2, &[])),
    once(part(L, 5, "Nghe · ý chính", &["l2_main"], 2, &[])),
    part(L, 6, "Nghe · đoạn ghép cặp", &["l2_pair"], 10, &[]),
    part(L, 7, "Nghe · bài giảng, phỏng vấn", &["l2_lecture"], 9, &[]),
    part(R, 1, "Đọc · ngữ pháp điền trống", &["r2_grammar"], 1, &[]),
    part(R, 2, "Đọc · biểu hiện tương đương", &["r2_similar"], 1, &[]),
    part(R, 3, "Đọc · văn bản nói về gì", &["r2_topic"], 2, &[]),
    part(R, 4, "Đọc · nội dung đúng", &["r2_true"], 2, &[]),
    part(R, 5, "Đọc · sắp xếp câu", &["r2_order"], 2, &[]),
    part(R, 6, "Đọc · điền trống", &["r2_blank"], 2, &[]),
    part(R, 7, "Đọc · đoạn ghép cặp", &["r2_pair"], 4, &[]),
    part(R, 8, "Đọc · tít báo", &["r2_headline"], 2, &[]),
    part(
        R,
        9,
        "Đọc · điền trống văn bản dài",
        &["r2_blank_long"],
        2,
        &[],
    ),
    part(
        R,
        10,
        "Đọc · nội dung đúng văn bản dài",
        &["r2_true_long"],
        2,
        &[],
    ),
    part(R, 11, "Đọc · chủ đề", &["r2_main"], 2, &[]),
    part(R, 12, "Đọc · vị trí câu", &["r2_insert"], 2, &[]),
    part(R, 13, "Đọc · tiểu thuyết", &["r2_novel"], 2, &[]),
    part(R, 14, "Đọc · văn bản dài ghép cặp", &["r2_long"], 4, &[]),
];

static PBT_I: Paper = Paper {
    paper: "I",
    format: "pbt",
    listening_min: 40,
    reading_min: 60,
    writing_min: 0,
    max_score: 200,
    plays: 2,
    sections: PBT,
};
static IBT_I: Paper = Paper {
    paper: "I",
    format: "ibt",
    listening_min: 30,
    reading_min: 40,
    writing_min: 0,
    max_score: 400,
    plays: 2,
    sections: IBT,
};
static PBT_II: Paper = Paper {
    paper: "II",
    format: "pbt",
    listening_min: 60,
    reading_min: 70,
    writing_min: 50,
    max_score: 300,
    plays: 2,
    sections: PBT_II_SECTIONS,
};
static IBT_II: Paper = Paper {
    paper: "II",
    format: "ibt",
    listening_min: 35,
    reading_min: 40,
    writing_min: 50,
    max_score: 600,
    plays: 2,
    sections: IBT_II_SECTIONS,
};

/// TOPIK I or II (`two`) paper in the chosen format.
pub fn paper(two: bool, ibt: bool) -> &'static Paper {
    match (two, ibt) {
        (false, false) => &PBT_I,
        (false, true) => &IBT_I,
        (true, false) => &PBT_II,
        (true, true) => &IBT_II,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_and_points_follow_the_paper() {
        for (two, ibt, listening, reading, writing) in [
            (false, false, 30, 40, 0),
            (false, true, 26, 26, 0),
            (true, false, 50, 50, 4),
            (true, true, 30, 30, 0),
        ] {
            let p = paper(two, ibt);
            assert_eq!(p.paper, if two { "II" } else { "I" });
            for (skill, want) in [(L, listening), (R, reading), (W, writing)] {
                let of: Vec<_> = p
                    .sections
                    .iter()
                    .filter(|s| s.part.skill == skill)
                    .collect();
                assert_eq!(of.iter().map(|s| s.part.count).sum::<usize>(), want);
                if !ibt {
                    assert!(of.iter().all(|s| s.points.len() == s.part.count));
                    let points: u32 = of
                        .iter()
                        .flat_map(|s| s.points)
                        .map(|&x| u32::from(x))
                        .sum();
                    assert_eq!(points, if want == 0 { 0 } else { 100 }, "{skill:?}");
                }
            }
        }
    }

    #[test]
    fn topik_two_minutes_plays_and_tasks() {
        let p = paper(true, false);
        assert_eq!([L, W, R].map(|s| p.minutes(s)), [60, 50, 70]);
        assert_eq!((p.max_score, paper(true, true).max_score), (300, 600));
        // 듣기 1–20 once, 21–50 twice.
        let mut at = 0;
        for s in p.sections.iter().filter(|s| s.part.skill == L) {
            assert_eq!(s.plays, if at < 20 { 1 } else { 2 }, "{}", s.part.label_vi);
            at += s.part.count;
        }
        assert!(
            p.sections
                .iter()
                .all(|s| s.part.task == (s.part.skill == W))
        );
        assert!(paper(false, false).sections.iter().all(|s| s.plays == 2));
    }
}
