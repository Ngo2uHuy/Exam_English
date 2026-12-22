-- Learner-supplied YouTube transcripts; nothing is fetched from YouTube by the server.
CREATE TABLE youtube_videos (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    lines_json TEXT NOT NULL,
    line_count INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_youtube_videos_user ON youtube_videos(user_id,id);
CREATE TABLE youtube_attempts (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_ref INTEGER NOT NULL REFERENCES youtube_videos(id) ON DELETE CASCADE,
    line_index INTEGER NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('listen','speak','translate','read')),
    input TEXT NOT NULL,
    result_json TEXT NOT NULL,
    ai_json TEXT,
    ai_pending INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_youtube_attempts_video ON youtube_attempts(video_ref,user_id);
