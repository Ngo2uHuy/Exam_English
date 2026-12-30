//! HSK content rules (CHINESE_PLAN.md §2.6), called from content::Library::load.
//! Pinyin syllable checks join once zh::pinyin can split syllables (Đợt 1B).
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path};

use super::text::{count_han, halfwidth_punct_near_han, has_han};
use crate::content::{Answer, Grouped, Item, LANGS, Library, QType, Task};

const POS: [&str; 15] = [
    "n", "v", "adj", "adv", "pron", "num", "mw", "prep", "conj", "part", "interj", "onom", "aux",
    "phrase", "idiom",
];

fn allowed_types(section: &str) -> &'static [QType] {
    match section {
        "l_judge" => &[QType::Judge],
        "l_picture" | "r_picture" => &[QType::Mcq, QType::Matching, QType::Judge],
        "l_dialog" | "l_long" | "r_sentence" | "w_component" => &[QType::Mcq],
        "r_match" | "r_gap" => &[QType::Matching, QType::Mcq],
        "r_passage" => &[QType::Mcq, QType::Judge],
        "r_order" => &[QType::Order],
        "l_entry" | "r_short" | "w_pinyin" => &[QType::Gap],
        "w_arrange" => &[QType::Arrange],
        _ => &[],
    }
}

fn hsk_label(level: Option<u8>) -> String {
    match level {
        Some(7..) => "HSK7–9".into(),
        Some(l) => format!("HSK{l}"),
        None => "HSK".into(),
    }
}

fn level_and_status(
    id: &str,
    hsk_level: Option<u8>,
    level: u8,
    status: Option<&str>,
    errors: &mut Vec<String>,
    warnings: &mut Vec<String>,
    grouped: &mut Grouped,
) {
    match hsk_level {
        Some(h @ 1..=9) => {
            let (lo, hi) = super::blueprint::difficulty_band(h);
            if !(lo..=hi).contains(&level) {
                warnings.push(format!(
                    "{id}: level {level} ngoài dải gợi ý {lo}–{hi} của HSK{h}"
                ));
            }
        }
        _ => errors.push("hsk_level phải 1..9".into()),
    }
    match status {
        Some("reviewed") => {}
        Some("draft") => grouped.add(
            format!("{}: {{n}} bài draft (chưa rà soát)", hsk_label(hsk_level)),
            format!("{id}: status draft (chưa rà soát)"),
        ),
        _ => errors.push("status phải là draft/reviewed".into()),
    }
}

fn squeeze(s: &str) -> String {
    super::text::fold_fullwidth(s)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// True when `rest` is exactly the pieces joined in some order, each used once.
fn tiles(rest: &str, pieces: &mut Vec<String>) -> bool {
    if pieces.is_empty() {
        return rest.is_empty();
    }
    for i in 0..pieces.len() {
        if rest.starts_with(pieces[i].as_str()) {
            let piece = pieces.remove(i);
            let ok = tiles(&rest[piece.len()..], pieces);
            pieces.insert(i, piece);
            if ok {
                return true;
            }
        }
    }
    false
}

/// Errors for an `exam:"hsk"` item; soft issues go to `warnings`.
pub fn item(it: &Item, warnings: &mut Vec<String>, grouped: &mut Grouped) -> Vec<String> {
    let mut e = Vec::new();
    level_and_status(
        &it.id,
        it.hsk_level,
        it.level,
        it.status.as_deref(),
        &mut e,
        warnings,
        grouped,
    );
    if it.passages.is_empty()
        && it.audio_script.is_empty()
        && it.questions.iter().all(|q| q.prompt.trim().is_empty())
    {
        e.push("item hsk cần passages, audio_script hoặc prompt câu hỏi".into());
    }
    for line in &it.audio_script {
        if !line.voice.starts_with("zh") {
            e.push(format!("voice '{}' phải bắt đầu bằng zh", line.voice));
        }
    }
    let speakers: HashSet<_> = it
        .audio_script
        .iter()
        .map(|l| l.speaker.as_str())
        .filter(|s| !s.is_empty())
        .collect();
    if speakers.len() >= 2 && it.audio_script.iter().any(|l| l.gender.is_none()) {
        warnings.push(format!("{}: nhiều người nói nhưng thiếu gender", it.id));
    }
    if it.hsk_level.is_some_and(|h| h <= 2)
        && (it.passages.iter().any(|p| p.pinyin.is_none())
            || it.audio_script.iter().any(|l| l.pinyin.is_none()))
    {
        warnings.push(format!("{}: HSK1–2 nên có pinyin cho mọi đoạn", it.id));
    }
    let texts: Vec<&str> = it
        .passages
        .iter()
        .map(|p| p.text.as_str())
        .chain(it.audio_script.iter().map(|l| l.text.as_str()))
        .chain(it.questions.iter().map(|q| q.prompt.as_str()))
        .collect();
    if !texts.iter().any(|t| has_han(t)) {
        warnings.push(format!("{}: không có chữ Hán", it.id));
    }
    if texts.iter().any(|t| halfwidth_punct_near_han(t)) {
        warnings.push(format!("{}: dấu câu nửa độ cạnh chữ Hán", it.id));
    }
    if it.paper_part.is_some_and(|p| !(1..=4).contains(&p)) {
        e.push("paper_part phải 1..4".into());
    }
    let allowed = allowed_types(&it.section);
    for q in &it.questions {
        let tag = &q.id;
        if !allowed.contains(&q.kind) {
            e.push(format!(
                "{tag}: dạng câu không hợp với section {}",
                it.section
            ));
            continue;
        }
        let answers = q.answer.all();
        match q.kind {
            QType::Judge => {
                if !matches!(q.answer, Answer::One(_))
                    || !crate::content::JUDGE.contains(&answers[0])
                {
                    e.push(format!("{tag}: answer judge phải là 对 hoặc 错"));
                }
            }
            QType::Order => {
                let mut want: Vec<String> = q.labels().iter().map(|l| l.to_uppercase()).collect();
                want.sort();
                let mut got: Vec<String> = answers
                    .first()
                    .map(|a| {
                        squeeze(a)
                            .to_uppercase()
                            .chars()
                            .map(String::from)
                            .collect()
                    })
                    .unwrap_or_default();
                got.sort();
                if q.options.len() < 2 || !matches!(q.answer, Answer::One(_)) || got != want {
                    e.push(format!("{tag}: answer order phải là hoán vị của các nhãn"));
                }
            }
            QType::Arrange => {
                let mut pieces: Vec<String> = q.options.iter().map(|o| squeeze(o)).collect();
                if pieces.len() < 2
                    || pieces.iter().any(String::is_empty)
                    || !answers.iter().all(|a| tiles(&squeeze(a), &mut pieces))
                {
                    e.push(format!(
                        "{tag}: mỗi answer arrange phải dùng đủ các mảnh, mỗi mảnh một lần"
                    ));
                }
            }
            _ => {}
        }
    }
    e
}

/// Errors for an `exam:"hsk"` task.
pub fn task(t: &Task, warnings: &mut Vec<String>, grouped: &mut Grouped) -> Vec<String> {
    let mut e = Vec::new();
    level_and_status(
        &t.id,
        t.hsk_level,
        t.level,
        t.status.as_deref(),
        &mut e,
        warnings,
        grouped,
    );
    if t.section.starts_with("t_")
        && (t.source_text.as_deref().is_none_or(|s| s.trim().is_empty())
            || t.references.iter().all(|r| !has_han(r)))
    {
        e.push("bài dịch cần source_text và ít nhất một references tiếng Trung".into());
    }
    if t.section == "w_sentence" && t.keywords.as_ref().is_none_or(Vec::is_empty) {
        e.push("w_sentence cần keywords (từ cho sẵn)".into());
    }
    e
}

/// Rules for course words carrying a `zh` block and for course languages.
pub fn vocab(
    lib: &Library,
    errors: &mut Vec<String>,
    warnings: &mut Vec<String>,
    grouped: &mut Grouped,
) {
    for c in &lib.courses {
        if !LANGS.contains(&c.lang.as_str()) {
            errors.push(format!("{}: lang phải là en/zh/ja", c.id));
        }
    }
    let course_lang: HashMap<&str, &str> = lib
        .courses
        .iter()
        .map(|c| (c.id.as_str(), c.lang.as_str()))
        .collect();
    let lesson_zh: HashMap<&str, bool> = lib
        .course_lessons
        .iter()
        .map(|l| {
            (
                l.id.as_str(),
                course_lang.get(l.course_id.as_str()) == Some(&"zh"),
            )
        })
        .collect();
    let mut seen = HashSet::new();
    for w in &lib.course_words {
        let in_zh = lesson_zh
            .get(w.lesson_id.as_str())
            .copied()
            .unwrap_or(false);
        let z = match (&w.zh, in_zh) {
            (None, false) => continue,
            (Some(z), true) => z,
            _ => {
                errors.push(format!(
                    "{}: khối zh chỉ dùng và bắt buộc trong khóa lang zh",
                    w.id
                ));
                continue;
            }
        };
        // Handwriting deck (scripts/zh/build_handwriting.cjs): one card per character of the
        // handwriting lists, not an HSK word.
        if w.is_handwriting() {
            let listed = lib
                .zh_chars
                .iter()
                .any(|c| c.char == w.term && c.hsk_write.is_some());
            if w.id != format!("{}{}", crate::courses::HANDWRITING_PREFIX, w.term) || !listed {
                errors.push(format!(
                    "{}: thẻ viết tay cần id zhw:<chữ> với chữ có hsk_write trong bảng chữ",
                    w.id
                ));
            }
            continue;
        }
        let id_ok =
            w.id.strip_prefix(&format!("zh:{}:", w.term))
                .is_some_and(|rest| !rest.is_empty() && !rest.contains(char::is_whitespace));
        if !id_ok
            || !has_han(&w.term)
            || z.pinyin.trim().is_empty()
            || !(1..=7).contains(&z.hsk)
            || z.hsk2021.is_some_and(|h| !(1..=7).contains(&h))
            || (z.hsk <= 6 && z.pos.is_empty())
            || z.pos.iter().any(|p| !POS.contains(&p.as_str()))
            || !matches!(z.status.as_str(), "draft" | "reviewed")
        {
            errors.push(format!(
                "{}: từ HSK cần id zh:<chữ>:<pinyin>, chữ Hán, pinyin, hsk 1..7, pos hợp lệ, status",
                w.id
            ));
        }
        if !seen.insert((w.term.as_str(), z.pinyin.as_str())) && !w.id.contains('#') {
            errors.push(format!("{}: trùng chữ và pinyin, cần hậu tố #n", w.id));
        }
        let chars = count_han(&w.term);
        match &z.hanviet {
            None if z.hsk <= 6 => warnings.push(format!("{}: thiếu Hán Việt", w.id)),
            Some(hv) if hv.split_whitespace().count() != chars => {
                warnings.push(format!("{}: số âm Hán Việt khác số chữ Hán", w.id))
            }
            _ => {}
        }
        if z.trad
            .as_ref()
            .is_some_and(|t| t.chars().count() != w.term.chars().count())
        {
            warnings.push(format!("{}: phồn thể khác độ dài", w.id));
        }
        // Words imported with per-field `src` carry a Tatoeba example only when a translated
        // sentence exists; `stats --provenance` reports that coverage instead.
        if z.hsk <= 4 && z.examples.is_empty() && w.src.is_empty() {
            grouped.add(
                format!("{}: {{n}} từ thiếu câu ví dụ", hsk_label(Some(z.hsk))),
                format!("{}: HSK1–4 thiếu câu ví dụ", w.id),
            );
        }
        if z.examples.iter().any(|x| !x.zh.contains(&w.term)) {
            warnings.push(format!("{}: câu ví dụ không chứa từ", w.id));
        }
    }
}

/// Character table rules (§2.6). Draft words are not warnings: authoring keeps them for a while
/// and `validate` prints their count instead (§2.1 "đếm").
pub fn chars(lib: &Library, errors: &mut Vec<String>, warnings: &mut Vec<String>) {
    let mut seen = HashSet::new();
    for c in &lib.zh_chars {
        let mut it = c.char.chars();
        let single = it.next().is_some_and(super::text::is_han) && it.next().is_none();
        if !single
            || !(1..=64).contains(&c.strokes)
            || !(1..=214).contains(&c.radical)
            || !matches!(c.status.as_str(), "draft" | "reviewed")
            || !seen.insert(c.char.as_str())
        {
            errors.push(format!(
                "chữ '{}': cần đúng 1 chữ Hán không trùng, số nét 1–64, bộ 1–214, status",
                c.char
            ));
        }
    }
    // Every level (LEVELS_PLAN.md §4.7-7); a character counts at the lowest level using it.
    let mut first_level: HashMap<char, u8> = HashMap::new();
    for (c, hsk) in lib
        .course_words
        .iter()
        .filter_map(|w| Some((w, w.zh.as_deref()?.hsk)))
        .flat_map(|(w, hsk)| w.term.chars().map(move |c| (c, hsk)))
        .filter(|&(c, _)| super::text::is_han(c) && !seen.contains(c.to_string().as_str()))
    {
        let l = first_level.entry(c).or_insert(hsk);
        *l = (*l).min(hsk);
    }
    let mut by_level: std::collections::BTreeMap<u8, Vec<char>> = Default::default();
    for (c, l) in first_level {
        by_level.entry(l).or_default().push(c);
    }
    for (l, mut missing) in by_level {
        missing.sort_unstable();
        warnings.push(format!(
            "bảng chữ thiếu {} chữ dùng trong từ {}: {}",
            missing.len(),
            hsk_label(Some(l)),
            missing.iter().take(20).collect::<String>()
        ));
    }
}

/// Grammar rules for `lang:"zh"` topics: HSK 1..7 on the topic and only there (7 is the shared
/// 7–9 paper), example lines in
/// `rule_vi` shaped `N. 汉字 (pinyin) — nghĩa` with a pinyin syllable count equal to the Han count,
/// and Han-only answers/pieces (typed answers are compared in simplified Han, so Latin or pinyin
/// in an answer key could never match).
pub fn grammar(lib: &Library, errors: &mut Vec<String>) {
    let mut zh_topics: HashSet<&str> = HashSet::new();
    for t in &lib.grammar_topics {
        if t.lang != "zh" {
            if t.hsk.is_some() {
                errors.push(format!("{}: hsk chỉ dùng cho chủ điểm tiếng Trung", t.id));
            }
            continue;
        }
        zh_topics.insert(t.id.as_str());
        if !t.hsk.is_some_and(|n| (1..=7).contains(&n)) {
            errors.push(format!(
                "{}: chủ điểm zh cần hsk 1..7 (7 = đề chung 7–9)",
                t.id
            ));
        }
        let mut examples = 0;
        for line in t.rule_vi.lines() {
            let Some((n, rest)) = line.split_once(". ") else {
                continue;
            };
            if n.is_empty() || !n.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            examples += 1;
            let ok = rest.split_once(" (").is_some_and(|(han, tail)| {
                let Some((py, _)) = tail.split_once(") — ") else {
                    return false;
                };
                let py: String = py
                    .chars()
                    .filter(|c| c.is_alphabetic() || c.is_whitespace() || *c == '\'')
                    .collect();
                count_han(han) > 0 && crate::zh::pinyin::syllable_count(&py) == Some(count_han(han))
            });
            if !ok {
                errors.push(format!(
                    "{}: ví dụ '{line}' sai dạng hoặc pinyin lệch số chữ",
                    t.id
                ));
            }
        }
        if examples < 2 {
            errors.push(format!("{}: rule_vi cần ít nhất 2 ví dụ có pinyin", t.id));
        }
    }
    let han_only = |s: &str| {
        let core: String = s
            .chars()
            .filter(|c| !c.is_whitespace() && !"。，？！、；：“”".contains(*c))
            .collect();
        !core.is_empty() && core.chars().all(super::text::is_han)
    };
    for e in lib
        .grammar_exercises
        .iter()
        .filter(|e| zh_topics.contains(e.topic_id.as_str()))
    {
        // choose answers are picked from the choices, so they may mix prose; typed ones may not.
        let bad_answer = e.kind != "choose" && e.answers.iter().any(|a| !han_only(a));
        let bad_tokens = e.kind == "build" && e.tokens.iter().any(|t| !han_only(t));
        let keys: HashSet<String> = e
            .choices
            .iter()
            .map(|c| super::text::normalize_zh(c))
            .collect();
        if bad_answer || bad_tokens || keys.len() != e.choices.len() {
            errors.push(format!(
                "{}: bài zh phải có đáp án/mảnh ghép chỉ gồm chữ Hán và lựa chọn không trùng sau chuẩn hoá",
                e.id
            ));
        }
        if e.kind != "choose" && !e.choices.is_empty() || e.kind != "build" && !e.tokens.is_empty()
        {
            errors.push(format!(
                "{}: choices/tokens không khớp kind {}",
                e.id, e.kind
            ));
        }
    }
}

/// Whether a content file sits in the right tree: Chinese entities under `zh/`, others outside.
/// Compared per path component so `\` and `/` separators both work.
pub fn placed_right(file: &str, zh: bool) -> bool {
    let in_zh = Path::new(file)
        .components()
        .next()
        .is_some_and(|c| c == Component::Normal("zh".as_ref()));
    in_zh == zh
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiles_accepts_any_complete_order_only() {
        let mut pieces = vec!["我".to_string(), "喜欢".into(), "茶".into()];
        assert!(tiles("我喜欢茶", &mut pieces));
        assert!(tiles("茶我喜欢", &mut pieces));
        assert!(!tiles("我喜欢", &mut pieces));
        assert!(!tiles("我喜欢茶茶", &mut pieces));
        assert_eq!(pieces.len(), 3);
    }

    #[test]
    fn placement_compares_path_components() {
        assert!(placed_right("zh/sample/a.json", true));
        assert!(placed_right("zh\\sample\\a.json", cfg!(windows)));
        assert!(placed_right("toeic/a.json", false));
        assert!(!placed_right("zhx/a.json", true));
    }

    #[test]
    fn grammar_checks_hsk_pinyin_count_and_han_answers() {
        let mut lib = Library::default();
        lib.grammar_topics = serde_json::from_value(serde_json::json!([
            {"id":"zh-a","name_vi":"a","rule_vi":"Ví dụ:\n1. 我是学生。 (Wǒ shì xuésheng.) — Tôi là học sinh.\n2. 他不是老师。 (Tā bú shì lǎoshī.) — Ông ấy không phải giáo viên.","level":1,"order":1,"lang":"zh","hsk":1},
            {"id":"zh-b","name_vi":"b","rule_vi":"Ví dụ:\n1. 我是学生。 (Wǒ shì xuésheng de.) — x\n2. 好 (hǎo) — y","level":1,"order":2,"lang":"zh"},
            {"id":"en-a","name_vi":"c","rule_vi":"r","level":1,"order":3,"hsk":2}
        ]))
        .unwrap();
        let ex = |id: &str, topic: &str, answer: &str| {
            serde_json::json!({"id":id,"topic_id":topic,"kind":"fix","prompt":"p","level":1,
                "answers":[answer],"explanation_vi":"e","tip_vi":"t"})
        };
        lib.grammar_exercises = serde_json::from_value(serde_json::json!([
            ex("ok", "zh-a", "我是学生。"),
            ex("pinyin", "zh-a", "wo shi xuesheng")
        ]))
        .unwrap();
        let mut e = Vec::new();
        grammar(&lib, &mut e);
        assert_eq!(e.len(), 4, "{e:?}");
    }

    #[test]
    fn grammar_levels_reach_the_shared_7_9_paper() {
        let mut lib = Library::default();
        let topic = |id: &str, hsk: u8| serde_json::json!({"id":id,"name_vi":"a","rule_vi":"r","level":1,"order":1,"lang":"zh","hsk":hsk});
        lib.grammar_topics = serde_json::from_value(serde_json::json!([
            topic("h4", 4),
            topic("h7", 7),
            topic("h8", 8)
        ]))
        .unwrap();
        let mut e = Vec::new();
        grammar(&lib, &mut e);
        let level_errors: Vec<_> = e.iter().filter(|m| m.contains("cần hsk")).collect();
        assert_eq!(
            level_errors,
            ["h8: chủ điểm zh cần hsk 1..7 (7 = đề chung 7–9)"]
        );
    }

    #[test]
    fn missing_characters_are_reported_per_level() {
        let mut lib = Library::default();
        let word = |term: &str, hsk: u8| {
            serde_json::json!({"id":format!("zh:{term}:x"),"lesson_id":"l","term":term,"meaning_vi":"m","image_url":null,
                "zh":{"pinyin":"x","hsk":hsk,"status":"draft"}})
        };
        lib.course_words = serde_json::from_value(serde_json::json!([
            word("安排", 4),
            word("安", 6),
            word("龘", 7)
        ]))
        .unwrap();
        let (mut e, mut w) = (Vec::new(), Vec::new());
        chars(&lib, &mut e, &mut w);
        assert_eq!(
            w,
            [
                "bảng chữ thiếu 2 chữ dùng trong từ HSK4: 安排",
                "bảng chữ thiếu 1 chữ dùng trong từ HSK7–9: 龘"
            ]
        );
    }

    #[test]
    fn draft_items_are_counted_per_level() {
        let mut grouped = Grouped::default();
        let (mut e, mut w) = (Vec::new(), Vec::new());
        for id in ["a", "b"] {
            level_and_status(id, Some(4), 3, Some("draft"), &mut e, &mut w, &mut grouped);
        }
        level_and_status("c", Some(8), 5, Some("draft"), &mut e, &mut w, &mut grouped);
        assert!(e.is_empty() && w.is_empty(), "{e:?} {w:?}");
        assert_eq!(grouped.details.len(), 3);
        let mut lib_rep = crate::content::LoadReport {
            grouped,
            ..Default::default()
        };
        lib_rep.warnings = lib_rep.grouped.summary();
        assert_eq!(
            lib_rep.warnings,
            [
                "HSK4: 2 bài draft (chưa rà soát)",
                "HSK7–9: 1 bài draft (chưa rà soát)"
            ]
        );
    }
}
