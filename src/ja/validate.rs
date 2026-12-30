//! JLPT content rules (JAPANESE_PLAN.md §2.7), called from content::Library::load.
//! Draft words and kanji are not warnings: authoring keeps them for a while and `validate`
//! prints their count instead.
use std::collections::{HashMap, HashSet};

use super::{kana, ruby};
use crate::cjk::text::is_han;
use crate::content::{Answer, Item, Library, QType};

const POS: [&str; 20] = [
    "n", "pron", "v1", "v5", "vs", "vk", "v-irr", "adj-i", "adj-na", "adv", "conj", "interj",
    "prt", "aux", "ctr", "num", "pref", "suf", "exp", "adj-pn",
];
const LABELS: [&str; 4] = ["1", "2", "3", "4"];

/// Kanji, plus 々 which repeats the previous one (one Hán Việt syllable each).
fn is_kanji(c: char) -> bool {
    is_han(c) || c == '々'
}

/// Checks ruby markup against its plain text; pushes an error and returns the segments.
fn furigana(
    tag: &str,
    markup: &str,
    text: &str,
    errors: &mut Vec<String>,
) -> Option<Vec<ruby::Segment>> {
    match ruby::parse(markup) {
        Err(e) => {
            errors.push(format!("{tag}: furigana {e}"));
            None
        }
        Ok(s) if ruby::plain(&s) != text => {
            errors.push(format!("{tag}: furigana bỏ ngoặc phải trùng văn bản"));
            None
        }
        Ok(s) => Some(s),
    }
}

/// `level` (Elo 1..5) band suggested for a JLPT N: N5→1, N4→1–2, … N1→4–5.
pub fn difficulty_band(n: u8) -> (u8, u8) {
    match n {
        5 => (1, 1),
        4 => (1, 2),
        3 => (2, 3),
        2 => (3, 4),
        _ => (4, 5),
    }
}

/// Errors for an `exam:"jlpt"` item; soft issues go to `warnings`.
pub fn item(it: &Item, warnings: &mut Vec<String>) -> Vec<String> {
    let mut e = Vec::new();
    let id = &it.id;
    match it.jlpt_level {
        Some(n @ 1..=5) => {
            let (lo, hi) = difficulty_band(n);
            if !(lo..=hi).contains(&it.level) {
                warnings.push(format!(
                    "{id}: level {} ngoài dải gợi ý {lo}–{hi} của N{n}",
                    it.level
                ));
            }
        }
        _ => e.push("jlpt_level phải 1..5".into()),
    }
    if it.hsk_level.is_some() || it.paper_part.is_some() {
        e.push("hsk_level/paper_part không dùng cho JLPT".into());
    }
    match it.status.as_deref() {
        Some("reviewed") => {}
        // Counted by `validate` like draft words, not one warning per item.
        Some("draft") => {}
        _ => e.push("status phải là draft/reviewed".into()),
    }
    if it.section.starts_with("r_") && it.passages.is_empty() {
        e.push("読解 cần passages".into());
    }
    let audio_only = matches!(it.section.as_str(), "l_hatsuwa" | "l_sokuji");
    if audio_only && !it.options_audio_only {
        e.push("発話表現/即時応答 cần options_audio_only".into());
    }
    let speakers: HashSet<&str> = it.audio_script.iter().map(|l| l.speaker.as_str()).collect();
    for (i, l) in it.audio_script.iter().enumerate() {
        if !l.voice.starts_with("ja") {
            e.push(format!("audio_script[{i}]: voice phải là ja-JP"));
        }
        if speakers.len() >= 2 && l.gender.is_none() {
            warnings.push(format!(
                "{id}: ≥2 người nói nhưng audio_script[{i}] thiếu gender"
            ));
        }
        if let Some(f) = &l.furigana {
            furigana(&format!("audio_script[{i}]"), f, &l.text, &mut e);
        }
    }
    for (i, p) in it.passages.iter().enumerate() {
        if let Some(f) = &p.furigana {
            furigana(&format!("passages[{i}]"), f, &p.text, &mut e);
        }
    }
    let low_level = it.jlpt_level.is_some_and(|n| n >= 4);
    let mut bare_kanji = it
        .passages
        .iter()
        .any(|p| p.furigana.is_none() && p.text.chars().any(is_han));
    for q in &it.questions {
        let tag = &q.id;
        if q.kind != QType::Mcq {
            e.push(format!("{tag}: JLPT chỉ dùng mcq"));
            continue;
        }
        let want = if audio_only { 3 } else { 4 };
        if q.options.len() != want {
            e.push(format!("{tag}: cần {want} phương án"));
        }
        let labels_ok = q.option_labels.as_ref().is_some_and(|l| {
            l.iter()
                .map(String::as_str)
                .eq(LABELS.iter().copied().take(q.options.len()))
        });
        if !labels_ok {
            e.push(format!(
                "{tag}: option_labels phải là 1–{}",
                q.options.len()
            ));
        }
        if let Some(f) = &q.prompt_furigana {
            furigana(&format!("{tag}.prompt"), f, &q.prompt, &mut e);
        } else if q.prompt.chars().any(is_han) {
            bare_kanji = true;
        }
        if let Some(fs) = &q.options_furigana {
            if fs.len() != q.options.len() {
                e.push(format!("{tag}: options_furigana khác số options"));
            }
            for (f, o) in fs.iter().zip(&q.options) {
                furigana(&format!("{tag}.options"), f, o, &mut e);
            }
        }
        if it.section == "g_kumitate" {
            kumitate(q, &mut e);
        } else if q.star_order.is_some() {
            e.push(format!("{tag}: star_order chỉ dùng cho g_kumitate"));
        }
    }
    if low_level && bare_kanji {
        warnings.push(format!("{id}: N5–N4 có kanji mà thiếu furigana"));
    }
    e
}

/// 文の組み立て: four blanks (runs of ＿/★), exactly one ★, `star_order` a permutation of 1–4
/// and the key equal to the piece that lands on ★.
fn kumitate(q: &crate::content::Question, e: &mut Vec<String>) {
    let tag = &q.id;
    let mut slots: Vec<String> = Vec::new();
    let mut run = String::new();
    for c in q.prompt.chars().chain(std::iter::once(' ')) {
        if matches!(c, '＿' | '★') {
            run.push(c);
        } else if !run.is_empty() {
            slots.push(std::mem::take(&mut run));
        }
    }
    let star = slots.iter().position(|s| s.contains('★'));
    if slots.len() != 4 || q.prompt.matches('★').count() != 1 {
        e.push(format!("{tag}: ★ cần đúng 4 chỗ trống và một ★"));
        return;
    }
    let order = q.star_order.as_deref().unwrap_or_default();
    let mut digits: Vec<char> = order.chars().collect();
    digits.sort_unstable();
    if digits != ['1', '2', '3', '4'] {
        e.push(format!("{tag}: star_order phải là hoán vị của 1234"));
        return;
    }
    let at_star = star.and_then(|i| order.chars().nth(i)).map(String::from);
    if !matches!(&q.answer, Answer::One(a) if Some(a) == at_star.as_ref()) {
        e.push(format!(
            "{tag}: answer phải là mảnh nằm ở ★ theo star_order"
        ));
    }
}

/// Rules for course words carrying a `ja` block (words and kanji cards).
pub fn vocab(lib: &Library, errors: &mut Vec<String>, warnings: &mut Vec<String>) {
    let course_lang: HashMap<&str, &str> = lib
        .courses
        .iter()
        .map(|c| (c.id.as_str(), c.lang.as_str()))
        .collect();
    let lesson_ja: HashMap<&str, bool> = lib
        .course_lessons
        .iter()
        .map(|l| {
            (
                l.id.as_str(),
                course_lang.get(l.course_id.as_str()) == Some(&"ja"),
            )
        })
        .collect();
    let kanji: HashSet<&str> = lib.ja_kanji.iter().map(|k| k.char.as_str()).collect();
    let ids: HashSet<&str> = lib.course_words.iter().map(|w| w.id.as_str()).collect();
    let mut seen = HashSet::new();
    for w in &lib.course_words {
        let in_ja = lesson_ja
            .get(w.lesson_id.as_str())
            .copied()
            .unwrap_or(false);
        let j = match (&w.ja, in_ja) {
            (None, false) => continue,
            (Some(j), true) => j,
            _ => {
                errors.push(format!(
                    "{}: khối ja chỉ dùng và bắt buộc trong khóa lang ja",
                    w.id
                ));
                continue;
            }
        };
        if w.zh.is_some() {
            errors.push(format!("{}: từ tiếng Nhật không có khối zh", w.id));
        }
        if j.is_kanji() {
            let mut cs = w.term.chars();
            let single = cs.next().is_some_and(is_han) && cs.next().is_none();
            if !single || w.id != format!("jak:{}", w.term) || !(1..=5).contains(&j.jlpt) {
                errors.push(format!(
                    "{}: thẻ kanji cần id jak:<chữ>, đúng 1 kanji, jlpt 1..5",
                    w.id
                ));
            } else if !kanji.contains(w.term.as_str()) {
                warnings.push(format!("{}: kanji chưa có trong bảng ja_kanji", w.id));
            }
            continue;
        }
        if j.kind.as_deref().is_some_and(|k| k != "word") {
            errors.push(format!("{}: ja.kind phải là word/kanji", w.id));
        }
        let id_ok =
            w.id.strip_prefix(&format!("ja:{}:{}", w.term, j.kana))
                .is_some_and(|rest| {
                    rest.is_empty()
                        || rest
                            .strip_prefix('#')
                            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
                });
        if !id_ok
            || !w.term.chars().any(|c| is_kanji(c) || kana::is_kana(c))
            || !kana::all_kana(&j.kana)
            || !(1..=5).contains(&j.jlpt)
            || (j.jlpt >= 2 && j.pos.is_empty())
            || j.pos.iter().any(|p| !POS.contains(&p.as_str()))
            || !matches!(j.status.as_deref(), Some("draft" | "reviewed"))
        {
            errors.push(format!(
                "{}: từ JLPT cần id ja:<từ>:<kana>[#n], kana, jlpt 1..5, pos hợp lệ (N5–N2), status",
                w.id
            ));
        }
        if !seen.insert((w.term.as_str(), j.kana.as_str())) && !w.id.contains('#') {
            errors.push(format!("{}: trùng chữ và kana, cần hậu tố #n", w.id));
        }
        if j.pair.as_deref().is_some_and(|p| !ids.contains(p)) {
            errors.push(format!("{}: pair không tồn tại", w.id));
        }
        let kanji_count = w.term.chars().filter(|&c| is_kanji(c)).count();
        match &j.hanviet {
            None if kanji_count > 0 && !j.usually_kana => {
                warnings.push(format!("{}: thiếu Hán Việt", w.id))
            }
            Some(hv) if hv.split_whitespace().count() != kanji_count => {
                warnings.push(format!("{}: số âm Hán Việt khác số kanji", w.id))
            }
            _ => {}
        }
        if j.jlpt >= 4 && j.examples.is_empty() {
            warnings.push(format!("{}: N5–N4 thiếu câu ví dụ", w.id));
        }
        let forms: Vec<&str> = std::iter::once(w.term.as_str())
            .chain(std::iter::once(j.kana.as_str()))
            .chain(j.alt.iter().map(String::as_str))
            .collect();
        let mut missing_word = false;
        let mut kana_off = false;
        for (i, x) in j.examples.iter().enumerate() {
            let Some(seg) = furigana(&format!("{} ví dụ {i}", w.id), &x.furigana, &x.ja, errors)
            else {
                continue;
            };
            if !forms
                .iter()
                .any(|f| x.ja.contains(f) || x.ja.contains(stem(f)))
            {
                missing_word = true;
            }
            // Reading of the term where it appears whole on ruby boundaries. Kana written right
            // after it (答|こた + え, 伯父|おじ + さん) completes the reading.
            if let Some(b) = x.ja.find(&w.term)
                && let Some(r) =
                    ruby::reading_of_span(&seg, x.ja[..b].chars().count(), w.term.chars().count())
            {
                let (r, want) = (kana::to_hiragana(&r), kana::to_hiragana(&j.kana));
                let after = kana::to_hiragana(&x.ja[b + w.term.len()..]);
                if !want
                    .strip_prefix(r.as_str())
                    .is_some_and(|rest| after.starts_with(rest))
                {
                    kana_off = true;
                }
            }
        }
        if missing_word {
            warnings.push(format!("{}: câu ví dụ không chứa từ", w.id));
        }
        if kana_off {
            warnings.push(format!("{}: cách đọc trong ví dụ lệch ja.kana", w.id));
        }
    }
}

/// Word without its last kana (dictionary-form ending), so 食べます still contains 食べる.
fn stem(s: &str) -> &str {
    match s.char_indices().last() {
        Some((i, c)) if i > 0 && kana::is_hiragana(c) => &s[..i],
        _ => s,
    }
}

/// Kanji table rules (§2.2).
pub fn kanji(lib: &Library, errors: &mut Vec<String>) {
    let mut seen = HashSet::new();
    for k in &lib.ja_kanji {
        let mut it = k.char.chars();
        let single = it.next().is_some_and(is_han) && it.next().is_none();
        let on_ok =
            k.on.iter()
                .all(|o| !o.is_empty() && o.chars().all(|c| kana::is_katakana(c) || c == 'ー'));
        let kun_ok = k.kun.iter().all(|r| {
            r.chars().any(kana::is_hiragana)
                && r.chars()
                    .all(|c| kana::is_hiragana(c) || matches!(c, '.' | '-' | 'ー'))
        });
        if !single
            || !(1..=5).contains(&k.jlpt)
            || !(1..=30).contains(&k.strokes)
            || !(1..=214).contains(&k.radical)
            || !on_ok
            || !kun_ok
            || k.on_hv.keys().any(|o| !k.on.contains(o))
            || !matches!(k.status.as_str(), "draft" | "reviewed")
            || !seen.insert(k.char.as_str())
        {
            errors.push(format!(
                "kanji '{}': cần đúng 1 kanji không trùng, jlpt 1..5, số nét 1–30, bộ 1–214, on katakana, kun hiragana, status",
                k.char
            ));
        }
    }
}

/// Grammar rules for `lang:"ja"` topics and their exercises: JLPT level on the topic, ruby syntax in
/// `rule_vi`, and kana-only answers/pieces (the typed answer is compared after kana folding, so
/// kanji in an answer key would make every kana answer wrong).
pub fn grammar(lib: &Library, errors: &mut Vec<String>) {
    let mut ja_topics: HashSet<&str> = HashSet::new();
    for t in &lib.grammar_topics {
        if t.lang != "ja" {
            if t.jlpt.is_some() {
                errors.push(format!("{}: jlpt chỉ dùng cho chủ điểm tiếng Nhật", t.id));
            }
            continue;
        }
        ja_topics.insert(t.id.as_str());
        if !t.jlpt.is_some_and(|n| (1..=5).contains(&n)) {
            errors.push(format!("{}: chủ điểm ja cần jlpt 1..5", t.id));
        }
        if let Err(why) = ruby::parse(&t.rule_vi) {
            errors.push(format!("{}: rule_vi furigana {why}", t.id));
        }
    }
    let kana_only = |s: &str| {
        let core: String = s
            .chars()
            .filter(|c| !c.is_whitespace() && !"。、？！ー〜".contains(*c))
            .collect();
        !core.is_empty() && kana::all_kana(&core)
    };
    for e in lib
        .grammar_exercises
        .iter()
        .filter(|e| ja_topics.contains(e.topic_id.as_str()))
    {
        // choose answers are picked from the choices, not typed, so they may be prose.
        let bad_answer = e.kind != "choose" && e.answers.iter().any(|a| !kana_only(a));
        let bad_tokens = e.kind == "build" && e.tokens.iter().any(|t| !kana_only(t));
        if bad_answer || bad_tokens {
            errors.push(format!(
                "{}: bài ja phải có đáp án/mảnh ghép chỉ gồm kana",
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

/// Kanji used in N5–N2 words but absent from the table. The table follows the per-level kanji
/// lists while words of a level freely use higher-level kanji, so this is a count `validate`
/// prints, not a warning.
pub fn missing_kanji(lib: &Library) -> Vec<char> {
    let table: HashSet<&str> = lib.ja_kanji.iter().map(|k| k.char.as_str()).collect();
    let mut missing: Vec<char> = lib
        .course_words
        .iter()
        .filter(|w| w.ja.as_deref().is_some_and(|j| !j.is_kanji() && j.jlpt >= 2))
        .flat_map(|w| w.term.chars())
        .filter(|&c| is_han(c) && !table.contains(c.to_string().as_str()))
        .collect();
    missing.sort_unstable();
    missing.dedup();
    missing
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::Question;

    fn q(prompt: &str, order: &str, answer: &str) -> Question {
        serde_json::from_value(serde_json::json!({"id":"q1","type":"mcq","prompt":prompt,
            "options":["a","b","c","d"],"option_labels":LABELS,"answer":answer,"star_order":order}))
        .unwrap()
    }

    #[test]
    fn kumitate_checks_star_slot() {
        let mut e = Vec::new();
        kumitate(&q("あの ＿＿ ＿＿ ＿★＿ ＿＿ です。", "2413", "1"), &mut e);
        assert!(e.is_empty(), "{e:?}");
        kumitate(&q("あの ＿＿ ＿＿ ＿★＿ ＿＿ です。", "2413", "4"), &mut e);
        kumitate(&q("あの ＿＿ ＿★＿ ＿＿ です。", "2413", "1"), &mut e);
        kumitate(&q("あの ＿＿ ＿＿ ＿★＿ ＿＿ です。", "2213", "1"), &mut e);
        assert_eq!(e.len(), 3);
    }

    #[test]
    fn grammar_checks_level_ruby_and_kana_answers() {
        let mut lib = Library::default();
        lib.grammar_topics = serde_json::from_value(serde_json::json!([
            {"id":"ja-n5-a","name_vi":"a","rule_vi":"{私|わたし}は","level":1,"order":1,"lang":"ja","jlpt":5},
            {"id":"ja-n5-b","name_vi":"b","rule_vi":"{私|わたし","level":1,"order":2,"lang":"ja"}
        ]))
        .unwrap();
        let ex = |id: &str, topic: &str, answer: &str| {
            serde_json::json!({"id":id,"topic_id":topic,"kind":"fix","prompt":"p","level":1,
                "answers":[answer],"explanation_vi":"e","tip_vi":"t"})
        };
        lib.grammar_exercises = serde_json::from_value(serde_json::json!([
            ex("ok", "ja-n5-a", "わたしは がくせいです。"),
            ex("kanji", "ja-n5-a", "私はがくせいです")
        ]))
        .unwrap();
        let mut e = Vec::new();
        grammar(&lib, &mut e);
        assert_eq!(e.len(), 3, "{e:?}");
    }

    #[test]
    fn stem_drops_final_hiragana_only() {
        assert_eq!(stem("食べる"), "食べ");
        assert_eq!(stem("コーヒー"), "コーヒー");
        assert_eq!(stem("る"), "る");
    }
}
