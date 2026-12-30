//! Offline heuristics for Chinese writing, speaking and translation (Đợt 3A). Output has the same
//! shape as production::grade, on a 0–100 scale, and is always an estimate, never an HSK score.

use super::{
    pinyin::{PinyinGrade, grade_pinyin},
    text::{
        CharDiff, Lexicon, char_accuracy, chrf_best, count_han, diff_chars,
        halfwidth_punct_near_han, has_han, normalize_zh,
    },
};
use crate::content::{Library, Skill, Task};
use serde_json::{Value, json};
use std::collections::HashMap;

/// Writing length for HSK: Han characters, since Chinese has no word spacing.
pub fn length(text: &str) -> usize {
    count_han(text)
}

const LABEL: &str = "Ước tính offline từ dấu hiệu văn bản, không phải điểm HSK/HSKK thật";
const CONNECTORS: [&str; 16] = [
    "因为", "所以", "但是", "可是", "虽然", "而且", "因此", "如果", "不但", "首先", "然后", "最后",
    "另外", "不过", "同时", "总之",
];
const STRUCTURES: [&str; 8] = ["把", "被", "比", "是的", "越来越", "一边", "连", "只有"];
const FILLERS: [&str; 3] = ["那个", "嗯", "就是"];

fn sentences(text: &str) -> usize {
    text.split(['。', '！', '？', '!', '?', '.'])
        .filter(|s| count_han(s) > 0)
        .count()
}

/// Word level lookup (HSK 1–7) plus segmenter, built from the course words of the library.
pub(crate) struct Profile {
    levels: HashMap<String, u8>,
    lex: Lexicon,
}

impl Profile {
    fn new(lib: &Library) -> Self {
        let mut levels = HashMap::new();
        for w in lib
            .course_words
            .iter()
            .filter(|w| !w.is_handwriting())
            .filter_map(|w| Some((w, w.zh.as_deref()?)))
        {
            levels.insert(w.0.term.clone(), w.1.hsk);
            if let Some(t) = &w.1.trad {
                levels.insert(super::text::t2s(t), w.1.hsk);
            }
        }
        let lex = Lexicon::new(levels.keys());
        Self { levels, lex }
    }

    /// (known words, words above `level`, share above level among known words).
    fn level_profile(&self, text: &str, level: u8) -> (usize, usize, f64) {
        let (mut known, mut beyond) = (0, 0);
        for t in self.lex.segment(&normalize_zh(text)) {
            if let Some(&l) = self.levels.get(&t) {
                known += 1;
                if l > level {
                    beyond += 1;
                }
            }
        }
        (known, beyond, beyond as f64 / known.max(1) as f64)
    }
}

fn range(v: f64) -> Value {
    json!({"low":(v - 10.0).clamp(0.0, 100.0).round(),"high":(v + 10.0).clamp(0.0, 100.0).round()})
}

fn err(category: &str, original: &str, explanation: &str) -> Value {
    json!({"category":category,"original":original,"correction":"","explanation_vi":explanation,"count":1})
}

pub fn grade_zh(task: &Task, text: &str, duration: u32, lib: &Library) -> Value {
    let level = task.hsk_level.unwrap_or(1);
    let profile = lib.zh_grade.get_or_init(|| Profile::new(lib));
    let count = length(text);
    let sent = sentences(text);
    let norm = normalize_zh(text);
    let (known, beyond, beyond_ratio) = profile.level_profile(text, level);
    let connectors = CONNECTORS.iter().filter(|c| norm.contains(**c)).count();
    let structures = STRUCTURES
        .iter()
        .filter(|s| s.chars().all(|c| norm.contains(c)))
        .count();
    let fillers: usize = FILLERS.iter().map(|f| norm.matches(f).count()).sum();
    let cpm = if duration > 0 {
        count as f64 * 60.0 / duration as f64
    } else {
        0.0
    };
    let mut metrics = json!({"char_count":count,"sentences":sent,"avg_sentence_chars":count as f64 / sent.max(1) as f64,"known_words":known,"beyond_level_words":beyond,"beyond_level_ratio":beyond_ratio,"hsk_level":level,"connectors":connectors,"structures":structures,"fillers":fillers,"chars_per_min":cpm,"duration_sec":duration,"read_aloud":Value::Null});
    let mut errors = vec![];
    let mut feedback = vec![format!("{LABEL}.")];
    let mut next = vec![];
    let mut criteria = serde_json::Map::new();
    let (point, label): (f64, Option<&str>) = match task.section.as_str() {
        "w_sentence" => {
            let keys = task.keywords.clone().unwrap_or_default();
            let missing: Vec<&String> = keys
                .iter()
                .filter(|k| !norm.contains(&normalize_zh(k)))
                .collect();
            let min = task.min_chars.unwrap_or(6) as usize;
            let terminated = text.trim_end().ends_with(['。', '？', '！']);
            let one = text.matches(['。', '？', '！']).count() <= 1;
            let latin = text.chars().any(|c| c.is_ascii_alphabetic());
            let mut s = 100.0 - 50.0 * missing.len() as f64 / keys.len().max(1) as f64;
            for m in &missing {
                errors.push(err("zh_missing_keyword", m, "Câu chưa dùng từ cho sẵn."));
            }
            if !(min..=40).contains(&count) {
                s -= 20.0;
                errors.push(err(
                    "zh_length",
                    &format!("{count} chữ"),
                    &format!("Câu nên dài {min}–40 chữ Hán."),
                ));
            }
            if !terminated {
                s -= 10.0;
                errors.push(err("zh_punct", "", "Câu cần kết thúc bằng 。？！"));
            }
            if !one {
                s -= 15.0;
                errors.push(err("zh_multi_sentence", "", "Chỉ viết đúng một câu."));
            }
            if latin {
                s -= 15.0;
                errors.push(err(
                    "zh_latin",
                    "",
                    "Không dùng pinyin hoặc chữ Latin trong câu.",
                ));
            }
            if halfwidth_punct_near_han(text) {
                s -= 5.0;
                errors.push(err(
                    "zh_punct",
                    "",
                    "Dùng dấu câu toàn độ (，。) trong văn bản tiếng Trung.",
                ));
            }
            s -= (beyond_ratio * 30.0).min(15.0);
            metrics["keyword_hits"] = json!(keys.len() - missing.len());
            metrics["keywords"] = json!(keys.len());
            criteria.insert(
                "keywords".into(),
                range(100.0 * (keys.len() - missing.len()) as f64 / keys.len().max(1) as f64),
            );
            next.push("Viết lại câu với từ cho sẵn, đổi chủ ngữ hoặc thời gian.");
            (s, None)
        }
        "t_written" | "t_oral" if !task.references.is_empty() => {
            let refs: Vec<&str> = task.references.iter().map(String::as_str).collect();
            let sim = chrf_best(text, &refs);
            let best_len = refs
                .iter()
                .min_by_key(|r| count_han(r).abs_diff(count))
                .map_or(count, |r| count_han(r));
            let ratio = count as f64 / best_len.max(1) as f64;
            let len_score = if (0.7..=1.4).contains(&ratio) {
                1.0
            } else if (0.5..=2.0).contains(&ratio) {
                0.5
            } else {
                0.0
            };
            let terms = &task.required_terms;
            let hit = terms
                .iter()
                .filter(|t| norm.contains(&normalize_zh(t)))
                .count();
            let cover = if terms.is_empty() {
                sim
            } else {
                hit as f64 / terms.len() as f64
            };
            for t in terms.iter().filter(|t| !norm.contains(&normalize_zh(t))) {
                errors.push(err("zh_missing_term", t, "Thiếu từ khóa của bản dịch."));
            }
            metrics["chrf"] = json!(sim);
            metrics["term_coverage"] = json!(cover);
            metrics["length_ratio"] = json!(ratio);
            criteria.insert("similarity".into(), range(100.0 * sim));
            criteria.insert("required_terms".into(), range(100.0 * cover));
            criteria.insert("length".into(), range(100.0 * len_score));
            feedback.push(format!("Độ gần bản tham khảo (chrF) {:.0}%, khớp {}/{} từ khóa. Bản dịch khác vẫn có thể đúng.", sim * 100.0, hit, terms.len()));
            next.push("Đối chiếu bản tham khảo, sửa lại các cụm khác nghĩa rồi nộp lại.");
            (
                100.0 * (0.6 * sim + 0.25 * cover + 0.15 * len_score),
                Some("độ gần bản tham khảo"),
            )
        }
        "s_repeat" => {
            let original = task.data.as_deref().unwrap_or(&task.prompt);
            let (acc, detail) = repeat_score(task, text, original, lib);
            metrics["repeat_accuracy"] = json!(acc);
            metrics["read_aloud"] = detail;
            if metrics["read_aloud"]["tone_hint"] == true {
                feedback
                    .push("ASR ra chữ cùng âm khác thanh: kiểm tra lại thanh điệu khi nói.".into());
            }
            criteria.insert("accuracy".into(), range(100.0 * acc));
            feedback.push("Chỉ so văn bản ASR với câu gốc; không chấm phát âm.".into());
            next.push("Nghe lại câu gốc, nhắc lại chậm từng cụm rồi nói cả câu.");
            (100.0 * acc, Some("độ khớp ASR"))
        }
        _ => {
            let expected = task.min_chars.unwrap_or(
                match (task.skill == Skill::Speaking, task.section.as_str()) {
                    (true, "s_answer") => 10,
                    (true, _) => 40,
                    _ => 100,
                },
            ) as usize;
            let cover = (count as f64 / expected.max(1) as f64).min(1.0);
            let avg = count as f64 / sent.max(1) as f64;
            let shape = if (5.0..=35.0).contains(&avg) {
                1.0
            } else {
                0.5
            };
            let vocab = (1.0 - beyond_ratio * 1.5).clamp(0.0, 1.0);
            let keys = task.keywords.clone().unwrap_or_default();
            let hit = keys
                .iter()
                .filter(|k| norm.contains(&normalize_zh(k)))
                .count();
            let task_cov = if keys.is_empty() {
                cover
            } else {
                hit as f64 / keys.len() as f64
            };
            let speaking = task.skill == Skill::Speaking;
            let cohesion = (connectors.min(3) as f64 / 3.0 * 0.7
                + structures.min(2) as f64 / 2.0 * 0.3)
                .min(1.0);
            let mut s = 100.0
                * (0.35 * cover + 0.2 * task_cov + 0.15 * cohesion + 0.15 * vocab + 0.15 * shape);
            if speaking && fillers > 0 {
                s -= (fillers as f64 / count.max(1) as f64 * 100.0).min(10.0);
            }
            if count * 10 < expected * 3 {
                s = s.min(30.0);
            }
            if halfwidth_punct_near_han(text) && !speaking {
                s -= 3.0;
                errors.push(err(
                    "zh_punct",
                    "",
                    "Dùng dấu câu toàn độ (，。) trong văn bản tiếng Trung.",
                ));
            }
            criteria.insert("length".into(), range(100.0 * cover));
            criteria.insert("task_coverage".into(), range(100.0 * task_cov));
            criteria.insert("cohesion".into(), range(100.0 * cohesion));
            criteria.insert("vocabulary_level".into(), range(100.0 * vocab));
            if count < expected {
                feedback.push(format!(
                    "Bài có {count}/{expected} chữ Hán theo yêu cầu; phát triển thêm ý."
                ));
            }
            if beyond_ratio > 0.2 {
                feedback.push(format!(
                    "{beyond}/{known} từ vượt HSK {level}; kiểm tra có chủ ý dùng từ khó hay không."
                ));
            }
            if speaking {
                feedback.push("Chữ/phút lấy từ thời lượng tự báo; transcript không đo khoảng dừng hay phát âm. Hãy nghe lại bản ghi.".into());
            } else if connectors == 0 && expected >= 80 {
                feedback.push(
                    "Chưa thấy từ nối (因为/但是/虽然/而且…); thêm để ý mạch lạc hơn.".into(),
                );
            }
            next.push("Viết hoặc nói lại cùng ý, dùng thêm hai từ nối và một cấu trúc 把/被/比.");
            (s, None)
        }
    };
    // Without a single Han character nothing was written in Chinese: score it like a blank sheet,
    // else "a" or emoji collect length/vocabulary points and lift mock writing/speaking parts.
    let no_han = !has_han(text) && task.section != "s_repeat";
    if no_han {
        feedback.push("Bài chưa có chữ Hán nên tính 0 điểm; hãy viết bằng chữ Hán.".into());
    }
    let point = if no_han {
        0.0
    } else {
        point.clamp(0.0, 100.0).round()
    };
    json!({"metrics":metrics,"heuristic":{"estimated":true,"scale":"hsk_0_100","label_vi":label.map_or_else(|| LABEL.to_string(), |l| format!("{LABEL}; nhãn: {l}")),"criteria":Value::Object(criteria),"band_range":range(point),"point_estimate":point,"feedback_vi":feedback,"errors":errors,"focused_errors":[],"corrected_text":text,"upgraded_text":Value::Null,"next_exercises":next}})
}

/// Drops punctuation, which pinyin syllable parsing does not accept.
fn plain(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace() || *c == '\'')
        .collect()
}

fn repeat_score(task: &Task, text: &str, original: &str, lib: &Library) -> (f64, Value) {
    if !has_han(text) {
        // ASR sometimes returns pinyin: compare against the reference pinyin when the task has one.
        let acc = task.prompt_pinyin.as_deref().map_or(0.0, |py| {
            match grade_pinyin(&plain(text), &plain(py), Some(original)) {
                PinyinGrade::Correct => 1.0,
                PinyinGrade::ToneOnly { positions, .. } => {
                    let total = super::pinyin::syllable_count(py).unwrap_or(1).max(1);
                    1.0 - positions.len() as f64 / total as f64
                }
                _ => 0.0,
            }
        });
        return (
            acc,
            json!({"mode":"pinyin","accuracy":acc,"diff":[],"tone_hint":false}),
        );
    }
    let readings: HashMap<char, Vec<String>> = lib
        .zh_chars
        .iter()
        .filter_map(|z| {
            Some((
                z.char.chars().next()?,
                z.readings.iter().map(|r| r.pinyin.clone()).collect(),
            ))
        })
        .collect();
    let lookup = |c: char| readings.get(&c).cloned().unwrap_or_default();
    let diff = diff_chars(&normalize_zh(original), &normalize_zh(text), &lookup);
    let acc = char_accuracy(&diff);
    let tone_hint = diff.iter().any(|d| matches!(d, CharDiff::ToneOnly { .. }));
    let ops: Vec<Value> = diff
        .iter()
        .map(|d| match d {
            CharDiff::Same(c) => json!({"op":"same","expected":c.to_string(),"got":c.to_string()}),
            CharDiff::Homophone { expected, got } => {
                json!({"op":"homophone","expected":expected.to_string(),"got":got.to_string()})
            }
            CharDiff::ToneOnly { expected, got } => {
                json!({"op":"tone","expected":expected.to_string(),"got":got.to_string()})
            }
            CharDiff::Wrong { expected, got } => {
                json!({"op":"wrong","expected":expected.to_string(),"got":got.to_string()})
            }
            CharDiff::Missing(c) => json!({"op":"missing","expected":c.to_string()}),
            CharDiff::Extra(c) => json!({"op":"extra","got":c.to_string()}),
        })
        .collect();
    (
        acc,
        json!({"mode":"chars","accuracy":acc,"diff":ops,"tone_hint":tone_hint}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::Library;

    fn lib() -> Library {
        Library::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content")).0
    }
    fn task(v: Value) -> Task {
        let mut base = json!({"id":"t","exam":"hsk","skill":"writing","section":"w_sentence","level":2,"title":"t","prompt":"p","hsk_level":3});
        base.as_object_mut()
            .unwrap()
            .extend(v.as_object().unwrap().clone());
        serde_json::from_value(base).unwrap()
    }
    fn point(v: &Value) -> f64 {
        v["heuristic"]["point_estimate"].as_f64().unwrap()
    }

    #[test]
    fn w_sentence_requires_keywords_and_form() {
        let l = lib();
        let t = task(json!({"keywords":["喝茶"],"min_chars":6}));
        let good = grade_zh(&t, "她在咖啡店里喝茶。", 60, &l);
        let missing = grade_zh(&t, "她在咖啡店里看书。", 60, &l);
        let latin = grade_zh(&t, "她在咖啡店里喝茶 tea", 60, &l);
        assert!(point(&good) >= 90.0, "{good}");
        assert!(point(&missing) <= 50.0);
        assert!(point(&latin) < point(&good));
        assert_eq!(good["heuristic"]["estimated"], true);
        assert_eq!(good["metrics"]["char_count"], 8);
    }

    #[test]
    fn answers_without_han_score_zero() {
        let l = lib();
        let sentence = task(json!({"keywords":["喝茶"],"min_chars":6}));
        let answer = task(json!({"skill":"speaking","section":"s_answer"}));
        for (t, text) in [
            (&sentence, "😀😀😀"),
            (&sentence, "。。。"),
            (&sentence, "wo he cha"),
            (&answer, "a"),
        ] {
            let v = grade_zh(t, text, 30, &l);
            assert_eq!(point(&v), 0.0, "{text}: {v}");
            assert_eq!(v["heuristic"]["band_range"]["high"], 10.0);
        }
    }

    #[test]
    fn translation_uses_chrf_and_required_terms() {
        let l = lib();
        let t = task(
            json!({"section":"t_written","references":["我的爱好是看书。","我的爱好是读书。"],"required_terms":["爱好"]}),
        );
        let exact = grade_zh(&t, "我的爱好是读书。", 0, &l);
        let off = grade_zh(&t, "今天天气很好。", 0, &l);
        assert!(point(&exact) >= 95.0, "{exact}");
        assert!(point(&off) < 40.0);
    }

    #[test]
    fn repeat_compares_asr_with_original() {
        let l = lib();
        let t = task(json!({"skill":"speaking","section":"s_repeat","data":"我想喝一杯茶。"}));
        let same = grade_zh(&t, "我想喝一杯茶", 5, &l);
        let part = grade_zh(&t, "我想喝茶", 5, &l);
        assert_eq!(point(&same), 100.0);
        assert!(point(&part) < 80.0 && point(&part) > 0.0);
        assert!(
            same["metrics"]["read_aloud"]["diff"]
                .as_array()
                .unwrap()
                .len()
                >= 6
        );
    }

    #[test]
    fn essay_scales_with_length_and_view_checks_level() {
        let l = lib();
        let t = task(json!({"skill":"speaking","section":"s_view","min_chars":40,"hsk_level":1}));
        let short = grade_zh(&t, "我喜欢。", 10, &l);
        let long = grade_zh(
            &t,
            &"我觉得学汉语很有意思，因为我喜欢中国文化。但是汉字有点儿难，所以我每天都学习。"
                .repeat(2),
            40,
            &l,
        );
        assert!(point(&short) <= 30.0);
        assert!(point(&long) > point(&short));
        assert!(long["metrics"]["connectors"].as_u64().unwrap() >= 2);
    }
}
