ALTER TABLE review_cards ADD COLUMN entry_json TEXT;
ALTER TABLE review_cards ADD COLUMN exam TEXT;
CREATE TABLE study_sessions (
 id INTEGER PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id TEXT NOT NULL,
 mode TEXT NOT NULL,
 started_at INTEGER NOT NULL,
 seconds INTEGER,
 words INTEGER,
 finished_at TEXT
);
