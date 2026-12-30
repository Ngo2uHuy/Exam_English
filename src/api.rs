use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex},
    time::Instant,
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use rand::seq::SliceRandom;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::CachedExt;
use crate::{
    auth::{self, CurrentUser},
    config::Config,
    content::{self, Exam, Library, Skill},
    db::{self, Db},
    scoring,
};

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub library: Arc<Library>,
    pub config: Config,
    pub youtube: reqwest::Client,
    pub reading: reqwest::Client,
    pub dummy_hash: Arc<String>,
    pub auth_slots: Arc<tokio::sync::Semaphore>,
    pub auth_attempts: Arc<Mutex<HashMap<IpAddr, (Instant, u32)>>>,
    pub timer_seen: Arc<Mutex<HashMap<i64, Instant>>>,
}

impl AppState {
    pub fn new(db: Db, library: Arc<Library>, config: Config) -> anyhow::Result<Self> {
        let dummy_hash = auth::hash_password("unused-login-timing-placeholder")
            .map_err(|e| anyhow::anyhow!(e.1))?;
        Ok(Self {
            db,
            library,
            config,
            youtube: crate::youtube::client()?,
            reading: crate::reading::client()?,
            dummy_hash: Arc::new(dummy_hash),
            auth_slots: Arc::new(tokio::sync::Semaphore::new(4)),
            auth_attempts: Arc::new(Mutex::new(HashMap::new())),
            timer_seen: Arc::new(Mutex::new(HashMap::new())),
        })
    }
}

#[derive(Debug)]
pub struct ApiError(pub StatusCode, pub String);

impl ApiError {
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self(StatusCode::BAD_REQUEST, message.into())
    }
    pub fn unauthorized() -> Self {
        Self(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập".into())
    }
    pub fn not_found() -> Self {
        Self(StatusCode::NOT_FOUND, "Không tìm thấy dữ liệu".into())
    }
    pub fn internal(error: impl std::fmt::Display) -> Self {
        tracing::error!("{error}");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Không thể xử lý yêu cầu lúc này".into(),
        )
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        Self::internal(e)
    }
}
impl From<serde_json::Error> for ApiError {
    fn from(e: serde_json::Error) -> Self {
        Self::internal(e)
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/assets/{filename}", get(asset))
        .route("/api/toeic-source/media/{filename}", get(toeic_source_media))
        .route("/api/ielts-source/media/{filename}", get(ielts_source_media))
        .route(
            "/",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/html; charset=utf-8",
                    include_str!("../static/index.html"),
                )
            }),
        )
        .route(
            "/app.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/app.js"),
                )
            }),
        )
        .route(
            "/experience.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/experience.js"),
                )
            }),
        )
        .route(
            "/style.css",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/css; charset=utf-8",
                    include_str!("../static/style.css"),
                )
            }),
        )
        .route(
            "/platform.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/platform.js"),
                )
            }),
        )
        .route(
            "/reading.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/reading.js"),
                )
            }),
        )
        .route(
            "/reports.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/reports.js"),
                )
            }),
        )
        .route(
            "/roadmap.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/roadmap.js"),
                )
            }),
        )
        .route(
            "/zh.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/zh.js"),
                )
            }),
        )
        .route(
            "/cjk.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/cjk.js"),
                )
            }),
        )
        .route(
            "/ja.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/ja.js"),
                )
            }),
        )
        .route(
            "/ko.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/ko.js"),
                )
            }),
        )
        .route(
            "/session.js",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "text/javascript; charset=utf-8",
                    include_str!("../static/session.js"),
                )
            }),
        )
        .route("/sw.js", get(|| async { service_worker() }))
        .route(
            "/manifest.webmanifest",
            get(|h: HeaderMap| async move {
                static_asset(
                    &h,
                    "application/manifest+json",
                    include_str!("../static/manifest.webmanifest"),
                )
            }),
        )
        .route(
            "/icon.svg",
            get(|h: HeaderMap| async move {
                static_asset(&h, "image/svg+xml", include_str!("../static/icon.svg"))
            }),
        )
        .route("/api/relations", get(|| async {
            Json(json!({
                "word_relations": serde_json::from_str::<Value>(include_str!("../data/relations/word-relations.json")).unwrap_or_else(|_| json!({})),
                "proverbs": serde_json::from_str::<Value>(include_str!("../data/relations/proverbs.json")).unwrap_or_else(|_| json!({})),
            }))
        }))
        .route("/api/auth/register", post(auth::register))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/me", get(me))
        .route("/api/profile", get(profile_get).put(profile_put))
        .route("/api/profiles", get(profiles_list))
        .route("/api/profile/active", post(profile_active))
        .route("/api/catalog", get(catalog))
        .route("/api/practice", post(practice_start))
        .route("/api/practice/{id}", get(practice_get))
        .route("/api/practice/{id}/submit", post(practice_submit))
        .route("/api/progress", get(progress))
        .route("/api/lessons", get(lessons))
        .route("/api/vocab", get(vocab))
        .merge(crate::levels::routes())
        .merge(crate::courses::routes())
        .merge(crate::srs::routes())
        .merge(crate::topics::routes())
        .merge(crate::grammar::routes())
        .merge(crate::learning::routes())
        .merge(crate::production::routes())
        .merge(crate::corrections::routes())
        .merge(crate::pairs::routes())
        .merge(crate::tests_api::routes())
        .merge(crate::ai::routes())
        .merge(crate::hints::routes())
        .merge(crate::youtube::routes())
        .merge(crate::reading::routes())
        .merge(crate::reports::routes())
        .merge(crate::roadmap::routes())
        .merge(crate::timer::routes())
        .merge(crate::metrics::routes())
        .merge(crate::session::routes())
        .merge(crate::habits::routes())
        .merge(crate::zh::routes())
        .merge(crate::ja::routes())
        .merge(crate::ko::routes())
        .merge(crate::cjk::strokes::routes())
        .fallback(|| async { ApiError::not_found() })
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(middleware::from_fn_with_state(state.clone(), exam_scope))
        .layer(middleware::from_fn(security))
        .with_state(state)
}

async fn toeic_source_media(
    _user: CurrentUser,
    Path(filename): Path<String>,
) -> Result<Response, ApiError> {
    source_media(filename, "EXAM_CORPUS_DIR", "data/exams/toeic").await
}

async fn ielts_source_media(
    _user: CurrentUser,
    Path(filename): Path<String>,
) -> Result<Response, ApiError> {
    source_media(filename, "IELTS_CORPUS_DIR", "data/exams").await
}

async fn source_media(
    filename: String,
    variable: &str,
    default_directory: &str,
) -> Result<Response, ApiError> {
    let (digest, ext) = filename.split_once('.').ok_or_else(ApiError::not_found)?;
    if digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(ApiError::not_found());
    }
    let mime = match ext {
        "mp3" => "audio/mpeg",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err(ApiError::not_found()),
    };
    let root = std::env::var_os(variable)
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| default_directory.into());
    let root = tokio::fs::canonicalize(root.join("media"))
        .await
        .map_err(|_| ApiError::not_found())?;
    let path = tokio::fs::canonicalize(root.join(filename))
        .await
        .map_err(|_| ApiError::not_found())?;
    if !path.starts_with(&root) {
        return Err(ApiError::not_found());
    }
    let bytes = tokio::fs::read(path)
        .await
        .map_err(|_| ApiError::not_found())?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, no-cache"),
        ],
        bytes,
    )
        .into_response())
}

async fn asset(
    State(state): State<AppState>,
    _user: CurrentUser,
    Path(filename): Path<String>,
) -> Result<Response, ApiError> {
    let mime = if filename.ends_with(".png") {
        "image/png"
    } else if filename.ends_with(".jpg") || filename.ends_with(".jpeg") {
        "image/jpeg"
    } else if filename.ends_with(".webp") {
        "image/webp"
    } else if filename.ends_with(".gif") {
        "image/gif"
    } else if filename.starts_with("tooich-speech-") && filename.ends_with(".mp3") {
        "audio/mpeg"
    } else {
        return Err(ApiError::not_found());
    };
    if filename.len() > 120
        || !filename
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        || filename.starts_with('.')
    {
        return Err(ApiError::not_found());
    }
    let asset_dir = if mime == "audio/mpeg" {
        state.config.content_dir.join("tooich-private/audio")
    } else {
        state.config.content_dir.join("assets")
    };
    let root = tokio::fs::canonicalize(asset_dir)
        .await
        .map_err(|_| ApiError::not_found())?;
    let path = tokio::fs::canonicalize(root.join(&filename))
        .await
        .map_err(|_| ApiError::not_found())?;
    if !path.starts_with(&root) {
        return Err(ApiError::not_found());
    }
    let bytes = tokio::fs::read(path)
        .await
        .map_err(|_| ApiError::not_found())?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, max-age=3600"),
        ],
        bytes,
    )
        .into_response())
}

/// Assets are revalidated on every load: an unchanged file costs a 304 instead of the full body,
/// and a new build is picked up immediately because the tag is a hash of the embedded text.
fn static_asset(headers: &HeaderMap, content_type: &'static str, body: &'static str) -> Response {
    let tag = format!("\"{:016x}\"", fnv1a(body.as_bytes()));
    let cache = [
        (header::CACHE_CONTROL, "no-cache".to_owned()),
        (header::ETAG, tag.clone()),
    ];
    let fresh = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == tag));
    if fresh {
        return (StatusCode::NOT_MODIFIED, cache).into_response();
    }
    (cache, [(header::CONTENT_TYPE, content_type)], body).into_response()
}

fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, &b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}

/// The worker's version is a hash of every embedded asset, so each build gets its own cache.
fn service_worker() -> Response {
    const ASSETS: [&str; 15] = [
        include_str!("../static/index.html"),
        include_str!("../static/app.js"),
        include_str!("../static/session.js"),
        include_str!("../static/experience.js"),
        include_str!("../static/platform.js"),
        include_str!("../static/reading.js"),
        include_str!("../static/reports.js"),
        include_str!("../static/roadmap.js"),
        include_str!("../static/zh.js"),
        include_str!("../static/cjk.js"),
        include_str!("../static/ja.js"),
        include_str!("../static/ko.js"),
        include_str!("../static/style.css"),
        include_str!("../static/manifest.webmanifest"),
        include_str!("../static/icon.svg"),
    ];
    let script = include_str!("../static/sw.js");
    let hash = ASSETS
        .iter()
        .copied()
        .chain([script])
        .flat_map(str::bytes)
        .fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
            (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
        });
    (
        [
            (header::CONTENT_TYPE, "text/javascript; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
            (
                header::HeaderName::from_static("service-worker-allowed"),
                "/",
            ),
        ],
        script.replace("__VERSION__", &format!("{hash:016x}")),
    )
        .into_response()
}

/// GET endpoints answered from the active profile. Pages send `?exam=` so offline caches are
/// keyed per exam; a stale exam is refused instead of caching one exam's data under another's key.
const ACTIVE_SCOPED: [&str; 10] = [
    "/api/dashboard",
    "/api/progress",
    "/api/plan",
    "/api/roadmap",
    "/api/roadmap/calendar",
    "/api/reports/summary",
    "/api/reports/weekly",
    "/api/errors",
    "/api/submissions",
    "/api/grammar",
];

async fn exam_scope(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let scoped = request.method() == Method::GET && ACTIVE_SCOPED.contains(&request.uri().path());
    let wanted = scoped
        .then(|| {
            request.uri().query().and_then(|q| {
                q.split('&')
                    .find_map(|kv| kv.strip_prefix("exam="))
                    .map(str::to_owned)
            })
        })
        .flatten();
    let Some(wanted) = wanted else {
        return next.run(request).await;
    };
    let Some(wanted) = Exam::parse(&wanted) else {
        return ApiError::bad_request("exam phải là toeic, ielts, hsk hoặc jlpt").into_response();
    };
    let (mut parts, body) = request.into_parts();
    // Unauthenticated requests fall through so the handler answers 401 as usual.
    if let Ok(CurrentUser(user)) =
        <CurrentUser as axum::extract::FromRequestParts<AppState>>::from_request_parts(
            &mut parts, &state,
        )
        .await
    {
        match active_exam(&state.db.conn(), user) {
            Ok(Some(active)) if active != wanted => {
                return ApiError(
                    StatusCode::CONFLICT,
                    format!(
                        "Hồ sơ đang dùng là {}; tải lại trang để đổi ngôn ngữ",
                        active.as_str()
                    ),
                )
                .into_response();
            }
            Err(e) => return ApiError::from(e).into_response(),
            _ => {}
        }
    }
    next.run(Request::from_parts(parts, body)).await
}

async fn security(request: Request, next: Next) -> Response {
    let api = request.uri().path().starts_with("/api/");
    // Custom header requires a same-origin fetch; no CORS permissions are granted.
    if api
        && !matches!(
            *request.method(),
            Method::GET | Method::HEAD | Method::OPTIONS
        )
        && request
            .headers()
            .get("x-exam-request")
            .and_then(|v| v.to_str().ok())
            != Some("1")
    {
        return ApiError(StatusCode::FORBIDDEN, "Thiếu header X-Exam-Request".into())
            .into_response();
    }
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    // Keep a handler's own policy (assets are cacheable); everything else must not be stored.
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://i.ytimg.com; media-src 'self' blob: https://voa-audio.voanews.eu; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"));
    response
}

async fn me(
    State(state): State<AppState>,
    CurrentUser(id): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let user = state.db.conn().query_row_cached("SELECT username,display_name FROM users WHERE id=?1", [id], |r| Ok(json!({"id":id,"username":r.get::<_,String>(0)?,"display_name":r.get::<_,String>(1)?})))?;
    Ok(Json(user))
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Profile {
    exam: Exam,
    target: f64,
    exam_date: Option<String>,
    daily_minutes: u32,
}

/// Exam of the active profile; it decides the language of everything the learner sees.
pub fn active_exam(c: &rusqlite::Connection, user: i64) -> rusqlite::Result<Option<Exam>> {
    Ok(
        c.query_row_cached("SELECT exam FROM profiles WHERE user_id=?1", [user], |r| {
            r.get::<_, String>(0)
        })
        .optional()?
        .and_then(|e| Exam::parse(&e)),
    )
}

/// `answers.exam`/`attempts.exam` codes of the active language: the exam itself and its
/// foundation pseudo-exam. Without a profile only English foundation practice exists.
pub fn exam_codes(c: &rusqlite::Connection, user: i64) -> rusqlite::Result<[&'static str; 2]> {
    Ok(match active_exam(c, user)? {
        Some(exam) => [exam.as_str(), exam.foundation_code()],
        None => ["", Exam::Toeic.foundation_code()],
    })
}

fn read_profile(db: &Db, id: i64) -> Result<Option<Profile>, ApiError> {
    let row: Option<(String, f64, Option<String>, u32)> = db
        .conn()
        .query_row(
            "SELECT exam,target,exam_date,daily_minutes FROM profiles WHERE user_id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    row.map(|(exam, target, exam_date, daily_minutes)| {
        Ok(Profile {
            exam: Exam::parse(&exam).ok_or_else(|| ApiError::internal("invalid stored exam"))?,
            target,
            exam_date,
            daily_minutes,
        })
    })
    .transpose()
}

fn profile_json(p: Option<Profile>) -> Value {
    p.map_or(Value::Null, |p| {
        let mut v = json!(p);
        v["lang"] = json!(p.exam.lang());
        v
    })
}

async fn profile_get(
    State(state): State<AppState>,
    CurrentUser(id): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(profile_json(read_profile(&state.db, id)?)))
}

async fn profiles_list(
    State(state): State<AppState>,
    CurrentUser(id): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let c = state.db.conn();
    let mut st = c.prepare_cached("SELECT exam,target,exam_date,daily_minutes,diagnostic_done FROM exam_profiles WHERE user_id=?1 ORDER BY exam")?;
    let mut profiles = st
        .query_map([id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                json!({"target":r.get::<_,f64>(1)?,"exam_date":r.get::<_,Option<String>>(2)?,"daily_minutes":r.get::<_,i64>(3)?,"diagnostic_done":r.get::<_,bool>(4)?}),
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        // Rows from a newer build with an unknown exam are skipped rather than failing the list.
        .filter_map(|(exam, mut v)| {
            let exam = Exam::parse(&exam)?;
            v["exam"] = json!(exam);
            v["lang"] = json!(exam.lang());
            Some((exam, v))
        })
        .collect::<Vec<_>>();
    // English, Chinese, then Japanese (LANGS order): the switcher lists them in this order.
    profiles.sort_by_key(|(exam, _)| {
        (
            content::LANGS.iter().position(|l| *l == exam.lang()),
            exam.as_str(),
        )
    });
    let profiles: Vec<Value> = profiles.into_iter().map(|(_, v)| v).collect();
    Ok(Json(
        json!({"active":active_exam(&c, id)?,"profiles":profiles}),
    ))
}

#[derive(Deserialize)]
struct ActiveInput {
    exam: Exam,
}

async fn profile_active(
    State(state): State<AppState>,
    CurrentUser(id): CurrentUser,
    Json(input): Json<ActiveInput>,
) -> Result<Json<Value>, ApiError> {
    let changed = state.db.conn().execute_cached(
        "UPDATE users SET active_exam=?2 WHERE id=?1 AND EXISTS(SELECT 1 FROM exam_profiles WHERE user_id=?1 AND exam=?2)",
        params![id, input.exam.as_str()],
    )?;
    if changed == 0 {
        return Err(ApiError(
            StatusCode::NOT_FOUND,
            "Chưa có hồ sơ mục tiêu cho kỳ thi này".into(),
        ));
    }
    Ok(Json(profile_json(read_profile(&state.db, id)?)))
}

async fn profile_put(
    State(state): State<AppState>,
    CurrentUser(id): CurrentUser,
    Json(input): Json<Profile>,
) -> Result<Json<Value>, ApiError> {
    crate::levels::validate_target(input.exam, input.target).map_err(ApiError::bad_request)?;
    if !(15..=720).contains(&input.daily_minutes) {
        return Err(ApiError::bad_request("Thời gian học 15–720 phút/ngày"));
    }
    if let Some(date) = &input.exam_date {
        let date = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .map_err(|_| ApiError::bad_request("Ngày thi cần có dạng YYYY-MM-DD"))?;
        if date < chrono::Local::now().date_naive() {
            return Err(ApiError::bad_request("Ngày thi không được ở quá khứ"));
        }
    }
    // Each exam keeps its own estimates. HSK and JLPT section scores depend on the level sat
    // (JLPT 得点区分 differ between N1–N3 and N4–N5, TOPIK I has no writing while II does),
    // so a new target level invalidates them.
    let level_bound = matches!(input.exam, Exam::Hsk | Exam::Jlpt | Exam::Topik);
    let mut conn = state.db.conn();
    let tx = conn.transaction()?;
    tx.execute_cached(
        "INSERT INTO exam_profiles(user_id,exam,target,exam_date,daily_minutes) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(user_id,exam) DO UPDATE SET target=excluded.target,exam_date=excluded.exam_date,daily_minutes=excluded.daily_minutes,
         est_listening=CASE WHEN ?6 AND exam_profiles.target<>excluded.target THEN NULL ELSE exam_profiles.est_listening END,
         est_reading=CASE WHEN ?6 AND exam_profiles.target<>excluded.target THEN NULL ELSE exam_profiles.est_reading END,
         est_writing=CASE WHEN ?6 AND exam_profiles.target<>excluded.target THEN NULL ELSE exam_profiles.est_writing END,
         est_speaking=CASE WHEN ?6 AND exam_profiles.target<>excluded.target THEN NULL ELSE exam_profiles.est_speaking END,
         est_json=CASE WHEN ?6 AND exam_profiles.target<>excluded.target THEN NULL ELSE exam_profiles.est_json END,
         diagnostic_done=CASE WHEN ?6 AND exam_profiles.target<>excluded.target THEN 0 ELSE exam_profiles.diagnostic_done END,updated_at=datetime('now')",
        params![id,input.exam.as_str(),input.target,input.exam_date,input.daily_minutes,level_bound],
    )?;
    tx.execute_cached(
        "UPDATE users SET active_exam=?2 WHERE id=?1",
        params![id, input.exam.as_str()],
    )?;
    tx.commit()?;
    Ok(Json(profile_json(Some(input))))
}

#[derive(Deserialize)]
struct LessonsQuery {
    exam: Exam,
    /// `html=1`: the page only renders `body_html`, so the Markdown source is left out.
    html: Option<u8>,
}

#[derive(Deserialize)]
struct CatalogQuery {
    exam: Exam,
    /// HSK only: count just this level (7 covers the shared 7–9 paper).
    hsk_level: Option<u8>,
    /// JLPT only: count just this N level (1..5).
    jlpt_level: Option<u8>,
}

/// HSK 7–9 share one paper, so levels compare by band.
fn hsk_band(level: u8) -> u8 {
    crate::levels::paper(Exam::Hsk, level)
}

fn item_in_level(item: &content::Item, level: Option<u8>) -> bool {
    level.is_none_or(|l| item.hsk_level.is_some_and(|h| hsk_band(h) == hsk_band(l)))
}

/// `jlpt_level` filter: 1..5 and only for JLPT, like `hsk_level` for HSK.
fn check_jlpt_level(exam: Exam, level: Option<u8>) -> Result<(), ApiError> {
    if level.is_some_and(|n| {
        exam != Exam::Jlpt || crate::levels::validate_target(exam, f64::from(n)).is_err()
    }) {
        return Err(ApiError::bad_request("jlpt_level 1–5, chỉ dùng cho JLPT"));
    }
    Ok(())
}

async fn catalog(
    State(state): State<AppState>,
    _user: CurrentUser,
    Query(query): Query<CatalogQuery>,
) -> Result<Json<Value>, ApiError> {
    if query
        .hsk_level
        .is_some_and(|l| query.exam != Exam::Hsk || !(1..=9).contains(&l))
    {
        return Err(ApiError::bad_request("hsk_level 1–9, chỉ dùng cho HSK"));
    }
    check_jlpt_level(query.exam, query.jlpt_level)?;
    let sections: Vec<Value> = content::SECTIONS.iter().filter(|s| s.exam == query.exam).map(|s| {
        let items: Vec<_> = state.library.items_in(s.exam,Some(s.skill),Some(s.code)).filter(|it| item_in_level(it, query.hsk_level) && query.jlpt_level.is_none_or(|n| it.jlpt_level == Some(n))).collect();
        let tasks = state.library.tasks.iter().filter(|t| t.exam==s.exam && t.skill==s.skill && t.section==s.code).count();
        let mut levels: std::collections::BTreeMap<u8, usize> = Default::default();
        let mut qtypes: std::collections::BTreeSet<String> = Default::default();
        for it in &items {
            if let Some(l) = it.exam_level() {
                *levels.entry(if it.exam == Exam::Hsk { hsk_band(l) } else { l }).or_default() += 1;
            }
            qtypes.extend(it.questions.iter().map(|q| serde_json::to_value(q.kind).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default()));
        }
        json!({"skill":s.skill,"section":s.code,"name_vi":s.name_vi,"items":items.len(),"questions":items.iter().map(|it| it.questions.len()).sum::<usize>(),"tasks":tasks,
            "practice":content::is_item_section(s.exam,s.skill,s.code),"drafts":items.iter().filter(|it| it.status.as_deref()==Some("draft")).count(),"levels":levels,"qtypes":qtypes})
    }).collect();
    Ok(Json(json!({"sections":sections})))
}

#[derive(Deserialize)]
struct PracticeInput {
    exam: Exam,
    skill: Skill,
    section: String,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    item_id: Option<String>,
    /// HSK only: practise exactly this level (7 = the shared 7–9 paper). Default: up to the target level.
    #[serde(default)]
    hsk_level: Option<u8>,
    /// JLPT only: practise exactly this N level. Default: N levels no harder than the target.
    #[serde(default)]
    jlpt_level: Option<u8>,
    /// Only items having a question of this type (judge, mcq, matching, gap, order, arrange…).
    #[serde(default)]
    qtype: Option<content::QType>,
}

async fn practice_start(
    State(state): State<AppState>,
    CurrentUser(user_id): CurrentUser,
    Json(input): Json<PracticeInput>,
) -> Result<Json<Value>, ApiError> {
    let hsk_writing = input.exam == Exam::Hsk && input.skill == Skill::Writing;
    if !(matches!(input.skill, Skill::Listening | Skill::Reading) || hsk_writing)
        || (input.mode.as_deref() != Some("mixed")
            && content::section_info(input.exam, input.skill, &input.section)
                .is_none_or(|s| !content::is_item_section(s.exam, s.skill, s.code))
            && !(input.section == "topic" && input.item_id.is_some()))
    {
        return Err(ApiError::bad_request("Chọn section Nghe/Đọc hợp lệ"));
    }
    if input
        .hsk_level
        .is_some_and(|l| input.exam != Exam::Hsk || !(1..=9).contains(&l))
    {
        return Err(ApiError::bad_request("hsk_level 1–9, chỉ dùng cho HSK"));
    }
    check_jlpt_level(input.exam, input.jlpt_level)?;
    if input
        .mode
        .as_deref()
        .is_some_and(|m| !["adaptive", "mixed", "drill"].contains(&m))
    {
        return Err(ApiError::bad_request("Mode adaptive/mixed/drill"));
    }
    let profile = read_profile(&state.db, user_id)?
        .ok_or_else(|| ApiError::bad_request("Lưu hồ sơ mục tiêu trước khi luyện bài"))?;
    if profile.exam != input.exam {
        return Err(ApiError::bad_request("Kỳ thi khác hồ sơ hiện tại"));
    }
    let exact = input
        .item_id
        .as_ref()
        .map(|id| {
            let item = state.library.item(id).ok_or_else(ApiError::not_found)?;
            if input.mode.as_deref() == Some("mixed")
                || item.skill != input.skill
                || item.section != input.section
                || (!item.foundation && item.exam != input.exam)
            {
                return Err(ApiError::bad_request(
                    "Bài không khớp kỳ thi/kỹ năng/section hoặc mode",
                ));
            }
            Ok(item)
        })
        .transpose()?;
    // Prefer unseen items, then items practised least recently. Randomise ties.
    let mut candidates: Vec<_> = state
        .library
        .items_in(
            input.exam,
            Some(input.skill),
            if input.mode.as_deref() == Some("mixed") {
                None
            } else {
                Some(&input.section)
            },
        )
        .collect();
    let conn = state.db.conn();
    if let Some(item) = exact {
        crate::tests_api::ensure_unlocked(&conn, user_id, &item.id)?;
        candidates = vec![item];
    } else {
        let locked = crate::tests_api::locked_items(&conn, user_id)?;
        candidates.retain(|item| !locked.contains(&item.id));
    }
    if input.exam == Exam::Hsk {
        // Without an explicit level, stay at or below the target so a HSK 2 learner never gets HSK 6 text.
        let cap = hsk_band(profile.target as u8);
        match input.hsk_level {
            Some(_) => candidates.retain(|it| item_in_level(it, input.hsk_level)),
            None => candidates.retain(|it| it.hsk_level.is_none_or(|h| hsk_band(h) <= cap)),
        }
    }
    if input.exam == Exam::Jlpt {
        // N counts down, so "no harder than the target" compares ranks, never raw N.
        let cap = crate::ja::rank(profile.target as u8);
        match input.jlpt_level {
            Some(n) => candidates.retain(|it| it.jlpt_level == Some(n)),
            None => candidates.retain(|it| it.jlpt_level.is_none_or(|n| crate::ja::rank(n) <= cap)),
        }
    }
    if input.exam == Exam::Topik {
        let cap = profile.target as u8;
        candidates.retain(|it| it.topik_level.is_none_or(|l| l <= cap));
    }
    if let Some(kind) = input.qtype {
        candidates.retain(|it| it.questions.iter().any(|q| q.kind == kind));
    }
    candidates.shuffle(&mut rand::rng());
    // One index probe per candidate instead of grouping the learner's whole answer history.
    let mut statement =
        conn.prepare_cached("SELECT MAX(id) FROM answers WHERE user_id=?1 AND item_id=?2")?;
    let mut seen: HashMap<String, i64> = HashMap::with_capacity(candidates.len());
    for item in &candidates {
        if let Some(id) =
            statement.query_row(params![user_id, item.id], |r| r.get::<_, Option<i64>>(0))?
        {
            seen.insert(item.id.clone(), id);
        }
    }
    let mut mastery_stmt = conn.prepare_cached(
        "SELECT section,skill_tag,rating FROM mastery WHERE user_id=?1 AND exam=?2",
    )?;
    let mastery: HashMap<(String, String), f64> = mastery_stmt
        .query_map(params![user_id, input.exam.as_str()], |r| {
            Ok(((r.get(0)?, r.get(1)?), r.get(2)?))
        })?
        .collect::<Result<_, _>>()?;
    let target_level = match input.exam {
        Exam::Toeic => (profile.target / 200.).clamp(1., 5.),
        Exam::Ielts => (profile.target - 3.).clamp(1., 5.),
        Exam::Hsk => f64::from(crate::zh::blueprint::difficulty_band(profile.target as u8).1),
        Exam::Jlpt => f64::from(crate::ja::validate::difficulty_band(profile.target as u8).1),
        Exam::Topik => f64::from(crate::ko::validate::difficulty_band(profile.target as u8).1),
    };
    let rank = |item: &&content::Item| {
        let ability = item
            .questions
            .iter()
            .map(|q| {
                mastery
                    .get(&(
                        item.section.clone(),
                        content::mastery_tag(item, &q.skill_tag),
                    ))
                    .copied()
                    .unwrap_or(2.5)
            })
            .fold(5., f64::min);
        let p = 1. / (1. + (f64::from(item.level) - ability).exp());
        let outside = if p < 0.70 {
            0.70 - p
        } else if p > 0.85 {
            p - 0.85
        } else {
            0.
        };
        ((outside * 10.
            + (p - 0.78).abs()
            + ability * 0.03
            + (f64::from(item.level) - target_level).max(0.) * 0.1)
            * 10000.) as i64
    };
    if input.mode.as_deref() == Some("mixed") {
        let mut statement = conn.prepare_cached("SELECT section,MAX(id) FROM attempts WHERE user_id=?1 AND exam=?2 AND skill=?3 AND kind='practice' GROUP BY section")?;
        let sections_seen: HashMap<String, i64> = statement
            .query_map(
                params![user_id, input.exam.as_str(), input.skill.as_str()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?
            .collect::<Result<_, _>>()?;
        candidates.sort_by_key(|item| {
            (
                sections_seen.get(&item.section).copied().unwrap_or(0),
                rank(item),
                seen.get(&item.id).copied().unwrap_or(0),
            )
        });
    } else if input.mode.as_deref() == Some("drill") {
        candidates.sort_by_key(|item| seen.get(&item.id).copied().unwrap_or(0));
    } else {
        candidates.sort_by_key(|item| (rank(item), seen.get(&item.id).copied().unwrap_or(0)));
    }
    let item = candidates
        .first()
        .ok_or_else(|| ApiError(StatusCode::CONFLICT, "Section này chưa có nội dung".into()))?;
    conn.execute_cached("INSERT INTO attempts(user_id,kind,exam,skill,section,items_json) VALUES(?1,'practice',?2,?3,?4,?5)",
        params![user_id,if item.foundation {item.exam.foundation_code()} else {input.exam.as_str()},input.skill.as_str(),item.section,serde_json::to_string(&[&item.id])?])?;
    Ok(Json(
        json!({"attempt_id":conn.last_insert_rowid(),"item":content::item_public(item)}),
    ))
}

async fn practice_get(
    State(state): State<AppState>,
    CurrentUser(user_id): CurrentUser,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let record: Option<(String, Option<String>)> = state.db.conn().query_row_cached(
        "SELECT items_json,score_json FROM attempts WHERE id=?1 AND user_id=?2 AND kind='practice'",params![id,user_id],|r| Ok((r.get(0)?,r.get(1)?)),
    ).optional()?;
    let (items, score) = record.ok_or_else(ApiError::not_found)?;
    let ids: Vec<String> = serde_json::from_str(&items)?;
    let item = ids
        .first()
        .and_then(|id| state.library.item(id))
        .ok_or_else(ApiError::not_found)?;
    if score.is_none() {
        crate::tests_api::ensure_unlocked(&state.db.conn(), user_id, &item.id)?;
    }
    Ok(Json(
        json!({"attempt_id":id,"item":content::item_public(item),"result":score.map(|s| serde_json::from_str::<Value>(&s)).transpose()?}),
    ))
}

#[derive(Deserialize)]
struct PracticeAnswers {
    answers: HashMap<String, String>,
    evidence: Option<HashMap<String, String>>,
    // Client time on the item; the server clock since the attempt started bounds it.
    elapsed_ms: Option<u64>,
    /// When the learner marked the passage as read; without it the speed includes answering.
    reading_ms: Option<u64>,
    confidence: Option<HashMap<String, bool>>,
}

async fn practice_submit(
    State(state): State<AppState>,
    CurrentUser(user_id): CurrentUser,
    Path(id): Path<i64>,
    Json(input): Json<PracticeAnswers>,
) -> Result<Json<Value>, ApiError> {
    let mut conn = state.db.conn();
    let tx = conn.transaction()?;
    let record: Option<(String,Option<String>,i64)> = tx.query_row_cached(
        "SELECT items_json,score_json,MAX(0,unixepoch('now')-unixepoch(started_at)) FROM attempts WHERE id=?1 AND user_id=?2 AND kind='practice'",
        params![id,user_id],|r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
    ).optional()?;
    let (items, existing, seconds) = record.ok_or_else(ApiError::not_found)?;
    // Retries return the saved result without duplicating answers or activity.
    if let Some(existing) = existing {
        return Ok(Json(serde_json::from_str(&existing)?));
    }
    let ids: Vec<String> = serde_json::from_str(&items)?;
    let item = ids
        .first()
        .and_then(|id| state.library.item(id))
        .ok_or_else(ApiError::not_found)?;
    crate::tests_api::ensure_unlocked(&tx, user_id, &item.id)?;
    if input
        .answers
        .keys()
        .any(|id| !item.questions.iter().any(|q| &q.id == id))
        || input.answers.values().any(|a| a.len() > 1000)
    {
        return Err(ApiError::bad_request(
            "Câu trả lời không thuộc bài luyện hoặc vượt 1000 byte",
        ));
    }
    let mut correct = 0;
    let mut feedback = Vec::new();
    let zh_readings =
        (item.exam == Exam::Hsk).then(|| crate::zh::lookup::char_readings(&state.library));
    let readings = |c: char| {
        zh_readings
            .as_ref()
            .and_then(|m| m.get(&c).cloned())
            .unwrap_or_default()
    };
    if item.skill == Skill::Reading
        && !matches!(item.section.as_str(), "part5" | "r1_blank")
        && item.questions.iter().any(|q| {
            !q.evidence.trim().is_empty()
                && input
                    .evidence
                    .as_ref()
                    .and_then(|e| e.get(&q.id))
                    .is_none_or(|s| s.trim().is_empty())
        })
    {
        return Err(ApiError::bad_request(
            "Chọn câu làm bằng chứng cho mỗi câu hỏi trước khi xem đáp án",
        ));
    }
    if let Some(evidence) = &input.evidence
        && (evidence.values().any(|v| v.len() > 4000)
            || evidence
                .keys()
                .any(|id| !item.questions.iter().any(|q| &q.id == id)))
    {
        return Err(ApiError::bad_request("Bằng chứng không hợp lệ"));
    }
    let time_ms = crate::metrics::answer_ms(input.elapsed_ms, seconds, item.questions.len());
    let hinted = crate::hints::used(&tx, user_id, &item.id)?;
    for question in &item.questions {
        let response = input
            .answers
            .get(&question.id)
            .map(String::as_str)
            .unwrap_or("");
        let ok = question.is_correct(response);
        correct += usize::from(ok);
        let helped = hinted.contains(&question.id);
        let sure = input.confidence.as_ref().and_then(|c| c.get(&question.id));
        tx.execute_cached("INSERT INTO answers(attempt_id,user_id,item_id,question_id,exam,section,skill_tag,level,response,correct,time_ms,confidence,hinted) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![id,user_id,item.id,question.id,if item.foundation {item.exam.foundation_code()} else {item.exam.as_str()},item.section,question.skill_tag,item.level,response,ok,time_ms,sure,helped])?;
        if !ok {
            tx.execute_cached("INSERT INTO error_log(user_id,item_id,question_id,last_response,due_at) VALUES(?1,?2,?3,?4,?5)
                ON CONFLICT(user_id,item_id,question_id) DO UPDATE SET last_response=excluded.last_response,stage=0,resolved=0,wrong_count=wrong_count+1,due_at=excluded.due_at,updated_at=datetime('now')",
                params![user_id,item.id,question.id,response,db::after_days(1)])?;
        } else if sure == Some(&false) {
            crate::remediation::guessed(&tx, user_id, &item.id, &question.id, response)?;
        }
        if !item.foundation {
            let tag = content::mastery_tag(item, &question.skill_tag);
            let rating: f64 = tx.query_row_cached("SELECT rating FROM mastery WHERE user_id=?1 AND exam=?2 AND section=?3 AND skill_tag=?4",
            params![user_id,item.exam.as_str(),item.section,tag],|r| r.get(0)).optional()?.unwrap_or(2.5);
            let expected = 1.0 / (1.0 + (f64::from(item.level) - rating).exp());
            let next_rating = (rating
                + if helped { 0.2 } else { 0.4 } * (f64::from(ok) - expected))
                .clamp(0.0, 5.0);
            tx.execute_cached("INSERT INTO mastery(user_id,exam,section,skill_tag,rating,n,correct) VALUES(?1,?2,?3,?4,?5,1,?6)
            ON CONFLICT(user_id,exam,section,skill_tag) DO UPDATE SET n=n+1,correct=mastery.correct+excluded.correct,rating=excluded.rating",
            params![user_id,item.exam.as_str(),item.section,tag,next_rating,ok])?;
        }
        let selected = input.evidence.as_ref().and_then(|e| e.get(&question.id));
        let evidence_match = selected.map(|e| {
            let e = content::normalize_answer(e);
            let canonical = content::normalize_answer(&question.evidence);
            let passage = content::normalize_answer(
                &item
                    .passages
                    .iter()
                    .map(|p| p.text.as_str())
                    .chain(item.context.iter().map(String::as_str))
                    .collect::<Vec<_>>()
                    .join(" "),
            );
            let words = crate::learning::tokens(&e);
            let canonical_words = crate::learning::tokens(&canonical);
            let overlap = canonical_words.iter().filter(|w| words.contains(w)).count();
            !e.is_empty()
                && words.len() >= canonical_words.len().min(3)
                && passage.contains(&e)
                && overlap * 2 >= canonical_words.len().max(1)
        });
        let zh_detail = if ok || item.exam != Exam::Hsk {
            None
        } else {
            question.zh_feedback(response, &readings)
        };
        let answer_option = question.answer_option();
        feedback.push(json!({"zh":zh_detail,"answer_text":answer_option.as_ref().map(|o| &o.0),"answer_pinyin":answer_option.as_ref().and_then(|o| o.1.as_ref()),"id":question.id,"response":response,"correct":ok,"answer":question.answer_display(),"explanation_vi":question.explanation_vi,"evidence":question.evidence,"selected_evidence":selected,"evidence_match":evidence_match,"trap_vi":question.trap_vi,"skill_tag":question.skill_tag,"star_order":question.star_order,"sure":sure,"hinted":helped}));
    }
    let marked = input
        .reading_ms
        .map(|ms| ms as f64 / 1000.0)
        .filter(|s| *s >= 5.0 && *s <= seconds as f64 + 1.0);
    let read_seconds = marked.unwrap_or(seconds as f64);
    let reading_wpm = (item.skill == Skill::Reading && seconds > 0).then(|| {
        item.passages
            .iter()
            .map(|p| {
                if item.exam == Exam::Jlpt {
                    crate::ja::text::count_chars(&p.text)
                } else if item.exam == Exam::Topik {
                    crate::ko::text::count_chars(&p.text)
                } else {
                    crate::learning::tokens(&p.text).len()
                }
            })
            .sum::<usize>() as f64
            * 60.0
            / read_seconds
    });
    let score = if item.foundation {
        json!({"value":null,"note_vi":"Bài nền tảng theo chủ đề; không quy đổi thành điểm thi."})
    } else {
        serde_json::to_value(scoring::estimate(
            item.exam,
            item.skill,
            correct,
            item.questions.len(),
        ))?
    };
    let result = json!({"attempt_id":id,"correct":correct,"total":item.questions.len(),"score":score,"feedback":feedback,"reading_wpm":reading_wpm,"reading_marked":marked.is_some(),"reading_unit":if item.exam.lang()!="en" {"char"} else {"word"}});
    tx.execute_cached("UPDATE attempts SET finished_at=datetime('now'),total=?1,correct=?2,score_json=?3 WHERE id=?4 AND user_id=?5", params![item.questions.len() as i64,correct as i64,serde_json::to_string(&result)?,id,user_id])?;
    tx.execute_cached("INSERT INTO activity(user_id,day,seconds) VALUES(?1,?2,?3) ON CONFLICT(user_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",params![user_id,db::today(),seconds.min(3600)])?;
    tx.commit()?;
    Ok(Json(result))
}

async fn progress(
    State(state): State<AppState>,
    CurrentUser(user_id): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let conn = state.db.conn();
    // Scoped like the rest of this ?exam= endpoint: other languages' attempts must not crowd the
    // active language out of the 20 most recent.
    let [exam, foundation] = exam_codes(&conn, user_id)?;
    let (attempts,total,correct): (i64,i64,i64) = conn.query_row_cached("SELECT COUNT(*),COALESCE(SUM(total),0),COALESCE(SUM(correct),0) FROM attempts WHERE user_id=?1 AND finished_at IS NOT NULL AND exam IN (?2,?3)",params![user_id,exam,foundation],|r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
    let mut stmt = conn.prepare_cached("SELECT id,exam,skill,section,total,correct,finished_at FROM attempts WHERE user_id=?1 AND finished_at IS NOT NULL AND exam IN (?2,?3) ORDER BY id DESC LIMIT 20")?;
    let mut history = stmt.query_map(params![user_id,exam,foundation],|r| Ok(json!({"id":r.get::<_,i64>(0)?,"exam":r.get::<_,String>(1)?,"skill":r.get::<_,String>(2)?,"section":r.get::<_,String>(3)?,"total":r.get::<_,i64>(4)?,"correct":r.get::<_,i64>(5)?,"finished_at":r.get::<_,String>(6)?})))?.collect::<Result<Vec<_>,_>>()?;
    // Vietnamese section name: the active exam's first, else another exam of its language
    // (foundation practice); unknown codes get none and the page shows the code.
    if let Some(active) = active_exam(&conn, user_id)? {
        for h in &mut history {
            let code = h["section"].as_str().unwrap_or_default();
            let name = content::SECTIONS
                .iter()
                .filter(|s| s.code == code)
                .min_by_key(|s| (s.exam != active, s.exam.lang() != active.lang()))
                .filter(|s| s.exam.lang() == active.lang())
                .map(|s| s.name_vi);
            h["section_vi"] = json!(name);
        }
    }
    let due = crate::learning::errors_due(&conn, user_id)?;
    Ok(Json(
        json!({"attempts":attempts,"total":total,"correct":correct,"errors_due":due,"history":history}),
    ))
}

async fn lessons(
    State(state): State<AppState>,
    _user: CurrentUser,
    Query(query): Query<LessonsQuery>,
) -> Json<Value> {
    let html_only = query.html == Some(1);
    let mut lessons: Vec<_> = state.library.lessons.iter().filter(|l| l.exam.matches(query.exam)).map(|l| {
        let mut row = json!({"id":l.id,"title":l.title,"skill":l.skill,"body_html":l.body_html,"order":l.order});
        if !html_only || l.body_html.is_empty() {
            row["body_md"] = json!(l.body_md);
        }
        if !l.audio_clips.is_empty() {
            row["audio_clips"] = json!(l.audio_clips);
        }
        row
    }).collect();
    lessons.sort_by_key(|l| l["order"].as_i64().unwrap_or(0));
    Json(json!(lessons))
}

#[derive(Deserialize)]
struct VocabQuery {
    exam: Exam,
    q: Option<String>,
    #[serde(default)]
    offset: usize,
}

async fn vocab(
    State(state): State<AppState>,
    _user: CurrentUser,
    Query(query): Query<VocabQuery>,
) -> Json<Value> {
    let words: Vec<_> = state
        .library
        .words
        .iter()
        .filter(|w| {
            w.exam.matches(query.exam)
                && query
                    .q
                    .as_ref()
                    .is_none_or(|q| w.word.eq_ignore_ascii_case(q.trim()))
        })
        .collect();
    Json(
        json!({"total":words.len(),"words":words.into_iter().skip(query.offset).take(30).collect::<Vec<_>>()}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{Body, to_bytes},
        extract::ConnectInfo,
        http::Request,
    };
    use tower::ServiceExt;

    async fn request(
        app: &Router,
        method: Method,
        path: &str,
        cookie: Option<&str>,
        body: Option<Value>,
        csrf: bool,
    ) -> (StatusCode, axum::http::HeaderMap, Value) {
        let mut builder = Request::builder()
            .method(method)
            .uri(path)
            .header(header::CONTENT_TYPE, "application/json")
            .extension(ConnectInfo(
                "127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap(),
            ));
        if csrf {
            builder = builder.header("x-exam-request", "1");
        }
        if let Some(cookie) = cookie {
            builder = builder.header(header::COOKIE, cookie);
        }
        let response = app
            .clone()
            .oneshot(
                builder
                    .body(Body::from(body.map(|v| v.to_string()).unwrap_or_default()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        (
            status,
            headers,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn account_profile_practice_is_private_and_submission_is_atomic() {
        let db = Db::open_in_memory().unwrap();
        let (library, report) = Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/library"),
        );
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        let state = AppState::new(db.clone(), Arc::new(library), Config::from_env()).unwrap();
        let app = router(state);
        let credentials =
            json!({"username":"learner","password":"correct-password","display_name":"Học viên"});
        assert_eq!(
            request(&app, Method::GET, "/api/me", None, None, true)
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            request(
                &app,
                Method::POST,
                "/api/auth/register",
                None,
                Some(credentials.clone()),
                false
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );
        let (status, headers, _) = request(
            &app,
            Method::POST,
            "/api/auth/register",
            None,
            Some(credentials.clone()),
            true,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let set_cookie = headers[header::SET_COOKIE].to_str().unwrap();
        assert!(set_cookie.contains("HttpOnly") && set_cookie.contains("SameSite=Strict"));
        let cookie = set_cookie.split(';').next().unwrap();
        let stored_hash: String = db
            .conn()
            .query_row("SELECT token_hash FROM sessions", [], |r| r.get(0))
            .unwrap();
        assert_ne!(stored_hash, cookie.split_once('=').unwrap().1);
        assert_eq!(stored_hash.len(), 64);
        assert_eq!(
            request(
                &app,
                Method::POST,
                "/api/auth/register",
                None,
                Some(credentials.clone()),
                true
            )
            .await
            .0,
            StatusCode::CONFLICT
        );
        assert_eq!(
            request(
                &app,
                Method::POST,
                "/api/auth/login",
                None,
                Some(json!({"username":"learner","password":"wrong-password"})),
                true
            )
            .await
            .0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            request(
                &app,
                Method::POST,
                "/api/auth/login",
                None,
                Some(credentials),
                true
            )
            .await
            .0,
            StatusCode::OK
        );

        assert_eq!(
            request(
                &app,
                Method::PUT,
                "/api/profile",
                Some(cookie),
                Some(json!({"exam":"ielts","target":6.3,"daily_minutes":45})),
                true
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            request(
                &app,
                Method::PUT,
                "/api/profile",
                Some(cookie),
                Some(json!({"exam":"toeic","target":750,"daily_minutes":45})),
                true
            )
            .await
            .0,
            StatusCode::OK
        );
        let (status, _, attempt) = request(
            &app,
            Method::POST,
            "/api/practice",
            Some(cookie),
            Some(json!({"exam":"toeic","skill":"reading","section":"part5"})),
            true,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let question = &attempt["item"]["questions"][0];
        for key in ["answer", "explanation_vi", "evidence", "trap_vi"] {
            assert!(question.get(key).is_none(), "leaked {key}");
        }
        let id = attempt["attempt_id"].as_i64().unwrap();
        let path = format!("/api/practice/{id}/submit");
        assert_eq!(
            request(
                &app,
                Method::POST,
                &path,
                Some(cookie),
                Some(json!({"answers":{"unknown":"A"}})),
                true
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
        let count: i64 = db
            .conn()
            .query_row("SELECT COUNT(*) FROM answers", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);

        let (_, headers, _) = request(
            &app,
            Method::POST,
            "/api/auth/register",
            None,
            Some(json!({"username":"other","password":"another-password"})),
            true,
        )
        .await;
        let other_cookie = headers[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap();
        assert_eq!(
            request(
                &app,
                Method::GET,
                &format!("/api/practice/{id}"),
                Some(other_cookie),
                None,
                true
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            request(
                &app,
                Method::POST,
                &path,
                Some(other_cookie),
                Some(json!({"answers":{"q1":"A"}})),
                true
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
        let (status, _, result) = request(
            &app,
            Method::POST,
            &path,
            Some(cookie),
            Some(json!({"answers":{"q1":"A"}})),
            true,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(result["correct"], 1);
        assert_eq!(result["feedback"][0]["answer"], "A");
        let (_, _, retried) = request(
            &app,
            Method::POST,
            &path,
            Some(cookie),
            Some(json!({"answers":{"q1":"B"}})),
            true,
        )
        .await;
        assert_eq!(result, retried);
        let count: i64 = db
            .conn()
            .query_row("SELECT COUNT(*) FROM answers", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        let (_, _, other_progress) = request(
            &app,
            Method::GET,
            "/api/progress",
            Some(other_cookie),
            None,
            true,
        )
        .await;
        assert_eq!(other_progress["attempts"], 0);

        // Wrong answers enter the error notebook, and unanswered questions count as wrong.
        let (_, _, second) = request(
            &app,
            Method::POST,
            "/api/practice",
            Some(cookie),
            Some(json!({"exam":"toeic","skill":"reading","section":"part5"})),
            true,
        )
        .await;
        let second_id = second["attempt_id"].as_i64().unwrap();
        let (_, _, wrong) = request(
            &app,
            Method::POST,
            &format!("/api/practice/{second_id}/submit"),
            Some(cookie),
            Some(json!({"answers":{}})),
            true,
        )
        .await;
        assert_eq!(wrong["correct"], 0);
        let errors: i64 = db
            .conn()
            .query_row(
                "SELECT COUNT(*) FROM error_log WHERE user_id=1 AND resolved=0",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(errors, 1);
        let (_, _, resumed) = request(
            &app,
            Method::GET,
            &format!("/api/practice/{second_id}"),
            Some(cookie),
            None,
            true,
        )
        .await;
        assert_eq!(resumed["result"], wrong);
        assert_eq!(
            request(
                &app,
                Method::POST,
                "/api/auth/logout",
                Some(cookie),
                Some(json!({})),
                true
            )
            .await
            .0,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            request(&app, Method::GET, "/api/me", Some(cookie), None, true)
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn expired_sessions_and_excessive_auth_requests_are_rejected() {
        let db = Db::open_in_memory().unwrap();
        let state =
            AppState::new(db.clone(), Arc::new(Library::default()), Config::from_env()).unwrap();
        state
            .auth_attempts
            .lock()
            .unwrap()
            .insert("127.0.0.1".parse().unwrap(), (Instant::now(), 20));
        let app = router(state);
        assert_eq!(
            request(
                &app,
                Method::POST,
                "/api/auth/login",
                None,
                Some(json!({"username":"learner","password":"correct-password"})),
                true
            )
            .await
            .0,
            StatusCode::TOO_MANY_REQUESTS
        );
        db.conn().execute_cached("INSERT INTO users(username,display_name,password_hash) VALUES('expired','Expired','unused')",[]).unwrap();
        let token = "a".repeat(64);
        use sha2::{Digest, Sha256};
        let hash: String = Sha256::digest(token.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        db.conn().execute_cached("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?1,1,'2000-01-01 00:00:00')",[hash]).unwrap();
        assert_eq!(
            request(
                &app,
                Method::GET,
                "/api/me",
                Some(&format!("ee_session={token}")),
                None,
                true
            )
            .await
            .0,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn each_exam_keeps_its_profile_and_switching_needs_one() {
        let db = Db::open_in_memory().unwrap();
        let (library, _) = Library::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/library"),
        );
        let state = AppState::new(db.clone(), Arc::new(library), Config::from_env()).unwrap();
        let app = router(state);
        let (status, headers, _) = request(
            &app,
            Method::POST,
            "/api/auth/register",
            None,
            Some(json!({"username":"bilingual","password":"correct-password"})),
            true,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let cookie = headers[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .to_string();
        let call = |method: Method, path: &'static str, body: Option<Value>| {
            let (app, cookie) = (app.clone(), cookie.clone());
            async move {
                let (status, _, value) =
                    request(&app, method, path, Some(&cookie), body, true).await;
                (status, value)
            }
        };
        assert_eq!(call(Method::GET, "/api/profile", None).await.1, Value::Null);
        assert_eq!(
            call(
                Method::POST,
                "/api/profile/active",
                Some(json!({"exam":"toeic"}))
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
        let toeic = json!({"exam":"toeic","target":750,"daily_minutes":45});
        assert_eq!(
            call(Method::PUT, "/api/profile", Some(toeic.clone()))
                .await
                .1["lang"],
            "en"
        );
        db.conn()
            .execute(
                "UPDATE exam_profiles SET est_listening=300 WHERE exam='toeic'",
                [],
            )
            .unwrap();
        for target in [0.0, 2.5, 10.0] {
            assert_eq!(
                call(
                    Method::PUT,
                    "/api/profile",
                    Some(json!({"exam":"hsk","target":target,"daily_minutes":30}))
                )
                .await
                .0,
                StatusCode::BAD_REQUEST
            );
        }
        let (status, hsk) = call(
            Method::PUT,
            "/api/profile",
            Some(json!({"exam":"hsk","target":3,"daily_minutes":30})),
        )
        .await;
        assert_eq!((status, hsk["lang"].as_str()), (StatusCode::OK, Some("zh")));
        let (_, list) = call(Method::GET, "/api/profiles", None).await;
        assert_eq!(list["active"], "hsk");
        assert_eq!(list["profiles"].as_array().unwrap().len(), 2);
        assert_eq!(list["profiles"][0]["exam"], "toeic");
        assert_eq!(list["profiles"][1]["lang"], "zh");
        let (status, active) = call(
            Method::POST,
            "/api/profile/active",
            Some(json!({"exam":"toeic"})),
        )
        .await;
        assert_eq!(
            (status, active["exam"].as_str()),
            (StatusCode::OK, Some("toeic"))
        );
        // Switching exams no longer wipes the other exam's estimates.
        let est: Option<f64> = db
            .conn()
            .query_row(
                "SELECT est_listening FROM profiles WHERE user_id=1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(est, Some(300.0));
        assert_eq!(
            call(
                Method::POST,
                "/api/profile/active",
                Some(json!({"exam":"ielts"}))
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            call(Method::GET, "/api/profile", None).await.1["exam"],
            "toeic"
        );
        // A new HSK target level invalidates level-bound estimates; the same level keeps them.
        db.conn()
            .execute(
                "UPDATE exam_profiles SET est_reading=70,diagnostic_done=1 WHERE exam='hsk'",
                [],
            )
            .unwrap();
        call(
            Method::PUT,
            "/api/profile",
            Some(json!({"exam":"hsk","target":3,"daily_minutes":40})),
        )
        .await;
        let kept: (Option<f64>, bool) = db
            .conn()
            .query_row(
                "SELECT est_reading,diagnostic_done FROM exam_profiles WHERE exam='hsk'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(kept, (Some(70.0), true));
        call(
            Method::PUT,
            "/api/profile",
            Some(json!({"exam":"hsk","target":4,"daily_minutes":40})),
        )
        .await;
        let reset: (Option<f64>, bool) = db
            .conn()
            .query_row(
                "SELECT est_reading,diagnostic_done FROM exam_profiles WHERE exam='hsk'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(reset, (None, false));
        // JLPT: integer N 1..5, its own profile; en ↔ zh ↔ ja switching keeps every row.
        for target in [0.0, 3.5, 6.0] {
            let (status, err) = call(
                Method::PUT,
                "/api/profile",
                Some(json!({"exam":"jlpt","target":target,"daily_minutes":30})),
            )
            .await;
            assert_eq!(
                (status, err["error"].as_str()),
                (StatusCode::BAD_REQUEST, Some("Mục tiêu JLPT là N1–N5"))
            );
        }
        let (status, ja) = call(
            Method::PUT,
            "/api/profile",
            Some(json!({"exam":"jlpt","target":3,"daily_minutes":30})),
        )
        .await;
        assert_eq!((status, ja["lang"].as_str()), (StatusCode::OK, Some("ja")));
        // TOPIK: integer 급 1..6 from the start, both papers.
        for target in [0.0, 3.5, 7.0] {
            let (status, err) = call(
                Method::PUT,
                "/api/profile",
                Some(json!({"exam":"topik","target":target,"daily_minutes":30})),
            )
            .await;
            assert_eq!(
                (status, err["error"].as_str()),
                (StatusCode::BAD_REQUEST, Some("Mục tiêu TOPIK là cấp 1–6"))
            );
        }
        let (status, ko) = call(
            Method::PUT,
            "/api/profile",
            Some(json!({"exam":"topik","target":6,"daily_minutes":30})),
        )
        .await;
        assert_eq!((status, ko["lang"].as_str()), (StatusCode::OK, Some("ko")));
        let (status, ja) = call(
            Method::POST,
            "/api/profile/active",
            Some(json!({ "exam": "jlpt" })),
        )
        .await;
        assert_eq!(
            (status, ja["exam"].as_str()),
            (StatusCode::OK, Some("jlpt"))
        );
        let (_, list) = call(Method::GET, "/api/profiles", None).await;
        let langs: Vec<_> = list["profiles"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["lang"].as_str().unwrap())
            .collect();
        assert_eq!(langs, ["en", "zh", "ja", "ko"]);
        assert_eq!(list["active"], "jlpt");
        for exam in ["hsk", "toeic", "topik", "jlpt"] {
            let (status, active) = call(
                Method::POST,
                "/api/profile/active",
                Some(json!({ "exam": exam })),
            )
            .await;
            assert_eq!(
                (status, active["exam"].as_str()),
                (StatusCode::OK, Some(exam))
            );
        }
        let kept: i64 = db
            .conn()
            .query_row(
                "SELECT COUNT(*) FROM exam_profiles WHERE user_id=1 AND (exam<>'toeic' OR est_listening=300)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, 4);
        assert_eq!(
            call(Method::GET, "/api/plan", None).await.0,
            StatusCode::BAD_REQUEST
        );
        // TOEIC 250–990 step 5, IELTS 3.0–9.0 step 0.5 (LEVELS_PLAN.md L0A).
        for (exam, target, ok) in [
            ("toeic", 245.0, false),
            ("toeic", 250.0, true),
            ("toeic", 252.0, false),
            ("toeic", 990.0, true),
            ("toeic", 995.0, false),
            ("ielts", 2.5, false),
            ("ielts", 3.0, true),
            ("ielts", 6.25, false),
            ("ielts", 9.0, true),
            ("ielts", 9.5, false),
        ] {
            let (status, body) = call(
                Method::PUT,
                "/api/profile",
                Some(json!({"exam":exam,"target":target,"daily_minutes":30})),
            )
            .await;
            assert_eq!(status == StatusCode::OK, ok, "{exam} {target}");
            if !ok {
                assert!(body["error"].as_str().unwrap().contains("bước"), "{body}");
            }
        }
        let (status, levels) = call(Method::GET, "/api/levels", None).await;
        assert_eq!(status, StatusCode::OK);
        let exams = levels["exams"].as_array().unwrap();
        assert_eq!(exams.len(), 5);
        assert_eq!(
            (&exams[0]["min"], &exams[0]["starter_below"]),
            (&json!(250.0), &json!(400.0))
        );
        assert_eq!(exams[1]["cefr"][0]["label"], "B1");
        assert_eq!(exams[2]["levels"][8]["paper"], 7);
        assert_eq!(exams[3]["levels"][0]["label"], "N5");
        assert_eq!(exams[4]["levels"][2]["note"], "TOPIK II");
    }
}
