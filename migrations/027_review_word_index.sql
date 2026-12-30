-- "Rated Good twice" lookup when a vocabulary question is built (E7).
CREATE INDEX IF NOT EXISTS idx_course_reviews_user_word ON course_reviews(user_id, word_id, rating);
