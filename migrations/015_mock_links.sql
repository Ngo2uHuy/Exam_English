-- HSK mocks (Đợt 4A): essay/speaking submissions join a mock attempt, and the attempt keeps
-- the tasks it served plus the paper layout it was built from. Only nullable columns or
-- columns with defaults are added, so existing rows stay valid and unchanged.
ALTER TABLE submissions ADD COLUMN attempt_id INTEGER REFERENCES attempts(id) ON DELETE SET NULL;
-- One answer per task and attempt; existing rows have no attempt and stay outside the index.
CREATE UNIQUE INDEX idx_submissions_attempt ON submissions(attempt_id, task_id) WHERE attempt_id IS NOT NULL;

ALTER TABLE attempts ADD COLUMN tasks_json TEXT NOT NULL DEFAULT '[]';  -- task ids served (HSK writing, HSKK)
ALTER TABLE attempts ADD COLUMN paper_json TEXT;                        -- {hsk_level, parts:[…]} for HSK mocks
