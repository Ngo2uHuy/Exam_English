//! Score predictor v2 (EFFECTIVENESS_PLAN.md §2.2, E2): Rasch ability per exam and skill from
//! first attempts only, an 80% score interval and a time-to-target forecast. It runs beside the
//! v1 share-correct estimate; the `predictor_v2` flag only picks which one the report shows first.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Duration, NaiveDate};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::content::{Exam, Library, Skill};
use crate::db::CachedExt;
use crate::reports::{Prof, SkillStatus, skill_vi};
use crate::{levels, scoring};

/// An answer's weight halves every 21 days (§2.2 step 1).
const HALF_LIFE_DAYS: f64 = 21.0;
/// N(2.5, 1): the middle of the mastery scale `practice_start` starts every learner at.
const PRIOR_MEAN: f64 = 2.5;
const PRIOR_VAR: f64 = 1.0;
const Z80: f64 = 1.2816;
/// Past-day snapshots are only read for the 28-day forecast and M1 (t−28), so older days are not
/// backfilled.
const KEEP_DAYS: i64 = 35;
const FORECAST_DAYS: i64 = 28;
/// Below this many study hours in the window the slope is the prior (§2.2 step 5).
const MIN_HOURS: f64 = 5.0;
/// About one item level per 200 hours: Cambridge's ~200 h per CEFR band, and one level is
/// ~200 TOEIC points on the selection scale, i.e. the plan's ~1.2 TOEIC points an hour.
const PRIOR_THETA_PER_HOUR: f64 = 1.0 / 200.0;

type SkillStats = (&'static str, Stats);

fn p(b: f64, t: f64) -> f64 {
    1.0 / (1.0 + (b - t).exp())
}

/// Decayed sufficient statistics of the Rasch likelihood: per item level the weighted answers
/// and weighted correct ones. Decay scales every weight alike, so the sums carry forward from
/// one snapshot to the next without re-reading old answers.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Stats {
    /// (item level, weight, weighted correct)
    pub levels: Vec<(f64, f64, f64)>,
    /// First attempts counted, undecayed.
    pub n: i64,
    /// Repeat answers of an already answered question, left out of θ.
    pub retries: i64,
}

impl Stats {
    pub fn add(&mut self, level: f64, ok: bool, w: f64) {
        let k = if ok { w } else { 0.0 };
        match self.levels.iter_mut().find(|l| l.0 == level) {
            Some(l) => {
                l.1 += w;
                l.2 += k;
            }
            None => self.levels.push((level, w, k)),
        }
        self.n += 1;
    }

    pub fn decay(&mut self, days: i64) {
        if days <= 0 {
            return;
        }
        let f = 0.5f64.powf(days as f64 / HALF_LIFE_DAYS);
        for l in &mut self.levels {
            l.1 *= f;
            l.2 *= f;
        }
    }

    /// MAP θ = argmax Σ w·log P + log N(2.5, 1) with P = 1/(1+e^(b−θ)), and its standard error
    /// 1/√(Σ w·P(1−P) + 1). Item difficulty enters every term, so adaptive selection (always
    /// ~78% expected) no longer pulls every learner to the same score.
    pub fn estimate(&self) -> (f64, f64) {
        let mut t = PRIOR_MEAN;
        for _ in 0..60 {
            let (mut g, mut h) = (-(t - PRIOR_MEAN) / PRIOR_VAR, 1.0 / PRIOR_VAR);
            for &(b, w, k) in &self.levels {
                let pr = p(b, t);
                g += k - w * pr;
                h += w * pr * (1.0 - pr);
            }
            let step = (g / h).clamp(-1.0, 1.0);
            t += step;
            if step.abs() < 1e-7 {
                break;
            }
        }
        let info = self
            .levels
            .iter()
            .map(|&(b, w, _)| w * p(b, t) * (1.0 - p(b, t)))
            .sum::<f64>()
            + 1.0 / PRIOR_VAR;
        (t, 1.0 / info.sqrt())
    }
}

/// A reference paper of one part: question share per item level and its length (§2.2 step 3).
#[derive(Clone, Debug)]
pub struct Form {
    pub levels: Vec<(f64, f64)>,
    pub questions: f64,
}

impl Form {
    /// Expected share correct at θ (test characteristic curve).
    pub fn share(&self, t: f64) -> f64 {
        self.levels.iter().map(|&(b, s)| s * p(b, t)).sum()
    }
    fn slope(&self, t: f64) -> f64 {
        self.levels
            .iter()
            .map(|&(b, s)| s * p(b, t) * (1.0 - p(b, t)))
            .sum()
    }
}

/// Approximate questions in one part of the real paper; only the binomial noise of a sitting
/// depends on it.
fn paper_questions(exam: Exam) -> f64 {
    match exam {
        Exam::Toeic => 100.0,
        Exam::Ielts | Exam::Hsk | Exam::Jlpt | Exam::Topik => 40.0,
    }
}

/// Level mix of the library items a learner aiming at `target` practises: level exams keep the
/// target's paper; all items of the part when none match, levels 1–5 evenly when there are none.
pub(crate) fn form(lib: &Library, exam: Exam, skill: Skill, target: f64) -> Form {
    let paper = levels::paper(exam, levels::level(exam, target));
    let mut all: BTreeMap<u8, f64> = BTreeMap::new();
    let mut same: BTreeMap<u8, f64> = BTreeMap::new();
    for it in lib.items_in(exam, Some(skill), None) {
        let q = it.questions.len() as f64;
        *all.entry(it.level).or_default() += q;
        if it
            .exam_level()
            .is_some_and(|l| levels::paper(exam, l) == paper)
        {
            *same.entry(it.level).or_default() += q;
        }
    }
    let pick = if same.values().sum::<f64>() > 0.0 {
        same
    } else {
        all
    };
    let total: f64 = pick.values().sum();
    let levels = if total > 0.0 {
        pick.into_iter()
            .map(|(l, q)| (f64::from(l), q / total))
            .collect()
    } else {
        (1..=5).map(|l| (f64::from(l), 0.2)).collect()
    };
    Form {
        levels,
        questions: paper_questions(exam),
    }
}

/// Part score from a share correct with the existing conversion tables (TOEIC section, IELTS
/// band, HSK/TOPIK 0–100, JLPT 0–60/0–120).
fn convert(exam: Exam, skill: Skill, share: f64) -> f64 {
    let correct = (share.clamp(0.0, 1.0) * 1000.0).round() as usize;
    scoring::estimate(exam, skill, correct, 1000).value
}

/// One part's predicted score: (value, 80% low, 80% high, score SD). The interval spreads θ ± SE
/// through the curve and adds the binomial noise of one sitting (§2.2 step 4).
pub fn part_score(exam: Exam, skill: Skill, form: &Form, theta: f64, se: f64) -> [f64; 4] {
    let s = form.share(theta);
    let noise: f64 = form
        .levels
        .iter()
        .map(|&(b, w)| w * p(b, theta) * (1.0 - p(b, theta)))
        .sum::<f64>()
        / form.questions;
    let sd = ((form.slope(theta) * se).powi(2) + noise).sqrt();
    let at = |x: f64| convert(exam, skill, x);
    [
        at(s),
        at(s - Z80 * sd),
        at(s + Z80 * sd),
        (at(s + sd) - at(s - sd)) / 2.0,
    ]
}

/// Mocks with a smaller share of never-answered questions inflate the score and are left out.
pub(crate) const MIN_NEW_SHARE: f64 = 0.7;

/// Brings the learner's snapshots of one exam up to today and returns today's statistics per
/// skill. Only answers newer than the last snapshot are read, so a report pays for new answers
/// once; days that had answers in the last five weeks get their own row for the forecast.
pub(crate) fn refresh(
    c: &Connection,
    lib: &Library,
    u: i64,
    exam: Exam,
    today: NaiveDate,
) -> rusqlite::Result<HashMap<&'static str, Stats>> {
    let e = exam.as_str();
    let mut stats: HashMap<&'static str, Stats> = HashMap::new();
    let (mut day, mut last) = (None::<NaiveDate>, 0i64);
    {
        let mut st = c.prepare_cached(
            "SELECT skill,day,last_answer_id,stats FROM ability_snapshots WHERE user_id=?1 AND exam=?2 AND stats IS NOT NULL
             AND day=(SELECT MAX(day) FROM ability_snapshots WHERE user_id=?1 AND exam=?2 AND stats IS NOT NULL)",
        )?;
        let rows = st.query_map(params![u, e], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        for row in rows {
            let (skill, d, id, s) = row?;
            let (Some(skill), Ok(s), Ok(d)) = (
                Skill::parse(&skill),
                serde_json::from_str::<Stats>(&s),
                NaiveDate::parse_from_str(&d, "%Y-%m-%d"),
            ) else {
                continue;
            };
            day = Some(d);
            last = last.max(id);
            stats.insert(skill.as_str(), s);
        }
    }
    let keep_from = today - Duration::days(KEEP_DAYS);
    let mut out: Vec<(NaiveDate, i64, Vec<SkillStats>)> = Vec::new();
    let snap = |s: &HashMap<&'static str, Stats>| -> Vec<SkillStats> {
        s.iter().map(|(k, v)| (*k, v.clone())).collect()
    };
    let mut dirty = false;
    {
        // Rowid order is answer order; a question answered before (practice or mock) is a retry.
        let mut st = c.prepare_cached(
            "SELECT id,item_id,question_id,level,correct,created_at,attempt_id,hinted FROM answers WHERE user_id=?1 AND exam=?2 AND id>?3 ORDER BY id",
        )?;
        // One probe per question of the batch instead of one per answer: a long catch-up
        // (first report after an upgrade) repeats the same few hundred questions.
        let mut probe = c.prepare_cached(
            "SELECT EXISTS(SELECT 1 FROM answers WHERE user_id=?1 AND item_id=?2 AND question_id=?3 AND id<=?4)",
        )?;
        let mut seen: HashMap<String, HashSet<String>> = HashMap::new();
        // Low-novelty mocks (idx_attempts_low_novelty; the literal is MIN_NEW_SHARE).
        let stale: HashSet<i64> = c
            .prepare_cached(
                "SELECT id FROM attempts WHERE user_id=?1 AND exam=?2 AND new_share<0.7",
            )?
            .query_map(params![u, e], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        // Today's UTC offset instead of SQLite 'localtime' per row, which dominated a catch-up;
        // only an answer within an hour of a DST switch can land on the neighbouring day.
        let offset = i64::from(chrono::Local::now().offset().local_minus_utc());
        let mut minute = (String::new(), today);
        let mut rows = st.query(params![u, e, last])?;
        while let Some(r) = rows.next()? {
            let id: i64 = r.get(0)?;
            let (level, ok): (f64, bool) = (r.get(3)?, r.get(4)?);
            let item = r.get_ref(1)?.as_str().unwrap_or_default();
            let question = r.get_ref(2)?.as_str().unwrap_or_default();
            let retry = if seen.get(item).is_some_and(|q| q.contains(question)) {
                true
            } else {
                seen.entry(item.to_owned())
                    .or_default()
                    .insert(question.to_owned());
                last > 0
                    && probe.query_row(params![u, item, question, last], |r| r.get::<_, bool>(0))?
            };
            let at = r.get_ref(5)?.as_str().unwrap_or_default();
            if at.get(..16) != Some(minute.0.as_str()) {
                let local = chrono::NaiveDateTime::parse_from_str(at, "%Y-%m-%d %H:%M:%S")
                    .map_or(today, |t| (t + Duration::seconds(offset)).date());
                minute = (at.get(..16).unwrap_or_default().to_owned(), local);
            }
            let d = minute.1;
            match day {
                Some(cur) if d > cur => {
                    if dirty && cur >= keep_from {
                        out.push((cur, last, snap(&stats)));
                    }
                    for s in stats.values_mut() {
                        s.decay((d - cur).num_days());
                    }
                    day = Some(d);
                }
                None => day = Some(d),
                _ => {}
            }
            last = id;
            dirty = true;
            let Some(skill) = lib.item(item).map(|it| it.skill.as_str()) else {
                continue;
            };
            let s = stats.entry(skill).or_default();
            if retry {
                s.retries += 1;
            } else if !r.get::<_, bool>(7)? && !stale.contains(&r.get(6)?) {
                let age = day.map_or(0, |cur| (cur - d).num_days().max(0));
                s.add(level, ok, 0.5f64.powf(age as f64 / HALF_LIFE_DAYS));
            }
        }
    }
    let Some(cur) = day else {
        return Ok(stats);
    };
    if cur < today {
        if dirty && cur >= keep_from {
            out.push((cur, last, snap(&stats)));
        }
        for s in stats.values_mut() {
            s.decay((today - cur).num_days());
        }
        dirty = true;
    }
    if dirty && cur <= today {
        out.push((today, last, snap(&stats)));
    }
    if !out.is_empty() {
        let tx = c.unchecked_transaction()?;
        {
            let mut ins = tx.prepare_cached(
                "INSERT INTO ability_snapshots(user_id,exam,skill,day,theta,se,n,last_answer_id,stats) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
                 ON CONFLICT(user_id,exam,skill,day) DO UPDATE SET theta=excluded.theta,se=excluded.se,n=excluded.n,last_answer_id=excluded.last_answer_id,stats=excluded.stats",
            )?;
            for (d, id, rows) in &out {
                for (skill, s) in rows {
                    let (t, se) = s.estimate();
                    let js = serde_json::to_string(s).unwrap_or_default();
                    ins.execute(params![u, e, skill, d.to_string(), t, se, s.n, id, js])?;
                }
            }
        }
        tx.commit()?;
    }
    Ok(stats)
}

/// How one exam builds its total from parts: (skill, weight in the total, part max).
fn layout(exam: Exam, target: f64) -> Vec<(&'static str, f64, f64)> {
    match exam {
        Exam::Toeic => vec![("listening", 1.0, 495.0), ("reading", 1.0, 495.0)],
        Exam::Ielts => ["listening", "reading", "writing", "speaking"]
            .map(|s| (s, 0.25, 9.0))
            .to_vec(),
        Exam::Hsk => {
            let paper = crate::zh::blueprint::paper(crate::reports::hsk_level(target));
            let mut v = vec![("listening", 1.0, 100.0), ("reading", 1.0, 100.0)];
            if paper.writing_min > 0 {
                v.push(("writing", 1.0, 100.0));
            }
            v
        }
        Exam::Jlpt => {
            // Each 得点区分 takes its skill's share, as in v1: weight = section maxima of the skill
            // over the skill's own scale (聴解 0–60, the rest 0–120).
            let paper = crate::ja::blueprint::paper(target.round().clamp(1.0, 5.0) as u8);
            let (l, r) = paper.sections.iter().fold((0.0, 0.0), |a, s| {
                if s.skill == Skill::Listening {
                    (a.0 + f64::from(s.max), a.1)
                } else {
                    (a.0, a.1 + f64::from(s.max))
                }
            });
            vec![("listening", l / 60.0, 60.0), ("reading", r / 120.0, 120.0)]
        }
        Exam::Topik if target.round() >= 3.0 => vec![
            ("listening", 1.0, 100.0),
            ("writing", 1.0, 100.0),
            ("reading", 1.0, 100.0),
        ],
        Exam::Topik => vec![("listening", 1.0, 100.0), ("reading", 1.0, 100.0)],
    }
}

/// (skill, weight, part max, part score the target asks for): each part takes the same share of
/// its maximum as the target total does of the highest total.
pub(crate) fn target_parts(exam: Exam, target: f64) -> Vec<(&'static str, f64, f64, f64)> {
    let parts = layout(exam, target);
    let (_, _, high, goal) = total_scale(exam, target, parts.len());
    let share = goal.map_or(0.6, |g| (g / high).clamp(0.0, 1.0));
    parts
        .into_iter()
        .map(|(s, w, max)| (s, w, max, share * max))
        .collect()
}

/// (rounding step, lowest, highest) of the exam total, and the target total when there is one.
fn total_scale(exam: Exam, target: f64, parts: usize) -> (f64, f64, f64, Option<f64>) {
    match exam {
        Exam::Toeic => (5.0, 10.0, 990.0, Some(target)),
        Exam::Ielts => (0.5, 0.0, 9.0, Some(target)),
        Exam::Hsk => {
            let paper = crate::zh::blueprint::paper(crate::reports::hsk_level(target));
            (
                1.0,
                0.0,
                100.0 * parts as f64,
                paper.pass_score.map(f64::from),
            )
        }
        Exam::Jlpt => {
            let paper = crate::ja::blueprint::paper(target.round().clamp(1.0, 5.0) as u8);
            (
                1.0,
                0.0,
                f64::from(paper.max_score),
                Some(f64::from(paper.pass_score)),
            )
        }
        Exam::Topik => (
            1.0,
            0.0,
            100.0 * parts as f64,
            Some(scoring::topik_cut(target.round().clamp(1.0, 6.0) as u8)),
        ),
    }
}

/// Weighted least-squares slope of score on cumulative study hours; None with fewer than two
/// distinct hour values.
pub fn slope(points: &[(f64, f64, f64)]) -> Option<f64> {
    let sw: f64 = points.iter().map(|p| p.2).sum();
    if points.len() < 2 || sw <= 0.0 {
        return None;
    }
    let mx = points.iter().map(|p| p.2 * p.0).sum::<f64>() / sw;
    let my = points.iter().map(|p| p.2 * p.1).sum::<f64>() / sw;
    let sxx: f64 = points.iter().map(|p| p.2 * (p.0 - mx).powi(2)).sum();
    let sxy: f64 = points.iter().map(|p| p.2 * (p.0 - mx) * (p.1 - my)).sum();
    (sxx > 1e-9).then(|| sxy / sxx)
}

/// Time to target (§2.2 step 5): no date when the slope is not positive; the prior slope below
/// five study hours, labelled as such.
pub fn forecast(
    points: &[(f64, f64, f64)],
    hours: f64,
    prior: f64,
    gap: Option<f64>,
    today: NaiveDate,
    exam_date: Option<NaiveDate>,
) -> Value {
    let fitted = (hours >= MIN_HOURS).then(|| slope(points)).flatten();
    let (rate, source) = match fitted {
        Some(s) => (s, "data"),
        None => (prior, "prior"),
    };
    let minutes_per_day = hours * 60.0 / FORECAST_DAYS as f64;
    let reached = gap.is_some_and(|g| g <= 0.0);
    let hours_needed = gap.filter(|g| *g > 0.0 && rate > 0.0).map(|g| g / rate);
    let eta = hours_needed
        .filter(|_| minutes_per_day > 0.0)
        .map(|h| today + Duration::days((h * 60.0 / minutes_per_day).ceil() as i64));
    let days_left = exam_date.map(|d| (d - today).num_days()).filter(|d| *d > 0);
    let need = hours_needed
        .zip(days_left)
        .map(|(h, d)| h * 60.0 / d as f64);
    let r1 = |v: f64| (v * 10.0).round() / 10.0;
    json!({
        "slope_per_hour": (rate * 1000.0).round() / 1000.0,
        "slope_source": source,
        "hours_window": r1(hours),
        "points": points.len(),
        "reached": reached,
        "no_progress": !reached && gap.is_some() && rate <= 0.0,
        "hours_needed": hours_needed.map(r1),
        "minutes_per_day": r1(minutes_per_day),
        "eta": eta.map(|d| d.to_string()),
        "days_left": days_left,
        "need_minutes_per_day": need.map(f64::round),
        "extra_minutes_per_day": need.map(|n| (n - minutes_per_day).max(0.0).round()),
        "note_vi": match (source, reached) {
            (_, true) => "Đã đạt mục tiêu theo dự đoán v2.",
            ("prior", _) => "Dưới 5 giờ học trong 28 ngày: tốc độ tiến bộ là ước lượng thô (prior ≈ 1 bậc độ khó / 200 giờ, ~1,2 điểm TOEIC/giờ), chưa phải của bạn.",
            _ if rate <= 0.0 => "28 ngày qua điểm dự đoán chưa tăng theo giờ học nên chưa tính được ngày đạt mục tiêu.",
            _ => "Tốc độ = hồi quy điểm dự đoán theo số giờ học cộng dồn trong 28 ngày.",
        },
    })
}

/// v2 prediction of the report (beta): per-part Rasch scores with 80% intervals, the exam total
/// and the forecast. Writing/speaking (and parts without answers) borrow v1's value.
pub(crate) fn prediction_json(
    c: &Connection,
    lib: &Library,
    u: i64,
    p: &Prof,
    status: &[SkillStatus],
    today: NaiveDate,
) -> rusqlite::Result<Value> {
    let stats = refresh(c, lib, u, p.exam, today)?;
    let lay = layout(p.exam, p.target);
    let forms: Vec<Option<Form>> = lay
        .iter()
        .map(|(s, _, _)| {
            let sk = Skill::parse(s)?;
            let objective = matches!(sk, Skill::Listening | Skill::Reading)
                || (p.exam == Exam::Hsk && sk == Skill::Writing);
            objective.then(|| form(lib, p.exam, sk, p.target))
        })
        .collect();
    let v1 = |s: &str| status.iter().find(|x| x.skill == s);
    // Per part: Some((θ, se)) when Rasch scores it, else v1's value is held constant.
    let score_at = |thetas: &dyn Fn(&str) -> Option<(f64, f64)>| -> Vec<Option<[f64; 4]>> {
        lay.iter()
            .zip(&forms)
            .map(|((s, _, _), f)| match (f, thetas(s), Skill::parse(s)) {
                (Some(f), Some((t, se)), Some(sk)) => Some(part_score(p.exam, sk, f, t, se)),
                _ => v1(s).and_then(|x| x.current).map(|v| [v, v, v, 0.0]),
            })
            .collect()
    };
    let now_theta = |s: &str| stats.get(s).filter(|st| st.n > 0).map(Stats::estimate);
    let parts = score_at(&now_theta);
    let (step, lo_cap, hi_cap, target) = total_scale(p.exam, p.target, lay.len());
    let total = |parts: &[Option<[f64; 4]>]| -> Option<(f64, f64)> {
        let mut sum = 0.0;
        let mut var = 0.0;
        for ((_, w, _), v) in lay.iter().zip(parts) {
            let v = (*v)?;
            sum += w * v[0];
            var += (w * v[3]).powi(2);
        }
        Some((sum, var.sqrt()))
    };
    let round = |v: f64| ((v / step).round() * step).clamp(lo_cap, hi_cap);
    let now = total(&parts);

    // Forecast: the exam total on each snapshot day of the window against cumulative hours.
    let from = today - Duration::days(FORECAST_DAYS - 1);
    let mut by_day: BTreeMap<String, Vec<(String, f64, f64)>> = BTreeMap::new();
    {
        let mut st = c.prepare_cached(
            "SELECT day,skill,theta,se FROM ability_snapshots WHERE user_id=?1 AND exam=?2 AND day>=?3 AND day<=?4",
        )?;
        let rows = st.query_map(
            params![u, p.exam.as_str(), from.to_string(), today.to_string()],
            |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        for row in rows {
            let (d, s, t, se) = row?;
            by_day.entry(d).or_default().push((s, t, se));
        }
    }
    let mut seconds: BTreeMap<String, i64> = BTreeMap::new();
    {
        let mut st = c.prepare_cached(
            "SELECT day,seconds FROM study_time_lang WHERE user_id=?1 AND lang=?2 AND day>=?3 AND day<=?4",
        )?;
        let rows = st.query_map(
            params![u, p.exam.lang(), from.to_string(), today.to_string()],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )?;
        for row in rows {
            let (d, s) = row?;
            seconds.insert(d, s);
        }
    }
    let hours = seconds.values().sum::<i64>() as f64 / 3600.0;
    let mut points = Vec::new();
    let mut held: HashMap<String, (f64, f64)> = HashMap::new();
    for (d, rows) in &by_day {
        for (s, t, se) in rows {
            held.insert(s.clone(), (*t, *se));
        }
        let x = seconds.range(..=d.clone()).map(|(_, s)| *s).sum::<i64>() as f64 / 3600.0;
        if let Some((y, sd)) = total(&score_at(&|s| held.get(s).copied())) {
            points.push((x, y, 1.0 / sd.max(1e-6).powi(2)));
        }
    }
    let prior = now.map_or(0.0, |_| {
        let shift = |dt: f64| {
            total(&score_at(&|s| now_theta(s).map(|(t, se)| (t + dt, se)))).map_or(0.0, |v| v.0)
        };
        (shift(0.25) - shift(-0.25)) / 0.5 * PRIOR_THETA_PER_HOUR
    });
    let exam_date = p
        .exam_date
        .as_deref()
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok());
    let gap = now.zip(target).map(|((v, _), t)| t - v);

    let rows: Vec<Value> = lay
        .iter()
        .zip(&parts)
        .map(|((s, _, max), v)| {
            let st = stats.get(s).filter(|st| st.n > 0);
            let (t, se) = st.map(Stats::estimate).unzip();
            let r2 = |x: f64| (x * 100.0).round() / 100.0;
            json!({
                "skill": s, "label_vi": skill_vi(s), "max": max,
                "value": v.map(|v| v[0]), "lo": v.map(|v| v[1]), "hi": v.map(|v| v[2]),
                "theta": t.map(r2), "se": se.map(r2),
                "n": st.map_or(0, |s| s.n), "retries_excluded": stats.get(s).map_or(0, |s| s.retries),
                "source": if t.is_some() { "rasch" } else { v1(s).map_or("none", |x| x.source) },
            })
        })
        .collect();
    let missing: Vec<&str> = lay
        .iter()
        .zip(&parts)
        .filter(|(_, v)| v.is_none())
        .map(|((s, _, _), _)| *s)
        .collect();
    Ok(json!({
        "beta": true,
        "model": "rasch_map",
        "interval": 0.8,
        "value": now.map(|(v, _)| round(v)),
        "lo": now.map(|(v, sd)| round(v - Z80 * sd)),
        "hi": now.map(|(v, sd)| round(v + Z80 * sd)),
        "target": target,
        "gap": gap.map(|g| (g.max(0.0) / step).round() * step),
        "parts": rows,
        "missing": missing,
        "forecast": now.map(|_| forecast(&points, hours, prior, gap, today, exam_date)),
        "note_vi": "Beta: năng lực θ (Rasch) theo độ khó từng câu, bỏ câu làm lại; điểm = số câu đúng kỳ vọng trên một đề chuẩn quy đổi bằng bảng hiện có; khoảng 80% gồm sai số ước lượng và độ dao động của một lần thi. Viết/Nói lấy từ dự đoán cũ.",
    }))
}

/// M1 (§3.1): change of θ per skill over the last 28 days of snapshots, per study hour of the
/// exam's language. Snapshots are written when the report is opened.
pub(crate) fn m1_json(
    c: &Connection,
    u: i64,
    exam: Exam,
    today: NaiveDate,
) -> rusqlite::Result<Value> {
    let start = today - Duration::days(FORECAST_DAYS);
    let mut rows: Vec<(String, String, f64, f64)> = Vec::new();
    {
        let mut st = c.prepare_cached(
            "SELECT skill,day,theta,se FROM ability_snapshots WHERE user_id=?1 AND exam=?2 AND day>=?3 AND day<=?4 ORDER BY skill,day",
        )?;
        let it = st.query_map(
            params![
                u,
                exam.as_str(),
                (start - Duration::days(KEEP_DAYS - FORECAST_DAYS)).to_string(),
                today.to_string()
            ],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        for row in it {
            rows.push(row?);
        }
    }
    let start_s = start.to_string();
    let mut skills = Vec::new();
    for skill in ["listening", "reading", "writing"] {
        let of: Vec<&(String, String, f64, f64)> = rows.iter().filter(|r| r.0 == skill).collect();
        // Baseline: the last snapshot on or before t−28, else the first one in the window.
        let (Some(base), Some(last)) = (
            of.iter().rev().find(|r| r.1 <= start_s).or(of.first()),
            of.last(),
        ) else {
            continue;
        };
        let secs: i64 = c.query_row_cached(
            "SELECT COALESCE(SUM(seconds),0) FROM study_time_lang WHERE user_id=?1 AND lang=?2 AND day>?3 AND day<=?4",
            params![u, exam.lang(), base.1, last.1],
            |r| r.get(0),
        )?;
        let h = secs as f64 / 3600.0;
        let d = last.2 - base.2;
        let r2 = |x: f64| (x * 1000.0).round() / 1000.0;
        skills.push(json!({
            "skill": skill, "from": base.1, "to": last.1, "theta_from": r2(base.2), "theta_to": r2(last.2),
            "delta": r2(d), "delta_se": r2(base.3.hypot(last.3)), "hours": r2(h),
            "per_hour": (h > 0.0).then(|| r2(d / h)),
        }))
    }
    Ok(json!({"skills": skills}))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// splitmix64: deterministic draws without a new dependency.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> f64 {
            self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
        }
        fn hit(&mut self, pr: f64) -> bool {
            self.next() < pr
        }
    }

    fn toeic_form() -> Form {
        Form {
            levels: vec![(1.0, 0.15), (2.0, 0.25), (3.0, 0.3), (4.0, 0.2), (5.0, 0.1)],
            questions: 100.0,
        }
    }

    /// One sitting of the reference paper: fixed level mix, a coin per question.
    fn sit(rng: &mut Rng, f: &Form, t: f64) -> f64 {
        let mut k = 0.0;
        for &(b, s) in &f.levels {
            for _ in 0..(s * f.questions).round() as usize {
                k += f64::from(u8::from(rng.hit(p(b, t))));
            }
        }
        k / f.questions
    }

    /// `practice_start` adaptive selection on a bank of `bank` questions per level: rank by
    /// distance from the 0.70–0.85 band around 0.78 (target 750 → level 3.75), unseen first,
    /// then the oldest seen; Elo mastery update 0.4 as in `practice_submit`. A question seen
    /// before is answered from memory (90%). Returns (level, correct, retry) per answer.
    fn adaptive(rng: &mut Rng, theta: f64, answers: usize, bank: usize) -> Vec<(f64, bool, bool)> {
        let mut rating = 2.5f64;
        let mut next = [0usize; 6];
        let mut out = Vec::new();
        for _ in 0..answers {
            let rank = |l: f64| {
                let pr = p(l, rating);
                let outside = if pr < 0.70 {
                    0.70 - pr
                } else if pr > 0.85 {
                    pr - 0.85
                } else {
                    0.0
                };
                outside * 10.0 + (pr - 0.78).abs() + (l - 3.75).max(0.0) * 0.1
            };
            let level = (1usize..=5)
                .min_by(|a, b| rank(*a as f64).total_cmp(&rank(*b as f64)))
                .unwrap_or(3);
            let retry = next[level] >= bank;
            next[level] += 1;
            let b = level as f64;
            let ok = rng.hit(if retry { 0.9 } else { p(b, theta) });
            rating = (rating + 0.4 * (f64::from(u8::from(ok)) - p(b, rating))).clamp(0.0, 5.0);
            out.push((b, ok, retry));
        }
        out
    }

    #[test]
    fn recovers_known_theta_on_synthetic_answers() {
        let mut rng = Rng(7);
        for theta in [0.5, 1.5, 2.5, 3.5, 4.5] {
            let mut s = Stats::default();
            for i in 0..3000 {
                let b = f64::from((i % 5) as u8 + 1);
                s.add(b, rng.hit(p(b, theta)), 1.0);
            }
            let (t, se) = s.estimate();
            assert!((t - theta).abs() < 0.15, "θ {theta}: got {t}");
            assert!((t - theta).abs() < 3.0 * se + 0.02, "θ {theta}: {t} ± {se}");
        }
        assert_eq!(Stats::default().estimate(), (PRIOR_MEAN, 1.0));
    }

    #[test]
    fn interval_shrinks_with_more_answers_and_decays_with_age() {
        let mut rng = Rng(11);
        let f = toeic_form();
        let mut widths = Vec::new();
        let mut ses = Vec::new();
        for n in [20, 200, 2000] {
            let mut s = Stats::default();
            for i in 0..n {
                let b = f64::from((i % 5) as u8 + 1);
                s.add(b, rng.hit(p(b, 3.0)), 1.0);
            }
            let (t, se) = s.estimate();
            let [v, lo, hi, _] = part_score(Exam::Toeic, Skill::Listening, &f, t, se);
            assert!(lo <= v && v <= hi);
            ses.push(se);
            widths.push(hi - lo);
        }
        assert!(ses[0] > ses[1] && ses[1] > ses[2], "{ses:?}");
        assert!(widths[0] > widths[1] && widths[1] > widths[2], "{widths:?}");
        // Even a perfect θ keeps the noise of one sitting.
        let [_, lo, hi, _] = part_score(Exam::Toeic, Skill::Listening, &f, 3.0, 0.0);
        assert!(hi - lo >= 40.0, "{lo}..{hi}");
        let mut s = Stats::default();
        s.add(2.0, true, 1.0);
        s.decay(21);
        assert!((s.levels[0].1 - 0.5).abs() < 1e-9 && (s.levels[0].2 - 0.5).abs() < 1e-9);
    }

    /// E2 done-criteria: 1 000 simulated TOEIC learners practise adaptively like `practice_start`
    /// (with repeats once the bank runs out); v2 lands within 40 points and does not collapse to
    /// 790, and its 80% interval holds a real sitting 75–85% of the time.
    #[test]
    fn simulated_adaptive_learners_are_recovered_without_collapsing_to_790() {
        let mut rng = Rng(2026);
        let f = toeic_form();
        let (mut err_v2, mut err_v1, mut covered) = (0.0, 0.0, 0usize);
        let (mut v1s, mut truths) = (Vec::new(), Vec::new());
        let n = 1000;
        for _ in 0..n {
            let theta = 0.5 + 4.5 * rng.next();
            let (mut pred, mut lo, mut hi, mut var, mut truth, mut real, mut v1) =
                (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
            for skill in [Skill::Listening, Skill::Reading] {
                let answers = adaptive(&mut rng, theta, 200, 40);
                let mut s = Stats::default();
                for &(b, ok, retry) in &answers {
                    if !retry {
                        s.add(b, ok, 1.0);
                    }
                }
                let (t, se) = s.estimate();
                let [v, _, _, sd] = part_score(Exam::Toeic, skill, &f, t, se);
                pred += v;
                var += sd * sd;
                truth += convert(Exam::Toeic, skill, f.share(theta));
                real += convert(Exam::Toeic, skill, sit(&mut rng, &f, theta));
                // v1: share correct of the latest 60 answers, retries included.
                let recent = &answers[answers.len() - 60..];
                let k = recent.iter().filter(|a| a.1).count();
                v1 += scoring::toeic_section(k, 60, skill);
            }
            lo += pred - Z80 * var.sqrt();
            hi += pred + Z80 * var.sqrt();
            err_v2 += (pred - truth).abs();
            err_v1 += (v1 - truth).abs();
            covered += usize::from(lo <= real && real <= hi);
            v1s.push(v1);
            truths.push((truth, pred));
        }
        let mae = err_v2 / n as f64;
        let coverage = covered as f64 / n as f64;
        assert!(mae <= 40.0, "v2 MAE {mae}");
        assert!(
            err_v1 / n as f64 > 2.0 * mae,
            "v1 MAE {} vs v2 {mae}",
            err_v1 / n as f64
        );
        assert!((0.75..=0.85).contains(&coverage), "coverage {coverage}");
        // v1 piles up near 790 whatever the learner; v2 follows the true score at both ends.
        let near = v1s.iter().filter(|v| (**v - 790.0).abs() <= 100.0).count();
        assert!(near * 10 >= n * 6, "v1 near 790: {near}");
        for range in [0.0..400.0, 750.0..1000.0] {
            let group: Vec<&(f64, f64)> = truths.iter().filter(|t| range.contains(&t.0)).collect();
            assert!(group.len() >= 50, "{range:?}: {}", group.len());
            let bias = group.iter().map(|t| t.1 - t.0).sum::<f64>() / group.len() as f64;
            assert!(bias.abs() <= 40.0, "{range:?}: bias {bias}");
        }
    }

    #[test]
    fn forecast_uses_the_prior_below_five_hours_and_no_date_without_progress() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
        let exam = NaiveDate::from_ymd_opt(2027, 1, 30).unwrap();
        let f = forecast(&[], 2.0, 1.2, Some(120.0), today, Some(exam));
        assert_eq!(f["slope_source"], "prior");
        assert_eq!(f["hours_needed"], 100.0);
        assert_eq!(f["days_left"], 60);
        assert_eq!(f["need_minutes_per_day"], 100.0);
        // 2 h over 28 days ≈ 4.3 min/day.
        assert_eq!(f["extra_minutes_per_day"], 96.0);
        assert!(f["eta"].is_string());
        // Ten hours, score rising 2 points an hour: the data slope wins.
        let rising: Vec<(f64, f64, f64)> = (0..10)
            .map(|h| (f64::from(h), 600.0 + 2.0 * f64::from(h), 1.0))
            .collect();
        let f = forecast(&rising, 10.0, 1.2, Some(100.0), today, None);
        assert_eq!(f["slope_source"], "data");
        assert_eq!(f["slope_per_hour"], 2.0);
        assert_eq!(f["hours_needed"], 50.0);
        assert!(f["need_minutes_per_day"].is_null());
        let flat: Vec<(f64, f64, f64)> = (0..10)
            .map(|h| (f64::from(h), 600.0 - f64::from(h), 1.0))
            .collect();
        let f = forecast(&flat, 10.0, 1.2, Some(100.0), today, Some(exam));
        assert!(f["eta"].is_null() && f["hours_needed"].is_null());
        assert_eq!(f["no_progress"], true);
        let f = forecast(&rising, 10.0, 1.2, Some(-5.0), today, None);
        assert_eq!(f["reached"], true);
        assert!(f["eta"].is_null());
        assert_eq!(slope(&[(1.0, 5.0, 1.0)]), None);
    }

    fn answer(c: &Connection, u: i64, q: &str, ok: bool, days_ago: i64) {
        let at = format!("-{days_ago} days");
        c.execute_cached("INSERT INTO attempts(user_id,kind,exam,skill,section) VALUES(?1,'practice','toeic','reading','part5')", [u]).unwrap();
        let attempt = c.last_insert_rowid();
        c.execute_cached(
            "INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,created_at) VALUES(?1,?2,'test-reading-1',?3,'toeic','part5','word_form',2,'A',?4,datetime('now',?5))",
            params![attempt, u, q, ok, at],
        )
        .unwrap();
    }

    #[test]
    fn retries_are_excluded_and_snapshots_carry_forward() {
        let db = crate::db::Db::open_in_memory().unwrap();
        let c = db.conn();
        let lib = crate::reports::tests::fixture_library();
        let u = crate::reports::tests::user(&c, "ab", "toeic", 750.0);
        let other = crate::reports::tests::user(&c, "cd", "toeic", 750.0);
        let today = chrono::Local::now().date_naive();
        answer(&c, u, "q1", false, 3);
        answer(&c, u, "q2", false, 3);
        // The same questions again, now right: memory, not ability.
        for _ in 0..5 {
            answer(&c, u, "q1", true, 1);
            answer(&c, u, "q2", true, 1);
        }
        answer(&c, other, "q1", true, 0);
        let s = refresh(&c, &lib, u, Exam::Toeic, today).unwrap();
        let r = &s["reading"];
        assert_eq!((r.n, r.retries), (2, 10));
        let (t, _) = r.estimate();
        assert!(t < PRIOR_MEAN, "two misses must lower θ: {t}");
        // A row for each answer day in the window and today, never for the other learner.
        let days: Vec<String> = c
            .prepare("SELECT day FROM ability_snapshots WHERE user_id=?1 ORDER BY day")
            .unwrap()
            .query_map([u], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(days.len(), 3, "{days:?}");
        assert_eq!(days.last().unwrap(), &today.to_string());
        // Nothing new: same statistics, no rewrite needed.
        assert_eq!(refresh(&c, &lib, u, Exam::Toeic, today).unwrap(), s);
        // A first attempt at a new question is added on top of the stored statistics.
        answer(&c, u, "q3", true, 0);
        let s2 = refresh(&c, &lib, u, Exam::Toeic, today).unwrap();
        assert_eq!((s2["reading"].n, s2["reading"].retries), (3, 10));
        assert!(s2["reading"].estimate().0 > t);
        // Incremental equals a recompute from scratch.
        c.execute("DELETE FROM ability_snapshots WHERE user_id=?1", [u])
            .unwrap();
        let fresh = refresh(&c, &lib, u, Exam::Toeic, today).unwrap();
        let (a, b) = (fresh["reading"].estimate(), s2["reading"].estimate());
        assert!((a.0 - b.0).abs() < 1e-9 && (a.1 - b.1).abs() < 1e-9);
        // The next day decays the weights without new answers.
        let tomorrow = today + Duration::days(1);
        let s3 = refresh(&c, &lib, u, Exam::Toeic, tomorrow).unwrap();
        assert!(s3["reading"].levels[0].1 < s2["reading"].levels[0].1);
        let m1 = m1_json(&c, u, Exam::Toeic, tomorrow).unwrap();
        assert_eq!(m1["skills"][0]["skill"], "reading");
    }
}
