-- "Học ngay" (EFFECTIVENESS_PLAN.md §2.3, E3): today's queue of steps and where the learner is in
-- it, so a reload or another device resumes the right step. Taps and active time feed M5.
CREATE TABLE study_runs (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam TEXT NOT NULL,
    day TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('roadmap','ability')),
    steps_json TEXT NOT NULL,
    step INTEGER NOT NULL DEFAULT 0 CHECK(step >= 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','done')),
    nav_taps INTEGER NOT NULL DEFAULT 0,
    flow_taps INTEGER NOT NULL DEFAULT 0,
    active_ms INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT
);
CREATE INDEX idx_study_runs_user ON study_runs(user_id, exam, day);
-- At most one unfinished run a day per exam: a double tap resumes instead of starting twice.
CREATE UNIQUE INDEX idx_study_runs_active ON study_runs(user_id, exam, day) WHERE status = 'active';
