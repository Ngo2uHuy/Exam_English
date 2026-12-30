//! JLPT paper layout per level (JAPANESE_PLAN.md §2.6): timed blocks, mondai counts, scored
//! sections (得点区分) with their 基準点, and the reference areas printed as A/B/C. Only counts,
//! forms and timings live here, never exam content.
//!
//! Counts follow the December 2026 paper, which matches the official 目安 for N5/N4; N3 and N2 take
//! the same paper's counts (LEVELS_PLAN.md §2.5). Pass marks and 基準点 are the plan's values:
//! jlpt.jp was under maintenance on 23/12/2026, so they were not re-checked. N1 keeps timings
//! and scoring only until its mondai counts are checked, so full mocks there are refused
//! (like HSK 6–9).

use crate::content::{QType, Skill, paper::Part};

/// A timed block of the paper (文字・語彙 / 文法・読解 / 聴解), sat in this order.
pub struct Block {
    pub code: &'static str,
    pub label: &'static str,
    pub skill: Skill,
    pub minutes: u32,
    /// Mondai in printed order; `Part::no` is the もんだい number inside the block.
    pub parts: &'static [Part],
}

/// 得点区分: a scored section, its range and its 基準点 (below it the candidate fails).
pub struct ScoreSection {
    pub code: &'static str,
    pub label: &'static str,
    pub skill: Skill,
    pub max: u32,
    pub min: u32,
    /// Section-code prefixes (`v_`, `g_`, `r_`, `l_`) scored here.
    pub prefixes: &'static [&'static str],
}

/// 参考情報: sub-area of a section reported as A/B/C, never used for pass/fail.
pub struct RefArea {
    pub code: &'static str,
    pub label: &'static str,
    pub prefixes: &'static [&'static str],
}

pub struct Paper {
    /// N level, 5 = N5.
    pub level: u8,
    pub blocks: &'static [Block],
    pub sections: &'static [ScoreSection],
    pub areas: &'static [RefArea],
    pub max_score: u32,
    pub pass_score: u32,
}

const fn mondai(
    skill: Skill,
    no: u8,
    label_vi: &'static str,
    section: &'static [&'static str],
    count: usize,
) -> Part {
    Part {
        skill,
        no,
        label_vi,
        sections: section,
        qtypes: &[QType::Mcq],
        fallback: &[],
        count,
        task: false,
        prep: false,
    }
}

use Skill::{Listening as L, Reading as R};

const N5_MOJI: &[Part] = &[
    mondai(R, 1, "文字・語彙 もんだい1 漢字読み", &["v_yomi"], 7),
    mondai(R, 2, "文字・語彙 もんだい2 表記", &["v_hyoki"], 5),
    mondai(R, 3, "文字・語彙 もんだい3 文脈規定", &["v_bunmyaku"], 6),
    mondai(R, 4, "文字・語彙 もんだい4 言い換え類義", &["v_iikae"], 3),
];
const N5_BUNPO: &[Part] = &[
    mondai(R, 1, "文法 もんだい1 文法形式の判断", &["g_keishiki"], 9),
    mondai(R, 2, "文法 もんだい2 文の組み立て ★", &["g_kumitate"], 4),
    mondai(R, 3, "文法 もんだい3 文章の文法", &["g_bunsho"], 4),
    mondai(R, 4, "読解 もんだい4 内容理解（短文）", &["r_tanbun"], 2),
    mondai(R, 5, "読解 もんだい5 内容理解（中文）", &["r_chubun"], 2),
    mondai(R, 6, "読解 もんだい6 情報検索", &["r_joho"], 1),
];
const N5_CHOUKAI: &[Part] = &[
    mondai(L, 1, "聴解 もんだい1 課題理解", &["l_kadai"], 7),
    mondai(L, 2, "聴解 もんだい2 ポイント理解", &["l_point"], 6),
    mondai(L, 3, "聴解 もんだい3 発話表現", &["l_hatsuwa"], 5),
    mondai(L, 4, "聴解 もんだい4 即時応答", &["l_sokuji"], 6),
];
const N4_MOJI: &[Part] = &[
    mondai(R, 1, "文字・語彙 もんだい1 漢字読み", &["v_yomi"], 7),
    mondai(R, 2, "文字・語彙 もんだい2 表記", &["v_hyoki"], 5),
    mondai(R, 3, "文字・語彙 もんだい3 文脈規定", &["v_bunmyaku"], 8),
    mondai(R, 4, "文字・語彙 もんだい4 言い換え類義", &["v_iikae"], 4),
    mondai(R, 5, "文字・語彙 もんだい5 用法", &["v_yoho"], 4),
];
const N4_BUNPO: &[Part] = &[
    mondai(R, 1, "文法 もんだい1 文法形式の判断", &["g_keishiki"], 13),
    mondai(R, 2, "文法 もんだい2 文の組み立て ★", &["g_kumitate"], 4),
    mondai(R, 3, "文法 もんだい3 文章の文法", &["g_bunsho"], 4),
    mondai(R, 4, "読解 もんだい4 内容理解（短文）", &["r_tanbun"], 3),
    mondai(R, 5, "読解 もんだい5 内容理解（中文）", &["r_chubun"], 3),
    mondai(R, 6, "読解 もんだい6 情報検索", &["r_joho"], 2),
];
const N4_CHOUKAI: &[Part] = &[
    mondai(L, 1, "聴解 もんだい1 課題理解", &["l_kadai"], 8),
    mondai(L, 2, "聴解 もんだい2 ポイント理解", &["l_point"], 7),
    mondai(L, 3, "聴解 もんだい3 発話表現", &["l_hatsuwa"], 5),
    mondai(L, 4, "聴解 もんだい4 即時応答", &["l_sokuji"], 8),
];

// 文章の文法 is 4 on the December 2026 paper (older guides print 5).
const N3_MOJI: &[Part] = &[
    mondai(R, 1, "文字・語彙 もんだい1 漢字読み", &["v_yomi"], 8),
    mondai(R, 2, "文字・語彙 もんだい2 表記", &["v_hyoki"], 6),
    mondai(R, 3, "文字・語彙 もんだい3 文脈規定", &["v_bunmyaku"], 11),
    mondai(R, 4, "文字・語彙 もんだい4 言い換え類義", &["v_iikae"], 5),
    mondai(R, 5, "文字・語彙 もんだい5 用法", &["v_yoho"], 5),
];
const N3_BUNPO: &[Part] = &[
    mondai(R, 1, "文法 もんだい1 文法形式の判断", &["g_keishiki"], 13),
    mondai(R, 2, "文法 もんだい2 文の組み立て ★", &["g_kumitate"], 5),
    mondai(R, 3, "文法 もんだい3 文章の文法", &["g_bunsho"], 4),
    mondai(R, 4, "読解 もんだい4 内容理解（短文）", &["r_tanbun"], 4),
    mondai(R, 5, "読解 もんだい5 内容理解（中文）", &["r_chubun"], 6),
    mondai(R, 6, "読解 もんだい6 内容理解（長文）", &["r_chobun"], 4),
    mondai(R, 7, "読解 もんだい7 情報検索", &["r_joho"], 2),
];
const N3_CHOUKAI: &[Part] = &[
    mondai(L, 1, "聴解 もんだい1 課題理解", &["l_kadai"], 6),
    mondai(L, 2, "聴解 もんだい2 ポイント理解", &["l_point"], 6),
    mondai(L, 3, "聴解 もんだい3 概要理解", &["l_gaiyo"], 3),
    mondai(L, 4, "聴解 もんだい4 発話表現", &["l_hatsuwa"], 4),
    mondai(L, 5, "聴解 もんだい5 即時応答", &["l_sokuji"], 9),
];

const N2_GENGO: &[Part] = &[
    mondai(R, 1, "文字・語彙 もんだい1 漢字読み", &["v_yomi"], 5),
    mondai(R, 2, "文字・語彙 もんだい2 表記", &["v_hyoki"], 5),
    mondai(R, 3, "文字・語彙 もんだい3 語形成", &["v_gokeisei"], 3),
    mondai(R, 4, "文字・語彙 もんだい4 文脈規定", &["v_bunmyaku"], 7),
    mondai(R, 5, "文字・語彙 もんだい5 言い換え類義", &["v_iikae"], 5),
    mondai(R, 6, "文字・語彙 もんだい6 用法", &["v_yoho"], 5),
    mondai(R, 7, "文法 もんだい7 文法形式の判断", &["g_keishiki"], 12),
    mondai(R, 8, "文法 もんだい8 文の組み立て ★", &["g_kumitate"], 5),
    mondai(R, 9, "文法 もんだい9 文章の文法", &["g_bunsho"], 4),
    mondai(R, 10, "読解 もんだい10 内容理解（短文）", &["r_tanbun"], 5),
    mondai(R, 11, "読解 もんだい11 内容理解（中文）", &["r_chubun"], 8),
    mondai(R, 12, "読解 もんだい12 統合理解", &["r_togo"], 2),
    mondai(R, 13, "読解 もんだい13 主張理解（長文）", &["r_shucho"], 3),
    mondai(R, 14, "読解 もんだい14 情報検索", &["r_joho"], 2),
];
const N2_CHOUKAI: &[Part] = &[
    mondai(L, 1, "聴解 もんだい1 課題理解", &["l_kadai"], 5),
    mondai(L, 2, "聴解 もんだい2 ポイント理解", &["l_point"], 6),
    mondai(L, 3, "聴解 もんだい3 概要理解", &["l_gaiyo"], 5),
    mondai(L, 4, "聴解 もんだい4 即時応答", &["l_sokuji"], 11),
    mondai(L, 5, "聴解 もんだい5 統合理解", &["l_togo"], 3),
];

const MOJI: &str = "moji_goi";
const BUNPO: &str = "bunpo_dokkai";
const CHOUKAI: &str = "choukai";
const MOJI_LABEL: &str = "言語知識（文字・語彙）";
const BUNPO_LABEL: &str = "言語知識（文法）・読解";
const CHOUKAI_LABEL: &str = "聴解";

const fn block(
    code: &'static str,
    label: &'static str,
    skill: Skill,
    minutes: u32,
    parts: &'static [Part],
) -> Block {
    Block {
        code,
        label,
        skill,
        minutes,
        parts,
    }
}

const fn three(moji: u32, bunpo: u32, choukai: u32, p: [&'static [Part]; 3]) -> [Block; 3] {
    [
        block(MOJI, MOJI_LABEL, R, moji, p[0]),
        block(BUNPO, BUNPO_LABEL, R, bunpo, p[1]),
        block(CHOUKAI, CHOUKAI_LABEL, L, choukai, p[2]),
    ]
}

const N5_BLOCKS: [Block; 3] = three(20, 40, 30, [N5_MOJI, N5_BUNPO, N5_CHOUKAI]);
const N4_BLOCKS: [Block; 3] = three(25, 55, 35, [N4_MOJI, N4_BUNPO, N4_CHOUKAI]);
const N3_BLOCKS: [Block; 3] = three(30, 70, 40, [N3_MOJI, N3_BUNPO, N3_CHOUKAI]);
const N2_BLOCKS: [Block; 2] = [
    block(
        "gengo_dokkai",
        "言語知識（文字・語彙・文法）・読解",
        R,
        105,
        N2_GENGO,
    ),
    block(CHOUKAI, CHOUKAI_LABEL, L, 50, N2_CHOUKAI),
];
const N1_BLOCKS: [Block; 2] = [
    block(
        "gengo_dokkai",
        "言語知識（文字・語彙・文法）・読解",
        R,
        110,
        &[],
    ),
    block(CHOUKAI, CHOUKAI_LABEL, L, 55, &[]),
];

const LISTENING: ScoreSection = ScoreSection {
    code: "choukai",
    label: "聴解",
    skill: L,
    max: 60,
    min: 19,
    prefixes: &["l_"],
};
/// N5–N4: 言語知識・読解 0–120 (基準点 38) and 聴解 0–60 (19).
const SECTIONS_LOW: &[ScoreSection] = &[
    ScoreSection {
        code: "gengo_dokkai",
        label: "言語知識（文字・語彙・文法）・読解",
        skill: R,
        max: 120,
        min: 38,
        prefixes: &["v_", "g_", "r_"],
    },
    LISTENING,
];
/// N3–N1: 言語知識, 読解 and 聴解, each 0–60 (基準点 19).
const SECTIONS_HIGH: &[ScoreSection] = &[
    ScoreSection {
        code: "gengo",
        label: "言語知識（文字・語彙・文法）",
        skill: R,
        max: 60,
        min: 19,
        prefixes: &["v_", "g_"],
    },
    ScoreSection {
        code: "dokkai",
        label: "読解",
        skill: R,
        max: 60,
        min: 19,
        prefixes: &["r_"],
    },
    LISTENING,
];
const AREA_MOJI: RefArea = RefArea {
    code: "moji_goi",
    label: "文字・語彙",
    prefixes: &["v_"],
};
const AREA_BUNPO: RefArea = RefArea {
    code: "bunpo",
    label: "文法",
    prefixes: &["g_"],
};
const AREAS_LOW: &[RefArea] = &[
    AREA_MOJI,
    AREA_BUNPO,
    RefArea {
        code: "dokkai",
        label: "読解",
        prefixes: &["r_"],
    },
];
const AREAS_HIGH: &[RefArea] = &[AREA_MOJI, AREA_BUNPO];

/// Index 0 is N1.
pub const PAPERS: [Paper; 5] = [
    p(1, &N1_BLOCKS, SECTIONS_HIGH, AREAS_HIGH, 100),
    p(2, &N2_BLOCKS, SECTIONS_HIGH, AREAS_HIGH, 90),
    p(3, &N3_BLOCKS, SECTIONS_HIGH, AREAS_HIGH, 95),
    p(4, &N4_BLOCKS, SECTIONS_LOW, AREAS_LOW, 90),
    p(5, &N5_BLOCKS, SECTIONS_LOW, AREAS_LOW, 80),
];

const fn p(
    level: u8,
    blocks: &'static [Block],
    sections: &'static [ScoreSection],
    areas: &'static [RefArea],
    pass: u32,
) -> Paper {
    Paper {
        level,
        blocks,
        sections,
        areas,
        max_score: 180,
        pass_score: pass,
    }
}

/// Paper of an N level (1..5, clamped).
pub fn paper(level: u8) -> &'static Paper {
    &PAPERS[usize::from(level.clamp(1, 5)) - 1]
}

fn has_prefix(prefixes: &[&str], section: &str) -> bool {
    prefixes.iter().any(|p| section.starts_with(p))
}

/// 参考情報 grade of a share correct: A ≥ 67%, B 34–<67%, C < 34%.
pub fn grade(correct: usize, total: usize) -> &'static str {
    match (correct.min(total) * 100, total) {
        (_, 0) => "C",
        (k, n) if k >= 67 * n => "A",
        (k, n) if k >= 34 * n => "B",
        _ => "C",
    }
}

impl Paper {
    /// Whether the mondai layout was checked, so a full mock can be assembled.
    pub fn checked(&self) -> bool {
        self.blocks.iter().all(|b| !b.parts.is_empty())
    }

    /// Blocks sat for a mock of `skill` (`General` = the whole paper), in sitting order.
    pub fn blocks_for(&self, skill: Skill) -> impl Iterator<Item = &'static Block> + use<> {
        let blocks: &'static [Block] = self.blocks;
        blocks
            .iter()
            .filter(move |b| skill == Skill::General || b.skill == skill)
    }

    /// Timed block whose mondai take this section code.
    pub fn block_of(&self, section: &str) -> Option<&'static Block> {
        let blocks: &'static [Block] = self.blocks;
        blocks
            .iter()
            .find(|b| b.parts.iter().any(|p| p.sections.contains(&section)))
    }

    pub fn section_of(&self, section: &str) -> Option<&'static ScoreSection> {
        let sections: &'static [ScoreSection] = self.sections;
        sections.iter().find(|s| has_prefix(s.prefixes, section))
    }

    pub fn area_of(&self, section: &str) -> Option<&'static RefArea> {
        let areas: &'static [RefArea] = self.areas;
        areas.iter().find(|a| has_prefix(a.prefixes, section))
    }

    /// Questions of the blocks of `skill` (`General` = whole paper).
    #[cfg(test)]
    pub fn questions(&self, skill: Skill) -> usize {
        self.blocks_for(skill)
            .flat_map(|b| b.parts.iter())
            .map(|p| p.count)
            .sum()
    }

    pub fn minutes(&self, skill: Skill) -> u32 {
        self.blocks_for(skill).map(|b| b.minutes).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn counts(level: u8, code: &str) -> Vec<usize> {
        paper(level)
            .blocks
            .iter()
            .find(|b| b.code == code)
            .unwrap()
            .parts
            .iter()
            .map(|p| p.count)
            .collect()
    }

    #[test]
    fn n5_and_n4_match_the_question_counts_per_mondai() {
        assert_eq!(counts(5, MOJI), [7, 5, 6, 3]);
        assert_eq!(counts(5, BUNPO), [9, 4, 4, 2, 2, 1]);
        assert_eq!(counts(5, CHOUKAI), [7, 6, 5, 6]);
        assert_eq!(counts(4, MOJI), [7, 5, 8, 4, 4]);
        assert_eq!(counts(4, BUNPO), [13, 4, 4, 3, 3, 2]);
        assert_eq!(counts(4, CHOUKAI), [8, 7, 5, 8]);
        // 文字・語彙 21 + 文法 17 + 読解 5 + 聴解 24 = 67 (N5); 28 + 21 + 8 + 28 = 85 (N4).
        assert_eq!(
            (paper(5).questions(Skill::General), paper(5).questions(L)),
            (67, 24)
        );
        assert_eq!(
            (paper(4).questions(Skill::General), paper(4).questions(R)),
            (85, 57)
        );
        assert_eq!(
            (
                paper(5).minutes(Skill::General),
                paper(4).minutes(Skill::General)
            ),
            (90, 115)
        );
        assert_eq!(paper(5).minutes(R), 60);
        // N3: 文字・語彙 35 + 文法 22 + 読解 16 + 聴解 28 = 101 in 30 · 70 · 40 minutes.
        assert_eq!(counts(3, MOJI), [8, 6, 11, 5, 5]);
        assert_eq!(counts(3, BUNPO), [13, 5, 4, 4, 6, 4, 2]);
        assert_eq!(counts(3, CHOUKAI), [6, 6, 3, 4, 9]);
        assert_eq!(
            (paper(3).questions(Skill::General), paper(3).questions(L)),
            (101, 28)
        );
        assert_eq!(paper(3).minutes(Skill::General), 140);
        // N2: 文字・語彙 30 + 文法 21 + 読解 20 + 聴解 30 = 101 in 105 · 50 minutes.
        assert_eq!(counts(2, "gengo_dokkai").iter().sum::<usize>(), 71);
        assert_eq!(counts(2, CHOUKAI), [5, 6, 5, 11, 3]);
        assert_eq!(paper(2).minutes(Skill::General), 155);
        // もんだい numbers run 1.. inside each block.
        for p in &PAPERS {
            for b in p.blocks {
                assert!(
                    b.parts
                        .iter()
                        .enumerate()
                        .all(|(i, x)| usize::from(x.no) == i + 1 && x.skill == b.skill)
                );
            }
        }
    }

    #[test]
    fn upper_levels_refuse_full_mocks_but_keep_scoring() {
        assert!((2..=5).all(|n| paper(n).checked()));
        for n in 1..=3 {
            assert_eq!(n != 1, paper(n).checked(), "N{n}");
            assert_eq!(paper(n).sections.len(), 3);
        }
        assert_eq!(paper(0).level, 1);
        assert_eq!(paper(9).level, 5);
        assert_eq!(PAPERS.map(|p| p.pass_score), [100, 90, 95, 90, 80]);
        assert_eq!(paper(1).minutes(Skill::General), 165);
    }

    #[test]
    fn sections_blocks_and_areas_follow_the_section_code() {
        let n5 = paper(5);
        assert_eq!(n5.block_of("v_yomi").unwrap().code, MOJI);
        assert_eq!(n5.block_of("r_joho").unwrap().code, BUNPO);
        assert_eq!(n5.block_of("l_sokuji").unwrap().code, CHOUKAI);
        assert!(
            n5.block_of("v_yoho").is_none(),
            "用法 is not on the N5 paper"
        );
        assert_eq!(n5.section_of("g_kumitate").unwrap().max, 120);
        assert_eq!(n5.section_of("l_point").unwrap().min, 19);
        assert_eq!(paper(3).section_of("r_tanbun").unwrap().code, "dokkai");
        assert_eq!(n5.area_of("r_chubun").unwrap().code, "dokkai");
        assert!(paper(3).area_of("r_chubun").is_none());
        assert_eq!(
            [
                grade(67, 100),
                grade(66, 100),
                grade(34, 100),
                grade(33, 100),
                grade(0, 0)
            ],
            ["A", "B", "B", "C", "C"]
        );
        assert_eq!(grade(2, 3), "B", "2/3 = 66.7% stays under 67%");
    }
}
