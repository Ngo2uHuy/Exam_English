-- Training roadmap: one plan per user and exam; weeks and sessions are regenerated, never shared.
CREATE TABLE roadmaps (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam TEXT NOT NULL,
    start_date TEXT NOT NULL,
    exam_date TEXT NOT NULL,
    target REAL NOT NULL,
    availability_json TEXT NOT NULL,
    weights_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE(user_id, exam)
);
CREATE TABLE roadmap_weeks (
    id INTEGER PRIMARY KEY,
    roadmap_id INTEGER NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    week_index INTEGER NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    phase TEXT NOT NULL,
    goals_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'upcoming' CHECK(status IN ('upcoming','active','done')),
    review_json TEXT,
    UNIQUE(roadmap_id, week_index)
);
CREATE TABLE roadmap_sessions (
    id INTEGER PRIMARY KEY,
    roadmap_id INTEGER NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
    week_id INTEGER NOT NULL REFERENCES roadmap_weeks(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    original_day TEXT,
    skill TEXT NOT NULL,
    activity TEXT NOT NULL,
    title TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 5 AND 240),
    priority INTEGER NOT NULL DEFAULT 2,
    status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','done','missed','moved','skipped')),
    done_source TEXT CHECK(done_source IN ('auto','manual')),
    done_at TEXT
);
CREATE INDEX idx_roadmap_sessions_day ON roadmap_sessions(roadmap_id, day);
CREATE INDEX idx_roadmap_sessions_user ON roadmap_sessions(user_id, day);
-- Report queries scan one user's rows by time.
CREATE INDEX IF NOT EXISTS idx_answers_user_time ON answers(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_youtube_attempts_user_time ON youtube_attempts(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_course_reviews_user_time ON course_reviews(user_id, reviewed_at);
CREATE INDEX IF NOT EXISTS idx_grammar_sessions_user_time ON grammar_sessions(user_id, started_at);
CREATE INDEX IF NOT EXISTS idx_study_sessions_user ON study_sessions(user_id, finished_at);
CREATE INDEX IF NOT EXISTS idx_reading_sessions_user ON reading_sessions(user_id, finished_at);
