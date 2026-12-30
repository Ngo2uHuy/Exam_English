-- Adds the 'write' mode; SQLite cannot alter a CHECK constraint, so the table is rebuilt (nothing references it).
CREATE TABLE youtube_attempts_new (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_ref INTEGER NOT NULL REFERENCES youtube_videos(id) ON DELETE CASCADE,
    line_index INTEGER NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('listen','speak','translate','read','write')),
    input TEXT NOT NULL,
    result_json TEXT NOT NULL,
    ai_json TEXT,
    ai_pending INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO youtube_attempts_new(id,user_id,video_ref,line_index,mode,input,result_json,ai_json,ai_pending,created_at)
    SELECT id,user_id,video_ref,line_index,mode,input,result_json,ai_json,ai_pending,created_at FROM youtube_attempts;
DROP TABLE youtube_attempts;
ALTER TABLE youtube_attempts_new RENAME TO youtube_attempts;
CREATE INDEX idx_youtube_attempts_video ON youtube_attempts(video_ref,user_id);
