-- Personal FSRS parameters per user and language, trained from course_reviews (src/srs.rs).
-- review_count is the number of course_reviews of the last training; params_json is NULL when
-- that training kept the defaults (too little data, failure, or no better fit), which still
-- spaces out automatic re-training.
CREATE TABLE srs_params (
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lang         TEXT NOT NULL,
    params_json  TEXT,
    review_count INTEGER NOT NULL,
    trained_at   INTEGER NOT NULL,
    PRIMARY KEY(user_id, lang)
);
-- Leech = lapses - leech_base >= method::LEECH_LAPSES. Resetting a leech moves the base to the
-- current lapses, so the card returns to review and must fail 8 more times to be flagged again.
ALTER TABLE course_cards ADD COLUMN leech_base INTEGER NOT NULL DEFAULT 0;

-- Dictation of every language shared one log, so the roadmap counted one language's dictation
-- as done for another. Old rows: the zh/ja graders write "lang" into result_json; item ids
-- (zh-…, jlpt-…) cover the rest; English otherwise.
ALTER TABLE dictation_logs ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
UPDATE dictation_logs SET lang=CASE
    WHEN json_valid(result_json) AND json_extract(result_json,'$.lang') IN ('zh','ja') THEN json_extract(result_json,'$.lang')
    WHEN item_id LIKE 'zh-%' OR item_id LIKE 'hsk%' THEN 'zh'
    WHEN item_id LIKE 'jlpt-%' OR item_id LIKE 'ja-%' THEN 'ja'
    ELSE 'en' END;
CREATE INDEX idx_dictation_logs_user_lang ON dictation_logs(user_id, lang, created_at);
