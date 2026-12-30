use std::collections::{BTreeMap, HashMap, HashSet};

use axum::{
    Json, Router,
    extract::{Query, State},
    routing::get,
};
use chrono::{Datelike, Duration, NaiveDate, TimeZone};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{self, Exam, Library, Skill},
    scoring,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/reports/summary", get(summary))
        .route("/api/reports/weekly", get(weekly))
}

pub(crate) const MAIN_SKILLS: [&str; 4] = ["listening", "reading", "writing", "speaking"];
/// Heuristic band of a submission, spelled exactly as in idx_submissions_exam_skill (migration 020)
/// so SQLite reads it from the index instead of the submission row.
pub(crate) const BAND_SQL: &str =
    "CASE WHEN json_valid(heuristic_json) THEN json_extract(heuristic_json,'$.point_estimate') END";
const ALL_SKILLS: [&str; 7] = [
    "listening",
    "reading",
    "writing",
    "speaking",
    "vocabulary",
    "grammar",
    "youtube",
];
const LANG_NOTE: &str = "Thời gian học, chuỗi tuần và mục tiêu phút/ngày tính chung mọi ngôn ngữ; tỷ lệ theo ngôn ngữ lấy từ đồng hồ học của kỳ thi đang chọn lúc học.";
const TIME_NOTE: &str = "Mỗi ngày lấy giá trị lớn hơn giữa thời gian đồng hồ học (heartbeat khi đang mở bài) và thời gian ghi nhận khi nộp bài; hai nguồn đo cùng một quãng học nên không cộng dồn.";

pub(crate) fn skill_vi(skill: &str) -> &'static str {
    match skill {
        "listening" => "Nghe",
        "reading" => "Đọc",
        "writing" => "Viết",
        "speaking" => "Nói",
        "vocabulary" => "Từ vựng",
        "grammar" => "Ngữ pháp",
        "youtube" => "YouTube",
        _ => "Tổng hợp",
    }
}

pub(crate) struct Prof {
    pub exam: Exam,
    pub target: f64,
    pub exam_date: Option<String>,
    pub daily_minutes: i64,
    pub est: [Option<f64>; 4],
    pub diagnostic_done: bool,
}

pub(crate) fn load_profile(c: &Connection, u: i64) -> Result<Option<Prof>, ApiError> {
    type Row = (String, f64, Option<String>, i64, [Option<f64>; 4], bool);
    let row: Option<Row> = c
        .query_row(
            "SELECT exam,target,exam_date,daily_minutes,est_listening,est_reading,est_writing,est_speaking,diagnostic_done FROM profiles WHERE user_id=?1",
            [u],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    [r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?],
                    r.get(8)?,
                ))
            },
        )
        .optional()?;
    row.map(
        |(exam, target, exam_date, daily_minutes, est, diagnostic_done)| {
            Ok(Prof {
                exam: Exam::parse(&exam)
                    .ok_or_else(|| ApiError::internal("invalid stored exam"))?,
                target,
                exam_date,
                daily_minutes,
                est,
                diagnostic_done,
            })
        },
    )
    .transpose()
}

pub(crate) fn require_profile(c: &Connection, u: i64) -> Result<Prof, ApiError> {
    load_profile(c, u)?
        .ok_or_else(|| ApiError::bad_request("Lưu hồ sơ mục tiêu trước khi xem báo cáo/lộ trình"))
}

pub(crate) fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

/// HSK target level 1..9; 7, 8 and 9 share one paper and one word band.
pub(crate) fn hsk_level(target: f64) -> u8 {
    crate::levels::level(Exam::Hsk, target)
}

/// Words added per band in the 2025 syllabus (cumulative 300/500/1000/2000/3600/5400/11000,
/// CHINESE_PLAN.md §2.5); index 6 is band 7–9.
const HSK_SYLLABUS_WORDS: [i64; 7] = [300, 200, 500, 1000, 1600, 1800, 5600];
/// A card counts as known at the top course level of courses.rs (review state, stability ≥ 21 days).
const MASTERED_STABILITY: f64 = 21.0;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct LevelWords {
    pub level: u8,
    pub total: i64,
    pub learned: i64,
    pub mastered: i64,
}

/// Course words of one language per band (1..=7) that `band_of` keeps, and how many this
/// learner has started and mastered.
fn tally(
    c: &Connection,
    lib: &Library,
    u: i64,
    lang: &str,
    band_of: impl Fn(&crate::courses::CourseWord) -> Option<u8>,
) -> rusqlite::Result<[LevelWords; 7]> {
    let mut st = c.prepare_cached(
        "SELECT word_id,state,stability FROM course_cards WHERE user_id=?1 AND lang=?2",
    )?;
    let cards: HashMap<String, (i64, f64)> = st
        .query_map(params![u, lang], |r| {
            Ok((r.get(0)?, (r.get(1)?, r.get(2)?)))
        })?
        .collect::<Result<_, _>>()?;
    let mut out: [LevelWords; 7] = std::array::from_fn(|i| LevelWords {
        level: i as u8 + 1,
        ..LevelWords::default()
    });
    for w in &lib.course_words {
        let Some(level) = band_of(w) else { continue };
        if lib.course_word_lang(w) != lang {
            continue;
        }
        let band = &mut out[usize::from(level.clamp(1, 7)) - 1];
        band.total += 1;
        if let Some((state, stability)) = cards.get(&w.id) {
            band.learned += 1;
            band.mastered += i64::from(*state == 2 && *stability >= MASTERED_STABILITY);
        }
    }
    Ok(out)
}

/// Words per level of a CJK language: HSK band (zh, handwriting cards excluded) or JLPT N
/// (ja, kanji cards excluded; index 4 is N5).
pub(crate) fn level_words(
    c: &Connection,
    lib: &Library,
    u: i64,
    lang: &str,
) -> rusqlite::Result<[LevelWords; 7]> {
    match lang {
        "ja" => tally(c, lib, u, lang, |w| {
            w.ja.as_deref().filter(|j| !j.is_kanji()).map(|j| j.jlpt)
        }),
        "ko" => tally(c, lib, u, lang, |w| w.ko.as_deref().map(|k| k.topik)),
        _ => tally(c, lib, u, lang, |w| {
            w.zh.as_deref().filter(|_| !w.is_handwriting()).map(|z| z.hsk)
        }),
    }
}

/// JLPT kanji cards (`jak:`) per N level.
pub(crate) fn level_kanji(
    c: &Connection,
    lib: &Library,
    u: i64,
) -> rusqlite::Result<[LevelWords; 7]> {
    tally(c, lib, u, "ja", |w| {
        w.ja.as_deref().filter(|j| j.is_kanji()).map(|j| j.jlpt)
    })
}

/// HSK course words per band (1..=7) and how many this learner has started and mastered.
pub(crate) fn hsk_words(
    c: &Connection,
    lib: &Library,
    u: i64,
) -> rusqlite::Result<[LevelWords; 7]> {
    level_words(c, lib, u, Exam::Hsk.lang())
}

/// JLPT words (or kanji) of N5 down to the target N that the learner has not started.
pub(crate) fn jlpt_missing(words: &[LevelWords; 7], n: u8) -> i64 {
    words
        .iter()
        .filter(|w| w.level <= 5 && w.level >= n)
        .map(|w| w.total - w.learned)
        .sum()
}

/// TOPIK words of 급 1 up to the target that the learner has not started yet.
pub(crate) fn topik_missing(words: &[LevelWords; 7], level: u8) -> i64 {
    words
        .iter()
        .filter(|w| (1..=level).contains(&w.level))
        .map(|w| w.total - w.learned)
        .sum()
}

/// Words of all bands up to the target level that the learner has not started yet.
pub(crate) fn hsk_missing(words: &[LevelWords; 7], target: f64) -> i64 {
    let band = hsk_level(target).min(7);
    words
        .iter()
        .filter(|w| w.level <= band)
        .map(|w| w.total - w.learned)
        .sum()
}

fn share(part: i64, total: i64) -> Value {
    json!((total > 0).then(|| round1(part as f64 * 100.0 / total as f64)))
}

/// JLPT words and kanji per N level, N5 first; the target covers N5 down to N`target`.
fn jlpt_coverage_json(words: &[LevelWords; 7], kanji: &[LevelWords; 7], target: f64) -> Value {
    let n = target.round().clamp(1.0, 5.0) as u8;
    let part = |rows: &[LevelWords; 7]| {
        let levels: Vec<Value> = rows[..5]
            .iter()
            .rev()
            .filter(|w| w.level >= n || w.total > 0)
            .map(|w| {
                json!({
                    "level": w.level,
                    "label_vi": format!("N{}", w.level),
                    "total": w.total,
                    "learned": w.learned,
                    "mastered": w.mastered,
                    "learned_pct": share(w.learned, w.total),
                    "mastered_pct": share(w.mastered, w.total),
                    "syllabus_words": Value::Null,
                    "in_target": w.level >= n,
                })
            })
            .collect();
        let (total, learned, mastered) = rows[..5]
            .iter()
            .filter(|w| w.level >= n)
            .fold((0, 0, 0), |a, w| {
                (a.0 + w.total, a.1 + w.learned, a.2 + w.mastered)
            });
        (
            levels,
            json!({"total": total, "learned": learned, "mastered": mastered, "missing": total - learned,
            "learned_pct": share(learned, total), "mastered_pct": share(mastered, total), "syllabus_words": Value::Null}),
        )
    };
    let (levels, to_target) = part(words);
    let (kanji_levels, kanji_target) = part(kanji);
    json!({
        "target_level": n,
        "levels": levels,
        "to_target": to_target,
        "kanji": {"levels": kanji_levels, "to_target": kanji_target},
        "note_vi": "Đã học = đã mở thẻ trong khóa từ/kanji JLPT; đã thuộc = thẻ ở mức ôn cao nhất (độ ổn định FSRS ≥ 21 ngày). JLPT không công bố danh sách từ từ 2010, tổng lấy theo kho từ của ứng dụng (danh sách cộng đồng).",
    })
}

/// Words per 급 of the 2017 standard curriculum (국제 통용 한국어 표준 교육과정, KOREAN_PLAN.md §7),
/// shown beside the app's own word bank.
const TOPIK_SYLLABUS_WORDS: [i64; 6] = [735, 1100, 1655, 2200, 2365, 2580];

/// TOPIK words per 급 1–6; the target covers 급 1 up to it, since TOPIK II builds on TOPIK I.
fn topik_coverage_json(words: &[LevelWords; 7], target: f64) -> Value {
    let level = crate::levels::level(Exam::Topik, target).clamp(1, 6);
    let levels: Vec<Value> = words[..6]
        .iter()
        .filter(|w| w.level <= level || w.total > 0)
        .map(|w| {
            json!({
                "level": w.level,
                "label_vi": format!("TOPIK cấp {}", w.level),
                "total": w.total,
                "learned": w.learned,
                "mastered": w.mastered,
                "learned_pct": share(w.learned, w.total),
                "mastered_pct": share(w.mastered, w.total),
                "syllabus_words": TOPIK_SYLLABUS_WORDS[usize::from(w.level) - 1],
                "in_target": w.level <= level,
            })
        })
        .collect();
    let (total, learned, mastered) = words[..usize::from(level)].iter().fold((0, 0, 0), |a, w| {
        (a.0 + w.total, a.1 + w.learned, a.2 + w.mastered)
    });
    json!({
        "target_level": level,
        "levels": levels,
        "to_target": {"total": total, "learned": learned, "mastered": mastered, "missing": total - learned,
            "learned_pct": share(learned, total), "mastered_pct": share(mastered, total),
            "syllabus_words": TOPIK_SYLLABUS_WORDS[..usize::from(level)].iter().sum::<i64>()},
        "note_vi": "Đã học = đã mở thẻ trong khóa từ TOPIK; đã thuộc = thẻ ở mức ôn cao nhất (độ ổn định FSRS ≥ 21 ngày). Tổng lấy theo kho từ của ứng dụng; số từ của chương trình chuẩn 2017 (국제 통용 한국어 표준 교육과정) ghi kèm để đối chiếu. Mục tiêu cấp 3–6 vẫn tính cả từ cấp 1–2.",
    })
}

/// Hangul and pronunciation drill answers in [from, to] by sound group (KOREAN_PLAN.md §6
/// "Báo cáo"): wrong share of the tense/aspirated, 받침 and compound-vowel items, and of all
/// answers written as pronounced (연음), the groups Vietnamese learners keep confusing.
fn ko_sound_errors(
    c: &Connection,
    u: i64,
    from: NaiveDate,
    to: NaiveDate,
) -> rusqlite::Result<Value> {
    let n: [i64; 8] = c
        .prepare_cached("SELECT COUNT(*),COALESCE(SUM(focus='laryngeal'),0),COALESCE(SUM(focus='laryngeal' AND correct=0),0),COALESCE(SUM(focus='batchim'),0),COALESCE(SUM(focus='batchim' AND correct=0),0),COALESCE(SUM(focus='vowel'),0),COALESCE(SUM(focus='vowel' AND correct=0),0),COALESCE(SUM(feedback='liaison'),0) FROM ko_drill_log WHERE user_id=?1 AND created_at>=?2 AND created_at<?3")?
        .query_row(
            params![u, utc_at(from), utc_at(to + Duration::days(1))],
            |r| {
                let mut n = [0i64; 8];
                for (i, x) in n.iter_mut().enumerate() {
                    *x = r.get(i)?;
                }
                Ok(n)
            },
        )?;
    let row = |kind: &str, label: &str, attempts: i64, errors: i64| json!({"kind": kind, "label_vi": label, "attempts": attempts, "errors": errors, "error_pct": share(errors, attempts)});
    Ok(json!({
        "answers": n[0],
        "rows": [
            row("laryngeal", "Âm thường/căng/bật hơi (ㄱㄲㅋ…)", n[1], n[2]),
            row("batchim", "받침 (phụ âm cuối)", n[3], n[4]),
            row("vowel", "Nguyên âm ghép (ㅐ/ㅔ, ㅘ…)", n[5], n[6]),
            row("liaison", "Viết theo cách đọc (연음)", n[0], n[7]),
        ],
        "note_vi": "Tính trên các lượt luyện Hangul trong kỳ: ba dòng đầu là tỉ lệ sai trong nhóm âm đó; dòng 연음 là tỉ lệ lượt viết theo cách đọc trên mọi lượt.",
    }))
}

fn coverage_json(words: &[LevelWords; 7], target: f64) -> Value {
    let band = hsk_level(target).min(7);
    let levels: Vec<Value> = words
        .iter()
        .filter(|w| w.level <= band || w.total > 0)
        .map(|w| {
            json!({
                "level": w.level,
                "label_vi": if w.level == 7 { "HSK 7–9".to_string() } else { format!("HSK {}", w.level) },
                "total": w.total,
                "learned": w.learned,
                "mastered": w.mastered,
                "learned_pct": share(w.learned, w.total),
                "mastered_pct": share(w.mastered, w.total),
                "syllabus_words": HSK_SYLLABUS_WORDS[usize::from(w.level) - 1],
                "in_target": w.level <= band,
            })
        })
        .collect();
    let upto = words.iter().filter(|w| w.level <= band);
    let (total, learned, mastered) = upto.fold((0, 0, 0), |a, w| {
        (a.0 + w.total, a.1 + w.learned, a.2 + w.mastered)
    });
    json!({
        "target_level": hsk_level(target),
        "levels": levels,
        "to_target": {"total": total, "learned": learned, "mastered": mastered, "missing": total - learned,
            "learned_pct": share(learned, total), "mastered_pct": share(mastered, total),
            "syllabus_words": HSK_SYLLABUS_WORDS[..usize::from(band)].iter().sum::<i64>()},
        "note_vi": "Đã học = đã mở thẻ trong khóa từ HSK; đã thuộc = thẻ ở mức ôn cao nhất (độ ổn định FSRS ≥ 21 ngày). Tổng lấy theo kho từ của ứng dụng; số từ của đại cương 2025 ghi kèm để đối chiếu.",
    })
}

/// Minutes per language from the study clock; the pooled total in `time` stays the reference.
fn lang_minutes(c: &Connection, u: i64, from: NaiveDate, to: NaiveDate) -> rusqlite::Result<Value> {
    let mut st = c.prepare_cached(
        "SELECT lang,SUM(seconds) FROM study_time_lang WHERE user_id=?1 AND day BETWEEN ?2 AND ?3 GROUP BY lang",
    )?;
    let seconds: HashMap<String, i64> = st
        .query_map(params![u, from.to_string(), to.to_string()], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?
        .collect::<Result<_, _>>()?;
    let all: i64 = seconds.values().sum();
    // en/zh rows are always listed (their shape predates Japanese); ja/ko only once used.
    let used = |lang: &str, exam: Exam| -> rusqlite::Result<bool> {
        Ok(seconds.contains_key(lang)
            || c.query_row_cached(
                "SELECT EXISTS(SELECT 1 FROM exam_profiles WHERE user_id=?1 AND exam=?2)",
                params![u, exam.as_str()],
                |r| r.get::<_, bool>(0),
            )?)
    };
    let (ja_used, ko_used) = (used("ja", Exam::Jlpt)?, used("ko", Exam::Topik)?);
    Ok(json!(
        content::LANGS
            .iter()
            .filter(|lang| match **lang {
                "ja" => ja_used,
                "ko" => ko_used,
                _ => true,
            })
            .map(|lang| {
                let s = seconds.get(*lang).copied().unwrap_or(0);
                let label = match *lang {
                    "zh" => "Tiếng Trung",
                    "ja" => "Tiếng Nhật",
                    "ko" => "Tiếng Hàn",
                    _ => "Tiếng Anh",
                };
                json!({"lang": lang, "label_vi": label, "minutes": s / 60, "pct": share(s, all)})
            })
            .collect::<Vec<_>>()
    ))
}

fn local_midnight(day: NaiveDate) -> chrono::DateTime<chrono::Utc> {
    let naive = day.and_hms_opt(0, 0, 0).unwrap_or_default();
    chrono::Local
        .from_local_datetime(&naive)
        .earliest()
        .map(|t| t.with_timezone(&chrono::Utc))
        .unwrap_or_else(|| chrono::Utc.from_utc_datetime(&naive))
}

/// SQLite `datetime('now')` columns are UTC text; local day bounds keep index range scans.
pub(crate) fn utc_at(day: NaiveDate) -> String {
    local_midnight(day).format("%Y-%m-%d %H:%M:%S").to_string()
}

pub(crate) fn unix_at(day: NaiveDate) -> i64 {
    local_midnight(day).timestamp()
}

fn local_date(utc: &str) -> Option<NaiveDate> {
    chrono::NaiveDateTime::parse_from_str(utc, "%Y-%m-%d %H:%M:%S")
        .ok()
        .map(|t| {
            chrono::Utc
                .from_utc_datetime(&t)
                .with_timezone(&chrono::Local)
                .date_naive()
        })
}

pub(crate) fn iso_week(day: NaiveDate) -> String {
    let w = day.iso_week();
    format!("{:04}-W{:02}", w.year(), w.week())
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn pct(v: Option<f64>) -> Value {
    json!(v.map(|v| (v * 1000.0).round() / 10.0))
}

/// Study seconds per local day, from `from` to `to` inclusive.
pub(crate) fn day_seconds(
    c: &Connection,
    u: i64,
    from: NaiveDate,
    to: NaiveDate,
) -> rusqlite::Result<BTreeMap<NaiveDate, i64>> {
    let mut st = c.prepare_cached(
        "SELECT day,MAX(seconds) FROM (SELECT day,seconds FROM study_time WHERE user_id=?1 AND day BETWEEN ?2 AND ?3 UNION ALL SELECT day,seconds FROM activity WHERE user_id=?1 AND day BETWEEN ?2 AND ?3) GROUP BY day",
    )?;
    let rows = st.query_map(params![u, from.to_string(), to.to_string()], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })?;
    let mut out = BTreeMap::new();
    for row in rows {
        let (day, seconds) = row?;
        if let Ok(day) = NaiveDate::parse_from_str(&day, "%Y-%m-%d") {
            out.insert(day, seconds);
        }
    }
    Ok(out)
}

/// Current streak counts back from today, or from yesterday when today has no study yet.
pub(crate) fn streaks(days: &[NaiveDate], today: NaiveDate) -> (i64, i64) {
    let set: HashSet<_> = days.iter().copied().collect();
    let mut sorted: Vec<_> = set.iter().copied().collect();
    sorted.sort();
    let (mut longest, mut run, mut prev) = (0, 0, None::<NaiveDate>);
    for d in &sorted {
        run = if prev.is_some_and(|p| *d - p == Duration::days(1)) {
            run + 1
        } else {
            1
        };
        longest = longest.max(run);
        prev = Some(*d);
    }
    let mut cursor = if set.contains(&today) {
        today
    } else {
        today - Duration::days(1)
    };
    let mut current = 0;
    while set.contains(&cursor) {
        current += 1;
        cursor -= Duration::days(1);
    }
    (current, longest)
}

pub(crate) fn active_days(c: &Connection, u: i64) -> rusqlite::Result<Vec<NaiveDate>> {
    let mut st = c.prepare_cached(
        "SELECT day FROM study_time WHERE user_id=?1 AND seconds>0 UNION SELECT day FROM activity WHERE user_id=?1 AND seconds>0",
    )?;
    let days = st
        .query_map([u], |r| r.get::<_, String>(0))?
        .filter_map(|d| {
            d.ok()
                .and_then(|d| NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok())
        })
        .collect();
    Ok(days)
}

#[derive(Default, Clone, Copy, Debug)]
pub(crate) struct Agg {
    pub exercises: i64,
    pub questions: i64,
    pub correct: f64,
    pub band_sum: f64,
    pub band_n: i64,
}

impl Agg {
    fn add(&mut self, o: &Agg) {
        self.exercises += o.exercises;
        self.questions += o.questions;
        self.correct += o.correct;
        self.band_sum += o.band_sum;
        self.band_n += o.band_n;
    }
    pub fn accuracy(&self) -> Option<f64> {
        (self.questions > 0).then(|| self.correct / self.questions as f64)
    }
    pub fn band(&self) -> Option<f64> {
        (self.band_n > 0).then(|| round1(self.band_sum / self.band_n as f64))
    }
}

pub(crate) struct Period {
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub seconds: BTreeMap<NaiveDate, i64>,
    pub skills: HashMap<&'static str, Agg>,
    pub weekly: BTreeMap<String, HashMap<&'static str, Agg>>,
}

impl Period {
    fn add(&mut self, skill: &'static str, day: Option<NaiveDate>, a: Agg) {
        self.skills.entry(skill).or_default().add(&a);
        if let Some(day) = day {
            self.weekly
                .entry(iso_week(day))
                .or_default()
                .entry(skill)
                .or_default()
                .add(&a);
        }
    }
    pub fn skill(&self, skill: &str) -> Agg {
        self.skills.get(skill).copied().unwrap_or_default()
    }
    pub fn minutes(&self) -> i64 {
        self.seconds.values().sum::<i64>() / 60
    }
    fn totals(&self, daily_goal: i64) -> Value {
        let mut practice = Agg::default();
        for s in ["listening", "reading"] {
            practice.add(&self.skill(s));
        }
        let mut production = Agg::default();
        for s in ["writing", "speaking"] {
            production.add(&self.skill(s));
        }
        let days = (self.to - self.from).num_days() + 1;
        json!({
            "minutes": self.minutes(),
            "active_days": self.seconds.values().filter(|s| **s > 0).count(),
            "goal_met_days": self.seconds.values().filter(|s| **s >= daily_goal * 60).count(),
            "days": days,
            "exercises": practice.exercises,
            "questions": practice.questions,
            "accuracy": pct(practice.accuracy()),
            "submissions": production.exercises,
            "avg_band": production.band(),
            "flashcard_reviews": self.skill("vocabulary").questions,
            "grammar_questions": self.skill("grammar").questions,
        })
    }
}

/// Activity of one user and exam in a local-date range (inclusive).
pub(crate) fn period(
    c: &Connection,
    lib: &Library,
    u: i64,
    exam: Exam,
    from: NaiveDate,
    to: NaiveDate,
) -> rusqlite::Result<Period> {
    let end = to + Duration::days(1);
    let (f_utc, t_utc) = (utc_at(from), utc_at(end));
    let (f_unix, t_unix) = (unix_at(from), unix_at(end));
    let mut p = Period {
        from,
        to,
        seconds: day_seconds(c, u, from, to)?,
        skills: HashMap::new(),
        weekly: BTreeMap::new(),
    };
    let parse = |d: String| NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok();
    {
        // Mock tests mix skills in one attempt; the item decides which skill an answer belongs to.
        let mut st = c.prepare_cached("SELECT attempt_id,item_id,MIN(created_at),SUM(n),SUM(correct) FROM answer_groups WHERE user_id=?1 AND created_at>=?2 AND created_at<?3 AND exam IN (?4,?5) GROUP BY attempt_id,item_id")?;
        let mut seen = HashSet::new();
        let rows = st.query_map(
            params![u, f_utc, t_utc, exam.as_str(), exam.foundation_code()],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            },
        )?;
        for row in rows {
            let (attempt, item, at, n, k) = row?;
            let Some(item) = lib.item(&item) else {
                continue;
            };
            let skill = item.skill.as_str();
            // HSK writing items are objective; their answers count as questions, while the
            // writing exercise count stays the number of graded submissions.
            let hsk_writing = exam == Exam::Hsk && skill == "writing";
            if !matches!(skill, "listening" | "reading") && !hsk_writing {
                continue;
            }
            let a = Agg {
                exercises: if hsk_writing {
                    0
                } else {
                    i64::from(seen.insert((skill, attempt)))
                },
                questions: n,
                correct: k as f64,
                ..Agg::default()
            };
            p.add(skill, local_date(&at), a);
        }
    }
    {
        // Grouped per second from idx_submissions_exam_skill: the essay rows are never read.
        let mut st = c.prepare_cached(&format!("SELECT skill,created_at,COUNT(*),TOTAL({BAND_SQL}),COUNT({BAND_SQL}) FROM submissions WHERE user_id=?1 AND exam=?2 AND skill IN ('writing','speaking') AND created_at>=?3 AND created_at<?4 GROUP BY skill,created_at"))?;
        let rows = st.query_map(params![u, exam.as_str(), f_utc, t_utc], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, f64>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })?;
        for row in rows {
            let (skill, at, n, band_sum, band_n) = row?;
            let skill = match skill.as_str() {
                "writing" => "writing",
                "speaking" => "speaking",
                _ => continue,
            };
            let a = Agg {
                exercises: n,
                band_sum,
                band_n,
                ..Agg::default()
            };
            p.add(skill, local_date(&at), a);
        }
    }
    let grouped: [(&'static str, &str, bool); 3] = [
        (
            "vocabulary",
            "SELECT date(reviewed_at,'unixepoch','localtime'),COUNT(DISTINCT session_id),COUNT(*),SUM(rating>1) FROM course_reviews WHERE user_id=?1 AND reviewed_at>=?2 AND reviewed_at<?3 AND lang=?4 GROUP BY 1",
            true,
        ),
        (
            "grammar",
            "SELECT date(started_at,'unixepoch','localtime'),COUNT(*),COALESCE(SUM(json_array_length(state_json,'$.seen')),0),COALESCE(SUM(json_extract(state_json,'$.first_correct')),0) FROM grammar_sessions WHERE user_id=?1 AND started_at>=?2 AND started_at<?3 AND lang=?4 AND json_array_length(state_json,'$.seen')>0 GROUP BY 1",
            true,
        ),
        (
            "youtube",
            "SELECT date(created_at,'localtime'),COUNT(*),COUNT(v),COALESCE(SUM(v),0) FROM (SELECT created_at,COALESCE(json_extract(result_json,'$.accuracy'),json_extract(result_json,'$.correct')) v FROM youtube_attempts WHERE user_id=?1 AND created_at>=?2 AND created_at<?3 AND ?4='en') GROUP BY 1",
            false,
        ),
    ];
    for (skill, sql, unix) in grouped {
        let mut st = c.prepare_cached(sql)?;
        let map = |r: &rusqlite::Row| {
            Ok((
                r.get::<_, Option<String>>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, f64>(3)?,
            ))
        };
        let rows: Vec<_> = if unix {
            st.query_map(params![u, f_unix, t_unix, exam.lang()], map)?
                .collect::<Result<_, _>>()?
        } else {
            st.query_map(params![u, f_utc, t_utc, exam.lang()], map)?
                .collect::<Result<_, _>>()?
        };
        for (day, exercises, questions, correct) in rows {
            let a = Agg {
                exercises,
                questions,
                correct,
                ..Agg::default()
            };
            p.add(skill, day.and_then(parse), a);
        }
    }
    Ok(p)
}

#[derive(Debug, Clone)]
pub(crate) struct SkillStatus {
    pub skill: &'static str,
    pub current: Option<f64>,
    pub source: &'static str,
    pub samples: i64,
    pub target: Option<f64>,
    pub gap: Option<f64>,
    /// Gap in IELTS-band-like units so skills of different scales are comparable.
    pub gap_norm: Option<f64>,
    pub accuracy: Option<f64>,
}

const RECENT_QUESTIONS: usize = 60;

pub(crate) fn skill_status(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
) -> rusqlite::Result<Vec<SkillStatus>> {
    let mut recent: HashMap<&'static str, (usize, usize)> = HashMap::new();
    {
        let mut st = c.prepare_cached(
            "SELECT item_id,correct FROM answers WHERE user_id=?1 AND exam=?2 ORDER BY id DESC LIMIT 600",
        )?;
        let rows = st.query_map(params![u, p.exam.as_str()], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))
        })?;
        for row in rows {
            let (item, ok) = row?;
            let Some(item) = lib.item(&item) else {
                continue;
            };
            let entry = recent.entry(item.skill.as_str()).or_default();
            if entry.1 < RECENT_QUESTIONS {
                entry.0 += usize::from(ok);
                entry.1 += 1;
            }
        }
    }
    let mut out = Vec::new();
    for (i, skill) in MAIN_SKILLS.into_iter().enumerate() {
        // HSK1–3 writing is objective (characters, word order), so answers score it like L/R.
        let objective = i < 2
            || (p.exam == Exam::Hsk
                && skill == "writing"
                && recent.get(skill).is_some_and(|r| r.1 >= 10));
        let (current, source, samples, accuracy) = if objective {
            let (k, n) = recent.get(skill).copied().unwrap_or_default();
            let sk = Skill::parse(skill).unwrap_or(Skill::Listening);
            if n >= 10 {
                (
                    Some(scoring::estimate(p.exam, sk, k, n).value),
                    "recent_answers",
                    n as i64,
                    Some(k as f64 / n as f64),
                )
            } else if let Some(v) = p.est[i] {
                (
                    Some(v),
                    "diagnostic",
                    n as i64,
                    (n > 0).then(|| k as f64 / n as f64),
                )
            } else {
                (None, "none", n as i64, (n > 0).then(|| k as f64 / n as f64))
            }
        } else {
            let mut st = c.prepare_cached("SELECT json_extract(heuristic_json,'$.point_estimate') FROM submissions WHERE user_id=?1 AND exam=?2 AND skill=?3 ORDER BY id DESC LIMIT 5")?;
            let bands: Vec<f64> = st
                .query_map(params![u, p.exam.as_str(), skill], |r| {
                    r.get::<_, Option<f64>>(0)
                })?
                .filter_map(|v| v.ok().flatten())
                .collect();
            if !bands.is_empty() {
                (
                    Some(round1(bands.iter().sum::<f64>() / bands.len() as f64)),
                    "heuristic_band",
                    bands.len() as i64,
                    None,
                )
            } else if let Some(v) = p.est[i] {
                (Some(v), "diagnostic", 0, None)
            } else {
                (None, "none", 0, None)
            }
        };
        let target = match (p.exam, i < 2) {
            (Exam::Toeic, true) => Some(((p.target / 2.0 / 5.0).round() * 5.0).clamp(5.0, 495.0)),
            (Exam::Toeic, false) => None,
            (Exam::Ielts, _) => Some(p.target),
            (Exam::Hsk, _) => hsk_part_target(p.target, skill),
            // Per-part 基準点 and pass marks arrive with the JLPT prediction (J3).
            (Exam::Jlpt, _) => None,
            // Per-part TOPIK targets come with the roadmap (K1F); the total decides the 급.
            (Exam::Topik, _) => None,
        };
        let gap = current.zip(target).map(|(c, t)| (t - c).max(0.0));
        let gap_norm = gap.map(|g| match p.exam {
            Exam::Toeic => g / 55.0,
            Exam::Ielts => g,
            Exam::Hsk | Exam::Jlpt | Exam::Topik => g / 10.0,
        });
        out.push(SkillStatus {
            skill,
            current,
            source,
            samples,
            target,
            gap,
            gap_norm,
            accuracy,
        });
    }
    // Word coverage up to the target level drives the vocabulary share of an HSK roadmap and
    // of a JLPT N5–N4 one (words are a main skill there).
    let coverage = match p.exam {
        Exam::Hsk => {
            let band = hsk_level(p.target).min(7);
            Some((hsk_words(c, lib, u)?, 1, band))
        }
        Exam::Jlpt if p.target >= 3.5 => {
            let n = p.target.round().clamp(1.0, 5.0) as u8;
            Some((level_words(c, lib, u, "ja")?, n, 5))
        }
        _ => None,
    };
    if let Some((words, low, high)) = coverage {
        let (total, learned) = words
            .iter()
            .filter(|w| (low..=high).contains(&w.level))
            .fold((0, 0), |a, w| (a.0 + w.total, a.1 + w.learned));
        let current = (total > 0).then(|| round1(learned as f64 * 100.0 / total as f64));
        let gap = current.map(|c| (100.0 - c).max(0.0));
        out.push(SkillStatus {
            skill: "vocabulary",
            current,
            source: "word_coverage",
            samples: learned,
            target: current.map(|_| 100.0),
            gap,
            gap_norm: gap.map(|g| g / 100.0),
            accuracy: None,
        });
    }
    Ok(out)
}

/// Reference score of one HSK part: the total pass mark split evenly (120/200, 180/300 are
/// 60 a part; 7–9 has no pass mark, 60 stays the reference). HSK1 has no writing part and
/// HSKK speaking is a separate exam.
fn hsk_part_target(target: f64, skill: &str) -> Option<f64> {
    let paper = crate::zh::blueprint::paper(hsk_level(target));
    let parts = if paper.writing_min > 0 { 3.0 } else { 2.0 };
    match skill {
        "speaking" => None,
        "writing" if paper.writing_min == 0 => None,
        _ => Some(paper.pass_score.map_or(60.0, |s| f64::from(s) / parts)),
    }
}

fn confidence(levels: &[i64]) -> (&'static str, &'static str) {
    match levels.iter().copied().min().unwrap_or(0) {
        2.. => ("high", "Cao"),
        1 => ("medium", "Trung bình"),
        _ => ("low", "Thấp"),
    }
}

pub(crate) fn prediction(p: &Prof, status: &[SkillStatus]) -> Value {
    let get = |s: &str| status.iter().find(|x| x.skill == s);
    let level_lr = |s: &SkillStatus| match s.samples {
        60.. => 2,
        20.. => 1,
        _ => 0,
    };
    let level_ws = |s: &SkillStatus| match (s.source, s.samples) {
        ("heuristic_band", 3..) => 2,
        ("heuristic_band", _) => 1,
        _ => 0,
    };
    let samples: serde_json::Map<String, Value> = status
        .iter()
        .map(|s| (s.skill.to_string(), json!(s.samples)))
        .collect();
    if p.exam == Exam::Hsk {
        let paper = crate::zh::blueprint::paper(hsk_level(p.target));
        let parts: &[&str] = if paper.writing_min > 0 {
            &["listening", "reading", "writing"]
        } else {
            &["listening", "reading"]
        };
        let values: Vec<Option<f64>> = parts
            .iter()
            .map(|s| get(s).and_then(|s| s.current))
            .collect();
        let value = values
            .iter()
            .all(Option::is_some)
            .then(|| values.iter().flatten().sum::<f64>());
        let (level, level_vi) = confidence(
            &parts
                .iter()
                .filter_map(|s| get(s))
                .map(|s| {
                    if s.source == "heuristic_band" {
                        level_ws(s)
                    } else {
                        level_lr(s)
                    }
                })
                .collect::<Vec<_>>(),
        );
        let total = value.map(|_| {
            let scores: Vec<f64> = values.iter().flatten().copied().collect();
            scoring::hsk_total(hsk_level(p.target), &scores)
        });
        let part_rows: Vec<Value> = parts
            .iter()
            .zip(&values)
            .map(|(skill, v)| {
                let s = get(skill);
                json!({"skill": skill, "label_vi": skill_vi(skill), "value": v, "max": 100,
                    "target": s.and_then(|s| s.target), "source": s.map(|s| s.source)})
            })
            .collect();
        return json!({
            "value": total.as_ref().map(|t| t.value),
            "scale": format!("HSK tổng {} điểm (mỗi phần 0–100)", paper.max_score),
            "target": paper.pass_score,
            "gap": value.zip(paper.pass_score).map(|(v, t)| (f64::from(t) - v).max(0.0)),
            "passed": total.as_ref().and_then(|t| t.passed),
            "parts": part_rows,
            "hskk": get("speaking").and_then(|s| s.current),
            "missing": parts.iter().zip(&values).filter(|(_, v)| v.is_none()).map(|(s, _)| *s).collect::<Vec<_>>(),
            "confidence": if value.is_none() {"low"} else {level},
            "confidence_vi": if value.is_none() {"Thấp"} else {level_vi},
            "samples": samples,
            "note_vi": "Mỗi phần = 100 × đúng/tổng; CTI dùng thang chuẩn hóa nên đây chỉ là ước tính. HSKK (nói) tính riêng."
        });
    }
    if p.exam == Exam::Jlpt {
        // Without this branch JLPT would fall into the IELTS overall below. Each 得点区分 takes
        // the share correct of its skill (listening estimate on 0–60, reading on 0–120), so N3–N1
        // 言語知識 and 読解 share the reading share.
        let level = p.target.round().clamp(1.0, 5.0) as u8;
        let paper = crate::ja::blueprint::paper(level);
        let share = |skill: Skill| {
            let (name, max) = if skill == Skill::Listening {
                ("listening", 60.0)
            } else {
                ("reading", 120.0)
            };
            get(name).and_then(|s| s.current).map(|v| v / max)
        };
        let values: Vec<Option<f64>> = paper
            .sections
            .iter()
            .map(|sc| share(sc.skill).map(|r| (r * f64::from(sc.max)).round()))
            .collect();
        let complete = values.iter().all(Option::is_some);
        let total = complete.then(|| {
            scoring::jlpt_total(level, &values.iter().flatten().copied().collect::<Vec<_>>())
        });
        let rows: Vec<Value> = paper
            .sections
            .iter()
            .zip(&values)
            .map(|(sc, v)| {
                json!({"code": sc.code, "skill": sc.skill, "label_vi": sc.label, "value": v, "max": sc.max,
                    "min": sc.min, "below_min": v.map(|v| v < f64::from(sc.min))})
            })
            .collect();
        let lr = ["listening", "reading"];
        let (conf, conf_vi) = confidence(
            &lr.iter()
                .filter_map(|s| get(s))
                .map(level_lr)
                .collect::<Vec<_>>(),
        );
        return json!({
            "value": total.as_ref().map(|t| t.value),
            "scale": format!("JLPT N{level} tổng 0–{} (đạt {}, mỗi phần ≥ 基準点)", paper.max_score, paper.pass_score),
            "jlpt_level": level,
            "target": paper.pass_score,
            "gap": total.as_ref().map(|t| (f64::from(paper.pass_score) - t.value).max(0.0)),
            "passed": total.as_ref().map(|t| t.passed),
            "parts": rows,
            "missing": lr.iter().filter(|s| get(s).and_then(|s| s.current).is_none()).collect::<Vec<_>>(),
            "confidence": if complete {conf} else {"low"},
            "confidence_vi": if complete {conf_vi} else {"Thấp"},
            "samples": samples,
            "note_vi": "Ước tính: mỗi phần = điểm tối đa × tỉ lệ đúng 60 câu gần nhất của kỹ năng (N3–N1: 言語知識 và 読解 cùng lấy tỉ lệ Đọc); JLPT dùng 尺度得点 nên chỉ tham khảo. Đỗ khi tổng ≥ mốc đạt và mọi phần ≥ 基準点 (theo JAPANESE_PLAN.md §2.6, chưa đối chiếu lại jlpt.jp). JLPT không thi Nói/Viết."
        });
    }
    if p.exam == Exam::Topik {
        // Without this branch TOPIK would fall into the IELTS overall below. Parts are on the
        // PBT 0–100 scale; the roadmap always predicts on PBT (KOREAN_PLAN.md §3.5).
        let level = p.target.round().clamp(1.0, 6.0) as u8;
        let paper_two = level >= 3;
        let parts: &[&str] = if paper_two {
            &["listening", "writing", "reading"]
        } else {
            &["listening", "reading"]
        };
        let values: Vec<Option<f64>> = parts
            .iter()
            .map(|s| get(s).and_then(|s| s.current))
            .collect();
        let complete = values.iter().all(Option::is_some);
        let total = complete.then(|| {
            scoring::topik_total(
                paper_two,
                false,
                &values.iter().flatten().copied().collect::<Vec<_>>(),
            )
        });
        let cut = scoring::topik_cut(level);
        // No per-part minimum in TOPIK: each part's share of the 급 cut is the part target.
        let part_target = (cut / parts.len() as f64).ceil();
        let rows: Vec<Value> = parts
            .iter()
            .zip(&values)
            .map(|(s, v)| {
                json!({"code": s, "skill": s, "label_vi": skill_vi(s), "value": v, "max": 100, "target": part_target,
                    "below_target": v.map(|v| v < part_target)})
            })
            .collect();
        let lr = ["listening", "reading"];
        let (conf, conf_vi) = confidence(
            &lr.iter()
                .filter_map(|s| get(s))
                .map(level_lr)
                .collect::<Vec<_>>(),
        );
        return json!({
            "value": total.as_ref().map(|t| t.value),
            "scale": format!("TOPIK {} tổng 0–{} (cấp {level} từ {cut})", crate::ko::paper(level), if paper_two { 300 } else { 200 }),
            "topik_level": level,
            "level": total.as_ref().and_then(|t| t.level),
            "target": cut,
            "gap": total.as_ref().map(|t| (cut - t.value).max(0.0)),
            "passed": total.as_ref().map(|t| t.level.is_some_and(|l| l >= level)),
            "parts": rows,
            "missing": parts.iter().zip(&values).filter(|(_, v)| v.is_none()).map(|(s, _)| *s).collect::<Vec<_>>(),
            "confidence": if complete {conf} else {"low"},
            "confidence_vi": if complete {conf_vi} else {"Thấp"},
            "samples": samples,
            "note_vi": "Ước tính trên thang PBT: mỗi phần = 100 × tỉ lệ đúng gần nhất; cấp xét theo tổng điểm (TOPIK I: 80/140, TOPIK II: 120/150/190/230). TOPIK I không thi Viết."
        });
    }
    if p.exam == Exam::Toeic {
        let (l, r) = (get("listening"), get("reading"));
        let value = l
            .and_then(|l| l.current)
            .zip(r.and_then(|r| r.current))
            .map(|(a, b)| a + b);
        let (level, level_vi) = confidence(
            &[l, r]
                .into_iter()
                .flatten()
                .map(level_lr)
                .collect::<Vec<_>>(),
        );
        json!({
            "value": value,
            "scale": "TOEIC Nghe + Đọc 10–990",
            "target": p.target,
            "gap": value.map(|v| (p.target - v).max(0.0)),
            "confidence": if value.is_none() {"low"} else {level},
            "confidence_vi": if value.is_none() {"Thấp"} else {level_vi},
            "samples": samples,
            "note_vi": "Tổng Nghe + Đọc quy đổi từ 60 câu gần nhất mỗi phần (bảng ước tính, không phải điểm ETS); độ tin cậy cao khi mỗi phần có ≥ 60 câu, trung bình khi ≥ 20 câu."
        })
    } else {
        let bands: Vec<Option<f64>> = MAIN_SKILLS
            .iter()
            .map(|s| get(s).and_then(|s| s.current))
            .collect();
        let value = (bands.iter().all(Option::is_some)).then(|| {
            scoring::overall([
                bands[0].unwrap_or(0.0),
                bands[1].unwrap_or(0.0),
                bands[2].unwrap_or(0.0),
                bands[3].unwrap_or(0.0),
            ])
        });
        let levels: Vec<i64> = status
            .iter()
            .map(|s| {
                if matches!(s.skill, "listening" | "reading") {
                    level_lr(s)
                } else {
                    level_ws(s)
                }
            })
            .collect();
        let (level, level_vi) = confidence(&levels);
        json!({
            "value": value,
            "scale": "IELTS overall (trung bình 4 kỹ năng, làm tròn 0.5)",
            "target": p.target,
            "gap": value.map(|v| (p.target - v).max(0.0)),
            "missing": MAIN_SKILLS.iter().zip(&bands).filter(|(_, b)| b.is_none()).map(|(s, _)| *s).collect::<Vec<_>>(),
            "confidence": if value.is_none() {"low"} else {level},
            "confidence_vi": if value.is_none() {"Thấp"} else {level_vi},
            "samples": samples,
            "note_vi": "Nghe/Đọc quy đổi từ 60 câu gần nhất; Viết/Nói là band tham khảo từ dấu hiệu văn bản (trung bình 5 bài gần nhất), chưa đo phát âm. Cần đủ 4 kỹ năng mới có overall."
        })
    }
}

fn status_json(s: &SkillStatus, exam: Exam) -> Value {
    let lr = matches!(s.skill, "listening" | "reading");
    json!({
        "value": s.current,
        "scale": match exam {
            Exam::Toeic if lr => "TOEIC 5–495",
            Exam::Toeic | Exam::Ielts => "band 0–9",
            Exam::Hsk if s.skill == "vocabulary" => "Độ phủ từ tới cấp mục tiêu 0–100%",
            Exam::Hsk => "HSK 0–100",
            Exam::Jlpt if s.skill == "listening" => "JLPT 聴解 0–60",
            Exam::Jlpt if s.skill == "reading" => "JLPT 言語知識・読解 0–120",
            Exam::Jlpt => "JLPT không thi phần này",
            Exam::Topik if s.skill == "writing" && s.target.is_none() && s.current.is_none() => {
                "TOPIK 0–100 (chỉ TOPIK II có Viết)"
            }
            Exam::Topik => "TOPIK 0–100",
        },
        "source": s.source,
        "samples": s.samples,
        "target": s.target,
        "gap": s.gap,
    })
}

pub(crate) fn section_of(exam: Exam, code: &str) -> Option<&'static content::SectionInfo> {
    content::SECTIONS
        .iter()
        .find(|s| s.exam == exam && s.code == code)
}

fn grammar_label(category: &str) -> &'static str {
    crate::english_rules::label_vi(category)
}

fn weaknesses(
    c: &Connection,
    lib: &Library,
    u: i64,
    exam: Exam,
    from: NaiveDate,
    to: NaiveDate,
) -> rusqlite::Result<Value> {
    let mut types = Vec::new();
    let mut source = "range";
    {
        let mut st = c.prepare_cached("SELECT section,skill_tag,SUM(n),SUM(correct) FROM answer_groups WHERE user_id=?1 AND exam=?2 AND created_at>=?3 AND created_at<?4 GROUP BY section,skill_tag HAVING SUM(n)>=3 AND SUM(correct)<SUM(n) ORDER BY (SUM(n)-SUM(correct))*1.0/SUM(n) DESC,SUM(n)-SUM(correct) DESC LIMIT 5")?;
        let rows = st.query_map(
            params![
                u,
                exam.as_str(),
                utc_at(from),
                utc_at(to + Duration::days(1))
            ],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            },
        )?;
        for row in rows {
            types.push(row?);
        }
    }
    if types.is_empty() {
        source = "mastery";
        let mut st = c.prepare_cached("SELECT section,skill_tag,n,correct FROM mastery WHERE user_id=?1 AND exam=?2 AND n>=3 AND correct<n ORDER BY rating LIMIT 5")?;
        let rows = st.query_map(params![u, exam.as_str()], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?;
        for row in rows {
            types.push(row?);
        }
    }
    let question_types: Vec<Value> = types
        .into_iter()
        .map(|(section, tag, n, k)| {
            let info = section_of(exam, &section);
            let skill = info.map(|i| i.skill.as_str()).unwrap_or("reading");
            json!({
                "section": section,
                "section_vi": info.map(|i| i.name_vi).unwrap_or(""),
                "skill": skill,
                "skill_tag": tag,
                "questions": n,
                "wrong": n - k,
                "accuracy": pct(Some(k as f64 / n.max(1) as f64)),
                "action": {"page":"practice","params":{"exam":exam.as_str(),"skill":skill,"section":section,"mode":"drill"}},
                "hint_vi": format!("Drill {} · {}: làm lại dạng này tới khi đúng ổn định ≥ 70–85%.", info.map(|i| i.name_vi).unwrap_or(""), tag),
            })
        })
        .collect();
    // error_profile holds English writing/speaking categories only (no exam column).
    let grammar: Vec<Value> = if exam.lang() != "en" {
        Vec::new()
    } else {
        let mut st = c.prepare_cached(
            "SELECT category,count FROM error_profile WHERE user_id=?1 AND count>0 ORDER BY count DESC LIMIT 5",
        )?;
        st.query_map([u], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .map(|(category, count)| {
                json!({"category":category,"label_vi":grammar_label(&category),"count":count,
                    "action":{"page":"grammar","params":{}},
                    "hint_vi":"Ôn chủ điểm này trong game ngữ pháp rồi viết lại một đoạn có dùng cấu trúc đó."})
            })
            .collect()
    };
    let mut words: Vec<(String, String, i64, &'static str)> = Vec::new();
    {
        let mut st = c.prepare_cached("SELECT word_id,lapses FROM course_cards WHERE user_id=?1 AND lang=?2 AND lapses>0 ORDER BY lapses DESC LIMIT 10")?;
        for row in st.query_map(params![u, exam.lang()], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })? {
            let (id, lapses) = row?;
            if let Some(w) = lib.course_word(&id) {
                words.push((w.term.clone(), w.meaning_vi.clone(), lapses, "courses"));
            }
        }
        // SM-2 cards without an exam are English library words.
        let codes = json!(Exam::codes_for_lang(exam.lang())).to_string();
        let mut st = c.prepare_cached("SELECT word,MAX(lapses) FROM review_cards WHERE user_id=?1 AND lapses>0 AND COALESCE(exam,'toeic') IN (SELECT value FROM json_each(?2)) GROUP BY word ORDER BY MAX(lapses) DESC LIMIT 10")?;
        for row in st.query_map(params![u, codes], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })? {
            let (word, lapses) = row?;
            words.push((word, String::new(), lapses, "srs"));
        }
    }
    words.sort_by_key(|w| std::cmp::Reverse(w.2));
    words.truncate(10);
    // +exam keeps SQLite probing idx_answers_user(user_id,item_id) per mistake instead of reading
    // every answer of the exam (tests/perf.bench.cjs, long history).
    let errors_due: i64 = c.query_row_cached(
        "SELECT COUNT(*) FROM error_log WHERE user_id=?1 AND resolved=0 AND due_at<=?2 AND EXISTS(SELECT 1 FROM answers a WHERE a.user_id=?1 AND a.item_id=error_log.item_id AND +a.exam IN (?3,?4))",
        params![u, today().to_string(), exam.as_str(), exam.foundation_code()],
        |r| r.get(0),
    )?;
    let mut actions = Vec::new();
    for t in question_types.iter().take(2) {
        actions.push(json!({"title_vi":format!("Drill {} · {}", t["section_vi"].as_str().unwrap_or(""), t["skill_tag"].as_str().unwrap_or("")),"reason_vi":format!("Sai {}/{} câu", t["wrong"], t["questions"]),"page":"practice","params":t["action"]["params"]}));
    }
    if errors_due > 0 {
        actions.push(json!({"title_vi":"Ôn sổ lỗi sai đến hạn","reason_vi":format!("{errors_due} câu sai đến hạn ôn lại"),"page":"errors","params":{}}));
    }
    if let Some(g) = grammar.first() {
        actions.push(json!({"title_vi":format!("Ngữ pháp: {}", g["label_vi"].as_str().unwrap_or("")),"reason_vi":format!("Gặp {} lần trong bài Viết/Nói", g["count"]),"page":"grammar","params":{}}));
    }
    if let Some(w) = words.first() {
        actions.push(json!({"title_vi":"Ôn lại các từ hay quên","reason_vi":format!("Từ \"{}\" quên {} lần", w.0, w.2),"page":w.3,"params":{}}));
    }
    Ok(json!({
        "source": source,
        "question_types": question_types,
        "grammar": grammar,
        "words": words.into_iter().map(|(word, meaning_vi, lapses, page)| json!({"word":word,"meaning_vi":meaning_vi,"lapses":lapses,"action":{"page":page,"params":{}}})).collect::<Vec<_>>(),
        // Cards out of review until reset (srs.rs): repetition alone has not helped them.
        "leeches": crate::srs::leech_list(c, lib, u, Some(exam.lang()))?,
        "errors_due": errors_due,
        "actions": actions,
    }))
}

fn mock_timeline(c: &Connection, u: i64, exam: Exam) -> rusqlite::Result<Vec<Value>> {
    let mut st = c.prepare_cached("SELECT id,kind,skill,finished_at,correct,total,json_extract(score_json,'$.score.value'),json_extract(score_json,'$.scores.listening.score.value'),json_extract(score_json,'$.scores.reading.score.value'),json_extract(score_json,'$.scores.writing.score.value'),json_extract(score_json,'$.scores.speaking.score.value'),json_extract(score_json,'$.score.passed'),json_extract(score_json,'$.hsk_level'),json_extract(score_json,'$.score.max'),json_extract(score_json,'$.jlpt_level'),json_extract(score_json,'$.score.level') FROM attempts WHERE user_id=?1 AND exam=?2 AND kind IN ('diagnostic','mock_mini','mock_full') AND finished_at IS NOT NULL ORDER BY finished_at DESC,id DESC LIMIT 30")?;
    let mut rows = st
        .query_map(params![u, exam.as_str()], |r| {
            let finished: String = r.get(3)?;
            let (k, n): (i64, i64) = (r.get(4)?, r.get(5)?);
            let mut row = json!({
                "attempt_id": r.get::<_, i64>(0)?,
                "kind": r.get::<_, String>(1)?,
                "skill": r.get::<_, Option<String>>(2)?,
                "date": local_date(&finished).map(|d| d.to_string()),
                "correct": k,
                "total": n,
                "accuracy": pct((n > 0).then(|| k as f64 / n as f64)),
                "score": r.get::<_, Option<f64>>(6)?,
                "listening": r.get::<_, Option<f64>>(7)?,
                "reading": r.get::<_, Option<f64>>(8)?,
            });
            // HSK mocks: writing part, HSKK, and pass/fail against the level's paper.
            if exam == Exam::Hsk {
                row["writing"] = json!(r.get::<_, Option<f64>>(9)?);
                row["speaking"] = json!(r.get::<_, Option<f64>>(10)?);
                row["passed"] = json!(r.get::<_, Option<bool>>(11)?);
                row["hsk_level"] = json!(r.get::<_, Option<i64>>(12)?);
                row["max"] = json!(r.get::<_, Option<f64>>(13)?);
            }
            // JLPT mocks: total 0–180 and pass/fail (total and every 基準点).
            if exam == Exam::Jlpt {
                row["passed"] = json!(r.get::<_, Option<bool>>(11)?);
                row["max"] = json!(r.get::<_, Option<f64>>(13)?);
                row["jlpt_level"] = json!(r.get::<_, Option<i64>>(14)?);
            }
            // TOPIK full papers: total (PBT 200, IBT 400) and the 급 it reaches.
            if exam == Exam::Topik {
                row["passed"] = json!(r.get::<_, Option<bool>>(11)?);
                row["max"] = json!(r.get::<_, Option<f64>>(13)?);
                row["topik_level"] = json!(r.get::<_, Option<i64>>(15)?);
            }
            Ok(row)
        })?
        .collect::<Result<Vec<_>, _>>()?;
    rows.reverse();
    Ok(rows)
}

fn delta(current: &Value, previous: &Value) -> Value {
    let mut out = serde_json::Map::new();
    if let (Some(c), Some(p)) = (current.as_object(), previous.as_object()) {
        for (k, v) in c {
            let d = v
                .as_f64()
                .zip(p.get(k).and_then(Value::as_f64))
                .map(|(a, b)| round1(a - b));
            out.insert(k.clone(), json!(d));
        }
    }
    Value::Object(out)
}

#[derive(Deserialize)]
struct RangeQuery {
    range: Option<String>,
}

pub(crate) fn summary_json(
    c: &Connection,
    lib: &Library,
    u: i64,
    range: &str,
) -> Result<Value, ApiError> {
    let p = require_profile(c, u)?;
    let today = today();
    let all_days = active_days(c, u)?;
    let span = match range {
        "7d" => Some(7),
        "30d" => Some(30),
        "90d" => Some(90),
        "all" => None,
        _ => return Err(ApiError::bad_request("range phải là 7d, 30d, 90d hoặc all")),
    };
    let from = match span {
        Some(n) => today - Duration::days(n - 1),
        None => {
            let first_attempt: Option<String> = c.query_row_cached(
                "SELECT MIN(started_at) FROM attempts WHERE user_id=?1",
                [u],
                |r| r.get(0),
            )?;
            all_days
                .iter()
                .copied()
                .chain(first_attempt.as_deref().and_then(local_date))
                .min()
                .unwrap_or(today)
                .min(today)
        }
    };
    let cur = period(c, lib, u, p.exam, from, today)?;
    let prev = span
        .map(|n| {
            period(
                c,
                lib,
                u,
                p.exam,
                from - Duration::days(n),
                from - Duration::days(1),
            )
        })
        .transpose()?;
    let goal = p.daily_minutes;
    let days = (today - from).num_days() + 1;
    let (streak_current, streak_longest) = streaks(&all_days, today);
    let mut daily = Vec::new();
    let mut d = from;
    while d <= today {
        daily.push(
            json!({"date":d.to_string(),"minutes":cur.seconds.get(&d).copied().unwrap_or(0)/60}),
        );
        d += Duration::days(1);
    }
    let heat_from = today - Duration::days(i64::from(today.weekday().num_days_from_monday()) + 77);
    let heat = day_seconds(c, u, heat_from, today)?;
    let mut heat_days = Vec::new();
    let mut d = heat_from;
    while d <= today {
        let m = heat.get(&d).copied().unwrap_or(0) / 60;
        let level = if m == 0 {
            0
        } else if m * 2 < goal {
            1
        } else if m < goal {
            2
        } else if m * 2 < goal * 3 {
            3
        } else {
            4
        };
        heat_days.push(json!({"date":d.to_string(),"minutes":m,"level":level}));
        d += Duration::days(1);
    }
    let totals = cur.totals(goal);
    let status = skill_status(c, lib, u, &p)?;
    let skills: Vec<Value> = ALL_SKILLS
        .iter()
        .map(|skill| {
            let a = cur.skill(skill);
            let before = prev.as_ref().map(|p| p.skill(skill));
            let trend: Vec<Value> = cur
                .weekly
                .iter()
                .rev()
                .take(13)
                .rev()
                .map(|(week, m)| {
                    let w = m.get(skill).copied().unwrap_or_default();
                    json!({"week":week,"exercises":w.exercises,"questions":w.questions,"accuracy":pct(w.accuracy()),"avg_band":w.band()})
                })
                .collect();
            let st = status.iter().find(|s| s.skill == *skill);
            json!({
                "skill": skill,
                "label_vi": skill_vi(skill),
                "exercises": a.exercises,
                "questions": a.questions,
                "correct": round1(a.correct),
                "accuracy": pct(a.accuracy()),
                "avg_band": a.band(),
                "trend": trend,
                "estimate": st.map(|s| status_json(s, p.exam)),
                "delta": before.map(|b| json!({
                    "exercises": a.exercises - b.exercises,
                    "questions": a.questions - b.questions,
                    "accuracy": a.accuracy().zip(b.accuracy()).map(|(x, y)| round1((x - y) * 100.0)),
                    "avg_band": a.band().zip(b.band()).map(|(x, y)| round1(x - y)),
                })),
            })
        })
        .collect();
    let previous_totals = prev.as_ref().map(|p| p.totals(goal));
    Ok(json!({
        "exam": p.exam.as_str(),
        "range": range,
        "from": from.to_string(),
        "to": today.to_string(),
        "time": {
            "source_note_vi": TIME_NOTE,
            "daily": daily,
            "total_minutes": totals["minutes"],
            "active_days": totals["active_days"],
            "days": days,
            "avg_minutes_per_day": round1(cur.minutes() as f64 / days as f64),
            "avg_minutes_per_active_day": round1(cur.minutes() as f64 / totals["active_days"].as_f64().unwrap_or(0.0).max(1.0)),
            "goal_minutes": goal,
            "goal_met_days": totals["goal_met_days"],
            "goal_met_pct": round1(totals["goal_met_days"].as_f64().unwrap_or(0.0) * 100.0 / days as f64),
            "streak_current": streak_current,
            "streak_longest": streak_longest,
            "by_lang": lang_minutes(c, u, from, today)?,
        },
        "vocab_coverage": match p.exam {
            Exam::Hsk => coverage_json(&hsk_words(c, lib, u)?, p.target),
            Exam::Jlpt => jlpt_coverage_json(
                &level_words(c, lib, u, "ja")?,
                &level_kanji(c, lib, u)?,
                p.target,
            ),
            Exam::Topik => topik_coverage_json(&level_words(c, lib, u, "ko")?, p.target),
            Exam::Toeic | Exam::Ielts => Value::Null,
        },
        "ko_sounds": if p.exam == Exam::Topik { ko_sound_errors(c, u, from, today)? } else { Value::Null },
        "heatmap": {"from": heat_from.to_string(), "to": today.to_string(), "weeks": 12, "days": heat_days},
        "skills": skills,
        "prediction": prediction(&p, &status),
        // E2 runs beside v1 (beta); the flag only decides which one the report shows first.
        "prediction_v2": crate::ability::prediction_json(c, lib, u, &p, &status, today)?,
        "predictor_primary": if crate::metrics::flag(c, u, "predictor_v2")? { "v2" } else { "v1" },
        "mock_timeline": mock_timeline(c, u, p.exam)?,
        "weaknesses": weaknesses(c, lib, u, p.exam, from, today)?,
        "comparison": {
            "previous_from": prev.as_ref().map(|p| p.from.to_string()),
            "previous_to": prev.as_ref().map(|p| p.to.to_string()),
            "current": totals,
            "previous": previous_totals,
            "delta": previous_totals.as_ref().map(|p| delta(&totals, p)),
            "note_vi": "Delta = kỳ này − kỳ trước cùng độ dài; độ chính xác tính bằng điểm phần trăm. Không có kỳ trước khi chọn all.",
        },
        "notes_vi": [
            TIME_NOTE,
            "Từ vựng chỉ tính lượt ôn của khóa từ (FSRS); flashcard SM-2 không lưu lịch sử từng lượt nên chỉ dùng cho danh sách từ hay quên.",
            "Ngữ pháp và YouTube không gắn kỳ thi nên tính chung cho mọi kỳ thi.",
            LANG_NOTE,
        ],
    }))
}

async fn summary(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<RangeQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    Ok(Json(summary_json(
        &c,
        &s.library,
        u,
        q.range.as_deref().unwrap_or("30d"),
    )?))
}

#[derive(Deserialize)]
struct WeekQuery {
    week: Option<String>,
}

pub(crate) fn parse_week(week: &str) -> Option<NaiveDate> {
    let (year, w) = week.split_once("-W")?;
    if year.len() != 4 || w.len() != 2 {
        return None;
    }
    NaiveDate::from_isoywd_opt(year.parse().ok()?, w.parse().ok()?, chrono::Weekday::Mon)
}

pub(crate) fn weekly_json(
    c: &Connection,
    lib: &Library,
    u: i64,
    week: Option<&str>,
) -> Result<Value, ApiError> {
    let p = require_profile(c, u)?;
    let today = today();
    let monday = match week {
        Some(w) => parse_week(w)
            .ok_or_else(|| ApiError::bad_request("week cần dạng YYYY-Www, ví dụ 2026-W51"))?,
        None => today - Duration::days(i64::from(today.weekday().num_days_from_monday())),
    };
    if monday > today {
        return Err(ApiError::bad_request("Tuần này chưa bắt đầu"));
    }
    let sunday = monday + Duration::days(6);
    let cur = period(c, lib, u, p.exam, monday, sunday)?;
    let prev = period(
        c,
        lib,
        u,
        p.exam,
        monday - Duration::days(7),
        sunday - Duration::days(7),
    )?;
    let goal = p.daily_minutes;
    let totals = cur.totals(goal);
    let prev_totals = prev.totals(goal);
    let all_days = active_days(c, u)?;
    let (streak, _) = streaks(&all_days, sunday.min(today));
    let habit = crate::habits::brief(c, u, sunday.min(today))?;
    // Tasks are about the week ahead, so an old report has none.
    let tasks = if sunday + Duration::days(7) >= today {
        crate::habits::tasks(c, lib, u, &p, today)?
    } else {
        Vec::new()
    };
    let feedback = crate::habits::feedback(c, u, p.exam, monday, sunday)?;
    let mut achievements = vec![format!(
        "Học {}/7 ngày, tổng {} phút",
        totals["active_days"], totals["minutes"]
    )];
    if totals["goal_met_days"].as_i64().unwrap_or(0) > 0 {
        achievements.push(format!(
            "Đạt mục tiêu {goal} phút/ngày trong {} ngày",
            totals["goal_met_days"]
        ));
    }
    if habit["weeks"].as_i64().unwrap_or(0) >= 2 {
        achievements.push(format!("Chuỗi {} tuần đạt nhịp", habit["weeks"]));
    }
    achievements.extend(feedback);
    let mut skills = Vec::new();
    for skill in ALL_SKILLS {
        let a = cur.skill(skill);
        let b = prev.skill(skill);
        if a.exercises == 0 && a.questions == 0 {
            continue;
        }
        let acc_delta = a
            .accuracy()
            .zip(b.accuracy())
            .map(|(x, y)| round1((x - y) * 100.0));
        if let Some(acc) = a.accuracy() {
            achievements.push(format!(
                "{}: {} câu, đúng {:.0}%{}",
                skill_vi(skill),
                a.questions,
                acc * 100.0,
                acc_delta
                    .map(|d| format!(" ({d:+} điểm % so với tuần trước)"))
                    .unwrap_or_default()
            ));
        } else if let Some(band) = a.band() {
            achievements.push(format!(
                "{}: {} bài, band tham khảo TB {band}",
                skill_vi(skill),
                a.exercises
            ));
        }
        skills.push(json!({"skill":skill,"label_vi":skill_vi(skill),"exercises":a.exercises,"questions":a.questions,"accuracy":pct(a.accuracy()),"avg_band":a.band(),"accuracy_delta":acc_delta}));
    }
    let mocks: Vec<Value> = mock_timeline(c, u, p.exam)?
        .into_iter()
        .filter(|m| {
            m["date"]
                .as_str()
                .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
                .is_some_and(|d| d >= monday && d <= sunday)
        })
        .collect();
    if !mocks.is_empty() {
        achievements.push(format!("Hoàn thành {} bài thi thử/chẩn đoán", mocks.len()));
    }
    let weak = weaknesses(c, lib, u, p.exam, monday, sunday)?;
    let roadmap = crate::roadmap::weekly_context(c, u, &p, monday, sunday)?;
    let next_week = roadmap
        .get("next_week")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| {
            json!({"source":"weaknesses","goals":weak["actions"].as_array().cloned().unwrap_or_default().into_iter().map(|a| json!({"label_vi":a["title_vi"],"action":{"page":a["page"],"params":a["params"]}})).collect::<Vec<_>>()})
        });
    let summary_vi = format!(
        "Tuần {}: học {} phút trong {}/7 ngày; {} câu Nghe/Đọc{}; {} bài Viết/Nói.",
        iso_week(monday),
        totals["minutes"],
        totals["active_days"],
        totals["questions"],
        totals["accuracy"]
            .as_f64()
            .map(|a| format!(" (đúng {a}%)"))
            .unwrap_or_default(),
        totals["submissions"]
    );
    Ok(json!({
        "week": iso_week(monday),
        "from": monday.to_string(),
        "to": sunday.to_string(),
        "exam": p.exam.as_str(),
        "complete": sunday < today,
        "summary_vi": summary_vi,
        "totals": totals,
        "previous": prev_totals,
        "delta": delta(&totals, &prev_totals),
        "streak": streak,
        "habit": habit,
        "tasks": tasks,
        "skills": skills,
        "achievements": achievements,
        "mocks": mocks,
        "weaknesses": weak,
        "roadmap": roadmap.get("this_week").cloned().unwrap_or(Value::Null),
        "next_week": next_week,
        "time_note_vi": TIME_NOTE,
        "time_by_lang": lang_minutes(c, u, monday, sunday)?,
    }))
}

async fn weekly(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<WeekQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    Ok(Json(weekly_json(&c, &s.library, u, q.week.as_deref())?))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn fixture_library() -> Library {
        let (library, report) = Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/library"),
        );
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        library
    }

    pub fn user(c: &Connection, name: &str, exam: &str, target: f64) -> i64 {
        c.execute_cached(
            "INSERT INTO users(username,display_name,password_hash) VALUES(?1,?1,'x')",
            [name],
        )
        .unwrap();
        let id = c.last_insert_rowid();
        crate::db::set_profile(c, id, exam, target, 30);
        id
    }

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn streaks_count_current_and_longest() {
        let today = d("2026-03-10");
        let days = [
            "2026-03-01",
            "2026-03-02",
            "2026-03-03",
            "2026-03-04",
            "2026-03-07",
            "2026-03-08",
            "2026-03-09",
        ]
        .map(d);
        assert_eq!(streaks(&days, today), (3, 4));
        let mut with_today = days.to_vec();
        with_today.push(today);
        assert_eq!(streaks(&with_today, today), (4, 4));
        assert_eq!(streaks(&[d("2026-03-01")], today), (0, 1));
        assert_eq!(streaks(&[], today), (0, 0));
    }

    #[test]
    fn iso_week_round_trips() {
        assert_eq!(iso_week(d("2026-12-31")), "2026-W53");
        assert_eq!(parse_week("2026-W53"), Some(d("2026-12-28")));
        assert_eq!(parse_week("2027-W01"), Some(d("2027-01-04")));
        assert!(parse_week("2026-W54").is_none());
        assert!(parse_week("2026W01").is_none());
        assert!(parse_week("26-W01").is_none());
    }

    fn practice(c: &Connection, u: i64, days_ago: i64, correct: i64, total: i64) {
        let at = format!("-{days_ago} days");
        c.execute_cached("INSERT INTO attempts(user_id,kind,exam,skill,section,started_at,finished_at,total,correct) VALUES(?1,'practice','toeic','reading','part5',datetime('now',?2),datetime('now',?2),?3,?4)",params![u,at,total,correct]).unwrap();
        let attempt = c.last_insert_rowid();
        for i in 0..total {
            c.execute_cached("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,created_at) VALUES(?1,?2,'test-reading-1',?3,'toeic','part5','word_form',2,'A',?4,datetime('now',?5))",params![attempt,u,format!("q{i}"),i<correct,at]).unwrap();
        }
    }

    #[test]
    fn summary_matches_sample_data_and_is_private() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let lib = fixture_library();
        let c = db.conn();
        let a = user(&c, "a", "toeic", 700.0);
        let b = user(&c, "b", "toeic", 700.0);
        let today = today();
        for (ago, secs) in [(0, 1800), (1, 600), (2, 2400), (10, 1200)] {
            let day = (today - Duration::days(ago)).to_string();
            c.execute_cached(
                "INSERT INTO study_time(user_id,day,seconds) VALUES(?1,?2,?3)",
                params![a, day, secs],
            )
            .unwrap();
            // Activity overlaps the same study; the larger source wins instead of being added.
            c.execute_cached(
                "INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3)",
                params![a, day, secs / 2],
            )
            .unwrap();
        }
        practice(&c, a, 0, 8, 10);
        practice(&c, a, 1, 6, 10);
        practice(&c, a, 9, 2, 10);
        let s = summary_json(&c, &lib, a, "7d").unwrap();
        assert_eq!(s["time"]["total_minutes"], 80);
        assert_eq!(s["time"]["active_days"], 3);
        assert_eq!(s["time"]["goal_met_days"], 2);
        assert_eq!(s["time"]["streak_current"], 3);
        assert_eq!(s["time"]["streak_longest"], 3);
        let reading = s["skills"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["skill"] == "reading")
            .unwrap();
        assert_eq!(reading["questions"], 20);
        assert_eq!(reading["exercises"], 2);
        assert_eq!(reading["accuracy"], 70.0);
        assert_eq!(reading["delta"]["questions"], 10);
        assert_eq!(reading["delta"]["accuracy"], 50.0);
        assert_eq!(s["comparison"]["delta"]["minutes"], 60.0);
        assert_eq!(s["heatmap"]["days"].as_array().unwrap().len() % 7, {
            (today.weekday().num_days_from_monday() as usize + 1) % 7
        });
        assert_eq!(
            s["weaknesses"]["question_types"][0]["skill_tag"],
            "word_form"
        );
        assert_eq!(
            s["weaknesses"]["question_types"][0]["action"]["params"]["mode"],
            "drill"
        );
        assert_eq!(s["prediction"]["confidence"], "low");
        let other = summary_json(&c, &lib, b, "7d").unwrap();
        assert_eq!(other["time"]["total_minutes"], 0);
        assert_eq!(other["skills"][1]["questions"], 0);
        assert!(summary_json(&c, &lib, a, "2y").is_err());
        let all = summary_json(&c, &lib, a, "all").unwrap();
        assert!(all["comparison"]["previous"].is_null());
        assert_eq!(all["time"]["total_minutes"], 100);
        let w = weekly_json(&c, &lib, a, None).unwrap();
        assert!(w["summary_vi"].as_str().unwrap().contains("phút"));
        assert!(weekly_json(&c, &lib, a, Some("2999-W01")).is_err());
    }

    #[test]
    fn hsk_coverage_counts_words_up_to_the_target_band() {
        let mut words: [LevelWords; 7] = std::array::from_fn(|i| LevelWords {
            level: i as u8 + 1,
            ..LevelWords::default()
        });
        words[0] = LevelWords {
            level: 1,
            total: 300,
            learned: 120,
            mastered: 30,
        };
        words[1] = LevelWords {
            level: 2,
            total: 200,
            learned: 10,
            mastered: 0,
        };
        words[2] = LevelWords {
            level: 3,
            total: 500,
            learned: 0,
            mastered: 0,
        };
        assert_eq!(hsk_missing(&words, 1.0), 180);
        assert_eq!(hsk_missing(&words, 3.0), 870);
        // 8 and 9 share band 7–9.
        assert_eq!(hsk_missing(&words, 9.0), hsk_missing(&words, 7.0));
        let cov = coverage_json(&words, 2.0);
        assert_eq!(cov["target_level"], 2);
        assert_eq!(cov["to_target"]["total"], 500);
        assert_eq!(cov["to_target"]["learned"], 130);
        assert_eq!(cov["to_target"]["learned_pct"], 26.0);
        assert_eq!(cov["to_target"]["mastered_pct"], 6.0);
        assert_eq!(cov["to_target"]["syllabus_words"], 500);
        // Bands with words beyond the target stay visible but marked.
        let levels = cov["levels"].as_array().unwrap();
        assert_eq!(levels.len(), 3);
        assert_eq!(levels[2]["in_target"], false);
        assert_eq!(levels[0]["mastered_pct"], 10.0);
        assert_eq!(hsk_part_target(1.0, "writing"), None);
        assert_eq!(hsk_part_target(1.0, "reading"), Some(60.0));
        assert_eq!(hsk_part_target(3.0, "writing"), Some(60.0));
        assert_eq!(hsk_part_target(3.0, "speaking"), None);
    }

    #[test]
    fn hsk_summary_splits_time_by_language_and_pools_the_streak() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let lib = fixture_library();
        let c = db.conn();
        let a = user(&c, "a", "toeic", 700.0);
        let b = user(&c, "b", "hsk", 3.0);
        crate::db::set_profile(&c, a, "hsk", 1.0, 30);
        let today = today();
        // Yesterday English only, today Chinese only: one pooled streak of 2 days.
        for (ago, lang, secs) in [(1, "en", 1200), (0, "zh", 600)] {
            let day = (today - Duration::days(ago)).to_string();
            c.execute_cached(
                "INSERT INTO study_time(user_id,day,seconds) VALUES(?1,?2,?3)",
                params![a, day, secs],
            )
            .unwrap();
            c.execute_cached(
                "INSERT INTO study_time_lang(user_id,day,lang,seconds) VALUES(?1,?2,?3,?4)",
                params![a, day, lang, secs],
            )
            .unwrap();
        }
        let s = summary_json(&c, &lib, a, "7d").unwrap();
        assert_eq!(s["exam"], "hsk");
        assert_eq!(s["time"]["streak_current"], 2);
        assert_eq!(s["time"]["total_minutes"], 30);
        let by_lang = s["time"]["by_lang"].as_array().unwrap();
        assert_eq!(by_lang[0]["lang"], "en");
        assert_eq!(by_lang[0]["minutes"], 20);
        assert_eq!(by_lang[1]["minutes"], 10);
        assert_eq!(by_lang[1]["pct"], 33.3);
        assert_eq!(s["vocab_coverage"]["target_level"], 1);
        // HSK1 has two parts (no writing) out of 200, each 0–100.
        let parts = s["prediction"]["parts"].as_array().unwrap();
        assert_eq!(parts.len(), 2);
        assert!(parts.iter().all(|p| p["max"] == 100 && p["target"] == 60.0));
        assert_eq!(s["prediction"]["target"], 120);
        assert!(s["weaknesses"]["grammar"].as_array().unwrap().is_empty());
        let w = weekly_json(&c, &lib, a, None).unwrap();
        assert!(w["time_by_lang"].as_array().unwrap().len() == 2);
        // Another learner's clock never leaks in.
        let other = summary_json(&c, &lib, b, "7d").unwrap();
        assert!(
            other["time"]["by_lang"]
                .as_array()
                .unwrap()
                .iter()
                .all(|l| l["minutes"] == 0)
        );
        assert_eq!(other["prediction"]["parts"].as_array().unwrap().len(), 3);
        // English summaries carry no HSK coverage.
        crate::db::set_profile(&c, a, "toeic", 700.0, 30);
        assert!(summary_json(&c, &lib, a, "7d").unwrap()["vocab_coverage"].is_null());
    }

    #[test]
    fn summary_stays_fast_on_large_history() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let lib = fixture_library();
        let mut c = db.conn();
        let u = user(&c, "big", "toeic", 800.0);
        let tx = c.transaction().unwrap();
        for i in 0..3000 {
            let at = format!("-{} hours", i * 3);
            tx.execute_cached("INSERT INTO attempts(user_id,kind,exam,skill,section,started_at,finished_at,total,correct) VALUES(?1,'practice','toeic','reading','part5',datetime('now',?2),datetime('now',?2),10,7)",params![u,at]).unwrap();
            let attempt = tx.last_insert_rowid();
            for q in 0..10 {
                tx.execute_cached("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,created_at) VALUES(?1,?2,'test-reading-1',?3,'toeic','part5',?4,2,'A',?5,datetime('now',?6))",params![attempt,u,format!("q{q}"),format!("tag{}",q%4),q%3!=0,at]).unwrap();
            }
        }
        for _ in 0..500 {
            tx.execute_cached(
                "INSERT INTO course_sessions(user_id,state_json,created_at) VALUES(?1,'{}',0)",
                [u],
            )
            .unwrap();
        }
        for i in 0..10000 {
            tx.execute_cached("INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at) VALUES(?1,?2,?3,3,1000,unixepoch('now')-?4)",params![u,format!("w{i}"),i/20+1,i*30]).unwrap();
        }
        for i in 0..365 {
            tx.execute_cached(
                "INSERT INTO study_time(user_id,day,seconds) VALUES(?1,date('now',?2),1800)",
                params![u, format!("-{i} days")],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        let started = std::time::Instant::now();
        let s = summary_json(&c, &lib, u, "90d").unwrap();
        let elapsed = started.elapsed();
        eprintln!("summary 90d on 30k answers: {elapsed:?}");
        assert!(s["skills"][1]["questions"].as_i64().unwrap() > 1000);
        // Debug build bound; release builds are several times faster.
        assert!(elapsed.as_millis() < 1500, "{elapsed:?}");
    }
}
