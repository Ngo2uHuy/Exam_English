use crate::db::CachedExt;
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{Exam, Library},
    db,
    learning::{save_cards, tokens},
    youtube::{clip, strip_tags, throttle, unescape},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use reading_image::Picture;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    sync::{Mutex, MutexGuard, OnceLock},
    time::{Duration, Instant},
};

// VOA answers 403 to a browser-like User-Agent from a non-browser client, so identify honestly.
const UA: &str = "ExamEnglish/1.0 (personal study app; public-domain reading)";
const MAX_FEED_BYTES: usize = 1024 * 1024;
const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;
const MAX_API_BYTES: usize = 1024 * 1024;
const MAX_BOOK_BYTES: usize = 3 * 1024 * 1024;
const MAX_REDIRECTS: usize = 3;
const NEWS_TTL: Duration = Duration::from_secs(30 * 60);
const SEARCH_TTL: Duration = Duration::from_secs(10 * 60);
const CACHE_MAX: usize = 100;
const CHUNK_WORDS: usize = 1500;
const MAX_CHAPTERS: usize = 300;
const MIN_WORDS: usize = 40;
const MAX_NOTE_CHARS: usize = 500;
const MAX_MARKS_PER_DOC: i64 = 500;
const MAX_RESULTS: usize = 24;
const VOA_PUBLIC: &str = "https://learningenglish.voanews.com";
const VOA_HOSTS: [&str; 1] = ["learningenglish.voanews.com"];
const GUTENBERG_HOSTS: [&str; 3] = ["gutenberg.org", "www.gutenberg.org", "gutendex.com"];
const GUTENDEX_HOSTS: [&str; 1] = ["gutendex.com"];
/// Gutendex hay treo từ một số mạng: chờ ngắn rồi chuyển sang OPDS của chính Project Gutenberg.
const GUTENDEX_TIMEOUT: Duration = Duration::from_secs(5);
const NEWS_NOTE: &str = "Nguồn: VOA Learning English (phạm vi công cộng)";
const NEWS_FAILED: &str = "Không tải được bài từ VOA Learning English; thử lại sau";
const BOOK_FAILED: &str = "Không tải được sách từ Project Gutenberg; thử lại sau";
const SEARCH_FAILED: &str = "Không tìm được sách lúc này (nguồn sách không phản hồi); thử lại sau";
const NOT_FREE: &str =
    "Sách này chưa rõ thuộc phạm vi công cộng hoặc không có bản văn bản tiếng Anh";
const COPYRIGHTED_MSG: &str =
    "Sách này còn bản quyền (theo ghi chú trong tệp của Project Gutenberg) nên không lưu";

/// (key, tên hiển thị, đường dẫn RSS trên VOA)
const FEEDS: [(&str, &str, &str); 8] = [
    (
        "science",
        "Khoa học & Công nghệ",
        "/api/zmg_pl-vomx-tpeymtm",
    ),
    ("health", "Sức khỏe & Đời sống", "/api/zmmpql-vomx-tpey-_q"),
    ("education", "Giáo dục", "/api/ztmp_l-vomx-tpek-__"),
    (
        "as-it-is",
        "Tin thời sự (As It Is)",
        "/api/zkm-ql-vomx-tpej-rqi",
    ),
    (
        "level1",
        "Let's Learn English – Level 1",
        "/api/ziqiqil-vomx-tpemumqm",
    ),
    (
        "level2",
        "Let's Learn English – Level 2",
        "/api/zt-pq_l-vomx-tpekyyqv",
    ),
    ("stories", "American Stories", "/api/zyg__l-vomx-tpetmty"),
    ("arts", "Nghệ thuật & Văn hóa", "/api/zpyp_l-vomx-tpe_rym"),
];

/// Kệ sách cố định: (id Gutenberg, tên, tác giả, cấp độ biên tập, thể loại). Id đã kiểm trên gutenberg.org.
const SHELF: [(u32, &str, &str, &str, &str); 20] = [
    (28, "The Fables of Aesop", "Aesop", "A2", "Truyện ngụ ngôn"),
    (
        55,
        "The Wonderful Wizard of Oz",
        "L. Frank Baum",
        "A2",
        "Thiếu nhi",
    ),
    (
        902,
        "The Happy Prince, and Other Tales",
        "Oscar Wilde",
        "A2",
        "Cổ tích",
    ),
    (
        2591,
        "Grimms' Fairy Tales",
        "Brothers Grimm",
        "B1",
        "Cổ tích",
    ),
    (
        11,
        "Alice's Adventures in Wonderland",
        "Lewis Carroll",
        "B1",
        "Kỳ ảo",
    ),
    (16, "Peter Pan", "J. M. Barrie", "B1", "Kỳ ảo"),
    (
        7256,
        "The Gift of the Magi",
        "O. Henry",
        "B1",
        "Truyện ngắn",
    ),
    (236, "The Jungle Book", "Rudyard Kipling", "B1", "Phiêu lưu"),
    (
        1661,
        "The Adventures of Sherlock Holmes",
        "Arthur Conan Doyle",
        "B2",
        "Trinh thám",
    ),
    (
        2852,
        "The Hound of the Baskervilles",
        "Arthur Conan Doyle",
        "B2",
        "Trinh thám",
    ),
    (
        215,
        "The Call of the Wild",
        "Jack London",
        "B2",
        "Phiêu lưu",
    ),
    (
        35,
        "The Time Machine",
        "H. G. Wells",
        "B2",
        "Khoa học viễn tưởng",
    ),
    (
        103,
        "Around the World in Eighty Days",
        "Jules Verne",
        "B2",
        "Phiêu lưu",
    ),
    (
        120,
        "Treasure Island",
        "Robert Louis Stevenson",
        "B2",
        "Phiêu lưu",
    ),
    (
        45,
        "Anne of Green Gables",
        "L. M. Montgomery",
        "B2",
        "Văn học kinh điển",
    ),
    (
        46,
        "A Christmas Carol",
        "Charles Dickens",
        "B2",
        "Văn học kinh điển",
    ),
    (
        514,
        "Little Women",
        "Louisa May Alcott",
        "B2",
        "Văn học kinh điển",
    ),
    (
        1952,
        "The Yellow Wallpaper",
        "Charlotte Perkins Gilman",
        "C1",
        "Truyện ngắn",
    ),
    (
        1342,
        "Pride and Prejudice",
        "Jane Austen",
        "C1",
        "Văn học kinh điển",
    ),
    (345, "Dracula", "Bram Stoker", "C1", "Kinh dị"),
];

/// Từ chức năng và từ rất thông dụng, luôn tính là quen thuộc khi ước lượng cấp độ.
const COMMON: &str = "the and for are but not you all any can had her was one our out day get has him his how man new now old see two way who boy did its let put say she too use that with have this will your from they know want been good much some time very when come here just like long make many more only over such take than them well were what then there their would about which could other into after first never these think where being those still every might shall while again before should because through another between nothing something someone always often really people little great world house water mother father friend again said asked looked went came thought saw told made found gave took felt began seemed heard turned knew left away back down room door night morning home head hand eyes face girl woman child children city country street table going doing coming looking walking talking having feeling asking trying making taking";

#[path = "reading_image.rs"]
mod reading_image;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/reading/news", get(news))
        .route("/api/reading/image", get(reading_image::image))
        .route("/api/reading/books/shelf", get(shelf))
        .route("/api/reading/books/search", get(search))
        .route("/api/reading/docs", get(docs))
        .route("/api/reading/docs/import", post(import))
        .route("/api/reading/docs/{id}", get(detail))
        .route("/api/reading/docs/{id}/chapters/{n}", get(chapter))
        .route("/api/reading/progress", get(progress_get).put(progress_put))
        .route("/api/reading/marks", get(marks_list).post(marks_add))
        .route(
            "/api/reading/marks/{id}",
            axum::routing::delete(marks_remove),
        )
        .route("/api/reading/lookup", get(lookup))
        .route("/api/reading/cards", post(card_add))
        .route(
            "/api/reading/sessions",
            get(sessions_list).post(session_start),
        )
        .route("/api/reading/sessions/{id}/finish", post(session_finish))
}

/// Shared client; redirects are followed by hand so each hop can be checked against the allow-list.
pub fn client() -> anyhow::Result<reqwest::Client> {
    use reqwest::header::{ACCEPT_LANGUAGE, HeaderMap, HeaderValue};
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_static("en-US"));
    Ok(reqwest::Client::builder()
        .user_agent(UA)
        .default_headers(headers)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()?)
}

// ---------------------------------------------------------------- fetching

#[derive(Debug, PartialEq)]
enum FetchError {
    Status(u16),
    TooLarge,
    Failed,
}

/// A URL is allowed when it is on a configured base origin (tests use local stubs) or is https on a known host.
fn allowed(url: &reqwest::Url, hosts: &[&str], bases: &[&str]) -> bool {
    let on_base = bases.iter().any(|b| {
        reqwest::Url::parse(b).is_ok_and(|b| {
            b.scheme() == url.scheme()
                && b.host_str() == url.host_str()
                && b.port_or_known_default() == url.port_or_known_default()
        })
    });
    on_base
        || (url.scheme() == "https"
            && url.username().is_empty()
            && url.port().is_none()
            && url.host_str().is_some_and(|h| hosts.contains(&h)))
}

async fn fetch(
    s: &AppState,
    url: reqwest::Url,
    hosts: &[&str],
    bases: &[&str],
    limit: usize,
) -> Result<Vec<u8>, FetchError> {
    fetch_within(s, url, hosts, bases, limit, Duration::from_secs(40)).await
}

async fn fetch_within(
    s: &AppState,
    url: reqwest::Url,
    hosts: &[&str],
    bases: &[&str],
    limit: usize,
    timeout: Duration,
) -> Result<Vec<u8>, FetchError> {
    let mut url = url;
    for _ in 0..=MAX_REDIRECTS {
        if !allowed(&url, hosts, bases) {
            return Err(FetchError::Failed);
        }
        let mut response = s
            .reading
            .get(url.clone())
            .timeout(timeout)
            .send()
            .await
            .map_err(|_| FetchError::Failed)?;
        let status = response.status();
        if status.is_redirection() {
            let next = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|l| url.join(l).ok())
                .ok_or(FetchError::Failed)?;
            url = next;
            continue;
        }
        if !status.is_success() {
            return Err(FetchError::Status(status.as_u16()));
        }
        if response.content_length().is_some_and(|n| n > limit as u64) {
            return Err(FetchError::TooLarge);
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| FetchError::Failed)? {
            if body.len() + chunk.len() > limit {
                return Err(FetchError::TooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        return Ok(body);
    }
    Err(FetchError::Failed)
}

type Cache = Mutex<HashMap<String, (Instant, Vec<Value>)>>;

fn cache(kind: &'static str) -> MutexGuard<'static, HashMap<String, (Instant, Vec<Value>)>> {
    static NEWS: OnceLock<Cache> = OnceLock::new();
    static SEARCH: OnceLock<Cache> = OnceLock::new();
    let cell = if kind == "news" { &NEWS } else { &SEARCH };
    cell.get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

fn cache_put(kind: &'static str, key: String, items: Vec<Value>) {
    let mut c = cache(kind);
    if c.len() >= CACHE_MAX
        && let Some(oldest) = c.iter().min_by_key(|(_, v)| v.0).map(|(k, _)| k.clone())
    {
        c.remove(&oldest);
    }
    c.insert(key, (Instant::now(), items));
}

// ---------------------------------------------------------------- RSS and VOA articles

#[derive(Debug, PartialEq)]
struct FeedItem {
    source_id: String,
    title: String,
    summary: String,
    published: String,
    url: String,
    image: Option<String>,
}

fn tag_text(block: &str, name: &str) -> Option<String> {
    let open = format!("<{name}");
    let mut from = 0;
    let start = loop {
        let at = from + block[from..].find(&open)?;
        let after = block.as_bytes().get(at + open.len()).copied();
        if matches!(after, Some(b'>' | b' ' | b'\n' | b'\t' | b'\r')) {
            break at;
        }
        from = at + open.len();
    };
    let body_start = start + block[start..].find('>')? + 1;
    let body_end = body_start + block[body_start..].find(&format!("</{name}>"))?;
    let raw = block[body_start..body_end].trim();
    let raw = raw
        .strip_prefix("<![CDATA[")
        .and_then(|r| r.strip_suffix("]]>"))
        .unwrap_or(raw);
    Some(unescape(raw))
}

fn article_id(link: &str) -> Option<String> {
    let url = reqwest::Url::parse(link.trim()).ok()?;
    if !url.path().starts_with("/a/") {
        return None;
    }
    let last = url.path().rsplit('/').next()?.strip_suffix(".html")?;
    (!last.is_empty() && last.len() <= 12 && last.bytes().all(|b| b.is_ascii_digit()))
        .then(|| last.to_string())
}

fn parse_rss(xml: &str) -> Vec<FeedItem> {
    let mut out = vec![];
    let mut seen = HashSet::new();
    for block in xml.split("<item>").skip(1) {
        let block = block.split("</item>").next().unwrap_or("");
        let Some(link) = tag_text(block, "link").or_else(|| tag_text(block, "guid")) else {
            continue;
        };
        let Some(source_id) = article_id(&link) else {
            continue;
        };
        let title = clip(
            &strip_tags(&tag_text(block, "title").unwrap_or_default()),
            200,
        );
        if title.is_empty() || !seen.insert(source_id.clone()) {
            continue;
        }
        out.push(FeedItem {
            title,
            summary: clip(
                &strip_tags(&tag_text(block, "description").unwrap_or_default()),
                300,
            ),
            published: tag_text(block, "pubDate").unwrap_or_default(),
            url: format!("{VOA_PUBLIC}/a/{source_id}.html"),
            image: reading_image::rss_image(block),
            source_id,
        });
    }
    out
}

#[derive(Debug, PartialEq)]
struct Article {
    title: String,
    paragraphs: Vec<String>,
    audio_url: Option<String>,
    /// (number of paragraphs before it, picture)
    figures: Vec<(usize, Picture)>,
    og_image: Option<String>,
}

#[derive(Debug, PartialEq)]
enum Reject {
    NoBody,
    Wire,
}

fn remove_blocks(html: &str, tag: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let (open, close) = (format!("<{tag}"), format!("</{tag}>"));
    let mut out = String::with_capacity(html.len());
    let mut pos = 0;
    while let Some(i) = lower[pos..].find(&open) {
        let start = pos + i;
        let after = lower.as_bytes().get(start + open.len()).copied();
        if !matches!(after, Some(b'>' | b' ' | b'\n' | b'\t' | b'\r' | b'/')) {
            out.push_str(&html[pos..start + open.len()]);
            pos = start + open.len();
            continue;
        }
        out.push_str(&html[pos..start]);
        pos = match lower[start..].find(&close) {
            Some(e) => start + e + close.len(),
            None => html.len(),
        };
    }
    out.push_str(&html[pos..]);
    out
}

fn audio_ok(url: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(url).ok()?;
    let host = parsed.host_str()?;
    let voa = host == "voanews.com"
        || host.ends_with(".voanews.com")
        || host == "voanews.eu"
        || host.ends_with(".voanews.eu");
    (parsed.scheme() == "https" && voa && parsed.path().to_ascii_lowercase().ends_with(".mp3"))
        .then(|| url.to_string())
}

fn is_wire_credit(text: &str) -> bool {
    let lower = text.to_lowercase();
    ["(ap)", "(reuters)", "associated press", "reuters"]
        .iter()
        .any(|k| lower.contains(k))
}

/// Only the article's own paragraphs and figures: scripts, quizzes and glossary are left out.
fn parse_voa_article(html: &str) -> Result<Article, Reject> {
    let start = html.find("id=\"article-content\"").ok_or(Reject::NoBody)?;
    let end = html[start..]
        .find("footer-toolbar")
        .map_or(html.len(), |e| start + e);
    let region = &html[start..end];
    let audio_url = region.find("<source").and_then(|i| {
        let tag = &region[i..];
        let tag = &tag[..tag.find('>').unwrap_or(tag.len())];
        let src = tag.split("src=\"").nth(1)?.split('"').next()?;
        audio_ok(&unescape(src))
    });
    let mut body = region.to_string();
    for tag in ["script", "style", "aside", "noscript", "audio", "video"] {
        body = remove_blocks(&body, tag);
    }
    let (mut body, pictures) = reading_image::mark_figures(&body);
    for tag in ["figure", "figcaption"] {
        body = remove_blocks(&body, tag);
    }
    if let Some(i) = body.find("Words in This Story") {
        body.truncate(i);
    }
    let body = body
        .replace("<br>", " ")
        .replace("<br/>", " ")
        .replace("<br />", " ");
    let mut paragraphs = vec![];
    let mut figures = vec![];
    let mut pos = 0;
    while let Some(i) = body[pos..].find("<p") {
        let tag_at = pos + i;
        let after = body.as_bytes().get(tag_at + 2).copied();
        let Some(open_end) = body[tag_at..].find('>').map(|e| tag_at + e) else {
            break;
        };
        pos = open_end + 1;
        if !matches!(after, Some(b'>' | b' ' | b'\n' | b'\t')) {
            continue;
        }
        let close = body[pos..].find("</p>").map_or(body.len(), |e| pos + e);
        let attrs = &body[tag_at..open_end];
        let inner = &body[pos..close];
        pos = close;
        if let Some(n) = attrs.split("data-figure=\"").nth(1) {
            let n = n.split('"').next().and_then(|n| n.parse::<usize>().ok());
            if let Some(picture) = n.and_then(|n| pictures.get(n)) {
                figures.push((paragraphs.len(), picture.clone()));
            }
            continue;
        }
        if attrs.contains("caption") || attrs.contains("ta-c") {
            continue;
        }
        let text = unescape(&strip_tags(inner))
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if text.starts_with("____") {
            break;
        }
        if text.chars().count() >= 3 {
            paragraphs.push(text);
        }
    }
    if paragraphs.iter().any(|p| is_wire_credit(p)) {
        return Err(Reject::Wire);
    }
    if paragraphs.iter().map(|p| tokens(p).len()).sum::<usize>() < MIN_WORDS {
        return Err(Reject::NoBody);
    }
    let h1 = html.find("<h1").and_then(|i| {
        let rest = &html[i..];
        let open = rest.find('>')? + 1;
        Some(rest[open..open + rest[open..].find("</h1>")?].to_string())
    });
    let title = h1
        .map(|t| clip(&unescape(&strip_tags(&t)), 200))
        .filter(|t| !t.is_empty())
        .or_else(|| tag_text(html, "title").map(|t| clip(&t, 200)))
        .unwrap_or_default();
    Ok(Article {
        title,
        paragraphs,
        audio_url,
        figures,
        og_image: reading_image::og_image(html),
    })
}

// ---------------------------------------------------------------- Gutenberg texts

/// Tăng khi heuristic chia chương đổi: sách đã lưu với số thấp hơn sẽ được chia lại từ văn bản gốc.
const SPLITTER_VERSION: i64 = 2;
const MIN_CHAPTER_WORDS: usize = 150;
const MAX_CHAPTER_WORDS: usize = 8000;
const PART_WORDS: usize = 6000;

const SKIP_TITLES: [&str; 11] = [
    "CONTENTS",
    "TABLE OF CONTENTS",
    "ILLUSTRATIONS",
    "LIST OF ILLUSTRATIONS",
    "ILLUSTRATION",
    "PAGE",
    "THE END",
    "END",
    "FINIS",
    "ADVERTISEMENTS",
    "THE FIRST BOOK",
];

/// Một khối văn bản giữa hai dòng trống, kèm số dòng trống liền trước/sau (tiêu đề thường cách 2 dòng trở lên).
#[derive(Clone, Debug)]
struct Block {
    lines: Vec<String>,
    before: usize,
    after: usize,
}

impl Block {
    fn flat(&self) -> String {
        self.lines.join(" ")
    }
    fn words(&self) -> usize {
        self.lines
            .iter()
            .map(|l| l.split_whitespace().count())
            .sum()
    }
}

/// Header của Project Gutenberg ghi rõ sách còn bản quyền (không thuộc phạm vi công cộng).
fn copyrighted(raw: &str) -> bool {
    let head: String = raw
        .lines()
        .take(80)
        .collect::<Vec<_>>()
        .join("\n")
        .to_lowercase();
    head.contains("copyrighted project gutenberg")
        || head.contains("copyright status: copyrighted")
        || head.contains("copyright status: not public domain")
}

/// Body blocks with the licence header/footer and brand mentions removed.
fn gutenberg_blocks(raw: &str) -> Vec<Block> {
    let text = raw.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let lines: Vec<&str> = text.lines().collect();
    let marker = |l: &str, word: &str| {
        let u = l.to_uppercase();
        u.starts_with("***") && u.contains(word) && u.contains("PROJECT GUTENBERG")
    };
    let first = lines
        .iter()
        .position(|l| marker(l, "START OF"))
        .map_or(0, |i| i + 1);
    let last = lines
        .iter()
        .rposition(|l| marker(l, "END OF"))
        .filter(|&i| i >= first)
        .unwrap_or(lines.len());
    let body: Vec<&str> = lines[first..last].iter().map(|l| l.trim()).collect();
    let mut blocks: Vec<Block> = vec![];
    let mut current: Vec<String> = vec![];
    let (mut blanks, mut start) = (0usize, 0usize);
    for line in body.iter().copied().chain([""]) {
        if line.is_empty() {
            if !current.is_empty() {
                blocks.push(Block {
                    lines: std::mem::take(&mut current),
                    before: start,
                    after: 0,
                });
                blanks = 0;
            }
            blanks += 1;
        } else {
            if current.is_empty() {
                start = blanks;
                if let Some(p) = blocks.last_mut() {
                    p.after = blanks;
                }
            }
            current.push(line.replace('_', ""));
        }
    }
    let blocks = strip_brackets(blocks);
    let mut blocks: Vec<Block> = blocks
        .into_iter()
        .enumerate()
        .filter(|(i, b)| {
            let joined = b.flat().to_lowercase();
            let brand = joined.contains("project gutenberg")
                || joined.contains("gutenberg.org")
                || joined.contains("gutenberg-tm")
                || joined.contains("gutenberg™");
            let front = *i < 40
                && [
                    "produced by",
                    "transcribed from",
                    "e-text prepared",
                    "etext prepared",
                    "transcriber",
                ]
                .iter()
                .any(|p| joined.starts_with(p));
            let upper = b.flat().to_uppercase();
            let noise = joined.starts_with("[illustration")
                || joined.starts_with("[picture")
                || joined.starts_with("[footnote")
                || joined.starts_with("illustration:")
                || ["PAGE", "ILLUSTRATION", "ILLUSTRATIONS"].contains(&upper.trim_matches('.'))
                || b.lines.len() == 1 && joined.bytes().all(|c| c.is_ascii_digit());
            !(brand || front || noise)
        })
        .map(|(_, b)| b)
        .collect();
    // Mục lục dạng danh sách dài các dòng ngắn không dấu chấm ở đầu sách.
    let mut idx = 0;
    blocks.retain(|b| {
        idx += 1;
        !(idx <= 80 && b.lines.len() >= 5 && is_contents_list(b))
    });
    // Quảng cáo sách khác sau "THE END"/"FINIS" ở cuối sách.
    let n = blocks.len();
    if let Some(end) = blocks.iter().rposition(|b| {
        let t = b.flat().to_uppercase();
        ["THE END", "FINIS", "END"].contains(&t.trim_matches(|c: char| !c.is_alphabetic()))
    }) && end * 100 > n * 85
    {
        blocks.truncate(end);
    }
    blocks
}

/// "[Illustration: ...]" / "[Footnote ...]" kéo dài qua nhiều khối: bỏ cả cụm, nhưng giữ lại tiêu đề chương
/// bị nhét trong ngoặc ("Chapter I.]").
fn strip_brackets(blocks: Vec<Block>) -> Vec<Block> {
    let mut out = Vec::with_capacity(blocks.len());
    let (mut depth, mut skipped) = (0i32, 0);
    for mut b in blocks {
        let flat = b.flat();
        let low = flat.to_lowercase();
        if depth == 0
            && !(low.starts_with("[illustration")
                || low.starts_with("[picture")
                || low.starts_with("[footnote"))
        {
            out.push(b);
            continue;
        }
        let opens = flat.matches('[').count() as i32;
        let closes = flat.matches(']').count() as i32;
        depth += opens - closes;
        skipped += 1;
        if depth <= 0 || skipped > 6 {
            let inner = flat.trim_end_matches(']').trim().to_string();
            if depth <= 0
                && opens == 0
                && (marker_word(&inner).is_some() || bare_roman(&inner).is_some())
            {
                let last = b.lines.len() - 1;
                b.lines[last] = b.lines[last].trim_end_matches(']').trim().to_string();
                out.push(b);
            }
            (depth, skipped) = (0, 0);
        }
    }
    out
}

fn is_contents_list(b: &Block) -> bool {
    // Mục lục có số trang cuối dòng ("The Happy Prince    1").
    if b.lines.len() >= 5
        && b.lines
            .iter()
            .filter(|l| {
                l.ends_with(|c: char| c.is_ascii_digit()) && l.split_whitespace().count() <= 12
            })
            .count()
            * 10
            >= b.lines.len() * 6
    {
        return true;
    }
    // Mục lục có dòng chấm dẫn ". . . . 11".
    if b.lines.iter().filter(|l| l.contains(" . . ")).count() * 10 >= b.lines.len() * 3 {
        return true;
    }
    let short = b
        .lines
        .iter()
        .filter(|l| l.split_whitespace().count() <= 10 && !l.ends_with(['.', ',', ';', '!', '?']))
        .count();
    short * 10 >= b.lines.len() * 8
        && b.lines.iter().filter(|l| marker_word(l).is_some()).count() * 2 >= b.lines.len()
        || short == b.lines.len() && b.lines.len() >= 12
}

fn roman_value(token: &str) -> Option<u32> {
    if !roman(token) {
        return None;
    }
    let val = |c: u8| match c {
        b'I' => 1,
        b'V' => 5,
        b'X' => 10,
        b'L' => 50,
        b'C' => 100,
        b'D' => 500,
        _ => 1000,
    };
    let b = token.as_bytes();
    let value = (0..b.len())
        .map(|i| {
            let v = val(b[i]) as i64;
            if b.get(i + 1).is_some_and(|&n| val(n) as i64 > v) {
                -v
            } else {
                v
            }
        })
        .sum::<i64>()
        .max(0) as u32;
    // Chỉ nhận số La Mã chuẩn ("CIVIL" hay "MIX" không phải số).
    (to_roman(value) == token).then_some(value)
}

fn to_roman(mut v: u32) -> String {
    let mut out = String::new();
    for (n, s) in [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ] {
        while v >= n {
            out.push_str(s);
            v -= n;
        }
    }
    out
}

fn roman(token: &str) -> bool {
    !token.is_empty() && token.bytes().all(|b| b"IVXLCDM".contains(&b))
}

/// "twenty-first", "Three", "LAST" -> số thứ tự.
fn word_value(token: &str) -> Option<u32> {
    const W: &str = "one 1 two 2 three 3 four 4 five 5 six 6 seven 7 eight 8 nine 9 ten 10 eleven 11 twelve 12 thirteen 13 fourteen 14 fifteen 15 sixteen 16 seventeen 17 eighteen 18 nineteen 19 twenty 20 thirty 30 forty 40 fifty 50 sixty 60 seventy 70 eighty 80 ninety 90 first 1 second 2 third 3 fourth 4 fifth 5 sixth 6 seventh 7 eighth 8 ninth 9 tenth 10 eleventh 11 twelfth 12 thirteenth 13 fourteenth 14 fifteenth 15 sixteenth 16 seventeenth 17 eighteenth 18 nineteenth 19 twentieth 20 thirtieth 30 fortieth 40 last 99";
    let part = |p: &str| {
        let mut it = W.split_whitespace();
        while let (Some(w), Some(v)) = (it.next(), it.next()) {
            if w == p {
                return v.parse::<u32>().ok();
            }
        }
        None
    };
    let t = token.to_lowercase();
    match t.split_once('-') {
        Some((a, b)) => Some(part(a)? + part(b)?),
        None => part(&t),
    }
}

/// Số ở dạng La Mã, chữ số hoặc chữ ("IV", "12", "Twenty-one").
fn number_value(token: &str) -> Option<u32> {
    let n = token.trim_end_matches(['.', ':', ',']);
    roman_value(&n.to_uppercase())
        .filter(|_| n == n.to_uppercase() || n.len() > 1)
        .or_else(|| {
            (!n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
                .then(|| n.parse().ok())
                .flatten()
        })
        .or_else(|| word_value(n))
}

const MINOR_KINDS: [&str; 7] = [
    "chapter",
    "stave",
    "adventure",
    "story",
    "letter",
    "section",
    "act",
];
const MAJOR_KINDS: [&str; 3] = ["book", "part", "volume"];

/// "CHAPTER I. Title", "Book Two", "PART 3: Title" -> (là phần lớn?, khóa, số từ của phần tiêu đề sau số).
fn marker_word(line: &str) -> Option<(bool, String, usize)> {
    let line = line.trim().replace("--", " — ");
    if line.is_empty() || line.chars().count() > 90 {
        return None;
    }
    let mut parts = line.split_whitespace();
    let kind = parts.next()?.trim_end_matches(['.', ':']).to_lowercase();
    let major = MAJOR_KINDS.contains(&kind.as_str());
    if !major && !MINOR_KINDS.contains(&kind.as_str()) {
        return None;
    }
    let mut n = parts.next()?;
    // "Book the First" / "Part the Second".
    if n.eq_ignore_ascii_case("the") {
        n = parts.next()?;
    }
    let value = number_value(n)?;
    let rest = parts.count();
    let tail = line.rsplit_once(' ').map_or("", |(_, t)| t);
    if rest > 12 || (rest > 3 && tail.ends_with(['.', ',', ';']) && !tail.ends_with("..")) {
        return None;
    }
    Some((major, format!("{kind}:{value}"), rest))
}

/// "IV." / "XII" đứng riêng. "I" trơn chỉ nhận khi có dấu chấm.
fn bare_roman(line: &str) -> Option<u32> {
    let line = line.trim();
    if line.split_whitespace().count() != 1 {
        return None;
    }
    let t = line.trim_end_matches(['.', ':']);
    (t.len() >= 2 || line.ends_with('.'))
        .then(|| roman_value(t))
        .flatten()
}

/// Như bare_roman nhưng nhận cả "I", "V", "X" trơn (chỉ dùng khi ngay sau có tên chương).
fn loose_roman(line: &str) -> Option<u32> {
    let t = line.trim();
    (t.split_whitespace().count() == 1)
        .then(|| roman_value(t.trim_end_matches(['.', ':'])))
        .flatten()
}

/// "IV. The Machine", "12. Title" trên một dòng.
fn roman_title(line: &str) -> Option<(u32, String)> {
    let line = line.trim();
    let (first, rest) = line.split_once(' ')?;
    let value = if first.ends_with('.') || first.len() >= 2 {
        let t = first.trim_end_matches(['.', ':']);
        roman_value(t).or_else(|| {
            (first.ends_with('.') && !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()))
                .then(|| t.parse().ok())
                .flatten()
        })?
    } else {
        return None;
    };
    let rest = rest.trim();
    let words = rest.split_whitespace().count();
    let starts = rest
        .chars()
        .next()
        .is_some_and(|c| c.is_uppercase() || c == '“' || c == '"');
    (starts && words <= 12 && !rest.ends_with(['.', ',', ';', ':'])).then(|| (value, rest.into()))
}

fn is_marker(line: &str) -> bool {
    marker_word(line).is_some() || bare_roman(line).is_some()
}

fn is_caps_title(line: &str) -> bool {
    let line = line.trim();
    let letters = line.chars().filter(|c| c.is_alphabetic()).count();
    letters >= 3
        && line.chars().count() <= 60
        && line.split_whitespace().count() <= 8
        && !line.chars().any(|c| c.is_lowercase() || c.is_ascii_digit())
        && !line.ends_with(['.', ',', ';', '!', '?', ':'])
}

fn bare_title(line: &str) -> bool {
    line.split_whitespace().count() <= 10 && !line.ends_with(['.', '!', '?', ',', ';', '"', '”'])
}

fn norm(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

struct Chapter {
    title: String,
    paras: Vec<String>,
}

fn word_count(paras: &[String]) -> usize {
    paras.iter().map(|p| p.split_whitespace().count()).sum()
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Chapter,
    Major,
    RomanTitle,
    Roman,
    Spaced,
}

#[derive(Debug)]
struct Head {
    at: usize,
    span: usize,
    kind: Kind,
    key: String,
    title: String,
}

/// Khối ngắn, không dấu chấm cuối: có thể là tiêu đề đứng sau "CHAPTER I." hay số La Mã.
fn titleish(b: &Block) -> bool {
    let flat = b.flat();
    b.lines.len() <= 2
        && b.words() <= 10
        && bare_title(&flat)
        && flat.chars().filter(|c| c.is_alphabetic()).count() >= 2
        && !is_marker(&flat)
}

/// Tiêu đề đứng riêng (cách 2 dòng trống) hoặc dòng toàn chữ hoa; chấp nhận dấu chấm cuối ("The Happy Prince.")
/// và dấu ngoặc kép bao quanh ("Rikki-Tikki-Tavi") khi đúng dạng Title Case.
fn spaced_title(b: &Block, flat: &str) -> bool {
    let wrapped = flat.starts_with(['“', '"']) && flat.ends_with(['”', '"']);
    let core = if wrapped {
        flat.trim_matches(['“', '”', '"'])
    } else {
        flat
    };
    let Some(first) = core.chars().next() else {
        return false;
    };
    let letters = core.chars().filter(|c| c.is_alphabetic()).count();
    let words = core.split_whitespace().count();
    let long: Vec<&str> = core
        .split_whitespace()
        .filter(|w| w.trim_matches(|c: char| !c.is_alphabetic()).len() > 3)
        .collect();
    let title_case = !long.is_empty()
        && long.iter().all(|w| {
            w.trim_start_matches(['“', '('])
                .chars()
                .next()
                .is_some_and(char::is_uppercase)
        });
    let period = core.ends_with('.') && words <= 7 && title_case;
    let spaced = b.before >= 2 && b.after >= 2 || b.before >= 3;
    b.lines.len() <= 2
        && b.words() <= 12
        && letters >= 3
        && first.is_alphabetic()
        && (words < 3 || core.split_whitespace().collect::<HashSet<_>>().len() > 1)
        && !core.ends_with([',', ';', ':', '’'])
        && (period || !core.ends_with('.'))
        && !core.contains(". ")
        && (wrapped || !flat.ends_with('”'))
        && (spaced && first.is_uppercase() || b.lines.len() == 1 && is_caps_title(core))
}

fn head_at(blocks: &[Block], i: usize) -> Option<Head> {
    let b = &blocks[i];
    let flat = b.flat();
    let next = blocks.get(i + 1).filter(|n| n.before >= 1);
    if b.lines.len() <= 4
        && b.words() <= 30
        && let Some((major, key, rest)) = marker_word(&b.lines[0])
    {
        let (title, span) = match next {
            Some(n) if rest == 0 && b.lines.len() == 1 && titleish(n) => {
                (format!("{flat} {}", n.flat()), 2)
            }
            _ => (flat, 1),
        };
        return Some(Head {
            at: i,
            span,
            kind: if major { Kind::Major } else { Kind::Chapter },
            key,
            title,
        });
    }
    // "I." và tên chương ở dòng kế tiếp trong cùng một khối.
    if b.lines.len() == 2
        && let Some(v) = loose_roman(&b.lines[0])
        && bare_title(&b.lines[1])
        && b.lines[1].chars().any(char::is_alphabetic)
    {
        return Some(Head {
            at: i,
            span: 1,
            kind: Kind::RomanTitle,
            key: format!("rt:{v}"),
            title: flat,
        });
    }
    if b.lines.len() == 1
        && let Some(v) = bare_roman(&flat)
    {
        return Some(match next.filter(|n| titleish(n)) {
            Some(n) => Head {
                at: i,
                span: 2,
                kind: Kind::RomanTitle,
                key: format!("rt:{v}"),
                title: format!("{flat} {}", n.flat()),
            },
            None => Head {
                at: i,
                span: 1,
                kind: Kind::Roman,
                key: format!("r:{v}"),
                title: flat,
            },
        });
    }
    // "I", "V", "X" trơn chỉ hợp lệ khi ngay sau là một tiêu đề.
    if b.lines.len() == 1
        && let Some(v) = loose_roman(&flat)
        && let Some(n) = next.filter(|n| titleish(n))
    {
        return Some(Head {
            at: i,
            span: 2,
            kind: Kind::RomanTitle,
            key: format!("rt:{v}"),
            title: format!("{flat} {}", n.flat()),
        });
    }
    if b.lines.len() <= 2
        && b.words() <= 14
        && let Some((v, _)) =
            roman_title(&b.lines[0]).filter(|_| b.lines.len() == 1 || bare_title(&b.lines[1]))
    {
        return Some(Head {
            at: i,
            span: 1,
            kind: Kind::RomanTitle,
            key: format!("rt:{v}"),
            title: flat,
        });
    }
    // Ba mảnh chữ hoa liền nhau ("TRESPASSERS / WILL BE / PROSECUTED") là biển báo, không phải tiêu đề.
    let fragment = |k: Option<&Block>| {
        k.is_some_and(|k| k.lines.len() == 1 && k.words() <= 3 && is_caps_title(&k.lines[0]))
    };
    let run = |range: &mut dyn Iterator<Item = Option<&Block>>| {
        range.take_while(|k| fragment(*k)).count()
    };
    let sign = fragment(Some(b))
        && 1 + run(&mut (1..=3).map(|k| i.checked_sub(k).and_then(|p| blocks.get(p))))
            + run(&mut (1..=3).map(|k| blocks.get(i + k)))
            >= 3;
    if !sign && spaced_title(b, &flat) {
        return Some(Head {
            at: i,
            span: 1,
            kind: Kind::Spaced,
            key: norm(&flat),
            title: flat,
        });
    }
    None
}

/// Dãy số La Mã tăng dần (thừa nhận vài lỗi đánh số trong bản gốc).
fn sequential(heads: &[&Head]) -> bool {
    let vals: Vec<i64> = heads
        .iter()
        .filter_map(|h| h.key.rsplit(':').next()?.parse().ok())
        .collect();
    let steps = vals.len().saturating_sub(1);
    steps >= 2 && vals.windows(2).filter(|w| w[1] == w[0] + 1).count() * 10 >= steps * 6
}

fn split_chapters(blocks: Vec<Block>, doc_title: &str) -> Vec<Chapter> {
    let mut heads: Vec<Head> = vec![];
    let mut i = 0;
    while i < blocks.len() {
        match head_at(&blocks, i) {
            Some(h) => {
                i += h.span;
                heads.push(h);
            }
            None => i += 1,
        }
    }
    // Tiêu đề lặp lại ở phần sau và gần như không có nội dung giữa chừng là mục lục.
    let toc: Vec<bool> = (0..heads.len())
        .map(|h| {
            heads.get(h + 1).is_some_and(|nx| {
                let body: usize = blocks[heads[h].at + heads[h].span..nx.at]
                    .iter()
                    .map(Block::words)
                    .sum();
                body < 60 && heads[h + 1..].iter().any(|o| o.key == heads[h].key)
            })
        })
        .collect();
    let mut k = 0;
    heads.retain(|_| {
        k += 1;
        !toc[k - 1]
    });
    let of = |kind: Kind| heads.iter().filter(|h| h.kind == kind).collect::<Vec<_>>();
    let chosen = if of(Kind::Chapter).len() >= 3 {
        Some(Kind::Chapter)
    } else if of(Kind::RomanTitle).len() >= 3
        && sequential(&of(Kind::RomanTitle))
        && of(Kind::RomanTitle).len() * 2 >= of(Kind::Spaced).len()
    {
        Some(Kind::RomanTitle)
    } else if of(Kind::Roman).len() >= 3
        && sequential(&of(Kind::Roman))
        && of(Kind::Roman).len() * 2 >= of(Kind::Spaced).len()
    {
        Some(Kind::Roman)
    } else if of(Kind::Spaced).len() >= 3 {
        Some(Kind::Spaced)
    } else if of(Kind::Major).len() >= 2 {
        Some(Kind::Major)
    } else {
        None
    };
    let all: Vec<String> = blocks.iter().map(Block::flat).collect();
    let Some(chosen) = chosen else {
        return chunk(all, doc_title);
    };
    let mut chapters: Vec<Chapter> = vec![];
    let mut cur = Chapter {
        title: String::new(),
        paras: vec![],
    };
    let mut cur_major = false;
    let mut cursor = 0;
    for h in heads
        .iter()
        .filter(|h| h.kind == chosen || h.kind == Kind::Major)
    {
        cur.paras
            .extend(blocks[cursor..h.at].iter().map(Block::flat));
        cursor = h.at + h.span;
        if cur.paras.is_empty() && !cur.title.is_empty() {
            // Hai tiêu đề liền nhau: phần lớn ("PART ONE") được ghép với chương sau nó.
            cur.title = if cur_major {
                format!("{} — {}", cur.title, h.title)
            } else {
                h.title.clone()
            };
            cur_major = h.kind == Kind::Major;
            continue;
        }
        if !cur.paras.is_empty() {
            chapters.push(std::mem::replace(
                &mut cur,
                Chapter {
                    title: String::new(),
                    paras: vec![],
                },
            ));
        }
        cur.title = h.title.clone();
        cur_major = h.kind == Kind::Major;
    }
    cur.paras.extend(blocks[cursor..].iter().map(Block::flat));
    if !cur.paras.is_empty() {
        chapters.push(cur);
    }
    chapters.retain(|c| {
        let t = c.title.to_uppercase();
        !(SKIP_TITLES.contains(&t.trim_matches(|ch: char| !ch.is_alphabetic()))
            || t.contains("TRANSCRIBER")
            || t.contains("PREPARER"))
    });
    // Tiêu đề Spaced gần như không có nội dung là dòng mục lục/trang bìa, không phải truyện.
    if chosen == Kind::Spaced {
        chapters.retain(|c| word_count(&c.paras) >= 20 || c.title.is_empty());
    }
    while chapters.len() >= 4 && word_count(&chapters[0].paras) < 40 {
        chapters.remove(0);
    }
    // Trang bìa, lời đề tặng trước chương đầu không đáng thành chương riêng.
    if chapters.len() >= 3 && chapters[0].title.is_empty() && word_count(&chapters[0].paras) < 400 {
        chapters.remove(0);
    }
    let chapters = merge_small(chapters);
    let chapters = split_long(chapters);
    if chapters.len() < 2 || chapters.len() > MAX_CHAPTERS {
        return chunk(all, doc_title);
    }
    chapters
        .into_iter()
        .map(|mut c| {
            if c.title.is_empty() {
                c.title = front_title(&c.paras);
            }
            c.title = clip(&c.title, 120);
            c
        })
        .collect()
}

/// Phần trước chương đầu: lấy tên "Preface"/"Introduction"... nếu có, không thì "Mở đầu".
fn front_title(paras: &[String]) -> String {
    paras
        .iter()
        .take(12)
        .map(|p| p.trim_matches(|c: char| !c.is_alphabetic()).to_lowercase())
        .find_map(|p| {
            ["preface", "introduction", "foreword", "prologue", "prelude"]
                .contains(&p.as_str())
                .then(|| format!("{}{}", p[..1].to_uppercase(), &p[1..]))
        })
        .unwrap_or_else(|| "Mở đầu".into())
}

/// Chương dưới MIN_CHAPTER_WORDS gộp với chương kế tiếp (tên chương gộp được chèn vào đầu nội dung).
fn merge_small(chapters: Vec<Chapter>) -> Vec<Chapter> {
    let mut groups: Vec<Vec<Chapter>> = vec![];
    let (mut group, mut words) = (vec![], 0);
    for c in chapters {
        words += word_count(&c.paras);
        group.push(c);
        if words >= MIN_CHAPTER_WORDS {
            groups.push(std::mem::take(&mut group));
            words = 0;
        }
    }
    if !group.is_empty() {
        match groups.last_mut() {
            Some(last) => last.extend(group),
            None => groups.push(group),
        }
    }
    groups
        .into_iter()
        .map(|mut g| {
            if g.len() == 1 {
                return g.remove(0);
            }
            let (first, last) = (g[0].title.clone(), g[g.len() - 1].title.clone());
            let title = match (g.len(), first.is_empty()) {
                (_, true) => last,
                (2, _) => format!("{first} · {last}"),
                _ => format!("{first} … {last}"),
            };
            let mut paras = vec![];
            for c in g {
                if !c.title.is_empty() {
                    paras.push(c.title);
                }
                paras.extend(c.paras);
            }
            Chapter { title, paras }
        })
        .collect()
}

/// Chương quá dài chia đều thành các phần ở ranh giới đoạn văn.
fn split_long(chapters: Vec<Chapter>) -> Vec<Chapter> {
    let mut out = vec![];
    for c in chapters {
        let w = word_count(&c.paras);
        if w <= MAX_CHAPTER_WORDS {
            out.push(c);
            continue;
        }
        let parts = w.div_ceil(PART_WORDS);
        let target = w / parts;
        let (mut cur, mut n, mut idx) = (vec![], 0, 1);
        let total = c.paras.len();
        for (i, p) in c.paras.into_iter().enumerate() {
            n += p.split_whitespace().count();
            cur.push(p);
            if n >= target && idx < parts && i + 1 < total {
                out.push(Chapter {
                    title: format!("{} (phần {idx})", c.title),
                    paras: std::mem::take(&mut cur),
                });
                (n, idx) = (0, idx + 1);
            }
        }
        out.push(Chapter {
            title: format!("{} (phần {idx})", c.title),
            paras: cur,
        });
    }
    out
}

/// Fallback when no headings are found: blocks of roughly CHUNK_WORDS words, cut at paragraph ends.
fn chunk(paras: Vec<String>, doc_title: &str) -> Vec<Chapter> {
    if word_count(&paras) <= CHUNK_WORDS * 3 / 2 {
        return vec![Chapter {
            title: clip(doc_title, 120),
            paras,
        }];
    }
    let mut out: Vec<Chapter> = vec![];
    let (mut cur, mut n) = (vec![], 0);
    for p in paras {
        n += p.split_whitespace().count();
        cur.push(p);
        if n >= CHUNK_WORDS {
            out.push(Chapter {
                title: format!("Phần {}", out.len() + 1),
                paras: std::mem::take(&mut cur),
            });
            n = 0;
        }
    }
    if !cur.is_empty() {
        // Đoạn cuối quá ngắn thì nhập vào phần trước.
        match out.last_mut() {
            Some(last) if word_count(&cur) < MIN_CHAPTER_WORDS => last.paras.extend(cur),
            _ => out.push(Chapter {
                title: format!("Phần {}", out.len() + 1),
                paras: cur,
            }),
        }
    }
    out
}

// ---------------------------------------------------------------- level estimate and lookup

/// Dạng gốc có thể có của một từ chia: -s/-es/-ies/-ed/-ied/-ing, gồm cả trường hợp gấp đôi phụ âm.
fn base_forms(word: &str) -> Vec<String> {
    let w = word
        .trim_matches(|c: char| !c.is_alphabetic())
        .to_lowercase()
        .replace('’', "'");
    let w = w.strip_suffix("'s").unwrap_or(&w).to_string();
    let mut out = vec![w.clone()];
    let n = w.chars().count();
    let undouble = |stem: &str| {
        let b = stem.as_bytes();
        (b.len() >= 3 && b[b.len() - 1] == b[b.len() - 2] && !b"aeiou".contains(&b[b.len() - 1]))
            .then(|| stem[..stem.len() - 1].to_string())
    };
    let mut add = |c: String| {
        if c.chars().count() >= 2 && !out.contains(&c) {
            out.push(c);
        }
    };
    if n > 4 && w.ends_with("ies") {
        add(format!("{}y", &w[..w.len() - 3]));
    }
    if n > 4 && w.ends_with("ied") {
        add(format!("{}y", &w[..w.len() - 3]));
    }
    if n > 3 && w.ends_with("es") {
        add(w[..w.len() - 2].to_string());
    }
    if n > 3 && w.ends_with('s') && !w.ends_with("ss") {
        add(w[..w.len() - 1].to_string());
    }
    if n > 3 && w.ends_with("ed") {
        let stem = &w[..w.len() - 2];
        add(stem.to_string());
        add(format!("{stem}e"));
        if let Some(u) = undouble(stem) {
            add(u);
        }
    }
    if n > 4 && w.ends_with("ing") {
        let stem = &w[..w.len() - 3];
        add(stem.to_string());
        add(format!("{stem}e"));
        if let Some(u) = undouble(stem) {
            add(u);
        }
    }
    out
}

fn familiar_words(lib: &Library) -> HashSet<String> {
    let alpha = |t: &str| t.chars().all(|c| c.is_alphabetic());
    let mut set: HashSet<String> = COMMON.split_whitespace().map(String::from).collect();
    set.extend(
        lib.words
            .iter()
            .map(|w| w.word.to_lowercase())
            .filter(|w| alpha(w)),
    );
    set.extend(
        lib.course_words
            .iter()
            .map(|w| w.term.to_lowercase())
            .filter(|w| alpha(w)),
    );
    set
}

/// Cách tính cấp độ: ngưỡng điểm lớp học (Flesch-Kincaid) cho A2/B1/B2.
const GRADE_CUTS: [f64; 3] = [5.0, 8.0, 11.0];

fn syllable_count(word: &str) -> usize {
    let w = word.to_lowercase();
    let mut groups = 0;
    let mut prev = false;
    for c in w.chars() {
        let v = "aeiouy".contains(c);
        if v && !prev {
            groups += 1;
        }
        prev = v;
    }
    if w.ends_with('e') && !w.ends_with("le") && groups > 1 {
        groups -= 1;
    }
    groups.max(1)
}

/// (nhãn, độ dài câu TB, tỉ lệ từ ngoài vốn từ quen thuộc). Chỉ là ước lượng thô.
fn estimate_level(paras: &[String], familiar: &HashSet<String>) -> (&'static str, f64, f64) {
    let (mut words, mut sentences, mut counted, mut rare) = (0usize, 0usize, 0usize, 0usize);
    let (mut syllables, mut alpha_words) = (0usize, 0usize);
    let mut sentence_start = true;
    'outer: for p in paras {
        for w in p.split_whitespace() {
            if words >= 50_000 {
                break 'outer;
            }
            words += 1;
            let core = w.trim_matches(|c: char| !c.is_alphanumeric());
            let alpha = !core.is_empty()
                && core
                    .chars()
                    .all(|c| c.is_alphabetic() || c == '\'' || c == '’' || c == '-');
            let name = core.chars().next().is_some_and(|c| c.is_uppercase()) && !sentence_start;
            if alpha {
                syllables += syllable_count(core);
                alpha_words += 1;
            }
            if alpha && core.chars().count() >= 3 && !name {
                counted += 1;
                let known = core.split('-').all(|part| {
                    part.chars().count() < 3
                        || base_forms(part).iter().any(|f| familiar.contains(f))
                });
                if !known {
                    rare += 1;
                }
            }
            sentence_start = w.ends_with(['.', '!', '?', '"', '”']);
            if w.trim_end_matches(['"', '”', '\'', '’', ')'])
                .ends_with(['.', '!', '?'])
            {
                sentences += 1;
            }
        }
    }
    if words == 0 {
        return ("", 0.0, 0.0);
    }
    let asl = words as f64 / sentences.max(1) as f64;
    let rr = rare as f64 / counted.max(1) as f64;
    // Flesch-Kincaid grade, nudged by how many words fall outside the familiar list.
    let grade = 0.39 * asl + 11.8 * syllables as f64 / alpha_words.max(1) as f64 - 15.59
        + 8.0 * (rr - 0.25);
    let label = if grade < GRADE_CUTS[0] {
        "A2"
    } else if grade < GRADE_CUTS[1] {
        "B1"
    } else if grade < GRADE_CUTS[2] {
        "B2"
    } else {
        "C1"
    };
    (
        label,
        (asl * 10.0).round() / 10.0,
        (rr * 1000.0).round() / 1000.0,
    )
}

struct Found {
    base: String,
    entry: Value,
    library: bool,
}

fn find_entry(lib: &Library, word: &str) -> Option<Found> {
    let forms = base_forms(word);
    for f in &forms {
        if let Some(w) = lib.word(f) {
            return Some(Found {
                base: w.word.clone(),
                entry: json!({"word":w.word,"ipa":w.ipa,"pos":w.pos,"meaning_vi":w.meaning_vi,"example":w.example,"example_vi":w.example_vi,"collocations":w.collocations,"source":"vocab"}),
                library: true,
            });
        }
    }
    for f in &forms {
        if let Some(w) = lib
            .course_words
            .iter()
            .find(|w| w.term.eq_ignore_ascii_case(f))
        {
            return Some(Found {
                base: w.term.clone(),
                entry: json!({"word":w.term,"ipa":w.ipa,"pos":w.part_of_speech,"meaning_vi":w.meaning_vi,"example":w.example_en,"example_vi":w.example_vi,"collocations":[],"source":"course"}),
                library: false,
            });
        }
    }
    None
}

// ---------------------------------------------------------------- Gutendex

#[derive(Debug, PartialEq)]
struct BookHit {
    source_id: String,
    title: String,
    author: String,
    downloads: i64,
    text_url: String,
    cover: Option<String>,
}

/// "Doyle, Arthur Conan" -> "Arthur Conan Doyle".
fn author_name(raw: &str) -> String {
    match raw.split_once(',') {
        Some((last, first)) if !first.contains(',') => format!("{} {}", first.trim(), last.trim()),
        _ => raw.trim().to_string(),
    }
}

fn parse_book(b: &Value) -> Option<BookHit> {
    let id = b["id"].as_u64()?;
    // Chỉ nhận sách đã rõ là hết bản quyền và có tiếng Anh.
    if b["copyright"].as_bool() != Some(false)
        || !b["languages"]
            .as_array()?
            .iter()
            .any(|l| l.as_str() == Some("en"))
    {
        return None;
    }
    let formats = b["formats"].as_object()?;
    let text_url = [
        "text/plain; charset=utf-8",
        "text/plain; charset=us-ascii",
        "text/plain",
    ]
    .iter()
    .find_map(|k| formats.get(*k).and_then(Value::as_str))?
    .to_string();
    Some(BookHit {
        source_id: id.to_string(),
        title: clip(b["title"].as_str()?, 150),
        author: clip(
            &author_name(b["authors"][0]["name"].as_str().unwrap_or("")),
            100,
        ),
        downloads: b["download_count"].as_i64().unwrap_or(0),
        text_url,
        cover: formats
            .get("image/jpeg")
            .and_then(Value::as_str)
            .map(str::to_string),
    })
}

fn parse_gutendex(v: &Value) -> Vec<BookHit> {
    v["results"]
        .as_array()
        .map(|a| a.iter().filter_map(parse_book).take(MAX_RESULTS).collect())
        .unwrap_or_default()
}

/// Ngôn ngữ khác tiếng Anh mà OPDS gắn vào cuối tiêu đề, ví dụ "Le tour du monde (French)".
const OTHER_LANGUAGES: [&str; 22] = [
    "French",
    "German",
    "Dutch",
    "Spanish",
    "Italian",
    "Portuguese",
    "Finnish",
    "Swedish",
    "Danish",
    "Norwegian",
    "Latin",
    "Greek",
    "Chinese",
    "Hungarian",
    "Polish",
    "Russian",
    "Catalan",
    "Esperanto",
    "Tagalog",
    "Czech",
    "Welsh",
    "Japanese",
];

/// ".../ebooks/1342.opds" -> "1342"; mục tác giả/chủ đề không phải sách nên bị loại.
fn opds_book_id(id: &str) -> Option<String> {
    let n = id.strip_suffix(".opds")?.rsplit_once("/ebooks/")?.1;
    (!n.is_empty() && n.len() <= 8 && n.bytes().all(|b| b.is_ascii_digit())).then(|| n.to_string())
}

/// Kết quả tìm kiếm OPDS (Atom) của Project Gutenberg. Feed không có cờ ngôn ngữ/bản quyền nên chỉ lọc
/// theo hậu tố ngôn ngữ trong tiêu đề; quyền được kiểm lại khi import (OPDS của sách + header tệp).
fn parse_opds_search(xml: &str, text_base: &str) -> Vec<BookHit> {
    let mut seen = HashSet::new();
    xml.split("<entry>")
        .skip(1)
        .filter_map(|entry| {
            let entry = entry.split("</entry>").next()?;
            let id = opds_book_id(&tag_text(entry, "id")?)?;
            let title = tag_text(entry, "title")?;
            let foreign = title.trim_end().strip_suffix(')').is_some_and(|t| {
                t.rsplit_once(" (")
                    .is_some_and(|(_, l)| OTHER_LANGUAGES.contains(&l))
            });
            if title.trim().is_empty() || foreign || !seen.insert(id.clone()) {
                return None;
            }
            Some(BookHit {
                text_url: format!("{text_base}/cache/epub/{id}/pg{id}.txt"),
                source_id: id,
                title: clip(title.trim(), 150),
                author: clip(
                    &opds_author(&tag_text(entry, "content").unwrap_or_default()),
                    100,
                ),
                downloads: 0,
                cover: None,
            })
        })
        .take(MAX_RESULTS)
        .collect()
}

/// Với mục không có tác giả, OPDS ghi số lượt tải ("1757 downloads") vào chỗ tên tác giả.
fn opds_author(content: &str) -> String {
    let t = content.trim();
    if t.ends_with(" downloads") && t.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        String::new()
    } else {
        t.to_string()
    }
}

struct OpdsBook {
    title: String,
    author: String,
    english: bool,
    text: bool,
    public: bool,
}

fn opds_fields(entry: &str, name: &str) -> Vec<String> {
    let tag = format!("<p>{name}:");
    entry
        .match_indices(&tag)
        .filter_map(|(i, _)| {
            let rest = &entry[i + tag.len()..];
            Some(unescape(strip_tags(&rest[..rest.find("</p>")?]).trim()))
        })
        .collect()
}

/// OPDS của một sách (`/ebooks/<id>.opds`): có ngôn ngữ, loại và dòng "Rights" của Project Gutenberg.
fn parse_opds_book(xml: &str) -> Option<OpdsBook> {
    let entry = xml.split("<entry>").nth(1)?.split("</entry>").next()?;
    let author = opds_fields(entry, "Author")
        .into_iter()
        .next()
        .map(|a| {
            let mut p = a.split(',').map(str::trim);
            match (p.next(), p.next()) {
                (Some(last), Some(first)) if !first.chars().any(|c| c.is_ascii_digit()) => {
                    format!("{first} {last}")
                }
                (Some(last), _) => last.to_string(),
                _ => String::new(),
            }
        })
        .unwrap_or_default();
    Some(OpdsBook {
        title: tag_text(entry, "title")?.trim().to_string(),
        author,
        english: opds_fields(entry, "Language")
            .iter()
            .any(|l| l.eq_ignore_ascii_case("english")),
        text: opds_fields(entry, "Category")
            .iter()
            .any(|c| c.eq_ignore_ascii_case("text")),
        public: opds_fields(entry, "Rights")
            .iter()
            .any(|r| r.to_lowercase().contains("public domain in the usa")),
    })
}

// ---------------------------------------------------------------- storage

struct NewDoc<'a> {
    kind: &'a str,
    source_id: &'a str,
    title: &'a str,
    author: &'a str,
    level: &'a str,
    level_source: &'a str,
    genre: &'a str,
    url: &'a str,
    audio_url: Option<&'a str>,
    source_note: &'a str,
    /// Replaces the stored body of a news article's chapter: paragraphs, figures, lead.
    body: Option<&'a [Value]>,
}

/// Returns (doc id, created). A concurrent import of the same source keeps the first copy.
fn store_doc(
    c: &mut Connection,
    d: &NewDoc,
    chapters: &[Chapter],
    est: (&str, f64, f64),
    raw: Option<&str>,
) -> Result<(i64, bool), ApiError> {
    let tx = c.transaction()?;
    let words: usize = chapters.iter().map(|ch| word_count(&ch.paras)).sum();
    let changed = tx.execute(
        "INSERT OR IGNORE INTO reading_docs(kind,source_id,title,author,level,level_source,est_level,avg_sentence,rare_ratio,genre,url,audio_url,source_note,chapter_count,words) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
        params![d.kind, d.source_id, d.title, d.author, d.level, d.level_source, est.0, est.1, est.2, d.genre, d.url, d.audio_url, d.source_note, chapters.len() as i64, words as i64],
    )?;
    if changed == 0 {
        let id = tx.query_row(
            "SELECT id FROM reading_docs WHERE kind=?1 AND source_id=?2",
            params![d.kind, d.source_id],
            |r| r.get(0),
        )?;
        return Ok((id, false));
    }
    let id = tx.last_insert_rowid();
    for (i, ch) in chapters.iter().enumerate() {
        let (count, body) = match d.body {
            // The lead picture is not a reading position.
            Some(body) => (
                body.iter().filter(|v| v["type"] != "lead").count(),
                serde_json::to_string(body)?,
            ),
            None => (ch.paras.len(), serde_json::to_string(&ch.paras)?),
        };
        tx.execute(
            "INSERT INTO reading_chapters(doc_id,idx,title,words,paragraphs,body_json) VALUES(?1,?2,?3,?4,?5,?6)",
            params![id, i as i64, ch.title, word_count(&ch.paras) as i64, count as i64, body],
        )?;
    }
    if let Some(raw) = raw {
        tx.execute(
            "INSERT INTO reading_raw(doc_id,splitter_version,text) VALUES(?1,?2,?3)",
            params![id, SPLITTER_VERSION, raw],
        )?;
    }
    tx.commit()?;
    Ok((id, true))
}

fn doc_meta(c: &Connection, id: i64) -> Result<Value, ApiError> {
    c.query_row(
        "SELECT id,kind,source_id,title,author,level,level_source,est_level,avg_sentence,rare_ratio,genre,url,audio_url,source_note,chapter_count,words,fetched_at FROM reading_docs WHERE id=?1",
        [id],
        |r| {
            Ok(json!({"id":r.get::<_,i64>(0)?,"kind":r.get::<_,String>(1)?,"source_id":r.get::<_,String>(2)?,"title":r.get::<_,String>(3)?,"author":r.get::<_,String>(4)?,"level":r.get::<_,String>(5)?,"level_estimated":r.get::<_,String>(6)? == "estimated","estimate":{"level":r.get::<_,String>(7)?,"avg_sentence":r.get::<_,f64>(8)?,"rare_ratio":r.get::<_,f64>(9)?,"note_vi":"Cấp độ chỉ là ước lượng theo độ dài câu và tỉ lệ từ ngoài vốn từ quen thuộc"},"genre":r.get::<_,String>(10)?,"url":r.get::<_,String>(11)?,"audio_url":r.get::<_,Option<String>>(12)?,"source_note":r.get::<_,String>(13)?,"chapter_count":r.get::<_,i64>(14)?,"words":r.get::<_,i64>(15)?,"fetched_at":r.get::<_,String>(16)?}))
        },
    )
    .optional()?
    .ok_or_else(ApiError::not_found)
}

fn doc_ids(c: &Connection, kind: &str) -> Result<HashMap<String, i64>, ApiError> {
    let mut st = c.prepare("SELECT source_id,id FROM reading_docs WHERE kind=?1")?;
    let rows = st.query_map([kind], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// (chapter count, paragraphs in that chapter) or 404/400 when the position does not exist.
fn check_position(c: &Connection, doc: i64, chapter: i64, paragraph: i64) -> Result<(), ApiError> {
    let paras: Option<i64> = c
        .query_row(
            "SELECT paragraphs FROM reading_chapters WHERE doc_id=?1 AND idx=?2",
            params![doc, chapter],
            |r| r.get(0),
        )
        .optional()?;
    match paras {
        None => Err(ApiError::not_found()),
        Some(n) if paragraph < 0 || paragraph >= n.max(1) => {
            Err(ApiError::bad_request("Vị trí đoạn văn không hợp lệ"))
        }
        Some(_) => Ok(()),
    }
}

fn saved_error(kind: &str) -> ApiError {
    ApiError(
        StatusCode::BAD_GATEWAY,
        if kind == "news" {
            NEWS_FAILED
        } else {
            BOOK_FAILED
        }
        .into(),
    )
}

// ---------------------------------------------------------------- news

#[derive(Deserialize)]
struct NewsQuery {
    feed: Option<String>,
    refresh: Option<String>,
}

fn news_items(c: &Connection, items: &[Value]) -> Result<Vec<Value>, ApiError> {
    let ids = doc_ids(c, "news")?;
    Ok(items
        .iter()
        .map(|i| {
            let doc = i["source_id"].as_str().and_then(|s| ids.get(s));
            let mut v = i.clone();
            v["doc_id"] = json!(doc);
            v["saved"] = json!(doc.is_some());
            v
        })
        .collect())
}

async fn news(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<NewsQuery>,
) -> Result<Json<Value>, ApiError> {
    let key = q.feed.as_deref().unwrap_or(FEEDS[0].0);
    let feed = FEEDS
        .iter()
        .find(|f| f.0 == key)
        .ok_or_else(|| ApiError::bad_request("Chuyên mục tin không hợp lệ"))?;
    let feeds: Vec<Value> = FEEDS
        .iter()
        .map(|f| json!({"key":f.0,"label":f.1}))
        .collect();
    let refresh = matches!(q.refresh.as_deref(), Some("1" | "true"));
    let cached = cache("news").get(key).cloned();
    let respond = |items: Vec<Value>,
                   stale: bool,
                   offline: bool|
     -> Result<Json<Value>, ApiError> {
        let c = s.db.conn();
        Ok(Json(
            json!({"feed":key,"label":feed.1,"feeds":feeds,"items":news_items(&c, &items)?,"stale":stale,"offline":offline,"source_note":NEWS_NOTE}),
        ))
    };
    if let Some((at, items)) = &cached
        && !refresh
        && at.elapsed() < NEWS_TTL
    {
        return respond(items.clone(), false, false);
    }
    throttle(u, "reading_news")?;
    let fetched = match reqwest::Url::parse(&format!("{}{}", s.config.voa_base, feed.2)) {
        Ok(url) => fetch(&s, url, &VOA_HOSTS, &[&s.config.voa_base], MAX_FEED_BYTES).await,
        Err(_) => Err(FetchError::Failed),
    };
    let items: Vec<Value> = fetched
        .ok()
        .map(|b| parse_rss(&String::from_utf8_lossy(&b)))
        .unwrap_or_default()
        .into_iter()
        .map(|i| {
            let image = i
                .image
                .filter(|u| reading_image::proxyable(&s.config, u))
                .map(|u| json!({"url":u,"alt":i.title}));
            json!({"source_id":i.source_id,"title":i.title,"summary":i.summary,"published":i.published,"url":i.url,"image":image})
        })
        .collect();
    if !items.is_empty() {
        cache_put("news", key.to_string(), items.clone());
        return respond(items, false, false);
    }
    tracing::warn!("voa feed could not be fetched or parsed");
    if let Some((_, items)) = cached {
        return respond(items, true, false);
    }
    // Offline: offer whatever was saved earlier.
    let saved: Vec<Value> = {
        let c = s.db.conn();
        let mut st = c.prepare("SELECT source_id,title,url,fetched_at,(SELECT json_extract(body_json,'$[#-1].url') FROM reading_chapters WHERE doc_id=reading_docs.id AND idx=0 AND json_extract(body_json,'$[#-1].type')='lead') FROM reading_docs WHERE kind='news' ORDER BY id DESC LIMIT 50")?;
        st.query_map([], |r| {
            let title = r.get::<_, String>(1)?;
            let image = r.get::<_, Option<String>>(4)?.map(|u| json!({"url":u,"alt":title}));
            Ok(json!({"source_id":r.get::<_,String>(0)?,"title":title,"summary":"","published":r.get::<_,String>(3)?,"url":r.get::<_,String>(2)?,"image":image}))
        })?
        .collect::<Result<_, _>>()?
    };
    if saved.is_empty() {
        return Err(saved_error("news"));
    }
    respond(saved, true, true)
}

// ---------------------------------------------------------------- books

async fn shelf(
    State(s): State<AppState>,
    CurrentUser(_): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let ids = doc_ids(&s.db.conn(), "book")?;
    let books: Vec<Value> = SHELF
        .iter()
        .map(|(id, title, author, level, genre)| {
            let doc = ids.get(&id.to_string());
            let image = json!({"url":reading_image::cover_url(&s.config, &id.to_string()),"alt":format!("Bìa sách {title}")});
            json!({"source_id":id.to_string(),"title":title,"author":author,"level":level,"genre":genre,"saved":doc.is_some(),"doc_id":doc,"image":image})
        })
        .collect();
    Ok(Json(
        json!({"books":books,"source_note":"Bản phạm vi công cộng · gutenberg.org","level_note_vi":"Cấp độ trên kệ do biên tập chọn; sách tìm thêm chỉ có cấp độ ước lượng sau khi mở"}),
    ))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

/// Tìm qua Gutendex (có cờ bản quyền/ngôn ngữ); `short` đặt timeout ngắn để còn kịp chuyển sang OPDS.
async fn gutendex_search(s: &AppState, query: &str, short: bool) -> Result<Vec<BookHit>, ApiError> {
    let fail = || ApiError(StatusCode::BAD_GATEWAY, SEARCH_FAILED.into());
    let mut url =
        reqwest::Url::parse(&format!("{}/books", s.config.gutendex_base)).map_err(|_| fail())?;
    url.query_pairs_mut()
        .append_pair("search", query)
        .append_pair("languages", "en")
        .append_pair("copyright", "false");
    let body = fetch_within(
        s,
        url,
        &GUTENDEX_HOSTS,
        &[&s.config.gutendex_base],
        MAX_API_BYTES,
        if short {
            GUTENDEX_TIMEOUT
        } else {
            Duration::from_secs(40)
        },
    )
    .await
    .map_err(|_| {
        tracing::warn!("gutendex search failed");
        fail()
    })?;
    Ok(parse_gutendex(
        &serde_json::from_slice(&body).map_err(|_| fail())?,
    ))
}

/// Tìm qua feed OPDS chính thức của Project Gutenberg (dùng khi Gutendex lỗi hoặc được cấu hình ưu tiên).
async fn opds_search(s: &AppState, query: &str) -> Result<Vec<BookHit>, ApiError> {
    let fail = || ApiError(StatusCode::BAD_GATEWAY, SEARCH_FAILED.into());
    let mut url = reqwest::Url::parse(&format!("{}/ebooks/search.opds/", s.config.gutenberg_base))
        .map_err(|_| fail())?;
    url.query_pairs_mut().append_pair("query", query);
    let body = fetch(
        s,
        url,
        &GUTENBERG_HOSTS,
        &[&s.config.gutenberg_base],
        MAX_API_BYTES,
    )
    .await
    .map_err(|_| {
        tracing::warn!("opds search failed");
        fail()
    })?;
    Ok(parse_opds_search(
        &String::from_utf8_lossy(&body),
        &s.config.gutenberg_base,
    ))
}

async fn search(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<SearchQuery>,
) -> Result<Json<Value>, ApiError> {
    let query = clip(&q.q, 1000);
    if !(2..=100).contains(&query.chars().count()) {
        return Err(ApiError::bad_request("Từ khóa tìm kiếm từ 2 đến 100 ký tự"));
    }
    let key = query.to_lowercase();
    let mut results = cache("search")
        .get(&key)
        .filter(|(at, _)| at.elapsed() < SEARCH_TTL)
        .map(|(_, r)| r.clone());
    if results.is_none() {
        throttle(u, "reading_search")?;
        let mode = s.config.book_search.as_str();
        let (hits, via) = match mode {
            "opds" => (opds_search(&s, &query).await?, "opds"),
            "gutendex" => (gutendex_search(&s, &query, false).await?, "gutendex"),
            _ => match gutendex_search(&s, &query, true).await {
                Ok(hits) => (hits, "gutendex"),
                Err(_) => (opds_search(&s, &query).await?, "opds"),
            },
        };
        let list: Vec<Value> = hits
            .into_iter()
            .map(|h| {
                let cover = h
                    .cover
                    .filter(|u| reading_image::proxyable(&s.config, u))
                    .unwrap_or_else(|| reading_image::cover_url(&s.config, &h.source_id));
                let image = json!({"url":cover,"alt":format!("Bìa sách {}", h.title)});
                json!({"source_id":h.source_id,"title":h.title,"author":h.author,"downloads":h.downloads,"via":via,"image":image})
            })
            .collect();
        cache_put("search", key, list.clone());
        results = Some(list);
    }
    let ids = doc_ids(&s.db.conn(), "book")?;
    let results: Vec<Value> = results
        .unwrap_or_default()
        .into_iter()
        .map(|mut r| {
            let doc = r["source_id"].as_str().and_then(|i| ids.get(i)).copied();
            r["saved"] = json!(doc.is_some());
            r["doc_id"] = json!(doc);
            r
        })
        .collect();
    Ok(Json(json!({"results":results})))
}

#[derive(Deserialize)]
struct ImportRequest {
    kind: String,
    source_id: String,
}

fn existing(c: &Connection, kind: &str, source_id: &str) -> Result<Option<Value>, ApiError> {
    Ok(c.query_row(
        "SELECT id,title FROM reading_docs WHERE kind=?1 AND source_id=?2",
        params![kind, source_id],
        |r| Ok(json!({"id":r.get::<_,i64>(0)?,"title":r.get::<_,String>(1)?,"existing":true})),
    )
    .optional()?)
}

async fn import(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<ImportRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (kind, max_len) = match i.kind.as_str() {
        "news" => ("news", 12),
        "book" => ("book", 8),
        _ => return Err(ApiError::bad_request("kind phải là news hoặc book")),
    };
    let id = i.source_id.trim().trim_start_matches('0');
    if id.is_empty() || id.len() > max_len || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ApiError::bad_request("Mã nguồn không hợp lệ"));
    }
    if let Some(found) = existing(&s.db.conn(), kind, id)? {
        return Ok((StatusCode::OK, Json(found)));
    }
    throttle(u, "reading_import")?;
    let (doc_id, title) = if kind == "news" {
        import_news(&s, id).await?
    } else {
        import_book(&s, id).await?
    };
    Ok((
        StatusCode::CREATED,
        Json(json!({"id":doc_id,"title":title,"existing":false})),
    ))
}

fn unprocessable(message: &str) -> ApiError {
    ApiError(StatusCode::UNPROCESSABLE_ENTITY, message.into())
}

async fn import_news(s: &AppState, id: &str) -> Result<(i64, String), ApiError> {
    let url = reqwest::Url::parse(&format!("{}/a/{id}.html", s.config.voa_base))
        .map_err(|_| saved_error("news"))?;
    let body = fetch(s, url, &VOA_HOSTS, &[&s.config.voa_base], MAX_PAGE_BYTES)
        .await
        .map_err(|e| {
            tracing::warn!("voa article fetch failed");
            match e {
                FetchError::Status(404) => ApiError::not_found(),
                _ => saved_error("news"),
            }
        })?;
    let article = parse_voa_article(&String::from_utf8_lossy(&body)).map_err(|r| match r {
        Reject::Wire => unprocessable(
            "Bài này có nội dung của AP/Reuters, không thuộc phạm vi công cộng nên không lưu",
        ),
        Reject::NoBody => {
            unprocessable("Không trích được văn bản của bài này (có thể là bài video)")
        }
    })?;
    let title = if article.title.is_empty() {
        format!("Bài VOA {id}")
    } else {
        article.title.clone()
    };
    let est = estimate_level(&article.paragraphs, &familiar_words(&s.library));
    let body = news_body(s, id, &title, &article);
    let chapters = vec![Chapter {
        title: title.clone(),
        paras: article.paragraphs,
    }];
    let url = format!("{VOA_PUBLIC}/a/{id}.html");
    let (doc_id, _) = store_doc(
        &mut s.db.conn(),
        &NewDoc {
            kind: "news",
            source_id: id,
            title: &title,
            author: "VOA Learning English",
            level: est.0,
            level_source: "estimated",
            genre: "Tin tức",
            url: &url,
            audio_url: article.audio_url.as_deref(),
            source_note: NEWS_NOTE,
            body: Some(&body),
        },
        &chapters,
        est,
        None,
    )?;
    Ok((doc_id, title))
}

/// The lead comes from the feed, else the page's og:image, else the first figure (which then leaves the body).
fn news_body(s: &AppState, id: &str, title: &str, article: &Article) -> Vec<Value> {
    let ok = |url: &str| reading_image::proxyable(&s.config, url);
    let mut figures: Vec<&(usize, Picture)> =
        article.figures.iter().filter(|(_, p)| ok(&p.url)).collect();
    let from_feed = cache("news")
        .values()
        .flat_map(|(_, items)| items.iter())
        .find(|i| i["source_id"] == id)
        .and_then(|i| i["image"]["url"].as_str().map(str::to_string));
    let url = from_feed
        .or_else(|| article.og_image.clone().filter(|u| ok(u)))
        .or_else(|| figures.first().map(|(_, p)| p.url.clone()));
    let lead = url.map(
        |url| match figures.iter().position(|(_, p)| p.same_photo(&url)) {
            Some(i) => figures.remove(i).1.clone(),
            None => Picture {
                url,
                alt: title.to_string(),
                caption: String::new(),
            },
        },
    );
    let mut body = vec![];
    let mut next = figures.into_iter().peekable();
    for (i, text) in article.paragraphs.iter().enumerate() {
        while let Some((_, p)) = next.next_if(|(at, _)| *at <= i) {
            body.push(p.json("image"));
        }
        body.push(json!(text));
    }
    body.extend(next.map(|(_, p)| p.json("image")));
    body.extend(lead.map(|p| p.json("lead")));
    body
}

async fn gutendex_book(s: &AppState, id: &str, short: bool) -> Result<BookHit, ApiError> {
    let url = reqwest::Url::parse(&format!("{}/books/{id}", s.config.gutendex_base))
        .map_err(|_| saved_error("book"))?;
    let body = fetch_within(
        s,
        url,
        &GUTENDEX_HOSTS,
        &[&s.config.gutendex_base],
        MAX_API_BYTES,
        if short {
            GUTENDEX_TIMEOUT
        } else {
            Duration::from_secs(40)
        },
    )
    .await
    .map_err(|e| match e {
        FetchError::Status(404) => ApiError::not_found(),
        _ => saved_error("book"),
    })?;
    let json: Value = serde_json::from_slice(&body).map_err(|_| saved_error("book"))?;
    parse_book(&json).ok_or_else(|| unprocessable(NOT_FREE))
}

/// Siêu dữ liệu từ OPDS của sách: chỉ nhận sách văn bản tiếng Anh có dòng "Public domain in the USA".
async fn opds_book(s: &AppState, id: &str) -> Result<BookHit, ApiError> {
    let url = reqwest::Url::parse(&format!("{}/ebooks/{id}.opds", s.config.gutenberg_base))
        .map_err(|_| saved_error("book"))?;
    let body = fetch(
        s,
        url,
        &GUTENBERG_HOSTS,
        &[&s.config.gutenberg_base],
        MAX_API_BYTES,
    )
    .await
    .map_err(|e| match e {
        FetchError::Status(404) => ApiError::not_found(),
        _ => saved_error("book"),
    })?;
    let book =
        parse_opds_book(&String::from_utf8_lossy(&body)).ok_or_else(|| saved_error("book"))?;
    if !(book.english && book.text && book.public) {
        return Err(unprocessable(NOT_FREE));
    }
    Ok(BookHit {
        source_id: id.into(),
        title: clip(&book.title, 150),
        author: clip(&book.author, 100),
        downloads: 0,
        text_url: format!("{}/cache/epub/{id}/pg{id}.txt", s.config.gutenberg_base),
        cover: None,
    })
}

async fn fetch_book_text(s: &AppState, url: &str) -> Result<String, ApiError> {
    let url = reqwest::Url::parse(url).map_err(|_| saved_error("book"))?;
    let body = fetch(
        s,
        url,
        &GUTENBERG_HOSTS,
        &[&s.config.gutenberg_base, &s.config.gutendex_base],
        MAX_BOOK_BYTES,
    )
    .await
    .map_err(|e| match e {
        FetchError::TooLarge => unprocessable("Sách quá dài (tối đa 3 MB văn bản)"),
        FetchError::Status(404) => ApiError::not_found(),
        _ => {
            tracing::warn!("gutenberg text fetch failed");
            saved_error("book")
        }
    })?;
    Ok(String::from_utf8_lossy(&body).into_owned())
}

async fn import_book(s: &AppState, id: &str) -> Result<(i64, String), ApiError> {
    let shelf = SHELF.iter().find(|b| b.0.to_string() == id);
    let (title, author, level, genre, text_url) = match shelf {
        Some((n, title, author, level, genre)) => (
            title.to_string(),
            author.to_string(),
            level.to_string(),
            genre.to_string(),
            format!("{}/cache/epub/{n}/pg{n}.txt", s.config.gutenberg_base),
        ),
        None => {
            let mode = s.config.book_search.as_str();
            let hit = match mode {
                "opds" => opds_book(s, id).await?,
                "gutendex" => gutendex_book(s, id, false).await?,
                // Chỉ lỗi nguồn (502) mới chuyển sang OPDS; 404/422 là kết luận thật.
                _ => match gutendex_book(s, id, true).await {
                    Err(e) if e.0 == StatusCode::BAD_GATEWAY => opds_book(s, id).await?,
                    other => other?,
                },
            };
            (
                hit.title,
                hit.author,
                String::new(),
                String::new(),
                hit.text_url,
            )
        }
    };
    let text = fetch_book_text(s, &text_url).await?;
    if copyrighted(&text) {
        return Err(unprocessable(COPYRIGHTED_MSG));
    }
    let chapters = split_chapters(gutenberg_blocks(&text), &title);
    let all: Vec<String> = chapters.iter().flat_map(|c| c.paras.clone()).collect();
    if all.iter().map(|p| tokens(p).len()).sum::<usize>() < MIN_WORDS * 2 {
        return Err(unprocessable("Không trích được nội dung sách này"));
    }
    let est = estimate_level(&all, &familiar_words(&s.library));
    let (level, level_source) = if level.is_empty() {
        (est.0.to_string(), "estimated")
    } else {
        (level, "curated")
    };
    let note = format!("Bản phạm vi công cộng · gutenberg.org/ebooks/{id}");
    let page = format!("https://www.gutenberg.org/ebooks/{id}");
    let (doc_id, _) = store_doc(
        &mut s.db.conn(),
        &NewDoc {
            kind: "book",
            source_id: id,
            title: &title,
            author: &author,
            level: &level,
            level_source,
            genre: &genre,
            url: &page,
            audio_url: None,
            source_note: &note,
            body: None,
        },
        &chapters,
        est,
        Some(&text),
    )?;
    Ok((doc_id, title))
}

// ---------------------------------------------------------------- reading documents

async fn docs(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let mut st = c.prepare("SELECT d.id,d.kind,d.title,d.author,d.level,d.level_source,d.words,d.chapter_count,d.fetched_at,p.chapter,p.paragraph,p.finished FROM reading_docs d LEFT JOIN reading_progress p ON p.doc_id=d.id AND p.user_id=?1 ORDER BY d.id DESC LIMIT 200")?;
    let docs = st
        .query_map([u], |r| {
            let chapter: Option<i64> = r.get(9)?;
            Ok(json!({"id":r.get::<_,i64>(0)?,"kind":r.get::<_,String>(1)?,"title":r.get::<_,String>(2)?,"author":r.get::<_,String>(3)?,"level":r.get::<_,String>(4)?,"level_estimated":r.get::<_,String>(5)? == "estimated","words":r.get::<_,i64>(6)?,"chapter_count":r.get::<_,i64>(7)?,"fetched_at":r.get::<_,String>(8)?,
                "progress":chapter.map(|ch| json!({"chapter":ch,"paragraph":r.get::<_,i64>(10).unwrap_or(0),"finished":r.get::<_,i64>(11).unwrap_or(0)==1}))}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!({"docs":docs})))
}

fn progress_of(c: &Connection, u: i64, doc: i64) -> Result<Option<Value>, ApiError> {
    let row: Option<(i64, i64, i64, String)> = c
        .query_row(
            "SELECT chapter,paragraph,finished,updated_at FROM reading_progress WHERE user_id=?1 AND doc_id=?2",
            params![u, doc],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((chapter, paragraph, finished, updated_at)) = row else {
        return Ok(None);
    };
    let mut st =
        c.prepare("SELECT words,paragraphs FROM reading_chapters WHERE doc_id=?1 ORDER BY idx")?;
    let rows: Vec<(i64, i64)> = st
        .query_map([doc], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let total: i64 = rows.iter().map(|r| r.0).sum();
    let before: i64 = rows.iter().take(chapter as usize).map(|r| r.0).sum();
    let inside = rows.get(chapter as usize).map_or(0.0, |(w, p)| {
        *w as f64 * paragraph as f64 / (*p).max(1) as f64
    });
    let percent = if finished == 1 {
        100
    } else {
        (((before as f64 + inside) * 100.0 / total.max(1) as f64).floor() as i64).clamp(0, 99)
    };
    Ok(Some(
        json!({"doc_id":doc,"chapter":chapter,"paragraph":paragraph,"finished":finished == 1,"percent":percent,"updated_at":updated_at}),
    ))
}

// ---------------------------------------------------------------- re-splitting stored books

/// Ánh xạ vị trí đọc từ bản chia chương cũ sang bản mới theo nội dung đoạn văn (không theo chỉ số).
struct Remapper<'a> {
    old: &'a [Vec<String>],
    old_start: Vec<Vec<usize>>,
    old_total: usize,
    new_flat: Vec<(usize, usize, usize)>,
    new_total: usize,
    by_text: HashMap<&'a str, Vec<usize>>,
}

impl<'a> Remapper<'a> {
    fn new(old: &'a [Vec<String>], new: &'a [Vec<String>]) -> Self {
        let mut total = 0;
        let old_start = old
            .iter()
            .map(|c| {
                c.iter()
                    .map(|p| {
                        let at = total;
                        total += p.split_whitespace().count();
                        at
                    })
                    .collect()
            })
            .collect();
        let (mut new_total, mut new_flat, mut by_text) =
            (0, vec![], HashMap::<&str, Vec<usize>>::new());
        for (c, paras) in new.iter().enumerate() {
            for (p, text) in paras.iter().enumerate() {
                by_text
                    .entry(text.as_str())
                    .or_default()
                    .push(new_flat.len());
                new_flat.push((c, p, new_total));
                new_total += text.split_whitespace().count();
            }
        }
        Remapper {
            old,
            old_start,
            old_total: total,
            new_flat,
            new_total,
            by_text,
        }
    }

    /// (chương, đoạn, chính xác?). Đoạn không còn trong bản mới thì lấy vị trí gần nhất theo tỉ lệ nội dung.
    fn position(&self, chapter: usize, paragraph: usize) -> (usize, usize, bool) {
        let Some(paras) = self.old.get(chapter.min(self.old.len().saturating_sub(1))) else {
            return (0, 0, false);
        };
        let chapter = chapter.min(self.old.len() - 1);
        let paragraph = paragraph.min(paras.len().saturating_sub(1));
        let Some(text) = paras.get(paragraph) else {
            return (0, 0, false);
        };
        let frac = self.old_start[chapter][paragraph] as f64 / self.old_total.max(1) as f64;
        let at = |i: usize| self.new_flat[i].2 as f64 / self.new_total.max(1) as f64;
        if let Some(found) = self.by_text.get(text.as_str()) {
            let best = found
                .iter()
                .min_by(|a, b| (at(**a) - frac).abs().total_cmp(&(at(**b) - frac).abs()))
                .copied()
                .unwrap_or(0);
            return (self.new_flat[best].0, self.new_flat[best].1, true);
        }
        let target = (frac * self.new_total as f64) as usize;
        let near = self
            .new_flat
            .iter()
            .rposition(|f| f.2 <= target)
            .and_then(|i| self.new_flat.get(i))
            .map_or((0, 0), |f| (f.0, f.1));
        (near.0, near.1, false)
    }
}

fn splitter_version(c: &Connection, doc: i64) -> Result<i64, ApiError> {
    Ok(c.query_row(
        "SELECT splitter_version FROM reading_raw WHERE doc_id=?1",
        [doc],
        |r| r.get(0),
    )
    .optional()?
    .unwrap_or(0))
}

/// Chia lại sách đã lưu từ văn bản gốc; tiến độ và đánh dấu của mọi người dùng được chuyển sang vị trí tương ứng.
/// Trả về các user có vị trí chỉ gần đúng (đoạn cũ không còn nguyên vẹn).
fn apply_resplit(
    c: &mut Connection,
    doc: i64,
    title: &str,
    raw: &str,
) -> Result<HashSet<i64>, ApiError> {
    let chapters = split_chapters(gutenberg_blocks(raw), title);
    let new: Vec<Vec<String>> = chapters.iter().map(|c| c.paras.clone()).collect();
    if new.iter().flatten().map(|p| tokens(p).len()).sum::<usize>() < MIN_WORDS * 2 {
        return Err(unprocessable("Không trích được nội dung sách này"));
    }
    let tx = c.transaction()?;
    let mut approx = HashSet::new();
    if splitter_version(&tx, doc)? >= SPLITTER_VERSION {
        return Ok(approx);
    }
    let old: Vec<Vec<String>> = {
        let mut st =
            tx.prepare("SELECT body_json FROM reading_chapters WHERE doc_id=?1 ORDER BY idx")?;
        let rows = st.query_map([doc], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?))
            .collect::<Result<_, ApiError>>()?
    };
    let map = Remapper::new(&old, &new);
    let moved = |chapter: i64, paragraph: i64| {
        let (c, p, exact) = map.position(chapter.max(0) as usize, paragraph.max(0) as usize);
        (c as i64, p as i64, exact)
    };
    let rows: Vec<(i64, i64, i64)> = {
        let mut st =
            tx.prepare("SELECT user_id,chapter,paragraph FROM reading_progress WHERE doc_id=?1")?;
        st.query_map([doc], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?
    };
    for (user, chapter, paragraph) in rows {
        let (c, p, exact) = moved(chapter, paragraph);
        tx.execute(
            "UPDATE reading_progress SET chapter=?1,paragraph=?2 WHERE user_id=?3 AND doc_id=?4",
            params![c, p, user, doc],
        )?;
        if !exact {
            approx.insert(user);
        }
    }
    let rows: Vec<(i64, i64, i64, i64)> = {
        let mut st =
            tx.prepare("SELECT id,user_id,chapter,paragraph FROM reading_marks WHERE doc_id=?1")?;
        st.query_map([doc], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<Result<_, _>>()?
    };
    for (id, user, chapter, paragraph) in rows {
        let (c, p, exact) = moved(chapter, paragraph);
        tx.execute(
            "UPDATE reading_marks SET chapter=?1,paragraph=?2 WHERE id=?3",
            params![c, p, id],
        )?;
        if !exact {
            approx.insert(user);
        }
    }
    tx.execute("DELETE FROM reading_chapters WHERE doc_id=?1", [doc])?;
    for (i, ch) in chapters.iter().enumerate() {
        tx.execute(
            "INSERT INTO reading_chapters(doc_id,idx,title,words,paragraphs,body_json) VALUES(?1,?2,?3,?4,?5,?6)",
            params![doc, i as i64, ch.title, word_count(&ch.paras) as i64, ch.paras.len() as i64, serde_json::to_string(&ch.paras)?],
        )?;
    }
    let words: usize = chapters.iter().map(|ch| word_count(&ch.paras)).sum();
    tx.execute(
        "UPDATE reading_docs SET chapter_count=?1,words=?2 WHERE id=?3",
        params![chapters.len() as i64, words as i64, doc],
    )?;
    tx.execute(
        "INSERT INTO reading_raw(doc_id,splitter_version,text) VALUES(?1,?2,?3) ON CONFLICT(doc_id) DO UPDATE SET splitter_version=excluded.splitter_version,text=excluded.text",
        params![doc, SPLITTER_VERSION, raw],
    )?;
    tx.commit()?;
    Ok(approx)
}

/// Mở sách lưu từ bản chia cũ: chia lại (lấy văn bản gốc đã lưu, nếu chưa có thì tải lại). Lỗi mạng thì giữ
/// nguyên bản cũ và thử lại sau 10 phút.
async fn ensure_current_split(s: &AppState, doc: i64) -> HashSet<i64> {
    static RETRY: OnceLock<Mutex<HashMap<i64, Instant>>> = OnceLock::new();
    let retry = || {
        RETRY
            .get_or_init(Default::default)
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    };
    let row = {
        let c = s.db.conn();
        match splitter_version(&c, doc) {
            Ok(v) if v < SPLITTER_VERSION => c
                .query_row(
                    "SELECT kind,source_id,title,(SELECT text FROM reading_raw WHERE doc_id=?1) FROM reading_docs WHERE id=?1",
                    [doc],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?)),
                )
                .optional()
                .ok()
                .flatten(),
            _ => None,
        }
    };
    let Some((kind, source_id, title, stored)) = row else {
        return HashSet::new();
    };
    if kind != "book"
        || retry()
            .get(&doc)
            .is_some_and(|t| t.elapsed() < Duration::from_secs(600))
    {
        return HashSet::new();
    }
    let raw = match stored {
        Some(t) => Ok(t),
        None => {
            fetch_book_text(
                s,
                &format!(
                    "{0}/cache/epub/{1}/pg{1}.txt",
                    s.config.gutenberg_base, source_id
                ),
            )
            .await
        }
    };
    let done = raw.and_then(|raw| {
        if copyrighted(&raw) {
            return Err(unprocessable(COPYRIGHTED_MSG));
        }
        apply_resplit(&mut s.db.conn(), doc, &title, &raw)
    });
    match done {
        Ok(approx) => approx,
        Err(_) => {
            tracing::warn!("re-splitting a stored book failed; keeping the old chapters");
            retry().insert(doc, Instant::now());
            HashSet::new()
        }
    }
}

async fn detail(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let approx = ensure_current_split(&s, id).await;
    let c = s.db.conn();
    let mut doc = doc_meta(&c, id)?;
    let mut st = c.prepare(
        "SELECT idx,title,words,paragraphs FROM reading_chapters WHERE doc_id=?1 ORDER BY idx",
    )?;
    let chapters = st
        .query_map([id], |r| {
            Ok(json!({"index":r.get::<_,i64>(0)?,"title":r.get::<_,String>(1)?,"words":r.get::<_,i64>(2)?,"paragraphs":r.get::<_,i64>(3)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    doc["chapters"] = json!(chapters);
    if doc["kind"] == "book" {
        let cover = reading_image::cover_url(&s.config, doc["source_id"].as_str().unwrap_or(""));
        let alt = format!("Bìa sách {}", doc["title"].as_str().unwrap_or(""));
        doc["image"] = json!({"url":cover,"alt":alt});
    } else {
        let body: Option<String> = c
            .query_row(
                "SELECT body_json FROM reading_chapters WHERE doc_id=?1 AND idx=0",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(body) = body {
            doc["image"] = take_lead(&mut serde_json::from_str::<Vec<Value>>(&body)?);
        }
    }
    doc["progress"] = json!(progress_of(&c, u, id)?);
    if approx.contains(&u) {
        doc["resplit"] = json!({"approximate":true});
    }
    Ok(Json(doc))
}

async fn chapter(
    State(s): State<AppState>,
    CurrentUser(_): CurrentUser,
    Path((id, n)): Path<(i64, i64)>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let row: Option<(String, i64, String, i64)> = c
        .query_row(
            "SELECT c.title,c.words,c.body_json,d.chapter_count FROM reading_chapters c JOIN reading_docs d ON d.id=c.doc_id WHERE c.doc_id=?1 AND c.idx=?2",
            params![id, n],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let (title, words, body, count) = row.ok_or_else(ApiError::not_found)?;
    let mut paragraphs: Vec<Value> = serde_json::from_str(&body)?;
    let image = take_lead(&mut paragraphs);
    Ok(Json(
        json!({"doc_id":id,"index":n,"title":title,"words":words,"paragraphs":paragraphs,"image":image,"has_prev":n > 0,"has_next":n + 1 < count}),
    ))
}

/// Removes the lead picture stored after the last paragraph and returns it, or null.
fn take_lead(body: &mut Vec<Value>) -> Value {
    body.pop_if(|v| v["type"] == "lead").unwrap_or_default()
}

// ---------------------------------------------------------------- progress

#[derive(Deserialize)]
struct ProgressQuery {
    doc_id: Option<i64>,
}

async fn progress_get(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<ProgressQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    if let Some(doc) = q.doc_id {
        return Ok(Json(json!({"progress":progress_of(&c, u, doc)?})));
    }
    let mut st = c.prepare("SELECT p.doc_id,d.kind,d.title,d.author,d.level FROM reading_progress p JOIN reading_docs d ON d.id=p.doc_id WHERE p.user_id=?1 ORDER BY p.updated_at DESC,p.rowid DESC LIMIT 50")?;
    let rows: Vec<(i64, Value)> = st
        .query_map([u], |r| {
            Ok((r.get::<_, i64>(0)?, json!({"kind":r.get::<_,String>(1)?,"title":r.get::<_,String>(2)?,"author":r.get::<_,String>(3)?,"level":r.get::<_,String>(4)?})))
        })?
        .collect::<Result<_, _>>()?;
    let mut items = vec![];
    for (doc, mut meta) in rows {
        if let Some(p) = progress_of(&c, u, doc)? {
            for (k, v) in p.as_object().into_iter().flatten() {
                meta[k] = v.clone();
            }
            items.push(meta);
        }
    }
    Ok(Json(json!({"items":items})))
}

#[derive(Deserialize)]
struct ProgressPut {
    doc_id: i64,
    chapter: i64,
    #[serde(default)]
    paragraph: i64,
    finished: Option<bool>,
}

async fn progress_put(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<ProgressPut>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    check_position(&c, i.doc_id, i.chapter, i.paragraph)?;
    c.execute(
        "INSERT INTO reading_progress(user_id,doc_id,chapter,paragraph,finished) VALUES(?1,?2,?3,?4,COALESCE(?5,0)) ON CONFLICT(user_id,doc_id) DO UPDATE SET chapter=excluded.chapter,paragraph=excluded.paragraph,finished=COALESCE(?5,finished),updated_at=datetime('now')",
        params![u, i.doc_id, i.chapter, i.paragraph, i.finished.map(i64::from)],
    )?;
    Ok(Json(json!({"progress":progress_of(&c, u, i.doc_id)?})))
}

// ---------------------------------------------------------------- marks

#[derive(Deserialize)]
struct MarkQuery {
    doc_id: Option<i64>,
}

fn mark_json(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":r.get::<_,i64>(0)?,"doc_id":r.get::<_,i64>(1)?,"chapter":r.get::<_,i64>(2)?,"paragraph":r.get::<_,i64>(3)?,"kind":r.get::<_,String>(4)?,"quote":r.get::<_,String>(5)?,"note":r.get::<_,String>(6)?,"created_at":r.get::<_,String>(7)?}),
    )
}

async fn marks_list(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<MarkQuery>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let mut st = c.prepare("SELECT id,doc_id,chapter,paragraph,kind,quote,note,created_at FROM reading_marks WHERE user_id=?1 AND (?2 IS NULL OR doc_id=?2) ORDER BY doc_id,chapter,paragraph,id LIMIT 500")?;
    let marks = st
        .query_map(params![u, q.doc_id], mark_json)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!({"marks":marks})))
}

#[derive(Deserialize)]
struct MarkAdd {
    doc_id: i64,
    chapter: i64,
    paragraph: i64,
    kind: String,
    #[serde(default)]
    quote: String,
    #[serde(default)]
    note: String,
}

async fn marks_add(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<MarkAdd>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (quote, note) = (i.quote.trim(), i.note.trim());
    if !["bookmark", "highlight", "note"].contains(&i.kind.as_str()) {
        return Err(ApiError::bad_request(
            "kind phải là bookmark, highlight hoặc note",
        ));
    }
    if quote.chars().count() > MAX_NOTE_CHARS || note.chars().count() > MAX_NOTE_CHARS {
        return Err(ApiError::bad_request(format!(
            "Đoạn trích và ghi chú tối đa {MAX_NOTE_CHARS} ký tự"
        )));
    }
    if (i.kind == "highlight" && quote.is_empty()) || (i.kind == "note" && note.is_empty()) {
        return Err(ApiError::bad_request(
            "Highlight cần đoạn trích, ghi chú cần nội dung",
        ));
    }
    let c = s.db.conn();
    check_position(&c, i.doc_id, i.chapter, i.paragraph)?;
    if i.kind == "bookmark" {
        let found = c
            .query_row(
                "SELECT id,doc_id,chapter,paragraph,kind,quote,note,created_at FROM reading_marks WHERE user_id=?1 AND doc_id=?2 AND chapter=?3 AND paragraph=?4 AND kind='bookmark'",
                params![u, i.doc_id, i.chapter, i.paragraph],
                mark_json,
            )
            .optional()?;
        if let Some(mark) = found {
            return Ok((StatusCode::OK, Json(mark)));
        }
    }
    let count: i64 = c.query_row(
        "SELECT COUNT(*) FROM reading_marks WHERE user_id=?1 AND doc_id=?2",
        params![u, i.doc_id],
        |r| r.get(0),
    )?;
    if count >= MAX_MARKS_PER_DOC {
        return Err(ApiError::bad_request(format!(
            "Tối đa {MAX_MARKS_PER_DOC} đánh dấu cho mỗi tài liệu"
        )));
    }
    c.execute(
        "INSERT INTO reading_marks(user_id,doc_id,chapter,paragraph,kind,quote,note) VALUES(?1,?2,?3,?4,?5,?6,?7)",
        params![u, i.doc_id, i.chapter, i.paragraph, i.kind, quote, note],
    )?;
    let mark = c.query_row(
        "SELECT id,doc_id,chapter,paragraph,kind,quote,note,created_at FROM reading_marks WHERE id=?1",
        [c.last_insert_rowid()],
        mark_json,
    )?;
    Ok((StatusCode::CREATED, Json(mark)))
}

async fn marks_remove(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let n = s.db.conn().execute(
        "DELETE FROM reading_marks WHERE id=?1 AND user_id=?2",
        params![id, u],
    )?;
    if n == 0 {
        return Err(ApiError::not_found());
    }
    Ok(Json(json!({"ok":true})))
}

// ---------------------------------------------------------------- lookup and cards

fn valid_word(raw: &str) -> Result<String, ApiError> {
    let word = raw.trim();
    if word.is_empty()
        || word.chars().count() > 40
        || !word
            .chars()
            .all(|c| c.is_alphabetic() || c == '\'' || c == '’' || c == '-')
    {
        return Err(ApiError::bad_request(
            "Từ cần tra chỉ gồm chữ cái (tối đa 40 ký tự)",
        ));
    }
    Ok(word.to_string())
}

#[derive(Deserialize)]
struct LookupQuery {
    word: String,
}

async fn lookup(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Query(q): Query<LookupQuery>,
) -> Result<Json<Value>, ApiError> {
    let word = valid_word(&q.word)?;
    let Some(found) = find_entry(&s.library, &word) else {
        return Ok(Json(
            json!({"word":word,"found":false,"entry":null,"saved":false}),
        ));
    };
    let existing = existing_card(&s.db.conn(), &s.library, u, &found.base)?;
    let frequency = crate::courses::frequency(&s.library, &found.base)
        .map(|(list, rank)| json!({"list":list,"rank":rank}));
    Ok(Json(
        json!({"word":word,"found":true,"base":found.base,"entry":found.entry,"saved":existing.is_some(),"existing":existing,"frequency":frequency}),
    ))
}

/// "srs": a saved flashcard; "course": the learner already reviews the word in a course.
fn existing_card(
    c: &rusqlite::Connection,
    lib: &Library,
    u: i64,
    word: &str,
) -> rusqlite::Result<Option<&'static str>> {
    let saved: bool = c.query_row_cached(
        "SELECT EXISTS(SELECT 1 FROM review_cards WHERE user_id=?1 AND word=?2)",
        params![u, word],
        |r| r.get(0),
    )?;
    if saved {
        return Ok(Some("srs"));
    }
    let ids: Vec<&str> = lib
        .course_words
        .iter()
        .filter(|w| w.term.eq_ignore_ascii_case(word) && lib.course_word_lang(w) == "en")
        .map(|w| w.id.as_str())
        .collect();
    let studied: bool = c.query_row_cached(
        "SELECT EXISTS(SELECT 1 FROM course_cards WHERE user_id=?1 AND word_id IN (SELECT value FROM json_each(?2)))",
        params![u, json!(ids).to_string()],
        |r| r.get(0),
    )?;
    Ok(studied.then_some("course"))
}

#[derive(Deserialize)]
struct CardAdd {
    word: String,
    #[serde(default)]
    context: String,
    exam: Option<String>,
    source_item: Option<String>,
}

async fn card_add(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<CardAdd>,
) -> Result<Json<Value>, ApiError> {
    let word = valid_word(&i.word)?;
    let found = find_entry(&s.library, &word).ok_or_else(|| {
        ApiError(
            StatusCode::NOT_FOUND,
            "Từ này chưa có trong kho từ vựng".into(),
        )
    })?;
    let sentence = clip(&i.context, 300);
    let source = i
        .source_item
        .as_deref()
        .filter(|id| s.library.item(id).is_some());
    let mut c = s.db.conn();
    // A mined word never duplicates or overwrites a card the learner already has.
    if let Some(existing) = existing_card(&c, &s.library, u, &found.base)? {
        return Ok(Json(
            json!({"ok":true,"word":found.base,"existing":existing}),
        ));
    }
    if found.library {
        let context = if sentence.is_empty() {
            format!(
                "{} — {}",
                found.entry["collocations"]
                    .as_array()
                    .map(|a| a
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join("; "))
                    .unwrap_or_default(),
                found.entry["example"].as_str().unwrap_or("")
            )
        } else {
            sentence
        };
        save_cards(&mut c, u, &found.base, &context, source, None, None)?;
    } else {
        // Course words have no entry in the library, so the card carries its own copy tied to one exam.
        // Reading words are English: never tie them to HSK, even while Chinese is the active
        // profile; fall back to the learner's most recent English profile.
        let exam = match i.exam.as_deref() {
            Some(e) => Exam::parse(e).filter(|e| e.lang() == "en"),
            None => match crate::api::active_exam(&c, u)?.filter(|e| e.lang() == "en") {
                Some(e) => Some(e),
                None => c
                    .query_row(
                        "SELECT exam FROM exam_profiles WHERE user_id=?1 AND exam IN ('toeic','ielts') ORDER BY updated_at DESC LIMIT 1",
                        [u],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()?
                    .and_then(|e| Exam::parse(&e)),
            },
        }
        .ok_or_else(|| ApiError::bad_request("Chọn kỳ thi (toeic hoặc ielts) để lưu từ này"))?;
        let context = if sentence.is_empty() {
            found.entry["example"].as_str().unwrap_or("").to_string()
        } else {
            sentence
        };
        let custom = json!({"word":found.base,"meaning_vi":found.entry["meaning_vi"],"example":context,"collocations":[found.base],"ipa":found.entry["ipa"],"example_vi":found.entry["example_vi"]}).to_string();
        save_cards(
            &mut c,
            u,
            &found.base,
            &context,
            source,
            Some(&custom),
            Some(exam),
        )?;
    }
    Ok(Json(json!({"ok":true,"word":found.base})))
}

// ---------------------------------------------------------------- reading time

#[derive(Deserialize)]
struct SessionStart {
    doc_id: i64,
}

async fn session_start(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(i): Json<SessionStart>,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    doc_meta(&c, i.doc_id)?;
    let now = chrono::Utc::now().timestamp();
    c.execute(
        "INSERT INTO reading_sessions(user_id,doc_id,started_at) VALUES(?1,?2,?3)",
        params![u, i.doc_id, now],
    )?;
    Ok(Json(json!({"id":c.last_insert_rowid(),"started_at":now})))
}

#[derive(Deserialize)]
struct SessionFinish {
    seconds: u32,
    #[serde(default)]
    words: u32,
}

fn wpm(words: i64, seconds: i64) -> Value {
    if words > 0 && seconds > 0 {
        json!((words as f64 * 60.0 / seconds as f64 * 10.0).round() / 10.0)
    } else {
        Value::Null
    }
}

/// (doc_id, started_at, seconds, words, doc words)
type SessionRow = (i64, i64, Option<i64>, Option<i64>, i64);

async fn session_finish(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<i64>,
    Json(i): Json<SessionFinish>,
) -> Result<Json<Value>, ApiError> {
    let mut c = s.db.conn();
    let tx = c.transaction()?;
    let row: Option<SessionRow> = tx
        .query_row(
            "SELECT doc_id,started_at,seconds,words,(SELECT words FROM reading_docs WHERE id=doc_id) FROM reading_sessions WHERE id=?1 AND user_id=?2",
            params![id, u],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let (doc_id, started, old_seconds, old_words, doc_words) =
        row.ok_or_else(ApiError::not_found)?;
    if let (Some(seconds), Some(words)) = (old_seconds, old_words) {
        return Ok(Json(
            json!({"id":id,"doc_id":doc_id,"seconds":seconds,"words":words,"wpm":wpm(words,seconds)}),
        ));
    }
    let seconds = i64::from(i.seconds)
        .min(7200)
        .min((chrono::Utc::now().timestamp() - started).max(0));
    if seconds == 0 {
        return Err(ApiError::bad_request("Phiên đọc cần ít nhất một giây"));
    }
    // A reader cannot plausibly exceed ~20 words per second; the cap keeps WPM honest.
    let words = i64::from(i.words).min(doc_words).min(seconds * 20);
    tx.execute(
        "UPDATE reading_sessions SET seconds=?1,words=?2,finished_at=datetime('now') WHERE id=?3",
        params![seconds, words, id],
    )?;
    tx.execute("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![u,db::today(),seconds])?;
    tx.commit()?;
    Ok(Json(
        json!({"id":id,"doc_id":doc_id,"seconds":seconds,"words":words,"wpm":wpm(words,seconds)}),
    ))
}

async fn sessions_list(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = s.db.conn();
    let mut st = c.prepare("SELECT s.id,s.doc_id,d.title,s.seconds,s.words,s.finished_at FROM reading_sessions s JOIN reading_docs d ON d.id=s.doc_id WHERE s.user_id=?1 AND s.finished_at IS NOT NULL ORDER BY s.id DESC LIMIT 20")?;
    let recent = st
        .query_map([u], |r| {
            let (seconds, words): (i64, i64) = (r.get(3)?, r.get(4)?);
            Ok(json!({"id":r.get::<_,i64>(0)?,"doc_id":r.get::<_,i64>(1)?,"title":r.get::<_,String>(2)?,"seconds":seconds,"words":words,"wpm":wpm(words,seconds),"finished_at":r.get::<_,String>(5)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let (seconds, words, sessions): (i64, i64, i64) = c.query_row(
        "SELECT COALESCE(SUM(seconds),0),COALESCE(SUM(words),0),COUNT(*) FROM reading_sessions WHERE user_id=?1 AND finished_at IS NOT NULL",
        [u],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    Ok(Json(
        json!({"recent":recent,"total_seconds":seconds,"total_words":words,"sessions":sessions,"avg_wpm":wpm(words,seconds)}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RSS: &str = r#"<?xml version="1.0"?><rss><channel><title>Feed</title>
<item><title>Wright &amp; Sons: The First Airplane</title><description><![CDATA[They <b>flew</b>.]]></description>
<link>https://learningenglish.voanews.com/a/wright/7998765.html</link><guid>https://learningenglish.voanews.com/a/wright/7998765.html</guid><pubDate>Mon, 17 Mar 2025 22:05:00 +0000</pubDate></item>
<item><title>Short link</title><link>https://learningenglish.voanews.com/a/8010810.html</link></item>
<item><title>Video page</title><link>https://learningenglish.voanews.com/z/1579</link></item>
<item><title>Duplicate</title><link>https://learningenglish.voanews.com/a/8010810.html</link></item>
</channel></rss>"#;

    fn body_paras() -> String {
        (1..=8)
            .map(|i| format!("<p>Paragraph {i} tells how two brothers built a small flying machine and tested it near the sea.</p>"))
            .collect()
    }

    fn page(extra: &str) -> String {
        format!(
            r#"<html><head><title>Fallback</title></head><body><h1 class="title pg-title">The First Airplane</h1>
<div id="article-content"><div class="wsw"><div class="wsw__embed"><audio class="video-js">
<source src="https://voa-audio.voanews.eu/vle/2025/a.mp3" type="audio/mp3" /></audio><p class="ta-c">No media source currently available</p></div>
<script>var x = "<p>script paragraph that must be ignored by the parser</p>";</script>
<figure><img src="a.jpg"><figcaption><p>Photo by AP</p></figcaption></figure>{}{extra}
<p>______________________________________</p><h2>Words in This Story</h2><p><strong>glider</strong> a flying object</p></div>
<div class="footer-toolbar"><p>Share this page with friends and family now</p></div></div></body></html>"#,
            body_paras()
        )
    }

    #[test]
    fn rss_items_use_article_ids_and_decode_text() {
        let items = parse_rss(RSS);
        assert_eq!(
            items
                .iter()
                .map(|i| i.source_id.as_str())
                .collect::<Vec<_>>(),
            ["7998765", "8010810"]
        );
        assert_eq!(items[0].title, "Wright & Sons: The First Airplane");
        assert_eq!(items[0].summary, "They flew.");
        assert_eq!(
            items[0].url,
            "https://learningenglish.voanews.com/a/7998765.html"
        );
        assert!(parse_rss("<rss></rss>").is_empty());
    }

    #[test]
    fn voa_article_keeps_only_body_text() {
        let a = parse_voa_article(&page("")).unwrap();
        assert_eq!(a.title, "The First Airplane");
        assert_eq!(a.paragraphs.len(), 8);
        assert!(a.paragraphs.iter().all(|p| p.starts_with("Paragraph")));
        assert_eq!(
            a.audio_url.as_deref(),
            Some("https://voa-audio.voanews.eu/vle/2025/a.mp3")
        );
        assert_eq!(parse_voa_article("<html></html>"), Err(Reject::NoBody));
    }

    #[test]
    fn voa_article_keeps_figures_at_their_position() {
        let a = parse_voa_article(&page(
            r#"<figure><img src="https://gdb.voanews.com/f.jpg" alt="Plane"/><figcaption>First flight</figcaption></figure>"#,
        ))
        .unwrap();
        assert_eq!(a.paragraphs.len(), 8);
        assert_eq!(a.figures.len(), 1);
        assert_eq!(a.figures[0].0, 8);
        assert_eq!(a.figures[0].1.caption, "First flight");
    }

    #[test]
    fn voa_article_with_wire_credit_is_rejected() {
        let ap =
            page("<p>WASHINGTON (AP) — Officials said on Monday that the plan would go ahead.</p>");
        assert_eq!(parse_voa_article(&ap), Err(Reject::Wire));
        let reuters = page("<p>The Associated Press and Reuters reported on this story.</p>");
        assert_eq!(parse_voa_article(&reuters), Err(Reject::Wire));
    }

    #[test]
    fn audio_only_from_voa_https_mp3() {
        assert!(audio_ok("https://voa-audio.voanews.eu/a/b.mp3").is_some());
        assert!(audio_ok("https://gdb.voanews.com/a.MP3").is_some());
        for bad in [
            "http://voa-audio.voanews.eu/a.mp3",
            "https://evil.example/a.mp3",
            "https://voanews.com.evil.example/a.mp3",
            "https://voa-audio.voanews.eu/a.exe",
        ] {
            assert!(audio_ok(bad).is_none(), "{bad}");
        }
    }

    const BOOK: &str = "The Project Gutenberg eBook of Test\r\n\r\nThis eBook is for the use of anyone anywhere.\r\n\r\n*** START OF THE PROJECT GUTENBERG EBOOK TEST ***\r\n\r\nProduced by Some Volunteers\r\n\r\nCONTENTS\r\n\r\nCHAPTER I. Down\r\nCHAPTER II. Up\r\nCHAPTER III. Out\r\n\r\nCHAPTER I.\r\n\r\nDown the Hole\r\n\r\nAlice was _very_ tired of sitting\r\nby her sister on the bank.\r\n\r\n[Illustration: a rabbit]\r\n\r\nShe thought of the Project Gutenberg license.\r\n\r\nCHAPTER II.\r\n\r\nThe Pool\r\n\r\n\"Curiouser and curiouser!\" cried Alice.\r\n\r\nTHE END\r\n\r\n*** END OF THE PROJECT GUTENBERG EBOOK TEST ***\r\n\r\nSection 1. General Terms of Use and Redistributing Project Gutenberg-tm electronic works\r\n";

    #[test]
    fn gutenberg_header_footer_and_brand_are_removed() {
        let blocks = gutenberg_blocks(BOOK);
        let text = blocks
            .iter()
            .flat_map(|b| b.lines.iter())
            .cloned()
            .collect::<Vec<_>>()
            .join("\n");
        assert!(!text.to_lowercase().contains("gutenberg"));
        assert!(
            !text.contains("Produced by")
                && !text.contains("Illustration")
                && !text.contains("anyone anywhere")
        );
        assert!(text.contains("Alice was very tired of sitting"));
        assert!(!text.contains('_'));
    }

    fn para(words: usize) -> String {
        (0..words)
            .map(|i| format!("w{}", i % 40))
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn book(body: &str) -> Vec<Chapter> {
        let raw = format!(
            "*** START OF THE PROJECT GUTENBERG EBOOK T ***\n\n{body}\n\n*** END OF THE PROJECT GUTENBERG EBOOK T ***\n"
        );
        split_chapters(gutenberg_blocks(&raw), "Test")
    }

    fn titles(chapters: &[Chapter]) -> Vec<&str> {
        chapters.iter().map(|c| c.title.as_str()).collect()
    }

    #[test]
    fn chapters_follow_headings_and_skip_contents() {
        let p = para(200);
        let chapters = book(&format!(
            "CONTENTS\nCHAPTER I. Down\nCHAPTER II. Up\nCHAPTER III. Out\n\n\nCHAPTER I.\n\nDown the Hole\n\n{p}\n\n[Illustration: a rabbit]\n\nCHAPTER II.\n\nThe Pool\n\n{p}\n\nCHAPTER III.\n\nOut\n\n{p}\n\nTHE END"
        ));
        assert_eq!(
            titles(&chapters),
            [
                "CHAPTER I. Down the Hole",
                "CHAPTER II. The Pool",
                "CHAPTER III. Out"
            ]
        );
        assert_eq!(chapters[0].paras, [p]);
    }

    #[test]
    fn roman_numbers_with_titles_and_parts() {
        let p = para(300);
        let mut body = String::from(
            "CONTENTS\n\nPART ONE\nOld Buccaneer\n\nI. THE FIRST . . . . 1\nII. THE SECOND . . . . 9\nIII. THE THIRD . . . . 17\n\n",
        );
        body.push_str("\n\nPART ONE--The Old Buccaneer\n\n");
        for (n, t) in [
            ("I", "The Old Dog"),
            ("II", "Black Dog"),
            ("III", "The Spot"),
            ("IV", "The Chest"),
        ] {
            body.push_str(&format!("\n\n{n}\n{t}\n\n{p}\n"));
        }
        let chapters = book(&body);
        assert_eq!(
            titles(&chapters),
            [
                "PART ONE--The Old Buccaneer — I The Old Dog",
                "II Black Dog",
                "III The Spot",
                "IV The Chest"
            ]
        );
    }

    #[test]
    fn spaced_story_titles_and_signs_in_collections() {
        let p = para(220);
        let mut body =
            String::from("Contents\nThe Wolf and Lamb\nThe Fox and Crow\nThe Sick Lion\n\n\n");
        for t in ["The Wolf and Lamb", "The Fox and Crow", "The Sick Lion"] {
            body.push_str(&format!(
                "\n\n\n{t}\n\n\n{p}\n\nTRESPASSERS\n\nWILL BE\n\nPROSECUTED\n\n{p}\n"
            ));
        }
        let chapters = book(&body);
        assert_eq!(
            titles(&chapters),
            ["The Wolf and Lamb", "The Fox and Crow", "The Sick Lion"]
        );
    }

    #[test]
    fn chapter_heading_hidden_in_illustration_brackets_is_kept() {
        let p = para(200);
        let chapters = book(&format!(
            "[Illustration: PRIDE\n\n\n\nChapter I.]\n\n{p}\n\nCHAPTER II.\n\n{p}\n\nPAGE\n\nCHAPTER III.\n\n{p}"
        ));
        assert_eq!(
            titles(&chapters),
            ["Chapter I.", "CHAPTER II.", "CHAPTER III."]
        );
    }

    #[test]
    fn tiny_chapters_merge_and_giant_ones_split() {
        let chapters = book(&format!(
            "CHAPTER I.\n\n{}\n\nCHAPTER II.\n\n{}\n\nCHAPTER III.\n\n{}\n\nCHAPTER IV.\n\n{}",
            para(60),
            para(200),
            vec![para(100); 90].join("\n\n"),
            para(30)
        ));
        let t = titles(&chapters);
        assert!(
            t[0].contains("CHAPTER I.") && t[0].contains("CHAPTER II."),
            "{t:?}"
        );
        assert!(t.iter().any(|x| x.contains("(phần 2)")), "{t:?}");
        assert!(
            chapters
                .iter()
                .all(|c| word_count(&c.paras) <= MAX_CHAPTER_WORDS)
        );
        assert!(chapters.iter().all(|c| word_count(&c.paras) >= 100));
        assert!(t.last().unwrap().contains("CHAPTER IV."), "{t:?}");
    }

    #[test]
    fn header_marks_copyrighted_books() {
        assert!(copyrighted(
            "Title: X\nCopyrighted Project Gutenberg eBook\n"
        ));
        assert!(!copyrighted("Title: X\nLanguage: English\n\n*** START"));
    }

    const OPDS_SEARCH: &str = r#"<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<id>http://www.gutenberg.org/ebooks/search.opds/?query=pride</id><title>Books: pride</title>
<entry><id>https://www.gutenberg.org/ebooks/authors/search.opds/?query=pride</id><title>Authors</title><content type="text">2 author names match your search.</content></entry>
<entry><id>https://www.gutenberg.org/ebooks/1342.opds</id><title>Pride and Prejudice</title><content type="text">Jane Austen</content><link href="data:image/png;base64,AAAA"/></entry>
<entry><id>https://www.gutenberg.org/ebooks/1342.opds</id><title>Pride and Prejudice</title><content type="text">Jane Austen</content></entry>
<entry><id>https://www.gutenberg.org/ebooks/777.opds</id><title>Orgueil et pr&#233;jug&#233;s (French)</title><content type="text">Austen</content></entry>
<entry><id>https://www.gutenberg.org/ebooks/26301.opds</id><title>Pride &amp; Prejudice (Illustrated)</title><content type="text">Jane Austen</content></entry>
</feed>"#;

    #[test]
    fn opds_search_skips_sections_duplicates_and_foreign_titles() {
        let hits = parse_opds_search(OPDS_SEARCH, "https://www.gutenberg.org");
        let got: Vec<(&str, &str, &str)> = hits
            .iter()
            .map(|h| (h.source_id.as_str(), h.title.as_str(), h.author.as_str()))
            .collect();
        assert_eq!(
            got,
            [
                ("1342", "Pride and Prejudice", "Jane Austen"),
                ("26301", "Pride & Prejudice (Illustrated)", "Jane Austen")
            ]
        );
        assert_eq!(
            hits[0].text_url,
            "https://www.gutenberg.org/cache/epub/1342/pg1342.txt"
        );
        assert_eq!(
            opds_book_id("https://www.gutenberg.org/ebooks/12.opds").as_deref(),
            Some("12")
        );
        assert!(
            opds_book_id("https://www.gutenberg.org/ebooks/subjects/search.opds/?query=x")
                .is_none()
        );
    }

    #[test]
    fn opds_book_entry_exposes_language_category_and_rights() {
        let entry = |rights: &str, lang: &str| {
            format!(
                r#"<feed><title>Pride and Prejudice by Jane Austen</title><entry><title>Pride and Prejudice</title><content type="xhtml"><div><p>Author: Austen, Jane, 1775-1817</p><p>Language: {lang}</p><p>Category: Text</p><p>Rights: {rights}</p></div></content></entry></feed>"#
            )
        };
        let ok = parse_opds_book(&entry("Public domain in the USA.", "English")).unwrap();
        assert_eq!(
            (ok.title.as_str(), ok.author.as_str()),
            ("Pride and Prejudice", "Jane Austen")
        );
        assert!(ok.english && ok.text && ok.public);
        let copyrighted =
            parse_opds_book(&entry("Copyrighted. Read the notice inside.", "English")).unwrap();
        assert!(!copyrighted.public);
        assert!(
            !parse_opds_book(&entry("Public domain in the USA.", "French"))
                .unwrap()
                .english
        );
    }

    #[test]
    fn remapper_keeps_the_same_paragraph_and_flags_vanished_ones() {
        let p = |t: &str| format!("{t} {}", para(60));
        let old = vec![vec![p("a"), p("b"), p("c"), p("d"), p("gone")]];
        let new = vec![vec![p("a"), p("b")], vec![p("c"), p("d")]];
        let m = Remapper::new(&old, &new);
        assert_eq!(m.position(0, 0), (0, 0, true));
        assert_eq!(m.position(0, 2), (1, 0, true));
        assert_eq!(m.position(0, 3), (1, 1, true));
        let (c, _, exact) = m.position(0, 4);
        assert!(!exact && c == 1);
        // vị trí vượt quá giới hạn không làm panic
        assert!(!m.position(9, 99).2);
    }

    #[test]
    fn resplit_moves_progress_and_marks_and_runs_once() {
        let (s, ..) = crate::regression::setup();
        let p = |t: &str| format!("{t} {}", para(150));
        let raw = format!(
            "*** START OF THE PROJECT GUTENBERG EBOOK T ***\n\nCHAPTER I.\n\nOne\n\n{}\n\n{}\n\nCHAPTER II.\n\nTwo\n\n{}\n\n{}\n\nCHAPTER III.\n\nThree\n\n{}\n\n*** END OF THE PROJECT GUTENBERG EBOOK T ***\n",
            p("c1a"),
            p("c1b"),
            p("c2a"),
            p("c2b"),
            p("c3a")
        );
        let old = [Chapter {
            title: "Phần 1".into(),
            paras: vec![
                p("c1a"),
                p("c1b"),
                p("c2a"),
                p("c2b"),
                p("c3a"),
                p("removed"),
            ],
        }];
        let d = NewDoc {
            kind: "book",
            source_id: "7",
            title: "T",
            author: "",
            level: "B1",
            level_source: "curated",
            genre: "",
            url: "",
            audio_url: None,
            source_note: "",
            body: None,
        };
        let (id, _) = store_doc(&mut s.db.conn(), &d, &old, ("B1", 5.0, 0.1), None).unwrap();
        let mut c = s.db.conn();
        c.execute("INSERT INTO reading_progress(user_id,doc_id,chapter,paragraph) VALUES(1,?1,0,3),(2,?1,0,5)", [id]).unwrap();
        c.execute("INSERT INTO reading_marks(user_id,doc_id,chapter,paragraph,kind,quote) VALUES(1,?1,0,2,'bookmark','q')", [id]).unwrap();
        assert_eq!(splitter_version(&c, id).unwrap(), 0);
        let approx = apply_resplit(&mut c, id, "T", &raw).unwrap();
        assert_eq!(approx, HashSet::from([2]));
        let pos = |u: i64| -> (i64, i64) {
            c.query_row(
                "SELECT chapter,paragraph FROM reading_progress WHERE user_id=?1",
                [u],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(pos(1), (1, 1)); // c2b
        assert_eq!(pos(2).0, 2); // đoạn đã mất -> chương gần nhất ở cuối
        let mark: (i64, i64) = c
            .query_row(
                "SELECT chapter,paragraph FROM reading_marks WHERE user_id=1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(mark, (1, 0)); // c2a
        let count: i64 = c
            .query_row(
                "SELECT chapter_count FROM reading_docs WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 3);
        assert_eq!(splitter_version(&c, id).unwrap(), SPLITTER_VERSION);
        assert!(apply_resplit(&mut c, id, "T", &raw).unwrap().is_empty());
    }

    #[test]
    fn markers_and_caps_titles() {
        for ok in [
            "CHAPTER I.",
            "Chapter 12",
            "BOOK TWO",
            "Part III: War",
            "IV.",
            "XII",
        ] {
            assert!(is_marker(ok), "{ok}");
        }
        for bad in [
            "I",
            "Chapter",
            "Chapters of life",
            "The chapter is long",
            "MIX it",
        ] {
            assert!(!is_marker(bad), "{bad}");
        }
        assert!(is_caps_title("A SCANDAL IN BOHEMIA"));
        assert!(!is_caps_title("Not caps"));
        assert!(!is_caps_title("WHAT?"));
    }

    #[test]
    fn without_headings_text_is_chunked_by_words() {
        let para = vec!["word ".repeat(100).trim().to_string(); 40]; // 4000 words
        let chapters = chunk(para, "Story");
        assert_eq!(chapters.len(), 3);
        assert_eq!(chapters[0].title, "Phần 1");
        assert!(word_count(&chapters[0].paras) >= CHUNK_WORDS);
        let short = chunk(vec!["a short tale".into()], "Story");
        assert_eq!((short.len(), short[0].title.as_str()), (1, "Story"));
    }

    #[test]
    fn level_grows_with_sentence_length_and_rare_words() {
        let familiar: HashSet<String> = COMMON.split_whitespace().map(String::from).collect();
        let easy = vec!["The boy saw the man. She had a good day. They came home.".to_string()];
        let hard = vec!["Notwithstanding considerable epistemological reservations, the commissioners promulgated extraordinarily convoluted regulations concerning administrative jurisdiction throughout the territories.".to_string()];
        let (e, easy_len, easy_rare) = estimate_level(&easy, &familiar);
        let (h, hard_len, hard_rare) = estimate_level(&hard, &familiar);
        assert_eq!(e, "A2");
        assert_eq!(h, "C1");
        assert!(hard_len > easy_len && hard_rare > easy_rare);
        assert_eq!(estimate_level(&[], &familiar).0, "");
    }

    #[test]
    fn inflected_forms_reduce_to_base_words() {
        let f = |w: &str| base_forms(w);
        assert!(f("studies").contains(&"study".into()));
        assert!(f("approved").contains(&"approve".into()));
        assert!(f("stopped").contains(&"stop".into()));
        assert!(f("running").contains(&"run".into()));
        assert!(f("making").contains(&"make".into()));
        assert!(f("boxes").contains(&"box".into()));
        assert!(f("budgets").contains(&"budget".into()));
        assert!(f("Alice’s").contains(&"alice".into()));
        assert_eq!(f("The"), ["the"]);
    }

    #[test]
    fn lookup_finds_inflected_library_words() {
        let (s, ..) = crate::regression::setup();
        let w = s.library.words.first().unwrap();
        let found = find_entry(&s.library, &format!("{}s", w.word)).unwrap();
        assert_eq!(found.base.to_lowercase(), w.word.to_lowercase());
        assert!(found.library);
        let course =
            s.library.course_words.iter().find(|c| {
                s.library.word(&c.term).is_none() && c.term.chars().all(char::is_alphabetic)
            });
        if let Some(c) = course {
            let found = find_entry(&s.library, &c.term.to_uppercase()).unwrap();
            assert!(!found.library);
            assert_eq!(found.entry["source"], "course");
        }
        assert!(find_entry(&s.library, "zzzqqq").is_none());
    }

    #[test]
    fn hosts_are_restricted_to_the_allow_list_and_configured_bases() {
        let url = |u: &str| reqwest::Url::parse(u).unwrap();
        let base = "http://127.0.0.1:9000";
        assert!(allowed(
            &url("https://www.gutenberg.org/a.txt"),
            &GUTENBERG_HOSTS,
            &[]
        ));
        assert!(allowed(
            &url("http://127.0.0.1:9000/a"),
            &GUTENBERG_HOSTS,
            &[base]
        ));
        for bad in [
            "http://www.gutenberg.org/a.txt",
            "https://gutenberg.org.evil.example/a.txt",
            "https://www.gutenberg.org:8443/a.txt",
            "https://user@www.gutenberg.org/a.txt",
            "http://127.0.0.1:9001/a",
            "http://localhost:9000/a",
            "file:///etc/passwd",
        ] {
            assert!(!allowed(&url(bad), &GUTENBERG_HOSTS, &[base]), "{bad}");
        }
        assert!(!allowed(&url("https://gutendex.com/x"), &VOA_HOSTS, &[]));
    }

    #[test]
    fn gutendex_results_keep_only_free_english_texts() {
        let v = json!({"results":[
            {"id":1,"title":"Free","authors":[{"name":"Doyle, Arthur Conan"}],"languages":["en"],"copyright":false,"download_count":5,"formats":{"text/plain; charset=utf-8":"https://www.gutenberg.org/ebooks/1.txt.utf-8"}},
            {"id":2,"title":"Copyrighted","authors":[],"languages":["en"],"copyright":true,"formats":{"text/plain; charset=utf-8":"https://www.gutenberg.org/x"}},
            {"id":3,"title":"Unknown","authors":[],"languages":["en"],"copyright":null,"formats":{"text/plain; charset=utf-8":"https://www.gutenberg.org/x"}},
            {"id":4,"title":"French","authors":[],"languages":["fr"],"copyright":false,"formats":{"text/plain; charset=utf-8":"https://www.gutenberg.org/x"}},
            {"id":5,"title":"No text","authors":[],"languages":["en"],"copyright":false,"formats":{"text/html":"https://www.gutenberg.org/x"}}]});
        let hits = parse_gutendex(&v);
        assert_eq!(hits.len(), 1);
        assert_eq!(
            (hits[0].source_id.as_str(), hits[0].author.as_str()),
            ("1", "Arthur Conan Doyle")
        );
    }

    fn doc(s: &AppState) -> i64 {
        let chapters = vec![
            Chapter {
                title: "One".into(),
                paras: vec!["a b c".into(), "d e f".into()],
            },
            Chapter {
                title: "Two".into(),
                paras: vec!["g h i".into()],
            },
        ];
        let d = NewDoc {
            kind: "book",
            source_id: "1",
            title: "T",
            author: "A",
            level: "B1",
            level_source: "curated",
            genre: "",
            url: "",
            audio_url: None,
            source_note: "n",
            body: None,
        };
        let (id, created) =
            store_doc(&mut s.db.conn(), &d, &chapters, ("B1", 5.0, 0.1), None).unwrap();
        assert!(created);
        let (again, created) =
            store_doc(&mut s.db.conn(), &d, &chapters, ("B1", 5.0, 0.1), None).unwrap();
        assert_eq!((again, created), (id, false));
        id
    }

    #[tokio::test]
    async fn progress_and_marks_are_per_user_and_validated() {
        let (s, ..) = crate::regression::setup();
        let id = doc(&s);
        let put = |u, chapter, paragraph| {
            progress_put(
                State(s.clone()),
                CurrentUser(u),
                Json(ProgressPut {
                    doc_id: id,
                    chapter,
                    paragraph,
                    finished: None,
                }),
            )
        };
        assert_eq!(put(1, 0, 1).await.unwrap().0["progress"]["percent"], 33);
        assert_eq!(put(1, 2, 0).await.unwrap_err().0, StatusCode::NOT_FOUND);
        assert_eq!(put(1, 0, 2).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        let none = progress_get(
            State(s.clone()),
            CurrentUser(2),
            Query(ProgressQuery { doc_id: Some(id) }),
        )
        .await
        .unwrap();
        assert!(none.0["progress"].is_null());
        let list = progress_get(
            State(s.clone()),
            CurrentUser(1),
            Query(ProgressQuery { doc_id: None }),
        )
        .await
        .unwrap();
        assert_eq!(list.0["items"][0]["title"], "T");

        let add = |u, kind: &str, quote: &str, note: &str| {
            marks_add(
                State(s.clone()),
                CurrentUser(u),
                Json(MarkAdd {
                    doc_id: id,
                    chapter: 0,
                    paragraph: 0,
                    kind: kind.into(),
                    quote: quote.into(),
                    note: note.into(),
                }),
            )
        };
        let (status, Json(m)) = add(1, "highlight", "a b", "").await.unwrap();
        assert_eq!(status, StatusCode::CREATED);
        let mark = m["id"].as_i64().unwrap();
        assert_eq!(
            add(1, "highlight", "", "").await.unwrap_err().0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            add(1, "note", "", &"x".repeat(501)).await.unwrap_err().0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            add(1, "bogus", "a", "").await.unwrap_err().0,
            StatusCode::BAD_REQUEST
        );
        let first = add(1, "bookmark", "", "").await.unwrap();
        let second = add(1, "bookmark", "", "").await.unwrap();
        assert_eq!((first.0, second.0), (StatusCode::CREATED, StatusCode::OK));
        assert_eq!(first.1.0["id"], second.1.0["id"]);

        let other = marks_list(
            State(s.clone()),
            CurrentUser(2),
            Query(MarkQuery { doc_id: None }),
        )
        .await
        .unwrap();
        assert!(other.0["marks"].as_array().unwrap().is_empty());
        let denied = marks_remove(State(s.clone()), CurrentUser(2), Path(mark)).await;
        assert_eq!(denied.unwrap_err().0, StatusCode::NOT_FOUND);
        let _ = marks_remove(State(s.clone()), CurrentUser(1), Path(mark))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn sessions_count_activity_and_cap_words() {
        let (s, ..) = crate::regression::setup();
        let id = doc(&s);
        let Json(started) = session_start(
            State(s.clone()),
            CurrentUser(1),
            Json(SessionStart { doc_id: id }),
        )
        .await
        .unwrap();
        let sid = started["id"].as_i64().unwrap();
        s.db.conn()
            .execute(
                "UPDATE reading_sessions SET started_at=started_at-120 WHERE id=?1",
                [sid],
            )
            .unwrap();
        let denied = session_finish(
            State(s.clone()),
            CurrentUser(2),
            Path(sid),
            Json(SessionFinish {
                seconds: 60,
                words: 5,
            }),
        )
        .await;
        assert_eq!(denied.unwrap_err().0, StatusCode::NOT_FOUND);
        let Json(done) = session_finish(
            State(s.clone()),
            CurrentUser(1),
            Path(sid),
            Json(SessionFinish {
                seconds: 60,
                words: 1000,
            }),
        )
        .await
        .unwrap();
        assert_eq!(
            (done["seconds"].as_i64(), done["words"].as_i64()),
            (Some(60), Some(9))
        );
        assert_eq!(done["wpm"], 9.0);
        let again = session_finish(
            State(s.clone()),
            CurrentUser(1),
            Path(sid),
            Json(SessionFinish {
                seconds: 3,
                words: 1,
            }),
        )
        .await
        .unwrap();
        assert_eq!(again.0["seconds"], 60);
        let active: i64 =
            s.db.conn()
                .query_row("SELECT seconds FROM activity WHERE user_id=1", [], |r| {
                    r.get(0)
                })
                .unwrap();
        assert_eq!(active, 60);
    }
}

#[cfg(test)]
mod shelf_dump {
    use super::*;

    /// Chạy tay: SHELF_DIR=<thư mục chứa <id>.txt> cargo test dump_shelf -- --ignored --nocapture
    #[test]
    #[ignore]
    fn dump_shelf_chapters() {
        let dir = std::env::var("SHELF_DIR").unwrap();
        for (id, title, ..) in SHELF {
            let raw = std::fs::read(format!("{dir}/{id}.txt")).unwrap();
            let chapters = split_chapters(gutenberg_blocks(&String::from_utf8_lossy(&raw)), title);
            let words: Vec<usize> = chapters.iter().map(|c| word_count(&c.paras)).collect();
            println!(
                "== {id} {title}: {} ch, min {} max {}",
                chapters.len(),
                words.iter().min().unwrap_or(&0),
                words.iter().max().unwrap_or(&0)
            );
            for (i, c) in chapters.iter().enumerate() {
                println!("  {i:>3} [{:>5}] {}", words[i], c.title);
            }
        }
    }
}
