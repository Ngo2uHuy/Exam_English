use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub db_path: PathBuf,
    pub content_dir: PathBuf,
    /// Model used for optional AI grading.
    pub ai_model: String,
    /// Max AI gradings per user per day (cost control).
    pub ai_daily_limit: u32,
    /// Set `COOKIE_SECURE=1` when served over HTTPS.
    pub cookie_secure: bool,
    /// YouTube origin for search and caption import; tests point it at a local stub.
    pub youtube_base: String,
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| default.to_string())
}

impl Config {
    pub fn from_env() -> Config {
        Config {
            port: env_or("PORT", "8080").parse().unwrap_or(8080),
            db_path: env_or("DB_PATH", "exam_english.db").into(),
            content_dir: env_or("CONTENT_DIR", "content").into(),
            ai_model: env_or("AI_MODEL", "claude-opus-5-5"),
            ai_daily_limit: env_or("AI_DAILY_LIMIT", "20").parse().unwrap_or(20),
            cookie_secure: env_or("COOKIE_SECURE", "0") == "1",
            youtube_base: env_or("YOUTUBE_BASE_URL", "https://www.youtube.com")
                .trim_end_matches('/')
                .to_string(),
        }
    }
}
