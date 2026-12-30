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
    include_str!("../migrations/014_multilang.sql"),
    include_str!("../migrations/015_mock_links.sql"),
    include_str!("../migrations/016_ja_drill.sql"),
    include_str!("../migrations/017_srs_params.sql"),
    include_str!("../migrations/018_perf_indexes.sql"),
    include_str!("../migrations/019_ko_drill.sql"),
    include_str!("../migrations/020_read_paths.sql"),
    include_str!("../migrations/021_learning_metrics.sql"),
    include_str!("../migrations/022_ability_state.sql"),
    include_str!("../migrations/023_study_runs.sql"),
    include_str!("../migrations/024_mock_novelty.sql"),
    include_str!("../migrations/025_habits.sql"),
    include_str!("../migrations/026_remediation.sql"),
    include_str!("../migrations/027_review_word_index.sql"),
    include_str!("../migrations/028_hints.sql"),
    include_str!("../migrations/029_corrections_pairs.sql"),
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
            // synchronous=NORMAL: WAL stays consistent on any crash and only a power loss can drop
            // the last commits, while each commit no longer waits for an fsync (~1 ms on Windows).
            // The one connection gets a 64 MB page cache, memory-mapped reads and in-memory sort trees.
            "PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL; PRAGMA cache_size = -65536; PRAGMA mmap_size = 268435456;
             PRAGMA temp_store = MEMORY;",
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
        // Every hot statement is prepared once; the default 16 slots would evict them per request.
        conn.set_prepared_statement_cache_capacity(512);
        Ok(Db(Arc::new(Mutex::new(conn))))
    }

    pub fn conn(&self) -> MutexGuard<'_, Connection> {
        // A panic while holding the lock leaves the connection usable; recover instead of poisoning the app.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Test helper: `profiles` is a read-only view, so fixtures write the per-exam row and
/// make it the active one.
#[cfg(test)]
pub fn set_profile(c: &Connection, user: i64, exam: &str, target: f64, daily_minutes: i64) {
    c.execute(
        "INSERT INTO exam_profiles(user_id,exam,target,daily_minutes) VALUES(?1,?2,?3,?4)
         ON CONFLICT(user_id,exam) DO UPDATE SET target=excluded.target,daily_minutes=excluded.daily_minutes",
        rusqlite::params![user, exam, target, daily_minutes],
    )
    .unwrap();
    c.execute(
        "UPDATE users SET active_exam=?2 WHERE id=?1",
        rusqlite::params![user, exam],
    )
    .unwrap();
}

/// `execute`/`query_row` through the statement cache: rusqlite's plain versions parse the SQL
/// again on every call, which costs more than the query itself on the hot paths.
pub trait CachedExt {
    fn execute_cached<P: rusqlite::Params>(&self, sql: &str, p: P) -> rusqlite::Result<usize>;
    fn query_row_cached<T, P, F>(&self, sql: &str, p: P, f: F) -> rusqlite::Result<T>
    where
        P: rusqlite::Params,
        F: FnOnce(&rusqlite::Row<'_>) -> rusqlite::Result<T>;
}

impl CachedExt for Connection {
    fn execute_cached<P: rusqlite::Params>(&self, sql: &str, p: P) -> rusqlite::Result<usize> {
        self.prepare_cached(sql)?.execute(p)
    }
    fn query_row_cached<T, P, F>(&self, sql: &str, p: P, f: F) -> rusqlite::Result<T>
    where
        P: rusqlite::Params,
        F: FnOnce(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
    {
        self.prepare_cached(sql)?.query_row(p, f)
    }
}

pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

pub fn after_days(days: i64) -> String {
    (chrono::Local::now().date_naive() + chrono::Duration::days(days)).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrade_from_13_keeps_profiles_progress_and_makes_profiles_read_only() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..13] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version=13;
             INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x'),(2,'b','B','x'),(3,'c','C','x');
             INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,last_review,due_at) VALUES(1,'w1',1,5,2,0,0);
             INSERT INTO course_sessions(id,user_id,state_json,created_at) VALUES(1,1,'{}',0);
             INSERT INTO course_reviews(user_id,word_id,session_id,rating,elapsed_ms,reviewed_at) VALUES(1,'w1',1,3,100,0);
             INSERT INTO grammar_sessions(user_id,state_json,started_at) VALUES(1,'{}',0);",
        )
        .unwrap();
        // Version 13 still has the real table; the verb is split so the source scan skips it.
        conn.execute_batch(&format!(
            "{} profiles(user_id,exam,target,exam_date,daily_minutes,est_listening,est_reading,diagnostic_done)
             VALUES(1,'toeic',750,'2027-01-01',45,300,280,1),(2,'ielts',6.5,NULL,60,NULL,NULL,0)",
            "INSERT INTO"
        ))
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let version: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        type Row = (
            i64,
            String,
            f64,
            Option<String>,
            i64,
            Option<f64>,
            Option<f64>,
            bool,
        );
        let rows: Vec<Row> = c
            .prepare("SELECT user_id,exam,target,exam_date,daily_minutes,est_listening,est_reading,diagnostic_done FROM profiles ORDER BY user_id")
            .unwrap()
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?))
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            rows,
            vec![
                (
                    1,
                    "toeic".into(),
                    750.0,
                    Some("2027-01-01".into()),
                    45,
                    Some(300.0),
                    Some(280.0),
                    true
                ),
                (2, "ielts".into(), 6.5, None, 60, None, None, false),
            ]
        );
        let active: Vec<Option<String>> = c
            .prepare("SELECT active_exam FROM users ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            active,
            vec![Some("toeic".into()), Some("ielts".into()), None]
        );
        for table in ["course_cards", "course_reviews", "grammar_sessions"] {
            let lang: String = c
                .query_row(&format!("SELECT lang FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(lang, "en", "{table}");
        }
        // Built at runtime so the source scan below does not flag this test.
        let write = format!(
            "{} profiles(user_id,exam,target) VALUES(3,'hsk',3)",
            "INSERT INTO"
        );
        assert!(c.execute(&write, []).is_err());
        c.execute("DELETE FROM users WHERE id=1", []).unwrap();
        let left: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM exam_profiles WHERE user_id=1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn upgrade_from_14_links_submissions_to_attempts_without_touching_old_rows() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..14] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version=14;
             INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x');
             INSERT INTO attempts(id,user_id,kind,exam,skill,items_json,score_json) VALUES(7,1,'mock_full','toeic','general','[\"i1\"]','{}');
             INSERT INTO submissions(id,user_id,task_id,exam,skill,section,text) VALUES(3,1,'t1','ielts','writing','task2','essay'),(4,1,'t1','ielts','writing','task2','again');",
        )
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let version: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        let (tasks, paper, items): (String, Option<String>, String) = c
            .query_row(
                "SELECT tasks_json,paper_json,items_json FROM attempts WHERE id=7",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(
            (tasks.as_str(), paper, items.as_str()),
            ("[]", None, "[\"i1\"]")
        );
        let unlinked: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM submissions WHERE attempt_id IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(unlinked, 2);
        // One answer per task in an attempt; deleting the attempt keeps the essay.
        c.execute("UPDATE submissions SET attempt_id=7 WHERE id=3", [])
            .unwrap();
        assert!(
            c.execute("UPDATE submissions SET attempt_id=7 WHERE id=4", [])
                .is_err()
        );
        c.execute("DELETE FROM attempts WHERE id=7", []).unwrap();
        let kept: Option<i64> = c
            .query_row("SELECT attempt_id FROM submissions WHERE id=3", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(kept, None);
    }

    #[test]
    fn upgrade_from_15_adds_ja_drill_log_and_keeps_profiles_per_exam() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..15] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version=15;
             INSERT INTO users(id,username,display_name,password_hash,active_exam) VALUES(1,'a','A','x','hsk'),(2,'b','B','x','toeic');
             INSERT INTO exam_profiles(user_id,exam,target,daily_minutes,est_listening) VALUES(1,'toeic',700,60,300),(1,'hsk',3,45,55),(2,'toeic',800,30,NULL);
             INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(1,'zh:我:wo3',1,5,1,0,1,0,1,0,0,0,1,'zh');",
        )
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let version: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        // A JLPT profile joins the others; switching back and forth keeps every row.
        set_profile(&c, 1, "jlpt", 3.0, 30);
        let rows: Vec<(String, f64, Option<f64>)> = c
            .prepare(
                "SELECT exam,target,est_listening FROM exam_profiles WHERE user_id=1 ORDER BY exam",
            )
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            rows,
            vec![
                ("hsk".into(), 3.0, Some(55.0)),
                ("jlpt".into(), 3.0, None),
                ("toeic".into(), 700.0, Some(300.0))
            ]
        );
        let active: (String, f64) = c
            .query_row(
                "SELECT exam,target FROM profiles WHERE user_id=1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(active, ("jlpt".into(), 3.0));
        c.execute(
            "INSERT INTO ja_drill_log(user_id,kind,item,mode,expected,answered,correct) VALUES(1,'kana','シ','read','shi','tsu',0)",
            [],
        )
        .unwrap();
        let cards: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM course_cards WHERE user_id=1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(cards, 1);
        c.execute("DELETE FROM users WHERE id=1", []).unwrap();
        let left: i64 = c
            .query_row("SELECT COUNT(*) FROM ja_drill_log", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn upgrade_from_16_adds_srs_params_leech_base_and_dictation_lang() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..16] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version=16;
             INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x'),(2,'b','B','x');
             INSERT INTO course_cards(user_id,word_id,stability,difficulty,state,learning_step,reps,lapses,correct_count,wrong_count,last_review,due_at,version,lang) VALUES(1,'zh:我:wo3',3,5,2,0,12,9,3,9,10,20,12,'zh');
             INSERT INTO dictation_logs(user_id,item_id,line_index,text,result_json) VALUES
               (1,'zh-hsk1-l-001',0,'x','{\"lang\":\"zh\"}'),(1,'jlpt-n5-l-001',0,'x','not json'),
               (1,'toeic-l-001',0,'x','{\"accuracy\":1}'),(2,'hsk2-old',0,'x','{}');",
        )
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let version: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        // Existing card keeps its schedule; 9 lapses since a zero base make it a leech.
        let card: (i64, i64, i64, i64) = c
            .query_row(
                "SELECT lapses,leech_base,due_at,version FROM course_cards WHERE user_id=1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(card, (9, 0, 20, 12));
        assert_eq!(crate::srs::leech_ids(&c, 1, "zh").unwrap().len(), 1);
        assert!(crate::srs::leech_ids(&c, 2, "zh").unwrap().is_empty());
        let langs: Vec<String> = c
            .prepare("SELECT lang FROM dictation_logs ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(langs, ["zh", "ja", "en", "zh"]);
        c.execute(
            "INSERT INTO srs_params(user_id,lang,params_json,review_count,trained_at) VALUES(1,'zh',NULL,400,0)",
            [],
        )
        .unwrap();
        c.execute("DELETE FROM users WHERE id=1", []).unwrap();
        let left: i64 = c
            .query_row("SELECT COUNT(*) FROM srs_params", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn upgrade_from_17_adds_indexes_used_by_hot_queries() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..17] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version=17;
             INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x');
             INSERT INTO attempts(id,user_id,exam,skill,kind,items_json,tasks_json,deadline) VALUES
               (1,1,'hsk','general','mock_full','[\"i1\"]','[]',unixepoch('now')+600),
               (2,1,'hsk','reading','practice','[\"i2\"]','[]',NULL);",
        )
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let version: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        let plan = |sql: &str| -> String {
            c.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
                .unwrap()
                .query_map([], |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<Result<Vec<_>, _>>()
                .unwrap()
                .join(" | ")
        };
        // The partial indexes only serve queries whose WHERE repeats theirs word for word.
        assert!(plan("SELECT items_json,tasks_json FROM attempts WHERE user_id=1 AND kind IN ('mock_mini','mock_full','diagnostic') AND score_json IS NULL AND deadline>unixepoch('now')").contains("idx_attempts_open_mock"));
        assert!(plan("SELECT id FROM attempts WHERE user_id=1 AND exam='hsk' AND kind IN ('mock_full','mock_mini','diagnostic') ORDER BY id DESC LIMIT 20").contains("idx_attempts_mock"));
        assert!(plan("SELECT item_id,correct FROM answers WHERE user_id=1 AND exam='hsk' ORDER BY id DESC LIMIT 600").contains("idx_answers_user_exam"));
        assert_eq!(
            crate::tests_api::locked_items(&c, 1).unwrap(),
            std::collections::HashSet::from(["i1".to_string()])
        );
    }

    #[test]
    fn upgrade_from_18_adds_ko_drill_log_and_keeps_profiles() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..18] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version=18;
             INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x'),(2,'b','B','x');
             INSERT INTO exam_profiles(user_id,exam,target) VALUES(1,'jlpt',4),(1,'hsk',3);
             INSERT INTO ja_drill_log(user_id,kind,item,mode,expected,answered,correct) VALUES(1,'kana','あ','read','a','a',1);",
        )
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let version: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        let kept: i64 = c
            .query_row(
                "SELECT (SELECT COUNT(*) FROM exam_profiles) + (SELECT COUNT(*) FROM ja_drill_log)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, 3);
        c.execute(
            "INSERT INTO ko_drill_log(user_id,kind,item,mode,focus,expected,answered,correct,feedback) VALUES(2,'hangul','가','read','laryngeal','ga','ka',0,'{}')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO ko_drill_log(user_id,kind,item,mode,expected,answered,correct) VALUES(1,'write','ㄱ','write','0','0',1)",
            [],
        )
        .unwrap();
        c.execute("DELETE FROM users WHERE id=2", []).unwrap();
        let left: Vec<i64> = c
            .prepare("SELECT user_id FROM ko_drill_log")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(left, [1]);
    }

    /// The aggregate tables must always equal a fresh aggregation of their source rows.
    fn assert_aggregates_exact(c: &Connection) {
        let rows = |sql: &str| -> Vec<String> {
            c.prepare(sql)
                .unwrap()
                .query_map([], |r| {
                    Ok((0..r.as_ref().column_count())
                        .map(|i| format!("{:?}", r.get_ref(i).unwrap()))
                        .collect::<Vec<_>>()
                        .join("|"))
                })
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        assert_eq!(
            rows("SELECT * FROM answer_groups ORDER BY 1,2,3,4,5,6,7"),
            rows(
                "SELECT user_id,created_at,exam,attempt_id,item_id,section,skill_tag,COUNT(*),SUM(correct) FROM answers GROUP BY 1,2,3,4,5,6,7 ORDER BY 1,2,3,4,5,6,7"
            )
        );
        assert_eq!(
            rows("SELECT * FROM dictation_categories ORDER BY 1,2,3"),
            rows(
                "SELECT d.user_id,d.lang,json_extract(j.value,'$.category'),COUNT(*) FROM dictation_logs d,json_each(d.result_json,'$.diff') j WHERE json_extract(j.value,'$.category') NOT IN ('correct','ok') GROUP BY 1,2,3 ORDER BY 1,2,3"
            )
        );
    }

    #[test]
    fn upgrade_from_19_builds_report_aggregates_and_keeps_them_exact_on_every_write() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..19] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            r#"PRAGMA user_version=19;
             INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x'),(2,'b','B','x');
             INSERT INTO attempts(id,user_id,kind,exam,skill) VALUES(1,1,'practice','toeic','reading'),(2,1,'mock_mini','toeic','general'),(3,2,'practice','hsk','reading');
             INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,created_at) VALUES
               (1,1,'i1','q1','toeic','part5','grammar',1,'A',1,'2026-12-01 10:00:00'),
               (1,1,'i1','q2','toeic','part5','grammar',1,'B',0,'2026-12-01 10:00:00'),
               (1,1,'i1','q3','toeic','part5','vocab',1,'C',1,'2026-12-01 10:00:00'),
               (2,1,'i2','q1','toeic','part1','photo',1,'A',1,'2026-12-02 09:00:00'),
               (3,2,'z1','q1','hsk','r1','word',1,'A',0,'2026-12-03 08:00:00');
             INSERT INTO dictation_logs(user_id,item_id,line_index,text,result_json,lang) VALUES
               (1,'i1',0,'x','{"diff":[{"category":"spelling"},{"category":"ok"},{"category":"spelling"},{"category":"missing"}]}','en'),
               (2,'z1',0,'x','{"diff":[{"category":"tone"}]}','zh'),
               (1,'i1',1,'x','{}','en');"#,
        )
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let version: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        let groups: i64 = c
            .query_row("SELECT COUNT(*) FROM answer_groups", [], |r| r.get(0))
            .unwrap();
        assert_eq!(groups, 4);
        assert_aggregates_exact(&c);
        // Insert into an existing group and a new one, change and delete answers, cascade from an
        // attempt and from a user: the aggregates follow every write.
        c.execute_batch(
            r#"INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,created_at) VALUES
               (1,1,'i1','q4','toeic','part5','grammar',1,'A',1,'2026-12-01 10:00:00'),
               (1,1,'i3','q1','toeic','part6','grammar',1,'A',0,'2026-12-04 10:00:00');
             UPDATE answers SET correct=1 WHERE question_id='q2' AND item_id='i1';
             UPDATE answers SET skill_tag='vocab' WHERE question_id='q1' AND item_id='i1';
             DELETE FROM answers WHERE question_id='q3' AND item_id='i1';
             DELETE FROM attempts WHERE id=2;
             INSERT INTO dictation_logs(user_id,item_id,line_index,text,result_json,lang) VALUES
               (1,'i2',0,'x','{"diff":[{"category":"missing"},{"category":"correct"}]}','en');
             UPDATE dictation_logs SET result_json='{"diff":[{"category":"extra"}]}' WHERE item_id='i1' AND line_index=0;"#,
        )
        .unwrap();
        assert_aggregates_exact(&c);
        c.execute("DELETE FROM users WHERE id=2", []).unwrap();
        c.execute("DELETE FROM dictation_logs WHERE item_id='i2'", [])
            .unwrap();
        assert_aggregates_exact(&c);
        let left: i64 = c
            .query_row(
                "SELECT (SELECT COUNT(*) FROM answer_groups WHERE user_id=2)+(SELECT COUNT(*) FROM dictation_categories WHERE user_id=2)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);
        let plan = |sql: &str| -> String {
            c.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
                .unwrap()
                .query_map([], |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<Result<Vec<_>, _>>()
                .unwrap()
                .join(" | ")
        };
        // Open-mock checks keep their partial index next to the new covering one.
        assert!(plan("SELECT items_json,tasks_json FROM attempts WHERE user_id=1 AND kind IN ('mock_mini','mock_full','diagnostic') AND score_json IS NULL AND deadline>unixepoch('now')").contains("idx_attempts_open_mock"));
        assert!(plan("SELECT id FROM attempts WHERE user_id=1 AND exam='toeic' AND kind IN ('diagnostic','mock_mini','mock_full') AND finished_at IS NOT NULL ORDER BY finished_at DESC,id DESC LIMIT 30").contains("idx_attempts_mock_done"));
        assert!(plan(&format!("SELECT skill,created_at,COUNT(*),TOTAL({0}),COUNT({0}) FROM submissions WHERE user_id=1 AND exam='toeic' AND skill IN ('writing','speaking') AND created_at>='a' AND created_at<'b' GROUP BY skill,created_at", crate::reports::BAND_SQL)).contains("COVERING INDEX idx_submissions_exam_skill"));
    }

    #[test]
    fn upgrade_from_20_adds_metric_tables_and_keeps_answers() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..20] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            r#"PRAGMA user_version=20;
             INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'a','A','x');
             INSERT INTO attempts(id,user_id,kind,exam,skill) VALUES(1,1,'practice','toeic','reading');
             INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct) VALUES(1,1,'i1','q1','toeic','part5','grammar',1,'A',1);"#,
        )
        .unwrap();
        let db = Db::init(conn).unwrap();
        let c = db.conn();
        let kept: (i64, Option<i64>, i64) = c
            .query_row(
                "SELECT COUNT(*),MAX(confidence),(SELECT COUNT(*) FROM answer_groups) FROM answers",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(kept, (1, None, 1));
        assert!(c.execute("UPDATE answers SET confidence=2", []).is_err());
        c.execute_batch(
            "INSERT INTO study_time_page VALUES(1,'2026-12-01','en','practice',30);
             INSERT INTO ux_events(user_id,kind,ms,taps) VALUES(1,'ttfq',900,1);
             INSERT INTO ability_snapshots(user_id,exam,skill,day,theta,se,n) VALUES(1,'toeic','reading','2026-12-01',0.5,0.3,20);
             INSERT INTO user_flags(user_id,flag,value) VALUES(1,'predictor_v2',1);
             DELETE FROM users WHERE id=1;",
        )
        .unwrap();
        let left: i64 = c
            .query_row(
                "SELECT (SELECT COUNT(*) FROM study_time_page)+(SELECT COUNT(*) FROM ux_events)+(SELECT COUNT(*) FROM ability_snapshots)+(SELECT COUNT(*) FROM user_flags)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn no_source_writes_to_the_profiles_view() {
        let needles: Vec<String> = ["INSERT INTO", "UPDATE", "DELETE FROM", "REPLACE INTO"]
            .iter()
            .map(|verb| format!("{verb} profiles"))
            .collect();
        let mut stack = vec![std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src")];
        let mut offenders = Vec::new();
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    let text = std::fs::read_to_string(&path).unwrap();
                    if needles.iter().any(|n| text.contains(n.as_str())) {
                        offenders.push(path.display().to_string());
                    }
                }
            }
        }
        assert!(offenders.is_empty(), "{offenders:?}");
    }
}
