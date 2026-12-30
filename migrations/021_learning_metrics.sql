-- Learning metrics (EFFECTIVENESS_PLAN.md §3, E0). Everything stays on this machine.

-- Self-rated certainty per answer (1 sure, 0 guess); NULL when the learner was not asked.
ALTER TABLE answers ADD COLUMN confidence INTEGER CHECK(confidence IN (0,1));

-- Heartbeat seconds split by page and language; sums to study_time for days after this migration.
CREATE TABLE study_time_page (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    lang TEXT NOT NULL,
    page TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0 CHECK(seconds >= 0),
    PRIMARY KEY (user_id, day, lang, page)
) WITHOUT ROWID;

-- Client-measured UX events, e.g. ttfq: taps and ms from opening the app to the first question.
CREATE TABLE ux_events (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    page TEXT NOT NULL DEFAULT '',
    ms INTEGER,
    taps INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_ux_events_user ON ux_events(user_id, kind, created_at);

-- Daily ability estimates per exam and skill (θ on the item-level logit scale) for M1/M1c.
CREATE TABLE ability_snapshots (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam TEXT NOT NULL,
    skill TEXT NOT NULL,
    day TEXT NOT NULL,
    theta REAL NOT NULL,
    se REAL NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (user_id, exam, skill, day)
) WITHOUT ROWID;

-- Per-learner feature flags; a missing row means the flag's default (off).
CREATE TABLE user_flags (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    flag TEXT NOT NULL,
    value INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, flag)
) WITHOUT ROWID;
