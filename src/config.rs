use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub db_path: PathBuf,
    pub content_dir: PathBuf,
    /// Disk cache of proxied news and book-cover images, shared by all users.
    pub image_dir: PathBuf,
    /// Model used for optional AI grading.
    pub ai_model: String,
    /// Max AI gradings per user per day (cost control).
    pub ai_daily_limit: u32,
    /// Max new AI follow-up questions per user per day; `0` hides the box.
    pub ai_hint_daily_limit: u32,
    /// Set `COOKIE_SECURE=1` when served over HTTPS.
    pub cookie_secure: bool,
    /// YouTube origin for search and caption import; tests point it at a local stub.
    pub youtube_base: String,
    /// Optional YouTube Data API v3 key; search falls back to scraping without it.
    pub youtube_api_key: Option<Secret>,
    /// Data API origin; tests point it at a local stub.
    pub youtube_api_base: String,
    /// VOA Learning English origin for news; tests point it at a local stub.
    pub voa_base: String,
    /// Gutendex API origin for book search.
    pub gutendex_base: String,
    /// Project Gutenberg origin for book texts.
    pub gutenberg_base: String,
    /// Nguồn tìm sách: `auto` (Gutendex, lỗi/timeout thì OPDS của Project Gutenberg), `gutendex` hoặc `opds`.
    pub book_search: String,
}

/// Hides the value from `Debug` so a logged `Config` can never leak it.
#[derive(Clone)]
pub struct Secret(String);

impl Secret {
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(***)")
    }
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
            image_dir: env_or("READING_IMAGE_DIR", "local/reading-images").into(),
            ai_model: env_or("AI_MODEL", "claude-opus-5-5"),
            ai_daily_limit: env_or("AI_DAILY_LIMIT", "20").parse().unwrap_or(20),
            ai_hint_daily_limit: env_or("AI_HINT_DAILY_LIMIT", "20").parse().unwrap_or(20),
            cookie_secure: env_or("COOKIE_SECURE", "0") == "1",
            youtube_base: env_or("YOUTUBE_BASE_URL", "https://www.youtube.com")
                .trim_end_matches('/')
                .to_string(),
            youtube_api_key: std::env::var("YOUTUBE_API_KEY")
                .ok()
                .map(|k| k.trim().to_string())
                .filter(|k| !k.is_empty())
                .map(Secret),
            youtube_api_base: env_or("YOUTUBE_API_BASE_URL", "https://www.googleapis.com")
                .trim_end_matches('/')
                .to_string(),
            voa_base: env_or("VOA_BASE_URL", "https://learningenglish.voanews.com")
                .trim_end_matches("/")
                .to_string(),
            gutendex_base: env_or("GUTENDEX_BASE_URL", "https://gutendex.com")
                .trim_end_matches("/")
                .to_string(),
            gutenberg_base: env_or("GUTENBERG_BASE_URL", "https://www.gutenberg.org")
                .trim_end_matches("/")
                .to_string(),
            book_search: match env_or("BOOK_SEARCH_SOURCE", "auto").to_lowercase().as_str() {
                v @ ("gutendex" | "opds") => v.to_string(),
                _ => "auto".to_string(),
            },
        }
    }
}
