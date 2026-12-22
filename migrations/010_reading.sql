-- Public-domain texts (VOA Learning English, Project Gutenberg) are fetched once and shared by all users.
CREATE TABLE reading_docs(
 id INTEGER PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN('news','book')),
 source_id TEXT NOT NULL,
 title TEXT NOT NULL,
 author TEXT NOT NULL DEFAULT '',
 level TEXT NOT NULL DEFAULT '',
 level_source TEXT NOT NULL DEFAULT 'estimated',
 est_level TEXT NOT NULL DEFAULT '',
 avg_sentence REAL NOT NULL DEFAULT 0,
 rare_ratio REAL NOT NULL DEFAULT 0,
 genre TEXT NOT NULL DEFAULT '',
 url TEXT NOT NULL DEFAULT '',
 audio_url TEXT,
 source_note TEXT NOT NULL DEFAULT '',
 chapter_count INTEGER NOT NULL DEFAULT 0,
 words INTEGER NOT NULL DEFAULT 0,
 fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(kind,source_id)
);
CREATE TABLE reading_chapters(
 doc_id INTEGER NOT NULL REFERENCES reading_docs(id) ON DELETE CASCADE,
 idx INTEGER NOT NULL,
 title TEXT NOT NULL,
 words INTEGER NOT NULL DEFAULT 0,
 paragraphs INTEGER NOT NULL DEFAULT 0,
 body_json TEXT NOT NULL,
 PRIMARY KEY(doc_id,idx)
);
CREATE TABLE reading_progress(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 doc_id INTEGER NOT NULL REFERENCES reading_docs(id) ON DELETE CASCADE,
 chapter INTEGER NOT NULL DEFAULT 0,
 paragraph INTEGER NOT NULL DEFAULT 0,
 finished INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 PRIMARY KEY(user_id,doc_id)
);
CREATE TABLE reading_marks(
 id INTEGER PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 doc_id INTEGER NOT NULL REFERENCES reading_docs(id) ON DELETE CASCADE,
 chapter INTEGER NOT NULL,
 paragraph INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('bookmark','highlight','note')),
 quote TEXT NOT NULL DEFAULT '',
 note TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX reading_marks_user_doc ON reading_marks(user_id,doc_id);
CREATE TABLE reading_sessions(
 id INTEGER PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 doc_id INTEGER NOT NULL REFERENCES reading_docs(id) ON DELETE CASCADE,
 started_at INTEGER NOT NULL,
 seconds INTEGER,
 words INTEGER,
 finished_at TEXT
);
