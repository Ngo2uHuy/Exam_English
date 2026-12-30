//! Training method per exam and level (PLAN.md "Phương pháp đào tạo", CHINESE_PLAN.md §10,
//! JAPANESE_PLAN.md §10). Only parameters live here, as pure functions over small tables, so
//! `roadmap` and `courses` stay in step and the numbers are unit-tested without a database.
//! Labels in the plans: [NC] research/official source, [SL] derived from the paper, [GĐ] app
//! assumption to re-measure with learner data.

use serde::{Deserialize, Serialize};

use crate::content::Exam;

/// Who a card is shown to: enough of the profile and drill history to pick card kinds.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Learner {
    /// Exam of the card's language; `None` keeps the uniform English ladder.
    #[serde(default)]
    pub exam: Option<Exam>,
    /// HSK level 1..9, JLPT N (5 = N5), TOPIK 급 1..6; 0 when unknown.
    #[serde(default)]
    pub level: u8,
    /// Chinese: tone gate passed, so typed-pinyin cards may appear.
    #[serde(default)]
    pub tone_gate: bool,
    /// Chinese: handwriting practice is on (roadmap option).
    #[serde(default)]
    pub handwriting: bool,
}

/// Weighted card kinds for one card. Kinds keep their meaning in `courses`.
pub type Kinds = Vec<(&'static str, f32)>;

/// Card kinds and weights by card stability level (1..5). New cards are recognition, sturdy
/// cards add production as far as the paper tests it [NC] Webb 2009, Nakata 2020.
pub fn card_kinds(
    lang: &str,
    l: &Learner,
    card_level: u8,
    kanji: bool,
    handwriting: bool,
) -> Kinds {
    match lang {
        "zh" => zh_kinds(l, card_level, handwriting),
        "ja" => ja_kinds(l, card_level, kanji),
        "ko" => ko_kinds(l, card_level),
        _ => en_kinds(l.exam, card_level),
    }
}

fn en_kinds(exam: Option<Exam>, lv: u8) -> Kinds {
    match (exam, lv) {
        // TOEIC L&R only tests recognition; Part 5/6 is gap filling.
        (Some(Exam::Toeic), 1 | 2) => vec![("en2vi", 2.0), ("listen", 1.0)],
        (Some(Exam::Toeic), 3) => vec![("en2vi", 1.0), ("listen", 1.0), ("cloze", 2.0)],
        (Some(Exam::Toeic), _) => vec![("listen", 1.0), ("cloze", 2.0), ("vi2en", 1.0)],
        // IELTS writes and speaks, so typed production grows with stability.
        (Some(Exam::Ielts), 1 | 2) => vec![("en2vi", 2.0), ("listen", 1.0)],
        (Some(Exam::Ielts), 3) => vec![("listen", 1.0), ("cloze", 1.0), ("vi2en", 2.0)],
        (Some(Exam::Ielts), _) => vec![("cloze", 1.0), ("vi2en", 2.0), ("listen", 1.0)],
        // No English profile: the original uniform ladder.
        (_, 1 | 2) => vec![("en2vi", 1.0), ("listen", 1.0)],
        (_, 3) => vec![("en2vi", 1.0), ("listen", 1.0), ("vi2en", 1.0)],
        (_, _) => vec![("listen", 1.0), ("vi2en", 1.0)],
    }
}

fn zh_kinds(l: &Learner, lv: u8, handwriting: bool) -> Kinds {
    if handwriting {
        return vec![("write", 1.0)];
    }
    // Without handwriting, picking the right character among homophones carries the writing part.
    let vi2zh: f32 = match l.level {
        1 => 0.5,
        2 | 3 if !l.handwriting => 2.0,
        _ => 1.0,
    };
    let mut out = match lv {
        1 | 2 => vec![("zh2vi", 2.0), ("listen", 2.0)],
        3 => vec![
            ("zh2vi", 1.0),
            ("listen", 1.0),
            ("pinyin", 1.0),
            ("vi2zh", vi2zh),
        ],
        // zh2vi stays: the Reading paper is character recognition.
        _ => vec![
            ("zh2vi", 1.0),
            ("listen", 1.0),
            ("pinyin", 1.0),
            ("vi2zh", vi2zh.max(1.0)),
            ("cloze", 2.0),
        ],
    };
    // Typed tones only after the tone gate [NC] Wang 1999.
    if !l.tone_gate {
        out.retain(|k| k.0 != "pinyin");
    }
    out
}

/// JLPT N of a learner; N5 when unknown.
fn jlpt_n(l: &Learner) -> u8 {
    if l.exam == Some(Exam::Jlpt) && (1..=5).contains(&l.level) {
        l.level
    } else {
        5
    }
}

fn ja_kinds(l: &Learner, lv: u8, kanji: bool) -> Kinds {
    if kanji {
        // Readings of a lone kanji (with the Hán Việt hint) only from an N4 target [NC] Matsuda 2012.
        return if lv >= 3 && jlpt_n(l) <= 4 {
            vec![("kanji2vi", 1.0), ("kanji_reading", 2.0)]
        } else {
            vec![("kanji2vi", 1.0)]
        };
    }
    match lv {
        1 | 2 => vec![("ja2vi", 2.0), ("listen", 2.0), ("reading", 1.0)],
        3 => vec![
            ("reading", 2.0),
            ("hyoki", 1.0),
            ("ja2vi", 1.0),
            ("listen", 1.0),
        ],
        // JLPT has no production paper: typing the word stays rare.
        _ => vec![
            ("reading", 1.0),
            ("hyoki", 2.0),
            ("cloze", 2.0),
            ("listen", 1.0),
            ("vi2ja", 0.5),
        ],
    }
}

/// KOREAN_PLAN.md §8.3. Typing the word (`vi2ko`) weighs more from a 급 3 target, where the
/// paper has a writing part; `courses` drops kinds a word has no content for.
fn ko_kinds(l: &Learner, lv: u8) -> Kinds {
    let target = if l.exam == Some(Exam::Topik) {
        l.level
    } else {
        0
    };
    match lv {
        1 | 2 => vec![("ko2vi", 2.0), ("listen", 2.0)],
        3 => vec![
            ("ko2vi", 1.0),
            ("listen", 1.0),
            ("cloze", 1.0),
            ("hv2ko", 1.0),
            ("pron", 0.5),
            ("dictation", 0.5),
        ],
        _ => vec![
            ("listen", 1.0),
            ("cloze", 2.0),
            ("dictation", 1.0),
            ("ko2vi", 1.0),
            ("hv2ko", 0.5),
            ("vi2ko", if target >= 3 { 1.5 } else { 0.5 }),
        ],
    }
}

/// Picks one kind; `roll` is uniform in [0, 1).
pub fn pick(kinds: &[(&'static str, f32)], roll: f32) -> &'static str {
    let total: f32 = kinds.iter().map(|k| k.1.max(0.0)).sum();
    let mut left = roll.clamp(0.0, 1.0) * total;
    for (kind, w) in kinds {
        if left < *w {
            return kind;
        }
        left -= w.max(0.0);
    }
    kinds.last().map_or("listen", |k| k.0)
}

/// Kinds answered by typing (IME or pinyin keyboards are slower than a tap).
pub fn is_typing(kind: &str) -> bool {
    matches!(
        kind,
        "vi2en" | "pinyin" | "vi2ja" | "reading" | "vi2ko" | "dictation"
    )
}

/// Answers slower than this are rated Hard: 10 s to tap, 20 s to type [GĐ]. Self-rated cards
/// (handwriting) have no time limit: writing on paper takes as long as it takes.
pub fn hard_after_ms(kind: &str) -> Option<i64> {
    match kind {
        "write" => None,
        k if is_typing(k) => Some(20_000),
        _ => Some(10_000),
    }
}

/// Furigana on Japanese cards until stability 3, then the learner recalls the reading [NC].
pub fn show_furigana(card_level: u8) -> bool {
    card_level < 3
}

/// Pinyin above characters fades by level [NC] Lee & Kalyuga 2011: HSK1 on, HSK2 only on words
/// not yet learned (stability < 3), HSK3 and up off (the HSK3 paper prints none).
pub fn show_pinyin(hsk_level: u8, card_level: u8) -> bool {
    match hsk_level {
        0 | 1 => true,
        2 => card_level < 3,
        _ => false,
    }
}

/// Cards reviewed per minute [GĐ]; one new card a day costs about 10 reviews a day in steady
/// state [NC] Anki, i.e. 2 minutes.
pub const CARDS_PER_MINUTE: u32 = 5;
pub const REVIEWS_PER_NEW: u32 = 10;

/// New cards a day that `minutes` of card time a day can carry: 20 minutes → 10.
pub fn new_cap(minutes: u32) -> u32 {
    minutes * CARDS_PER_MINUTE / REVIEWS_PER_NEW
}

/// Minutes of card time a day that `per_day` new cards need.
pub fn minutes_for(per_day: u32) -> u32 {
    (per_day * REVIEWS_PER_NEW).div_ceil(CARDS_PER_MINUTE)
}

/// Ceiling of new words a day per language [GĐ], after Anki's default of 20.
pub fn new_word_ceiling(exam: Exam) -> u32 {
    match exam {
        Exam::Jlpt => 15,
        _ => 20,
    }
}
/// English courses whose missing words make the new-word quota: frequency first, then the
/// exam's own list (PLAN.md "Tiếng Anh" #3; NGSL + TSL cover 98.5% of TOEIC [NC]).
pub fn recommended_courses(exam: Exam, target: f64) -> &'static [&'static str] {
    match exam {
        // NGSL/TSL/BSL hold only the list words missing from the other courses (LEVELS_PLAN §2.1).
        Exam::Toeic if target < 400.0 => &["mochi-course-1", "ngsl", "mochi-course-10"],
        Exam::Toeic if target < 600.0 => &["mochi-course-1", "ngsl", "mochi-course-10", "tsl"],
        Exam::Toeic => &["mochi-course-10", "tsl", "bsl"],
        Exam::Ielts if target >= 7.0 => &["mochi-course-6", "mochi-course-12", "mochi-course-13"],
        Exam::Ielts => &["mochi-course-6", "mochi-course-12"],
        Exam::Hsk | Exam::Jlpt | Exam::Topik => &[],
    }
}
/// Handwritten characters a day (HSK2–3, handwriting on).
pub const WRITE_CEILING: u32 = 10;
/// Kanji a day, those attached to new words included.
pub const KANJI_CEILING: u32 = 5;
/// Kanji attached to one learning round of words.
pub const KANJI_PER_ROUND: usize = 3;
/// New words a day while the script gate (tones) is still closed.
pub const GATE_NEW_WORDS: u32 = 8;

/// Daily share of a study day: word cards, then the main skill's share of the rest; the
/// remainder is the follow-up session [GĐ] for the numbers, [SL] for the direction.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DayMix {
    pub vocab: f64,
    pub vocab_min: u32,
    pub vocab_max: u32,
    pub main: f64,
}

pub fn day_mix(exam: Exam, level: u8) -> DayMix {
    let (vocab, main) = match exam {
        Exam::Toeic => (0.18, 0.65),
        Exam::Ielts => (0.15, 0.6),
        Exam::Hsk if level <= 1 => (0.25, 0.7),
        Exam::Hsk | Exam::Jlpt | Exam::Topik => (0.2, 0.65),
    };
    DayMix {
        vocab,
        vocab_min: 10,
        vocab_max: 30,
        main,
    }
}

/// Starting skill weights by the minutes of each paper part [SL]; `compute_weights` then
/// moves them by the score gap. Mean 1 over the listed skills; English stays flat.
pub fn base_weights(exam: Exam, level: u8) -> Vec<(&'static str, f64)> {
    let raw: Vec<(&'static str, f64)> = match exam {
        Exam::Hsk => {
            let p = crate::zh::blueprint::paper(level.clamp(1, 9));
            let mut v = vec![
                ("listening", f64::from(p.listening_min)),
                ("reading", f64::from(p.reading_min)),
            ];
            if p.writing_min > 0 {
                v.push(("writing", f64::from(p.writing_min)));
            }
            if level <= 3 {
                // Words weigh like the mean paper part.
                let mean = v.iter().map(|x| x.1).sum::<f64>() / v.len() as f64;
                v.push(("vocabulary", mean));
            }
            v
        }
        // JAPANESE_PLAN.md §10.2: words + kanji / grammar + reading / listening.
        Exam::Jlpt => match level {
            5 => vec![("vocabulary", 35.0), ("reading", 35.0), ("listening", 30.0)],
            4 => vec![("vocabulary", 30.0), ("reading", 40.0), ("listening", 30.0)],
            _ => vec![("reading", 55.0), ("listening", 45.0)],
        },
        // KOREAN_PLAN.md §2.6 minutes: TOPIK I 40 + 60, II 60 + 50 + 70; words weigh like the
        // mean paper part at 급 1–2.
        Exam::Topik if level <= 2 => {
            vec![("vocabulary", 50.0), ("listening", 40.0), ("reading", 60.0)]
        }
        Exam::Topik => vec![("listening", 60.0), ("writing", 50.0), ("reading", 70.0)],
        Exam::Toeic | Exam::Ielts => vec![],
    };
    let mean = raw.iter().map(|x| x.1).sum::<f64>() / raw.len().max(1) as f64;
    raw.into_iter()
        .map(|(s, w)| (s, if mean > 0.0 { w / mean } else { 1.0 }))
        .collect()
}

/// Script gate before the main course: tones (HSK) or kana (JLPT), at most `max_days` from the
/// roadmap start [NC] Wang 1999 (8 sessions in 2 weeks); thresholds are [GĐ].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Gate {
    pub activity: &'static str,
    pub max_days: u32,
    /// Most recent attempts looked at.
    pub window: u32,
    /// Main measure (tone listening / all kana) and its minimum attempts.
    pub main_pct: u32,
    pub main_min: i64,
    /// Second measure (typed tones / special kana sounds).
    pub second_pct: u32,
    pub second_min: i64,
    /// Share of a gate day for the gate drill on main days and for words.
    pub drill_share: f64,
    pub word_share: f64,
}

pub const TONE_GATE: Gate = Gate {
    activity: "tones",
    max_days: 14,
    window: 100,
    main_pct: 85,
    main_min: 50,
    second_pct: 80,
    second_min: 20,
    drill_share: 0.4,
    word_share: 0.4,
};
pub const KANA_GATE: Gate = Gate {
    activity: "kana",
    max_days: 14,
    window: 100,
    main_pct: 90,
    main_min: 50,
    second_pct: 85,
    second_min: 10,
    drill_share: 0.5,
    word_share: 0.3,
};

/// KOREAN_PLAN.md §8.1 #1: all Hangul drill answers, and triplets + 받침 on their own.
pub const HANGUL_GATE: Gate = Gate {
    activity: "hangul",
    max_days: 10,
    window: 100,
    main_pct: 90,
    main_min: 50,
    second_pct: 75,
    second_min: 20,
    drill_share: 0.5,
    word_share: 0.3,
};

pub fn gate(exam: Exam) -> Option<&'static Gate> {
    match exam {
        Exam::Hsk => Some(&TONE_GATE),
        Exam::Jlpt => Some(&KANA_GATE),
        Exam::Topik => Some(&HANGUL_GATE),
        Exam::Toeic | Exam::Ielts => None,
    }
}

/// (attempts, correct) of both measures over the gate window.
pub fn gate_passed(g: &Gate, main: (i64, i64), second: (i64, i64)) -> bool {
    let ok = |(n, c): (i64, i64), pct: u32, min: i64| n >= min && c * 100 >= n * i64::from(pct);
    ok(main, g.main_pct, g.main_min) && ok(second, g.second_pct, g.second_min)
}

/// Kana upkeep after the gate is passed: only while special-sound accuracy (last window) is below
/// this share, and at most this many sessions a week.
pub const KANA_MAINT_MIN_SPECIAL_ACC: f64 = 0.90;
pub const KANA_MAINT_PER_WEEK: usize = 1;
/// TOPIK 급 3+: tense/aspirated upkeep only while their accuracy (last gate window) is below this.
pub const HANGUL_MAINT_MIN_LARYNGEAL_ACC: f64 = 0.85;

/// Script drills a week once the gate days are over: HSK1 daily until the gate is passed, then
/// 2; HSK2 2; HSK3 1 (CHINESE_PLAN.md §10.2). JLPT N5 3, N4 2 short kana sessions until the gate
/// is passed, then `KANA_MAINT_PER_WEEK` only while `special_weak`, else none [GĐ]. TOPIK keeps
/// tense/aspirated triplets on all through 급 1–3, the Vietnamese learner's lasting weak spot
/// (KOREAN_PLAN.md §8.1 #2): 급 1 3, 급 2 2, then 1 while `special_weak` [GĐ].
pub fn script_per_week(exam: Exam, level: u8, passed: bool, special_weak: bool) -> usize {
    match (exam, level) {
        (Exam::Hsk, 1) if !passed => 7,
        (Exam::Hsk, 1 | 2) => 2,
        (Exam::Hsk, 3) => 1,
        (Exam::Jlpt, 4 | 5) if passed => {
            if special_weak {
                KANA_MAINT_PER_WEEK
            } else {
                0
            }
        }
        (Exam::Jlpt, 5) => 3,
        (Exam::Jlpt, 4) => 2,
        (Exam::Topik, 0 | 1) => 3,
        (Exam::Topik, 2) => 2,
        (Exam::Topik, _) if !passed => 2,
        (Exam::Topik, _) => usize::from(special_weak),
        _ => 0,
    }
}

/// Minutes of one script drill after the gate days.
pub fn script_minutes(exam: Exam) -> u32 {
    if matches!(exam, Exam::Jlpt | Exam::Topik) {
        5
    } else {
        10
    }
}

/// English listening: dictation + shadowing of missed sentences after listening, 2–3 a week in
/// the foundation and skills phases, 10–15 minutes [NC] Hamada 2016.
pub fn dictation_per_week(study_days: usize) -> usize {
    if study_days >= 5 { 3 } else { 2 }.min(study_days)
}

/// English minimal-pair listening with many voices: short and frequent while decoding is still
/// the bottleneck, then upkeep [NC] Thomson 2018.
pub fn pairs_per_week(foundation: bool, study_days: usize) -> usize {
    if foundation { 2 } else { 1 }.min(study_days)
}

/// JLPT reading sessions: 言語知識 (v_/g_) against 読解 (r_) turns, 60 : 40 at N5–N4 and
/// 50 : 50 from N3 [SL] (N4–N5 score 言語知識・読解 together).
pub fn jlpt_language_turn(level: u8, n: usize) -> bool {
    if level >= 4 {
        matches!(n % 5, 0 | 1 | 3)
    } else {
        n.is_multiple_of(2)
    }
}

/// JLPT question forms of a level (JAPANESE_PLAN.md §2.5): 言語知識, then 読解.
pub fn jlpt_sections(level: u8, language: bool) -> &'static [&'static str] {
    match (language, level) {
        (true, 5) => &[
            "v_yomi",
            "g_keishiki",
            "v_hyoki",
            "g_kumitate",
            "v_bunmyaku",
            "g_bunsho",
            "v_iikae",
        ],
        (true, 2) => &[
            "v_yomi",
            "g_keishiki",
            "v_hyoki",
            "g_kumitate",
            "v_bunmyaku",
            "g_bunsho",
            "v_iikae",
            "v_gokeisei",
            "v_yoho",
        ],
        (true, 1) => &[
            "v_yomi",
            "g_keishiki",
            "v_bunmyaku",
            "g_kumitate",
            "v_iikae",
            "g_bunsho",
            "v_yoho",
        ],
        (true, _) => &[
            "v_yomi",
            "g_keishiki",
            "v_hyoki",
            "g_kumitate",
            "v_bunmyaku",
            "g_bunsho",
            "v_iikae",
            "v_yoho",
        ],
        (false, 4 | 5) => &["r_tanbun", "r_chubun", "r_joho"],
        (false, 3) => &["r_tanbun", "r_chubun", "r_chobun", "r_joho"],
        (false, 2) => &["r_tanbun", "r_chubun", "r_togo", "r_shucho", "r_joho"],
        (false, _) => &[
            "r_tanbun", "r_chubun", "r_chobun", "r_togo", "r_shucho", "r_joho",
        ],
    }
}

/// JLPT follow-up sessions in turn instead of a fixed error review; grammar only once
/// Japanese grammar content exists.
pub fn jlpt_follow(n: usize, grammar: bool) -> &'static str {
    const ALL: [&str; 4] = ["grammar", "dictation", "extensive", "error_review"];
    if grammar { ALL[n % 4] } else { ALL[1 + n % 3] }
}

/// TOPIK follow-up turn (KOREAN_PLAN.md §8.2): grammar (when content exists) → dictation →
/// pronunciation (받침, 연음) → mistakes [GĐ].
pub fn topik_follow(n: usize, grammar: bool) -> &'static str {
    const ALL: [&str; 4] = ["grammar", "dictation", "pron", "error_review"];
    if grammar { ALL[n % 4] } else { ALL[1 + n % 3] }
}

/// FSRS desired retention [NC] FSRS default 90%; the last two weeks before the exam trade more
/// reviews for fewer forgotten words [GĐ]. Bounds keep the daily load sane either way.
pub const RETENTION_BASE: f32 = 0.90;
pub const RETENTION_EXAM: f32 = 0.95;
pub const RETENTION_RAMP_DAYS: i64 = 14;
pub const RETENTION_MIN: f32 = 0.85;
pub const RETENTION_MAX: f32 = 0.97;

/// Desired retention `days_to_exam` days before the exam (None: no date; negative: passed):
/// 0.90, rising linearly to 0.95 on exam day over the last 14 days.
pub fn desired_retention(days_to_exam: Option<i64>) -> f32 {
    let r = match days_to_exam {
        Some(d @ 0..=RETENTION_RAMP_DAYS) => {
            RETENTION_BASE
                + (RETENTION_EXAM - RETENTION_BASE) * (RETENTION_RAMP_DAYS - d) as f32
                    / RETENTION_RAMP_DAYS as f32
        }
        _ => RETENTION_BASE,
    };
    r.clamp(RETENTION_MIN, RETENTION_MAX)
}

/// A card forgotten this many times after graduating is a leech [NC] Anki default 8: it is
/// taken out of review until the learner resets it, since more repetition alone has not helped.
pub const LEECH_LAPSES: u32 = 8;

/// `base` is the lapse count at the learner's last leech reset.
pub fn is_leech(lapses: u32, base: u32) -> bool {
    lapses.saturating_sub(base) >= LEECH_LAPSES
}

/// Personal FSRS parameters need this many course reviews of one language [GĐ]; the optimiser
/// itself trains only from 64 usable items up (fsrs 7).
pub const SRS_MIN_REVIEWS: i64 = 400;
/// Automatic re-training: at most once per this many days, after this many new reviews.
pub const SRS_RETRAIN_DAYS: i64 = 7;
pub const SRS_RETRAIN_REVIEWS: i64 = 400;

#[cfg(test)]
mod tests {
    use super::*;

    fn learner(exam: Exam, level: u8) -> Learner {
        Learner {
            exam: Some(exam),
            level,
            tone_gate: true,
            handwriting: true,
        }
    }

    #[test]
    fn every_table_has_positive_weights() {
        let mut learners = vec![Learner::default()];
        for (exam, levels) in [
            (Exam::Toeic, 1..=1),
            (Exam::Ielts, 1..=1),
            (Exam::Hsk, 1..=9),
            (Exam::Jlpt, 1..=5),
            (Exam::Topik, 1..=6),
        ] {
            for level in levels {
                for gate in [false, true] {
                    for hw in [false, true] {
                        learners.push(Learner {
                            exam: Some(exam),
                            level,
                            tone_gate: gate,
                            handwriting: hw,
                        });
                    }
                }
            }
        }
        for l in &learners {
            for lang in ["en", "zh", "ja", "ko"] {
                for lv in 1..=5 {
                    for (kanji, hw) in [(false, false), (true, false), (false, true)] {
                        let k = card_kinds(lang, l, lv, kanji, hw);
                        assert!(
                            k.iter().map(|x| x.1).sum::<f32>() > 0.0,
                            "{lang} {l:?} {lv}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn korean_cards_grow_from_recognition_to_typing() {
        let names = |k: Kinds| k.into_iter().map(|x| x.0).collect::<Vec<_>>();
        let weight = |k: &Kinds, name: &str| k.iter().find(|x| x.0 == name).map_or(0.0, |x| x.1);
        let l1 = learner(Exam::Topik, 1);
        assert_eq!(
            names(card_kinds("ko", &l1, 1, false, false)),
            ["ko2vi", "listen"]
        );
        let mid = card_kinds("ko", &l1, 3, false, false);
        assert_eq!((weight(&mid, "pron"), weight(&mid, "vi2ko")), (0.5, 0.0));
        let late1 = card_kinds("ko", &l1, 5, false, false);
        let late3 = card_kinds("ko", &learner(Exam::Topik, 3), 5, false, false);
        assert_eq!(
            (weight(&late1, "vi2ko"), weight(&late3, "vi2ko")),
            (0.5, 1.5)
        );
        assert_eq!(weight(&late1, "cloze"), 2.0);
        assert!(is_typing("vi2ko") && is_typing("dictation") && !is_typing("ko2vi"));
        assert_eq!(hard_after_ms("dictation"), Some(20_000));
        assert!(gate_passed(&HANGUL_GATE, (50, 45), (20, 15)));
        assert!(!gate_passed(&HANGUL_GATE, (50, 45), (19, 19)));
    }

    #[test]
    fn topik_hangul_gate_triplet_upkeep_and_follow_rotation() {
        assert_eq!(gate(Exam::Topik).map(|g| g.activity), Some("hangul"));
        assert_eq!(gate(Exam::Topik).map(|g| g.max_days), Some(10));
        assert_eq!(script_per_week(Exam::Topik, 1, true, false), 3);
        assert_eq!(script_per_week(Exam::Topik, 2, true, false), 2);
        assert_eq!(script_per_week(Exam::Topik, 4, false, false), 2);
        assert_eq!(script_per_week(Exam::Topik, 3, true, true), 1);
        assert_eq!(script_per_week(Exam::Topik, 6, true, false), 0);
        assert_eq!(script_minutes(Exam::Topik), 5);
        assert_eq!(new_word_ceiling(Exam::Topik), 20);
        let f: Vec<_> = (0..4).map(|n| topik_follow(n, false)).collect();
        assert_eq!(f, ["dictation", "pron", "error_review", "dictation"]);
        assert_eq!(topik_follow(0, true), "grammar");
    }

    #[test]
    fn english_tables_follow_the_paper() {
        let toeic = Learner {
            exam: Some(Exam::Toeic),
            ..Learner::default()
        };
        let ielts = Learner {
            exam: Some(Exam::Ielts),
            ..Learner::default()
        };
        assert!(
            !card_kinds("en", &toeic, 3, false, false)
                .iter()
                .any(|k| k.0 == "vi2en")
        );
        assert!(card_kinds("en", &toeic, 3, false, false).contains(&("cloze", 2.0)));
        assert!(card_kinds("en", &ielts, 3, false, false).contains(&("vi2en", 2.0)));
        // No English profile keeps the original uniform ladder.
        assert_eq!(
            card_kinds("en", &Learner::default(), 4, false, false),
            vec![("listen", 1.0), ("vi2en", 1.0)]
        );
    }

    #[test]
    fn chinese_pinyin_waits_for_the_tone_gate_and_reading_keeps_recognition() {
        let mut l = learner(Exam::Hsk, 2);
        l.tone_gate = false;
        for lv in 1..=5 {
            assert!(
                !card_kinds("zh", &l, lv, false, false)
                    .iter()
                    .any(|k| k.0 == "pinyin")
            );
        }
        l.tone_gate = true;
        assert!(
            card_kinds("zh", &l, 3, false, false)
                .iter()
                .any(|k| k.0 == "pinyin")
        );
        assert!(
            card_kinds("zh", &l, 5, false, false)
                .iter()
                .any(|k| k.0 == "zh2vi")
        );
        assert_eq!(card_kinds("zh", &l, 4, false, true), vec![("write", 1.0)]);
        // HSK1 halves vi2zh; HSK2 without handwriting doubles it.
        assert!(
            card_kinds("zh", &learner(Exam::Hsk, 1), 3, false, false).contains(&("vi2zh", 0.5))
        );
        l.handwriting = false;
        assert!(card_kinds("zh", &l, 3, false, false).contains(&("vi2zh", 2.0)));
    }

    #[test]
    fn japanese_n5_types_no_word_before_level_4_and_kanji_readings_wait_for_n4() {
        let n5 = learner(Exam::Jlpt, 5);
        for lv in 1..=3 {
            assert!(
                !card_kinds("ja", &n5, lv, false, false)
                    .iter()
                    .any(|k| k.0 == "vi2ja")
            );
        }
        assert!(card_kinds("ja", &n5, 4, false, false).contains(&("vi2ja", 0.5)));
        assert_eq!(
            card_kinds("ja", &n5, 5, true, false),
            vec![("kanji2vi", 1.0)]
        );
        let n4 = learner(Exam::Jlpt, 4);
        assert!(
            card_kinds("ja", &n4, 3, true, false)
                .iter()
                .any(|k| k.0 == "kanji_reading")
        );
        assert_eq!(
            card_kinds("ja", &n4, 2, true, false),
            vec![("kanji2vi", 1.0)]
        );
        assert!(show_furigana(2) && !show_furigana(3));
    }

    #[test]
    fn pick_follows_the_weights() {
        let k = vec![("a", 1.0), ("b", 3.0)];
        assert_eq!(pick(&k, 0.0), "a");
        assert_eq!(pick(&k, 0.24), "a");
        assert_eq!(pick(&k, 0.26), "b");
        assert_eq!(pick(&k, 0.999), "b");
        let n = (0..1000)
            .filter(|i| pick(&k, *i as f32 / 1000.0) == "b")
            .count();
        assert_eq!(n, 750);
    }

    #[test]
    fn hard_thresholds_by_answer_mode() {
        assert_eq!(hard_after_ms("en2vi"), Some(10_000));
        assert_eq!(hard_after_ms("cloze"), Some(10_000));
        assert_eq!(hard_after_ms("vi2en"), Some(20_000));
        assert_eq!(hard_after_ms("reading"), Some(20_000));
        assert_eq!(hard_after_ms("pinyin"), Some(20_000));
        assert_eq!(hard_after_ms("write"), None);
    }

    #[test]
    fn new_card_cap_follows_review_load() {
        assert_eq!(new_cap(20), 10);
        assert_eq!(new_cap(10), 5);
        assert_eq!(minutes_for(10), 20);
        assert_eq!(new_word_ceiling(Exam::Jlpt), 15);
        assert_eq!(new_word_ceiling(Exam::Toeic), 20);
    }

    #[test]
    fn pinyin_fades_by_level() {
        assert!(show_pinyin(1, 5));
        assert!(show_pinyin(2, 2) && !show_pinyin(2, 3));
        assert!(!show_pinyin(3, 1));
    }

    #[test]
    fn base_weights_follow_paper_minutes() {
        let w = base_weights(Exam::Hsk, 1);
        let get = |s: &str| w.iter().find(|x| x.0 == s).map(|x| x.1);
        let (l, r) = (get("listening").unwrap(), get("reading").unwrap());
        let p = crate::zh::blueprint::paper(1);
        assert!((l / r - f64::from(p.listening_min) / f64::from(p.reading_min)).abs() < 1e-9);
        assert!(get("writing").is_none());
        let mean = w.iter().map(|x| x.1).sum::<f64>() / w.len() as f64;
        assert!((mean - 1.0).abs() < 1e-9);
        assert!(base_weights(Exam::Toeic, 0).is_empty());
        // TOPIK II weighs 듣기/쓰기/읽기 by the paper's minutes.
        let p = crate::ko::blueprint::paper(true, false);
        for level in [3, 4] {
            let w = base_weights(Exam::Topik, level);
            let skills: Vec<_> = w.iter().map(|x| x.0).collect();
            assert_eq!(skills, ["listening", "writing", "reading"]);
            let ratio = w[1].1 / w[2].1;
            assert!((ratio - f64::from(p.writing_min) / f64::from(p.reading_min)).abs() < 1e-9);
        }
        assert!(
            base_weights(Exam::Topik, 2)
                .iter()
                .all(|x| x.0 != "writing")
        );
    }

    #[test]
    fn gates_need_enough_recent_attempts() {
        assert!(!gate_passed(&TONE_GATE, (100, 84), (50, 50)));
        assert!(gate_passed(&TONE_GATE, (100, 85), (50, 40)));
        assert!(
            !gate_passed(&TONE_GATE, (10, 10), (50, 50)),
            "too few attempts"
        );
        assert!(!gate_passed(&KANA_GATE, (100, 95), (20, 16)));
        assert!(gate_passed(&KANA_GATE, (100, 90), (20, 17)));
        assert_eq!(script_per_week(Exam::Hsk, 1, false, false), 7);
        assert_eq!(script_per_week(Exam::Hsk, 1, true, false), 2);
        assert_eq!(script_per_week(Exam::Jlpt, 3, false, false), 0);
        assert_eq!(script_per_week(Exam::Jlpt, 5, false, false), 3);
        assert_eq!(script_per_week(Exam::Jlpt, 4, false, false), 2);
        assert_eq!(
            script_per_week(Exam::Jlpt, 5, true, true),
            KANA_MAINT_PER_WEEK
        );
        assert_eq!(script_per_week(Exam::Jlpt, 4, true, false), 0);
    }

    #[test]
    fn jlpt_reading_turns_and_follow_rotation() {
        let lk = (0..10).filter(|n| jlpt_language_turn(5, *n)).count();
        assert_eq!(lk, 6);
        assert_eq!((0..10).filter(|n| jlpt_language_turn(3, *n)).count(), 5);
        assert!(
            jlpt_sections(5, true)
                .iter()
                .all(|s| s.starts_with("v_") || s.starts_with("g_"))
        );
        assert!(!jlpt_sections(5, true).contains(&"v_yoho"));
        assert!(jlpt_sections(5, false).iter().all(|s| s.starts_with("r_")));
        let f: Vec<_> = (0..4).map(|n| jlpt_follow(n, false)).collect();
        assert!(!f.contains(&"grammar") && f.contains(&"error_review"));
        assert_eq!(jlpt_follow(0, true), "grammar");
        assert_eq!(dictation_per_week(6), 3);
        assert_eq!(dictation_per_week(1), 1);
    }

    #[test]
    fn retention_ramps_to_the_exam_within_bounds() {
        for d in [None, Some(-1), Some(15), Some(400)] {
            assert_eq!(desired_retention(d), 0.90);
        }
        assert_eq!(desired_retention(Some(14)), 0.90);
        assert!((desired_retention(Some(7)) - 0.925).abs() < 1e-6);
        assert!((desired_retention(Some(0)) - 0.95).abs() < 1e-6);
        let mut last = 0.0;
        for d in (-3..=30).rev() {
            let r = desired_retention(Some(d));
            assert!((RETENTION_MIN..=RETENTION_MAX).contains(&r), "{d}: {r}");
            if (0..=RETENTION_RAMP_DAYS).contains(&d) {
                assert!(r >= last, "{d}");
            }
            last = r;
        }
    }

    #[test]
    fn leech_after_eight_lapses_since_reset() {
        assert!(!is_leech(7, 0));
        assert!(is_leech(8, 0));
        assert!(is_leech(12, 0));
        assert!(!is_leech(12, 8));
        assert!(is_leech(16, 8));
        // A stale base above the counter never underflows into a leech.
        assert!(!is_leech(3, 9));
    }
}
