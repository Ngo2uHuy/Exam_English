-- Korean (KOREAN_PLAN.md §1.5): Hangul and pronunciation drill log. Separate from ja_drill_log,
-- whose gate statistics read per user without a language filter. `focus` lets the gate measure
-- the hard sound groups (tense/aspirated, 받침) on their own. 'topik' needs no schema change:
-- exam columns are TEXT without CHECK.
CREATE TABLE ko_drill_log (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    kind       TEXT NOT NULL,              -- hangul | listen | build | write | pron
    item       TEXT NOT NULL,
    mode       TEXT NOT NULL,
    focus      TEXT,                       -- laryngeal | batchim | vowel | liaison | …
    expected   TEXT NOT NULL,
    answered   TEXT NOT NULL,
    correct    INTEGER NOT NULL,
    feedback   TEXT
);
CREATE INDEX idx_ko_drill_log_user ON ko_drill_log(user_id, created_at);
