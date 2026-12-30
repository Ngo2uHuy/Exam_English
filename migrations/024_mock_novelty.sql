-- Seen-item control (EFFECTIVENESS_PLAN.md §2.4, E4): share of a mock's questions the learner had
-- never answered when it was built. NULL for older attempts.
ALTER TABLE attempts ADD COLUMN new_share REAL;
-- ability::refresh leaves the answers of low-novelty mocks out; the WHERE must match its query.
CREATE INDEX idx_attempts_low_novelty ON attempts(user_id, exam) WHERE new_share<0.7;
