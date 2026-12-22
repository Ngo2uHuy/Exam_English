use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::Connection;

const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/001_init.sql"),
    include_str!("../migrations/002_learning.sql"),
    include_str!("../migrations/003_study.sql"),
    include_str!("../migrations/004_courses.sql"),
    include_str!("../migrations/005_grammar.sql"),
    include_str!("../migrations/006_model_views.sql"),
    include_str!("../migrations/007_youtube.sql"),
    include_str!("../migrations/008_youtube_write.sql"),
    include_str!("../migrations/009_study_time.sql"),
    include_str!("../migrations/010_reading.sql"),
    include_str!("../migrations/011_roadmap.sql"),
    include_str!("../migrations/012_idempotency.sql"),
    include_str!("../migrations/013_reading_raw.sql"),
];

/// One SQLite connection behind a mutex: the workload is small per request and SQLite serialises writes anyway.
#[derive(Clone)]
pub struct Db(Arc<Mutex<Connection>>);

impl Db {
    pub fn open(path: &Path) -> anyhow::Result<Db> {
        let conn = Connection::open(path)?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> anyhow::Result<Db> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> anyhow::Result<Db> {
        conn.execute_batch(
            "PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;",
        )?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        anyhow::ensure!(
            version <= MIGRATIONS.len() as i64,
            "Database mới hơn ứng dụng này"
        );
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", (i + 1) as i64)?;
            tx.commit()?;
        }
        // No request survives process startup. Keep consumed quota, release interrupted jobs.
        conn.execute("UPDATE submissions SET ai_pending=0 WHERE ai_pending=1", [])?;
        conn.execute(
            "UPDATE youtube_attempts SET ai_pending=0 WHERE ai_pending=1",
            [],
        )?;
        Ok(Db(Arc::new(Mutex::new(conn))))
    }

    pub fn conn(&self) -> MutexGuard<'_, Connection> {
        // A panic while holding the lock leaves the connection usable; recover instead of poisoning the app.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

pub fn after_days(days: i64) -> String {
    (chrono::Local::now().date_naive() + chrono::Duration::days(days)).to_string()
}
