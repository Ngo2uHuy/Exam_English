//! Exam-neutral paper layout pieces shared by the per-exam blueprints (`zh::blueprint`,
//! `ja::blueprint`). Only counts and question forms live here, never exam content.

use super::{Item, QType, Skill};

/// One numbered part of a paper ("第一部分", "もんだい1"…): which section codes may fill it
/// and how many questions (items) or tasks it holds.
pub struct Part {
    pub skill: Skill,
    /// Part number inside its skill (HSK) or timed block (JLPT), as printed on the paper.
    pub no: u8,
    pub label_vi: &'static str,
    /// Section codes of the official question form.
    pub sections: &'static [&'static str],
    /// Question types every question of an item must have (item parts only).
    pub qtypes: &'static [QType],
    /// Closest form accepted only when the official one is missing; the attempt flags it.
    pub fallback: &'static [&'static str],
    /// Questions for item parts, tasks for task parts.
    pub count: usize,
    /// Filled from `Task`s (essay/speaking) instead of `Item` questions.
    pub task: bool,
    /// Task parts with preparation time on the paper only take tasks that have `prep_seconds`.
    pub prep: bool,
}

impl Part {
    /// Whether a whole item has this part's form: its skill and section, every question of an
    /// allowed type, and no `paper_part` pinning it to another part.
    pub fn fits(&self, it: &Item) -> bool {
        !self.task
            && it.skill == self.skill
            && self.sections.contains(&it.section.as_str())
            && !it.questions.is_empty()
            && it.questions.iter().all(|q| self.qtypes.contains(&q.kind))
            && it.paper_part.is_none_or(|n| n == self.no)
    }
}
