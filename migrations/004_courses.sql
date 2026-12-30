CREATE TABLE course_cards (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 word_id TEXT NOT NULL,
 stability REAL NOT NULL, difficulty REAL NOT NULL,
 state INTEGER NOT NULL, learning_step INTEGER NOT NULL DEFAULT 0,
 reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0,
 correct_count INTEGER NOT NULL DEFAULT 0, wrong_count INTEGER NOT NULL DEFAULT 0,
 last_review INTEGER NOT NULL, due_at INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(user_id,word_id)
);
CREATE INDEX course_cards_due ON course_cards(user_id,due_at);
CREATE TABLE course_sessions (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 state_json TEXT NOT NULL, created_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE TABLE course_reviews (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 word_id TEXT NOT NULL, session_id INTEGER NOT NULL REFERENCES course_sessions(id),
 rating INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL, reviewed_at INTEGER NOT NULL,
 UNIQUE(session_id,word_id)
);
