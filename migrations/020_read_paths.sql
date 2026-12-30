-- Heavy read paths over a long history (tests/perf.bench.cjs): reports, dashboard, roadmap, calendar.

-- Roadmap goal progress and auto-complete evidence count attempts by kind and time. Covering, so
-- the large attempt rows (items, score and paper JSON) are never read. exam leads kind: with kind
-- first SQLite would prefer this index over idx_attempts_open_mock for tests_api::locked_items.
CREATE INDEX idx_attempts_user_kind ON attempts(user_id, exam, kind, started_at, finished_at, skill, total, correct, section);
-- Newest finished mocks (reports::mock_timeline) in index order instead of sorting every mock.
-- The WHERE must stay textually identical to that query for SQLite to use this partial index.
CREATE INDEX idx_attempts_mock_done ON attempts(user_id, exam, finished_at)
    WHERE kind IN ('diagnostic','mock_mini','mock_full') AND finished_at IS NOT NULL;

-- Writing/speaking per exam and skill with the heuristic band in the index, so period totals,
-- goal progress and evidence counts skip the essay rows. json_valid keeps one malformed row from
-- failing the index build or an insert; the queries repeat this exact expression.
CREATE INDEX idx_submissions_exam_skill ON submissions(user_id, exam, skill, created_at,
    (CASE WHEN json_valid(heuristic_json) THEN json_extract(heuristic_json,'$.point_estimate') END));
-- Latest submissions of one skill (reports::skill_status: ORDER BY id DESC LIMIT 5) in rowid order.
CREATE INDEX idx_submissions_skill_id ON submissions(user_id, exam, skill);

-- Latest submission per task (roadmap::attach_tasks probes, topics progress) from the index alone.
CREATE INDEX idx_submissions_task ON submissions(user_id, task_id, created_at);

-- Weekly roadmap totals (roadmap::overview) from the index alone.
CREATE INDEX idx_roadmap_sessions_week ON roadmap_sessions(roadmap_id, week_id, status, minutes, done_source);

-- Answers grouped as the reports read them: one row per answer batch of an item instead of one per
-- question. Kept exact by triggers on every write to answers, including cascades.
CREATE TABLE answer_groups (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    exam TEXT NOT NULL,
    attempt_id INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    section TEXT NOT NULL,
    skill_tag TEXT NOT NULL,
    n INTEGER NOT NULL,
    correct INTEGER NOT NULL,
    PRIMARY KEY (user_id, created_at, exam, attempt_id, item_id, section, skill_tag)
) WITHOUT ROWID;
INSERT INTO answer_groups
    SELECT user_id, created_at, exam, attempt_id, item_id, section, skill_tag, COUNT(*), SUM(correct)
    FROM answers GROUP BY user_id, created_at, exam, attempt_id, item_id, section, skill_tag;
CREATE TRIGGER answer_groups_insert AFTER INSERT ON answers BEGIN
    INSERT INTO answer_groups VALUES(NEW.user_id, NEW.created_at, NEW.exam, NEW.attempt_id, NEW.item_id, NEW.section, NEW.skill_tag, 1, NEW.correct)
        ON CONFLICT DO UPDATE SET n = n + 1, correct = correct + excluded.correct;
END;
CREATE TRIGGER answer_groups_delete AFTER DELETE ON answers BEGIN
    UPDATE answer_groups SET n = n - 1, correct = correct - OLD.correct
        WHERE user_id = OLD.user_id AND created_at = OLD.created_at AND exam = OLD.exam AND attempt_id = OLD.attempt_id
          AND item_id = OLD.item_id AND section = OLD.section AND skill_tag = OLD.skill_tag;
    DELETE FROM answer_groups
        WHERE user_id = OLD.user_id AND created_at = OLD.created_at AND exam = OLD.exam AND attempt_id = OLD.attempt_id
          AND item_id = OLD.item_id AND section = OLD.section AND skill_tag = OLD.skill_tag AND n <= 0;
END;
CREATE TRIGGER answer_groups_update AFTER UPDATE OF user_id, created_at, exam, attempt_id, item_id, section, skill_tag, correct ON answers BEGIN
    UPDATE answer_groups SET n = n - 1, correct = correct - OLD.correct
        WHERE user_id = OLD.user_id AND created_at = OLD.created_at AND exam = OLD.exam AND attempt_id = OLD.attempt_id
          AND item_id = OLD.item_id AND section = OLD.section AND skill_tag = OLD.skill_tag;
    DELETE FROM answer_groups
        WHERE user_id = OLD.user_id AND created_at = OLD.created_at AND exam = OLD.exam AND attempt_id = OLD.attempt_id
          AND item_id = OLD.item_id AND section = OLD.section AND skill_tag = OLD.skill_tag AND n <= 0;
    INSERT INTO answer_groups VALUES(NEW.user_id, NEW.created_at, NEW.exam, NEW.attempt_id, NEW.item_id, NEW.section, NEW.skill_tag, 1, NEW.correct)
        ON CONFLICT DO UPDATE SET n = n + 1, correct = correct + excluded.correct;
END;

-- Dictation mistakes per category (learning::dashboard) without re-parsing every log's diff.
-- Same filter as the old query: object entries whose category is set and not correct/ok.
CREATE TABLE dictation_categories (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lang TEXT NOT NULL,
    category NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (user_id, lang, category)
) WITHOUT ROWID;
INSERT INTO dictation_categories
    SELECT d.user_id, d.lang, json_extract(j.value,'$.category'), COUNT(*)
    FROM dictation_logs d, json_each(CASE WHEN json_valid(d.result_json) THEN d.result_json END,'$.diff') j
    WHERE j.type = 'object' AND json_extract(j.value,'$.category') NOT IN ('correct','ok')
    GROUP BY d.user_id, d.lang, json_extract(j.value,'$.category');
CREATE TRIGGER dictation_categories_insert AFTER INSERT ON dictation_logs BEGIN
    INSERT INTO dictation_categories
        SELECT NEW.user_id, NEW.lang, json_extract(j.value,'$.category'), COUNT(*)
        FROM json_each(CASE WHEN json_valid(NEW.result_json) THEN NEW.result_json END,'$.diff') j
        WHERE j.type = 'object' AND json_extract(j.value,'$.category') NOT IN ('correct','ok')
        GROUP BY json_extract(j.value,'$.category')
        ON CONFLICT DO UPDATE SET n = n + excluded.n;
END;
CREATE TRIGGER dictation_categories_delete AFTER DELETE ON dictation_logs BEGIN
    UPDATE dictation_categories SET n = n - (
        SELECT COUNT(*) FROM json_each(CASE WHEN json_valid(OLD.result_json) THEN OLD.result_json END,'$.diff') j
        WHERE j.type = 'object' AND json_extract(j.value,'$.category') = dictation_categories.category)
        WHERE user_id = OLD.user_id AND lang = OLD.lang;
    DELETE FROM dictation_categories WHERE user_id = OLD.user_id AND lang = OLD.lang AND n <= 0;
END;
CREATE TRIGGER dictation_categories_update AFTER UPDATE OF user_id, lang, result_json ON dictation_logs BEGIN
    UPDATE dictation_categories SET n = n - (
        SELECT COUNT(*) FROM json_each(CASE WHEN json_valid(OLD.result_json) THEN OLD.result_json END,'$.diff') j
        WHERE j.type = 'object' AND json_extract(j.value,'$.category') = dictation_categories.category)
        WHERE user_id = OLD.user_id AND lang = OLD.lang;
    DELETE FROM dictation_categories WHERE user_id = OLD.user_id AND lang = OLD.lang AND n <= 0;
    INSERT INTO dictation_categories
        SELECT NEW.user_id, NEW.lang, json_extract(j.value,'$.category'), COUNT(*)
        FROM json_each(CASE WHEN json_valid(NEW.result_json) THEN NEW.result_json END,'$.diff') j
        WHERE j.type = 'object' AND json_extract(j.value,'$.category') NOT IN ('correct','ok')
        GROUP BY json_extract(j.value,'$.category')
        ON CONFLICT DO UPDATE SET n = n + excluded.n;
END;
