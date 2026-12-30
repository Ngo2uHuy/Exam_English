pub mod model;
pub mod paper;
pub mod provenance;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde_json::Value;

pub use model::*;

/// All learning material, loaded once at startup from `CONTENT_DIR`.
#[derive(Default)]
pub struct Library {
    pub items: Vec<Item>,
    pub tasks: Vec<Task>,
    pub words: Vec<Word>,
    pub lessons: Vec<Lesson>,
    pub resources: Vec<Resource>,
    pub courses: Vec<crate::courses::Course>,
    pub course_lessons: Vec<crate::courses::CourseLesson>,
    pub course_words: Vec<crate::courses::CourseWord>,
    pub topic_domains: Vec<crate::topics::Domain>,
    pub topics: Vec<crate::topics::Topic>,
    pub topic_links: Vec<crate::topics::Link>,
    pub grammar_topics: Vec<crate::grammar::Topic>,
    pub grammar_exercises: Vec<crate::grammar::Exercise>,
    pub irregular_groups: Vec<crate::grammar::IrregularGroup>,
    pub irregular_verbs: Vec<crate::grammar::IrregularVerb>,
    pub zh_chars: Vec<crate::zh::hanzi::ZhChar>,
    pub ja_kanji: Vec<crate::ja::kanji::JaKanji>,
    pub ko_hanja: Vec<crate::ko::hanja::KoHanja>,
    pub ko_jamo: Vec<crate::ko::drill::KoJamo>,
    pub ko_pron_rules: Vec<crate::ko::drill::PronRule>,
    /// Stroke-order data per language (zh, ja, ko): char -> outlines and medians.
    pub strokes: HashMap<String, HashMap<String, crate::cjk::strokes::StrokeChar>>,
    /// Error tag to strategy lesson (content/remediation/map.json).
    pub remediation: Vec<crate::remediation::Rule>,
    /// Source registry `content/sources.json` that `src` codes point into.
    pub sources: Vec<provenance::Source>,
    item_idx: HashMap<String, usize>,
    task_idx: HashMap<String, usize>,
    word_idx: HashMap<String, usize>,
    lesson_idx: HashMap<String, usize>,
    course_word_idx: HashMap<String, usize>,
    lesson_lang: HashMap<String, String>,
    /// Dictionaries and search keys derived from the words on first use: content never changes
    /// after startup, and rebuilding them cost more than the lookup itself.
    pub(crate) zh_dict: std::sync::OnceLock<crate::zh::lookup::DictIndex>,
    pub(crate) ja_dict: std::sync::OnceLock<crate::ja::lookup::DictIndex>,
    pub(crate) zh_keys: std::sync::OnceLock<Vec<Option<crate::zh::vocab_api::WordKeys>>>,
    pub(crate) ja_keys: std::sync::OnceLock<Vec<Option<crate::ja::vocab_api::WordKeys>>>,
    pub(crate) ko_keys: std::sync::OnceLock<Vec<Option<crate::ko::vocab_api::WordKeys>>>,
    pub(crate) ko_dict: std::sync::OnceLock<crate::ko::lookup::DictIndex>,
    pub(crate) course_index: std::sync::OnceLock<crate::courses::CourseIndex>,
    pub(crate) zh_tone_words: std::sync::OnceLock<Vec<crate::zh::tones::ToneWord>>,
    pub(crate) zh_grade: std::sync::OnceLock<crate::zh::grade::Profile>,
    pub(crate) en_pairs: std::sync::OnceLock<Vec<crate::pairs::Pair>>,
}

#[derive(Default, Debug)]
pub struct LoadReport {
    pub files: usize,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub grouped: Grouped,
}

/// Per-entry warnings that grow with the content (thousands at HSK 7–9), counted per level and
/// kind (LEVELS_PLAN.md §4.7-6); `validate --verbose` prints the entries.
#[derive(Default, Debug)]
pub struct Grouped {
    counts: BTreeMap<String, usize>,
    pub details: Vec<String>,
}

impl Grouped {
    /// `group` holds `{n}` for the count, e.g. "HSK4: {n} từ thiếu câu ví dụ".
    pub fn add(&mut self, group: String, detail: String) {
        *self.counts.entry(group).or_default() += 1;
        self.details.push(detail);
    }
    pub(crate) fn summary(&self) -> Vec<String> {
        self.counts
            .iter()
            .map(|(g, n)| g.replace("{n}", &n.to_string()))
            .collect()
    }
}

impl Library {
    pub fn item(&self, id: &str) -> Option<&Item> {
        self.item_idx.get(id).map(|&i| &self.items[i])
    }
    pub fn task(&self, id: &str) -> Option<&Task> {
        self.task_idx.get(id).map(|&i| &self.tasks[i])
    }
    pub fn word(&self, word: &str) -> Option<&Word> {
        self.word_idx
            .get(&word.to_lowercase())
            .map(|&i| &self.words[i])
    }
    pub fn course_word(&self, id: &str) -> Option<&crate::courses::CourseWord> {
        self.course_word_idx.get(id).map(|&i| &self.course_words[i])
    }
    /// Language of a course word, taken from its course (`en` when orphaned).
    pub fn course_word_lang(&self, w: &crate::courses::CourseWord) -> &str {
        self.lesson_lang
            .get(&w.lesson_id)
            .map_or("en", String::as_str)
    }

    pub fn items_in(
        &self,
        exam: Exam,
        skill: Option<Skill>,
        section: Option<&str>,
    ) -> impl Iterator<Item = &Item> {
        self.items.iter().filter(move |it| {
            !it.foundation
                && !it.collected_toeic()
                && !it.collected_ielts()
                && it.exam == exam
                && skill.is_none_or(|s| it.skill == s)
                && section.is_none_or(|s| it.section == s)
        })
    }

    /// Distinct full-test ids for an exam (IELTS tests are authored as groups).
    pub fn test_ids(&self, exam: Exam) -> Vec<String> {
        let mut ids: Vec<String> = self
            .items
            .iter()
            .filter(|it| it.exam == exam && !it.collected_ielts())
            .filter_map(|it| it.test_id.clone())
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        ids.sort();
        ids
    }

    /// Loads every `*.json` under `dir`. Bad entries are skipped and reported, never fatal.
    pub fn load(dir: &Path) -> (Library, LoadReport) {
        let mut lib = Library::default();
        let mut rep = LoadReport::default();
        let mut files = Vec::new();
        let mut hints: Vec<HintEntry> = Vec::new();
        collect_json(dir, &mut files, &mut rep);
        if files.is_empty() && rep.errors.is_empty() {
            rep.errors
                .push(format!("{}: không có file JSON", dir.display()));
        }
        files.sort();
        for (path, root) in files.iter().zip(parse_files(&files)) {
            rep.files += 1;
            let name = path.strip_prefix(dir).unwrap_or(path).display().to_string();
            let root = match root {
                Ok(v) => v,
                Err(e) => {
                    rep.errors.push(format!("{name}: {e}"));
                    continue;
                }
            };
            let Some(obj) = root.as_object() else {
                rep.errors.push(format!("{name}: gốc phải là object"));
                continue;
            };
            let before = (
                lib.items.len(),
                lib.tasks.len(),
                lib.courses.len(),
                lib.grammar_topics.len(),
            );
            let mut matched = false;
            for key in [
                "items",
                "tasks",
                "words",
                "lessons",
                "resources",
                "courses",
                "course_lessons",
                "course_words",
                "topic_domains",
                "topics",
                "topic_links",
                "grammar_topics",
                "grammar_exercises",
                "irregular_groups",
                "irregular_verbs",
                "zh_chars",
                "ja_kanji",
                "ko_hanja",
                "ko_jamo",
                "ko_pron_rules",
                // Generated by scripts/ko and read by the UI only; listed so the file is accepted.
                "ko_correspondence",
                "ko_coverage",
                "ko_attribution",
                "sources",
                "remediation",
                "hints",
            ] {
                if let Some(value) = obj.get(key) {
                    matched = true;
                    if !value.is_array() {
                        rep.errors.push(format!("{name}: {key} phải là mảng"));
                    }
                }
            }
            if let Some(arr) = obj.get("items").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut lib.items, &mut rep);
            }
            if let Some(arr) = obj.get("resources").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.resources, &mut rep);
            }
            if let Some(arr) = obj.get("tasks").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut lib.tasks, &mut rep);
            }
            if let Some(arr) = obj.get("words").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut lib.words, &mut rep);
            }
            if let Some(arr) = obj.get("lessons").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut lib.lessons, &mut rep);
            }
            if let Some(arr) = obj.get("hints").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut hints, &mut rep);
            }
            if let Some(arr) = obj.get("remediation").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.remediation, &mut rep);
            }
            if let Some(arr) = obj.get("courses").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.courses, &mut rep);
            }
            if let Some(arr) = obj.get("course_lessons").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.course_lessons, &mut rep);
            }
            if let Some(arr) = obj.get("course_words").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.course_words, &mut rep);
            }
            if let Some(arr) = obj.get("sources").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.sources, &mut rep);
            }
            if let Some(arr) = obj.get("topic_domains").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.topic_domains, &mut rep);
            }
            if let Some(arr) = obj.get("topics").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.topics, &mut rep);
            }
            if let Some(arr) = obj.get("topic_links").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.topic_links, &mut rep);
            }
            if let Some(arr) = obj.get("grammar_topics").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.grammar_topics, &mut rep);
            }
            if let Some(arr) = obj.get("grammar_exercises").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.grammar_exercises, &mut rep);
            }
            if let Some(arr) = obj.get("irregular_groups").and_then(Value::as_array) {
                parse_each(&name, arr, &mut lib.irregular_groups, &mut rep);
            }
            if let Some(arr) = obj.get("irregular_verbs").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut lib.irregular_verbs, &mut rep);
            }
            if let Some(arr) = obj.get("zh_chars").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut lib.zh_chars, &mut rep);
                if !arr.is_empty() && !crate::zh::validate::placed_right(&name, true) {
                    rep.warnings.push(format!(
                        "{name}: nội dung tiếng Trung phải nằm trong content/zh/ và ngược lại"
                    ));
                }
            }
            if let Some(arr) = obj.get("ja_kanji").and_then(Value::as_array) {
                matched = true;
                parse_each(&name, arr, &mut lib.ja_kanji, &mut rep);
                if !arr.is_empty() && file_lang(&name) != "ja" {
                    rep.warnings.push(format!(
                        "{name}: nội dung tiếng Nhật phải nằm trong content/ja/ và ngược lại"
                    ));
                }
            }
            if let Some(arr) = obj.get("ko_hanja").and_then(Value::as_array) {
                crate::ko::validate::hanja(&name, arr, &mut rep.errors, &mut rep.warnings);
                parse_each(&name, arr, &mut lib.ko_hanja, &mut rep);
                if file_lang(&name) != "ko" {
                    rep.errors
                        .push(format!("{name}: ko_hanja phải nằm trong content/ko/"));
                }
            }
            for key in ["ko_jamo", "ko_pron_rules"] {
                let Some(arr) = obj.get(key).and_then(Value::as_array) else {
                    continue;
                };
                if key == "ko_jamo" {
                    parse_each(&name, arr, &mut lib.ko_jamo, &mut rep);
                } else {
                    parse_each(&name, arr, &mut lib.ko_pron_rules, &mut rep);
                }
                if file_lang(&name) != "ko" {
                    rep.errors
                        .push(format!("{name}: {key} phải nằm trong content/ko/"));
                }
            }
            if let Some(value) = obj.get("char_strokes") {
                matched = true;
                crate::cjk::strokes::load(&name, value, &mut lib, &mut rep);
            }
            if !matched {
                rep.errors
                    .push(format!("{name}: cần khoá items/tasks/words/lessons"));
            }
            let langs = lib.items[before.0..]
                .iter()
                .map(|i| i.exam.lang())
                .chain(lib.tasks[before.1..].iter().map(|t| t.exam.lang()))
                .chain(lib.courses[before.2..].iter().map(|c| c.lang.as_str()))
                .chain(
                    lib.grammar_topics[before.3..]
                        .iter()
                        .map(|t| t.lang.as_str()),
                );
            for lang in langs {
                // zh keeps its own check (and message); ja/ko content belongs under ja/, ko/ only.
                let zh_ok = crate::zh::validate::placed_right(&name, lang == "zh");
                let ja_ok = (lang == "ja") == (file_lang(&name) == "ja");
                if !zh_ok || !ja_ok || (lang == "ko") != (file_lang(&name) == "ko") {
                    rep.warnings.push(if !zh_ok {
                        format!(
                            "{name}: nội dung tiếng Trung phải nằm trong content/zh/ và ngược lại"
                        )
                    } else if !ja_ok {
                        format!(
                            "{name}: nội dung tiếng Nhật phải nằm trong content/ja/ và ngược lại"
                        )
                    } else {
                        format!(
                            "{name}: nội dung tiếng Hàn phải nằm trong content/ko/ và ngược lại"
                        )
                    });
                    break;
                }
            }
        }
        lib.items.shrink_to_fit();
        lib.words.shrink_to_fit();
        lib.course_words.shrink_to_fit();
        // Telling FALSE from NOT GIVEN is its own difficulty, so these formats are tracked as one tag each.
        for q in lib.items.iter_mut().flat_map(|it| it.questions.iter_mut()) {
            match q.kind {
                QType::Tfng => q.skill_tag = "tfng".into(),
                QType::Ynng => q.skill_tag = "ynng".into(),
                _ => {}
            }
        }
        lib.validate_and_index(&mut rep);
        lib.attach_hints(hints, &mut rep.errors);
        crate::courses::validate(&lib, &mut rep.errors);
        crate::zh::validate::vocab(&lib, &mut rep.errors, &mut rep.warnings, &mut rep.grouped);
        crate::zh::validate::chars(&lib, &mut rep.errors, &mut rep.warnings);
        crate::ja::validate::vocab(&lib, &mut rep.errors, &mut rep.warnings);
        crate::ja::validate::kanji(&lib, &mut rep.errors);
        crate::ko::validate::vocab(&lib, &mut rep.errors, &mut rep.warnings);
        crate::ko::validate::jamo(&lib, &mut rep.errors);
        crate::ko::validate::pron_rules(&lib, &mut rep.errors);
        crate::cjk::strokes::validate(&lib, &mut rep.errors, &mut rep.warnings);
        let course_lang: HashMap<&str, &str> = lib
            .courses
            .iter()
            .map(|c| (c.id.as_str(), c.lang.as_str()))
            .collect();
        lib.lesson_lang = lib
            .course_lessons
            .iter()
            .filter_map(|l| {
                let lang = course_lang.get(l.course_id.as_str())?;
                Some((l.id.clone(), lang.to_string()))
            })
            .collect();
        lib.course_word_idx = lib
            .course_words
            .iter()
            .enumerate()
            .map(|(i, w)| (w.id.clone(), i))
            .collect();
        crate::topics::validate(&lib, &mut rep.errors);
        crate::grammar::validate(&lib, &mut rep.errors);
        crate::zh::validate::grammar(&lib, &mut rep.errors);
        crate::ja::validate::grammar(&lib, &mut rep.errors);
        crate::ko::validate::grammar(&lib, &mut rep.errors);
        provenance::validate(&lib, &mut rep.errors);
        crate::hints::validate(&lib, &mut rep.errors);
        let grouped = rep.grouped.summary();
        rep.warnings.extend(grouped);
        for (id, image) in lib
            .items
            .iter()
            .map(|i| (&i.id, &i.image))
            .chain(lib.tasks.iter().map(|t| (&t.id, &t.image)))
        {
            if let Some(name) = image {
                let valid_name = name.len() <= 120
                    && !name.starts_with('.')
                    && name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
                    && [".png", ".jpg", ".jpeg", ".webp"]
                        .iter()
                        .any(|ext| name.ends_with(ext));
                let root = std::fs::canonicalize(dir.join("assets"));
                let path = std::fs::canonicalize(dir.join("assets").join(name));
                if !valid_name
                    || !matches!((root,path),(Ok(root),Ok(path)) if path.starts_with(&root) && path.is_file())
                {
                    rep.errors.push(format!("{id}: image phải là basename ảnh PNG/JPEG/WebP có thật trong content/assets"));
                }
            }
        }
        (lib, rep)
    }

    fn attach_hints(&mut self, entries: Vec<HintEntry>, errors: &mut Vec<String>) {
        for e in entries {
            match self.item_idx.get(&e.item).map(|&i| &mut self.items[i]) {
                Some(it) if it.hints.is_none() => {
                    it.hints = Some(Hints {
                        src: e.src,
                        status: e.status,
                        questions: e.questions,
                    });
                }
                _ => errors.push(format!(
                    "{}: hints cho item không tồn tại hoặc bị lặp",
                    e.item
                )),
            }
        }
    }

    fn validate_and_index(&mut self, rep: &mut LoadReport) {
        let mut ids = HashSet::new();
        let mut urls = HashSet::new();
        for r in &self.resources {
            let url_valid = r.url.starts_with("https://")
                && !r.url.chars().any(char::is_whitespace)
                && r.url[8..]
                    .split('/')
                    .next()
                    .is_some_and(|host| host.contains('.') && !host.contains('@'));
            if r.id.is_empty()
                || r.title.is_empty()
                || r.provider.is_empty()
                || r.description_vi.is_empty()
                || r.license_note_vi.is_empty()
                || !url_valid
                || !ids.insert(r.id.clone())
                // Unique per language: zh, ja and ko may all cite the same reference (Unihan).
                || !urls.insert((
                    matches!(r.exam, ExamScope::Hsk),
                    matches!(r.exam, ExamScope::Jlpt),
                    matches!(r.exam, ExamScope::Topik),
                    r.url.trim_end_matches('/').to_string(),
                ))
                || !["practice", "mock", "lesson", "reference", "reader"].contains(&r.kind.as_str())
                || !["free", "free_registration", "free_limited"].contains(&r.access.as_str())
                || r.verified_at
                    .as_ref()
                    .is_some_and(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err())
            {
                rep.errors.push(format!(
                    "{}: resource thiếu trường, URL HTTPS không hợp lệ/trùng hoặc metadata sai",
                    r.id
                ));
            }
        }

        let items = std::mem::take(&mut self.items);
        for it in items {
            let errs = validate_item(&it, rep);
            if !ids.insert(it.id.clone()) {
                rep.errors.push(format!("{}: trùng id", it.id));
                continue;
            }
            if errs.is_empty() {
                self.item_idx.insert(it.id.clone(), self.items.len());
                self.items.push(it);
            } else {
                rep.errors
                    .extend(errs.into_iter().map(|e| format!("{}: {e}", it.id)));
            }
        }

        let tasks = std::mem::take(&mut self.tasks);
        for t in tasks {
            let mut errs = Vec::new();
            if t.id.trim().is_empty() || !matches!(t.skill, Skill::Writing | Skill::Speaking) {
                errs.push("task cần id và skill writing/speaking".into());
            }
            if !(1..=5).contains(&t.level) {
                errs.push("level phải 1..5".to_string());
            }
            if t.exam == Exam::Hsk {
                errs.extend(crate::zh::validate::task(
                    &t,
                    &mut rep.warnings,
                    &mut rep.grouped,
                ));
            }
            if (t.jlpt_level.is_some() || t.prompt_furigana.is_some()) && t.exam != Exam::Jlpt {
                errs.push("jlpt_level/prompt_furigana chỉ dùng cho JLPT".into());
            }
            if t.exam == Exam::Topik {
                errs.extend(crate::ko::validate::task(&t, &mut rep.warnings));
            } else if t.topik_level.is_some() || t.max_chars.is_some() {
                errs.push("topik_level/max_chars chỉ dùng cho TOPIK".into());
            }
            if is_item_section(t.exam, t.skill, &t.section) {
                errs.push("section này dùng item, không dùng task".into());
            }
            if t.foundation && t.section != "topic" {
                errs.push("task nền tảng phải dùng section topic".into());
            }
            if section_info(t.exam, t.skill, &t.section).is_none()
                && !(t.foundation && t.section == "topic")
            {
                errs.push(format!("section '{}' không hợp lệ", t.section));
            }
            if t.prompt.trim().is_empty() {
                errs.push("prompt rỗng".into());
            }
            if t.exam == Exam::Toeic
                && t.section == "w_picture"
                && t.keywords.as_ref().is_none_or(|k| k.len() != 2)
            {
                errs.push("w_picture cần đúng 2 keywords".into());
            }
            if !ids.insert(t.id.clone()) {
                errs.push("trùng id".into());
            }
            if errs.is_empty() {
                self.task_idx.insert(t.id.clone(), self.tasks.len());
                self.tasks.push(t);
            } else {
                rep.errors
                    .extend(errs.into_iter().map(|e| format!("{}: {e}", t.id)));
            }
        }
        for t in &self.tasks {
            if let Some(r) = &t.related
                && !self.task_idx.contains_key(r)
            {
                rep.warnings
                    .push(format!("{}: related '{r}' không tồn tại", t.id));
            }
        }

        let words = std::mem::take(&mut self.words);
        for w in words {
            let key = w.word.trim().to_lowercase();
            if key.is_empty() || w.meaning_vi.trim().is_empty() {
                rep.errors
                    .push(format!("từ '{}': thiếu word/meaning_vi", w.word));
                continue;
            }
            if !(1..=5).contains(&w.level) {
                rep.errors.push(format!("từ '{}': level phải 1..5", w.word));
                continue;
            }
            if self.word_idx.contains_key(&key) {
                rep.warnings
                    .push(format!("từ '{}' bị trùng, bỏ bản sau", w.word));
                continue;
            }
            self.word_idx.insert(key, self.words.len());
            self.words.push(w);
        }

        let lessons = std::mem::take(&mut self.lessons);
        for mut l in lessons {
            if l.id.trim().is_empty() || !(1..=5).contains(&l.level_min) {
                rep.errors
                    .push(format!("{}: lesson cần id và level_min 1..5", l.id));
                continue;
            }
            if !ids.insert(l.id.clone()) {
                rep.errors.push(format!("{}: trùng id", l.id));
                continue;
            }
            for clip in &l.audio_clips {
                let filename = clip.url.strip_prefix("/api/assets/").unwrap_or_default();
                if clip.text.trim().is_empty()
                    || clip.text.len() > 20_000
                    || !filename.starts_with("tooich-speech-")
                    || !filename.ends_with(".mp3")
                    || filename.len() > 120
                    || !filename
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
                {
                    rep.errors.push(format!(
                        "{}: audio clip cần text và URL speech local hợp lệ",
                        l.id
                    ));
                }
            }
            l.body_html = render_markdown(&l.body_md);
            self.lesson_idx.insert(l.id.clone(), self.lessons.len());
            self.lessons.push(l);
        }
        for r in &self.remediation {
            if let Some(id) = &r.lesson
                && !self.lesson_idx.contains_key(id)
            {
                rep.errors.push(format!(
                    "remediation {}/{}: không có bài {id}",
                    r.exam, r.tag
                ));
            }
        }
    }

    pub fn stats(&self) -> Vec<(String, usize, usize)> {
        let mut out = Vec::new();
        for s in SECTIONS {
            if is_item_section(s.exam, s.skill, s.code) {
                let its: Vec<_> = self.items_in(s.exam, Some(s.skill), Some(s.code)).collect();
                let q = its.iter().map(|i| i.questions.len()).sum();
                out.push((format!("{}/{}", s.exam.as_str(), s.code), its.len(), q));
            } else {
                let n = self
                    .tasks
                    .iter()
                    .filter(|t| t.exam == s.exam && t.skill == s.skill && t.section == s.code)
                    .count();
                out.push((format!("{}/{}", s.exam.as_str(), s.code), n, 0));
            }
        }
        out.push(("vocab".into(), self.words.len(), 0));
        out.push(("lessons".into(), self.lessons.len(), 0));
        out.push(("resources (external links)".into(), self.resources.len(), 0));
        out
    }
}

fn collect_json(dir: &Path, out: &mut Vec<PathBuf>, rep: &mut LoadReport) {
    let rd = match std::fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(e) => {
            rep.errors
                .push(format!("{}: không đọc được thư mục: {e}", dir.display()));
            return;
        }
    };
    for entry in rd {
        let result = entry.and_then(|e| Ok((e.path(), e.file_type()?)));
        match result {
            Ok((path, kind)) if kind.is_dir() => collect_json(&path, out, rep),
            Ok((path, kind)) if kind.is_file() && path.extension().is_some_and(|x| x == "json") => {
                out.push(path)
            }
            Ok(_) => {} // Do not follow symlinks, which may form cycles or leave CONTENT_DIR.
            Err(e) => rep
                .errors
                .push(format!("{}: không đọc được entry: {e}", dir.display())),
        }
    }
}

/// Language tree of a content file: `zh`/`ja`/`ko` from its first path component, else `en`.
/// Compared per component so `\` and `/` separators both work.
fn file_lang(file: &str) -> &'static str {
    match Path::new(file).components().next() {
        Some(std::path::Component::Normal(c)) if c == "zh" => "zh",
        Some(std::path::Component::Normal(c)) if c == "ja" => "ja",
        Some(std::path::Component::Normal(c)) if c == "ko" => "ko",
        _ => "en",
    }
}

/// Parsed files in the order of `files`. Reading ahead only a few files at a time keeps start-up
/// short without holding the whole library as JSON trees at once.
fn parse_files(files: &[PathBuf]) -> impl Iterator<Item = Result<Value, String>> {
    let ahead = std::thread::available_parallelism().map_or(4, |n| n.get().min(8));
    files.chunks(ahead).flat_map(|chunk| {
        std::thread::scope(|s| {
            let jobs: Vec<_> = chunk.iter().map(|p| s.spawn(|| parse_file(p))).collect();
            jobs.into_iter()
                .map(|j| j.join().unwrap_or_else(|_| Err("lỗi khi đọc file".into())))
                .collect::<Vec<_>>()
        })
    })
}

fn parse_file(path: &Path) -> Result<Value, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("không đọc được file: {e}"))?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("JSON lỗi: {e}"))
}

fn parse_each<T: serde::de::DeserializeOwned>(
    file: &str,
    arr: &[Value],
    out: &mut Vec<T>,
    rep: &mut LoadReport,
) {
    for (i, v) in arr.iter().enumerate() {
        match T::deserialize(v) {
            Ok(x) => out.push(x),
            Err(e) => {
                let id = v
                    .get("id")
                    .or_else(|| v.get("word"))
                    .and_then(Value::as_str)
                    .unwrap_or("?");
                rep.errors.push(format!("{file} [#{i} {id}]: {e}"));
            }
        }
    }
}

fn squash(s: &str) -> String {
    s.replace(['\u{2019}', '\u{2018}'], "'")
        .replace(['\u{201c}', '\u{201d}'], "\"")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// Hard errors make the item unusable; soft issues go to warnings.
fn validate_item(it: &Item, rep: &mut LoadReport) -> Vec<String> {
    let mut e = Vec::new();
    if it.foundation && (it.section != "topic" || it.test_id.is_some()) {
        e.push("item nền tảng phải dùng section topic, không có test_id".into());
    }
    if it.id.trim().is_empty() {
        e.push("id rỗng".into());
    }
    if it.paper_part.is_some() && it.exam != Exam::Hsk {
        e.push("paper_part chỉ dùng cho item HSK".into());
    }
    if !(1..=5).contains(&it.level) {
        e.push("level phải 1..5".into());
    }
    if section_info(it.exam, it.skill, &it.section).is_none()
        && !(it.foundation && it.section == "topic" && it.test_id.is_none())
    {
        e.push(format!(
            "section '{}' không hợp lệ cho {}/{}",
            it.section,
            it.exam.as_str(),
            it.skill.as_str()
        ));
    }
    if it.questions.is_empty() {
        e.push("không có câu hỏi".into());
    }
    if let Some(name) = &it.audio_file
        && (name.len() > 120
            || name.starts_with('.')
            || !name.ends_with(".mp3")
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)))
    {
        e.push(
            "audio_file phải là basename MP3, tối đa 120 ký tự ASCII, không chứa đường dẫn".into(),
        );
    }
    if let Some(seconds) = it.source_full_listening_sec
        && (!(it.collected_toeic() || it.collected_ielts())
            || it.skill != Skill::Listening
            || it.audio_file.is_none()
            || !(1800..=3600).contains(&seconds))
    {
        e.push("Bản ghi toàn phần cần audio_file của đề Nghe nguồn".into());
    }
    let mut grouped = HashSet::new();
    for ids in &it.unordered_answers {
        let keys = ids
            .first()
            .and_then(|id| it.questions.iter().find(|q| &q.id == id))
            .map(|q| q.answer.all());
        if !it.collected_ielts()
            || ids.len() < 2
            || keys.as_ref().is_none_or(|keys| keys.len() != ids.len())
            || ids.iter().any(|id| {
                !grouped.insert(id)
                    || it.questions.iter().find(|q| &q.id == id).is_none_or(|q| {
                        q.kind != QType::Gap
                            || keys.as_ref().is_none_or(|keys| q.answer.all() != *keys)
                    })
            })
        {
            e.push("Nhóm đáp án IELTS không hợp lệ".into());
        }
    }
    match it.skill {
        Skill::Listening => {
            if it.audio_script.is_empty() && it.audio_file.is_none() && it.section != "part1" {
                e.push("listening thiếu audio_script".into());
            }
        }
        // HSK and JLPT sentence-level formats carry their text in the question prompt;
        // zh::validate / ja::validate check it.
        Skill::Reading => {
            if it.passages.is_empty()
                && it.section != "part5"
                && !matches!(it.exam, Exam::Hsk | Exam::Jlpt)
                && !(it.collected_toeic() && (!it.source_images.is_empty() || it.graphic.is_some()))
            {
                e.push("reading thiếu passages".into());
            }
        }
        Skill::Writing if is_item_section(it.exam, it.skill, &it.section) => {}
        _ => e.push("item chỉ dành cho listening/reading (HSK thêm viết khách quan)".into()),
    }
    if it.exam == Exam::Hsk {
        e.extend(crate::zh::validate::item(
            it,
            &mut rep.warnings,
            &mut rep.grouped,
        ));
    }
    if it.exam == Exam::Jlpt {
        e.extend(crate::ja::validate::item(it, &mut rep.warnings));
    } else if it.jlpt_level.is_some() || it.questions.iter().any(|q| q.star_order.is_some()) {
        e.push("jlpt_level/star_order chỉ dùng cho JLPT".into());
    }
    if it.exam == Exam::Topik {
        e.extend(crate::ko::validate::item(it, &mut rep.warnings));
    } else if it.topik_level.is_some() {
        e.push("topik_level chỉ dùng cho TOPIK".into());
    }

    let haystack = squash(
        &it.passages
            .iter()
            .map(|p| p.text.as_str())
            .chain(it.audio_script.iter().map(|l| l.text.as_str()))
            .chain(
                it.questions
                    .iter()
                    .filter(|_| it.section == "part5")
                    .map(|q| q.prompt.as_str()),
            )
            .chain(
                it.questions
                    .iter()
                    .filter(|_| it.options_audio_only)
                    .flat_map(|q| q.options.iter().map(String::as_str)),
            )
            .chain(it.graphic.as_deref())
            .collect::<Vec<_>>()
            .join(" "),
    );
    let mut qids = HashSet::new();
    for q in &it.questions {
        let tag = q.id.to_string();
        if q.id.trim().is_empty() {
            e.push("id câu hỏi rỗng".into());
        }
        if !qids.insert(q.id.clone()) {
            e.push(format!("{tag}: trùng id câu hỏi"));
        }
        let answers = q.answer.all();
        // A key that normalizes to "" (e.g. ".") can never be matched by is_correct.
        if answers.is_empty() || answers.iter().any(|a| normalize_answer(a).is_empty()) {
            e.push(format!("{tag}: answer rỗng"));
            continue;
        }
        match q.kind {
            QType::Mcq | QType::Matching => {
                if q.options.len() > 26 {
                    e.push(format!("{tag}: tối đa 26 options"));
                    continue;
                }
                let labels = q.labels();
                if q.options.len() < 2 {
                    e.push(format!("{tag}: cần >= 2 options"));
                }
                if let Some(l) = &q.option_labels
                    && l.len() != q.options.len()
                {
                    e.push(format!("{tag}: option_labels khác số options"));
                }
                if q.kind == QType::Mcq && !(3..=4).contains(&q.options.len()) {
                    rep.warnings.push(format!(
                        "{}/{tag}: mcq có {} options",
                        it.id,
                        q.options.len()
                    ));
                }
                if !matches!(q.answer, Answer::One(_)) || !labels.iter().any(|l| l == answers[0]) {
                    e.push(format!(
                        "{tag}: answer '{}' không thuộc {:?}",
                        answers.join(","),
                        labels
                    ));
                }
            }
            QType::Tfng | QType::Ynng => {
                let set: &[&str] = if q.kind == QType::Tfng { &TFNG } else { &YNNG };
                // is_correct accepts every listed answer, so extra entries must not slip past.
                if !matches!(q.answer, Answer::One(_)) || !set.contains(&answers[0]) {
                    e.push(format!(
                        "{tag}: answer '{}' phải thuộc {:?}",
                        answers[0], set
                    ));
                }
            }
            QType::Gap => {}
            QType::Judge | QType::Order | QType::Arrange => {
                if it.exam != Exam::Hsk {
                    e.push(format!("{tag}: dạng judge/order/arrange chỉ dùng cho hsk"));
                }
            }
        }
        if q.explanation_vi.trim().is_empty() {
            rep.warnings
                .push(format!("{}/{tag}: thiếu explanation_vi", it.id));
        }
        if !q.skill_tag.is_empty() && !SKILL_TAGS.iter().any(|(t, _)| *t == q.skill_tag) {
            rep.warnings
                .push(format!("{}/{tag}: skill_tag lạ '{}'", it.id, q.skill_tag));
        }
        if !q.evidence.trim().is_empty() && !haystack.contains(&squash(&q.evidence)) {
            rep.warnings
                .push(format!("{}/{tag}: evidence không khớp nguyên văn", it.id));
        }
        if it.section == "part6" {
            let marker = format!("[[{}]]", q.id);
            if !it.passages.iter().any(|p| p.text.contains(&marker)) {
                rep.warnings.push(format!(
                    "{}/{tag}: thiếu marker {marker} trong đoạn văn",
                    it.id
                ));
            }
        }
    }
    e
}

pub fn render_markdown(md: &str) -> String {
    use pulldown_cmark::{Event, Options, Parser, Tag, html};
    let parser =
        Parser::new_ext(md, Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH).map(|event| {
            match event {
                Event::Html(text) | Event::InlineHtml(text) => Event::Text(text),
                Event::Start(Tag::Link {
                    link_type,
                    dest_url,
                    title,
                    id,
                }) => {
                    let safe = dest_url.starts_with("https://")
                        || dest_url.starts_with("http://")
                        || dest_url.starts_with('#');
                    Event::Start(Tag::Link {
                        link_type,
                        dest_url: if safe { dest_url } else { "#".into() },
                        title,
                        id,
                    })
                }
                // Lessons use local text and diagrams; render image labels without loading
                // untrusted remote URLs or active data URIs from imported Markdown.
                Event::Start(Tag::Image { .. }) => Event::Start(Tag::Emphasis),
                Event::End(pulldown_cmark::TagEnd::Image) => {
                    Event::End(pulldown_cmark::TagEnd::Emphasis)
                }
                other => other,
            }
        });
    let mut out = String::new();
    html::push_html(&mut out, parser);
    out
}

/// Spoken lines in the same order as the browser's practiceAudio, including Part 1/2 options.
pub fn practice_audio(item: &Item) -> Vec<AudioLine> {
    let mut lines = item.audio_script.clone();
    if item.options_audio_only {
        let voice = lines
            .first()
            .map(|line| line.voice.clone())
            .unwrap_or_else(|| "en-US".into());
        for question in &item.questions {
            if !question.prompt.is_empty() {
                lines.push(AudioLine {
                    speaker: String::new(),
                    voice: voice.clone(),
                    gender: None,
                    text: question.prompt.clone(),
                    pinyin: None,
                    furigana: None,
                });
            }
            for (label, option) in question.labels().iter().zip(&question.options) {
                lines.push(AudioLine {
                    speaker: String::new(),
                    voice: voice.clone(),
                    gender: None,
                    text: format!("{label}. {option}"),
                    pinyin: None,
                    furigana: None,
                });
            }
        }
    }
    lines
}

/// Item as sent to the learner before answering: no keys, explanations or evidence.
pub fn item_public(it: &Item) -> Value {
    let mut v = serde_json::to_value(it).unwrap_or_default();
    if let Some(h) = &it.hints {
        v["hint_questions"] = serde_json::json!(h.questions.keys().collect::<Vec<_>>());
    }
    // UI shows "chưa được người bản ngữ rà" for AI-authored content.
    v["draft"] = Value::Bool(it.status.as_deref() == Some("draft"));
    if it.image.is_some() {
        v["image_description"] = Value::Null;
    }
    if let Some(qs) = v.get_mut("questions").and_then(Value::as_array_mut) {
        for (q, src) in qs.iter_mut().zip(&it.questions) {
            if let Some(o) = q.as_object_mut() {
                // star_order spells out the key of a ★ question.
                for k in [
                    "answer",
                    "explanation_vi",
                    "evidence",
                    "trap_vi",
                    "star_order",
                ] {
                    o.remove(k);
                }
                o.insert("labels".into(), serde_json::json!(src.labels()));
            }
        }
    }
    v
}

/// Task without sample answers (revealed only after the learner submits).
pub fn task_public(t: &Task) -> Value {
    let mut v = serde_json::to_value(t).unwrap_or_default();
    if let Some(o) = v.as_object_mut() {
        if t.image.is_some() && matches!(t.section.as_str(), "w_picture" | "s_describe_picture") {
            o.remove("data");
        }
        o.insert("has_samples".into(), Value::Bool(!t.samples.is_empty()));
        o.remove("samples");
        o.remove("references");
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(kind: QType, answer: Answer) -> Question {
        Question {
            id: "q1".into(),
            kind,
            prompt: String::new(),
            options: vec!["a".into(), "b".into(), "c".into()],
            option_labels: None,
            answer,
            word_limit: None,
            explanation_vi: String::new(),
            evidence: String::new(),
            skill_tag: String::new(),
            trap_vi: None,
            prompt_pinyin: None,
            options_pinyin: None,
            prompt_furigana: None,
            options_furigana: None,
            star_order: None,
        }
    }

    #[test]
    fn gap_matching_is_lenient_on_case_space_punct() {
        let g = q(
            QType::Gap,
            Answer::Many(vec!["7.30".into(), "seven thirty".into()]),
        );
        assert!(g.is_correct("7.30"));
        assert!(g.is_correct("  Seven   Thirty. "));
        assert!(!g.is_correct("7"));
        assert!(!g.is_correct(""));
    }

    #[test]
    fn gap_matching_accepts_curly_quotes() {
        let g = q(QType::Gap, Answer::One("children's".into()));
        assert!(g.is_correct("Children\u{2019}s"));
        assert!(g.is_correct("\u{201c}children's\u{201d}"));
    }

    #[test]
    fn tfng_rejects_multiple_answers() {
        let mut value = serde_json::from_str::<Value>(include_str!(
            "../../tests/fixtures/library/reading.json"
        ))
        .unwrap();
        value["items"][0]["questions"][0]["type"] = Value::String("tfng".into());
        value["items"][0]["questions"][0]["answer"] = serde_json::json!(["TRUE", "FALSE"]);
        let item: Item = serde_json::from_value(value["items"][0].clone()).unwrap();
        let errors = validate_item(&item, &mut LoadReport::default());
        assert!(errors.iter().any(|e| e.contains("phải thuộc")));
    }

    #[test]
    fn tfng_accepts_abbreviations() {
        let t = q(QType::Tfng, Answer::One("NOT GIVEN".into()));
        assert!(t.is_correct("ng"));
        assert!(t.is_correct("not given"));
        assert!(!t.is_correct("false"));
    }

    #[test]
    fn mcq_labels_default_to_letters() {
        let m = q(QType::Mcq, Answer::One("B".into()));
        assert_eq!(m.labels(), vec!["A", "B", "C"]);
        assert!(m.is_correct("b"));
    }

    #[test]
    fn loader_rejects_missing_directory_and_wrong_collection_type() {
        let dir = std::env::temp_dir().join(format!(
            "ee_schema_{}_{}",
            std::process::id(),
            rand::random::<u64>()
        ));
        let (_, missing) = Library::load(&dir);
        assert_eq!(missing.errors.len(), 1);
        std::fs::create_dir_all(&dir).unwrap();
        let (_, empty) = Library::load(&dir);
        assert_eq!(empty.errors.len(), 1);
        std::fs::write(dir.join("invalid.json"), r#"{"items":[],"words":null}"#).unwrap();
        let (_, report) = Library::load(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(report.errors.len(), 1);
        assert!(report.errors[0].contains("words phải là mảng"));
    }

    #[test]
    fn excessive_options_are_validation_errors_instead_of_panics() {
        let mut value = serde_json::from_str::<Value>(include_str!(
            "../../tests/fixtures/library/reading.json"
        ))
        .unwrap();
        value["items"][0]["questions"][0]["options"] = json_options(300);
        let item: Item = serde_json::from_value(value["items"][0].clone()).unwrap();
        let errors = validate_item(&item, &mut LoadReport::default());
        assert!(errors.iter().any(|e| e.contains("tối đa 26 options")));
    }

    fn json_options(count: usize) -> Value {
        Value::Array((0..count).map(|i| Value::String(i.to_string())).collect())
    }

    #[test]
    fn audio_only_options_are_valid_evidence() {
        let mut value = serde_json::from_str::<Value>(include_str!(
            "../../tests/fixtures/library/reading.json"
        ))
        .unwrap();
        value["items"][0]["skill"] = Value::String("listening".into());
        value["items"][0]["section"] = Value::String("part1".into());
        value["items"][0]["options_audio_only"] = Value::Bool(true);
        value["items"][0]["questions"][0]["evidence"] = Value::String("ready".into());
        let item: Item = serde_json::from_value(value["items"][0].clone()).unwrap();
        let mut report = LoadReport::default();
        assert!(validate_item(&item, &mut report).is_empty());
        assert!(!report.warnings.iter().any(|w| w.contains("evidence")));
    }

    #[test]
    fn optional_audio_metadata_accepts_old_content_and_rejects_paths() {
        let value: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/library/reading.json"))
                .unwrap();
        let mut item: Item = serde_json::from_value(value["items"][0].clone()).unwrap();
        assert!(item.audio_file.is_none());
        item.audio_file = Some("lesson-01_en-US.mp3".into());
        assert!(validate_item(&item, &mut LoadReport::default()).is_empty());
        for invalid in [
            "../lesson.mp3",
            "C:\\lesson.mp3",
            "https://example.com/a.mp3",
            ".hidden.mp3",
            "lesson.wav",
            "",
        ] {
            item.audio_file = Some(invalid.into());
            assert!(
                validate_item(&item, &mut LoadReport::default())
                    .iter()
                    .any(|e| e.contains("audio_file")),
                "{invalid}"
            );
        }
    }

    #[test]
    fn loader_reports_bad_json_and_bad_answer() {
        let dir = std::env::temp_dir().join(format!("ee_test_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("bad.json"), "{ items: [").unwrap();
        std::fs::write(
            dir.join("one.json"),
            r#"{"items":[{"id":"x1","exam":"toeic","skill":"reading","section":"part5","level":2,"title":"t",
               "questions":[{"id":"q1","type":"mcq","prompt":"p","options":["a","b","c","d"],"answer":"E"}]}]}"#,
        )
        .unwrap();
        let (lib, rep) = Library::load(&dir);
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(lib.items.len(), 0);
        assert_eq!(rep.errors.len(), 2, "{:?}", rep.errors);
    }

    fn hsk_item() -> Value {
        serde_json::json!({"id":"zh1","exam":"hsk","skill":"listening","section":"l_judge","hsk_level":1,"level":1,"status":"reviewed","title":"t",
            "audio_script":[{"voice":"zh-CN","text":"我是学生。","pinyin":"Wǒ shì xuésheng."}],
            "questions":[{"id":"q1","type":"judge","prompt":"他是学生。","answer":"对","explanation_vi":"x"}]})
    }

    fn hsk_errors(value: Value) -> (Vec<String>, Vec<String>) {
        let item: Item = serde_json::from_value(value).unwrap();
        let mut report = LoadReport::default();
        let errors = validate_item(&item, &mut report);
        // Grouped entries (draft status) count as warnings here: the summary comes at load end.
        report.warnings.extend(report.grouped.details);
        (errors, report.warnings)
    }

    #[test]
    fn hsk_items_follow_section_format_and_answer_rules() {
        let (errors, warnings) = hsk_errors(hsk_item());
        assert!(
            errors.is_empty() && warnings.is_empty(),
            "{errors:?} {warnings:?}"
        );
        let mut v = hsk_item();
        v["questions"][0]["answer"] = Value::String("TRUE".into());
        assert!(hsk_errors(v).0.iter().any(|e| e.contains("对 hoặc 错")));
        let mut v = hsk_item();
        v["questions"][0]["type"] = Value::String("gap".into());
        assert!(
            hsk_errors(v)
                .0
                .iter()
                .any(|e| e.contains("không hợp với section"))
        );
        let mut v = hsk_item();
        v["hsk_level"] = Value::from(10);
        v["status"] = Value::String("done".into());
        v["audio_script"][0]["voice"] = Value::String("en-US".into());
        let errors = hsk_errors(v).0;
        assert!(errors.iter().any(|e| e.contains("hsk_level")), "{errors:?}");
        assert!(errors.iter().any(|e| e.contains("status")));
        assert!(errors.iter().any(|e| e.contains("voice")));
        let mut v = hsk_item();
        v["status"] = Value::String("draft".into());
        v["level"] = Value::from(4);
        v["audio_script"][0]["text"] = Value::String("我是学生.".into());
        let warnings = hsk_errors(v).1;
        assert_eq!(warnings.len(), 3, "{warnings:?}");
        // Order must be a permutation of the labels; arrange answers must use every piece once.
        let mut v = hsk_item();
        v["skill"] = Value::String("reading".into());
        v["section"] = Value::String("r_order".into());
        v["questions"][0] = serde_json::json!({"id":"q1","type":"order","options":["一","二","三"],"answer":"BCA","explanation_vi":"x"});
        assert!(hsk_errors(v.clone()).0.is_empty());
        v["questions"][0]["answer"] = Value::String("BBA".into());
        assert!(hsk_errors(v).0.iter().any(|e| e.contains("hoán vị")));
        let mut v = hsk_item();
        v["skill"] = Value::String("writing".into());
        v["section"] = Value::String("w_arrange".into());
        v["hsk_level"] = Value::from(4);
        v["level"] = Value::from(3);
        v["audio_script"] = serde_json::json!([]);
        v["questions"][0] = serde_json::json!({"id":"q1","type":"arrange","prompt":"排列：","options":["我","喜欢","茶"],"answer":["我喜欢茶。"],"explanation_vi":"x"});
        assert!(
            hsk_errors(v.clone()).0.is_empty(),
            "{:?}",
            hsk_errors(v.clone()).0
        );
        v["questions"][0]["answer"] = serde_json::json!(["我喜欢茶。", "我喜欢喝茶。"]);
        assert!(hsk_errors(v).0.iter().any(|e| e.contains("mỗi mảnh")));
        // HSK question types stay out of TOEIC/IELTS, and HSK writing tasks cannot be items there.
        let mut v = serde_json::from_str::<Value>(include_str!(
            "../../tests/fixtures/library/reading.json"
        ))
        .unwrap()["items"][0]
            .clone();
        v["questions"][0]["type"] = Value::String("judge".into());
        assert!(
            hsk_errors(v)
                .0
                .iter()
                .any(|e| e.contains("chỉ dùng cho hsk"))
        );
        let mut v = hsk_item();
        v["exam"] = Value::String("toeic".into());
        assert!(
            hsk_errors(v)
                .0
                .iter()
                .any(|e| e.contains("section 'l_judge' không hợp lệ"))
        );
    }

    #[test]
    fn exam_scope_both_means_english_exams_and_judge_accepts_variants() {
        assert!(ExamScope::Both.matches(Exam::Toeic) && ExamScope::Both.matches(Exam::Ielts));
        assert!(!ExamScope::Both.matches(Exam::Hsk) && ExamScope::Hsk.matches(Exam::Hsk));
        assert_eq!(Exam::Hsk.foundation_code(), "foundation_zh");
        let j = q(QType::Judge, Answer::One("错".into()));
        assert!(
            j.is_correct("×") && j.is_correct("sai") && j.is_correct("F") && !j.is_correct("对")
        );
        let o = q(QType::Order, Answer::One("BAC".into()));
        assert!(o.is_correct("b, a, c") && o.is_correct("ＢＡＣ") && !o.is_correct("ABC"));
        assert!(q(QType::Gap, Answer::One("A1".into())).is_correct("Ａ１"));
    }

    #[test]
    fn w_picture_keyword_rule_is_toeic_only_and_hsk_files_live_under_zh() {
        let dir = std::env::temp_dir().join(format!(
            "ee_zh_{}_{}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(dir.join("zh")).unwrap();
        let task = |exam: &str, section: &str| serde_json::json!({"id":format!("{exam}-{section}"),"exam":exam,"skill":"writing","section":section,"level":2,"title":"t","prompt":"p","keywords":["喝茶"],"hsk_level":3,"status":"reviewed"});
        std::fs::write(
            dir.join("en.json"),
            serde_json::json!({"tasks":[task("toeic","w_picture")]}).to_string(),
        )
        .unwrap();
        std::fs::write(
            dir.join("zh/ok.json"),
            serde_json::json!({"tasks":[task("hsk","w_sentence")]}).to_string(),
        )
        .unwrap();
        std::fs::write(dir.join("misplaced.json"), serde_json::json!({"tasks":[{"id":"zh-out","exam":"hsk","skill":"writing","section":"w_short","level":3,"title":"t","prompt":"p","hsk_level":4,"status":"reviewed"}]}).to_string()).unwrap();
        let (lib, report) = Library::load(&dir);
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(report.errors.len(), 1, "{:?}", report.errors);
        assert!(report.errors[0].contains("w_picture cần đúng 2 keywords"));
        assert_eq!(lib.tasks.len(), 2);
        assert_eq!(report.warnings.len(), 1, "{:?}", report.warnings);
        assert!(report.warnings[0].starts_with("misplaced.json"));
    }

    #[test]
    fn topik_files_live_under_ko_and_topik_fields_stay_in_topik() {
        let dir = std::env::temp_dir().join(format!(
            "ee_ko_{}_{}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(dir.join("ko")).unwrap();
        let item = |id: &str, exam: &str| {
            serde_json::json!({"id":id,"exam":exam,"skill":"reading","section":if exam == "topik" {"r1_topic"} else {"part7_single"},"level":1,"topik_level":1,"status":"reviewed","title":"t","passages":[{"text":"가족"}],
            "questions":[{"id":"q1","type":"mcq","prompt":"?","options":["가","나","다","라"],"option_labels":["①","②","③","④"],"answer":"①","explanation_vi":"x"}]})
        };
        let write = |name: &str, v: Value| {
            std::fs::write(
                dir.join(name),
                serde_json::json!({ "items": [v] }).to_string(),
            )
            .unwrap()
        };
        write("ko/ok.json", item("ko-ok", "topik"));
        write("ko-out.json", item("ko-out", "topik"));
        write("en.json", item("en-topik-level", "toeic"));
        let (lib, report) = Library::load(&dir);
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(report.errors.len(), 1, "{:?}", report.errors);
        assert!(report.errors[0].contains("topik_level chỉ dùng cho TOPIK"));
        assert_eq!(lib.items.len(), 2);
        assert_eq!(report.warnings.len(), 1, "{:?}", report.warnings);
        assert!(
            report.warnings[0].starts_with("ko-out.json")
                && report.warnings[0].contains("content/ko/")
        );
        assert_eq!(file_lang("ko/vocab/topik1.json"), "ko");
        assert_eq!(Exam::parse("topik"), Some(Exam::Topik));
        assert_eq!(
            (Exam::Topik.lang(), Exam::Topik.foundation_code()),
            ("ko", "foundation_ko")
        );
        assert_eq!(Exam::codes_for_lang("ko"), vec!["foundation_ko", "topik"]);
        assert!(LANGS.contains(&"ko") && ExamScope::Topik.matches(Exam::Topik));
        assert!(!ExamScope::Both.matches(Exam::Topik));
        let it: Item = serde_json::from_value(item("rt", "topik")).unwrap();
        assert_eq!(serde_json::to_value(&it).unwrap()["exam"], "topik");
        assert_eq!(it.exam_level(), Some(1));
        assert_eq!(crate::content::mastery_tag(&it, "detail"), "detail@k1");
    }

    #[test]
    fn zh_answers_ignore_width_punctuation_and_traditional() {
        let han = q(
            QType::Gap,
            Answer::Many(vec!["生日".into(), "生日快乐".into()]),
        );
        assert!(han.is_correct(" 生 日。"));
        assert!(han.is_correct("生日"));
        assert!(!han.is_correct("生曰"));
        let mut py = q(QType::Gap, Answer::One("chá".into()));
        py.prompt_pinyin = Some("( )".into());
        assert!(py.is_correct("cha2") && py.is_correct("CHÁ") && !py.is_correct("cha"));
        let judge = q(QType::Judge, Answer::One("对".into()));
        assert!(judge.is_correct("√") && judge.is_correct("T") && !judge.is_correct("错"));
        let order = q(QType::Order, Answer::One("BAC".into()));
        assert!(
            order.is_correct("ＢＡＣ") && order.is_correct("b,a,c") && order.is_correct("B A C")
        );
        let arrange = q(QType::Arrange, Answer::One("我喜欢苹果。".into()));
        assert!(arrange.is_correct("我 喜欢 苹果"));
        assert!(!arrange.is_correct("苹果喜欢我"));
        let fb = arrange.zh_feedback("我喜欢香蕉", &|_| vec![]).unwrap();
        assert_eq!(fb["first_mismatch"], 3);
    }

    #[test]
    fn hsk_mastery_tags_are_per_level_band() {
        let mut it: Item = serde_json::from_value(serde_json::json!({"id":"a","exam":"hsk","skill":"reading","section":"r_gap","level":1,"title":"t","hsk_level":2,"questions":[]})).unwrap();
        assert_eq!(mastery_tag(&it, "detail"), "detail@h2");
        it.hsk_level = Some(9);
        assert_eq!(mastery_tag(&it, "detail"), "detail@h7");
        it.exam = Exam::Toeic;
        assert_eq!(mastery_tag(&it, "detail"), "detail");
    }

    #[test]
    fn jlpt_exam_codes_scope_and_mastery() {
        assert_eq!(Exam::parse("jlpt"), Some(Exam::Jlpt));
        assert_eq!(
            (Exam::Jlpt.lang(), Exam::Jlpt.foundation_code()),
            ("ja", "foundation_ja")
        );
        assert_eq!(Exam::codes_for_lang("ja"), vec!["foundation_ja", "jlpt"]);
        assert_eq!(Exam::codes_for_lang("zh"), vec!["foundation_zh", "hsk"]);
        assert!(LANGS.contains(&"ja") && Exam::ALL.contains(&Exam::Jlpt));
        assert!(ExamScope::Jlpt.matches(Exam::Jlpt) && !ExamScope::Both.matches(Exam::Jlpt));
        assert!(!ExamScope::Jlpt.matches(Exam::Hsk));
        let mut it: Item = serde_json::from_value(serde_json::json!({"id":"j","exam":"jlpt","skill":"reading","section":"v_yomi","level":1,"title":"t","questions":[],"jlpt_level":5})).unwrap();
        assert_eq!(mastery_tag(&it, "detail"), "detail@n5");
        assert_eq!(it.exam_level(), Some(5));
        it.exam = Exam::Toeic;
        assert_eq!(mastery_tag(&it, "detail"), "detail");
    }

    #[test]
    fn ja_content_loads_and_validator_flags_bad_entries() {
        use serde_json::json;
        let dir = std::env::temp_dir().join(format!(
            "ee_ja_{}_{}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(dir.join("ja")).unwrap();
        let mcq = |extra: Value| {
            let mut q = json!({"id":"q1","type":"mcq","prompt":"これは　なんですか。","options":["a","b","c","d"],"option_labels":["1","2","3","4"],"answer":"1","explanation_vi":"x"});
            for (k, v) in extra.as_object().unwrap() {
                q[k] = v.clone();
            }
            q
        };
        let item = |id: &str, section: &str, q: Value| json!({"id":id,"exam":"jlpt","skill":"reading","section":section,"jlpt_level":5,"level":1,"status":"reviewed","title":"t","questions":[q]});
        let items = json!({"items":[
            item("ok", "v_yomi", mcq(json!({}))),
            item("bad-labels", "v_yomi", mcq(json!({"option_labels":["A","B","C","D"]}))),
            item("bad-ruby", "v_yomi", mcq(json!({"prompt":"本です。","prompt_furigana":"{本|hon}です。"}))),
            item("bad-star", "g_kumitate", mcq(json!({"prompt":"＿＿ ＿＿ ＿★＿ ＿＿","star_order":"2413","answer":"2"}))),
            item("bad-section", "part5", mcq(json!({}))),
        ]});
        std::fs::write(dir.join("ja/items.json"), items.to_string()).unwrap();
        let course = json!({
            "courses":[{"id":"c","slug":"c","title":"C","goal":"g","description":"d","order":1,"lang":"ja"}],
            "course_lessons":[{"id":"l","course_id":"c","title":"L","subtitle":"","emoji":"","image_url":null,"order":1}],
            "course_words":[
                {"id":"ja:食べる:たべる","lesson_id":"l","term":"食べる","meaning_vi":"ăn","image_url":null,"ja":{"kana":"たべる","hanviet":"thực","jlpt":5,"pos":["v1"],"status":"draft","examples":[{"ja":"パンを食べます。","furigana":"パンを{食|た}べます。","vi":"Ăn bánh mì."}]}},
                {"id":"ja:水:みず","lesson_id":"l","term":"水","meaning_vi":"nước","image_url":null,"ja":{"kana":"みず","hanviet":"thủy","jlpt":5,"pos":["n"],"status":"reviewed","examples":[{"ja":"水を飲みます。","furigana":"{水|すい}を{飲|の}みます。","vi":"Uống nước."}]}},
                {"id":"ja:x:エックス","lesson_id":"l","term":"x","meaning_vi":"x","image_url":null,"ja":{"kana":"エックス","jlpt":0,"pos":["zz"],"status":"draft"}},
                {"id":"jak:食","lesson_id":"l","term":"食","meaning_vi":"thực — ăn","image_url":null,"ja":{"kind":"kanji","jlpt":5}}
            ],
            "ja_kanji":[
                {"char":"食","jlpt":5,"strokes":9,"radical":184,"on":["ショク"],"kun":["た.べる"],"hanviet":"thực","meaning_vi":"ăn","status":"reviewed"},
                {"char":"水","jlpt":5,"strokes":4,"radical":85,"on":["すい"],"kun":["みず"],"status":"reviewed"}
            ]
        });
        std::fs::write(dir.join("ja/course.json"), course.to_string()).unwrap();
        // A JLPT item outside content/ja/ loads but is reported as misplaced.
        std::fs::write(
            dir.join("misplaced.json"),
            json!({"items":[item("out", "v_yomi", mcq(json!({})))]}).to_string(),
        )
        .unwrap();
        let (lib, report) = Library::load(&dir);
        std::fs::remove_dir_all(&dir).ok();
        let has = |needle: &str| report.errors.iter().any(|e| e.contains(needle));
        assert!(
            has("bad-labels: q1: option_labels phải là 1–4"),
            "{:?}",
            report.errors
        );
        assert!(has("bad-ruby: q1.prompt: furigana phần đọc"));
        assert!(has("bad-star: q1: answer phải là mảnh nằm ở ★"));
        assert!(has("bad-section: section 'part5' không hợp lệ"));
        assert!(has("ja:x:エックス: từ JLPT cần id"));
        assert!(has("kanji '水'"));
        assert_eq!(report.errors.len(), 7, "{:?}", report.errors);
        // Draft words are counted by `validate`, not warned; a wrong example reading warns.
        assert_eq!(
            report.warnings,
            vec![
                "misplaced.json: nội dung tiếng Nhật phải nằm trong content/ja/ và ngược lại"
                    .to_string(),
                "ja:水:みず: cách đọc trong ví dụ lệch ja.kana".to_string(),
            ]
        );
        assert!(lib.item("ok").is_some() && lib.item("out").is_some());
        assert_eq!(lib.ja_kanji.len(), 2);
        assert_eq!(
            lib.course_word_lang(lib.course_word("jak:食").unwrap()),
            "ja"
        );
    }
}
