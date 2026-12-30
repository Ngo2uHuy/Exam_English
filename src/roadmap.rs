use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashMap, HashSet},
};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, patch, post},
};
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Library},
    method,
    reports::{self, Prof, hsk_level, skill_vi, today, unix_at, utc_at},
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/roadmap", get(get_roadmap).post(create))
        .route("/api/roadmap/calendar", get(calendar))
        .route("/api/roadmap/sessions/{id}", patch(patch_session))
        .route("/api/roadmap/rebalance", post(rebalance))
        .route("/api/roadmap/ics", get(ics))
}

const WEEKDAYS: [&str; 7] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
/// Missed sessions may push a day to this share of its planned minutes, in percent.
const OVERLOAD_PCT: u32 = 130;
const MOVE_HORIZON_DAYS: i64 = 7;
const CARDS_PER_MINUTE: f64 = 5.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Phase {
    Diagnostic,
    Starter,
    Foundation,
    Skills,
    Timed,
    Taper,
}

const PHASES: [Phase; 6] = [
    Phase::Diagnostic,
    Phase::Starter,
    Phase::Foundation,
    Phase::Skills,
    Phase::Timed,
    Phase::Taper,
];

impl Phase {
    pub fn key(self) -> &'static str {
        match self {
            Phase::Diagnostic => "diagnostic",
            Phase::Starter => "starter",
            Phase::Foundation => "foundation",
            Phase::Skills => "skills",
            Phase::Timed => "timed",
            Phase::Taper => "taper",
        }
    }
    fn parse(s: &str) -> Option<Phase> {
        PHASES.into_iter().find(|p| p.key() == s)
    }
    pub fn name_vi(self) -> &'static str {
        match self {
            Phase::Diagnostic => "Chẩn đoán",
            Phase::Starter => "Khởi động",
            Phase::Foundation => "Nền tảng",
            Phase::Skills => "Xây kỹ năng",
            Phase::Timed => "Luyện đề có giờ",
            Phase::Taper => "Tổng ôn & giảm tải",
        }
    }
    fn note_vi(self) -> &'static str {
        match self {
            Phase::Diagnostic => {
                "Làm bài chẩn đoán có giờ để biết điểm xuất phát và dạng câu yếu; kết quả quyết định trọng số kỹ năng cho các tuần sau."
            }
            Phase::Starter => {
                "Làm quen ở mức A1–A2: từ vựng thông dụng nhất, ngữ pháp cơ bản và bài luyện độ khó thấp, chưa cần làm đề có giờ."
            }
            Phase::Foundation => {
                "Củng cố từ vựng, ngữ pháp và luyện adaptive ở độ khó vừa sức; ôn thẻ từ mỗi ngày theo lặp lại ngắt quãng (spaced repetition)."
            }
            Phase::Skills => {
                "Luyện có chủ đích (deliberate practice) vào dạng câu yếu nhất, giữ tỷ lệ đúng khoảng 70–85%; nửa sau giai đoạn xen kẽ (interleaving) nhiều dạng trong một bài."
            }
            Phase::Timed => {
                "Làm đề có giờ để quen áp lực và phân bổ thời gian; sau mỗi đề ôn lại sổ lỗi sai thay vì chỉ xem điểm."
            }
            Phase::Taper => {
                "Một đề full đầu tuần rồi giảm khối lượng: ôn từ, sổ lỗi sai và chiến lược; 2 ngày cuối chỉ học nhẹ để giữ sức."
            }
        }
    }
}

/// Week-by-week phases. Short plans drop the foundation block and keep at least one timed week.
/// A starter target (LEVELS_PLAN.md §2.3) opens with Khởi động weeks, kept to 2–3 when the
/// plan is too short for a foundation block.
pub(crate) fn phase_plan(weeks: u32, diagnostic_done: bool, starter: bool) -> Vec<Phase> {
    let w = weeks.max(1) as usize;
    if w == 1 {
        return vec![Phase::Timed];
    }
    let diag = usize::from(w >= 4 && !diagnostic_done);
    let rest = w - diag - 1;
    let starter = match (starter, w) {
        (false, _) => 0,
        (true, 8..) => ((rest as f64 * 0.15).round() as usize).max(2),
        (true, _) => (rest / 2).min(3),
    };
    let foundation = if w >= 8 {
        (rest as f64 * 0.3).round() as usize
    } else {
        0
    };
    let mut timed =
        ((rest as f64 * 0.3).round() as usize).clamp(1, (rest - starter - foundation).max(1));
    let mut skills = rest - starter - foundation - timed;
    if skills == 0 && timed > 1 {
        timed -= 1;
        skills = 1;
    }
    let mut out = vec![Phase::Diagnostic; diag];
    out.extend(std::iter::repeat_n(Phase::Starter, starter));
    out.extend(std::iter::repeat_n(Phase::Foundation, foundation));
    out.extend(std::iter::repeat_n(Phase::Skills, skills));
    out.extend(std::iter::repeat_n(Phase::Timed, timed));
    out.push(Phase::Taper);
    out
}

pub(crate) fn main_skills(exam: Exam, target: f64) -> &'static [&'static str] {
    match exam {
        Exam::Toeic => &["listening", "reading"],
        Exam::Ielts => &reports::MAIN_SKILLS,
        // HSKK speaking is a separate exam (opt-in like TOEIC S&W). Words are a main skill up
        // to HSK3; writing follows the paper of the level (HSK1 has none).
        Exam::Hsk => {
            let level = hsk_level(target);
            let writing = crate::zh::blueprint::paper(level).writing_min > 0;
            match (level <= 3, writing) {
                (true, false) => &["listening", "reading", "vocabulary"],
                (true, true) => &["listening", "reading", "writing", "vocabulary"],
                (false, true) => &["listening", "reading", "writing"],
                (false, false) => &["listening", "reading"],
            }
        }
        // JLPT has no Speaking/Writing paper; words + kanji are a main skill at N5–N4.
        Exam::Jlpt if target >= 3.5 => &["listening", "reading", "vocabulary"],
        Exam::Jlpt => &["listening", "reading"],
        // TOPIK I has no writing; words are a main skill at 급 1–2. TOPIK II (급 3–6) adds 쓰기.
        Exam::Topik if target < 2.5 => &["listening", "reading", "vocabulary"],
        Exam::Topik => &["listening", "reading", "writing"],
    }
}

/// HSK sections that match the paper of a level, for writing and HSKK speaking
/// (CHINESE_PLAN.md §2.5); empty means "any section of the skill".
fn hsk_sections(level: u8, skill: &str) -> &'static [&'static str] {
    match (skill, level) {
        ("writing", 2) => &["w_component", "w_pinyin"],
        ("writing", 3) => &["w_pinyin", "w_sentence"],
        // HSK4 65–69 is 看图，用词造句 in the 2025 sample paper, not arranging words.
        ("writing", 4) => &["w_sentence", "w_short"],
        ("writing", 5) => &["w_pic_story", "w_essay"],
        ("writing", 6) => &["w_practical", "w_essay"],
        ("writing", 7..) => &["w_chart", "w_topic"],
        ("speaking", ..=3) => &["s_repeat", "s_picture", "s_answer"],
        ("speaking", 4..=6) => &["s_retell", "s_picture", "s_answer"],
        ("speaking", _) => &["s_explain", "s_respond", "s_view"],
        _ => &[],
    }
}

/// TOPIK sections of the target's paper (KOREAN_PLAN.md §2.5): 급 1–2 sit TOPIK I, 3–6 TOPIK II.
fn topik_sections(level: u8, skill: &str) -> &'static [&'static str] {
    match (skill, level <= 2) {
        ("listening", true) => &[
            "l1_answer",
            "l1_next",
            "l1_place",
            "l1_topic",
            "l1_picture",
            "l1_detail",
            "l1_main",
            "l1_pair",
        ],
        ("reading", true) => &[
            "r1_topic",
            "r1_blank",
            "r1_not_true",
            "r1_true",
            "r1_main",
            "r1_pair",
            "r1_order",
            "r1_pair_long",
        ],
        ("listening", false) => &[
            "l2_picture",
            "l2_next",
            "l2_action",
            "l2_detail",
            "l2_main",
            "l2_pair",
            "l2_lecture",
        ],
        ("reading", false) => &[
            "r2_grammar",
            "r2_similar",
            "r2_topic",
            "r2_true",
            "r2_order",
            "r2_blank",
            "r2_pair",
            "r2_headline",
            "r2_blank_long",
            "r2_true_long",
            "r2_main",
            "r2_insert",
            "r2_novel",
            "r2_long",
        ],
        ("writing", false) => &["w_51", "w_52", "w_53", "w_54"],
        _ => &[],
    }
}

/// Exams whose plan may add optional speaking practice outside the scored skills.
fn speaking_opt_in(exam: Exam, target: f64) -> bool {
    match exam {
        Exam::Toeic => true,
        // HSKK is registered alongside the written exam from level 3.
        Exam::Hsk => hsk_level(target) >= 3,
        // TOPIK Speaking is a separate IBT-only exam, deferred to the last wave.
        Exam::Ielts | Exam::Jlpt | Exam::Topik => false,
    }
}

/// New HSK words a day so that every missing word up to the target level is met before the exam.
pub(crate) fn new_words_per_day(missing: i64, from: NaiveDate, exam_date: NaiveDate) -> u32 {
    let days = (exam_date - from).num_days().max(1);
    u32::try_from((missing.max(0) + days - 1) / days).unwrap_or(u32::MAX)
}

/// Larger gap to target and low recent accuracy get more main sessions; `adjust` carries weekly review.
pub(crate) fn compute_weights(
    exam: Exam,
    target: f64,
    status: &[reports::SkillStatus],
    adjust: &BTreeMap<String, f64>,
) -> BTreeMap<String, f64> {
    // HSK/JLPT start from the minutes of each paper part (method.rs); English stays flat.
    let base = method::base_weights(exam, exam_level(exam, target));
    main_skills(exam, target)
        .iter()
        .map(|skill| {
            let s = status.iter().find(|s| s.skill == *skill);
            let mut w = match s.and_then(|s| s.gap_norm) {
                Some(g) if g <= 0.0 => 0.6,
                Some(g) => 1.0 + 1.5 * g.min(2.0),
                None => 1.0,
            };
            w *= base.iter().find(|b| b.0 == *skill).map_or(1.0, |b| b.1);
            if s.and_then(|s| s.accuracy).is_some_and(|a| a < 0.6) {
                w += 0.3;
            }
            w += adjust.get(*skill).copied().unwrap_or(0.0);
            (
                skill.to_string(),
                (w.clamp(0.5, 4.0) * 100.0).round() / 100.0,
            )
        })
        .collect()
}

fn days(from: NaiveDate, to: NaiveDate) -> impl Iterator<Item = NaiveDate> {
    std::iter::successors(Some(from), |d| Some(*d + Duration::days(1)))
        .take_while(move |d| *d <= to)
}

fn round5(v: f64) -> u32 {
    ((v / 5.0).round() * 5.0).max(0.0) as u32
}

fn sections(exam: Exam, skill: &str) -> Vec<&'static str> {
    content::SECTIONS
        .iter()
        .filter(|s| s.exam == exam && s.skill.as_str() == skill)
        .map(|s| s.code)
        .collect()
}

fn activity_vi(activity: &str) -> &'static str {
    match activity {
        "adaptive" => "Luyện adaptive",
        "drill" => "Drill dạng yếu",
        "mixed" => "Luyện hỗn hợp (xen kẽ)",
        "mock_mini" => "Thi thử mini có giờ",
        "mock_full" => "Thi thử full có giờ",
        "diagnostic" => "Chẩn đoán đầu vào",
        "writing_task" => "Bài Viết",
        "speaking_task" => "Bài Nói",
        "flashcards" => "Ôn thẻ từ (lặp lại ngắt quãng)",
        "grammar" => "Game ngữ pháp",
        "youtube" => "Nghe qua YouTube",
        "extensive" => "Đọc/nghe mở rộng",
        "error_review" => "Ôn sổ lỗi sai",
        "new_words" => "Học từ mới",
        "tones" => "Luyện thanh điệu",
        "pairs" => "Nghe phân biệt cặp âm",
        "kana" => "Luyện kana và âm đặc biệt",
        "hangul" => "Luyện Hangul và âm căng/bật hơi",
        "pron" => "Luyện phát âm (받침, nối âm)",
        "dictation" => "Chép chính tả + shadowing câu nghe sai",
        "revision" => "Viết lại bản đã sửa",
        "handwriting" => "Luyện viết tay chữ Hán",
        _ => "Buổi học",
    }
}

fn action(exam: Exam, skill: &str, activity: &str, section: Option<&str>, extra: &Value) -> Value {
    let e = exam.as_str();
    match activity {
        "adaptive" | "drill" => {
            json!({"page":"practice","params":{"exam":e,"skill":skill,"section":section,"mode":activity}})
        }
        "mixed" => {
            json!({"page":"practice","params":{"exam":e,"skill":skill,"section":"mixed","mode":"mixed"}})
        }
        "mock_mini" => json!({"page":"tests","params":{"exam":e,"skill":skill,"mode":"mini"}}),
        "mock_full" => json!({"page":"tests","params":{"exam":e,"skill":"general","mode":"full"}}),
        "diagnostic" => {
            json!({"page":"tests","params":{"exam":e,"skill":"general","mode":"diagnostic"}})
        }
        "writing_task" | "speaking_task" => {
            let mut a = json!({"page":skill,"params":{"exam":e,"section":section,
            "diagnostic":extra["diagnostic"].as_bool().unwrap_or(false),"timed":extra["timed"].as_bool().unwrap_or(false)}});
            if extra["fluency"].as_bool() == Some(true) {
                a["params"]["fluency"] = json!(true);
                a["params"]["rounds_sec"] = extra["rounds_sec"].clone();
            }
            a
        }
        "revision" => json!({"page":"writing","params":{"exam":e,"revision":true}}),
        "dictation" => {
            json!({"page":"errors","params":{"exam":e,"skill":"listening","dictation":true}})
        }
        "handwriting" => json!({"page":"courses","params":{"mode":"learn",
            "course_id":crate::courses::HANDWRITING_COURSE,"new_chars":extra["new_chars"]}}),
        "kana" => json!({"page":"kana","params":{"gate":extra["gate"].as_bool().unwrap_or(false)}}),
        "hangul" => {
            json!({"page":"hangul","params":{"gate":extra["gate"].as_bool().unwrap_or(false),
            "tab":"drill","mode":extra["mode"].as_str().unwrap_or("read"),"focus":extra["focus"].as_str().unwrap_or("mixed")}})
        }
        "pron" => {
            json!({"page":"hangul","params":{"tab":"drill","mode":"batchim","focus":"batchim"}})
        }
        "flashcards" => json!({"page":"courses","params":{}}),
        "new_words" => {
            let mut a =
                json!({"page":"courses","params":{"mode":"learn","new_words":extra["new_words"]}});
            if !extra["new_kanji"].is_null() {
                a["params"]["new_kanji"] = extra["new_kanji"].clone();
            }
            if !extra["course_ids"].is_null() {
                a["params"]["course_ids"] = extra["course_ids"].clone();
            }
            a
        }
        "tones" => json!({"page":"courses","params":{"mode":"tones"}}),
        "pairs" => json!({"page":"sounds","params":{}}),
        "grammar" => json!({"page":"grammar","params":{}}),
        "youtube" => json!({"page":"youtube","params":{}}),
        "extensive" => json!({"page":"study","params":{"exam":e,"skill":skill}}),
        _ => json!({"page":"errors","params":{}}),
    }
}

pub(crate) struct Plan {
    pub exam: Exam,
    pub target: f64,
    pub start: NaiveDate,
    pub exam_date: NaiveDate,
    pub days: [u32; 7],
    pub rest: HashSet<NaiveDate>,
    pub phases: Vec<Phase>,
    pub weights: BTreeMap<String, f64>,
    pub diagnostic_done: bool,
    pub sections: HashMap<String, String>,
    /// Optional practice outside the score: TOEIC Speaking/Writing, HSKK speaking (HSK ≥ 3).
    pub sw: bool,
    /// New words a day until the target's word list is covered, capped by review load.
    pub new_per_day: u32,
    /// HSK/JLPT/TOPIK: days from `start` given to the script gate (tones/kana/Hangul); 0 once passed.
    pub script_days: u32,
    pub gate_passed: bool,
    /// Gate passed but the upkeep sounds are still weak: JLPT special kana under
    /// `KANA_MAINT_MIN_SPECIAL_ACC`, TOPIK tense/aspirated under `HANGUL_MAINT_MIN_LARYNGEAL_ACC`.
    pub script_weak: bool,
    /// HSK2–3 with handwriting on: new handwritten characters a day.
    pub write_per_day: u32,
    /// JLPT: new kanji a day (attached to new words in courses).
    pub kanji_per_day: u32,
    /// HSK: a full paper of the target level can be assembled from the library.
    pub mock_ok: bool,
    /// JLPT: Japanese grammar game content exists.
    pub grammar_ok: bool,
}

/// Share of an average Listening/Reading weight given to each of Speaking and Writing in a TOEIC S&W plan.
const SW_WEIGHT_RATIO: f64 = 0.4;

fn cap_of(
    days: &[u32; 7],
    rest: &HashSet<NaiveDate>,
    start: NaiveDate,
    exam_date: NaiveDate,
    d: NaiveDate,
) -> u32 {
    if d < start || d >= exam_date || rest.contains(&d) {
        0
    } else {
        days[d.weekday().num_days_from_monday() as usize]
    }
}

impl Plan {
    fn cap(&self, d: NaiveDate) -> u32 {
        cap_of(&self.days, &self.rest, self.start, self.exam_date, d)
    }
}

#[derive(Clone, Debug)]
pub(crate) struct Gen {
    pub week: usize,
    pub day: NaiveDate,
    pub skill: &'static str,
    pub activity: &'static str,
    pub minutes: u32,
    pub priority: u8,
    pub title: String,
    pub payload: Value,
}

/// Smooth weighted round robin: proportional to weights and naturally interleaved.
struct Wrr(Vec<(&'static str, f64, f64)>);

impl Wrr {
    fn next(&mut self) -> &'static str {
        let total: f64 = self.0.iter().map(|x| x.1).sum();
        for x in &mut self.0 {
            x.2 += x.1;
        }
        let best = (0..self.0.len()).fold(0, |b, i| if self.0[i].2 > self.0[b].2 { i } else { b });
        self.0[best].2 -= total;
        self.0[best].0
    }
}

#[allow(clippy::too_many_arguments)]
fn make(
    plan: &Plan,
    week: usize,
    day: NaiveDate,
    phase: Phase,
    skill: &'static str,
    activity: &'static str,
    minutes: u32,
    priority: u8,
    section: Option<&str>,
    extra: Value,
) -> Gen {
    let section_vi = section
        .and_then(|code| reports::section_of(plan.exam, code))
        .map(|s| s.name_vi);
    let title = match section_vi {
        Some(name)
            if matches!(
                activity,
                "drill" | "adaptive" | "writing_task" | "speaking_task"
            ) =>
        {
            format!("{} · {} · {}", skill_vi(skill), activity_vi(activity), name)
        }
        _ => match (extra["new_words"].as_u64(), extra["new_chars"].as_u64()) {
            (Some(n), _) => format!("{} · {} ({n} từ)", skill_vi(skill), activity_vi(activity)),
            (None, Some(n)) => format!("{} · {} ({n} chữ)", skill_vi(skill), activity_vi(activity)),
            _ => format!("{} · {}", skill_vi(skill), activity_vi(activity)),
        },
    };
    let mut payload = json!({"action":action(plan.exam, skill, activity, section, &extra),"phase":phase.key(),"section":section});
    if let (Some(o), Some(e)) = (payload.as_object_mut(), extra.as_object()) {
        for (k, v) in e {
            o.insert(k.clone(), v.clone());
        }
    }
    Gen {
        week,
        day,
        skill,
        activity,
        minutes,
        priority,
        title,
        payload,
    }
}

/// HSK level 1..9, JLPT N 1..5 (5 = N5), TOPIK 급 1..6; 0 for English.
pub(crate) fn exam_level(exam: Exam, target: f64) -> u8 {
    crate::levels::level(exam, target)
}

/// `n` of the days, spread over the week; `shift` moves the spread for a second drill.
fn spread(days: &[NaiveDate], n: usize, shift: usize) -> Vec<NaiveDate> {
    let len = days.len();
    let n = n.min(len);
    (0..n)
        .map(|i| days[(i * len / n.max(1) + shift) % len.max(1)])
        .collect()
}

/// Section for a practice session: the paper's forms of the level (HSK writing/speaking, JLPT
/// reading turns), else the weakest section, else the first of the skill.
fn pick_section(plan: &Plan, level: u8, skill: &str, n: usize, production: bool) -> Option<String> {
    if skill == "vocabulary" {
        return None;
    }
    let level_sections: &[&str] = match plan.exam {
        Exam::Hsk => hsk_sections(level, skill),
        Exam::Jlpt if skill == "reading" => {
            method::jlpt_sections(level, method::jlpt_language_turn(level, n))
        }
        Exam::Topik => topik_sections(level, skill),
        Exam::Jlpt | Exam::Toeic | Exam::Ielts => &[],
    };
    if !level_sections.is_empty() {
        plan.sections
            .get(skill)
            .filter(|s| !production && level_sections.contains(&s.as_str()))
            .cloned()
            .or_else(|| Some(level_sections[n % level_sections.len()].to_string()))
    } else if production {
        let list = sections(plan.exam, skill);
        list.get(n % list.len().max(1)).map(|s| s.to_string())
    } else {
        plan.sections
            .get(skill)
            .cloned()
            .or_else(|| sections(plan.exam, skill).first().map(|s| s.to_string()))
    }
}

/// Sessions for every available day from `from` on. Priority: 3 test, 2 main skill, 1 support.
pub(crate) fn generate(plan: &Plan, from: NaiveDate, skip_mock_weeks: &HashSet<usize>) -> Vec<Gen> {
    let skills = main_skills(plan.exam, plan.target);
    let hsk = plan.exam == Exam::Hsk;
    let english = matches!(plan.exam, Exam::Toeic | Exam::Ielts);
    // HSK and JLPT mocks need a full paper of the target level in the library.
    let no_mock = match plan.exam {
        Exam::Hsk => !plan.mock_ok,
        Exam::Jlpt | Exam::Topik => !plan.mock_ok,
        Exam::Toeic | Exam::Ielts => false,
    };
    let level = exam_level(plan.exam, plan.target);
    let mix = method::day_mix(plan.exam, level);
    let gate = method::gate(plan.exam).filter(|_| plan.script_days > 0);
    let gate_end = plan.start + Duration::days(i64::from(plan.script_days));
    let in_gate = |d: NaiveDate| gate.is_some() && d < gate_end;
    let script_week = method::script_per_week(plan.exam, level, plan.gate_passed, plan.script_weak);
    // New words ride on the vocabulary main session where words are a main skill (HSK1–3,
    // JLPT N5–N4), on the daily word block otherwise.
    let vocab_main = skills.contains(&"vocabulary");
    // Daily quotas pile up over rest days so the next study day catches up.
    let mut last_new: Option<NaiveDate> = None;
    let mut new_words = |d: NaiveDate, gate_day: bool| -> Option<Value> {
        if plan.new_per_day == 0 && plan.kanji_per_day == 0 {
            return None;
        }
        let since = last_new.unwrap_or(from.max(plan.start) - Duration::days(1));
        last_new = Some(d);
        let days = u32::try_from((d - since).num_days().max(1)).unwrap_or(1);
        let per_day = if gate_day {
            plan.new_per_day.min(method::GATE_NEW_WORDS)
        } else {
            plan.new_per_day
        };
        let mut extra = json!({"new_words": per_day.saturating_mul(days)});
        if plan.kanji_per_day > 0 {
            extra["new_kanji"] = json!(plan.kanji_per_day.saturating_mul(days));
        }
        // The quota counts these courses, so the session must open them, not library order.
        let courses = method::recommended_courses(plan.exam, plan.target);
        if !courses.is_empty() {
            extra["course_ids"] = json!(courses);
        }
        Some(extra)
    };
    let mut last_chars: Option<NaiveDate> = None;
    let mut new_chars = |d: NaiveDate| -> u32 {
        let since = last_chars.unwrap_or(from.max(plan.start) - Duration::days(1));
        last_chars = Some(d);
        let days = u32::try_from((d - since).num_days().max(1)).unwrap_or(1);
        plan.write_per_day.saturating_mul(days)
    };
    let mut wrr = Wrr(skills
        .iter()
        .map(|s| {
            (
                *s,
                plan.weights.get(*s).copied().unwrap_or(1.0).max(0.1),
                0.0,
            )
        })
        .collect());
    if plan.sw && speaking_opt_in(plan.exam, plan.target) {
        let mean = wrr.0.iter().map(|x| x.1).sum::<f64>() / wrr.0.len().max(1) as f64;
        let w = (mean * SW_WEIGHT_RATIO).max(0.2);
        if plan.exam == Exam::Toeic {
            wrr.0.push(("writing", w, 0.0));
        }
        wrr.0.push(("speaking", w, 0.0));
    }
    let mut counters: HashMap<&'static str, usize> = HashMap::new();
    let (mut study_n, mut gate_n, mut follow_n) = (0usize, 0usize, 0usize);
    let mut revision_due: Option<NaiveDate> = None;
    let weeks = plan.phases.len();
    let last = plan.exam_date - Duration::days(1);
    let skill_weeks: Vec<usize> = (0..weeks)
        .filter(|w| plan.phases[*w] == Phase::Skills)
        .collect();
    let skills_mid = skill_weeks
        .first()
        .map(|f| f + skill_weeks.len() / 2)
        .unwrap_or(usize::MAX);
    // Each diagnostic part needs a day long enough to sit it (30/40/15 minutes).
    let mut diag_days: Vec<NaiveDate> = Vec::new();
    if !plan.diagnostic_done && weeks >= 2 {
        let needs: &[u32] = match plan.exam {
            Exam::Toeic | Exam::Hsk | Exam::Jlpt | Exam::Topik => &[30],
            Exam::Ielts => &[30, 40, 15],
        };
        let mut candidates = days(plan.start, last).filter(|d| plan.cap(*d) > 0);
        for need in needs {
            if let Some(d) = candidates.find(|d| plan.cap(*d) * OVERLOAD_PCT / 100 >= *need) {
                diag_days.push(d);
            }
        }
    }
    let mut out = Vec::new();
    for (w, phase) in plan.phases.iter().copied().enumerate() {
        let week_start = plan.start + Duration::days(7 * w as i64);
        let week_end = (week_start + Duration::days(6)).min(last);
        let is_last = w + 1 == weeks;
        let study: Vec<NaiveDate> = days(week_start, week_end)
            .filter(|d| plan.cap(*d) > 0)
            .collect();
        // Timed practice sits a mock every week: mini, with a full one every other week (§2.4).
        let wants_mock = !no_mock
            && (is_last || phase == Phase::Timed || (phase == Phase::Skills && w % 2 == 1));
        let mini_week = phase == Phase::Timed && !is_last && w % 2 == 0;
        let mock_day = if wants_mock && !skip_mock_weeks.contains(&w) {
            study
                .iter()
                .copied()
                // No mock while the script gate is still open: beginners first learn the sounds.
                .filter(|d| {
                    (plan.exam_date - *d).num_days() >= 3 && !diag_days.contains(d) && !in_gate(*d)
                })
                .max_by_key(|d| (plan.cap(*d), Reverse(*d)))
        } else {
            None
        };
        // Weekly drills go to ordinary study days, spread over the week.
        let regular: Vec<NaiveDate> = study
            .iter()
            .copied()
            .filter(|d| {
                !in_gate(*d)
                    && !diag_days.contains(d)
                    && Some(*d) != mock_day
                    && (plan.exam_date - *d).num_days() > 2
            })
            .collect();
        let script_on = spread(&regular, script_week, 0);
        let dictation_on =
            if english && matches!(phase, Phase::Starter | Phase::Foundation | Phase::Skills) {
                spread(&regular, method::dictation_per_week(regular.len()), 1)
            } else {
                vec![]
            };
        let pairs_on = match phase {
            _ if !english => vec![],
            Phase::Starter | Phase::Foundation => {
                spread(&regular, method::pairs_per_week(true, regular.len()), 2)
            }
            Phase::Skills => spread(&regular, method::pairs_per_week(false, regular.len()), 2),
            _ => vec![],
        };
        let mut fluency_week = false;
        for d in study {
            if d < from {
                continue;
            }
            let cap = plan.cap(d);
            let mut add = |skill: &'static str,
                           activity: &'static str,
                           minutes: u32,
                           priority: u8,
                           section: Option<&str>,
                           extra: Value| {
                if minutes >= 5 {
                    out.push(make(
                        plan, w, d, phase, skill, activity, minutes, priority, section, extra,
                    ));
                }
            };
            if (plan.exam_date - d).num_days() <= 2 {
                let budget = round5(f64::from(cap) / 2.0).max(10);
                if budget >= 20 {
                    let half = round5(f64::from(budget) / 2.0);
                    add("vocabulary", "flashcards", half, 1, None, json!({}));
                    add("general", "error_review", budget - half, 2, None, json!({}));
                } else {
                    add("vocabulary", "flashcards", budget, 1, None, json!({}));
                }
                continue;
            }
            let special = if let Some(i) = diag_days.iter().position(|x| *x == d) {
                let (skill, activity, minutes, section) = match i {
                    0 => ("general", "diagnostic", 30, None),
                    1 => ("writing", "writing_task", 40, Some("task2")),
                    _ => ("speaking", "speaking_task", 15, Some("part1")),
                };
                add(
                    skill,
                    activity,
                    minutes,
                    3,
                    section,
                    json!({"diagnostic":true}),
                );
                Some(minutes)
            } else if let Some((activity, minutes)) = mock_day
                .filter(|m| *m == d)
                .map(|_| match plan.exam {
                    Exam::Toeic => 120,
                    Exam::Ielts => 100,
                    Exam::Hsk => {
                        let paper = crate::zh::blueprint::paper(level);
                        paper.listening_min + paper.reading_min + paper.writing_min
                    }
                    // 言語知識・読解 + 聴解 blocks of the level (JAPANESE_PLAN.md §2.6).
                    Exam::Jlpt => match level {
                        5 => 90,
                        4 => 115,
                        3 => 140,
                        2 => 155,
                        _ => 165,
                    },
                    // TOPIK I 듣기 + 읽기 40 + 60; the II mock sits 듣기 + 읽기 60 + 70 until 쓰기
                    // (50) can be graded (§2.6, K5).
                    Exam::Topik if level <= 2 => 100,
                    Exam::Topik => 130,
                })
                .and_then(|full| {
                    let limit = cap * OVERLOAD_PCT / 100;
                    if limit >= full && !mini_week {
                        Some(("mock_full", full))
                    } else {
                        (limit >= 40).then_some(("mock_mini", 40))
                    }
                })
            {
                add("general", activity, minutes, 3, None, json!({"timed":true}));
                Some(minutes)
            } else {
                None
            };
            if let Some(m) = special {
                let rem = cap.saturating_sub(m);
                if rem >= 10 {
                    add("vocabulary", "flashcards", rem.min(20), 1, None, json!({}));
                }
                continue;
            }
            study_n += 1;
            // Script gate (tones/kana) days: the drill every day, long every other day, then
            // words and slow listening (CHINESE_PLAN.md §10.2, JAPANESE_PLAN.md §10.2).
            if let Some(g) = gate.filter(|_| in_gate(d)) {
                gate_n += 1;
                let drill = if cap < 30 {
                    round5(f64::from(cap) / 2.0).max(5)
                } else if gate_n % 2 == 1 {
                    round5(f64::from(cap) * g.drill_share)
                } else {
                    10
                };
                let words = if cap < 30 {
                    cap.saturating_sub(drill)
                } else {
                    round5(f64::from(cap) * g.word_share)
                };
                let mut listen = cap.saturating_sub(drill + words);
                let words = if listen < 10 {
                    std::mem::take(&mut listen) + words
                } else {
                    words
                };
                add(
                    "vocabulary",
                    g.activity,
                    drill,
                    2,
                    None,
                    json!({"gate":true}),
                );
                match new_words(d, true) {
                    Some(extra) => add("vocabulary", "new_words", words, 1, None, extra),
                    None => add("vocabulary", "flashcards", words, 1, None, json!({})),
                }
                if listen > 0 {
                    let n = *counters.entry("listening").or_default();
                    let section = pick_section(plan, level, "listening", n, false);
                    add(
                        "listening",
                        "adaptive",
                        listen,
                        2,
                        section.as_deref(),
                        json!({"timed":false}),
                    );
                }
                continue;
            }
            // Short days keep a daily 5-minute word block so new words never stop (E1).
            let (vocab, mut main_m, mut follow_m) = if cap < 30 {
                (5, cap.saturating_sub(5), 0)
            } else {
                let vocab = round5(f64::from(cap) * mix.vocab).clamp(mix.vocab_min, mix.vocab_max);
                let rest = cap - vocab;
                // From 30 minutes left a follow-up fits, so 45-minute days get error review too.
                let (m, f) = if rest >= 30 {
                    let m = round5(f64::from(rest) * mix.main);
                    (m, rest - m)
                } else {
                    (rest, 0)
                };
                if f < 10 {
                    (vocab, m + f, 0)
                } else {
                    (vocab, m, f)
                }
            };
            let skill = wrr.next();
            let n = {
                let k = counters.entry(skill).or_default();
                *k += 1;
                *k - 1
            };
            // HSK1–3 writing is objective items, practised like listening and reading.
            let production = matches!(skill, "writing" | "speaking")
                && !(hsk && skill == "writing" && level <= 3);
            let new_n = (skill == "vocabulary")
                .then(|| new_words(d, false))
                .flatten();
            let activity: &'static str = if skill == "vocabulary" {
                if new_n.is_some() {
                    "new_words"
                } else {
                    "flashcards"
                }
            } else if production {
                if skill == "writing" {
                    "writing_task"
                } else {
                    "speaking_task"
                }
            } else {
                match phase {
                    Phase::Diagnostic | Phase::Starter | Phase::Foundation => "adaptive",
                    Phase::Skills if w >= skills_mid && n % 3 == 2 => "mixed",
                    Phase::Skills if n % 2 == 0 => "drill",
                    Phase::Skills => "adaptive",
                    Phase::Timed if n % 2 == 0 && main_m >= 20 && !no_mock => "mock_mini",
                    Phase::Timed | Phase::Taper => "mixed",
                }
            };
            if activity == "mock_mini" {
                follow_m += main_m - 20;
                main_m = 20;
            }
            let section = pick_section(plan, level, skill, n, production);
            let timed = production && matches!(phase, Phase::Timed | Phase::Taper);
            // Short support drills take their minutes from the main session, then the follow-up.
            let mut extras: Vec<(&'static str, &'static str, u32, Value)> = Vec::new();
            let fit = |m: u32, main_m: &mut u32, follow_m: &mut u32| -> bool {
                if *main_m >= m + 10 {
                    *main_m -= m;
                    true
                } else if *follow_m >= m {
                    *follow_m -= m;
                    if *follow_m < 5 {
                        *main_m += std::mem::take(follow_m);
                    }
                    true
                } else {
                    false
                }
            };
            if revision_due.is_some_and(|due| d <= due) && fit(15, &mut main_m, &mut follow_m) {
                extras.push(("writing", "revision", 15, json!({})));
                revision_due = None;
            } else if revision_due.is_some_and(|due| d > due) {
                revision_due = None;
            }
            if let Some(g) = method::gate(plan.exam).filter(|_| script_on.contains(&d)) {
                let m = method::script_minutes(plan.exam);
                if fit(m, &mut main_m, &mut follow_m) {
                    // Korean upkeep is the tense/aspirated triplets (KOREAN_PLAN.md §8.1 #2).
                    let extra = if plan.exam == Exam::Topik {
                        json!({"mode":"triplet","focus":"laryngeal"})
                    } else {
                        json!({})
                    };
                    extras.push(("vocabulary", g.activity, m, extra));
                }
            }
            if dictation_on.contains(&d) {
                let m = if cap >= 60 { 15 } else { 10 };
                if fit(m, &mut main_m, &mut follow_m) {
                    extras.push(("listening", "dictation", m, json!({})));
                }
            }
            if pairs_on.contains(&d) && fit(5, &mut main_m, &mut follow_m) {
                extras.push(("listening", "pairs", 5, json!({})));
            }
            if plan.write_per_day > 0 {
                let m = if cap >= 45 { 10 } else { 5 };
                if fit(m, &mut main_m, &mut follow_m) {
                    extras.push((
                        "writing",
                        "handwriting",
                        m,
                        json!({"new_chars": new_chars(d)}),
                    ));
                }
            }
            if vocab > 0 {
                match (!vocab_main).then(|| new_words(d, false)).flatten() {
                    Some(extra) => add("vocabulary", "new_words", vocab, 1, None, extra),
                    None => add("vocabulary", "flashcards", vocab, 1, None, json!({})),
                }
            }
            let mut extra = new_n.unwrap_or_else(|| json!({}));
            extra["timed"] = json!(timed);
            // One speaking task a week is a 4/3/2 fluency round. TOEIC keeps it to the opinion task:
            // the others are read aloud or answered in 15-30 s.
            let rounds = match (plan.exam, section.as_deref()) {
                (Exam::Ielts, _) => Some([120, 90, 60]),
                (Exam::Toeic, Some("s_opinion")) => Some([90, 60, 45]),
                _ => None,
            };
            if let Some(rounds) = rounds.filter(|_| activity == "speaking_task" && !fluency_week) {
                fluency_week = true;
                extra["fluency"] = json!(true);
                extra["rounds_sec"] = json!(rounds);
            }
            add(skill, activity, main_m, 2, section.as_deref(), extra);
            // A one-sentence picture answer is corrected on the spot; longer texts are rewritten later.
            if matches!(plan.exam, Exam::Ielts | Exam::Toeic)
                && activity == "writing_task"
                && section.as_deref() != Some("w_picture")
            {
                revision_due = Some(d + Duration::days(2));
            }
            for (skill, activity, minutes, extra) in extras {
                add(skill, activity, minutes, 1, None, extra);
            }
            if follow_m > 0 {
                // YouTube and extensive reading are English-first; JLPT turns through grammar
                // (when content exists), dictation, extensive and errors; HSK alternates its
                // grammar hub with error review.
                let follow = if plan.exam == Exam::Jlpt {
                    follow_n += 1;
                    method::jlpt_follow(follow_n - 1, plan.grammar_ok)
                } else if plan.exam == Exam::Topik {
                    follow_n += 1;
                    method::topik_follow(follow_n - 1, plan.grammar_ok)
                } else if hsk {
                    follow_n += 1;
                    if plan.grammar_ok && follow_n.is_multiple_of(2) {
                        "grammar"
                    } else {
                        "error_review"
                    }
                } else {
                    match phase {
                        Phase::Diagnostic | Phase::Starter | Phase::Foundation => {
                            if study_n.is_multiple_of(2) {
                                "grammar"
                            } else if cap < 60 {
                                // One follow-up slot on short days: alternate grammar and mistakes.
                                "error_review"
                            } else {
                                match skill {
                                    "reading" => "extensive",
                                    "writing" => "grammar",
                                    _ => "youtube",
                                }
                            }
                        }
                        Phase::Skills if production => "grammar",
                        _ => "error_review",
                    }
                };
                let follow_skill = match follow {
                    "grammar" => "grammar",
                    "youtube" | "dictation" => "listening",
                    "extensive" => "reading",
                    "pron" => "vocabulary",
                    _ => skill,
                };
                add(follow_skill, follow, follow_m, 1, None, json!({}));
            }
        }
    }
    out
}

/// Measurable weekly goals derived from the week's sessions.
pub(crate) fn goals_for<'a>(
    exam: Exam,
    target: f64,
    phase: Phase,
    rows: impl IntoIterator<Item = (&'a str, &'a str, u32)>,
) -> Vec<Value> {
    let mut counts: BTreeMap<(u8, &'static str, String), i64> = BTreeMap::new();
    let (mut minutes, mut card_minutes) = (0u32, 0u32);
    for (skill, activity, m) in rows {
        minutes += m;
        let (order, kind, skill) = match activity {
            "adaptive" | "drill" | "mixed" => (0, "practice", skill),
            "mock_mini" => (1, "mock_mini", skill),
            "mock_full" => (2, "mock_full", "general"),
            "diagnostic" => (3, "diagnostic", "general"),
            "writing_task" | "speaking_task" => (4, "production", skill),
            "flashcards" => {
                card_minutes += m;
                continue;
            }
            "grammar" => (6, "grammar", "grammar"),
            "error_review" => (7, "errors", "general"),
            "youtube" => (8, "youtube", "listening"),
            "extensive" => (9, "extensive", "reading"),
            "tones" => (10, "tones", "vocabulary"),
            "pairs" => (15, "pairs", "listening"),
            "dictation" => (11, "dictation", "listening"),
            "revision" => (12, "revision", "writing"),
            "kana" => (13, "kana", "vocabulary"),
            "hangul" | "pron" => (14, "hangul", "vocabulary"),
            // New words, kanji and handwritten characters count items, not sessions (see
            // refresh_goals).
            _ => continue,
        };
        *counts.entry((order, kind, skill.to_string())).or_default() += 1;
    }
    let accuracy = if matches!(phase, Phase::Timed | Phase::Taper) {
        75
    } else {
        70
    };
    let band = (exam == Exam::Ielts).then(|| {
        let minus = match phase {
            Phase::Diagnostic | Phase::Starter | Phase::Foundation => 1.5,
            Phase::Skills => 1.0,
            _ => 0.5,
        };
        // Targets below 4.0 exist since LEVELS_PLAN.md L0A; a weekly band never exceeds them.
        (((target - minus) * 2.0).floor() / 2.0)
            .max(4.0)
            .min(target)
    });
    let both = "Nghe + Đọc";
    let mut goals: Vec<Value> = counts
        .into_iter()
        .map(|((_, kind, skill), n)| {
            let sv = if skill == "general" { both } else { skill_vi(&skill) };
            match kind {
                "practice" => json!({"kind":"practice","skill":skill,"count":n,"min_accuracy":accuracy,
                    "label_vi":format!("{n} bài luyện {sv} đạt ≥ {accuracy}%")}),
                "mock_mini" => json!({"kind":"mock","mode":"mini","skill":skill,"count":n,"label_vi":format!("{n} đề mini {sv} có giờ")}),
                "mock_full" => json!({"kind":"mock","mode":"full","skill":"general","count":n,"label_vi":format!("{n} đề full {both} có giờ")}),
                "diagnostic" => json!({"kind":"diagnostic","skill":"general","count":n,"label_vi":"Hoàn thành bài chẩn đoán Nghe + Đọc"}),
                "production" => json!({"kind":"production","skill":skill,"count":n,"min_band":band,
                    "label_vi":match band {Some(b) => format!("{n} bài {sv} đạt band tham khảo ≥ {b}"), None if exam == Exam::Toeic => format!("{n} bài {sv} (luyện S&W riêng, không tính vào điểm L&R)"), None if exam == Exam::Hsk && skill == "speaking" => format!("{n} bài {sv} HSKK (thi riêng, không tính vào điểm HSK)"), None => format!("{n} bài {sv}")}}),
                "grammar" => json!({"kind":"grammar","skill":"grammar","count":n,"label_vi":format!("{n} lượt game ngữ pháp (≥ 5 câu/lượt)")}),
                "errors" => json!({"kind":"errors","skill":"general","count":n * 5,"label_vi":format!("Ôn lại {} câu trong sổ lỗi sai", n * 5)}),
                "youtube" => json!({"kind":"youtube","skill":"listening","count":n,"label_vi":format!("{n} ngày luyện nghe YouTube")}),
                "tones" => json!({"kind":"tones","skill":"vocabulary","count":n,"label_vi":format!("{n} ngày luyện thanh điệu (≥ 10 câu/ngày)")}),
                "pairs" => json!({"kind":"pairs","skill":"listening","count":n,"label_vi":format!("{n} ngày nghe phân biệt cặp âm (≥ 10 câu/ngày)")}),
                "dictation" => json!({"kind":"dictation","skill":"listening","count":n,"label_vi":format!("{n} ngày chép chính tả + shadowing câu nghe sai")}),
                "revision" => json!({"kind":"revision","skill":"writing","count":n,"label_vi":format!("{n} bài Viết lại sau khi sửa")}),
                "kana" => json!({"kind":"kana","skill":"vocabulary","count":n,"label_vi":format!("{n} ngày luyện kana (≥ 10 lượt/ngày)")}),
                "hangul" => json!({"kind":"hangul","skill":"vocabulary","count":n,"label_vi":format!("{n} ngày luyện Hangul/phát âm (≥ 10 lượt/ngày)")}),
                _ => json!({"kind":"extensive","skill":"reading","count":n,"label_vi":format!("{n} bài đọc/nghe mở rộng")}),
            }
        })
        .collect();
    if card_minutes > 0 {
        let n = ((f64::from(card_minutes) * CARDS_PER_MINUTE / 10.0).round() * 10.0) as i64;
        goals.push(json!({"kind":"reviews","skill":"vocabulary","count":n,"label_vi":format!("Ôn {n} thẻ từ vựng")}));
    }
    if minutes > 0 {
        goals.push(json!({"kind":"minutes","skill":"general","count":minutes,"label_vi":format!("Học đủ {minutes} phút trong tuần")}));
    }
    for g in &mut goals {
        g["id"] = json!(format!(
            "{}:{}:{}",
            g["kind"].as_str().unwrap_or(""),
            g["mode"].as_str().unwrap_or(""),
            g["skill"].as_str().unwrap_or("")
        ));
    }
    goals
}

/// Words whose first review in the language falls in [?2, ?3): words learned in that range.
/// Kanji (`jak:`) and handwriting (`zhw:`) cards are counted on their own.
const NEW_WORDS_SQL: &str = "SELECT COUNT(*) FROM (SELECT MIN(reviewed_at) f FROM course_reviews WHERE user_id=?1 AND lang=?4 AND word_id NOT LIKE 'jak:%' AND word_id NOT LIKE 'zhw:%' GROUP BY word_id) WHERE f>=?2 AND f<?3";
/// Cards of one id prefix (?4, e.g. `jak:%`) first reviewed in [?2, ?3).
const NEW_PREFIX_SQL: &str = "SELECT COUNT(*) FROM (SELECT MIN(reviewed_at) f FROM course_reviews WHERE user_id=?1 AND word_id LIKE ?4 GROUP BY word_id) WHERE f>=?2 AND f<?3";

fn count(c: &Connection, sql: &str, p: impl rusqlite::Params) -> rusqlite::Result<i64> {
    c.prepare_cached(sql)?.query_row(p, |r| r.get(0))
}

fn goal_progress(
    c: &Connection,
    u: i64,
    exam: Exam,
    goal: &Value,
    from: NaiveDate,
    to: NaiveDate,
) -> rusqlite::Result<i64> {
    let end = to + Duration::days(1);
    let (fu, tu) = (utc_at(from), utc_at(end));
    let (fx, tx) = (unix_at(from), unix_at(end));
    let e = exam.as_str();
    let skill = goal["skill"].as_str().unwrap_or("general");
    match goal["kind"].as_str().unwrap_or("") {
        "practice" => count(
            c,
            "SELECT COUNT(*) FROM attempts WHERE user_id=?1 AND kind='practice' AND skill=?2 AND exam IN (?3,?7) AND started_at>=?4 AND started_at<?5 AND finished_at IS NOT NULL AND total>0 AND correct*100.0>=total*?6",
            params![
                u,
                skill,
                e,
                fu,
                tu,
                goal["min_accuracy"].as_f64().unwrap_or(70.0),
                exam.foundation_code()
            ],
        ),
        "mock" | "diagnostic" => {
            let kind = match goal["mode"].as_str() {
                Some("mini") => "mock_mini",
                Some("full") => "mock_full",
                _ => "diagnostic",
            };
            count(
                c,
                "SELECT COUNT(*) FROM attempts WHERE user_id=?1 AND kind=?2 AND exam=?3 AND started_at>=?4 AND started_at<?5 AND finished_at IS NOT NULL AND (?6='general' OR skill=?6 OR skill='general')",
                params![u, kind, e, fu, tu, skill],
            )
        }
        "production" => count(
            c,
            &format!(
                "SELECT COUNT(*) FROM submissions WHERE user_id=?1 AND exam=?2 AND skill=?3 AND created_at>=?4 AND created_at<?5 AND COALESCE({},0)>=?6",
                reports::BAND_SQL
            ),
            params![
                u,
                e,
                skill,
                fu,
                tu,
                goal["min_band"].as_f64().unwrap_or(0.0)
            ],
        ),
        "reviews" => count(
            c,
            "SELECT COUNT(*) FROM course_reviews WHERE user_id=?1 AND reviewed_at>=?2 AND reviewed_at<?3 AND lang=?4",
            params![u, fx, tx, exam.lang()],
        ),
        "grammar" => count(
            c,
            "SELECT COUNT(*) FROM grammar_sessions WHERE user_id=?1 AND started_at>=?2 AND started_at<?3 AND lang=?4 AND json_array_length(state_json,'$.seen')>=5",
            params![u, fx, tx, exam.lang()],
        ),
        // +exam: probe idx_answers_user(user_id,item_id) per mistake (see learning::dashboard).
        "errors" => count(
            c,
            "SELECT COUNT(*) FROM error_log WHERE user_id=?1 AND updated_at>=?2 AND updated_at<?3 AND (stage>0 OR resolved=1) AND EXISTS(SELECT 1 FROM answers a WHERE a.user_id=?1 AND a.item_id=error_log.item_id AND +a.exam IN (?4,?5))",
            params![u, fu, tu, e, exam.foundation_code()],
        ),
        "youtube" => count(
            c,
            "SELECT COUNT(DISTINCT date(created_at,'localtime')) FROM youtube_attempts WHERE user_id=?1 AND created_at>=?2 AND created_at<?3",
            params![u, fu, tu],
        ),
        "extensive" => count(
            c,
            "SELECT (SELECT COUNT(*) FROM study_sessions WHERE user_id=?1 AND finished_at>=?2 AND finished_at<?3)+(SELECT COUNT(*) FROM reading_sessions WHERE user_id=?1 AND finished_at>=?2 AND finished_at<?3)",
            params![u, fu, tu],
        ),
        "minutes" => Ok(reports::day_seconds(c, u, from, to)?.values().sum::<i64>() / 60),
        "new_words" => count(c, NEW_WORDS_SQL, params![u, fx, tx, exam.lang()]),
        "new_kanji" => count(c, NEW_PREFIX_SQL, params![u, fx, tx, "jak:%"]),
        "new_chars" => count(c, NEW_PREFIX_SQL, params![u, fx, tx, "zhw:%"]),
        "dictation" => count(
            c,
            "SELECT COUNT(DISTINCT date(created_at,'localtime')) FROM dictation_logs WHERE user_id=?1 AND created_at>=?2 AND created_at<?3 AND lang=?4",
            params![u, fu, tu, exam.lang()],
        ),
        "revision" => count(
            c,
            "SELECT COUNT(*) FROM submissions WHERE user_id=?1 AND exam=?2 AND parent_id IS NOT NULL AND created_at>=?3 AND created_at<?4",
            params![u, e, fu, tu],
        ),
        "kana" => count(
            c,
            "SELECT COUNT(*) FROM (SELECT date(created_at,'localtime') FROM ja_drill_log WHERE user_id=?1 AND kind='kana' AND created_at>=?2 AND created_at<?3 GROUP BY 1 HAVING COUNT(*)>=10)",
            params![u, fu, tu],
        ),
        "tones" => count(
            c,
            "SELECT COUNT(*) FROM (SELECT date(created_at,'localtime') FROM zh_tone_log WHERE user_id=?1 AND created_at>=?2 AND created_at<?3 GROUP BY 1 HAVING COUNT(*)>=10)",
            params![u, fu, tu],
        ),
        "pairs" => count(
            c,
            "SELECT COUNT(*) FROM (SELECT date(created_at,'localtime') FROM en_pair_log WHERE user_id=?1 AND created_at>=?2 AND created_at<?3 GROUP BY 1 HAVING COUNT(*)>=10)",
            params![u, fu, tu],
        ),
        "hangul" => count(
            c,
            "SELECT COUNT(*) FROM (SELECT date(created_at,'localtime') FROM ko_drill_log WHERE user_id=?1 AND created_at>=?2 AND created_at<?3 GROUP BY 1 HAVING COUNT(*)>=10)",
            params![u, fu, tu],
        ),
        _ => Ok(0),
    }
}

fn with_progress(
    c: &Connection,
    u: i64,
    exam: Exam,
    goals: &Value,
    from: NaiveDate,
    to: NaiveDate,
) -> rusqlite::Result<Vec<Value>> {
    let mut out = Vec::new();
    for g in goals.as_array().into_iter().flatten() {
        let progress = goal_progress(c, u, exam, g, from, to)?;
        let mut g = g.clone();
        g["done"] = json!(progress >= g["count"].as_i64().unwrap_or(0));
        g["progress"] = json!(progress);
        out.push(g);
    }
    Ok(out)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub(crate) struct Availability {
    pub days: [u32; 7],
    pub start_time: String,
    #[serde(default)]
    pub rest_dates: Vec<String>,
    #[serde(default)]
    pub include_speaking_writing: bool,
    /// HSK2–3: handwriting practice; `None` keeps the default (on).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handwriting: Option<bool>,
    /// TOPIK: `pbt` (default) | `ibt`; decides the mock layout and the total's scale.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub topik_format: Option<String>,
}

/// Handwriting is offered for HSK2–3 (the paper asks for written characters from HSK2) and on
/// by default (CHINESE_PLAN.md §10.5).
pub(crate) fn handwriting_level(exam: Exam, target: f64) -> bool {
    exam == Exam::Hsk && (2..=3).contains(&hsk_level(target))
}

/// Handwriting option of the learner's HSK roadmap; on by default for HSK2–3.
pub(crate) fn handwriting_on(c: &Connection, u: i64, level: u8) -> rusqlite::Result<bool> {
    if !(2..=3).contains(&level) {
        return Ok(false);
    }
    let stored: Option<Option<bool>> = c
        .query_row(
            "SELECT json_extract(availability_json,'$.handwriting') FROM roadmaps WHERE user_id=?1 AND exam='hsk'",
            [u],
            |r| r.get(0),
        )
        .optional()?;
    Ok(stored.flatten().unwrap_or(true))
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub(crate) struct Weights {
    pub weights: BTreeMap<String, f64>,
    #[serde(default)]
    pub adjust: BTreeMap<String, f64>,
}

pub(crate) struct Roadmap {
    pub id: i64,
    pub exam: Exam,
    pub start: NaiveDate,
    pub exam_date: NaiveDate,
    pub target: f64,
    pub avail: Availability,
    pub rest: HashSet<NaiveDate>,
    pub weights: Weights,
    pub version: i64,
    pub created_at: String,
    pub updated_at: String,
}

impl Roadmap {
    fn cap(&self, d: NaiveDate) -> u32 {
        cap_of(&self.avail.days, &self.rest, self.start, self.exam_date, d)
    }
    fn week_of(&self, d: NaiveDate) -> i64 {
        (d - self.start).num_days().div_euclid(7)
    }
}

fn day(s: &str) -> Result<NaiveDate, ApiError> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| ApiError::internal("invalid stored date"))
}

const ROADMAP_SQL: &str = "SELECT id,exam,start_date,exam_date,target,availability_json,weights_json,version,created_at,updated_at FROM roadmaps";

fn roadmap_row(
    c: &Connection,
    filter: &str,
    p: impl rusqlite::Params,
) -> Result<Option<Roadmap>, ApiError> {
    type Row = (
        i64,
        String,
        String,
        String,
        f64,
        String,
        String,
        i64,
        String,
        String,
    );
    let row: Option<Row> = c
        .query_row(&format!("{ROADMAP_SQL} WHERE {filter}"), p, |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
                r.get(9)?,
            ))
        })
        .optional()?;
    let Some((id, exam, start, exam_date, target, avail, weights, version, created_at, updated_at)) =
        row
    else {
        return Ok(None);
    };
    let avail: Availability = serde_json::from_str(&avail)?;
    let rest = avail
        .rest_dates
        .iter()
        .filter_map(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .collect();
    Ok(Some(Roadmap {
        id,
        exam: Exam::parse(&exam).ok_or_else(|| ApiError::internal("invalid stored exam"))?,
        start: day(&start)?,
        exam_date: day(&exam_date)?,
        target,
        avail,
        rest,
        weights: serde_json::from_str(&weights)?,
        version,
        created_at,
        updated_at,
    }))
}

pub(crate) fn load(c: &Connection, u: i64, exam: Exam) -> Result<Option<Roadmap>, ApiError> {
    roadmap_row(c, "user_id=?1 AND exam=?2", params![u, exam.as_str()])
}

fn no_roadmap() -> ApiError {
    ApiError(
        StatusCode::NOT_FOUND,
        "Chưa có lộ trình cho kỳ thi hiện tại".into(),
    )
}

fn weak_sections(c: &Connection, u: i64, exam: Exam) -> rusqlite::Result<HashMap<String, String>> {
    let mut st = c.prepare_cached(
        "SELECT section FROM mastery WHERE user_id=?1 AND exam=?2 AND n>=3 GROUP BY section ORDER BY MIN(rating)",
    )?;
    let mut out = HashMap::new();
    for row in st.query_map(params![u, exam.as_str()], |r| r.get::<_, String>(0))? {
        let section = row?;
        if let Some(info) = reports::section_of(exam, &section) {
            out.entry(info.skill.as_str().to_string())
                .or_insert(section);
        }
    }
    Ok(out)
}

/// No diagnostic week when none can be scheduled. HSK: only with a full paper of the target
/// level, and for a target ≥ 3 or a learner with ≥ 100 Chinese cards (diagnosing someone
/// starting from zero tells nothing). JLPT likewise (N4 or
/// above, or ≥ 100 Japanese cards).
fn diagnostic_settled(c: &Connection, lib: &Library, u: i64, p: &Prof) -> rusqlite::Result<bool> {
    if p.diagnostic_done {
        return Ok(true);
    }
    Ok(match p.exam {
        Exam::Toeic | Exam::Ielts => false,
        // No TOPIK paper in the library yet (mocks arrive in K3): the diagnostic waits.
        Exam::Topik => true,
        Exam::Jlpt => {
            let level = p.target.round().clamp(1.0, 5.0) as u8;
            let cards: i64 = c.query_row_cached(
                "SELECT COUNT(*) FROM course_cards WHERE user_id=?1 AND lang='ja'",
                [u],
                |r| r.get(0),
            )?;
            !(crate::tests_api::jlpt_full_ready(lib, level) && (level <= 4 || cards >= 100))
        }
        Exam::Hsk => {
            let level = hsk_level(p.target);
            let cards: i64 = c.query_row_cached(
                "SELECT COUNT(*) FROM course_cards WHERE user_id=?1 AND lang='zh'",
                [u],
                |r| r.get(0),
            )?;
            !(crate::tests_api::hsk_full_ready(lib, level) && (level >= 3 || cards >= 100))
        }
    })
}

/// New-word quota of a roadmap (PLAN.md "Quy tắc chung"): words still missing to the target,
/// what is needed a day to cover them before the exam, and what the daily card time can carry.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Quota {
    pub missing: i64,
    pub needed: u32,
    pub per_day: u32,
    pub cap: u32,
    pub ceiling: u32,
    pub card_minutes: u32,
    pub missing_kanji: i64,
    pub kanji_per_day: u32,
    pub missing_chars: i64,
    pub write_per_day: u32,
}

/// Card minutes on an average study day: the word block, plus the vocabulary share of the
/// main sessions where words are a main skill. Days under 30 minutes have a 5-minute word block.
fn card_minutes(exam: Exam, target: f64, days: &[u32; 7]) -> u32 {
    let study: Vec<u32> = days.iter().copied().filter(|d| *d > 0).collect();
    // Days may run to 720 minutes, but card time (and so the new-word cap) stays at the
    // 240-minute pacing: the extra time goes to practice, review and mocks.
    let avg = (f64::from(study.iter().sum::<u32>()) / study.len().max(1) as f64).min(240.0);
    if avg < 30.0 {
        return 5;
    }
    let mix = method::day_mix(exam, exam_level(exam, target));
    let vocab = round5(avg * mix.vocab).clamp(mix.vocab_min, mix.vocab_max);
    let skills = main_skills(exam, target);
    let main = if skills.contains(&"vocabulary") {
        (avg - f64::from(vocab)) * mix.main / skills.len() as f64
    } else {
        0.0
    };
    vocab + main.round() as u32
}

/// Words of the recommended English courses without a card yet.
fn course_missing(
    c: &Connection,
    lib: &Library,
    u: i64,
    courses: &[&str],
) -> rusqlite::Result<i64> {
    let lessons: HashSet<&str> = lib
        .course_lessons
        .iter()
        .filter(|l| courses.contains(&l.course_id.as_str()))
        .map(|l| l.id.as_str())
        .collect();
    let have: HashSet<String> = c
        .prepare_cached("SELECT word_id FROM course_cards WHERE user_id=?1 AND lang='en'")?
        .query_map([u], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(lib
        .course_words
        .iter()
        .filter(|w| lessons.contains(w.lesson_id.as_str()) && !have.contains(&w.id))
        .count() as i64)
}

/// Handwriting characters up to the level (lists of HSK1–2 and HSK3) without a card yet.
fn handwriting_missing(c: &Connection, lib: &Library, u: i64, level: u8) -> rusqlite::Result<i64> {
    let have: HashSet<String> = c
        .prepare_cached(
            "SELECT word_id FROM course_cards WHERE user_id=?1 AND word_id LIKE 'zhw:%'",
        )?
        .query_map([u], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(lib
        .zh_chars
        .iter()
        .filter(|ch| ch.hsk_write.is_some_and(|w| w <= level))
        .map(|ch| format!("{}{}", crate::courses::HANDWRITING_PREFIX, ch.char))
        .filter(|id| lib.course_word(id).is_some() && !have.contains(id))
        .count() as i64)
}

#[allow(clippy::too_many_arguments)]
fn vocab_quota(
    c: &Connection,
    lib: &Library,
    u: i64,
    exam: Exam,
    target: f64,
    days: &[u32; 7],
    handwriting: bool,
    from: NaiveDate,
    exam_date: NaiveDate,
) -> rusqlite::Result<Quota> {
    let level = exam_level(exam, target);
    let missing = match exam {
        Exam::Hsk => reports::hsk_missing(&reports::hsk_words(c, lib, u)?, target),
        Exam::Jlpt => reports::jlpt_missing(&reports::level_words(c, lib, u, "ja")?, level),
        Exam::Topik => reports::topik_missing(&reports::level_words(c, lib, u, "ko")?, level),
        Exam::Toeic | Exam::Ielts => {
            course_missing(c, lib, u, method::recommended_courses(exam, target))?
        }
    };
    let needed = new_words_per_day(missing, from, exam_date);
    let card_minutes = card_minutes(exam, target, days);
    let cap = method::new_cap(card_minutes);
    let ceiling = method::new_word_ceiling(exam);
    let mut q = Quota {
        missing,
        needed,
        per_day: needed.min(cap).min(ceiling),
        cap,
        ceiling,
        card_minutes,
        ..Quota::default()
    };
    if exam == Exam::Jlpt {
        q.missing_kanji = reports::jlpt_missing(&reports::level_kanji(c, lib, u)?, level);
        q.kanji_per_day =
            new_words_per_day(q.missing_kanji, from, exam_date).min(method::KANJI_CEILING);
    }
    if handwriting {
        q.missing_chars = handwriting_missing(c, lib, u, level)?;
        q.write_per_day =
            new_words_per_day(q.missing_chars, from, exam_date).min(method::WRITE_CEILING);
    }
    Ok(q)
}

/// Script upkeep after the gate: JLPT special kana or TOPIK tense/aspirated accuracy over the
/// gate window is below the maintenance bar.
fn script_weak(c: &Connection, u: i64, exam: Exam, level: u8) -> rusqlite::Result<bool> {
    match exam {
        Exam::Jlpt if level >= 4 => {
            let p = crate::ja::kana_drill::gate_progress(c, u)?;
            Ok(p["metrics"]["special_acc"]
                .as_f64()
                .is_some_and(|a| a < method::KANA_MAINT_MIN_SPECIAL_ACC))
        }
        // Same window and answer kinds as the Hangul gate in ko::drill, triplets only.
        Exam::Topik => {
            let (n, ok): (i64, i64) = c
                .prepare_cached("SELECT COUNT(*),COALESCE(SUM(correct),0) FROM (SELECT correct,focus FROM ko_drill_log WHERE user_id=?1 AND kind IN ('hangul','listen','build','write') ORDER BY created_at DESC,id DESC LIMIT ?2) WHERE focus='laryngeal'")?
                .query_row(params![u, method::HANGUL_GATE.window], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            Ok(n > 0 && (ok as f64) < n as f64 * method::HANGUL_MAINT_MIN_LARYNGEAL_ACC)
        }
        _ => Ok(false),
    }
}

/// Script gate state: (gate days from the roadmap start, passed). Tones for HSK1–3, kana for
/// JLPT N5–N4, Hangul for every TOPIK target (3–6 still start from TOPIK I, KOREAN_PLAN.md §1);
/// other levels are assumed past it.
fn gate_state(c: &Connection, u: i64, exam: Exam, level: u8) -> rusqlite::Result<(u32, bool)> {
    let passed = match exam {
        Exam::Hsk if level <= 3 => crate::zh::tones::gate_passed(c, u)?,
        Exam::Jlpt if level >= 4 => crate::ja::kana_drill::gate_passed(c, u)?,
        Exam::Topik => crate::ko::drill::gate_progress(c, u)?["passed"]
            .as_bool()
            .unwrap_or(false),
        _ => return Ok((0, true)),
    };
    let days = method::gate(exam).map_or(0, |g| g.max_days);
    Ok((if passed { 0 } else { days }, passed))
}

fn plan_of(
    c: &Connection,
    lib: &Library,
    u: i64,
    rm: &Roadmap,
    p: &Prof,
    from: NaiveDate,
) -> Result<Plan, ApiError> {
    let level = exam_level(rm.exam, rm.target);
    let handwriting = handwriting_level(rm.exam, rm.target) && rm.avail.handwriting != Some(false);
    let q = vocab_quota(
        c,
        lib,
        u,
        rm.exam,
        rm.target,
        &rm.avail.days,
        handwriting,
        from,
        rm.exam_date,
    )?;
    let (script_days, gate_passed) = gate_state(c, u, rm.exam, level)?;
    let mut st = c.prepare_cached(
        "SELECT phase FROM roadmap_weeks WHERE roadmap_id=?1 ORDER BY week_index",
    )?;
    let phases = st
        .query_map([rm.id], |r| r.get::<_, String>(0))?
        .map(|p| {
            p.map_err(ApiError::from)
                .and_then(|p| Phase::parse(&p).ok_or_else(|| ApiError::internal("invalid phase")))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Plan {
        exam: rm.exam,
        target: rm.target,
        start: rm.start,
        exam_date: rm.exam_date,
        days: rm.avail.days,
        rest: rm.rest.clone(),
        phases,
        weights: rm.weights.weights.clone(),
        diagnostic_done: diagnostic_settled(c, lib, u, p)?,
        sections: weak_sections(c, u, rm.exam)?,
        sw: rm.avail.include_speaking_writing && speaking_opt_in(rm.exam, rm.target),
        new_per_day: q.per_day,
        script_days,
        gate_passed,
        script_weak: gate_passed && script_weak(c, u, rm.exam, level)?,
        write_per_day: q.write_per_day,
        kanji_per_day: q.kanji_per_day,
        mock_ok: match rm.exam {
            Exam::Hsk => crate::tests_api::hsk_full_ready(lib, level),
            Exam::Jlpt => crate::tests_api::jlpt_full_ready(lib, level),
            Exam::Topik => crate::tests_api::topik_full_ready(lib, level),
            Exam::Toeic | Exam::Ielts => false,
        },
        grammar_ok: lib.grammar_topics.iter().any(|t| t.lang == rm.exam.lang()),
    })
}

fn insert_gens(c: &Connection, u: i64, rm_id: i64, gens: &[Gen]) -> Result<(), ApiError> {
    let weeks: HashMap<i64, i64> = c
        .prepare_cached("SELECT week_index,id FROM roadmap_weeks WHERE roadmap_id=?1")?
        .query_map([rm_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut st = c.prepare_cached("INSERT INTO roadmap_sessions(roadmap_id,week_id,user_id,day,skill,activity,title,payload_json,minutes,priority) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)")?;
    for g in gens {
        let week = weeks
            .get(&(g.week as i64))
            .ok_or_else(|| ApiError::internal("missing roadmap week"))?;
        st.execute(params![
            rm_id,
            week,
            u,
            g.day.to_string(),
            g.skill,
            g.activity,
            g.title,
            g.payload.to_string(),
            g.minutes,
            g.priority
        ])?;
    }
    Ok(())
}

/// Weekly goals follow the sessions that are still meant to happen in that week.
fn refresh_goals(c: &Connection, plan: &Plan, rm_id: i64, from: NaiveDate) -> Result<(), ApiError> {
    let weeks: Vec<(i64, String)> = c
        .prepare_cached(
            "SELECT id,phase FROM roadmap_weeks WHERE roadmap_id=?1 AND end_date>=?2 AND status!='done'",
        )?
        .query_map(params![rm_id, from.to_string()], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (week, phase) in weeks {
        let rows: Vec<(String, String, u32)> = c
            .prepare_cached("SELECT skill,activity,minutes FROM roadmap_sessions WHERE week_id=?1 AND status NOT IN ('missed','skipped')")?
            .query_map([week], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        let mut goals = goals_for(
            plan.exam,
            plan.target,
            Phase::parse(&phase).unwrap_or(Phase::Skills),
            rows.iter().map(|(s, a, m)| (s.as_str(), a.as_str(), *m)),
        );
        let new_words: i64 = c.query_row_cached(
            "SELECT COALESCE(SUM(json_extract(payload_json,'$.new_words')),0) FROM roadmap_sessions WHERE week_id=?1 AND status NOT IN ('missed','skipped')",
            [week],
            |r| r.get(0),
        )?;
        if new_words > 0 {
            let exam_vi = if plan.exam == Exam::Hsk { " HSK" } else { "" };
            goals.push(json!({"kind":"new_words","skill":"vocabulary","count":new_words,"id":"new_words::vocabulary",
                "label_vi":format!("Học {new_words} từ mới{exam_vi}")}));
        }
        let (kanji, chars): (i64, i64) = c.query_row_cached(
            "SELECT COALESCE(SUM(json_extract(payload_json,'$.new_kanji')),0),COALESCE(SUM(json_extract(payload_json,'$.new_chars')),0) FROM roadmap_sessions WHERE week_id=?1 AND status NOT IN ('missed','skipped')",
            [week],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if kanji > 0 {
            goals.push(json!({"kind":"new_kanji","skill":"vocabulary","count":kanji,"id":"new_kanji::vocabulary",
                "label_vi":format!("Học {kanji} kanji mới (đi kèm từ mới)")}));
        }
        if chars > 0 {
            goals.push(
                json!({"kind":"new_chars","skill":"writing","count":chars,"id":"new_chars::writing",
                "label_vi":format!("Viết tay {chars} chữ Hán mới")}),
            );
        }
        c.execute_cached(
            "UPDATE roadmap_weeks SET goals_json=?1 WHERE id=?2",
            params![Value::from(goals).to_string(), week],
        )?;
    }
    Ok(())
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateInput {
    pub exam_date: Option<String>,
    pub weeks: Option<u32>,
    pub availability: Option<BTreeMap<String, u32>>,
    pub start_time: Option<String>,
    pub rest_dates: Option<Vec<String>>,
    pub include_speaking_writing: Option<bool>,
    /// HSK2–3 handwriting practice (default on); ignored for other exams and levels.
    pub handwriting: Option<bool>,
    /// TOPIK paper format `pbt` | `ibt` (default pbt); ignored for other exams.
    pub topik_format: Option<String>,
}

fn parse_input_day(s: &str) -> Result<NaiveDate, ApiError> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("Ngày cần có dạng YYYY-MM-DD"))
}

fn resolve(
    p: &Prof,
    i: &CreateInput,
    today: NaiveDate,
) -> Result<(NaiveDate, Availability), ApiError> {
    let exam_date = match (&i.exam_date, i.weeks) {
        (Some(_), Some(_)) => {
            return Err(ApiError::bad_request(
                "Chọn ngày thi hoặc số tuần, không chọn cả hai",
            ));
        }
        (Some(d), None) => parse_input_day(d)?,
        (None, Some(w)) => {
            if !(1..=52).contains(&w) {
                return Err(ApiError::bad_request("Số tuần phải từ 1 đến 52"));
            }
            today + Duration::days(7 * i64::from(w))
        }
        (None, None) => p
            .exam_date
            .as_deref()
            .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
            .filter(|d| *d > today)
            .unwrap_or(today + Duration::days(84)),
    };
    if exam_date <= today {
        return Err(ApiError::bad_request("Ngày thi phải sau hôm nay"));
    }
    if (exam_date - today).num_days() > 364 {
        return Err(ApiError::bad_request(
            "Lộ trình tối đa 52 tuần; chọn số tuần hoặc ngày thi gần hơn",
        ));
    }
    let mut days = [0u32; 7];
    match &i.availability {
        Some(map) => {
            for (k, v) in map {
                let idx = WEEKDAYS
                    .iter()
                    .position(|d| d == k)
                    .ok_or_else(|| ApiError::bad_request("availability dùng khóa mon..sun"))?;
                if *v != 0 && !(10..=720).contains(v) {
                    return Err(ApiError::bad_request("Mỗi ngày học 10–720 phút (0 = nghỉ)"));
                }
                days[idx] = *v;
            }
        }
        None => days = [p.daily_minutes.clamp(10, 720) as u32; 7],
    }
    if days.iter().all(|d| *d == 0) {
        return Err(ApiError::bad_request(
            "Chọn ít nhất một ngày học trong tuần",
        ));
    }
    let start_time = i.start_time.clone().unwrap_or_else(|| "19:00".into());
    if start_time.len() != 5 || NaiveTime::parse_from_str(&start_time, "%H:%M").is_err() {
        return Err(ApiError::bad_request("Giờ học dạng HH:MM, ví dụ 19:00"));
    }
    let rest_dates = i.rest_dates.clone().unwrap_or_default();
    if rest_dates.len() > 60 {
        return Err(ApiError::bad_request("Tối đa 60 ngày nghỉ"));
    }
    let mut rest = Vec::new();
    for d in &rest_dates {
        let d = parse_input_day(d)?;
        if d < today || d >= exam_date {
            return Err(ApiError::bad_request("Ngày nghỉ phải nằm trong lộ trình"));
        }
        rest.push(d.to_string());
    }
    rest.sort();
    rest.dedup();
    let avail = Availability {
        days,
        start_time,
        rest_dates: rest,
        include_speaking_writing: speaking_opt_in(p.exam, p.target)
            && i.include_speaking_writing.unwrap_or(false),
        handwriting: handwriting_level(p.exam, p.target).then(|| i.handwriting.unwrap_or(true)),
        topik_format: (p.exam == Exam::Topik)
            .then(|| i.topik_format.clone().unwrap_or_else(|| "pbt".into())),
    };
    if i.topik_format
        .as_deref()
        .is_some_and(|f| !["pbt", "ibt"].contains(&f))
    {
        return Err(ApiError::bad_request("Dạng thi TOPIK là pbt hoặc ibt"));
    }
    let rest_set: HashSet<NaiveDate> = avail
        .rest_dates
        .iter()
        .filter_map(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .collect();
    if !days_any(&avail.days, &rest_set, today, exam_date) {
        return Err(ApiError::bad_request(
            "Không còn ngày học nào trước ngày thi",
        ));
    }
    Ok((exam_date, avail))
}

fn days_any(d: &[u32; 7], rest: &HashSet<NaiveDate>, start: NaiveDate, end: NaiveDate) -> bool {
    days(start, end - Duration::days(1)).any(|x| cap_of(d, rest, start, end, x) > 0)
}

pub(crate) fn create_roadmap(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    i: &CreateInput,
    today: NaiveDate,
) -> Result<i64, ApiError> {
    let (exam_date, avail) = resolve(p, i, today)?;
    let weeks = ((exam_date - today).num_days() + 6) / 7;
    let status = reports::skill_status(c, lib, u, p)?;
    let weights = Weights {
        weights: compute_weights(p.exam, p.target, &status, &BTreeMap::new()),
        adjust: BTreeMap::new(),
    };
    let old: Option<i64> = c
        .query_row(
            "SELECT version FROM roadmaps WHERE user_id=?1 AND exam=?2",
            params![u, p.exam.as_str()],
            |r| r.get(0),
        )
        .optional()?;
    c.execute_cached(
        "DELETE FROM roadmaps WHERE user_id=?1 AND exam=?2",
        params![u, p.exam.as_str()],
    )?;
    c.execute_cached("INSERT INTO roadmaps(user_id,exam,start_date,exam_date,target,availability_json,weights_json,version) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
        params![u,p.exam.as_str(),today.to_string(),exam_date.to_string(),p.target,serde_json::to_string(&avail)?,serde_json::to_string(&weights)?,old.map_or(1,|v| v+1)])?;
    let id = c.last_insert_rowid();
    let phases = phase_plan(
        weeks as u32,
        diagnostic_settled(c, lib, u, p)?,
        crate::levels::is_starter(p.exam, p.target),
    );
    for (w, phase) in phases.iter().enumerate() {
        let start = today + Duration::days(7 * w as i64);
        let end = (start + Duration::days(6)).min(exam_date - Duration::days(1));
        c.execute_cached("INSERT INTO roadmap_weeks(roadmap_id,user_id,week_index,start_date,end_date,phase,status) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![id,u,w as i64,start.to_string(),end.to_string(),phase.key(),if w==0 {"active"} else {"upcoming"}])?;
    }
    let rm = load(c, u, p.exam)?.ok_or_else(|| ApiError::internal("roadmap vanished"))?;
    let plan = plan_of(c, lib, u, &rm, p, today)?;
    insert_gens(c, u, id, &generate(&plan, today, &HashSet::new()))?;
    refresh_goals(c, &plan, id, today)?;
    Ok(id)
}

fn evidence_class(activity: &str) -> &'static str {
    match activity {
        "adaptive" | "drill" | "mixed" => "practice",
        "writing_task" | "speaking_task" => "production",
        "mock_mini" => "mock_mini",
        "mock_full" => "mock_full",
        "diagnostic" => "diagnostic",
        "flashcards" => "flashcards",
        "grammar" => "grammar",
        "youtube" => "youtube",
        "extensive" => "extensive",
        "new_words" => "new_words",
        "tones" => "tones",
        "pairs" => "pairs",
        "kana" => "kana",
        "hangul" | "pron" => "hangul",
        "dictation" => "dictation",
        "revision" => "revision",
        "handwriting" => "handwriting",
        _ => "error_review",
    }
}

/// A day's real activity of this class: questions answered for practice, reviews for cards and
/// mistakes (both measured against the dose in `auto_complete`), otherwise sessions it completes.
fn evidence(
    c: &Connection,
    u: i64,
    exam: Exam,
    d: NaiveDate,
    class: &str,
    skill: &str,
) -> rusqlite::Result<i64> {
    let next = d + Duration::days(1);
    let (f, t, before) = (utc_at(d), utc_at(next), utc_at(d - Duration::days(1)));
    let (fx, tx) = (unix_at(d), unix_at(next));
    let e = exam.as_str();
    let at_least = |n: i64, min: i64| i64::from(n >= min);
    Ok(match class {
        "practice" => count(
            c,
            "SELECT COALESCE(SUM(total),0) FROM attempts WHERE user_id=?1 AND kind='practice' AND skill=?2 AND exam IN (?3,?7) AND started_at>=?4 AND finished_at>=?5 AND finished_at<?6",
            params![u, skill, e, before, f, t, exam.foundation_code()],
        )?,
        "mock_mini" | "mock_full" | "diagnostic" => count(
            c,
            "SELECT COUNT(*) FROM attempts WHERE user_id=?1 AND kind=?2 AND exam=?3 AND started_at>=?4 AND finished_at>=?5 AND finished_at<?6 AND (?7='general' OR skill=?7 OR skill='general')",
            params![u, class, e, before, f, t, skill],
        )?,
        "production" => count(
            c,
            "SELECT COUNT(*) FROM submissions WHERE user_id=?1 AND skill=?2 AND exam=?3 AND created_at>=?4 AND created_at<?5",
            params![u, skill, e, f, t],
        )?,
        "flashcards" => count(
            c,
            "SELECT COUNT(*) FROM course_reviews WHERE user_id=?1 AND reviewed_at>=?2 AND reviewed_at<?3 AND lang=?4",
            params![u, fx, tx, exam.lang()],
        )?,
        "grammar" => count(
            c,
            "SELECT COUNT(*) FROM grammar_sessions WHERE user_id=?1 AND started_at>=?2 AND started_at<?3 AND lang=?4 AND json_array_length(state_json,'$.seen')>=5",
            params![u, fx, tx, exam.lang()],
        )?,
        "youtube" => at_least(
            count(
                c,
                "SELECT COUNT(*) FROM youtube_attempts WHERE user_id=?1 AND created_at>=?2 AND created_at<?3",
                params![u, f, t],
            )?,
            5,
        ),
        "extensive" => count(
            c,
            "SELECT (SELECT COUNT(*) FROM study_sessions WHERE user_id=?1 AND finished_at>=?2 AND finished_at<?3)+(SELECT COUNT(*) FROM reading_sessions WHERE user_id=?1 AND finished_at>=?2 AND finished_at<?3)",
            params![u, f, t],
        )?,
        "new_words" => at_least(count(c, NEW_WORDS_SQL, params![u, fx, tx, exam.lang()])?, 5),
        "tones" => at_least(
            count(
                c,
                "SELECT COUNT(*) FROM zh_tone_log WHERE user_id=?1 AND created_at>=?2 AND created_at<?3",
                params![u, f, t],
            )?,
            10,
        ),
        "kana" => at_least(
            count(
                c,
                "SELECT COUNT(*) FROM ja_drill_log WHERE user_id=?1 AND kind='kana' AND created_at>=?2 AND created_at<?3",
                params![u, f, t],
            )?,
            10,
        ),
        "pairs" => at_least(
            count(
                c,
                "SELECT COUNT(*) FROM en_pair_log WHERE user_id=?1 AND created_at>=?2 AND created_at<?3",
                params![u, f, t],
            )?,
            10,
        ),
        "hangul" => at_least(
            count(
                c,
                "SELECT COUNT(*) FROM ko_drill_log WHERE user_id=?1 AND created_at>=?2 AND created_at<?3",
                params![u, f, t],
            )?,
            10,
        ),
        "dictation" => at_least(
            count(
                c,
                "SELECT COUNT(*) FROM dictation_logs WHERE user_id=?1 AND created_at>=?2 AND created_at<?3 AND lang=?4",
                params![u, f, t, exam.lang()],
            )?,
            1,
        ),
        "revision" => count(
            c,
            "SELECT COUNT(*) FROM submissions WHERE user_id=?1 AND exam=?2 AND parent_id IS NOT NULL AND created_at>=?3 AND created_at<?4",
            params![u, e, f, t],
        )?,
        "handwriting" => at_least(
            count(
                c,
                "SELECT COUNT(*) FROM course_reviews WHERE user_id=?1 AND word_id LIKE 'zhw:%' AND reviewed_at>=?2 AND reviewed_at<?3",
                params![u, fx, tx],
            )?,
            5,
        ),
        _ => count(
            c,
            "SELECT COUNT(*) FROM error_log WHERE user_id=?1 AND updated_at>=?2 AND updated_at<?3 AND (stage>0 OR resolved=1) AND EXISTS(SELECT 1 FROM answers a WHERE a.user_id=?1 AND a.item_id=error_log.item_id AND +a.exam IN (?4,?5))",
            params![u, f, t, e, exam.foundation_code()],
        )?,
    })
}

/// Sessions, in plan order, whose summed minutes the day's dose covers: `per_minute` units a
/// minute, or 80% of those minutes spent on the practice page (EFFECTIVENESS_PLAN.md §2.1).
fn dose_covered(units: i64, per_minute: f64, seconds: i64, minutes: &[u32]) -> i64 {
    let mut sum = 0i64;
    minutes
        .iter()
        .take_while(|m| {
            sum += i64::from(**m);
            units as f64 >= (sum as f64 * per_minute).ceil() || seconds * 10 >= sum * 60 * 8
        })
        .count() as i64
}

/// Nothing left to review today: cards (leeches aside) or mistakes of the roadmap's exam.
fn review_cleared(c: &Connection, u: i64, exam: Exam, class: &str) -> rusqlite::Result<bool> {
    let left = if class == "flashcards" {
        count(
            c,
            "SELECT EXISTS(SELECT 1 FROM course_cards WHERE user_id=?1 AND lang=?2 AND due_at<=?3 AND lapses-leech_base<?4)",
            params![
                u,
                exam.lang(),
                chrono::Utc::now().timestamp(),
                method::LEECH_LAPSES
            ],
        )?
    } else {
        count(
            c,
            "SELECT EXISTS(SELECT 1 FROM error_log WHERE user_id=?1 AND resolved=0 AND due_at<=?2 AND EXISTS(SELECT 1 FROM answers a WHERE a.user_id=?1 AND a.item_id=error_log.item_id AND +a.exam IN (?3,?4)))",
            params![u, crate::db::today(), exam.as_str(), exam.foundation_code()],
        )?
    };
    Ok(left == 0)
}

fn auto_complete(
    c: &Connection,
    u: i64,
    rm: &Roadmap,
    today: NaiveDate,
) -> Result<usize, ApiError> {
    let rows: Vec<(i64, String, String, String, String, u32)> = c
        .prepare_cached("SELECT id,day,skill,activity,status,minutes FROM roadmap_sessions WHERE roadmap_id=?1 AND user_id=?2 AND status IN ('planned','moved','done') AND day>=?3 AND day<=?4 ORDER BY day,id")?
        .query_map(params![rm.id, u, rm.start.to_string(), today.to_string()], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
        })?
        .collect::<Result<_, _>>()?;
    // Sessions of one class share the day's evidence. Practice, cards and mistakes need a dose
    // that fills the planned minutes; one attempt is a few minutes, not a 35-minute block.
    type Group = (i64, Vec<i64>, Vec<u32>);
    let mut groups: BTreeMap<(String, &'static str, String), Group> = BTreeMap::new();
    for (id, d, skill, activity, status, minutes) in rows {
        let class = evidence_class(&activity);
        let skill = if matches!(class, "practice" | "production" | "mock_mini") {
            skill
        } else {
            String::new()
        };
        let g = groups.entry((d, class, skill)).or_default();
        g.2.push(minutes);
        if status == "done" {
            g.0 += 1;
        } else {
            g.1.push(id);
        }
    }
    let mut done = 0;
    let mut pace: Option<f64> = None;
    for ((d, class, skill), (already, pending, minutes)) in groups {
        if pending.is_empty() {
            continue;
        }
        let skill = if skill.is_empty() {
            "general"
        } else {
            skill.as_str()
        };
        let on = day(&d)?;
        let units = evidence(c, u, rm.exam, on, class, skill)?;
        let covered = match class {
            "practice" => {
                let seconds = count(
                    c,
                    "SELECT COALESCE(SUM(seconds),0) FROM study_time_page WHERE user_id=?1 AND day=?2 AND lang=?3 AND page='practice'",
                    params![u, d, rm.exam.lang()],
                )?;
                // The learner's pace only matters when the slowest and fastest paces disagree.
                let (fast, slow) = (
                    dose_covered(units, 3.0, seconds, &minutes),
                    dose_covered(units, 0.5, seconds, &minutes),
                );
                if fast == slow {
                    fast
                } else {
                    let per_minute = match pace {
                        Some(p) => p,
                        None => *pace.insert(crate::metrics::pace_per_minute(c, u)?),
                    };
                    dose_covered(units, per_minute, seconds, &minutes)
                }
            }
            "flashcards" | "error_review" => {
                if units > 0 && on == today && review_cleared(c, u, rm.exam, class)? {
                    minutes.len() as i64
                } else {
                    let per_minute = if class == "flashcards" {
                        f64::from(method::CARDS_PER_MINUTE)
                    } else {
                        2.0
                    };
                    dose_covered(units, per_minute, 0, &minutes)
                }
            }
            _ => units,
        };
        let available = covered - already;
        for id in pending.into_iter().take(available.max(0) as usize) {
            done += c.execute_cached("UPDATE roadmap_sessions SET status='done',done_source='auto',done_at=datetime('now') WHERE id=?1 AND user_id=?2", params![id, u])?;
        }
    }
    Ok(done)
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Slot {
    pub id: i64,
    pub day: NaiveDate,
    pub minutes: u32,
    pub priority: u8,
}

#[derive(Debug, Default, PartialEq)]
pub(crate) struct Outcome {
    pub moves: Vec<(i64, NaiveDate)>,
    pub dropped: Vec<i64>,
    pub bumped: Vec<i64>,
}

/// Move missed sessions to the next free days within a week without passing OVERLOAD_PCT of a
/// day's minutes; higher-priority sessions may displace lower-priority planned ones.
pub(crate) fn reschedule(
    missed: &[Slot],
    planned: &[Slot],
    cap: impl Fn(NaiveDate) -> u32,
    today: NaiveDate,
    last: NaiveDate,
) -> Outcome {
    let mut used: HashMap<NaiveDate, u32> = HashMap::new();
    let mut by_day: HashMap<NaiveDate, Vec<Slot>> = HashMap::new();
    for s in planned {
        *used.entry(s.day).or_default() += s.minutes;
        by_day.entry(s.day).or_default().push(*s);
    }
    let horizon: Vec<NaiveDate> = (0..MOVE_HORIZON_DAYS)
        .map(|i| today + Duration::days(i))
        .filter(|d| *d <= last && cap(*d) > 0)
        .collect();
    let limit = |d: NaiveDate| cap(d) * OVERLOAD_PCT / 100;
    let mut order = missed.to_vec();
    order.sort_by_key(|s| (Reverse(s.priority), s.day, s.id));
    let mut out = Outcome::default();
    for s in order {
        let free = horizon
            .iter()
            .copied()
            .find(|d| used.get(d).copied().unwrap_or(0) + s.minutes <= limit(*d));
        let target = free.or_else(|| {
            horizon.iter().copied().find(|d| {
                let removable: u32 = by_day
                    .get(d)
                    .into_iter()
                    .flatten()
                    .filter(|x| x.priority < s.priority)
                    .map(|x| x.minutes)
                    .sum();
                used.get(d).copied().unwrap_or(0) - removable + s.minutes <= limit(*d)
            })
        });
        let Some(d) = target else {
            out.dropped.push(s.id);
            continue;
        };
        if free.is_none() {
            let list = by_day.entry(d).or_default();
            let mut lower: Vec<Slot> = list
                .iter()
                .copied()
                .filter(|x| x.priority < s.priority)
                .collect();
            lower.sort_by_key(|x| (x.priority, Reverse(x.minutes), Reverse(x.id)));
            let used_d = used.entry(d).or_default();
            for x in lower {
                if *used_d + s.minutes <= limit(d) {
                    break;
                }
                *used_d -= x.minutes;
                list.retain(|y| y.id != x.id);
                out.bumped.push(x.id);
            }
        }
        *used.entry(d).or_default() += s.minutes;
        by_day.entry(d).or_default().push(Slot { day: d, ..s });
        out.moves.push((s.id, d));
    }
    out
}

fn move_missed(
    c: &Connection,
    u: i64,
    rm: &Roadmap,
    today: NaiveDate,
) -> Result<(usize, usize), ApiError> {
    let slots = |sql: &str| -> Result<Vec<Slot>, ApiError> {
        let rows: Vec<(i64, String, u32, u8)> = c
            .prepare_cached(sql)?
            .query_map(params![rm.id, today.to_string()], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?
            .collect::<Result<_, _>>()?;
        rows.into_iter()
            .map(|(id, d, minutes, priority)| {
                Ok(Slot {
                    id,
                    day: day(&d)?,
                    minutes,
                    priority,
                })
            })
            .collect()
    };
    let missed = slots(
        "SELECT id,day,minutes,priority FROM roadmap_sessions WHERE roadmap_id=?1 AND status IN ('planned','moved') AND day<?2",
    )?;
    if missed.is_empty() {
        return Ok((0, 0));
    }
    let planned = slots(
        "SELECT id,day,minutes,priority FROM roadmap_sessions WHERE roadmap_id=?1 AND status IN ('planned','moved') AND day>=?2",
    )?;
    let outcome = reschedule(
        &missed,
        &planned,
        |d| rm.cap(d),
        today,
        rm.exam_date - Duration::days(1),
    );
    let weeks: HashMap<i64, i64> = c
        .prepare_cached("SELECT week_index,id FROM roadmap_weeks WHERE roadmap_id=?1")?
        .query_map([rm.id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (id, d) in &outcome.moves {
        let week = weeks
            .get(&rm.week_of(*d))
            .ok_or_else(|| ApiError::internal("missing roadmap week"))?;
        c.execute_cached("UPDATE roadmap_sessions SET status='moved',original_day=COALESCE(original_day,day),day=?1,week_id=?2 WHERE id=?3 AND user_id=?4", params![d.to_string(), week, id, u])?;
    }
    for id in outcome.dropped.iter().chain(&outcome.bumped) {
        c.execute_cached(
            "UPDATE roadmap_sessions SET status='missed' WHERE id=?1 AND user_id=?2",
            params![id, u],
        )?;
    }
    Ok((
        outcome.moves.len(),
        outcome.dropped.len() + outcome.bumped.len(),
    ))
}

/// Closes finished weeks; skills that missed their goals get more weight next weeks.
fn review_weeks(c: &Connection, u: i64, rm: &Roadmap, today: NaiveDate) -> Result<bool, ApiError> {
    let weeks: Vec<(i64, String, String, String)> = c
        .prepare_cached("SELECT id,start_date,end_date,goals_json FROM roadmap_weeks WHERE roadmap_id=?1 AND status!='done' AND end_date<?2 ORDER BY week_index")?
        .query_map(params![rm.id, today.to_string()], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<Result<_, _>>()?;
    if weeks.is_empty() {
        return Ok(false);
    }
    let mut adjust = rm.weights.adjust.clone();
    for (id, start, end, goals) in weeks {
        let goals = with_progress(
            c,
            u,
            rm.exam,
            &serde_json::from_str(&goals)?,
            day(&start)?,
            day(&end)?,
        )?;
        let (total, done, minutes): (i64, i64, i64) = c.query_row_cached(
            "SELECT COUNT(*),COALESCE(SUM(status='done'),0),COALESCE(SUM(CASE WHEN status='done' THEN minutes ELSE 0 END),0) FROM roadmap_sessions WHERE week_id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let behind: HashSet<String> = goals
            .iter()
            .filter(|g| {
                matches!(
                    g["kind"].as_str(),
                    Some("practice" | "production" | "new_words")
                ) && g["done"] == false
            })
            .filter_map(|g| g["skill"].as_str().map(str::to_string))
            .collect();
        for skill in main_skills(rm.exam, rm.target) {
            let a = adjust.entry(skill.to_string()).or_default();
            *a = if behind.contains(*skill) {
                (*a + 0.2).min(0.6)
            } else {
                (*a - 0.1).max(0.0)
            };
            *a = (*a * 100.0).round() / 100.0;
        }
        let goals_done = goals.iter().filter(|g| g["done"] == true).count();
        let review = json!({
            "goals": goals,
            "goals_done": goals_done,
            "goals_total": goals.len(),
            "sessions_done": done,
            "sessions_total": total,
            "minutes_done": minutes,
            "completion_pct": if total > 0 { (done * 1000 / total) as f64 / 10.0 } else { 0.0 },
            "needs_more": behind,
            "note_vi": if behind.is_empty() { "Đạt các chỉ tiêu kỹ năng; giữ nhịp tuần sau.".to_string() } else { format!("Chưa đạt chỉ tiêu {}; tuần sau tăng tỉ trọng các kỹ năng này.", behind.iter().map(|s| skill_vi(s)).collect::<Vec<_>>().join(", ")) },
        });
        c.execute_cached(
            "UPDATE roadmap_weeks SET status='done',review_json=?1 WHERE id=?2",
            params![review.to_string(), id],
        )?;
    }
    let weights = Weights {
        weights: rm.weights.weights.clone(),
        adjust,
    };
    c.execute_cached(
        "UPDATE roadmaps SET weights_json=?1,updated_at=datetime('now') WHERE id=?2",
        params![serde_json::to_string(&weights)?, rm.id],
    )?;
    Ok(true)
}

/// Rebuilds sessions from `from` on with fresh weights; done, moved and past sessions stay.
fn regenerate(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    rm: &Roadmap,
    from: NaiveDate,
) -> Result<(), ApiError> {
    if from >= rm.exam_date {
        return Ok(());
    }
    let status = reports::skill_status(c, lib, u, p)?;
    let weights = Weights {
        weights: compute_weights(rm.exam, rm.target, &status, &rm.weights.adjust),
        adjust: rm.weights.adjust.clone(),
    };
    c.execute_cached("DELETE FROM roadmap_sessions WHERE roadmap_id=?1 AND user_id=?2 AND day>=?3 AND status='planned' AND original_day IS NULL", params![rm.id, u, from.to_string()])?;
    let skip: HashSet<usize> = c
        .prepare_cached("SELECT DISTINCT w.week_index FROM roadmap_sessions s JOIN roadmap_weeks w ON w.id=s.week_id WHERE s.roadmap_id=?1 AND (s.activity='mock_full' OR (s.activity='mock_mini' AND s.skill='general')) AND s.status IN ('planned','moved','done')")?
        .query_map([rm.id], |r| r.get::<_, i64>(0))?
        .map(|w| w.map(|w| w as usize))
        .collect::<Result<_, _>>()?;
    let mut plan = plan_of(c, lib, u, rm, p, from)?;
    plan.weights = weights.weights.clone();
    insert_gens(c, u, rm.id, &generate(&plan, from, &skip))?;
    refresh_goals(c, &plan, rm.id, from)?;
    c.execute_cached("UPDATE roadmaps SET weights_json=?1,version=version+1,updated_at=datetime('now') WHERE id=?2", params![serde_json::to_string(&weights)?, rm.id])?;
    Ok(())
}

/// Brings a roadmap up to date: auto-complete, weekly review, missed-session moves.
pub(crate) fn sync(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    rm: &Roadmap,
    today: NaiveDate,
    force: bool,
) -> Result<Value, ApiError> {
    let auto_done = auto_complete(c, u, rm, today)?;
    let rolled = review_weeks(c, u, rm, today)?;
    if rolled || force {
        let fresh = load(c, u, rm.exam)?.ok_or_else(no_roadmap)?;
        regenerate(c, lib, u, p, &fresh, today + Duration::days(1))?;
    }
    let (moved, dropped) = move_missed(c, u, rm, today)?;
    c.execute_cached("UPDATE roadmap_weeks SET status='active' WHERE roadmap_id=?1 AND status='upcoming' AND start_date<=?2", params![rm.id, today.to_string()])?;
    Ok(
        json!({"auto_done":auto_done,"weeks_reviewed":rolled,"regenerated":rolled || force,"moved":moved,"dropped":dropped}),
    )
}

const SESSION_SQL: &str = "SELECT s.id,s.day,s.original_day,s.skill,s.activity,s.title,s.minutes,s.priority,s.status,s.done_source,s.done_at,s.payload_json,w.week_index,w.phase FROM roadmap_sessions s JOIN roadmap_weeks w ON w.id=s.week_id";

/// One roadmap session as the API returns it. Typed so a long calendar serialises straight to
/// the response; fields stay in the alphabetical key order the JSON maps had.
#[derive(Serialize)]
pub(crate) struct Session {
    action: Value,
    activity: String,
    activity_vi: &'static str,
    day: String,
    diagnostic: bool,
    done_at: Option<String>,
    done_source: Option<String>,
    id: i64,
    minutes: i64,
    original_day: Option<String>,
    phase: String,
    phase_vi: Option<&'static str>,
    priority: i64,
    skill: String,
    skill_vi: &'static str,
    status: String,
    timed: bool,
    title: String,
    week_index: i64,
}

fn session_of(r: &rusqlite::Row) -> rusqlite::Result<Session> {
    let skill: String = r.get(3)?;
    let activity: String = r.get(4)?;
    let mut payload: Value = serde_json::from_str(r.get_ref(11)?.as_str()?).unwrap_or(Value::Null);
    let phase: String = r.get(13)?;
    Ok(Session {
        action: payload.get_mut("action").map_or(Value::Null, Value::take),
        activity_vi: activity_vi(&activity),
        activity,
        day: r.get(1)?,
        diagnostic: payload["diagnostic"].as_bool().unwrap_or(false),
        done_at: r.get(10)?,
        done_source: r.get(9)?,
        id: r.get(0)?,
        minutes: r.get(6)?,
        original_day: r.get(2)?,
        phase_vi: Phase::parse(&phase).map(Phase::name_vi),
        phase,
        priority: r.get(7)?,
        skill_vi: skill_vi(&skill),
        skill,
        status: r.get(8)?,
        timed: payload["timed"].as_bool().unwrap_or(false),
        title: r.get(5)?,
        week_index: r.get::<_, i64>(12)? + 1,
    })
}

fn session_row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    serde_json::to_value(session_of(r)?)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
}

fn session_list<T>(
    c: &Connection,
    filter: &str,
    p: impl rusqlite::Params,
    f: fn(&rusqlite::Row) -> rusqlite::Result<T>,
) -> Result<Vec<T>, ApiError> {
    Ok(c.prepare_cached(&format!(
        "{SESSION_SQL} WHERE {filter} ORDER BY s.day,s.priority DESC,s.id"
    ))?
    .query_map(p, f)?
    .collect::<Result<_, _>>()?)
}

fn sessions(
    c: &Connection,
    filter: &str,
    p: impl rusqlite::Params,
) -> Result<Vec<Value>, ApiError> {
    session_list(c, filter, p, session_row)
}

/// Writing/Speaking sessions open one concrete task: never done by this user first, otherwise the one done longest ago.
fn attach_tasks<'a>(
    c: &Connection,
    lib: &Library,
    u: i64,
    actions: impl IntoIterator<Item = &'a mut Value>,
) -> Result<(), ApiError> {
    let actions: Vec<&mut Value> = actions
        .into_iter()
        .filter(|a| matches!(a["page"].as_str(), Some("writing" | "speaking")))
        .collect();
    if actions.is_empty() {
        return Ok(());
    }
    // Probed per pooled task (idx_submissions_task) instead of grouping every submission.
    let mut last_st = c.prepare_cached(
        "SELECT COALESCE(MAX(created_at),'') FROM submissions WHERE user_id=?1 AND task_id=?2",
    )?;
    let mut last: HashMap<String, String> = HashMap::new();
    let mut picks: HashMap<(Exam, bool, Option<String>, bool), Option<String>> = HashMap::new();
    let viewed: HashSet<String> = c
        .prepare_cached("SELECT task_id FROM model_views WHERE user_id=?1")?
        .query_map([u], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for a in actions {
        let (Some(page), Some(exam)) = (
            a["page"]
                .as_str()
                .filter(|p| matches!(*p, "writing" | "speaking")),
            a["params"]["exam"].as_str().and_then(Exam::parse),
        ) else {
            continue;
        };
        let section = a["params"]["section"].as_str();
        let diagnostic = a["params"]["diagnostic"].as_bool().unwrap_or(false);
        // Sessions with the same action share one pick; a long calendar repeats a few actions.
        let key = (
            exam,
            page == "writing",
            section.map(str::to_owned),
            diagnostic,
        );
        if let Some(pick) = picks.get(&key) {
            if let Some(id) = pick {
                a["params"]["task_id"] = json!(id);
            }
            continue;
        }
        let mut pool: Vec<&content::Task> = lib
            .tasks
            .iter()
            .filter(|t| {
                t.exam == exam
                    && t.skill.as_str() == page
                    && !t.foundation
                    && !t.id.starts_with("pronunciation-")
                    && !(diagnostic && viewed.contains(&t.id))
            })
            .collect();
        if let Some(code) = section
            && pool.iter().any(|t| t.section == code)
        {
            pool.retain(|t| t.section == code);
        }
        for t in &pool {
            if !last.contains_key(&t.id) {
                let at: String = last_st.query_row(params![u, t.id], |r| r.get(0))?;
                last.insert(t.id.clone(), at);
            }
        }
        let pick = pool.into_iter().min_by_key(|t| {
            (
                last.get(&t.id).map(String::as_str).unwrap_or(""),
                t.level,
                t.id.clone(),
            )
        });
        picks.insert(key, pick.map(|t| t.id.clone()));
        if let Some(t) = pick {
            a["params"]["task_id"] = json!(t.id);
        }
    }
    Ok(())
}

/// `handwriting` is the effective option for HSK2–3 roadmaps, `null` where it does not apply.
fn availability_json(a: &Availability, exam: Exam, target: f64) -> Value {
    let days: serde_json::Map<String, Value> = WEEKDAYS
        .iter()
        .zip(a.days)
        .map(|(k, v)| (k.to_string(), json!(v)))
        .collect();
    let handwriting = handwriting_level(exam, target).then(|| a.handwriting.unwrap_or(true));
    let mut v = json!({"days":days,"start_time":a.start_time,"rest_dates":a.rest_dates,"include_speaking_writing":a.include_speaking_writing,"handwriting":handwriting});
    if exam == Exam::Topik {
        v["topik_format"] = json!(a.topik_format.as_deref().unwrap_or("pbt"));
    }
    v
}

const METHOD_NOTES: [&str; 8] = [
    "Giai đoạn theo khung ôn thi: chẩn đoán → nền tảng → xây kỹ năng → luyện đề có giờ → tổng ôn & giảm tải. Phần giữa chia khoảng 30% nền tảng, 40% kỹ năng, 30% luyện đề; lộ trình dưới 8 tuần bỏ nền tảng, dưới 4 tuần chẩn đoán thành một buổi.",
    "Mỗi ngày: thẻ từ (TOEIC khoảng 18%, IELTS khoảng 15% thời gian), một kỹ năng chính (khoảng một nửa) và một phần phụ theo kỹ năng: ôn lỗi, ngữ pháp, đọc/nghe mở rộng. Ngày dưới 30 phút không có phần phụ.",
    "Nghe: 2–3 buổi/tuần ở giai đoạn nền tảng và kỹ năng có 10–15 phút chép chính tả + shadowing các câu nghe sai, làm sau bài nghe (Hamada 2016: shadowing giúp nhiều nhất người trình độ thấp, làm sau bài nghe hiệu quả hơn làm trước). Thêm 1–2 buổi/tuần 5 phút nghe phân biệt cặp âm dễ nhầm (ship/sheep) bằng nhiều giọng.",
    "Từ mới theo tải ôn: mỗi từ mới/ngày kéo theo khoảng 10 lượt ôn/ngày (khoảng 2 phút), nên số từ mới/ngày ≤ số phút thẻ × 5 ÷ 10 và ≤ 20; thiếu thời gian thì có cảnh báo kèm số phút cần thêm. Khóa khuyến nghị: TOEIC 1000 từ cơ bản (mục tiêu < 600) rồi NEW TOEIC; IELTS khóa 6 → cụm từ Viết/Nói → nâng cao (mục tiêu ≥ 7).",
    "Thẻ từ chọn dạng câu theo đề: TOEIC ưu tiên điền từ vào câu (giống Part 5/6) và nhận diện, ít gõ từ; IELTS tăng dần gõ từ (sản sinh) khi thẻ đã bền. Trả lời chậm quá 10 giây (thẻ chọn) hoặc 20 giây (thẻ gõ) mới tính là khó.",
    "IELTS: sau mỗi bài Viết có buổi viết lại bản đã sửa trong 2 ngày; mỗi tuần 1 bài Nói theo vòng 120/90/60 giây (kỹ thuật 4/3/2) để luyện trôi chảy. Kỹ năng chính xoay vòng theo trọng số: khoảng cách tới mục tiêu càng lớn và độ chính xác càng thấp thì càng nhiều buổi.",
    "Thi thử full 2 tuần/lần ở giai đoạn kỹ năng và luyện đề; tuần cuối một đề full rồi giảm tải, 2 ngày trước thi chỉ học nhẹ. Buổi lỡ được dời trong 7 ngày, không vượt 130% số phút của ngày; buổi tự hoàn thành khi có bài làm khớp trong ngày.",
    "Tỷ lệ đúng mục tiêu 70–85% (độ khó vừa sức); band Viết/Nói là band tham khảo. Các tỷ lệ thời gian, 5 thẻ/phút và ngưỡng 10/20 giây là giả định của ứng dụng, sẽ chỉnh theo dữ liệu người học.",
];

const JLPT_METHOD_NOTES: [&str; 7] = [
    "Giai đoạn: nền tảng → xây kỹ năng → luyện đề có giờ → tổng ôn & giảm tải. Thi thử JLPT chưa xếp lịch (chờ khung đề và bộ đề).",
    "Học kana trước, có hạn: tối đa 14 ngày đầu mỗi ngày có buổi kana (hiragana, katakana, âm đục, âm ghép, っ, trường âm), xen từ viết bằng kana và nghe chậm. Qua cổng (≥ 90% trong 100 lượt kana gần nhất và ≥ 85% ở âm đặc biệt) thì các buổi khởi động còn lại tự bỏ ở lần duyệt tuần kế tiếp.",
    "Sau đó âm đặc biệt (trường âm, っ, âm đục, âm ghép) vẫn luyện ngắn 3 buổi/tuần ở N5, 2 buổi/tuần ở N4 vì đây là lỗi dai dẳng của người Việt.",
    "N5–N4 học Nghe, Đọc và Từ vựng. Buổi Đọc xoay 言語知識 (chữ, từ, ngữ pháp) và 読解 theo tỷ lệ 60 : 40; buổi phụ xoay ngữ pháp (khi có nội dung) → chép chính tả → đọc mở rộng → ôn lỗi.",
    "Từ trước, kanji đi kèm: mỗi lượt học từ mới tự thêm tối đa 3 kanji có trong các từ đó, tối đa 5 kanji/ngày. Hạn mức từ mới/ngày ≤ 15 và ≤ số phút thẻ × 5 ÷ 10 (mỗi từ mới kéo theo khoảng 10 lượt ôn/ngày).",
    "Thẻ từ: mới học thì nhận diện (có furigana); từ độ bền 3 ẩn furigana và hỏi cách đọc, cách viết (漢字読み, 表記); gõ từ tiếng Nhật rất ít vì JLPT không thi sản sinh. Cách đọc kanji riêng lẻ (gợi ý Hán Việt) chỉ từ mục tiêu N4.",
    "Buổi bị lỡ được dời trong 7 ngày, không vượt 130% số phút của ngày. Ngưỡng cổng và tỷ lệ thời gian là giả định của ứng dụng.",
];

const TOPIK_METHOD_NOTES: [&str; 7] = [
    "Giai đoạn: nền tảng → xây kỹ năng → luyện đề có giờ → tổng ôn & giảm tải. Thi thử TOPIK được xếp khi kho có đủ một đề full của cấp mục tiêu.",
    "Học Hangul trước, có hạn: tối đa 10 ngày đầu mỗi ngày có buổi Hangul (nguyên âm + phụ âm cơ bản → bộ ba thường/căng/bật hơi → nguyên âm ghép → 7 받침 đại diện → 겹받침), xen tối đa 8 từ mới/ngày và nghe chậm. Qua cổng (≥ 90% trong 100 lượt gần nhất, tối thiểu 50 lượt, và ≥ 75% riêng ở âm căng/bật hơi + 받침, tối thiểu 20 lượt) thì các buổi Hangul còn lại tự bỏ ở lần duyệt tuần kế tiếp. Mục tiêu cấp 3–6 cũng qua cổng này.",
    "Bộ ba ㄱ/ㄲ/ㅋ, ㄷ/ㄸ/ㅌ, ㅂ/ㅃ/ㅍ, ㅈ/ㅉ/ㅊ là lỗi dai dẳng của người Việt: sau giai đoạn Hangul vẫn luyện nghe bộ ba 5 phút, 3 buổi/tuần ở cấp 1, 2 buổi/tuần ở cấp 2; từ cấp 3 chỉ 1 buổi/tuần khi tỉ lệ đúng âm căng/bật hơi dưới 85%.",
    "Cấp 1–2 thi TOPIK I (Nghe, Đọc) và học thêm Từ vựng; cấp 3–6 thi TOPIK II (Nghe, Viết, Đọc), vẫn đi qua nền từ và ngữ pháp cấp 1–2. Từ cấp 3 có buổi Viết (câu 51–54) trong lộ trình; thi thử TOPIK II hiện gồm Nghe + Đọc (60 + 70 phút), phần Viết chưa chấm nên chưa xét cấp. Trọng số khởi đầu theo thời lượng từng phần đề rồi chỉnh theo khoảng cách điểm; buổi phụ xoay vòng ngữ pháp (khi có nội dung) → chép chính tả → phát âm (받침, nối âm) → ôn lỗi.",
    "Hạn mức từ mới/ngày = số từ cấp 1 tới cấp mục tiêu còn thiếu ÷ số ngày tới kỳ thi, nhưng ≤ 20 và ≤ số phút thẻ × 5 ÷ 10 (mỗi từ mới kéo theo khoảng 10 lượt ôn/ngày); thiếu thời gian thì có cảnh báo kèm số phút cần thêm.",
    "Buổi bị lỡ được dời trong 7 ngày, không vượt 130% số phút của ngày. Ngưỡng cổng, số buổi luyện bộ ba và tỷ lệ thời gian là giả định của ứng dụng.",
    "Học song song nhiều ngôn ngữ: tổng phút các lộ trình được so với số phút/ngày lớn nhất bạn đặt trong các hồ sơ; vượt thì có cảnh báo.",
];

const HSK_METHOD_NOTES: [&str; 8] = [
    "Giai đoạn: chẩn đoán (khi có đề đủ cấp và mục tiêu ≥ HSK3 hoặc đã có ≥ 100 thẻ) → nền tảng → xây kỹ năng → luyện đề có giờ → tổng ôn. Thi thử HSK được xếp khi kho có đủ một đề full của cấp mục tiêu.",
    "Phát âm trước, qua cổng mới thôi: tối đa 14 ngày đầu mỗi ngày có buổi thanh điệu (buổi dài cách ngày, buổi ngắn các ngày còn lại), luyện theo cặp 2 âm tiết, nhiều giọng, ưu tiên thanh 1 và 4. Qua cổng (≥ 85% nghe trong 100 lượt gần nhất và ≥ 80% gõ) thì phần còn lại tự bỏ; sau đó HSK1 luyện mỗi ngày tới khi qua cổng rồi 2 buổi/tuần, HSK2 2 buổi/tuần, HSK3 1 buổi/tuần.",
    "Kỹ năng chính theo cấp mục tiêu: HSK1 Nghe, Đọc, Từ vựng; HSK2–3 thêm Viết (dạng khách quan); từ HSK4 Nghe, Đọc, Viết. Trọng số khởi đầu theo thời lượng từng phần đề rồi chỉnh theo khoảng cách điểm. Nói (HSKK) là kỳ thi riêng, chỉ xếp khi bạn chọn và từ cấp 3.",
    "Hạn mức từ mới/ngày = số từ còn thiếu ÷ số ngày tới kỳ thi, nhưng ≤ 20 và ≤ số phút thẻ × 5 ÷ 10 (mỗi từ mới kéo theo khoảng 10 lượt ôn/ngày); thiếu thời gian thì có cảnh báo. Trong giai đoạn khởi động ≤ 8 từ/ngày.",
    "Thẻ gõ pinyin chỉ xuất hiện sau khi qua cổng thanh điệu; thẻ nhận diện chữ được giữ cả khi từ đã bền (phần Đọc). Pinyin rút dần: HSK1 luôn hiện, HSK2 chỉ hiện ở từ chưa thuộc, HSK3 ẩn (chạm để xem).",
    "Luyện viết tay (HSK2–3, mặc định bật, tắt được trong form lộ trình): 5–10 phút/ngày, tối đa 10 chữ mới/ngày từ danh sách viết của cấp (100 chữ HSK1–2, thêm 150 chữ HSK3); viết ra giấy rồi tự chấm Nhớ/Quên. Tắt thì thẻ chọn đúng chữ trong các chữ đồng âm được tăng trọng số.",
    "Buổi bị lỡ được dời trong 7 ngày, không vượt 130% số phút của ngày.",
    "Học song song nhiều ngôn ngữ: tổng phút các lộ trình được so với số phút/ngày lớn nhất bạn đặt trong các hồ sơ; vượt thì có cảnh báo.",
];

/// Words missing to the target, the daily quota and, when the daily card time cannot carry
/// what the exam date needs, a warning with the minutes to add (PLAN.md "Quy tắc chung").
fn vocab_quota_json(
    c: &Connection,
    lib: &Library,
    u: i64,
    rm: &Roadmap,
    today: NaiveDate,
) -> Result<Value, ApiError> {
    let handwriting = handwriting_level(rm.exam, rm.target) && rm.avail.handwriting != Some(false);
    let q = vocab_quota(
        c,
        lib,
        u,
        rm.exam,
        rm.target,
        &rm.avail.days,
        handwriting,
        today,
        rm.exam_date,
    )?;
    let warning = (q.needed > q.per_day).then(|| {
        if q.needed > q.ceiling {
            format!(
                "Cần {} từ mới mỗi ngày để kịp mục tiêu, vượt trần {} từ/ngày (mỗi từ mới kéo theo khoảng 10 lượt ôn mỗi ngày). Nên lùi ngày thi; lộ trình xếp {} từ/ngày.",
                q.needed, q.ceiling, q.per_day
            )
        } else {
            let extra = method::minutes_for(q.needed).saturating_sub(q.card_minutes);
            format!(
                "Cần {} từ mới mỗi ngày để kịp mục tiêu, nhưng {} phút thẻ từ/ngày chỉ gánh được {} từ (mỗi từ mới thêm khoảng 2 phút ôn/ngày). Thêm khoảng {} phút/ngày hoặc lùi ngày thi; lộ trình xếp {} từ/ngày.",
                q.needed, q.card_minutes, q.cap, extra, q.per_day
            )
        }
    });
    let mut v = json!({
        "target_level": exam_level(rm.exam, rm.target),
        "missing": q.missing,
        "missing_words": q.missing,
        "days_remaining": (rm.exam_date - today).num_days().max(0),
        "per_day": q.per_day,
        "needed_per_day": q.needed,
        "new_cap": q.cap,
        "ceiling": q.ceiling,
        "card_minutes": q.card_minutes,
        "warning_vi": warning,
    });
    match rm.exam {
        Exam::Jlpt => {
            v["missing_kanji"] = json!(q.missing_kanji);
            v["kanji_per_day"] = json!(q.kanji_per_day);
        }
        // Words still to open per 급 up to the target, so the learner sees where the quota goes.
        Exam::Topik => {
            let level = exam_level(rm.exam, rm.target);
            v["levels"] = json!(reports::level_words(c, lib, u, "ko")?
                .iter()
                .filter(|w| (1..=level).contains(&w.level))
                .map(|w| json!({"level": w.level, "total": w.total, "learned": w.learned, "missing": w.total - w.learned}))
                .collect::<Vec<_>>());
        }
        Exam::Hsk if handwriting => {
            v["handwriting"] = json!({"missing": q.missing_chars, "per_day": q.write_per_day,
                "course_id": crate::courses::HANDWRITING_COURSE});
        }
        Exam::Toeic | Exam::Ielts => {
            let ids = method::recommended_courses(rm.exam, rm.target);
            v["courses"] = json!(ids);
            v["courses_detail"] = json!(
                ids.iter()
                    .map(|id| {
                        let title = lib
                            .courses
                            .iter()
                            .find(|c| c.id == *id)
                            .map_or(*id, |c| c.title.as_str());
                        json!({"id":id,"title":title})
                    })
                    .collect::<Vec<_>>()
            );
        }
        Exam::Hsk => {}
    }
    Ok(v)
}

/// Days ahead checked for a combined overload of several roadmaps.
const COMBINED_DAYS: i64 = 28;

/// Planned minutes of every roadmap of the user (both languages) against the daily budget:
/// the largest `daily_minutes` the learner set in any exam profile. `null` with one roadmap.
fn combined_load(
    c: &Connection,
    u: i64,
    rm: &Roadmap,
    today: NaiveDate,
) -> Result<Value, ApiError> {
    let others: Vec<String> = c
        .prepare_cached(
            "SELECT exam FROM roadmaps WHERE user_id=?1 AND exam<>?2 AND exam_date>?3 ORDER BY exam",
        )?
        .query_map(params![u, rm.exam.as_str(), today.to_string()], |r| {
            r.get(0)
        })?
        .collect::<Result<_, _>>()?;
    if others.is_empty() {
        return Ok(Value::Null);
    }
    let budget: i64 = c.query_row_cached(
        "SELECT COALESCE(MAX(daily_minutes),0) FROM exam_profiles WHERE user_id=?1",
        [u],
        |r| r.get(0),
    )?;
    let to = today + Duration::days(COMBINED_DAYS - 1);
    let per_day: Vec<(String, i64, i64)> = c
        .prepare_cached("SELECT s.day,COALESCE(SUM(CASE WHEN r.exam=?2 THEN s.minutes END),0),COALESCE(SUM(CASE WHEN r.exam<>?2 THEN s.minutes END),0) FROM roadmap_sessions s JOIN roadmaps r ON r.id=s.roadmap_id AND r.user_id=s.user_id WHERE s.user_id=?1 AND s.day>=?3 AND s.day<=?4 AND s.status IN ('planned','moved','done') GROUP BY s.day ORDER BY s.day")?
        .query_map(
            params![u, rm.exam.as_str(), today.to_string(), to.to_string()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?
        .collect::<Result<_, _>>()?;
    let over: Vec<&(String, i64, i64)> = per_day
        .iter()
        .filter(|(_, mine, other)| *other > 0 && mine + other > budget)
        .collect();
    let max = per_day.iter().map(|(_, a, b)| a + b).max().unwrap_or(0);
    let names = others
        .iter()
        .map(|e| e.to_uppercase())
        .collect::<Vec<_>>()
        .join(", ");
    Ok(json!({
        "other_exams": others,
        "budget_minutes": budget,
        "days": COMBINED_DAYS,
        "max_minutes": max,
        "overloaded_days": over.len(),
        "first_overloaded": over.first().map(|d| &d.0),
        "warning_vi": (!over.is_empty()).then(|| format!(
            "Lộ trình {} chạy song song: {} trong {COMBINED_DAYS} ngày tới có tổng thời gian học vượt quỹ {budget} phút/ngày (nhiều nhất {max} phút). Giảm số phút của một lộ trình hoặc thêm ngày nghỉ.",
            names, if over.len() == 1 { "1 ngày".to_string() } else { format!("{} ngày", over.len()) }
        )),
    }))
}

fn defaults(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    today: NaiveDate,
) -> rusqlite::Result<Value> {
    let exam_date = p
        .exam_date
        .as_deref()
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .filter(|d| *d > today && (*d - today).num_days() <= 364);
    let weeks = exam_date.map_or(12, |d| ((d - today).num_days() + 6) / 7);
    let m = p.daily_minutes.clamp(10, 720);
    Ok(
        json!({"exam_date":exam_date.map(|d| d.to_string()),"weeks":weeks,"availability":{"days":WEEKDAYS.iter().map(|d| (d.to_string(), json!(m))).collect::<serde_json::Map<_,_>>(),"start_time":"19:00","rest_dates":[],"include_speaking_writing":false,"handwriting":handwriting_level(p.exam, p.target).then_some(true)},
        "phases":phase_plan(weeks as u32, diagnostic_settled(c, lib, u, p)?, crate::levels::is_starter(p.exam, p.target)).iter().map(|p| p.key()).collect::<Vec<_>>()}),
    )
}

pub(crate) fn overview(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    today: NaiveDate,
    force: bool,
) -> Result<Value, ApiError> {
    let Some(rm) = load(c, u, p.exam)? else {
        return Ok(json!({"roadmap":null,"defaults":defaults(c, lib, u, p, today)?}));
    };
    let changes = sync(c, lib, u, p, &rm, today, force)?;
    let rm = load(c, u, p.exam)?.ok_or_else(no_roadmap)?;
    type WeekRow = (
        i64,
        i64,
        String,
        String,
        String,
        String,
        String,
        Option<String>,
    );
    let weeks: Vec<WeekRow> = c
        .prepare_cached("SELECT id,week_index,start_date,end_date,phase,goals_json,status,review_json FROM roadmap_weeks WHERE roadmap_id=?1 ORDER BY week_index")?
        .query_map([rm.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))?
        .collect::<Result<_, _>>()?;
    let stats: HashMap<i64, [i64; 7]> = c
        .prepare_cached("SELECT week_id,COUNT(*),SUM(status='done'),SUM(minutes),SUM(CASE WHEN status='done' THEN minutes ELSE 0 END),SUM(status='missed'),SUM(status='skipped'),COALESCE(SUM(done_source='auto'),0) FROM roadmap_sessions WHERE roadmap_id=?1 GROUP BY week_id")?
        .query_map([rm.id], |r| Ok((r.get(0)?, [r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?])))?
        .collect::<Result<_, _>>()?;
    let mut total = [0i64; 7];
    let mut current = None;
    let mut out_weeks = Vec::new();
    let mut phases: Vec<Value> = Vec::new();
    let mut pace = Value::Null;
    for (id, index, start, end, phase, goals, status, review) in &weeks {
        let s = stats.get(id).copied().unwrap_or_default();
        for (t, v) in total.iter_mut().zip(s) {
            *t += v;
        }
        let (ds, de) = (day(start)?, day(end)?);
        let is_current = ds <= today && today <= de;
        if is_current {
            current = Some(index + 1);
            let due: i64 = c.query_row_cached(
                "SELECT COALESCE(SUM(minutes),0) FROM roadmap_sessions
                 WHERE week_id=?1 AND day<?2 AND status!='skipped'",
                params![id, today.to_string()],
                |r| r.get(0),
            )?;
            let remaining_days = days(today, de).filter(|date| rm.cap(*date) > 0).count();
            let behind = (due - s[3]).max(0);
            pace = json!({
                "minutes_due": due, "minutes_behind": behind,
                "extra_minutes_per_day": (remaining_days > 0 && behind > 0)
                    .then(|| (behind + remaining_days as i64 - 1) / remaining_days as i64),
                "weekly_budget": days(ds, de).map(|date| rm.cap(date)).sum::<u32>(),
            });
        }
        let review: Option<Value> = review.as_deref().map(serde_json::from_str).transpose()?;
        let goals: Value = serde_json::from_str(goals)?;
        let goals = if let Some(r) = review.as_ref().filter(|_| status == "done") {
            r["goals"].clone()
        } else if ds <= today {
            json!(with_progress(c, u, rm.exam, &goals, ds, de)?)
        } else {
            goals
        };
        let ph = Phase::parse(phase).unwrap_or(Phase::Skills);
        match phases.last_mut() {
            Some(last) if last["key"] == ph.key() => {
                last["end_week"] = json!(index + 1);
                last["end_date"] = json!(end);
                last["weeks"] = json!(last["weeks"].as_i64().unwrap_or(0) + 1);
            }
            _ => phases.push(json!({"key":ph.key(),"name_vi":ph.name_vi(),"note_vi":ph.note_vi(),"start_week":index + 1,"end_week":index + 1,"start_date":start,"end_date":end,"weeks":1})),
        }
        out_weeks.push(json!({
            "id": id, "index": index + 1, "start_date": start, "end_date": end,
            "phase": ph.key(), "phase_vi": ph.name_vi(), "status": status, "current": is_current,
            "goals": goals, "review": review,
            "sessions_total": s[0], "sessions_done": s[1], "minutes_planned": s[2], "minutes_done": s[3],
        }));
    }
    let mut today_list = sessions(
        c,
        "s.roadmap_id=?1 AND s.day=?2",
        params![rm.id, today.to_string()],
    )?;
    attach_tasks(c, lib, u, today_list.iter_mut().map(|s| &mut s["action"]))?;
    let skills = reports::skill_status(c, lib, u, p)?;
    let focus = skills.iter()
        .filter(|skill| rm.weights.weights.contains_key(skill.skill))
        .filter_map(|skill| skill.gap_norm.filter(|gap| *gap > 0.0).map(|gap| (skill, gap)))
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(skill, _)| json!({"skill":skill.skill,"label_vi":skill_vi(skill.skill),"estimate":skill.current,"target":skill.target}));
    let prediction = reports::prediction(p, &skills);
    Ok(json!({
        "roadmap": {
            "id": rm.id, "exam": rm.exam.as_str(), "start_date": rm.start.to_string(), "exam_date": rm.exam_date.to_string(),
            "target": rm.target, "weeks_total": weeks.len(), "days_remaining": (rm.exam_date - today).num_days().max(0),
            "availability": availability_json(&rm.avail, rm.exam, rm.target), "weights": rm.weights.weights, "weight_adjust": rm.weights.adjust,
            "version": rm.version, "created_at": rm.created_at, "updated_at": rm.updated_at,
        },
        "phases": phases,
        "weeks": out_weeks,
        "current_week": current,
        "today": today_list,
        "guidance": {"prediction":prediction,"focus":focus,"pace":pace,"today_budget":rm.cap(today)},
        "stats": {
            "sessions_total": total[0], "sessions_done": total[1], "minutes_planned": total[2], "minutes_done": total[3],
            "sessions_missed": total[4], "sessions_skipped": total[5], "auto_done": total[6], "manual_done": total[1] - total[6],
            "completion_pct": if total[0] > 0 { (total[1] * 1000 / total[0]) as f64 / 10.0 } else { 0.0 },
        },
        "sync": changes,
        "method_note_vi": match rm.exam { Exam::Hsk => &HSK_METHOD_NOTES[..], Exam::Jlpt => &JLPT_METHOD_NOTES[..], Exam::Topik => &TOPIK_METHOD_NOTES[..], Exam::Toeic | Exam::Ielts => &METHOD_NOTES[..] },
        "vocab_quota": vocab_quota_json(c, lib, u, &rm, today)?,
        "combined": combined_load(c, u, &rm, today)?,
        "gate_progress": gate_progress(c, u, rm.exam, exam_level(rm.exam, rm.target))?,
    }))
}

/// Same windows and thresholds as `gate_state`; `null` when no script gate applies.
fn gate_progress(c: &Connection, u: i64, exam: Exam, level: u8) -> rusqlite::Result<Value> {
    Ok(match exam {
        Exam::Hsk if level <= 3 => crate::zh::tones::gate_progress(c, u)?,
        Exam::Jlpt if level >= 4 => crate::ja::kana_drill::gate_progress(c, u)?,
        Exam::Topik => crate::ko::drill::gate_progress(c, u)?,
        _ => Value::Null,
    })
}

async fn get_roadmap(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let p = reports::require_profile(&tx, u)?;
    let out = overview(&tx, &s.library, u, &p, today(), false)?;
    tx.commit()?;
    Ok(Json(out))
}

async fn create(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<CreateInput>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let p = reports::require_profile(&tx, u)?;
    let today = today();
    create_roadmap(&tx, &s.library, u, &p, &i, today)?;
    let out = overview(&tx, &s.library, u, &p, today, false)?;
    tx.commit()?;
    Ok(Json(out))
}

async fn rebalance(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let p = reports::require_profile(&tx, u)?;
    load(&tx, u, p.exam)?.ok_or_else(no_roadmap)?;
    let out = overview(&tx, &s.library, u, &p, today(), true)?;
    tx.commit()?;
    Ok(Json(out))
}

#[derive(Deserialize)]
struct RangeQuery {
    from: Option<String>,
    to: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct CalendarDay {
    available_minutes: u32,
    date: String,
    is_exam_day: bool,
    other_minutes: i64,
    phase: Option<String>,
    phase_vi: Option<&'static str>,
    planned_minutes: i64,
    rest: bool,
    sessions: Vec<Session>,
    week_index: Option<i64>,
    weekday: u32,
}

/// Typed so the response is written straight from the rows; keys in the old alphabetical order.
#[derive(Serialize)]
pub(crate) struct Calendar {
    budget_minutes: Option<i64>,
    days: Vec<CalendarDay>,
    exam_date: String,
    from: String,
    start_date: String,
    to: String,
}

#[cfg(test)]
pub(crate) fn calendar_json(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    from: Option<&str>,
    to: Option<&str>,
    today: NaiveDate,
) -> Result<Value, ApiError> {
    Ok(serde_json::to_value(calendar_data(
        c, lib, u, p, from, to, today,
    )?)?)
}

pub(crate) fn calendar_data(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    from: Option<&str>,
    to: Option<&str>,
    today: NaiveDate,
) -> Result<Calendar, ApiError> {
    let from = from.map(parse_input_day).transpose()?.unwrap_or(today);
    let to = to
        .map(parse_input_day)
        .transpose()?
        .unwrap_or(from + Duration::days(13));
    if to < from || (to - from).num_days() > 61 {
        return Err(ApiError::bad_request(
            "Khoảng ngày from–to tối đa 62 ngày và to ≥ from",
        ));
    }
    let rm = load(c, u, p.exam)?.ok_or_else(no_roadmap)?;
    sync(c, lib, u, p, &rm, today, false)?;
    let phases: HashMap<i64, String> = c
        .prepare_cached("SELECT week_index,phase FROM roadmap_weeks WHERE roadmap_id=?1")?
        .query_map([rm.id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    // Minutes already planned by the user's roadmaps of other exams, for the combined budget.
    let other: HashMap<String, i64> = c
        .prepare_cached("SELECT s.day,SUM(s.minutes) FROM roadmap_sessions s JOIN roadmaps r ON r.id=s.roadmap_id AND r.user_id=s.user_id WHERE s.user_id=?1 AND r.exam<>?2 AND s.day>=?3 AND s.day<=?4 AND s.status IN ('planned','moved','done') GROUP BY s.day")?
        .query_map(
            params![u, rm.exam.as_str(), from.to_string(), to.to_string()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?
        .collect::<Result<_, _>>()?;
    let budget: Option<i64> = if other.is_empty() {
        None
    } else {
        c.query_row_cached(
            "SELECT MAX(daily_minutes) FROM exam_profiles WHERE user_id=?1",
            [u],
            |r| r.get(0),
        )?
    };
    let mut by_day: BTreeMap<String, Vec<Session>> = BTreeMap::new();
    let mut listed = session_list(
        c,
        "s.roadmap_id=?1 AND s.day>=?2 AND s.day<=?3",
        params![rm.id, from.to_string(), to.to_string()],
        session_of,
    )?;
    attach_tasks(c, lib, u, listed.iter_mut().map(|s| &mut s.action))?;
    for s in listed {
        by_day.entry(s.day.clone()).or_default().push(s);
    }
    let out: Vec<CalendarDay> = days(from, to)
        .map(|d| {
            let list = by_day.remove(&d.to_string()).unwrap_or_default();
            let planned: i64 = list
                .iter()
                .filter(|s| !matches!(s.status.as_str(), "missed" | "skipped"))
                .map(|s| s.minutes)
                .sum();
            let week = rm.week_of(d);
            let in_plan = d >= rm.start && d < rm.exam_date;
            let phase = phases.get(&week).filter(|_| in_plan);
            CalendarDay {
                date: d.to_string(),
                weekday: d.weekday().number_from_monday(),
                available_minutes: rm.cap(d),
                rest: rm.rest.contains(&d),
                is_exam_day: d == rm.exam_date,
                other_minutes: other.get(&d.to_string()).copied().unwrap_or(0),
                planned_minutes: planned,
                week_index: in_plan.then_some(week + 1),
                phase: phase.cloned(),
                phase_vi: phase.and_then(|p| Phase::parse(p)).map(Phase::name_vi),
                sessions: list,
            }
        })
        .collect();
    Ok(Calendar {
        from: from.to_string(),
        to: to.to_string(),
        start_date: rm.start.to_string(),
        exam_date: rm.exam_date.to_string(),
        budget_minutes: budget,
        days: out,
    })
}

async fn calendar(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<RangeQuery>,
) -> Result<Json<Calendar>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let p = reports::require_profile(&tx, u)?;
    let out = calendar_data(
        &tx,
        &s.library,
        u,
        &p,
        q.from.as_deref(),
        q.to.as_deref(),
        today(),
    )?;
    tx.commit()?;
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PatchInput {
    pub action: String,
    pub day: Option<String>,
}

pub(crate) fn patch_db(
    c: &Connection,
    u: i64,
    id: i64,
    i: &PatchInput,
    today: NaiveDate,
) -> Result<Value, ApiError> {
    let row: Option<(i64, String, i64)> = c
        .query_row(
            "SELECT roadmap_id,status,minutes FROM roadmap_sessions WHERE id=?1 AND user_id=?2",
            params![id, u],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (rm_id, status, minutes) = row.ok_or_else(ApiError::not_found)?;
    let rm = roadmap_row(c, "id=?1 AND user_id=?2", params![rm_id, u])?
        .ok_or_else(ApiError::not_found)?;
    let mut warning = None;
    match i.action.as_str() {
        "done" => {
            c.execute_cached("UPDATE roadmap_sessions SET status='done',done_source='manual',done_at=datetime('now') WHERE id=?1 AND user_id=?2 AND status!='done'", params![id, u])?;
        }
        "skip" | "move" if status == "done" => {
            return Err(ApiError::bad_request(
                "Buổi đã hoàn thành; hoàn tác (undo) trước",
            ));
        }
        "skip" => {
            c.execute_cached("UPDATE roadmap_sessions SET status='skipped',done_source=NULL,done_at=NULL WHERE id=?1 AND user_id=?2", params![id, u])?;
        }
        "undo" => {
            c.execute_cached("UPDATE roadmap_sessions SET status=CASE WHEN original_day IS NULL THEN 'planned' ELSE 'moved' END,done_source=NULL,done_at=NULL WHERE id=?1 AND user_id=?2", params![id, u])?;
        }
        "move" => {
            let d = parse_input_day(
                i.day
                    .as_deref()
                    .ok_or_else(|| ApiError::bad_request("Thiếu ngày cần dời tới"))?,
            )?;
            if d < today || d < rm.start || d >= rm.exam_date {
                return Err(ApiError::bad_request(
                    "Chỉ dời tới ngày từ hôm nay đến trước ngày thi",
                ));
            }
            let week: i64 = c
                .query_row(
                    "SELECT id FROM roadmap_weeks WHERE roadmap_id=?1 AND week_index=?2",
                    params![rm.id, rm.week_of(d)],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(|| ApiError::bad_request("Ngày nằm ngoài lộ trình"))?;
            let used: i64 = c.query_row_cached("SELECT COALESCE(SUM(minutes),0) FROM roadmap_sessions WHERE roadmap_id=?1 AND day=?2 AND id!=?3 AND status IN ('planned','moved','done')", params![rm.id, d.to_string(), id], |r| r.get(0))?;
            let limit = i64::from(rm.cap(d) * OVERLOAD_PCT / 100);
            if used + minutes > limit {
                warning = Some(format!(
                    "Ngày {d} sẽ có {} phút, vượt {}% thời gian rảnh ({} phút).",
                    used + minutes,
                    OVERLOAD_PCT,
                    rm.cap(d)
                ));
            }
            c.execute_cached("UPDATE roadmap_sessions SET status='moved',original_day=COALESCE(original_day,day),day=?1,week_id=?2,done_source=NULL,done_at=NULL WHERE id=?3 AND user_id=?4", params![d.to_string(), week, id, u])?;
        }
        _ => {
            return Err(ApiError::bad_request(
                "action là done, skip, move hoặc undo",
            ));
        }
    }
    c.execute_cached("UPDATE roadmaps SET version=version+1,updated_at=datetime('now') WHERE id=?1 AND user_id=?2", params![rm.id, u])?;
    let session = sessions(c, "s.id=?1 AND s.user_id=?2", params![id, u])?
        .pop()
        .ok_or_else(ApiError::not_found)?;
    Ok(json!({"session":session,"warning_vi":warning}))
}

async fn patch_session(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<PatchInput>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let mut out = patch_db(&tx, u, id, &i, today())?;
    attach_tasks(
        &tx,
        &s.library,
        u,
        std::iter::once(&mut out["session"]["action"]),
    )?;
    tx.commit()?;
    Ok(Json(out))
}

/// RFC 5545 TEXT escaping.
pub(crate) fn ics_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' => o.push_str("\\\\"),
            ';' => o.push_str("\\;"),
            ',' => o.push_str("\\,"),
            '\n' => o.push_str("\\n"),
            '\r' => {}
            c => o.push(c),
        }
    }
    o
}

/// Folds a content line at 75 octets without splitting a UTF-8 character.
pub(crate) fn ics_fold(line: &str) -> String {
    let mut out = String::with_capacity(line.len() + line.len() / 70 * 3);
    let mut len = 0;
    for ch in line.chars() {
        let n = ch.len_utf8();
        if len + n > 75 {
            out.push_str("\r\n ");
            len = 1;
        }
        out.push(ch);
        len += n;
    }
    out
}

pub(crate) struct IcsEvent {
    pub uid: String,
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
    pub all_day: bool,
    pub summary: String,
    pub description: String,
}

pub(crate) fn build_ics(
    name: &str,
    events: &[IcsEvent],
    stamp: NaiveDateTime,
    sequence: i64,
) -> String {
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_string(),
        "VERSION:2.0".into(),
        "PRODID:-//Exam English//Roadmap//VI".into(),
        "CALSCALE:GREGORIAN".into(),
        "METHOD:PUBLISH".into(),
        format!("X-WR-CALNAME:{}", ics_escape(name)),
    ];
    let stamp = stamp.format("%Y%m%dT%H%M%SZ");
    for e in events {
        lines.push("BEGIN:VEVENT".into());
        lines.push(format!("UID:{}", e.uid));
        lines.push(format!("DTSTAMP:{stamp}"));
        lines.push(format!("SEQUENCE:{sequence}"));
        if e.all_day {
            lines.push(format!("DTSTART;VALUE=DATE:{}", e.start.format("%Y%m%d")));
            lines.push(format!("DTEND;VALUE=DATE:{}", e.end.format("%Y%m%d")));
        } else {
            // Floating local time: the learner's calendar shows the hour they chose.
            lines.push(format!("DTSTART:{}", e.start.format("%Y%m%dT%H%M%S")));
            lines.push(format!("DTEND:{}", e.end.format("%Y%m%dT%H%M%S")));
        }
        lines.push(format!("SUMMARY:{}", ics_escape(&e.summary)));
        lines.push(format!("DESCRIPTION:{}", ics_escape(&e.description)));
        lines.push("END:VEVENT".into());
    }
    lines.push("END:VCALENDAR".into());
    let mut out = String::new();
    for l in lines {
        out.push_str(&ics_fold(&l));
        out.push_str("\r\n");
    }
    out
}

pub(crate) fn ics_body(c: &Connection, u: i64, rm: &Roadmap) -> Result<String, ApiError> {
    let start = NaiveTime::parse_from_str(&rm.avail.start_time, "%H:%M")
        .unwrap_or_else(|_| NaiveTime::from_hms_opt(19, 0, 0).unwrap_or_default());
    let list = sessions(
        c,
        "s.roadmap_id=?1 AND s.user_id=?2 AND s.status IN ('planned','moved','done')",
        params![rm.id, u],
    )?;
    let mut events = Vec::new();
    let mut cursor: Option<(String, NaiveDateTime)> = None;
    for s in &list {
        let d = day(s["day"].as_str().unwrap_or(""))?;
        let begin = match &cursor {
            Some((prev, t)) if prev == s["day"].as_str().unwrap_or("") => *t,
            _ => d.and_time(start),
        };
        let end = begin + Duration::minutes(s["minutes"].as_i64().unwrap_or(30));
        cursor = Some((d.to_string(), end));
        let page = s["action"]["page"].as_str().unwrap_or("dashboard");
        events.push(IcsEvent {
            uid: format!("roadmap-{}-session-{}@exam-english", rm.id, s["id"]),
            start: begin,
            end,
            all_day: false,
            summary: format!(
                "{} ({} phút)",
                s["title"].as_str().unwrap_or(""),
                s["minutes"]
            ),
            description: format!(
                "{} – {}\nGiai đoạn: {}\nMở trong ứng dụng: trang {page}\nTrạng thái: {}",
                s["skill_vi"].as_str().unwrap_or(""),
                s["activity_vi"].as_str().unwrap_or(""),
                s["phase_vi"].as_str().unwrap_or(""),
                s["status"].as_str().unwrap_or("")
            ),
        });
    }
    let exam_day = rm.exam_date.and_time(NaiveTime::MIN);
    events.push(IcsEvent {
        uid: format!("roadmap-{}-exam@exam-english", rm.id),
        start: exam_day,
        end: exam_day + Duration::days(1),
        all_day: true,
        summary: format!("Ngày thi {}", rm.exam.as_str().to_uppercase()),
        description: match rm.exam {
            Exam::Hsk => format!("Mục tiêu: HSK {}", hsk_level(rm.target)),
            Exam::Jlpt => format!("Mục tiêu: JLPT N{}", rm.target as u8),
            Exam::Topik => format!("Mục tiêu: TOPIK cấp {}", rm.target as u8),
            Exam::Toeic | Exam::Ielts => format!("Mục tiêu: {}", rm.target),
        },
    });
    Ok(build_ics(
        &format!("Lộ trình {}", rm.exam.as_str().to_uppercase()),
        &events,
        chrono::Utc::now().naive_utc(),
        rm.version,
    ))
}

async fn ics(State(s): State<AppState>, CurrentUser(u): CurrentUser) -> Result<Response, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let p = reports::require_profile(&tx, u)?;
    let rm = load(&tx, u, p.exam)?.ok_or_else(no_roadmap)?;
    sync(&tx, &s.library, u, &p, &rm, today(), false)?;
    let body = ics_body(&tx, u, &rm)?;
    tx.commit()?;
    Ok((
        [
            (
                header::CONTENT_TYPE,
                "text/calendar; charset=utf-8".to_string(),
            ),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"lo-trinh-{}.ics\"", rm.exam.as_str()),
            ),
        ],
        body,
    )
        .into_response())
}

/// Today's roadmap sessions for the dashboard plan; `None` without a roadmap for the current exam.
pub(crate) fn plan_today(c: &Connection, lib: &Library, u: i64) -> Result<Option<Value>, ApiError> {
    let Some(p) = reports::load_profile(c, u)? else {
        return Ok(None);
    };
    let Some(rm) = load(c, u, p.exam)? else {
        return Ok(None);
    };
    let today = today();
    if today < rm.start || today >= rm.exam_date {
        return Ok(None);
    }
    sync(c, lib, u, &p, &rm, today, false)?;
    let list = sessions(
        c,
        "s.roadmap_id=?1 AND s.day=?2",
        params![rm.id, today.to_string()],
    )?;
    let phase: Option<String> = c
        .query_row(
            "SELECT phase FROM roadmap_weeks WHERE roadmap_id=?1 AND week_index=?2",
            params![rm.id, rm.week_of(today)],
            |r| r.get(0),
        )
        .optional()?;
    let main = list
        .iter()
        .find(|s| {
            s["priority"] == 2 && reports::MAIN_SKILLS.contains(&s["skill"].as_str().unwrap_or(""))
        })
        .and_then(|s| s["skill"].as_str())
        .map(str::to_string);
    Ok(Some(json!({
        "roadmap_id": rm.id,
        "week_index": rm.week_of(today) + 1,
        "phase": phase,
        "phase_vi": phase.as_deref().and_then(Phase::parse).map(Phase::name_vi),
        "main_skill": main,
        "sessions": list,
    })))
}

type WeekGoals = (i64, String, String, String, String);

/// Roadmap goals around a report week (for the weekly report), without changing the roadmap.
pub(crate) fn weekly_context(
    c: &Connection,
    u: i64,
    p: &Prof,
    monday: NaiveDate,
    sunday: NaiveDate,
) -> Result<Value, ApiError> {
    let Some(rm) = load(c, u, p.exam)? else {
        return Ok(json!({}));
    };
    let today = today();
    let week_rows = |from: NaiveDate, to: NaiveDate| -> Result<Vec<WeekGoals>, ApiError> {
        Ok(c.prepare_cached("SELECT week_index,start_date,end_date,phase,goals_json FROM roadmap_weeks WHERE roadmap_id=?1 AND start_date<=?3 AND end_date>=?2 ORDER BY week_index")?
            .query_map(params![rm.id, from.to_string(), to.to_string()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?
            .collect::<Result<_, _>>()?)
    };
    let mut this = Vec::new();
    for (index, start, end, phase, goals) in week_rows(monday, sunday)? {
        let (ds, de) = (day(&start)?, day(&end)?);
        let goals: Value = serde_json::from_str(&goals)?;
        let goals = if ds <= today {
            json!(with_progress(c, u, rm.exam, &goals, ds, de)?)
        } else {
            goals
        };
        this.push(json!({"index":index + 1,"start_date":start,"end_date":end,"phase":phase,"phase_vi":Phase::parse(&phase).map(Phase::name_vi),"goals":goals}));
    }
    let (total, done): (i64, i64) = c.query_row_cached(
        "SELECT COUNT(*),COALESCE(SUM(status='done'),0) FROM roadmap_sessions WHERE roadmap_id=?1 AND day>=?2 AND day<=?3 AND status!='skipped'",
        params![rm.id, monday.to_string(), sunday.to_string()],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let next_monday = monday + Duration::days(7);
    let next = week_rows(next_monday, next_monday)?.into_iter().next().map(|(index, start, end, phase, goals)| {
        json!({"source":"roadmap","index":index + 1,"start_date":start,"end_date":end,"phase":phase,"phase_vi":Phase::parse(&phase).map(Phase::name_vi),
            "goals":serde_json::from_str::<Value>(&goals).unwrap_or(Value::Null)})
    });
    Ok(json!({
        "this_week": {"weeks": this, "sessions_total": total, "sessions_done": done,
            "completion_pct": if total > 0 { (done * 1000 / total) as f64 / 10.0 } else { 0.0 }},
        "next_week": next,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reports::tests::{fixture_library, user};

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn phases_scale_with_total_weeks() {
        use Phase::*;
        assert_eq!(phase_plan(1, false, false), vec![Timed]);
        assert_eq!(
            phase_plan(4, false, false),
            vec![Diagnostic, Skills, Timed, Taper]
        );
        assert_eq!(
            phase_plan(4, true, false),
            vec![Skills, Skills, Timed, Taper]
        );
        let p12 = phase_plan(12, false, false);
        assert_eq!(p12.len(), 12);
        assert_eq!(p12[0], Diagnostic);
        let n = |p: &[Phase], x: Phase| p.iter().filter(|y| **y == x).count();
        assert_eq!(
            (n(&p12, Foundation), n(&p12, Skills), n(&p12, Timed)),
            (3, 4, 3)
        );
        let p26 = phase_plan(26, false, false);
        assert_eq!(p26.len(), 26);
        assert_eq!(
            (n(&p26, Foundation), n(&p26, Skills), n(&p26, Timed)),
            (7, 10, 7)
        );
        assert_eq!(*p26.last().unwrap(), Taper);
        for starter in [false, true] {
            for w in 1..=52 {
                let p = phase_plan(w, false, starter);
                assert_eq!(p.len(), w as usize, "{w}");
                assert!(p.contains(&Timed), "{w}");
                // Phases never go backwards.
                assert!(
                    p.windows(2).all(|x| PHASES.iter().position(|y| *y == x[0])
                        <= PHASES.iter().position(|y| *y == x[1])),
                    "{w}"
                );
            }
        }
        // Low targets open with Khởi động; short plans keep it to 2–3 weeks.
        let s12 = phase_plan(12, false, true);
        assert_eq!(&s12[..3], &[Diagnostic, Starter, Starter]);
        assert_eq!(n(&s12, Starter), 2);
        assert_eq!(
            phase_plan(6, true, true),
            vec![Starter, Starter, Skills, Timed, Timed, Taper]
        );
        assert!(!phase_plan(26, false, false).contains(&Starter));
    }

    fn plan(exam: Exam, weeks: u32, weights: &[(&str, f64)]) -> Plan {
        let start = d("2027-01-04");
        Plan {
            exam,
            target: if exam == Exam::Toeic { 800.0 } else { 7.0 },
            start,
            exam_date: start + Duration::days(7 * i64::from(weeks)),
            days: [60, 60, 60, 60, 60, 100, 0],
            rest: HashSet::new(),
            phases: phase_plan(weeks, true, false),
            weights: weights.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
            diagnostic_done: true,
            sections: HashMap::new(),
            sw: false,
            new_per_day: 0,
            script_days: 0,
            gate_passed: true,
            script_weak: false,
            write_per_day: 0,
            kanji_per_day: 0,
            mock_ok: false,
            grammar_ok: false,
        }
    }

    #[test]
    fn weak_skills_get_more_main_sessions_and_days_fit_availability() {
        let p = plan(Exam::Toeic, 4, &[("listening", 4.0), ("reading", 0.6)]);
        let gens = generate(&p, p.start, &HashSet::new());
        let main = |s: &str| {
            gens.iter()
                .filter(|g| g.priority == 2 && g.skill == s)
                .count()
        };
        assert!(
            main("listening") > 3 * main("reading"),
            "{} vs {}",
            main("listening"),
            main("reading")
        );
        assert!(main("reading") > 0);
        assert!(gens.iter().all(|g| g.day.weekday() != chrono::Weekday::Sun));
        let mut per_day: HashMap<NaiveDate, u32> = HashMap::new();
        for g in &gens {
            *per_day.entry(g.day).or_default() += g.minutes;
        }
        for (day, m) in per_day {
            assert!(m <= p.cap(day) * OVERLOAD_PCT / 100, "{day}: {m}");
        }
        // Every timed week, odd skills weeks and the last one carry a general mock (mini or full).
        let weeks = (0..p.phases.len()).filter(|w| {
            *w + 1 == p.phases.len()
                || p.phases[*w] == Phase::Timed
                || (p.phases[*w] == Phase::Skills && w % 2 == 1)
        });
        assert_eq!(
            gens.iter()
                .filter(|g| g.skill == "general" && g.activity.starts_with("mock"))
                .count(),
            weeks.count()
        );
        assert!(gens.iter().any(|g| g.activity == "mock_full"));
        assert!(
            gens.iter()
                .filter(|g| g.activity.starts_with("mock") && g.skill == "general")
                .all(|g| (p.exam_date - g.day).num_days() >= 3)
        );
        // The last two days before the exam are light.
        let taper: u32 = gens
            .iter()
            .filter(|g| (p.exam_date - g.day).num_days() <= 2)
            .map(|g| g.minutes)
            .sum();
        assert!(taper <= 60, "{taper}");
        let goals = goals_for(
            p.exam,
            p.target,
            Phase::Skills,
            gens.iter()
                .filter(|g| g.week == 1)
                .map(|g| (g.skill, g.activity, g.minutes)),
        );
        assert!(goals.iter().any(|g| g["kind"] == "practice"
            && g["skill"] == "listening"
            && g["min_accuracy"] == 70));
        assert!(
            goals
                .iter()
                .any(|g| g["kind"] == "reviews" && g["count"].as_i64().unwrap() >= 100)
        );
        let ielts = plan(Exam::Ielts, 12, &[("writing", 3.0)]);
        let gens = generate(&ielts, ielts.start, &HashSet::new());
        let count = |s: &str| {
            gens.iter()
                .filter(|g| g.priority == 2 && g.skill == s)
                .count()
        };
        assert!(count("writing") > count("speaking"));
        let interleaved = gens.iter().filter(|g| g.priority == 2).collect::<Vec<_>>();
        assert!(
            interleaved
                .windows(3)
                .all(|w| !(w[0].skill == w[1].skill && w[1].skill == w[2].skill))
        );
        let weights = compute_weights(
            Exam::Ielts,
            7.0,
            &[reports::SkillStatus {
                skill: "writing",
                current: Some(5.0),
                source: "heuristic_band",
                samples: 3,
                target: Some(7.0),
                gap: Some(2.0),
                gap_norm: Some(2.0),
                accuracy: None,
            }],
            &BTreeMap::new(),
        );
        assert_eq!(weights["writing"], 4.0);
        assert_eq!(weights["reading"], 1.0);
    }

    #[test]
    fn missed_sessions_move_within_overload_limit_and_drop_low_priority() {
        let today = d("2027-01-04");
        let cap = |_d: NaiveDate| 60;
        let slot = |id, day: NaiveDate, minutes, priority| Slot {
            id,
            day,
            minutes,
            priority,
        };
        let planned = vec![
            slot(10, today, 40, 2),
            slot(11, today, 20, 1),
            slot(12, today + Duration::days(1), 60, 2),
        ];
        let yesterday = today - Duration::days(1);
        let missed = vec![
            slot(1, yesterday, 15, 2),
            slot(2, yesterday, 20, 1),
            slot(3, yesterday, 60, 3),
        ];
        let out = reschedule(&missed, &planned, cap, today, today + Duration::days(1));
        // The mock (priority 3) displaces the low-priority planned session; 60×130% = 78 minutes/day.
        assert_eq!(out.moves[0], (3, today));
        assert!(out.bumped.contains(&11) && out.bumped.contains(&10));
        // 60 + 15 still fits in 78 minutes; the low-priority one has no room and is dropped.
        assert_eq!(out.moves[1], (1, today));
        assert_eq!(out.dropped, vec![2]);
        // Plenty of room: everything moves to the first day.
        let out = reschedule(&missed[..1], &[], cap, today, today + Duration::days(6));
        assert_eq!(
            out,
            Outcome {
                moves: vec![(1, today)],
                dropped: vec![],
                bumped: vec![]
            }
        );
        // Nothing beyond the exam.
        let out = reschedule(&missed[..1], &[], cap, today, today - Duration::days(1));
        assert_eq!(out.dropped, vec![1]);
    }

    #[test]
    fn ics_escapes_folds_and_uses_crlf() {
        let start = d("2027-01-04").and_hms_opt(19, 0, 0).unwrap();
        let long =
            "Luyện nghe Part 3 – hội thoại; dự đoán, trả lời\\đối chiếu transcript ".repeat(4);
        let body = build_ics(
            "Lộ trình, TOEIC",
            &[IcsEvent {
                uid: "roadmap-1-session-2@exam-english".into(),
                start,
                end: start + Duration::minutes(45),
                all_day: false,
                summary: "Nghe; Part 3, drill".into(),
                description: format!("{long}\ndòng 2"),
            }],
            start,
            3,
        );
        assert!(body.ends_with("END:VCALENDAR\r\n"));
        assert!(!body.replace("\r\n", "").contains('\n'), "bare LF");
        assert!(body.split("\r\n").all(|l| l.len() <= 75));
        assert!(body.contains("SUMMARY:Nghe\\; Part 3\\, drill\r\n"));
        assert!(body.contains("X-WR-CALNAME:Lộ trình\\, TOEIC"));
        assert!(body.contains("DTSTART:20270104T190000\r\nDTEND:20270104T194500"));
        assert!(body.contains("SEQUENCE:3"));
        let unfolded = body.replace("\r\n ", "");
        let desc = unfolded
            .lines()
            .find(|l| l.starts_with("DESCRIPTION:"))
            .unwrap();
        assert_eq!(
            desc,
            format!(
                "DESCRIPTION:{}\\ndòng 2",
                long.replace('\\', "\\\\")
                    .replace(';', "\\;")
                    .replace(',', "\\,")
            )
        );
        assert!(body.split("\r\n").filter(|l| l.starts_with(' ')).count() >= 3);
    }

    #[test]
    fn roadmap_is_private_auto_completes_and_feeds_plan() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let lib = fixture_library();
        let mut conn = db.conn();
        let c = conn.transaction().unwrap();
        let a = user(&c, "a", "toeic", 800.0);
        let b = user(&c, "b", "toeic", 800.0);
        c.execute_cached(
            "UPDATE exam_profiles SET diagnostic_done=1 WHERE user_id=?1",
            [a],
        )
        .unwrap();
        let today = today();
        let p = reports::require_profile(&c, a).unwrap();
        let bad = |i: CreateInput| create_roadmap(&c, &lib, a, &p, &i, today).unwrap_err().0;
        assert_eq!(
            bad(CreateInput {
                weeks: Some(53),
                ..Default::default()
            }),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            bad(CreateInput {
                exam_date: Some(today.to_string()),
                ..Default::default()
            }),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            bad(CreateInput {
                availability: Some([("mon".to_string(), 5)].into()),
                ..Default::default()
            }),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            bad(CreateInput {
                availability: Some([("mon".to_string(), 0)].into()),
                ..Default::default()
            }),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            bad(CreateInput {
                start_time: Some("25:00".into()),
                ..Default::default()
            }),
            StatusCode::BAD_REQUEST
        );
        let input = CreateInput {
            weeks: Some(12),
            availability: Some(WEEKDAYS.iter().map(|d| (d.to_string(), 60)).collect()),
            ..Default::default()
        };
        create_roadmap(&c, &lib, a, &p, &input, today).unwrap();
        let o = overview(&c, &lib, a, &p, today, false).unwrap();
        assert_eq!(o["roadmap"]["weeks_total"], 12);
        assert_eq!(o["phases"][0]["key"], "foundation");
        assert_eq!(o["weeks"][0]["status"], "active");
        let main = o["today"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["priority"] == 2)
            .unwrap()
            .clone();
        assert_eq!(main["skill"], "listening");
        assert_eq!(main["activity"], "adaptive");
        assert_eq!(main["status"], "planned");
        c.execute_cached("INSERT INTO attempts(user_id,kind,exam,skill,section,started_at,finished_at,total,correct) VALUES(?1,'practice','toeic','listening','part2',datetime('now'),datetime('now'),5,4)", [a]).unwrap();
        let main_status = |cal: &Value| {
            cal["days"][0]["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .find(|s| s["id"] == main["id"])
                .unwrap()["status"]
                .clone()
        };
        // Five questions are not the dose of a planned block (EFFECTIVENESS_PLAN.md §2.1).
        let cal = calendar_json(&c, &lib, a, &p, None, None, today).unwrap();
        assert_eq!(main_status(&cal), "planned");
        // 80% of the planned minutes on the practice page complete it.
        let seconds = main["minutes"].as_i64().unwrap() * 48;
        c.execute_cached("INSERT INTO study_time_page(user_id,day,lang,page,seconds) VALUES(?1,?2,'en','practice',?3)", params![a, today.to_string(), seconds]).unwrap();
        let cal = calendar_json(&c, &lib, a, &p, None, None, today).unwrap();
        let s = cal["days"][0]["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["id"] == main["id"])
            .unwrap()
            .clone();
        assert_eq!(
            (s["status"].as_str(), s["done_source"].as_str()),
            (Some("done"), Some("auto"))
        );
        // The same attempt cannot complete a second session.
        assert_eq!(
            cal["days"][0]["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|s| s["status"] == "done")
                .count(),
            1
        );
        assert!(
            calendar_json(
                &c,
                &lib,
                a,
                &p,
                Some(&today.to_string()),
                Some(&(today + Duration::days(62)).to_string()),
                today
            )
            .is_err()
        );
        let other = reports::require_profile(&c, b).unwrap();
        assert!(overview(&c, &lib, b, &other, today, false).unwrap()["roadmap"].is_null());
        let id = main["id"].as_i64().unwrap();
        let patch = |u, action: &str, day: Option<String>| {
            patch_db(
                &c,
                u,
                id,
                &PatchInput {
                    action: action.into(),
                    day,
                },
                today,
            )
        };
        assert_eq!(patch(b, "done", None).unwrap_err().0, StatusCode::NOT_FOUND);
        assert_eq!(
            patch(a, "move", Some((today + Duration::days(1)).to_string()))
                .unwrap_err()
                .0,
            StatusCode::BAD_REQUEST
        );
        patch(a, "undo", None).unwrap();
        let moved = patch(a, "move", Some((today + Duration::days(1)).to_string())).unwrap();
        assert_eq!(moved["session"]["status"], "moved");
        assert_eq!(moved["session"]["original_day"], today.to_string());
        assert!(moved["warning_vi"].is_string());
        assert_eq!(
            patch(a, "move", Some((today - Duration::days(1)).to_string()))
                .unwrap_err()
                .0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            patch(a, "done", None).unwrap()["session"]["done_source"],
            "manual"
        );
        assert_eq!(
            patch(a, "fly", None).unwrap_err().0,
            StatusCode::BAD_REQUEST
        );
        let plan = plan_today(&c, &lib, a).unwrap().unwrap();
        assert_eq!(plan["phase"], "foundation");
        assert!(plan_today(&c, &lib, b).unwrap().is_none());
        let rm = load(&c, a, Exam::Toeic).unwrap().unwrap();
        let body = ics_body(&c, a, &rm).unwrap();
        assert!(body.contains(&format!("UID:roadmap-{}-session-", rm.id)));
        assert!(body.contains("DTSTART;VALUE=DATE:"));
        let rebalanced = overview(&c, &lib, a, &p, today, true).unwrap();
        assert_eq!(rebalanced["sync"]["regenerated"], true);
        assert!(
            rebalanced["roadmap"]["version"].as_i64().unwrap()
                > o["roadmap"]["version"].as_i64().unwrap()
        );
        // Recreating replaces the old plan; user deletion cascades.
        create_roadmap(
            &c,
            &lib,
            a,
            &p,
            &CreateInput {
                weeks: Some(4),
                ..Default::default()
            },
            today,
        )
        .unwrap();
        assert_eq!(
            c.query_row_cached("SELECT COUNT(*) FROM roadmaps WHERE user_id=?1", [a], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        c.execute_cached("DELETE FROM users WHERE id=?1", [a])
            .unwrap();
        assert_eq!(
            c.query_row_cached("SELECT COUNT(*) FROM roadmap_sessions", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn past_sessions_are_moved_and_weeks_reviewed() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let lib = fixture_library();
        let mut conn = db.conn();
        let c = conn.transaction().unwrap();
        let a = user(&c, "a", "toeic", 800.0);
        let p = reports::require_profile(&c, a).unwrap();
        let start = today() - Duration::days(9);
        create_roadmap(
            &c,
            &lib,
            a,
            &p,
            &CreateInput {
                weeks: Some(6),
                ..Default::default()
            },
            start,
        )
        .unwrap();
        let rm = load(&c, a, Exam::Toeic).unwrap().unwrap();
        let changes = sync(&c, &lib, a, &p, &rm, today(), false).unwrap();
        assert_eq!(changes["weeks_reviewed"], true);
        let review: String = c
            .query_row(
                "SELECT review_json FROM roadmap_weeks WHERE roadmap_id=?1 AND week_index=0",
                [rm.id],
                |r| r.get(0),
            )
            .unwrap();
        assert!(review.contains("needs_more"));
        let stale: i64 = c.query_row_cached("SELECT COUNT(*) FROM roadmap_sessions WHERE roadmap_id=?1 AND status IN ('planned','moved') AND day<?2", params![rm.id, today().to_string()], |r| r.get(0)).unwrap();
        assert_eq!(stale, 0);
        let moved: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM roadmap_sessions WHERE roadmap_id=?1 AND status='moved'",
                [rm.id],
                |r| r.get(0),
            )
            .unwrap();
        assert!(moved > 0);
        let over: i64 = c.query_row_cached("SELECT COUNT(*) FROM (SELECT day,SUM(minutes) m FROM roadmap_sessions WHERE roadmap_id=?1 AND status IN ('planned','moved') GROUP BY day HAVING m>?2)", params![rm.id, p.daily_minutes * 13 / 10], |r| r.get(0)).unwrap();
        assert_eq!(over, 0);
    }

    #[test]
    fn toeic_speaking_writing_is_opt_in_and_separate_from_lr() {
        let mut p = plan(Exam::Toeic, 6, &[("listening", 2.0), ("reading", 2.0)]);
        let count = |gens: &[Gen], s: &str| {
            gens.iter()
                .filter(|g| g.skill == s && g.priority == 2)
                .count()
        };
        let off = generate(&p, p.start, &HashSet::new());
        assert_eq!(count(&off, "writing") + count(&off, "speaking"), 0);
        p.sw = true;
        let on = generate(&p, p.start, &HashSet::new());
        let (w, s_, l) = (
            count(&on, "writing"),
            count(&on, "speaking"),
            count(&on, "listening"),
        );
        assert!(w > 0 && s_ > 0 && l > w, "{w} {s_} {l}");
        assert!(
            on.iter().any(|g| g.activity == "writing_task"
                && g.payload["action"]["params"]["exam"] == "toeic")
        );
        let goals = goals_for(
            Exam::Toeic,
            800.0,
            Phase::Skills,
            [("writing", "writing_task", 30)],
        );
        assert!(
            goals[0]["label_vi"]
                .as_str()
                .unwrap()
                .contains("không tính vào điểm L&R")
        );
    }

    #[test]
    fn speaking_writing_flag_is_stored_and_ielts_ignores_it() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let lib = fixture_library();
        let mut conn = db.conn();
        let c = conn.transaction().unwrap();
        let (a, b) = (user(&c, "a", "toeic", 800.0), user(&c, "b", "ielts", 7.0));
        let input = CreateInput {
            weeks: Some(6),
            include_speaking_writing: Some(true),
            ..Default::default()
        };
        let pa = reports::require_profile(&c, a).unwrap();
        create_roadmap(&c, &lib, a, &pa, &input, today()).unwrap();
        assert!(
            load(&c, a, Exam::Toeic)
                .unwrap()
                .unwrap()
                .avail
                .include_speaking_writing
        );
        let n: i64 = c.query_row_cached("SELECT COUNT(*) FROM roadmap_sessions WHERE user_id=?1 AND activity IN ('writing_task','speaking_task')", [a], |r| r.get(0)).unwrap();
        assert!(n > 0);
        let pb = reports::require_profile(&c, b).unwrap();
        create_roadmap(&c, &lib, b, &pb, &input, today()).unwrap();
        assert!(
            !load(&c, b, Exam::Ielts)
                .unwrap()
                .unwrap()
                .avail
                .include_speaking_writing
        );
    }

    fn hsk_plan(level: f64, weeks: u32, new_per_day: u32, sw: bool) -> Plan {
        let mut p = plan(Exam::Hsk, weeks, &[]);
        p.target = level;
        p.new_per_day = new_per_day;
        p.sw = sw;
        p
    }

    #[test]
    fn hsk_main_skills_follow_the_level() {
        assert_eq!(
            main_skills(Exam::Hsk, 1.0),
            ["listening", "reading", "vocabulary"]
        );
        for level in [2.0, 3.0] {
            assert_eq!(
                main_skills(Exam::Hsk, level),
                ["listening", "reading", "writing", "vocabulary"]
            );
        }
        for level in [4.0, 6.0, 9.0] {
            assert_eq!(
                main_skills(Exam::Hsk, level),
                ["listening", "reading", "writing"]
            );
        }
        // English plans do not depend on the target.
        assert_eq!(main_skills(Exam::Toeic, 990.0), ["listening", "reading"]);
        assert_eq!(main_skills(Exam::Ielts, 7.0), reports::MAIN_SKILLS);
        assert!(speaking_opt_in(Exam::Hsk, 3.0) && !speaking_opt_in(Exam::Hsk, 2.0));
        let start = d("2027-01-04");
        assert_eq!(
            new_words_per_day(1000, start, start + Duration::days(50)),
            20
        );
        assert_eq!(
            new_words_per_day(1001, start, start + Duration::days(50)),
            21
        );
        assert_eq!(new_words_per_day(0, start, start + Duration::days(50)), 0);
        assert_eq!(new_words_per_day(-5, start, start + Duration::days(5)), 0);
        assert_eq!(new_words_per_day(7, start, start), 7);
    }

    #[test]
    fn hsk_plan_spreads_new_words_and_skips_english_only_activities() {
        let p = hsk_plan(3.0, 6, 20, false);
        let gens = generate(&p, p.start, &HashSet::new());
        let new: Vec<&Gen> = gens.iter().filter(|g| g.activity == "new_words").collect();
        assert!(!new.is_empty());
        // Up to HSK3 the new words are the vocabulary main session.
        assert!(
            new.iter()
                .all(|g| g.skill == "vocabulary" && g.priority == 2)
        );
        assert!(new[0].title.contains("từ)"), "{}", new[0].title);
        let total: u64 = new
            .iter()
            .map(|g| g.payload["new_words"].as_u64().unwrap())
            .sum();
        let days = (p.exam_date - p.start).num_days() as u64;
        // Rest days carry over, so the plan covers the quota up to the last word session.
        assert!(total <= 20 * days && total >= 20 * (days - 14), "{total}");
        assert_eq!(
            new[0].payload["action"]["params"]["new_words"],
            new[0].payload["new_words"]
        );
        for g in &gens {
            assert!(
                !matches!(
                    g.activity,
                    "youtube" | "extensive" | "grammar" | "mock_mini" | "mock_full" | "diagnostic"
                ),
                "{}",
                g.activity
            );
            assert_ne!(g.skill, "speaking");
        }
        // HSK3 writing is objective practice on the level's sections.
        let writing: Vec<&Gen> = gens
            .iter()
            .filter(|g| g.skill == "writing" && g.priority == 2)
            .collect();
        assert!(!writing.is_empty());
        assert!(writing.iter().all(|g| g.activity != "writing_task"
            && matches!(
                g.payload["section"].as_str(),
                Some("w_pinyin" | "w_sentence")
            )));
        let goals = goals_for(
            Exam::Hsk,
            3.0,
            Phase::Foundation,
            [("vocabulary", "tones", 15), ("vocabulary", "new_words", 30)],
        );
        assert_eq!(goals[0]["kind"], "tones");
        assert_eq!(goals.last().unwrap()["count"], 45);

        // HSK4 has no vocabulary main skill: new words ride on the daily word block,
        // writing becomes production tasks and HSKK speaking appears only when chosen.
        let p4 = hsk_plan(4.0, 6, 10, true);
        let gens = generate(&p4, p4.start, &HashSet::new());
        assert!(
            gens.iter()
                .filter(|g| g.activity == "new_words")
                .all(|g| g.priority == 1)
        );
        assert!(gens.iter().any(|g| g.activity == "new_words"));
        assert!(
            gens.iter()
                .filter(|g| g.skill == "writing" && g.priority == 2)
                .all(|g| {
                    g.activity == "writing_task"
                        && matches!(
                            g.payload["section"].as_str(),
                            Some("w_sentence" | "w_short")
                        )
                })
        );
        let speaking: Vec<&Gen> = gens
            .iter()
            .filter(|g| g.skill == "speaking" && g.priority == 2)
            .collect();
        assert!(!speaking.is_empty());
        assert!(speaking.iter().all(|g| matches!(
            g.payload["section"].as_str(),
            Some("s_retell" | "s_picture" | "s_answer")
        )));
        let goals = goals_for(
            Exam::Hsk,
            4.0,
            Phase::Skills,
            [("speaking", "speaking_task", 20)],
        );
        assert!(goals[0]["label_vi"].as_str().unwrap().contains("HSKK"));
        // HSK1 never schedules speaking, even when asked.
        let p1 = hsk_plan(1.0, 4, 0, true);
        let gens = generate(&p1, p1.start, &HashSet::new());
        assert!(
            gens.iter()
                .all(|g| g.skill != "speaking" && g.skill != "writing")
        );
        assert!(gens.iter().all(|g| g.activity != "new_words"));
    }

    #[test]
    fn two_languages_over_the_daily_budget_warn_and_stay_private() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let lib = fixture_library();
        let mut conn = db.conn();
        let c = conn.transaction().unwrap();
        let a = user(&c, "a", "toeic", 800.0);
        let b = user(&c, "b", "toeic", 800.0);
        let every = |m: u32| -> BTreeMap<String, u32> {
            WEEKDAYS.iter().map(|d| (d.to_string(), m)).collect()
        };
        let input = |m| CreateInput {
            weeks: Some(4),
            availability: Some(every(m)),
            ..Default::default()
        };
        let today = today();
        for u in [a, b] {
            let p = reports::require_profile(&c, u).unwrap();
            create_roadmap(&c, &lib, u, &p, &input(60), today).unwrap();
        }
        // One roadmap: nothing to compare.
        let pa = reports::require_profile(&c, a).unwrap();
        assert!(overview(&c, &lib, a, &pa, today, false).unwrap()["combined"].is_null());
        crate::db::set_profile(&c, a, "hsk", 2.0, 30);
        let ph = reports::require_profile(&c, a).unwrap();
        assert_eq!(ph.exam, Exam::Hsk);
        create_roadmap(&c, &lib, a, &ph, &input(40), today).unwrap();
        let o = overview(&c, &lib, a, &ph, today, false).unwrap();
        let combined = &o["combined"];
        assert_eq!(combined["other_exams"], json!(["toeic"]));
        // Budget is the largest daily_minutes among the profiles (TOEIC 30 from `user`, HSK 30).
        assert_eq!(combined["budget_minutes"], 30);
        assert!(combined["overloaded_days"].as_i64().unwrap() > 0);
        assert!(combined["warning_vi"].as_str().unwrap().contains("TOEIC"));
        assert!(o["vocab_quota"]["per_day"].is_number());
        assert_eq!(o["roadmap"]["exam"], "hsk");
        assert!(o["method_note_vi"][1].as_str().unwrap().contains("HSK1"));
        let cal = calendar_json(&c, &lib, a, &ph, None, None, today).unwrap();
        assert_eq!(cal["budget_minutes"], 30);
        assert!(
            cal["days"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["other_minutes"].as_i64().unwrap() > 0)
        );
        // Each exam keeps its own roadmap, calendar and ICS feed.
        let rm_hsk = load(&c, a, Exam::Hsk).unwrap().unwrap();
        let rm_toeic = load(&c, a, Exam::Toeic).unwrap().unwrap();
        assert_ne!(rm_hsk.id, rm_toeic.id);
        let ics = ics_body(&c, a, &rm_hsk).unwrap();
        assert!(ics.contains("X-WR-CALNAME:Lộ trình HSK"));
        assert!(ics.contains("Mục tiêu: HSK 2"));
        assert!(!ics.contains(&format!("roadmap-{}-", rm_toeic.id)));
        // Another learner's roadmaps never count toward this budget.
        let pb = reports::require_profile(&c, b).unwrap();
        assert!(overview(&c, &lib, b, &pb, today, false).unwrap()["combined"].is_null());
        let cal_b = calendar_json(&c, &lib, b, &pb, None, None, today).unwrap();
        assert!(cal_b["budget_minutes"].is_null());
        assert!(
            cal_b["days"]
                .as_array()
                .unwrap()
                .iter()
                .all(|d| d["other_minutes"] == 0)
        );
    }

    fn by_day(gens: &[Gen]) -> BTreeMap<NaiveDate, Vec<&Gen>> {
        let mut m: BTreeMap<NaiveDate, Vec<&Gen>> = BTreeMap::new();
        for g in gens {
            m.entry(g.day).or_default().push(g);
        }
        m
    }

    #[test]
    fn toeic_schedules_dictation_and_keeps_daily_minutes() {
        let mut p = plan(Exam::Toeic, 8, &[("listening", 1.0), ("reading", 1.0)]);
        p.days = [60; 7];
        let gens = generate(&p, p.start, &HashSet::new());
        for (w, phase) in p.phases.iter().enumerate() {
            if matches!(phase, Phase::Foundation | Phase::Skills) {
                let n = gens
                    .iter()
                    .filter(|g| g.week == w && g.activity == "dictation")
                    .count();
                assert!(n >= 2, "week {w}: {n} dictation");
            }
        }
        let dict = gens.iter().find(|g| g.activity == "dictation").unwrap();
        assert_eq!(dict.skill, "listening");
        assert_eq!(dict.payload["action"]["params"]["dictation"], true);
        // Support drills come out of the day, never on top of it.
        for (d, list) in by_day(&gens) {
            let total: u32 = list.iter().map(|g| g.minutes).sum();
            if !list.iter().any(|g| g.priority == 3) && (p.exam_date - d).num_days() > 2 {
                assert_eq!(total, 60, "{d}");
            }
        }
        // Mocks: every timed week, odd skills weeks and the last week.
        // 60-minute days sit a 40-minute mini instead of the 120-minute full paper.
        let mocks = gens
            .iter()
            .filter(|g| g.priority == 3 && g.activity.starts_with("mock"))
            .count();
        let expected = (0..p.phases.len())
            .filter(|w| {
                *w + 1 == p.phases.len()
                    || p.phases[*w] == Phase::Timed
                    || (p.phases[*w] == Phase::Skills && w % 2 == 1)
            })
            .count();
        assert_eq!(mocks, expected);
    }

    #[test]
    fn dose_needs_questions_at_pace_or_most_of_the_minutes() {
        assert_eq!(dose_covered(5, 1.0, 0, &[35]), 0);
        assert_eq!(dose_covered(35, 1.0, 0, &[35]), 1);
        assert_eq!(dose_covered(18, 0.5, 0, &[35]), 1);
        assert_eq!(dose_covered(0, 1.0, 35 * 48, &[35]), 1);
        assert_eq!(dose_covered(0, 1.0, 35 * 48 - 1, &[35]), 0);
        // Two sessions of a class need the dose of both, in plan order.
        assert_eq!(dose_covered(40, 1.0, 0, &[35, 20]), 1);
        assert_eq!(dose_covered(55, 1.0, 0, &[35, 20]), 2);
    }

    #[test]
    fn short_and_45_minute_days_keep_new_words_and_a_follow_up() {
        for exam in [Exam::Toeic, Exam::Ielts] {
            for minutes in [25u32, 45, 60] {
                let mut p = plan(exam, 8, &[("listening", 1.0), ("reading", 1.0)]);
                p.days = [minutes; 7];
                p.new_per_day = 5;
                let gens = generate(&p, p.start, &HashSet::new());
                for (w, phase) in p.phases.iter().enumerate() {
                    if !matches!(phase, Phase::Foundation | Phase::Skills) {
                        continue;
                    }
                    let days = |f: &dyn Fn(&Gen) -> bool| {
                        gens.iter()
                            .filter(|g| g.week == w && f(g))
                            .map(|g| g.day)
                            .collect::<HashSet<_>>()
                            .len()
                    };
                    let words = days(&|g| g.activity == "new_words");
                    assert!(
                        words >= 2,
                        "{exam:?} {minutes}m week {w}: {words} word days"
                    );
                    if minutes >= 45 {
                        let follow = days(&|g| {
                            g.priority == 1
                                && g.minutes >= 10
                                && matches!(
                                    g.activity,
                                    "error_review" | "grammar" | "youtube" | "extensive"
                                )
                        });
                        assert!(follow >= 3, "{exam:?} {minutes}m week {w}: {follow}");
                    }
                    if minutes == 45 {
                        assert!(
                            days(&|g| g.activity == "error_review") >= 1,
                            "{exam:?} week {w}"
                        );
                    }
                }
                // The word session opens the courses the quota counts (TOEIC 800: NEW TOEIC).
                let new = gens.iter().find(|g| g.activity == "new_words").unwrap();
                assert_eq!(
                    new.payload["action"]["params"]["course_ids"],
                    json!(method::recommended_courses(exam, p.target))
                );
            }
        }
    }

    #[test]
    fn ielts_rewrites_after_writing_and_speaks_for_fluency_weekly() {
        let mut p = plan(
            Exam::Ielts,
            8,
            &[
                ("listening", 1.0),
                ("reading", 1.0),
                ("writing", 2.0),
                ("speaking", 2.0),
            ],
        );
        p.days = [90; 7];
        let gens = generate(&p, p.start, &HashSet::new());
        let writing: Vec<&Gen> = gens
            .iter()
            .filter(|g| g.activity == "writing_task" && g.payload["diagnostic"].is_null())
            .collect();
        assert!(!writing.is_empty());
        let revisions: Vec<&Gen> = gens.iter().filter(|g| g.activity == "revision").collect();
        assert!(!revisions.is_empty());
        for r in &revisions {
            assert!(
                writing
                    .iter()
                    .any(|w| w.day < r.day && (r.day - w.day).num_days() <= 2),
                "{}",
                r.day
            );
        }
        for w in 0..p.phases.len() {
            let speaking: Vec<&Gen> = gens
                .iter()
                .filter(|g| g.week == w && g.activity == "speaking_task")
                .collect();
            let fluent = speaking
                .iter()
                .filter(|g| g.payload["fluency"] == true)
                .count();
            assert_eq!(fluent, usize::from(!speaking.is_empty()), "week {w}");
        }
    }

    #[test]
    fn toeic_rewrites_longer_texts_and_repeats_the_opinion_task() {
        let mut p = plan(Exam::Toeic, 10, &[("listening", 1.0), ("reading", 1.0)]);
        p.sw = true;
        p.days = [90; 7];
        let gens = generate(&p, p.start, &HashSet::new());
        let long: Vec<&Gen> = gens
            .iter()
            .filter(|g| g.activity == "writing_task" && g.payload["section"] != "w_picture")
            .collect();
        let revisions: Vec<&Gen> = gens.iter().filter(|g| g.activity == "revision").collect();
        assert!(!revisions.is_empty());
        for r in &revisions {
            assert!(
                long.iter()
                    .any(|w| w.day < r.day && (r.day - w.day).num_days() <= 2),
                "{}",
                r.day
            );
        }
        let fluent: Vec<&Gen> = gens
            .iter()
            .filter(|g| g.payload["fluency"] == true)
            .collect();
        assert!(!fluent.is_empty());
        for g in &fluent {
            assert_eq!(g.payload["section"], "s_opinion");
            assert_eq!(
                g.payload["action"]["params"]["rounds_sec"],
                json!([90, 60, 45])
            );
        }
    }

    #[test]
    fn hsk_tone_gate_days_come_first_and_drop_once_passed() {
        let mut p = hsk_plan(1.0, 6, 10, false);
        assert!(!p.phases.contains(&Phase::Foundation));
        p.script_days = 14;
        p.gate_passed = false;
        let gens = generate(&p, p.start, &HashSet::new());
        let gate_end = p.start + Duration::days(14);
        for (d, list) in by_day(&gens).into_iter().filter(|(d, _)| *d < gate_end) {
            assert!(list.iter().any(|g| g.activity == "tones"), "{d}");
            let words: u64 = list
                .iter()
                .filter_map(|g| g.payload["new_words"].as_u64())
                .sum();
            assert!(
                words <= u64::from(method::GATE_NEW_WORDS) * 2,
                "{d}: {words}"
            );
        }
        // HSK1 not yet through the gate keeps a tone drill every day.
        let later = gens
            .iter()
            .filter(|g| g.day >= gate_end && g.activity == "tones")
            .count();
        assert!(later >= 15, "{later}");
        p.script_days = 0;
        p.gate_passed = true;
        let passed = generate(&p, p.start, &HashSet::new());
        assert!(!passed.iter().any(|g| g.payload["gate"] == true));
        for w in 0..p.phases.len() {
            let n = passed
                .iter()
                .filter(|g| g.week == w && g.activity == "tones")
                .count();
            assert!(n <= 2, "week {w}: {n}");
        }
    }

    #[test]
    fn hsk3_handwriting_and_mocks_follow_the_plan() {
        let mut p = hsk_plan(3.0, 8, 10, false);
        p.write_per_day = 6;
        p.mock_ok = true;
        let gens = generate(&p, p.start, &HashSet::new());
        let hw: Vec<&Gen> = gens
            .iter()
            .filter(|g| g.activity == "handwriting")
            .collect();
        assert!(!hw.is_empty());
        assert!(hw.iter().all(|g| g.skill == "writing" && g.minutes <= 10));
        let chars: u64 = hw
            .iter()
            .map(|g| g.payload["new_chars"].as_u64().unwrap())
            .sum();
        // Rest days carry over: every calendar day up to the last session has its quota.
        let last = hw.last().unwrap().day;
        let days = (last - p.start).num_days() as u64 + 1;
        assert_eq!(chars, 6 * days);
        assert_eq!(
            hw[0].payload["action"]["params"]["course_id"],
            crate::courses::HANDWRITING_COURSE
        );
        assert!(gens.iter().any(|g| g.activity == "mock_full"));
        p.mock_ok = false;
        let none = generate(&p, p.start, &HashSet::new());
        assert!(!none.iter().any(|g| g.activity.starts_with("mock")));
    }

    #[test]
    fn jlpt_kana_gate_reading_turns_and_rotating_follow_up() {
        let mut p = plan(Exam::Jlpt, 8, &[]);
        p.target = 5.0;
        p.days = [60; 7];
        p.script_days = 14;
        p.gate_passed = false;
        p.new_per_day = 10;
        p.kanji_per_day = 3;
        let gens = generate(&p, p.start, &HashSet::new());
        let gate_end = p.start + Duration::days(14);
        for (d, list) in by_day(&gens).into_iter().filter(|(d, _)| *d < gate_end) {
            assert!(list.iter().any(|g| g.activity == "kana"), "{d}");
        }
        assert_eq!(
            main_skills(Exam::Jlpt, 5.0),
            ["listening", "reading", "vocabulary"]
        );
        let reading: Vec<&str> = gens
            .iter()
            .filter(|g| g.skill == "reading" && g.priority == 2)
            .filter_map(|g| g.payload["section"].as_str())
            .collect();
        let lk = reading
            .iter()
            .filter(|s| s.starts_with("v_") || s.starts_with("g_"))
            .count();
        let rd = reading.iter().filter(|s| s.starts_with("r_")).count();
        assert!(lk + rd == reading.len() && rd > 0, "{reading:?}");
        let ratio = lk as f64 / reading.len() as f64;
        assert!((0.5..=0.7).contains(&ratio), "{ratio}");
        let follow: HashSet<&str> = gens
            .iter()
            .filter(|g| {
                g.priority == 1 && !matches!(g.activity, "new_words" | "flashcards" | "kana")
            })
            .map(|g| g.activity)
            .collect();
        assert!(
            follow.contains("dictation") && follow.contains("extensive"),
            "{follow:?}"
        );
        let words = gens.iter().find(|g| g.activity == "new_words").unwrap();
        assert!(words.payload["new_kanji"].as_u64().unwrap() >= 3);
    }

    #[test]
    fn topik_hangul_stage_ends_at_the_gate_or_day_10_then_triplets_and_rotation() {
        let mut p = plan(Exam::Topik, 8, &[]);
        p.target = 1.0;
        p.days = [60; 7];
        p.script_days = method::HANGUL_GATE.max_days;
        p.gate_passed = false;
        p.new_per_day = 15;
        let gens = generate(&p, p.start, &HashSet::new());
        let gate_end = p.start + Duration::days(10);
        for (d, list) in by_day(&gens).into_iter().filter(|(d, _)| *d < gate_end) {
            let drill = list
                .iter()
                .find(|g| g.activity == "hangul")
                .expect("hangul");
            assert_eq!(drill.payload["action"]["page"], "hangul", "{d}");
            assert_eq!(drill.payload["gate"], true);
            let words: u64 = list
                .iter()
                .filter_map(|g| g.payload["new_words"].as_u64())
                .sum();
            assert!(words <= u64::from(method::GATE_NEW_WORDS) * 2, "{d}");
            assert!(!list.iter().any(|g| g.activity.starts_with("mock")));
        }
        // Day 10 on: no gate drills, 급 1 keeps 3 short triplet sessions a week.
        let after: Vec<&Gen> = gens
            .iter()
            .filter(|g| g.day >= gate_end && g.activity == "hangul")
            .collect();
        assert!(after.iter().all(|g| g.payload["gate"].is_null()
            && g.payload["action"]["params"]["focus"] == "laryngeal"
            && g.minutes == 5));
        for w in 2..p.phases.len() - 1 {
            let n = after.iter().filter(|g| g.week == w).count();
            assert!((2..=3).contains(&n), "week {w}: {n}");
        }
        assert_eq!(
            main_skills(Exam::Topik, 1.0),
            ["listening", "reading", "vocabulary"]
        );
        assert!(!main_skills(Exam::Topik, 1.0).contains(&"writing"));
        for target in [3.0, 4.0] {
            assert_eq!(
                main_skills(Exam::Topik, target),
                ["listening", "reading", "writing"]
            );
            assert_eq!(
                topik_sections(exam_level(Exam::Topik, target), "writing"),
                ["w_51", "w_52", "w_53", "w_54"]
            );
        }
        let follow: HashSet<&str> = gens
            .iter()
            .filter(|g| {
                g.priority == 1 && !matches!(g.activity, "new_words" | "flashcards" | "hangul")
            })
            .map(|g| g.activity)
            .collect();
        assert!(
            ["dictation", "pron", "error_review"]
                .iter()
                .all(|a| follow.contains(a))
                && !follow.contains("youtube"),
            "{follow:?}"
        );
        let pron = gens.iter().find(|g| g.activity == "pron").unwrap();
        assert_eq!(pron.payload["action"]["params"]["mode"], "batchim");
        assert_eq!(evidence_class("pron"), "hangul");
        // Through the gate: the stage is gone; 급 3+ upkeep only while triplets are weak.
        p.script_days = 0;
        p.gate_passed = true;
        p.target = 3.0;
        let passed = generate(&p, p.start, &HashSet::new());
        assert!(!passed.iter().any(|g| g.activity == "hangul"));
        p.script_weak = true;
        let weak = generate(&p, p.start, &HashSet::new());
        let n = weak.iter().filter(|g| g.activity == "hangul").count();
        assert!((1..=p.phases.len()).contains(&n), "{n}");
        let goals = goals_for(
            Exam::Topik,
            1.0,
            Phase::Foundation,
            [("vocabulary", "hangul", 10), ("vocabulary", "pron", 10)],
        );
        assert!(
            goals
                .iter()
                .any(|g| g["kind"] == "hangul" && g["count"] == 2)
        );
    }

    #[test]
    fn quota_cap_follows_card_minutes() {
        // 60 minutes TOEIC: a 10-minute word block carries 5 new words a day.
        let m = card_minutes(Exam::Toeic, 800.0, &[60; 7]);
        assert_eq!(m, 10);
        assert_eq!(method::new_cap(m), 5);
        // HSK1–3 words are also a main skill, so more card time.
        assert!(
            card_minutes(Exam::Hsk, 3.0, &[60; 7]) > card_minutes(Exam::Toeic, 800.0, &[60; 7])
        );
        assert!(handwriting_level(Exam::Hsk, 2.0) && !handwriting_level(Exam::Hsk, 1.0));
        // Days past 240 minutes add practice time, never card time or new words.
        for (exam, target) in [(Exam::Hsk, 1.0), (Exam::Jlpt, 5.0), (Exam::Topik, 1.0)] {
            assert_eq!(
                card_minutes(exam, target, &[720; 7]),
                card_minutes(exam, target, &[240; 7])
            );
        }
    }

    #[test]
    fn dictation_evidence_counts_only_the_roadmap_language() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let c = db.conn();
        let u = user(&c, "both", "toeic", 700.0);
        crate::db::set_profile(&c, u, "hsk", 3.0, 30);
        c.execute_cached(
            "INSERT INTO dictation_logs(user_id,item_id,line_index,text,result_json,lang) VALUES(?1,'zh-hsk1-l-001',0,'你好','{}','zh')",
            [u],
        )
        .unwrap();
        let today = crate::reports::today();
        let goal = json!({"kind":"dictation"});
        assert_eq!(
            evidence(&c, u, Exam::Hsk, today, "dictation", "general").unwrap(),
            1
        );
        assert_eq!(
            evidence(&c, u, Exam::Toeic, today, "dictation", "general").unwrap(),
            0
        );
        assert_eq!(
            goal_progress(&c, u, Exam::Hsk, &goal, today, today).unwrap(),
            1
        );
        assert_eq!(
            goal_progress(&c, u, Exam::Toeic, &goal, today, today).unwrap(),
            0
        );
        c.execute_cached(
            "INSERT INTO dictation_logs(user_id,item_id,line_index,text,result_json) VALUES(?1,'toeic-l-001',0,'hello','{}')",
            [u],
        )
        .unwrap();
        assert_eq!(
            evidence(&c, u, Exam::Toeic, today, "dictation", "general").unwrap(),
            1
        );
    }
}
