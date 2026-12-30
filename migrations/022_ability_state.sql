-- Predictor v2 (EFFECTIVENESS_PLAN.md §2.2, E2): each snapshot keeps the decayed Rasch sums and
-- the last answer it has seen, so the next one only reads newer answers.
ALTER TABLE ability_snapshots ADD COLUMN last_answer_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ability_snapshots ADD COLUMN stats TEXT;
