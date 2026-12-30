-- One goal profile per exam; `profiles` becomes a read-only view of the active one so the
-- existing readers keep working. Writes go to exam_profiles.
CREATE TABLE exam_profiles (
    user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam              TEXT NOT NULL,              -- toeic | ielts | hsk
    target            REAL NOT NULL,              -- TOEIC total, IELTS band, HSK level 1..9
    exam_date         TEXT,
    daily_minutes     INTEGER NOT NULL DEFAULT 60,
    est_listening     REAL,
    est_reading       REAL,
    est_writing       REAL,
    est_speaking      REAL,
    est_json          TEXT,                       -- extra estimates (HSK translation, HSKK…)
    diagnostic_done   INTEGER NOT NULL DEFAULT 0,
    updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, exam)
);
INSERT INTO exam_profiles(user_id,exam,target,exam_date,daily_minutes,est_listening,est_reading,est_writing,est_speaking,diagnostic_done,updated_at)
SELECT user_id,exam,target,exam_date,daily_minutes,est_listening,est_reading,est_writing,est_speaking,diagnostic_done,updated_at FROM profiles;

ALTER TABLE users ADD COLUMN active_exam TEXT;
UPDATE users SET active_exam=(SELECT exam FROM profiles WHERE profiles.user_id=users.id);

DROP TABLE profiles;
CREATE VIEW profiles AS
SELECT p.user_id,p.exam,p.target,p.exam_date,p.daily_minutes,p.est_listening,p.est_reading,
       p.est_writing,p.est_speaking,p.est_json,p.diagnostic_done,p.updated_at
FROM exam_profiles p JOIN users u ON u.id=p.user_id AND u.active_exam=p.exam;

-- Tables without an `exam` column that must be filtered by language in SQL.
ALTER TABLE course_cards ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE course_reviews ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE grammar_sessions ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
CREATE INDEX course_cards_lang ON course_cards(user_id,lang,due_at);

-- Study time stays pooled in study_time; this split only feeds the per-language share.
CREATE TABLE study_time_lang (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day     TEXT NOT NULL,
    lang    TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0 CHECK(seconds >= 0),
    PRIMARY KEY (user_id, day, lang)
);

CREATE TABLE zh_tone_log (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    word_id    TEXT NOT NULL,
    expected   TEXT NOT NULL,                     -- tone digits, e.g. "43"
    answered   TEXT NOT NULL,
    mode       TEXT NOT NULL,                     -- listen | type | speak
    correct    INTEGER NOT NULL
);
CREATE INDEX idx_zh_tone_log_user ON zh_tone_log(user_id, created_at);
