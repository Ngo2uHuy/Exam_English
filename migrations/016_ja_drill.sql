-- Japanese (JAPANESE_PLAN.md §1.5): kana and reading drill log. Separate from zh_tone_log,
-- whose statistics read per user without a language filter. 'jlpt' needs no schema change:
-- exam columns are TEXT without CHECK, and course_cards/reviews already carry lang.
CREATE TABLE ja_drill_log (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    kind       TEXT NOT NULL,              -- kana | reading
    item       TEXT NOT NULL,
    mode       TEXT NOT NULL,
    expected   TEXT NOT NULL,
    answered   TEXT NOT NULL,
    correct    INTEGER NOT NULL
);
CREATE INDEX idx_ja_drill_log_user ON ja_drill_log(user_id, created_at);
