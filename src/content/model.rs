use serde::{Deserialize, Serialize};

pub use super::provenance::SrcMap;
use serde_json::{Value, json};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Exam {
    Toeic,
    Ielts,
    Hsk,
    Jlpt,
    Topik,
}

impl Exam {
    pub const ALL: [Exam; 5] = [Exam::Toeic, Exam::Ielts, Exam::Hsk, Exam::Jlpt, Exam::Topik];
    /// Every `exam` code stored for a language, foundation pseudo-exams included.
    pub fn codes_for_lang(lang: &str) -> Vec<&'static str> {
        let mut codes: Vec<&'static str> = Exam::ALL
            .into_iter()
            .filter(|e| e.lang() == lang)
            .flat_map(|e| [e.as_str(), e.foundation_code()])
            .collect();
        codes.sort_unstable();
        codes.dedup();
        codes
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Exam::Toeic => "toeic",
            Exam::Ielts => "ielts",
            Exam::Hsk => "hsk",
            Exam::Jlpt => "jlpt",
            Exam::Topik => "topik",
        }
    }
    pub fn parse(s: &str) -> Option<Exam> {
        match s {
            "toeic" => Some(Exam::Toeic),
            "ielts" => Some(Exam::Ielts),
            "hsk" => Some(Exam::Hsk),
            "jlpt" => Some(Exam::Jlpt),
            "topik" => Some(Exam::Topik),
            _ => None,
        }
    }
    /// The exam decides the language, so tables that already store `exam` need no `lang` column.
    pub fn lang(self) -> &'static str {
        match self {
            Exam::Toeic | Exam::Ielts => "en",
            Exam::Hsk => "zh",
            Exam::Jlpt => "ja",
            Exam::Topik => "ko",
        }
    }
    /// Pseudo-exam stored for shared topic practice. One per language, otherwise the
    /// error log of one language would surface items of the other.
    pub fn foundation_code(self) -> &'static str {
        match self {
            Exam::Toeic | Exam::Ielts => "foundation",
            Exam::Hsk => "foundation_zh",
            Exam::Jlpt => "foundation_ja",
            Exam::Topik => "foundation_ko",
        }
    }
    /// Content level for level-scaled exams (HSK level, JLPT N, TOPIK 급); None for TOEIC/IELTS.
    pub fn level_of(
        self,
        hsk_level: Option<u8>,
        jlpt_level: Option<u8>,
        topik_level: Option<u8>,
    ) -> Option<u8> {
        match self {
            Exam::Hsk => hsk_level,
            Exam::Jlpt => jlpt_level,
            Exam::Topik => topik_level,
            Exam::Toeic | Exam::Ielts => None,
        }
    }
}

pub const LANGS: [&str; 4] = ["en", "zh", "ja", "ko"];

/// Vocab and lessons may apply to several exams. `Both` means TOEIC + IELTS only.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ExamScope {
    Toeic,
    Ielts,
    Both,
    Hsk,
    Jlpt,
    Topik,
}

impl ExamScope {
    pub fn matches(self, exam: Exam) -> bool {
        matches!(
            (self, exam),
            (ExamScope::Both, Exam::Toeic | Exam::Ielts)
                | (ExamScope::Toeic, Exam::Toeic)
                | (ExamScope::Ielts, Exam::Ielts)
                | (ExamScope::Hsk, Exam::Hsk)
                | (ExamScope::Jlpt, Exam::Jlpt)
                | (ExamScope::Topik, Exam::Topik)
        )
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Skill {
    Listening,
    Reading,
    Writing,
    Speaking,
    General,
}

impl Skill {
    pub fn as_str(self) -> &'static str {
        match self {
            Skill::Listening => "listening",
            Skill::Reading => "reading",
            Skill::Writing => "writing",
            Skill::Speaking => "speaking",
            Skill::General => "general",
        }
    }
    pub fn parse(s: &str) -> Option<Skill> {
        match s {
            "listening" => Some(Skill::Listening),
            "reading" => Some(Skill::Reading),
            "writing" => Some(Skill::Writing),
            "speaking" => Some(Skill::Speaking),
            "general" => Some(Skill::General),
            _ => None,
        }
    }
}

// ---------------------------------------------------------------- listening / reading

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Item {
    /// Shared language practice; excluded from exam selection and score estimates.
    #[serde(default)]
    pub foundation: bool,
    pub id: String,
    pub exam: Exam,
    pub skill: Skill,
    pub section: String,
    #[serde(default)]
    pub test_id: Option<String>,
    pub level: u8,
    pub title: String,
    #[serde(default)]
    pub topic: String,
    #[serde(default)]
    pub context: Option<String>,
    #[serde(default)]
    pub image_description: Option<String>,
    #[serde(default)]
    pub image: Option<String>,
    /// Original images belonging to a collected paper.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub source_images: Vec<String>,
    #[serde(default)]
    pub graphic: Option<String>,
    #[serde(default)]
    pub audio_script: Vec<AudioLine>,
    /// Optional future recording metadata; playback currently uses TTS.
    #[serde(default)]
    pub audio_file: Option<String>,
    /// All listening groups of this collected paper share one continuous recording.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_full_listening_sec: Option<u32>,
    /// Question IDs graded as an unordered group. Each valid choice earns credit at most once.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unordered_answers: Vec<Vec<String>>,
    #[serde(default)]
    pub options_audio_only: bool,
    #[serde(default)]
    pub passages: Vec<Passage>,
    pub questions: Vec<Question>,
    #[serde(default)]
    pub vocab: Vec<VocabHint>,
    /// HSK level 1..9 (7..9 share one paper); `level` stays the Elo difficulty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hsk_level: Option<u8>,
    /// `draft` | `reviewed`, required for HSK content.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// HSK only: printed part number (1..4 within the skill) this item must fill in a full
    /// mock. Needed only where two parts share section and question type (HSK1 Nghe 2/4);
    /// elsewhere `zh::blueprint` tells parts apart by section and question type.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paper_part: Option<u8>,
    /// JLPT N level 1..5 (N5 = 5 is the easiest); compare difficulty through `ja::rank`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jlpt_level: Option<u8>,
    /// TOPIK 급 1..6: paper I takes 1–2, paper II 3–6 (estimated difficulty of the question).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub topik_level: Option<u8>,
    /// Field → source code for `passage`, `transcript`, `questions` (LEVELS_PLAN.md §4.6).
    #[serde(default, skip_serializing_if = "SrcMap::is_empty")]
    pub src: SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
    /// Hint ladder (usually from content/hints/). Never serialised: a learner gets one level
    /// at a time through `/api/hints/reveal`.
    #[serde(default, skip_serializing)]
    pub hints: Option<Hints>,
}

impl Item {
    pub fn collected_ielts(&self) -> bool {
        self.exam == Exam::Ielts
            && self
                .test_id
                .as_deref()
                .is_some_and(|id| id.starts_with("collected-"))
    }

    pub fn collected_toeic(&self) -> bool {
        self.exam == Exam::Toeic
            && self
                .test_id
                .as_deref()
                .is_some_and(|id| id.starts_with("collected-"))
    }

    /// HSK level, JLPT N or TOPIK 급, whichever the item's exam uses.
    pub fn exam_level(&self) -> Option<u8> {
        self.exam
            .level_of(self.hsk_level, self.jlpt_level, self.topik_level)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hints {
    pub src: String,
    pub status: String,
    /// Question id → level 1 (where to look) and level 2 (one distractor ruled out). Level 3
    /// is the question's own explanation, shown after answering.
    pub questions: std::collections::BTreeMap<String, [String; 2]>,
}

/// One entry of a `hints` file, attached to its item after loading.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HintEntry {
    pub item: String,
    pub src: String,
    pub status: String,
    pub questions: std::collections::BTreeMap<String, [String; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AudioLine {
    #[serde(default)]
    pub speaker: String,
    #[serde(default = "default_voice")]
    pub voice: String,
    #[serde(default)]
    pub gender: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinyin: Option<String>,
    /// Ruby markup `{漢字|かん|じ}`; `text` stays plain for TTS, counting and search.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub furigana: Option<String>,
}

fn default_voice() -> String {
    "en-US".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Passage {
    #[serde(default)]
    pub label: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinyin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub furigana: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VocabHint {
    pub word: String,
    pub meaning_vi: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum QType {
    Mcq,
    Tfng,
    Ynng,
    Gap,
    Matching,
    /// HSK true/false, answer 对 or 错.
    Judge,
    /// HSK sentence ordering, answer like "BAC".
    Order,
    /// HSK word arrangement; `options` are the pieces, `answer` lists every accepted sentence.
    Arrange,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Answer {
    One(String),
    Many(Vec<String>),
}

impl Answer {
    pub fn all(&self) -> Vec<&str> {
        match self {
            Answer::One(s) => vec![s.as_str()],
            Answer::Many(v) => v.iter().map(String::as_str).collect(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Question {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: QType,
    #[serde(default)]
    pub prompt: String,
    #[serde(default)]
    pub options: Vec<String>,
    #[serde(default)]
    pub option_labels: Option<Vec<String>>,
    pub answer: Answer,
    #[serde(default)]
    pub word_limit: Option<String>,
    #[serde(default)]
    pub explanation_vi: String,
    #[serde(default)]
    pub evidence: String,
    #[serde(default)]
    pub skill_tag: String,
    #[serde(default)]
    pub trap_vi: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_pinyin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options_pinyin: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_furigana: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options_furigana: Option<Vec<String>>,
    /// JLPT 文の組み立て: full correct order of the four pieces, e.g. "2413".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub star_order: Option<String>,
}

pub const JUDGE: [&str; 2] = ["对", "错"];

pub const TFNG: [&str; 3] = ["TRUE", "FALSE", "NOT GIVEN"];
pub const YNNG: [&str; 3] = ["YES", "NO", "NOT GIVEN"];

impl Question {
    /// Labels shown to the learner for each option (A, B, C… unless overridden).
    pub fn labels(&self) -> Vec<String> {
        match self.kind {
            QType::Tfng => TFNG.iter().map(|s| s.to_string()).collect(),
            QType::Ynng => YNNG.iter().map(|s| s.to_string()).collect(),
            QType::Judge => JUDGE.iter().map(|s| s.to_string()).collect(),
            QType::Gap | QType::Arrange => vec![],
            QType::Mcq | QType::Matching | QType::Order => match &self.option_labels {
                Some(l) => l.clone(),
                None => (0..self.options.len())
                    .map(|i| ((b'A' + i as u8) as char).to_string())
                    .collect(),
            },
        }
    }

    pub fn is_correct(&self, response: &str) -> bool {
        let r = normalize_answer(response);
        if r.is_empty() {
            return false;
        }
        match self.kind {
            QType::Tfng | QType::Ynng => {
                let r = match r.as_str() {
                    "t" => "true",
                    "f" => "false",
                    "y" => "yes",
                    "n" => "no",
                    "ng" => "not given",
                    other => other,
                };
                self.answer.all().iter().any(|a| normalize_answer(a) == r)
            }
            QType::Judge => {
                let r = match r.as_str() {
                    "对" | "√" | "✓" | "t" | "true" | "đúng" | "dung" => "对",
                    "错" | "×" | "✗" | "f" | "false" | "sai" => "错",
                    other => other,
                };
                self.answer.all().iter().any(|a| normalize_answer(a) == r)
            }
            // Order keys are letters and arrange keys whole sentences: spacing or
            // punctuation typed between the pieces must not decide correctness.
            QType::Order | QType::Arrange => {
                let squeeze = |s: &str| {
                    normalize_answer(s)
                        .chars()
                        .filter(|c| c.is_alphanumeric())
                        .collect::<String>()
                };
                let r = squeeze(&r);
                self.answer.all().iter().any(|a| squeeze(a) == r)
            }
            // Chinese keys compare after normalize_zh (width, punctuation, traditional forms);
            // pinyin keys go through grade_pinyin so tone marks, digits and ü/v all count.
            QType::Gap if self.has_han_key() => {
                let n = crate::zh::text::normalize_zh(response);
                !n.is_empty()
                    && self
                        .answer
                        .all()
                        .iter()
                        .any(|a| crate::zh::text::normalize_zh(a) == n)
            }
            QType::Gap if self.prompt_pinyin.is_some() => self.answer.all().iter().any(|a| {
                normalize_answer(a) == r
                    || crate::zh::pinyin::grade_pinyin(response, a, None)
                        == crate::zh::pinyin::PinyinGrade::Correct
            }),
            _ => self.answer.all().iter().any(|a| normalize_answer(a) == r),
        }
    }

    fn has_han_key(&self) -> bool {
        self.answer
            .all()
            .iter()
            .any(|a| crate::zh::text::has_han(a))
    }

    /// Error detail for a wrong Chinese gap/arrange/pinyin answer; None for other questions.
    pub fn zh_feedback(
        &self,
        response: &str,
        readings: &dyn Fn(char) -> Vec<String>,
    ) -> Option<Value> {
        use crate::zh::{pinyin::PinyinGrade, text};
        if response.trim().is_empty() {
            return None;
        }
        if matches!(self.kind, QType::Gap | QType::Arrange) && self.has_han_key() {
            let got = text::normalize_zh(response);
            let (best, accuracy) = self
                .answer
                .all()
                .iter()
                .map(|a| {
                    let d = text::diff_chars(&text::normalize_zh(a), &got, readings);
                    let acc = text::char_accuracy(&d);
                    (d, acc)
                })
                .max_by(|x, y| x.1.total_cmp(&y.1))?;
            let first = best
                .iter()
                .position(|d| !matches!(d, text::CharDiff::Same(_)));
            return Some(
                json!({"kind":"chars","accuracy":accuracy,"first_mismatch":first,
                "diff":crate::zh::lookup::diff_rows(&best)}),
            );
        }
        if self.kind == QType::Gap && self.prompt_pinyin.is_some() {
            let grade = self
                .answer
                .all()
                .iter()
                .map(|a| crate::zh::pinyin::grade_pinyin(response, a, None))
                .min_by_key(|g| match g {
                    PinyinGrade::Correct => 0,
                    PinyinGrade::ToneOnly { .. } => 1,
                    PinyinGrade::Wrong => 2,
                })?;
            return Some(match grade {
                PinyinGrade::Correct => json!({"kind":"pinyin","grade":"ok"}),
                PinyinGrade::ToneOnly { positions, missing } => {
                    json!({"kind":"pinyin","grade":"wrong_tone","positions":positions,"missing_tone":missing})
                }
                PinyinGrade::Wrong => json!({"kind":"pinyin","grade":"wrong"}),
            });
        }
        None
    }

    /// Text and pinyin of a lettered answer (mcq/matching), so feedback can show them without
    /// the client re-deriving the option.
    pub fn answer_option(&self) -> Option<(String, Option<String>)> {
        if !matches!(self.kind, QType::Mcq | QType::Matching) {
            return None;
        }
        let labels = self.labels();
        let key = normalize_answer(self.answer.all().first()?);
        let i = labels.iter().position(|l| normalize_answer(l) == key)?;
        Some((
            self.options.get(i)?.clone(),
            self.options_pinyin.as_ref().and_then(|p| p.get(i).cloned()),
        ))
    }

    /// Human readable correct answer, e.g. "B" or "14 / fourteen".
    pub fn answer_display(&self) -> String {
        self.answer.all().join(" / ")
    }
}

/// Mastery key for an item's skill tag. HSK keeps one Elo per level band (7–9 share a paper),
/// so ability earned at HSK 1 never drives HSK 3 selection.
/// JLPT likewise keeps one per N level. TOPIK keeps one per paper (I: 1–2, II: 3–6).
pub fn mastery_tag(item: &Item, tag: &str) -> String {
    match (item.exam, item.hsk_level, item.jlpt_level, item.topik_level) {
        (Exam::Hsk, Some(l), _, _) => format!("{tag}@h{}", l.min(7)),
        (Exam::Jlpt, _, Some(n), _) => format!("{tag}@n{n}"),
        (Exam::Topik, _, _, Some(l)) => format!("{tag}@k{}", if l <= 2 { 1 } else { 2 }),
        _ => tag.to_string(),
    }
}

/// Case-insensitive, whitespace-collapsed, outer punctuation stripped.
pub fn normalize_answer(s: &str) -> String {
    // Chinese IMEs often stay in full-width mode (Ａ, ，); keys are authored half-width.
    let s = crate::zh::text::fold_fullwidth(s);
    // Phone/OS keyboards often type curly quotes; keys are authored with ASCII ones.
    let collapsed = s
        .replace(['\u{2018}', '\u{2019}'], "'")
        .replace(['\u{201c}', '\u{201d}'], "\"")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    collapsed
        .trim_matches(|c: char| matches!(c, '.' | ',' | ';' | '!' | '?' | '"' | '\'' | '(' | ')'))
        .to_string()
}

// ---------------------------------------------------------------- writing / speaking

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Task {
    #[serde(default)]
    pub foundation: bool,
    #[serde(default)]
    pub image: Option<String>,
    pub id: String,
    pub exam: Exam,
    pub skill: Skill,
    pub section: String,
    pub level: u8,
    pub title: String,
    #[serde(default)]
    pub topic: String,
    pub prompt: String,
    #[serde(default)]
    pub data: Option<String>,
    #[serde(default)]
    pub keywords: Option<Vec<String>>,
    #[serde(default)]
    pub questions: Option<Vec<String>>,
    #[serde(default)]
    pub prep_seconds: Option<u32>,
    #[serde(default)]
    pub response_seconds: Option<u32>,
    #[serde(default)]
    pub time_minutes: Option<u32>,
    #[serde(default)]
    pub min_words: Option<u32>,
    #[serde(default)]
    pub tips_vi: String,
    #[serde(default)]
    pub outline_vi: Option<String>,
    #[serde(default)]
    pub useful_language: Vec<String>,
    #[serde(default)]
    pub samples: Vec<Sample>,
    #[serde(default)]
    pub related: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hsk_level: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_pinyin: Option<String>,
    /// Minimum Chinese characters, the HSK counterpart of `min_words`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_chars: Option<u32>,
    /// Vietnamese text to translate into Chinese.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_text: Option<String>,
    /// Reference translations, revealed only after submitting like samples.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub references: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub required_terms: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jlpt_level: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_furigana: Option<String>,
    /// TOPIK 급 1..6, required for TOPIK tasks and forbidden elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub topik_level: Option<u8>,
    /// Upper bound in 원고지 characters (TOPIK 53: 300, 54: 700).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_chars: Option<u32>,
    #[serde(default, skip_serializing_if = "SrcMap::is_empty")]
    pub src: SrcMap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sample {
    pub score: String,
    pub text: String,
    #[serde(default)]
    pub comment_vi: String,
}

// ---------------------------------------------------------------- vocab / lessons

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Word {
    pub word: String,
    #[serde(default)]
    pub ipa: String,
    #[serde(default)]
    pub pos: String,
    pub meaning_vi: String,
    #[serde(default)]
    pub example: String,
    #[serde(default)]
    pub example_vi: String,
    #[serde(default)]
    pub collocations: Vec<String>,
    pub exam: ExamScope,
    pub level: u8,
    #[serde(default)]
    pub topic: String,
    #[serde(default)]
    pub note_vi: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LessonAudioClip {
    pub text: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Lesson {
    pub id: String,
    pub exam: ExamScope,
    pub skill: Skill,
    #[serde(default)]
    pub section: Option<String>,
    pub title: String,
    #[serde(default = "one")]
    pub level_min: u8,
    #[serde(default)]
    pub order: i32,
    pub body_md: String,
    /// Existing spoken lesson clips imported for private use; never generated on playback.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audio_clips: Vec<LessonAudioClip>,
    /// Rendered at load time.
    #[serde(skip_deserializing, default)]
    pub body_html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resource {
    pub id: String,
    pub title: String,
    pub provider: String,
    pub url: String,
    pub exam: ExamScope,
    pub skill: Skill,
    pub kind: String,
    pub access: String,
    pub license_note_vi: String,
    pub description_vi: String,
    pub verified_at: Option<String>,
    #[serde(default)]
    pub check_note_vi: String,
    /// Exam levels the resource suits (HSK level, JLPT N, TOPIK 급); empty = every level.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub levels: Vec<u8>,
}

fn one() -> u8 {
    1
}

// ---------------------------------------------------------------- section metadata

pub struct SectionInfo {
    pub exam: Exam,
    pub skill: Skill,
    pub code: &'static str,
    pub name_vi: &'static str,
}

const fn s(exam: Exam, skill: Skill, code: &'static str, name_vi: &'static str) -> SectionInfo {
    SectionInfo {
        exam,
        skill,
        code,
        name_vi,
    }
}

pub const SECTIONS: &[SectionInfo] = &[
    s(
        Exam::Toeic,
        Skill::Listening,
        "part1",
        "Part 1 – Mô tả tranh",
    ),
    s(Exam::Toeic, Skill::Listening, "part2", "Part 2 – Hỏi – Đáp"),
    s(Exam::Toeic, Skill::Listening, "part3", "Part 3 – Hội thoại"),
    s(
        Exam::Toeic,
        Skill::Listening,
        "part4",
        "Part 4 – Bài nói ngắn",
    ),
    s(
        Exam::Toeic,
        Skill::Reading,
        "part5",
        "Part 5 – Hoàn thành câu",
    ),
    s(
        Exam::Toeic,
        Skill::Reading,
        "part6",
        "Part 6 – Hoàn thành đoạn văn",
    ),
    s(
        Exam::Toeic,
        Skill::Reading,
        "part7_single",
        "Part 7 – Đoạn đơn",
    ),
    s(
        Exam::Toeic,
        Skill::Reading,
        "part7_multi",
        "Part 7 – Đoạn kép/ba",
    ),
    s(
        Exam::Toeic,
        Skill::Writing,
        "w_picture",
        "Q1–5 – Viết câu theo tranh",
    ),
    s(
        Exam::Toeic,
        Skill::Writing,
        "w_email",
        "Q6–7 – Trả lời e-mail",
    ),
    s(
        Exam::Toeic,
        Skill::Writing,
        "w_opinion",
        "Q8 – Bài luận nêu quan điểm",
    ),
    s(
        Exam::Toeic,
        Skill::Speaking,
        "s_read_aloud",
        "Q1–2 – Đọc to đoạn văn",
    ),
    s(
        Exam::Toeic,
        Skill::Speaking,
        "s_describe_picture",
        "Q3–4 – Mô tả tranh",
    ),
    s(
        Exam::Toeic,
        Skill::Speaking,
        "s_respond_questions",
        "Q5–7 – Trả lời câu hỏi",
    ),
    s(
        Exam::Toeic,
        Skill::Speaking,
        "s_respond_info",
        "Q8–10 – Trả lời dựa trên thông tin",
    ),
    s(
        Exam::Toeic,
        Skill::Speaking,
        "s_opinion",
        "Q11 – Nêu quan điểm",
    ),
    s(
        Exam::Ielts,
        Skill::Listening,
        "section1",
        "Section 1 – Hội thoại đời sống",
    ),
    s(
        Exam::Ielts,
        Skill::Listening,
        "section2",
        "Section 2 – Độc thoại đời sống",
    ),
    s(
        Exam::Ielts,
        Skill::Listening,
        "section3",
        "Section 3 – Thảo luận học thuật",
    ),
    s(
        Exam::Ielts,
        Skill::Listening,
        "section4",
        "Section 4 – Bài giảng học thuật",
    ),
    s(Exam::Ielts, Skill::Reading, "passage1", "Passage 1"),
    s(Exam::Ielts, Skill::Reading, "passage2", "Passage 2"),
    s(Exam::Ielts, Skill::Reading, "passage3", "Passage 3"),
    s(
        Exam::Ielts,
        Skill::Writing,
        "task1_academic",
        "Task 1 – Mô tả biểu đồ",
    ),
    s(Exam::Ielts, Skill::Writing, "task2", "Task 2 – Bài luận"),
    s(
        Exam::Ielts,
        Skill::Speaking,
        "part1",
        "Part 1 – Giới thiệu & chủ đề quen thuộc",
    ),
    s(
        Exam::Ielts,
        Skill::Speaking,
        "part2",
        "Part 2 – Cue card (nói 2 phút)",
    ),
    s(
        Exam::Ielts,
        Skill::Speaking,
        "part3",
        "Part 3 – Thảo luận mở rộng",
    ),
    // HSK sections are question formats, not levels: the level lives in `hsk_level`
    // and the paper layout per level in zh::blueprint. Codes never reuse TOEIC/IELTS ones.
    s(Exam::Hsk, Skill::Listening, "l_judge", "Nghe – Đúng/sai"),
    s(
        Exam::Hsk,
        Skill::Listening,
        "l_picture",
        "Nghe – Chọn tranh",
    ),
    s(
        Exam::Hsk,
        Skill::Listening,
        "l_dialog",
        "Nghe – Hội thoại ngắn",
    ),
    s(
        Exam::Hsk,
        Skill::Listening,
        "l_long",
        "Nghe – Hội thoại/bài nói dài",
    ),
    s(
        Exam::Hsk,
        Skill::Listening,
        "l_entry",
        "Nghe – Điền/trả lời ngắn",
    ),
    s(
        Exam::Hsk,
        Skill::Reading,
        "r_picture",
        "Đọc – Câu với tranh",
    ),
    s(Exam::Hsk, Skill::Reading, "r_match", "Đọc – Ghép câu"),
    s(
        Exam::Hsk,
        Skill::Reading,
        "r_gap",
        "Đọc – Chọn từ điền trống",
    ),
    s(
        Exam::Hsk,
        Skill::Reading,
        "r_sentence",
        "Đọc – Chọn câu điền vào đoạn",
    ),
    s(
        Exam::Hsk,
        Skill::Reading,
        "r_order",
        "Đọc – Sắp xếp câu/đoạn",
    ),
    s(Exam::Hsk, Skill::Reading, "r_passage", "Đọc – Đọc hiểu"),
    s(Exam::Hsk, Skill::Reading, "r_short", "Đọc – Trả lời ngắn"),
    s(
        Exam::Hsk,
        Skill::Writing,
        "w_component",
        "Viết – Chọn bộ phận chữ",
    ),
    s(
        Exam::Hsk,
        Skill::Writing,
        "w_pinyin",
        "Viết – Nhìn pinyin viết chữ",
    ),
    s(
        Exam::Hsk,
        Skill::Writing,
        "w_arrange",
        "Viết – Xếp từ thành câu",
    ),
    s(
        Exam::Hsk,
        Skill::Writing,
        "w_sentence",
        "Viết – Đặt câu theo tranh",
    ),
    s(Exam::Hsk, Skill::Writing, "w_short", "Viết – Đoạn ngắn"),
    s(
        Exam::Hsk,
        Skill::Writing,
        "w_pic_story",
        "Viết – Đoạn văn theo tranh",
    ),
    s(Exam::Hsk, Skill::Writing, "w_essay", "Viết – Bài luận"),
    s(
        Exam::Hsk,
        Skill::Writing,
        "w_practical",
        "Viết – Văn bản ứng dụng",
    ),
    s(Exam::Hsk, Skill::Writing, "w_chart", "Viết – Mô tả biểu đồ"),
    s(
        Exam::Hsk,
        Skill::Writing,
        "w_topic",
        "Viết – Bài viết chủ đề",
    ),
    s(
        Exam::Hsk,
        Skill::Writing,
        "t_written",
        "Dịch viết Việt→Trung",
    ),
    s(
        Exam::Hsk,
        Skill::Speaking,
        "s_repeat",
        "Nói – Nghe nhắc lại",
    ),
    s(
        Exam::Hsk,
        Skill::Speaking,
        "s_picture",
        "Nói – Miêu tả tranh",
    ),
    s(
        Exam::Hsk,
        Skill::Speaking,
        "s_answer",
        "Nói – Trả lời câu hỏi",
    ),
    s(
        Exam::Hsk,
        Skill::Speaking,
        "s_retell",
        "Nói – Nghe rồi kể lại",
    ),
    s(
        Exam::Hsk,
        Skill::Speaking,
        "s_explain",
        "Nói – Trình bày tình huống",
    ),
    s(
        Exam::Hsk,
        Skill::Speaking,
        "s_respond",
        "Nói – Nghe rồi trả lời",
    ),
    s(Exam::Hsk, Skill::Speaking, "s_view", "Nói – Nêu quan điểm"),
    s(Exam::Hsk, Skill::Speaking, "t_oral", "Dịch nói Việt→Trung"),
    // JLPT sections are question formats too (the N level lives in `jlpt_level`). 言語知識 uses
    // skill reading with v_/g_ codes, so the Skill enum and every report stay unchanged.
    s(
        Exam::Jlpt,
        Skill::Reading,
        "v_yomi",
        "文字・語彙 – 漢字読み",
    ),
    s(Exam::Jlpt, Skill::Reading, "v_hyoki", "文字・語彙 – 表記"),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "v_gokeisei",
        "文字・語彙 – 語形成",
    ),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "v_bunmyaku",
        "文字・語彙 – 文脈規定",
    ),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "v_iikae",
        "文字・語彙 – 言い換え類義",
    ),
    s(Exam::Jlpt, Skill::Reading, "v_yoho", "文字・語彙 – 用法"),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "g_keishiki",
        "文法 – 文法形式の判断",
    ),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "g_kumitate",
        "文法 – 文の組み立て ★",
    ),
    s(Exam::Jlpt, Skill::Reading, "g_bunsho", "文法 – 文章の文法"),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "r_tanbun",
        "読解 – 内容理解（短文）",
    ),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "r_chubun",
        "読解 – 内容理解（中文）",
    ),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "r_chobun",
        "読解 – 内容理解（長文）",
    ),
    s(Exam::Jlpt, Skill::Reading, "r_togo", "読解 – 統合理解"),
    s(
        Exam::Jlpt,
        Skill::Reading,
        "r_shucho",
        "読解 – 主張理解（長文）",
    ),
    s(Exam::Jlpt, Skill::Reading, "r_joho", "読解 – 情報検索"),
    s(Exam::Jlpt, Skill::Listening, "l_kadai", "聴解 – 課題理解"),
    s(
        Exam::Jlpt,
        Skill::Listening,
        "l_point",
        "聴解 – ポイント理解",
    ),
    s(Exam::Jlpt, Skill::Listening, "l_gaiyo", "聴解 – 概要理解"),
    s(Exam::Jlpt, Skill::Listening, "l_hatsuwa", "聴解 – 発話表現"),
    s(Exam::Jlpt, Skill::Listening, "l_sokuji", "聴解 – 即時応答"),
    s(Exam::Jlpt, Skill::Listening, "l_togo", "聴解 – 統合理解"),
    // TOPIK sections are question formats; paper I uses l1_/r1_, paper II l2_/r2_/w_ (§2.5).
    // The 급 lives in `topik_level`, points per question in the blueprint.
    s(
        Exam::Topik,
        Skill::Listening,
        "l1_answer",
        "듣기 I – 물음에 맞는 대답",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l1_next",
        "듣기 I – 이어지는 말",
    ),
    s(Exam::Topik, Skill::Listening, "l1_place", "듣기 I – 장소"),
    s(Exam::Topik, Skill::Listening, "l1_topic", "듣기 I – 화제"),
    s(
        Exam::Topik,
        Skill::Listening,
        "l1_picture",
        "듣기 I – 알맞은 그림",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l1_detail",
        "듣기 I – 같은 내용",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l1_main",
        "듣기 I – 중심 생각",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l1_pair",
        "듣기 I – Câu ghép cặp",
    ),
    s(Exam::Topik, Skill::Reading, "r1_topic", "읽기 I – 화제"),
    s(
        Exam::Topik,
        Skill::Reading,
        "r1_blank",
        "읽기 I – Điền trống",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r1_not_true",
        "읽기 I – 맞지 않는 것",
    ),
    s(Exam::Topik, Skill::Reading, "r1_true", "읽기 I – 같은 내용"),
    s(Exam::Topik, Skill::Reading, "r1_main", "읽기 I – 중심 생각"),
    s(
        Exam::Topik,
        Skill::Reading,
        "r1_pair",
        "읽기 I – Câu ghép cặp",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r1_order",
        "읽기 I – Sắp xếp câu",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r1_pair_long",
        "읽기 I – Ghép cặp dài",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l2_picture",
        "듣기 II – Tranh/biểu đồ",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l2_next",
        "듣기 II – 이어지는 말",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l2_action",
        "듣기 II – Hành động tiếp theo",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l2_detail",
        "듣기 II – 같은 내용",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l2_main",
        "듣기 II – 중심 생각",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l2_pair",
        "듣기 II – Câu ghép cặp",
    ),
    s(
        Exam::Topik,
        Skill::Listening,
        "l2_lecture",
        "듣기 II – Bài giảng, phỏng vấn",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_grammar",
        "읽기 II – Ngữ pháp điền trống",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_similar",
        "읽기 II – Biểu hiện tương đương",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_topic",
        "읽기 II – Văn bản nói về gì",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_true",
        "읽기 II – 같은 내용",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_order",
        "읽기 II – Sắp xếp câu",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_blank",
        "읽기 II – Điền trống",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_pair",
        "읽기 II – Câu ghép cặp",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_headline",
        "읽기 II – Tít báo",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_blank_long",
        "읽기 II – Điền trống (văn bản dài)",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_true_long",
        "읽기 II – 같은 내용 (dài)",
    ),
    s(Exam::Topik, Skill::Reading, "r2_main", "읽기 II – Chủ đề"),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_insert",
        "읽기 II – Vị trí câu ㉠–㉣",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_novel",
        "읽기 II – Tiểu thuyết",
    ),
    s(
        Exam::Topik,
        Skill::Reading,
        "r2_long",
        "읽기 II – Văn bản dài",
    ),
    s(
        Exam::Topik,
        Skill::Writing,
        "w_51",
        "쓰기 51 – Hoàn thành câu (thực dụng)",
    ),
    s(
        Exam::Topik,
        Skill::Writing,
        "w_52",
        "쓰기 52 – Hoàn thành câu (giải thích)",
    ),
    s(
        Exam::Topik,
        Skill::Writing,
        "w_53",
        "쓰기 53 – Mô tả số liệu",
    ),
    s(Exam::Topik, Skill::Writing, "w_54", "쓰기 54 – Nghị luận"),
];

/// HSK objective writing sections are authored as items, not tasks.
pub const HSK_ITEM_WRITING: [&str; 3] = ["w_component", "w_pinyin", "w_arrange"];

/// Sections answered with keyed questions (items) rather than free production (tasks).
pub fn is_item_section(exam: Exam, skill: Skill, code: &str) -> bool {
    matches!(skill, Skill::Listening | Skill::Reading)
        || (exam == Exam::Hsk && skill == Skill::Writing && HSK_ITEM_WRITING.contains(&code))
}

pub fn section_info(exam: Exam, skill: Skill, code: &str) -> Option<&'static SectionInfo> {
    SECTIONS
        .iter()
        .find(|s| s.exam == exam && s.skill == skill && s.code == code)
}

pub const SKILL_TAGS: &[(&str, &str)] = &[
    ("main_idea", "Ý chính"),
    ("detail", "Chi tiết"),
    ("inference", "Suy luận"),
    ("purpose", "Mục đích"),
    ("speaker_implication", "Hàm ý người nói"),
    ("paraphrase", "Nhận diện paraphrase"),
    ("vocabulary_in_context", "Từ vựng theo ngữ cảnh"),
    ("numbers_spelling", "Số & đánh vần"),
    ("map_diagram", "Bản đồ / sơ đồ"),
    ("graphic", "Câu hỏi biểu đồ/bảng"),
    ("indirect_response", "Câu trả lời gián tiếp"),
    ("photo_description", "Mô tả tranh"),
    ("grammar_tense", "Thì động từ"),
    ("grammar_word_form", "Từ loại"),
    ("grammar_preposition", "Giới từ"),
    ("grammar_conjunction", "Liên từ"),
    ("grammar_pronoun", "Đại từ"),
    ("grammar_verb_form", "Dạng động từ"),
    ("grammar_comparison", "So sánh"),
    ("grammar_relative_clause", "Mệnh đề quan hệ"),
    ("grammar_agreement", "Hoà hợp chủ – vị"),
    ("collocation", "Collocation"),
    ("sentence_insertion", "Chèn câu"),
    ("cross_reference", "Đối chiếu nhiều đoạn"),
    ("not_true", "Câu NOT/TRUE"),
    ("matching_information", "Matching information"),
    ("matching_headings", "Matching headings"),
    ("matching_features", "Matching features"),
    ("sentence_completion", "Hoàn thành câu"),
    ("summary_completion", "Hoàn thành tóm tắt"),
    ("writer_view", "Quan điểm tác giả"),
    ("tfng", "TRUE / FALSE / NOT GIVEN"),
    ("ynng", "YES / NO / NOT GIVEN"),
    ("zh_tone", "Thanh điệu"),
    ("zh_measure_word", "Lượng từ"),
    ("zh_particle", "Trợ từ"),
    ("zh_word_order", "Trật tự từ"),
    ("zh_complement", "Bổ ngữ"),
    ("zh_ba_bei", "Câu 把/被"),
    ("zh_char_form", "Mặt chữ"),
    ("zh_synonym", "Từ gần nghĩa"),
    ("zh_idiom", "Thành ngữ"),
    ("zh_numbers_time", "Số & thời gian"),
    ("ja_kanji_reading", "Cách đọc kanji"),
    ("ja_orthography", "Chữ viết (表記)"),
    ("ja_particle", "Trợ từ"),
    ("ja_conjugation", "Chia động/tính từ"),
    ("ja_keigo", "Kính ngữ"),
    ("ja_grammar_form", "Mẫu ngữ pháp"),
    ("ja_sentence_order", "Sắp xếp câu ★"),
    ("ja_text_grammar", "Ngữ pháp đoạn văn"),
    ("ja_info_search", "Tìm thông tin"),
    ("ja_utterance", "Phát ngôn phù hợp"),
    ("ja_quick_response", "Phản hồi nhanh"),
];
