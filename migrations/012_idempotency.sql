-- Client-generated key so a resent submission (lost response, offline queue) maps to the stored row instead of creating a copy.
ALTER TABLE submissions ADD COLUMN client_id TEXT;
CREATE UNIQUE INDEX idx_submissions_client ON submissions(user_id, client_id) WHERE client_id IS NOT NULL;
