-- Habits (EFFECTIVENESS_PLAN.md §2.5, E5): the learner's "when X, I will press Học ngay" cue and the
-- weekly day goal. Per account, not per exam: the habit is one person's week.
CREATE TABLE habits (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    intention TEXT NOT NULL DEFAULT '',
    days_per_week INTEGER NOT NULL DEFAULT 5 CHECK(days_per_week BETWEEN 1 AND 7)
);
