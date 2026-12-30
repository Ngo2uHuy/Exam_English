-- Self-correction queue: the learner's own wrong sentences (offline rules or AI grading) come back
-- after 1, 3 and 7 days, like error_log. English only, one row per sentence.
CREATE TABLE corrections (
    id            INTEGER PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    submission_id INTEGER REFERENCES submissions(id) ON DELETE SET NULL,
    source        TEXT NOT NULL CHECK(source IN ('offline','ai')),
    category      TEXT NOT NULL,
    sentence      TEXT NOT NULL,
    expected      TEXT NOT NULL,
    explanation_vi TEXT NOT NULL,
    stage         INTEGER NOT NULL DEFAULT 0,
    due_at        TEXT NOT NULL,
    resolved      INTEGER NOT NULL DEFAULT 0 CHECK(resolved IN (0,1)),
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, sentence)
);
CREATE INDEX idx_corrections_due ON corrections(user_id, resolved, due_at);
CREATE INDEX idx_corrections_submission ON corrections(submission_id);

-- English minimal-pair listening (ship/sheep), one row per answer.
CREATE TABLE en_pair_log (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    contrast   TEXT NOT NULL,
    expected   TEXT NOT NULL,
    answered   TEXT NOT NULL,
    correct    INTEGER NOT NULL CHECK(correct IN (0,1))
);
CREATE INDEX idx_en_pair_log_user ON en_pair_log(user_id, created_at);
