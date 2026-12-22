use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Exam {
    Toeic,
    Ielts,
}

impl Exam {
    pub fn as_str(self) -> &'static str {
        match self {
            Exam::Toeic => "toeic",
            Exam::Ielts => "ielts",
        }
    }
    pub fn parse(s: &str) -> Option<Exam> {
        match s {
            "toeic" => Some(Exam::Toeic),
            "ielts" => Some(Exam::Ielts),
            _ => None,
        }
    }
}

/// Vocab and lessons may apply to both exams.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ExamScope {
    Toeic,
    Ielts,
    Both,
}

impl ExamScope {
    pub fn matches(self, exam: Exam) -> bool {
        matches!(
            (self, exam),
            (ExamScope::Both, _)
                | (ExamScope::Toeic, Exam::Toeic)
                | (ExamScope::Ielts, Exam::Ielts)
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
    #[serde(default)]
    pub graphic: Option<String>,
    #[serde(default)]
    pub audio_script: Vec<AudioLine>,
    /// Optional future recording metadata; playback currently uses TTS.
    #[serde(default)]
    pub audio_file: Option<String>,
    #[serde(default)]
    pub options_audio_only: bool,
    #[serde(default)]
    pub passages: Vec<Passage>,
    pub questions: Vec<Question>,
    #[serde(default)]
    pub vocab: Vec<VocabHint>,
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
}

pub const TFNG: [&str; 3] = ["TRUE", "FALSE", "NOT GIVEN"];
pub const YNNG: [&str; 3] = ["YES", "NO", "NOT GIVEN"];

impl Question {
    /// Labels shown to the learner for each option (A, B, C… unless overridden).
    pub fn labels(&self) -> Vec<String> {
        match self.kind {
            QType::Tfng => TFNG.iter().map(|s| s.to_string()).collect(),
            QType::Ynng => YNNG.iter().map(|s| s.to_string()).collect(),
            QType::Gap => vec![],
            QType::Mcq | QType::Matching => match &self.option_labels {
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
            _ => self.answer.all().iter().any(|a| normalize_answer(a) == r),
        }
    }

    /// Human readable correct answer, e.g. "B" or "14 / fourteen".
    pub fn answer_display(&self) -> String {
        self.answer.all().join(" / ")
    }
}

/// Case-insensitive, whitespace-collapsed, outer punctuation stripped.
pub fn normalize_answer(s: &str) -> String {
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
];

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
];
