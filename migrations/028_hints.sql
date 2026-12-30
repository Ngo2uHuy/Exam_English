-- E8: hint ladder usage, and the capped AI follow-up with its own cache and daily quota.
ALTER TABLE answers ADD COLUMN hinted INTEGER NOT NULL DEFAULT 0 CHECK(hinted IN (0,1));

CREATE TABLE hint_uses (
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id     TEXT NOT NULL,
    question_id TEXT NOT NULL,
    attempt_id  INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    level       INTEGER NOT NULL CHECK(level IN (1,2)),
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, item_id, question_id, attempt_id)
);
CREATE INDEX idx_hint_uses_attempt ON hint_uses(attempt_id);

CREATE TABLE hint_cache (
    item_id     TEXT NOT NULL,
    question_id TEXT NOT NULL,
    response    TEXT NOT NULL,
    question    TEXT NOT NULL,
    answer      TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (item_id, question_id, response, question)
);

CREATE TABLE ai_hint_usage (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day     TEXT NOT NULL,
    count   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);
