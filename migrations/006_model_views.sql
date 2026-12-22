-- Diagnostic submissions must not follow a viewed model answer for the same task.
CREATE TABLE model_views (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL,
    PRIMARY KEY(user_id,task_id)
);
