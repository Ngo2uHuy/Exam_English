//! Target ranges and levels of every exam (LEVELS_PLAN.md §4.1). One table feeds profile
//! validation, the goal form (`GET /api/levels`) and the roadmap, so the bounds the server
//! accepts and the ones the form offers cannot drift apart.

use axum::{Json, Router, routing::get};
use serde_json::{Value, json};

use crate::{api::AppState, content::Exam};

/// Lowest score of a CEFR band.
pub struct Cefr {
    pub from: f64,
    pub label: &'static str,
}

/// Score exams (TOEIC, IELTS): any multiple of `step` in `min..=max`.
pub struct Score {
    pub min: f64,
    pub max: f64,
    pub step: f64,
    pub decimals: usize,
    pub milestones: &'static [f64],
    pub cefr: &'static [Cefr],
    /// Targets at or below this start with the Khởi động (A1–A2) phase (§2.3).
    pub starter_below: f64,
}

/// Level exams (HSK, JLPT, TOPIK). `paper` is the lowest level sitting the same paper
/// (HSK 7–9 share one, TOPIK I covers 1–2 and II 3–6); `rank` grows with difficulty, so
/// JLPT ranks run opposite to N.
pub struct Level {
    pub value: u8,
    pub label: &'static str,
    pub paper: u8,
    pub rank: u8,
    pub note: Option<&'static str>,
}

pub struct ExamLevels {
    pub exam: Exam,
    pub default: f64,
    pub score: Option<Score>,
    pub levels: &'static [Level],
}

const fn lv(value: u8, label: &'static str, paper: u8, rank: u8) -> Level {
    Level {
        value,
        label,
        paper,
        rank,
        note: None,
    }
}

const fn noted(value: u8, label: &'static str, paper: u8, rank: u8, note: &'static str) -> Level {
    Level {
        value,
        label,
        paper,
        rank,
        note: Some(note),
    }
}

const HSK_SHARED: &str = "Đề chung 7–9";
const TOPIK_I: &str = "TOPIK I";
const TOPIK_II: &str = "TOPIK II";

/// TOEIC CEFR floors add ETS's Listening and Reading minimums (§2.1 ✅, totals [GĐ]); IELTS
/// does not measure below B1 (§2.2 ◐), so 3.0–3.5 are accepted but carry no label.
pub static EXAMS: [ExamLevels; 5] = [
    ExamLevels {
        exam: Exam::Toeic,
        default: 750.0,
        score: Some(Score {
            min: 250.0,
            max: 990.0,
            step: 5.0,
            decimals: 0,
            milestones: &[250.0, 400.0, 550.0, 650.0, 785.0, 860.0, 945.0, 990.0],
            cefr: &[
                Cefr {
                    from: 120.0,
                    label: "A1",
                },
                Cefr {
                    from: 225.0,
                    label: "A2",
                },
                Cefr {
                    from: 550.0,
                    label: "B1",
                },
                Cefr {
                    from: 785.0,
                    label: "B2",
                },
                Cefr {
                    from: 945.0,
                    label: "C1",
                },
            ],
            starter_below: 400.0,
        }),
        levels: &[],
    },
    ExamLevels {
        exam: Exam::Ielts,
        default: 6.5,
        score: Some(Score {
            min: 3.0,
            max: 9.0,
            step: 0.5,
            decimals: 1,
            milestones: &[3.5, 4.5, 5.5, 6.5, 7.0, 8.0, 9.0],
            cefr: &[
                Cefr {
                    from: 4.0,
                    label: "B1",
                },
                Cefr {
                    from: 5.5,
                    label: "B2",
                },
                Cefr {
                    from: 7.0,
                    label: "C1",
                },
                Cefr {
                    from: 8.5,
                    label: "C2",
                },
            ],
            starter_below: 4.0,
        }),
        levels: &[],
    },
    ExamLevels {
        exam: Exam::Hsk,
        default: 3.0,
        score: None,
        levels: &[
            lv(1, "HSK 1", 1, 1),
            lv(2, "HSK 2", 2, 2),
            lv(3, "HSK 3", 3, 3),
            lv(4, "HSK 4", 4, 4),
            lv(5, "HSK 5", 5, 5),
            lv(6, "HSK 6", 6, 6),
            noted(7, "HSK 7", 7, 7, HSK_SHARED),
            noted(8, "HSK 8", 7, 8, HSK_SHARED),
            noted(9, "HSK 9", 7, 9, HSK_SHARED),
        ],
    },
    ExamLevels {
        exam: Exam::Jlpt,
        default: 4.0,
        score: None,
        levels: &[
            lv(5, "N5", 5, 1),
            lv(4, "N4", 4, 2),
            lv(3, "N3", 3, 3),
            lv(2, "N2", 2, 4),
            lv(1, "N1", 1, 5),
        ],
    },
    ExamLevels {
        exam: Exam::Topik,
        default: 2.0,
        score: None,
        levels: &[
            noted(1, "Cấp 1", 1, 1, TOPIK_I),
            noted(2, "Cấp 2", 1, 2, TOPIK_I),
            noted(3, "Cấp 3", 3, 3, TOPIK_II),
            noted(4, "Cấp 4", 3, 4, TOPIK_II),
            noted(5, "Cấp 5", 3, 5, TOPIK_II),
            noted(6, "Cấp 6", 3, 6, TOPIK_II),
        ],
    },
];

pub fn of(exam: Exam) -> &'static ExamLevels {
    EXAMS
        .iter()
        .find(|e| e.exam == exam)
        .expect("every exam has a levels entry")
}

impl ExamLevels {
    fn value_range(&self) -> (u8, u8) {
        let values = self.levels.iter().map(|l| l.value);
        (values.clone().min().unwrap_or(0), values.max().unwrap_or(0))
    }

    /// "TOEIC 250–990 (bước 5)", "JLPT N1–N5", "HSK cấp 1–9".
    fn range_vi(&self) -> String {
        let name = self.exam.as_str().to_uppercase();
        if let Some(s) = &self.score {
            let d = s.decimals;
            return format!(
                "{name} là {:.*}–{:.*} (bước {})",
                d, s.min, d, s.max, s.step
            );
        }
        let (lo, hi) = self.value_range();
        match self.exam {
            Exam::Jlpt => format!("{name} là N{lo}–N{hi}"),
            _ => format!("{name} là cấp {lo}–{hi}"),
        }
    }

    fn level(&self, value: f64) -> Option<&'static Level> {
        self.levels.iter().find(|l| f64::from(l.value) == value)
    }
}

/// Error message for an invalid target, built from the table.
pub fn validate_target(exam: Exam, target: f64) -> Result<(), String> {
    let e = of(exam);
    let ok = target.is_finite()
        && match &e.score {
            Some(s) => {
                let steps = (target - s.min) / s.step;
                (s.min..=s.max).contains(&target) && (steps - steps.round()).abs() < 1e-9
            }
            None => e.level(target).is_some(),
        };
    if ok {
        Ok(())
    } else {
        Err(format!("Mục tiêu {}", e.range_vi()))
    }
}

/// Content level of a target: HSK level, JLPT N, TOPIK 급; 0 for score exams. Out-of-range
/// targets (rows saved before validation tightened) clamp into the table.
pub fn level(exam: Exam, target: f64) -> u8 {
    let (lo, hi) = of(exam).value_range();
    if hi == 0 {
        return 0;
    }
    target.round().clamp(f64::from(lo), f64::from(hi)) as u8
}

/// Lowest level sitting the same paper as `level` (HSK 8 → 7); the level itself when unknown.
pub fn paper(exam: Exam, level: u8) -> u8 {
    of(exam).level(f64::from(level)).map_or(level, |l| l.paper)
}

/// Low targets begin with the Khởi động phase (§2.3); level exams have their own foundations.
pub fn is_starter(exam: Exam, target: f64) -> bool {
    of(exam)
        .score
        .as_ref()
        .is_some_and(|s| target <= s.starter_below)
}

fn exam_json(e: &ExamLevels) -> Value {
    let mut v = json!({"exam":e.exam,"lang":e.exam.lang(),"default":e.default});
    match &e.score {
        Some(s) => {
            v["kind"] = json!("score");
            v["min"] = json!(s.min);
            v["max"] = json!(s.max);
            v["step"] = json!(s.step);
            v["starter_below"] = json!(s.starter_below);
            v["milestones"] = json!(s.milestones);
            v["cefr"] = s
                .cefr
                .iter()
                .map(|c| json!({"from":c.from,"label":c.label}))
                .collect();
        }
        None => {
            v["kind"] = json!("level");
            v["levels"] = e
                .levels
                .iter()
                .map(|l| {
                    let mut o =
                        json!({"value":l.value,"label":l.label,"paper":l.paper,"rank":l.rank});
                    if let Some(note) = l.note {
                        o["note"] = json!(note);
                    }
                    o
                })
                .collect();
        }
    }
    v
}

/// Public: the goal form loads it before a profile exists.
async fn list() -> Json<Value> {
    Json(json!({"exams":EXAMS.iter().map(exam_json).collect::<Vec<_>>()}))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/levels", get(list))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_bounds_and_steps() {
        for t in [250.0, 255.0, 400.0, 990.0] {
            assert!(validate_target(Exam::Toeic, t).is_ok(), "{t}");
        }
        for t in [245.0, 252.0, 995.0, 0.0, f64::NAN] {
            assert_eq!(
                validate_target(Exam::Toeic, t).unwrap_err(),
                "Mục tiêu TOEIC là 250–990 (bước 5)"
            );
        }
        for t in [3.0, 3.5, 6.5, 9.0] {
            assert!(validate_target(Exam::Ielts, t).is_ok(), "{t}");
        }
        for t in [2.5, 9.5, 6.25, f64::INFINITY] {
            assert_eq!(
                validate_target(Exam::Ielts, t).unwrap_err(),
                "Mục tiêu IELTS là 3.0–9.0 (bước 0.5)"
            );
        }
    }

    #[test]
    fn level_exams_keep_their_ranges() {
        for t in 1..=9 {
            assert!(validate_target(Exam::Hsk, f64::from(t)).is_ok());
        }
        for t in [0.0, 3.5, 10.0] {
            assert_eq!(
                validate_target(Exam::Hsk, t).unwrap_err(),
                "Mục tiêu HSK là cấp 1–9"
            );
        }
        for t in 1..=5 {
            assert!(validate_target(Exam::Jlpt, f64::from(t)).is_ok());
        }
        for t in [0.0, 3.5, 6.0] {
            assert_eq!(
                validate_target(Exam::Jlpt, t).unwrap_err(),
                "Mục tiêu JLPT là N1–N5"
            );
        }
        for t in [0.0, 7.0] {
            assert_eq!(
                validate_target(Exam::Topik, t).unwrap_err(),
                "Mục tiêu TOPIK là cấp 1–6"
            );
        }
        assert_eq!([7, 8, 9, 6].map(|l| paper(Exam::Hsk, l)), [7, 7, 7, 6]);
        assert_eq!([2, 3, 6].map(|l| paper(Exam::Topik, l)), [1, 3, 3]);
        assert_eq!(level(Exam::Jlpt, 0.0), 1);
        assert_eq!(level(Exam::Hsk, 12.0), 9);
        assert_eq!(level(Exam::Toeic, 800.0), 0);
        // JLPT rank grows as N falls.
        assert!(
            of(Exam::Jlpt)
                .levels
                .windows(2)
                .all(|w| w[0].rank < w[1].rank && w[0].value > w[1].value)
        );
    }

    #[test]
    fn starter_only_for_low_score_targets() {
        assert!(is_starter(Exam::Toeic, 300.0));
        assert!(is_starter(Exam::Toeic, 400.0));
        assert!(!is_starter(Exam::Toeic, 405.0));
        assert!(is_starter(Exam::Ielts, 4.0));
        assert!(!is_starter(Exam::Ielts, 4.5));
        assert!(!is_starter(Exam::Hsk, 1.0));
    }

    #[test]
    fn table_is_consistent() {
        for e in &EXAMS {
            assert!(validate_target(e.exam, e.default).is_ok(), "{:?}", e.exam);
            if let Some(s) = &e.score {
                assert!(
                    s.milestones
                        .iter()
                        .all(|m| validate_target(e.exam, *m).is_ok())
                );
                assert!(s.milestones.windows(2).all(|w| w[0] < w[1]));
                assert!(s.cefr.windows(2).all(|w| w[0].from < w[1].from));
                assert!(validate_target(e.exam, s.starter_below).is_ok());
            } else {
                assert!(e.levels.iter().all(|l| paper(e.exam, l.paper) == l.paper));
            }
        }
        assert_eq!(Exam::ALL.len(), EXAMS.len());
    }
}
