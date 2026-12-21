CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Only a SHA-256 of the session token is stored, so a leaked DB cannot be replayed as cookies.
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
    user_id           INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    exam              TEXT NOT NULL,              -- toeic | ielts
    target            REAL NOT NULL,              -- TOEIC total 10..990, IELTS overall band
    exam_date         TEXT,                       -- YYYY-MM-DD
    daily_minutes     INTEGER NOT NULL DEFAULT 60,
    est_listening     REAL,                       -- TOEIC 5..495 / IELTS band
    est_reading       REAL,
    est_writing       REAL,                       -- TOEIC 0..200 / IELTS band
    est_speaking      REAL,
    diagnostic_done   INTEGER NOT NULL DEFAULT 0,
    updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS attempts (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,                    -- practice | drill | review | mock_full | mock_mini | diagnostic
    exam        TEXT NOT NULL,
    skill       TEXT,
    section     TEXT,
    items_json  TEXT,                             -- item ids served (tests)
    duration_sec INTEGER,
    started_at  TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT,
    total       INTEGER NOT NULL DEFAULT 0,
    correct     INTEGER NOT NULL DEFAULT 0,
    score_json  TEXT
);
CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id, started_at);

CREATE TABLE IF NOT EXISTS answers (
    id          INTEGER PRIMARY KEY,
    attempt_id  INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id     TEXT NOT NULL,
    question_id TEXT NOT NULL,
    exam        TEXT NOT NULL,
    section     TEXT NOT NULL,
    skill_tag   TEXT NOT NULL,
    level       INTEGER NOT NULL,
    response    TEXT NOT NULL,
    correct     INTEGER NOT NULL,
    time_ms     INTEGER,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_answers_user ON answers(user_id, item_id);

-- Wrong answers come back after 1, 3, 7 days until answered correctly at the last stage.
CREATE TABLE IF NOT EXISTS error_log (
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id     TEXT NOT NULL,
    question_id TEXT NOT NULL,
    last_response TEXT,
    stage       INTEGER NOT NULL DEFAULT 0,
    due_at      TEXT NOT NULL,
    resolved    INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, item_id, question_id)
);

CREATE TABLE IF NOT EXISTS submissions (
    id             INTEGER PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id        TEXT NOT NULL,
    exam           TEXT NOT NULL,
    skill          TEXT NOT NULL,
    section        TEXT NOT NULL,
    text           TEXT NOT NULL,                 -- essay or speech transcript
    duration_sec   INTEGER,
    metrics_json   TEXT,
    heuristic_json TEXT,
    ai_json        TEXT,
    ai_model       TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_submissions_user ON submissions(user_id, created_at);

CREATE TABLE IF NOT EXISTS srs_cards (
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    word          TEXT NOT NULL,
    ef            REAL NOT NULL DEFAULT 2.5,
    interval_days INTEGER NOT NULL DEFAULT 0,
    reps          INTEGER NOT NULL DEFAULT 0,
    lapses        INTEGER NOT NULL DEFAULT 0,
    due_at        TEXT NOT NULL,
    last_review   TEXT,
    PRIMARY KEY (user_id, word)
);

CREATE TABLE IF NOT EXISTS mastery (
    user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam      TEXT NOT NULL,
    section   TEXT NOT NULL,
    skill_tag TEXT NOT NULL,
    rating    REAL NOT NULL DEFAULT 0,            -- Elo-style ability on the item-level scale
    n         INTEGER NOT NULL DEFAULT 0,
    correct   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, exam, section, skill_tag)
);

CREATE TABLE IF NOT EXISTS plan_tasks (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day          TEXT NOT NULL,                   -- YYYY-MM-DD
    kind         TEXT NOT NULL,
    title        TEXT NOT NULL,
    payload_json TEXT,
    minutes      INTEGER NOT NULL DEFAULT 0,
    done         INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, day, kind, title)
);

CREATE TABLE IF NOT EXISTS activity (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day     TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS ai_usage (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day     TEXT NOT NULL,
    count   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);
