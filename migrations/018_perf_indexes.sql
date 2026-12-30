-- Read paths that scanned every attempt/answer of a learner (tests/perf.bench.cjs, long history).
-- Mocks still running: checked on every practice open/submit and dictation (tests_api::locked_items).
-- The WHERE must stay textually identical to that query for SQLite to use this partial index.
CREATE INDEX idx_attempts_open_mock ON attempts(user_id)
    WHERE kind IN ('mock_mini','mock_full','diagnostic') AND score_json IS NULL;
-- Mock history list and count (GET /api/tests).
CREATE INDEX idx_attempts_mock ON attempts(user_id, exam)
    WHERE kind IN ('mock_full','mock_mini','diagnostic');
-- Latest answers of one exam (reports::skill_status: ORDER BY id DESC LIMIT 600) read in rowid
-- order instead of sorting the whole history. Date-range queries keep idx_answers_user_time.
CREATE INDEX idx_answers_user_exam ON answers(user_id, exam);
