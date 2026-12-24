use std::{
    net::IpAddr,
    time::{Duration, Instant},
};

use argon2::{
    Argon2,
    password_hash::{PasswordHasher, PasswordVerifier, phc::PasswordHash},
};
use axum::{
    Json,
    extract::{ConnectInfo, FromRequestParts, State},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
};
use rand::TryRng;
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::api::{ApiError, AppState};
use crate::db::CachedExt;

const SESSION_SECONDS: i64 = 7 * 24 * 60 * 60;

pub struct CurrentUser(pub i64);

impl FromRequestParts<AppState> for CurrentUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = session_token(&parts.headers).ok_or_else(ApiError::unauthorized)?;
        let user_id = state
            .db
            .conn()
            .query_row(
                "SELECT user_id FROM sessions WHERE token_hash=?1 AND expires_at>datetime('now')",
                [token_hash(token)],
                |r| r.get(0),
            )
            .optional()?;
        user_id.map(CurrentUser).ok_or_else(ApiError::unauthorized)
    }
}

fn session_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|s| s.split(';'))
        .filter_map(|part| part.trim().split_once('='))
        .find_map(|(key, value)| {
            (key == "ee_session"
                && value.len() == 64
                && value.bytes().all(|b| b.is_ascii_hexdigit()))
            .then_some(value)
        })
}

fn token_hash(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn hash_password(password: &str) -> Result<String, ApiError> {
    Argon2::default()
        .hash_password(password.as_bytes())
        .map(|h| h.to_string())
        .map_err(|e| ApiError::internal(format!("password hashing: {e}")))
}

#[derive(Deserialize)]
pub struct Credentials {
    username: String,
    password: String,
    #[serde(default)]
    display_name: String,
}

fn validate_credentials(input: &Credentials) -> Result<String, ApiError> {
    let name = input.username.trim().to_ascii_lowercase();
    if !(3..=40).contains(&name.len())
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
    {
        return Err(ApiError::bad_request(
            "Username cần 3–40 ký tự: chữ, số, dấu _, - hoặc .",
        ));
    }
    if !(10..=128).contains(&input.password.len()) {
        return Err(ApiError::bad_request("Mật khẩu cần 10–128 byte"));
    }
    if input.display_name.chars().count() > 80 {
        return Err(ApiError::bad_request("Tên hiển thị tối đa 80 ký tự"));
    }
    Ok(name)
}

fn throttle(state: &AppState, ip: IpAddr) -> Result<(), ApiError> {
    let mut attempts = state
        .auth_attempts
        .lock()
        .map_err(|_| ApiError::internal("auth throttle poisoned"))?;
    let now = Instant::now();
    attempts.retain(|_, (started, _)| now.duration_since(*started) < Duration::from_secs(300));
    if attempts.len() >= 10_000 && !attempts.contains_key(&ip) {
        return Err(ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "Thử lại sau vài phút".into(),
        ));
    }
    let (_, count) = attempts.entry(ip).or_insert((now, 0));
    *count += 1;
    if *count > 20 {
        return Err(ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "Quá nhiều lần đăng nhập/đăng ký; thử lại sau 5 phút".into(),
        ));
    }
    Ok(())
}

pub async fn register(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<std::net::SocketAddr>,
    Json(input): Json<Credentials>,
) -> Result<Response, ApiError> {
    throttle(&state, peer.ip())?;
    let username = validate_credentials(&input)?;
    let display_name = if input.display_name.trim().is_empty() {
        username.clone()
    } else {
        input.display_name.trim().to_owned()
    };
    let permit = state.auth_slots.clone().try_acquire_owned().map_err(|_| {
        ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "Máy chủ đang bận, thử lại sau".into(),
        )
    })?;
    let hash = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        hash_password(&input.password)
    })
    .await
    .map_err(ApiError::internal)??;
    let user_id = {
        let conn = state.db.conn();
        let inserted = conn.execute_cached(
            "INSERT INTO users(username,display_name,password_hash) VALUES(?1,?2,?3)",
            params![username, display_name, hash],
        );
        match inserted {
            Ok(_) => conn.last_insert_rowid(),
            Err(e) if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) => {
                return Err(ApiError(StatusCode::CONFLICT, "Username đã tồn tại".into()));
            }
            Err(e) => return Err(e.into()),
        }
    };
    let mut response = new_session(&state, user_id)?;
    *response.status_mut() = StatusCode::CREATED;
    Ok(response)
}

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<std::net::SocketAddr>,
    Json(input): Json<Credentials>,
) -> Result<Response, ApiError> {
    throttle(&state, peer.ip())?;
    let username = validate_credentials(&input)?;
    let record: Option<(i64, String)> = state
        .db
        .conn()
        .query_row(
            "SELECT id,password_hash FROM users WHERE username=?1",
            [username],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let stored_hash = record
        .as_ref()
        .map(|(_, hash)| hash.clone())
        .unwrap_or_else(|| state.dummy_hash.as_ref().clone());
    let permit = state.auth_slots.clone().try_acquire_owned().map_err(|_| {
        ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "Máy chủ đang bận, thử lại sau".into(),
        )
    })?;
    let valid = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let parsed = PasswordHash::new(&stored_hash).map_err(ApiError::internal)?;
        Ok::<_, ApiError>(
            Argon2::default()
                .verify_password(input.password.as_bytes(), &parsed)
                .is_ok(),
        )
    })
    .await
    .map_err(ApiError::internal)??;
    match record {
        Some((id, _)) if valid => new_session(&state, id),
        _ => Err(ApiError(
            StatusCode::UNAUTHORIZED,
            "Username hoặc mật khẩu không đúng".into(),
        )),
    }
}

fn new_session(state: &AppState, user_id: i64) -> Result<Response, ApiError> {
    let mut bytes = [0u8; 32];
    rand::rngs::SysRng
        .try_fill_bytes(&mut bytes)
        .map_err(ApiError::internal)?;
    let token: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let expiry = (chrono::Utc::now() + chrono::Duration::seconds(SESSION_SECONDS))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    {
        let conn = state.db.conn();
        conn.execute_cached("DELETE FROM sessions WHERE expires_at<=datetime('now')", [])?;
        conn.execute_cached(
            "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?1,?2,?3)",
            params![token_hash(&token), user_id, expiry],
        )?;
    }
    let mut response = Json(json!({"user_id":user_id})).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        cookie(&token, SESSION_SECONDS, state.config.cookie_secure)?,
    );
    Ok(response)
}

fn cookie(token: &str, max_age: i64, secure: bool) -> Result<HeaderValue, ApiError> {
    HeaderValue::from_str(&format!(
        "ee_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    ))
    .map_err(ApiError::internal)
}

pub async fn logout(
    State(state): State<AppState>,
    _user: CurrentUser,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    if let Some(token) = session_token(&headers) {
        state.db.conn().execute_cached(
            "DELETE FROM sessions WHERE token_hash=?1",
            [token_hash(token)],
        )?;
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        cookie("", 0, state.config.cookie_secure)?,
    );
    Ok(response)
}
