-- Error remediation (EFFECTIVENESS_PLAN.md §2.6, E6). Reviews are logged here so `answers`
-- keeps its meaning. stage is the error_log stage that was reviewed; -1 marks a micro-lesson answer.
CREATE TABLE remediation_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL DEFAULT '',
    question_id TEXT NOT NULL DEFAULT '',
    asked_item_id TEXT NOT NULL,
    asked_question_id TEXT NOT NULL,
    skill_tag TEXT NOT NULL,
    stage INTEGER NOT NULL,
    correct INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_remediation_asked ON remediation_log(user_id, asked_item_id);
CREATE INDEX idx_remediation_tag ON remediation_log(user_id, skill_tag, stage, created_at);

-- Recent wrong answers (error clusters) and self-rated certainty (Brier score).
CREATE INDEX idx_answers_wrong ON answers(user_id, created_at, exam, skill_tag, item_id) WHERE correct=0;
CREATE INDEX idx_answers_confidence ON answers(user_id, id, exam, confidence, correct) WHERE confidence IS NOT NULL;
