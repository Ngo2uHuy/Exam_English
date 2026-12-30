//! TOPIK content rules (KOREAN_PLAN.md §2.7), called from content::Library::load.
//! Catalog ids and Hanja readings are checked by `scripts/ko/coverage.cjs --check`: Rust never
//! reads `scripts/` or `local/`, so here a source value only has to look like an id.
use std::collections::{HashMap, HashSet};

use crate::cjk::text::is_han;
use crate::content::{Item, Library, QType, Task};
use crate::courses::KoWord;

const POS: [&str; 15] = [
    "명사",
    "대명사",
    "수사",
    "조사",
    "동사",
    "형용사",
    "관형사",
    "부사",
    "감탄사",
    "접사",
    "의존 명사",
    "보조 동사",
    "보조 형용사",
    "어미",
    "품사 없음",
];
const CONJ: [&str; 7] = ["ㄷ", "ㅂ", "ㅅ", "ㅎ", "르", "러", "우"];
const LABELS: [&str; 4] = ["①", "②", "③", "④"];
const INSERT_MARKS: [&str; 4] = ["㉠", "㉡", "㉢", "㉣"];
/// Fields a word's `src` may describe (CourseWord fields plus the `ko` block).
const SRC_KEYS: [&str; 14] = [
    "term",
    "meaning_vi",
    "part_of_speech",
    "topik",
    "pos",
    "pron",
    "hanja",
    "hanviet",
    "hv_trap",
    "conj",
    "examples",
    "origin",
    "semcat",
    "krdict_id",
];
const AI: [&str; 2] = ["ai", "ai-norm"];
/// Characters coined in Korea: they have no Hán Việt reading to ask for.
const KOKUJA: [char; 3] = ['媤', '欌', '頉'];

fn coined(s: &str) -> bool {
    s.chars().any(|c| KOKUJA.contains(&c))
}

pub fn is_syllable(c: char) -> bool {
    ('\u{AC00}'..='\u{D7A3}').contains(&c)
}

/// `level` (Elo 1..5) band suggested for a TOPIK 급: 1→1–2, 2→1–3, … 6→4–5.
pub fn difficulty_band(level: u8) -> (u8, u8) {
    match level {
        0 | 1 => (1, 2),
        2 => (1, 3),
        3 => (2, 3),
        4 => (2, 4),
        5 => (3, 5),
        _ => (4, 5),
    }
}

/// 급 range a section's paper allows: l1_/r1_ belong to TOPIK I, l2_/r2_/w_ to TOPIK II.
fn paper_levels(section: &str) -> Option<std::ops::RangeInclusive<u8>> {
    if section.starts_with("l1_") || section.starts_with("r1_") {
        Some(1..=2)
    } else if ["l2_", "r2_", "w_"].iter().any(|p| section.starts_with(p)) {
        Some(3..=6)
    } else {
        None
    }
}

/// A source value is a catalog id (`krdict`, `nikl-std2017`) or one of self/rule/template/ai*.
fn source_ok(v: &str) -> bool {
    !v.is_empty()
        && v.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn status(id: &str, status: Option<&str>, uses_ai: bool, e: &mut Vec<String>) {
    match status {
        Some("reviewed") if uses_ai => {
            e.push(format!("{id}: có trường nguồn ai nên status phải là draft"))
        }
        Some("draft" | "reviewed") => {}
        _ => e.push(format!("{id}: status phải là draft/reviewed")),
    }
}

/// Errors for an `exam:"topik"` item; soft issues go to `warnings`.
pub fn item(it: &Item, warnings: &mut Vec<String>) -> Vec<String> {
    let mut e = Vec::new();
    let id = &it.id;
    match it.topik_level {
        Some(n @ 1..=6) => {
            if paper_levels(&it.section).is_some_and(|r| !r.contains(&n)) {
                e.push(format!("section {} không thuộc đề của cấp {n}", it.section));
            }
            let (lo, hi) = difficulty_band(n);
            if !(lo..=hi).contains(&it.level) {
                warnings.push(format!(
                    "{id}: level {} ngoài dải gợi ý {lo}–{hi} của cấp {n}",
                    it.level
                ));
            }
        }
        _ => e.push("topik_level phải 1..6".into()),
    }
    if it.hsk_level.is_some() || it.jlpt_level.is_some() || it.paper_part.is_some() {
        e.push("hsk_level/jlpt_level/paper_part không dùng cho TOPIK".into());
    }
    match it.status.as_deref() {
        Some("draft" | "reviewed") => {}
        _ => e.push("status phải là draft/reviewed".into()),
    }
    for (i, l) in it.audio_script.iter().enumerate() {
        if !l.voice.starts_with("ko") {
            e.push(format!("audio_script[{i}]: voice phải là ko-KR"));
        }
    }
    let insert = it.section.ends_with("_insert");
    if insert
        && !INSERT_MARKS
            .iter()
            .all(|m| it.passages.iter().any(|p| p.text.contains(m)))
    {
        e.push("câu chèn cần đoạn văn có đủ ㉠㉡㉢㉣".into());
    }
    for q in &it.questions {
        let tag = &q.id;
        if q.kind != QType::Mcq {
            e.push(format!("{tag}: TOPIK chỉ dùng mcq"));
            continue;
        }
        if q.options.len() != 4 {
            e.push(format!("{tag}: cần 4 phương án"));
        }
        let labels_ok = q
            .option_labels
            .as_ref()
            .is_some_and(|l| l.iter().map(String::as_str).eq(LABELS));
        if !labels_ok {
            e.push(format!("{tag}: option_labels phải là ①–④"));
        }
        if insert && !q.options.iter().map(String::as_str).eq(INSERT_MARKS) {
            e.push(format!("{tag}: phương án câu chèn phải là ㉠–㉣"));
        }
    }
    e
}

/// Errors for an `exam:"topik"` writing task (51–54 are TOPIK II only).
pub fn task(t: &Task, warnings: &mut Vec<String>) -> Vec<String> {
    let mut e = Vec::new();
    if !t.foundation
        && !t
            .topik_level
            .is_some_and(|n| paper_levels(&t.section).unwrap_or(1..=6).contains(&n))
    {
        e.push("topik_level phải 1..6 và thuộc đề của section".into());
    }
    if t.hsk_level.is_some() || t.jlpt_level.is_some() {
        e.push("hsk_level/jlpt_level không dùng cho TOPIK".into());
    }
    match t.status.as_deref() {
        Some("draft" | "reviewed") => {}
        _ => e.push("status phải là draft/reviewed".into()),
    }
    let bounds = match t.section.as_str() {
        "w_53" => Some((200, 300)),
        "w_54" => Some((600, 700)),
        _ => None,
    };
    if let Some(b) = bounds
        && (t.min_chars, t.max_chars) != (Some(b.0), Some(b.1))
    {
        e.push(format!(
            "{} cần min_chars {} và max_chars {}",
            t.section, b.0, b.1
        ));
    }
    if t.section == "w_53" && t.data.as_deref().is_none_or(|d| d.trim().is_empty()) {
        e.push("w_53 cần data (bảng số liệu)".into());
    }
    if t.section.starts_with("w_5") && t.references.is_empty() {
        warnings.push(format!("{}: chưa có references (bài mẫu)", t.id));
    }
    e
}

fn word(w: &crate::courses::CourseWord, k: &KoWord, e: &mut Vec<String>, warn: &mut Vec<String>) {
    let id = &w.id;
    let syllables = |s: &str| s.chars().filter(|&c| is_syllable(c)).count();
    let id_ok = id
        .strip_prefix(&format!("ko:{}", w.term))
        .is_some_and(|rest| {
            rest.is_empty()
                || rest
                    .strip_prefix('#')
                    .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        });
    if !id_ok || syllables(&w.term) == 0 || w.meaning_vi.trim().is_empty() {
        e.push(format!(
            "{id}: từ TOPIK cần id ko:<từ>[#n], term Hangul, meaning_vi"
        ));
    }
    if !(1..=6).contains(&k.topik) {
        e.push(format!("{id}: ko.topik phải 1..6"));
    }
    if !POS.contains(&k.pos.as_str()) {
        e.push(format!(
            "{id}: ko.pos '{}' không thuộc danh sách 품사",
            k.pos
        ));
    }
    if let Some(p) = &k.pron {
        let core = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>();
        if !core(p).chars().all(is_syllable) || syllables(p) != syllables(&w.term) {
            e.push(format!(
                "{id}: ko.pron phải là Hangul, cùng số âm tiết với term"
            ));
        } else if core(p) == core(&w.term) {
            warn.push(format!("{id}: ko.pron trùng term"));
        }
    }
    let han = k
        .hanja
        .as_deref()
        .map_or(0, |h| h.chars().filter(|&c| is_han(c)).count());
    if k.hanja.is_some() && (han == 0 || han > syllables(&w.term)) {
        e.push(format!(
            "{id}: ko.hanja cần chữ Hán, không nhiều hơn số âm tiết"
        ));
    }
    match &k.hanviet {
        None if han > 0 && !k.hanja.as_deref().is_some_and(coined) => {
            warn.push(format!("{id}: thiếu Hán Việt"))
        }
        Some(hv) if hv.split_whitespace().count() != han => {
            warn.push(format!("{id}: số âm Hán Việt khác số chữ Hán"))
        }
        _ => {}
    }
    if k.conj.as_deref().is_some_and(|c| !CONJ.contains(&c)) {
        e.push(format!("{id}: ko.conj phải thuộc ㄷ ㅂ ㅅ ㅎ 르 러 우"));
    }
    if k.examples.is_empty() {
        e.push(format!("{id}: cần ít nhất 1 câu ví dụ"));
    }
    let mut uses_ai = false;
    for (key, v) in &k.src {
        if !SRC_KEYS.contains(&key.as_str()) || !source_ok(v) {
            e.push(format!("{id}: ko.src có khóa/giá trị lạ {key}={v}"));
        }
        uses_ai |= AI.contains(&v.as_str());
    }
    if k.src.is_empty() {
        e.push(format!("{id}: thiếu ko.src"));
    }
    // A conjugated form keeps the stem, so 가다 is found in 가요 through 가.
    let bare = w.term.replace('-', ""); // affixes are listed as -하다, 남-
    let stem = bare.strip_suffix('다').unwrap_or(&bare);
    let mut missing_word = false;
    for x in &k.examples {
        for (key, v) in &x.src {
            if !matches!(key.as_str(), "ko" | "vi") || !source_ok(v) {
                e.push(format!("{id}: src của ví dụ có khóa/giá trị lạ {key}={v}"));
            }
            uses_ai |= AI.contains(&v.as_str());
        }
        if x.ko.trim().is_empty() {
            e.push(format!("{id}: câu ví dụ rỗng"));
        }
        missing_word |= !stem.is_empty() && !x.ko.contains(stem);
    }
    if missing_word {
        warn.push(format!("{id}: câu ví dụ không chứa từ"));
    }
    status(id, Some(k.status.as_str()), uses_ai, e);
}

pub fn vocab(lib: &Library, errors: &mut Vec<String>, warnings: &mut Vec<String>) {
    let course_lang: HashMap<&str, &str> = lib
        .courses
        .iter()
        .map(|c| (c.id.as_str(), c.lang.as_str()))
        .collect();
    let lesson_course: HashMap<&str, &str> = lib
        .course_lessons
        .iter()
        .map(|l| (l.id.as_str(), l.course_id.as_str()))
        .collect();
    let mut seen = HashSet::new();
    for w in &lib.course_words {
        let course = lesson_course.get(w.lesson_id.as_str()).copied();
        let in_ko = course.and_then(|c| course_lang.get(c)) == Some(&"ko");
        let k = match (&w.ko, in_ko) {
            (None, false) => continue,
            (Some(k), true) => k,
            _ => {
                errors.push(format!(
                    "{}: khối ko chỉ dùng và bắt buộc trong khóa lang ko",
                    w.id
                ));
                continue;
            }
        };
        if w.zh.is_some() || w.ja.is_some() {
            errors.push(format!("{}: từ tiếng Hàn không có khối zh/ja", w.id));
        }
        // One course per 급 (topik-1 … topik-6): the level must match the course it sits in.
        if let Some(n) = course.and_then(|c| c.strip_prefix("topik-"))
            && n != k.topik.to_string()
        {
            errors.push(format!(
                "{}: ko.topik {} lệch khóa topik-{n}",
                w.id, k.topik
            ));
        }
        if !seen.insert(w.id.as_str()) {
            errors.push(format!("{}: trùng id", w.id));
        }
        word(w, k, errors, warnings);
    }
}

pub fn hanja(
    file: &str,
    rows: &[serde_json::Value],
    errors: &mut Vec<String>,
    warnings: &mut Vec<String>,
) {
    let mut seen = HashSet::new();
    for r in rows {
        let ch = r["ch"].as_str().unwrap_or_default();
        let id = format!("{file}: {ch}");
        let mut chars = ch.chars();
        if !(chars.next().is_some_and(is_han) && chars.next().is_none()) || !seen.insert(ch) {
            errors.push(format!("{id}: ch phải là một chữ Hán, không trùng"));
        }
        let readings_ok = r["readings"].as_array().is_some_and(|a| {
            !a.is_empty()
                && a.iter().all(|x| {
                    x.as_str()
                        .is_some_and(|s| s.chars().count() == 1 && s.chars().all(is_syllable))
                })
        });
        if !readings_ok {
            errors.push(format!("{id}: readings phải là âm tiết Hangul"));
        }
        if !matches!(r["level"].as_u64(), Some(1..=6)) {
            errors.push(format!("{id}: level phải 1..6"));
        }
        if r["words"].as_array().is_none_or(Vec::is_empty) {
            errors.push(format!("{id}: thiếu words"));
        }
        if !r["src"]
            .as_object()
            .is_some_and(|m| m.values().all(|v| v.as_str().is_some_and(source_ok)))
        {
            errors.push(format!("{id}: src thiếu hoặc có giá trị lạ"));
        }
        if !coined(ch) && r["hanviet"].as_array().is_none_or(Vec::is_empty) {
            warnings.push(format!("{id}: thiếu Hán Việt"));
        }
    }
}

/// `ko_jamo`: only the 40 letters and 11 겹받침, each once, with data the engine agrees with.
pub fn jamo(lib: &Library, errors: &mut Vec<String>) {
    use super::hangul::{LEADS, TAILS, VOWELS, decompose, split};
    let mut seen = HashSet::new();
    let known: HashSet<&str> = lib.ko_jamo.iter().map(|j| j.jamo.as_str()).collect();
    for j in &lib.ko_jamo {
        let id = format!("ko_jamo {}", j.jamo);
        let mut cs = j.jamo.chars();
        let (Some(c), None) = (cs.next(), cs.next()) else {
            errors.push(format!("{id}: jamo phải là một chữ"));
            continue;
        };
        let double = TAILS.contains(&c) && split(c).is_some();
        if !(LEADS.contains(&c) || VOWELS.contains(&c) || double) || !seen.insert(c) {
            errors.push(format!("{id}: ngoài 40 chữ cái + 11 겹받침 hoặc trùng"));
        }
        let vowel = VOWELS.contains(&c);
        if j.kind != if vowel { "vowel" } else { "consonant" } {
            errors.push(format!("{id}: kind sai"));
        }
        let group_ok = match j.group.as_str() {
            "vowel" | "compound_vowel" => vowel,
            "double_final" => double,
            "basic" | "tense" | "aspirated" => LEADS.contains(&c),
            _ => false,
        };
        if !group_ok {
            errors.push(format!("{id}: group sai"));
        }
        let rep = TAILS
            .contains(&c)
            .then(|| super::pron::final_sound(c).to_string());
        if j.rep_final != rep {
            errors.push(format!("{id}: rep_final phải là {rep:?}"));
        }
        let syl = j.example.syllable.chars().next().and_then(decompose);
        let holds = syl.is_some_and(|(l, v, t)| l == c || v == c || t == Some(c));
        if !holds
            || j.example.syllable.chars().count() != 1
            || !j.example.word.contains(&j.example.syllable)
        {
            errors.push(format!(
                "{id}: example phải là âm tiết chứa chữ và nằm trong word"
            ));
        }
        if j.look_alike
            .iter()
            .any(|x| !known.contains(x.as_str()) || *x == j.jamo)
        {
            errors.push(format!("{id}: look_alike phải là chữ khác trong bảng"));
        }
    }
}

/// Rules whose examples depend on morphemes, so they follow the dictionary, not the engine.
const DICT_ONLY_RULES: [&str; 1] = ["n_insertion"];

/// `ko_pron_rules`: every example is what the engine says, through the rule it illustrates.
pub fn pron_rules(lib: &Library, errors: &mut Vec<String>) {
    let mut seen = HashSet::new();
    for r in &lib.ko_pron_rules {
        let id = format!("ko_pron_rules {}", r.id);
        if !seen.insert(r.id.as_str()) || r.examples.is_empty() || !(1..=6).contains(&r.level) {
            errors.push(format!("{id}: id trùng, thiếu ví dụ hoặc level ngoài 1..6"));
        }
        if DICT_ONLY_RULES.contains(&r.id.as_str()) {
            continue;
        }
        for e in &r.examples {
            let p = super::pron::pron(&e.word);
            if p.text != e.pron || !p.steps.iter().any(|s| s.rule == r.id) {
                errors.push(format!(
                    "{id}: {} → engine ra {} (bước {:?}), ví dụ ghi {}",
                    e.word,
                    p.text,
                    p.steps.iter().map(|s| s.rule).collect::<Vec<_>>(),
                    e.pron
                ));
            }
        }
    }
}

pub fn grammar(lib: &Library, errors: &mut Vec<String>) {
    for t in &lib.grammar_topics {
        match (t.lang == "ko", t.topik) {
            (true, Some(1..=6)) | (false, None) => {}
            (true, _) => errors.push(format!("{}: chủ điểm ko cần topik 1..6", t.id)),
            (false, Some(_)) => {
                errors.push(format!("{}: topik chỉ dùng cho chủ điểm tiếng Hàn", t.id))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn item(v: serde_json::Value) -> (Vec<String>, Vec<String>) {
        let it: Item = serde_json::from_value(v).unwrap();
        let mut w = Vec::new();
        (super::item(&it, &mut w), w)
    }

    fn mcq(section: &str, level: u8) -> serde_json::Value {
        json!({"id":"k","exam":"topik","skill":"reading","section":section,"level":1,
            "topik_level":level,"status":"draft","title":"t","passages":[{"text":"가"}],
            "questions":[{"id":"q1","type":"mcq","prompt":"?","options":["가","나","다","라"],
                "option_labels":["①","②","③","④"],"answer":"①","explanation_vi":"x"}]})
    }

    #[test]
    fn section_must_belong_to_the_paper_of_the_level() {
        assert!(item(mcq("r1_topic", 1)).0.is_empty());
        assert!(
            item(mcq("r1_topic", 3))
                .0
                .iter()
                .any(|e| e.contains("không thuộc đề"))
        );
        assert!(
            item(mcq("r2_topic", 2))
                .0
                .iter()
                .any(|e| e.contains("không thuộc đề"))
        );
        assert!(item(mcq("r2_topic", 4)).0.is_empty());
        assert!(
            item(mcq("r1_topic", 7))
                .0
                .iter()
                .any(|e| e.contains("topik_level"))
        );
    }

    #[test]
    fn labels_and_insert_marks_are_checked() {
        let mut v = mcq("r1_topic", 2);
        v["questions"][0]["option_labels"] = json!(["A", "B", "C", "D"]);
        assert!(item(v).0.iter().any(|e| e.contains("①–④")));
        let mut v = mcq("r2_insert", 4);
        assert!(item(v.clone()).0.iter().any(|e| e.contains("㉠㉡㉢㉣")));
        v["passages"][0]["text"] = json!("㉠ 가 ㉡ 나 ㉢ 다 ㉣");
        v["questions"][0]["options"] = json!(["㉠", "㉡", "㉢", "㉣"]);
        assert!(item(v).0.is_empty());
    }

    #[test]
    fn ai_source_forces_draft() {
        let w: crate::courses::CourseWord = serde_json::from_value(json!({
            "id":"ko:학교","lesson_id":"l","term":"학교","meaning_vi":"trường học","image_url":null,
            "ko":{"topik":1,"pos":"명사","pron":"학꾜","hanja":"學校","hanviet":"học hiệu",
                "examples":[{"ko":"학교에 가요.","vi":"Tôi đi học.","src":{"ko":"krdict","vi":"ai"}}],
                "src":{"topik":"nikl-std2017","meaning_vi":"krdict"},"status":"reviewed"}}))
        .unwrap();
        let (mut e, mut warn) = (Vec::new(), Vec::new());
        word(&w, w.ko.as_deref().unwrap(), &mut e, &mut warn);
        assert!(e.iter().any(|x| x.contains("phải là draft")), "{e:?}");
        let mut k = w.ko.clone().unwrap();
        k.status = "draft".into();
        e.clear();
        word(&w, &k, &mut e, &mut warn);
        assert!(e.is_empty(), "{e:?}");
        k.src.insert("bogus".into(), "krdict".into());
        k.topik = 7;
        e.clear();
        word(&w, &k, &mut e, &mut warn);
        assert_eq!(e.len(), 2, "{e:?}");
    }

    #[test]
    fn writing_tasks_need_bounds_and_data() {
        let t: Task = serde_json::from_value(json!({"id":"w","exam":"topik","skill":"writing",
            "section":"w_53","level":3,"title":"t","prompt":"p","topik_level":4,"status":"draft"}))
        .unwrap();
        let mut w = Vec::new();
        let e = task(&t, &mut w);
        assert!(e.iter().any(|x| x.contains("min_chars")) && e.iter().any(|x| x.contains("data")));
        assert_eq!(w.len(), 1);
    }
}
