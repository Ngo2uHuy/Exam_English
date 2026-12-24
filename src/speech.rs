//! Authenticated, local-only Supertonic synthesis. SuperMOOO assets are read-only;
//! the runtime, configuration, port and per-user audio cache belong to this app.
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    process::Stdio,
    time::{Duration, SystemTime},
};
use tokio::{
    io::AsyncWriteExt,
    process::{Child, Command},
    sync::{Mutex, Semaphore},
};

const MAX_AUDIO: usize = 32 * 1024 * 1024;
pub(crate) const ZH_VOICES: [&str; 6] = ["vivian", "serena", "uncle_fu", "eric", "aiden", "ryan"];
const VOICES: [&str; 10] = ["M1", "M2", "M3", "M4", "M5", "F1", "F2", "F3", "F4", "F5"];
struct Assets {
    runtime: PathBuf,
    model: PathBuf,
    stamp: String,
}
/// Chinese engine: opt-in only (`ZH_LOCAL_TTS=1`) because Qwen3-TTS is slow on CPU and needs ~3 GB RAM.
struct ZhAssets {
    runtime: PathBuf,
    model: PathBuf,
    stamp: String,
}
struct Engine {
    child: Child,
    port: u16,
    _job: ProcessJob,
}
// Reloading the model costs ~3 s on the first Play, so keep it resident for a whole study session.
const IDLE_UNLOAD_MS: u32 = 600_000;
pub struct Speech {
    assets: Option<Assets>,
    zh: Option<ZhAssets>,
    /// Japanese through Supertonic `language:"ja"`: opt-in (`JA_LOCAL_TTS=1`) until the
    /// listening gate (JAPANESE_PLAN.md §4) passes; the browser ja-JP voice is the default.
    ja: bool,
    /// `JA_TTS_INPUT=kana`: lines carrying a kana `reading` are sent as kana, so Supertonic cannot
    /// misread jukujikun (今日, 一日). Default sends the written text.
    ja_kana: bool,
    /// Korean through Supertonic `language:"ko"`: opt-in (`KO_LOCAL_TTS=1`) until the listening
    /// gate (KOREAN_PLAN.md §4) passes; the browser ko-KR voice is the default.
    ko: bool,
    cache: PathBuf,
    client: reqwest::Client,
    engine: Mutex<Option<Engine>>,
    slots: Semaphore,
}

impl Speech {
    pub fn from_env() -> anyhow::Result<Self> {
        let root = std::env::var_os("SUPERMOOO_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                std::env::current_dir()
                    .unwrap_or_default()
                    .parent()
                    .unwrap_or(std::path::Path::new("."))
                    .join("SuperMOOO")
            });
        let local = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_default();
        let pointer = std::fs::read(local.join("SuperMOOO.Setup/workspace/workspace.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
        let workspace = pointer
            .as_ref()
            .and_then(|p| p["Root"].as_str())
            .map(PathBuf::from);
        let models = std::env::var_os("SUPERMOOO_MODELS")
            .map(PathBuf::from)
            .or_else(|| {
                pointer
                    .as_ref()
                    .and_then(|p| p["Keep"]["Models"].as_str())
                    .filter(|p| !p.is_empty())
                    .map(PathBuf::from)
            })
            .unwrap_or_else(|| {
                workspace
                    .as_ref()
                    .map_or_else(|| local.join("SuperMOOO.Data/models"), |p| p.join("Models"))
            });
        let runtime = std::env::var_os("LOCAL_TTS_RUNTIME")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                let name = if cfg!(windows) {
                    "audiocpp_server.exe"
                } else {
                    "audiocpp_server"
                };
                let installed = workspace
                    .as_ref()
                    .map(|p| p.join("Tools/audiocpp_v0.9.8_cpu").join(name));
                installed
                    .filter(|p| p.is_file())
                    .unwrap_or_else(|| root.join("tools/audiocpp_v0.9.8_cpu").join(name))
            });
        let model = models.join("native_tts/Supertonic3/supertonic-3-q8_0.gguf");
        let assets = if std::env::var("LOCAL_TTS").as_deref() != Ok("0")
            && runtime.is_file()
            && model.is_file()
        {
            let metadata = std::fs::metadata(&model)?;
            let modified = metadata
                .modified()?
                .duration_since(SystemTime::UNIX_EPOCH)?
                .as_nanos();
            let runtime_time = std::fs::metadata(&runtime)?
                .modified()?
                .duration_since(SystemTime::UNIX_EPOCH)?
                .as_nanos();
            Some(Assets {
                runtime: runtime.canonicalize()?,
                model: model.canonicalize()?,
                stamp: format!(
                    "supertonic3-v1:{}:{modified}:{runtime_time}",
                    metadata.len()
                ),
            })
        } else {
            None
        };
        let zh_model = std::env::var_os("ZH_TTS_MODEL")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                models.join("native_tts/Qwen3TTS/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf")
            });
        let zh = if std::env::var("ZH_LOCAL_TTS").as_deref() == Ok("1")
            && runtime.is_file()
            && zh_model.is_file()
        {
            let metadata = std::fs::metadata(&zh_model)?;
            let modified = metadata
                .modified()?
                .duration_since(SystemTime::UNIX_EPOCH)?
                .as_nanos();
            Some(ZhAssets {
                runtime: runtime.canonicalize()?,
                model: zh_model.canonicalize()?,
                stamp: format!("qwen3tts-zh-v1:{}:{modified}", metadata.len()),
            })
        } else {
            None
        };
        let ja = std::env::var("JA_LOCAL_TTS").as_deref() == Ok("1") && assets.is_some();
        let ko = std::env::var("KO_LOCAL_TTS").as_deref() == Ok("1") && assets.is_some();
        Ok(Self {
            assets,
            zh,
            ja,
            ja_kana: std::env::var("JA_TTS_INPUT").as_deref() == Ok("kana"),
            ko,
            cache: std::env::var_os("TTS_CACHE_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("local/tts")),
            client: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(2))
                .timeout(Duration::from_secs(180))
                .build()?,
            engine: Mutex::new(None),
            slots: Semaphore::new(4),
        })
    }
    async fn ensure_engine(&self, slot: &mut Option<Engine>) -> Result<u16, ApiError> {
        if let Some(e) = slot.as_mut()
            && e.child.try_wait().map_err(ApiError::internal)?.is_none()
        {
            return Ok(e.port);
        }
        *slot = None;
        let runtime = self
            .assets
            .as_ref()
            .map(|a| &a.runtime)
            .or_else(|| self.zh.as_ref().map(|z| &z.runtime))
            .ok_or_else(|| {
                ApiError(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Chưa tìm thấy model Supertonic-3 trong kho SuperMOOO".into(),
                )
            })?;
        let mut models = Vec::new();
        if let Some(a) = &self.assets {
            models.push(json!({"id":"supertonic","family":"supertonic","path":a.model,"task":"tts","mode":"offline","session_options":{}}));
        }
        if let Some(z) = &self.zh {
            models.push(json!({"id":"qwen3tts","family":"qwen3_tts","path":z.model,"task":"tts","mode":"offline","session_options":{}}));
        }
        tokio::fs::create_dir_all(&self.cache)
            .await
            .map_err(ApiError::internal)?;
        let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .map_err(ApiError::internal)?;
        let port = listener.local_addr().map_err(ApiError::internal)?.port();
        drop(listener);
        let config = self
            .cache
            .join(format!("runtime-{}-{port}.json", std::process::id()));
        let threads =
            std::thread::available_parallelism().map_or(2, |n| n.get().div_ceil(2).clamp(1, 4));
        tokio::fs::write(&config,json!({"host":"127.0.0.1","port":port,"backend":"cpu","threads":threads,"lazy_load":true,"max_loaded_models":1,"idle_unload_ms":IDLE_UNLOAD_MS,"log_request_body":false,"max_request_body_bytes":65536,"busy_timeout_ms":180000,"ui":false,"models":models}).to_string()).await.map_err(ApiError::internal)?;
        let log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.cache.join("runtime.log"))
            .map_err(ApiError::internal)?;
        let mut command = Command::new(runtime);
        command
            .arg("--config")
            .arg(config.canonicalize().map_err(ApiError::internal)?)
            .arg("--no-ui")
            .current_dir(runtime.parent().unwrap())
            .stdin(Stdio::null())
            .stdout(log.try_clone().map_err(ApiError::internal)?)
            .stderr(log)
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let child = command.spawn().map_err(ApiError::internal)?;
        let job = ProcessJob::attach(
            child
                .id()
                .ok_or_else(|| ApiError::internal("Missing owned TTS process"))?,
        )
        .map_err(ApiError::internal)?;
        let mut engine = Engine {
            child,
            port,
            _job: job,
        };
        let start = std::time::Instant::now();
        for _ in 0..150 {
            if start.elapsed() >= Duration::from_secs(30) {
                break;
            }
            if engine
                .child
                .try_wait()
                .map_err(ApiError::internal)?
                .is_some()
            {
                return Err(ApiError(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Runtime đọc local không khởi động được; xem local/tts/runtime.log".into(),
                ));
            }
            if self
                .client
                .get(format!("http://127.0.0.1:{port}/health"))
                .timeout(Duration::from_secs(1))
                .send()
                .await
                .is_ok_and(|r| r.status().is_success())
            {
                *slot = Some(engine);
                return Ok(port);
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Err(ApiError(
            StatusCode::GATEWAY_TIMEOUT,
            "Model đọc local chưa sẵn sàng. Thử lại sau.".into(),
        ))
    }
    async fn synthesize(&self, user: i64, input: Input) -> Result<String, ApiError> {
        let lang = match input.lang.as_deref() {
            None => "en",
            Some(l @ ("en" | "zh" | "ja" | "ko")) => l,
            Some(_) => return Err(ApiError::bad_request("lang cần là en, zh, ja hoặc ko")),
        };
        let (zh, ja) = (lang == "zh", lang == "ja");
        let stamp = if zh {
            self.zh.as_ref().map(|z| z.stamp.as_str())
        } else if (ja && !self.ja) || (lang == "ko" && !self.ko) {
            None
        } else {
            self.assets.as_ref().map(|a| a.stamp.as_str())
        }
        .ok_or_else(|| {
            ApiError(
                StatusCode::SERVICE_UNAVAILABLE,
                "Chưa có giọng đọc local cho ngôn ngữ này; dùng giọng trình duyệt".into(),
            )
        })?;
        let text = match (ja && self.ja_kana, input.reading.as_deref().map(str::trim)) {
            (true, Some(r)) if !r.is_empty() => {
                let kana = |c: char| {
                    matches!(c, '\u{3041}'..='\u{30FF}' | '。' | '、' | '！' | '？')
                        || c.is_whitespace()
                };
                if !r.chars().all(kana) {
                    return Err(ApiError::bad_request("Cách đọc chỉ gồm kana"));
                }
                r
            }
            _ => input.text.trim(),
        };
        // Qwen3-TTS runs ~2x slower than real time on CPU; short lines keep one request under the timeout.
        let max_chars = if lang == "en" { 4000 } else { 200 };
        if text.is_empty()
            || text.len() > 8000
            || text.chars().count() > max_chars
            || text.chars().any(|c| c.is_control() && !c.is_whitespace())
        {
            return Err(ApiError::bad_request(
                "Lời đọc cần 1–4000 ký tự (tiếng Trung/Nhật/Hàn tối đa 200), tối đa 8000 byte",
            ));
        }
        let female = input.gender.as_deref() == Some("female");
        let voice = input.voice_id.unwrap_or_else(|| {
            match (zh, female) {
                (true, true) => "vivian",
                (true, false) => "uncle_fu",
                (false, true) => "F1",
                (false, false) => "M1",
            }
            .into()
        });
        if !(if zh { &ZH_VOICES[..] } else { &VOICES[..] }).contains(&voice.as_str()) {
            return Err(ApiError::bad_request(if zh {
                "Giọng tiếng Trung cần vivian, serena, uncle_fu, eric, aiden hoặc ryan"
            } else {
                "Giọng local cần M1–M5 hoặc F1–F5"
            }));
        }
        let id = audio_id(stamp, user, lang, &voice, text);
        let dir = self.cache.join(user.to_string());
        let file = dir.join(format!("{id}.wav"));
        if tokio::fs::metadata(&file).await.is_ok() {
            return Ok(id);
        }
        let _permit = self.slots.try_acquire().map_err(|_| {
            ApiError(
                StatusCode::TOO_MANY_REQUESTS,
                "Model đọc đang bận. Chờ lượt hiện tại rồi thử lại.".into(),
            )
        })?;
        let mut engine = self.engine.lock().await;
        if tokio::fs::metadata(&file).await.is_ok() {
            return Ok(id);
        }
        let port = self.ensure_engine(&mut engine).await?;
        let body = if zh {
            json!({"model":"qwen3tts","input":text,"response_format":"wav","language":"zh","options":{"voice_id":voice,"language":"zh","do_sample":false,"max_tokens":(text.chars().count() * 12 + 60).min(1500)}})
        } else {
            json!({"model":"supertonic","input":text,"response_format":"wav","language":lang,"options":{"voice_id":voice}})
        };
        let response = self
            .client
            .post(format!("http://127.0.0.1:{port}/v1/audio/speech"))
            .json(&body)
            .send()
            .await;
        let mut response = match response {
            Ok(r) if r.status().is_success() => r,
            _ => return Err(ApiError(
                StatusCode::BAD_GATEWAY,
                "Model local chưa tạo được lời đọc. Thử lại; không tự đổi sang giọng trình duyệt."
                    .into(),
            )),
        };
        if response
            .content_length()
            .is_some_and(|n| n > MAX_AUDIO as u64)
        {
            return Err(ApiError::internal("TTS response exceeds audio limit"));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(ApiError::internal)? {
            if bytes.len() + chunk.len() > MAX_AUDIO {
                return Err(ApiError::internal("TTS audio too large"));
            }
            bytes.extend_from_slice(&chunk);
        }
        if bytes.len() < 1000 || !bytes.starts_with(b"RIFF") || bytes.get(8..12) != Some(b"WAVE") {
            return Err(ApiError(
                StatusCode::BAD_GATEWAY,
                "Model trả audio không hợp lệ; chưa lưu cache".into(),
            ));
        }
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(ApiError::internal)?;
        let temporary = file.with_extension("part");
        let mut output = tokio::fs::File::create(&temporary)
            .await
            .map_err(ApiError::internal)?;
        output.write_all(&bytes).await.map_err(ApiError::internal)?;
        output.flush().await.map_err(ApiError::internal)?;
        drop(output);
        tokio::fs::rename(&temporary, &file)
            .await
            .map_err(ApiError::internal)?;
        Ok(id)
    }
}
// Japanese and Korean share the Supertonic stamp with English, so their keys also carry the
// language ("OK", "123" must not return English audio). English and Chinese keep the old key
// so their caches survive.
fn audio_id(stamp: &str, user: i64, lang: &str, voice: &str, text: &str) -> String {
    let key = if matches!(lang, "ja" | "ko") {
        format!("{stamp}\0{user}\0{lang}\0{voice}\0{text}")
    } else {
        format!("{stamp}\0{user}\0{voice}\0{text}")
    };
    Sha256::digest(key)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    text: String,
    voice_id: Option<String>,
    gender: Option<String>,
    /// `en` (default) | `zh` (needs `ZH_LOCAL_TTS=1`) | `ja` (needs `JA_LOCAL_TTS=1`)
    /// | `ko` (needs `KO_LOCAL_TTS=1`).
    #[serde(default)]
    lang: Option<String>,
    /// Kana reading of `text` (ja only); replaces `text` when `JA_TTS_INPUT=kana`.
    #[serde(default)]
    reading: Option<String>,
}
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/speech/status", get(status))
        .route("/api/speech", post(synthesize))
        .route("/api/speech/warm", post(warm))
        .route("/api/speech/{id}", get(audio))
}
async fn status(State(s): State<AppState>, _: CurrentUser) -> Json<Value> {
    Json(
        json!({"engine":if s.speech.assets.is_some(){"supertonic3"}else{"browser"},"available":s.speech.assets.is_some(),"model":"Supertonic-3","voices":VOICES,"local":s.speech.assets.is_some(),"langs":{"en":s.speech.assets.is_some(),"zh":s.speech.zh.is_some(),"ja":s.speech.ja,"ko":s.speech.ko},"zh_voices":ZH_VOICES,"note_vi":"Model local đọc tiếng Anh; giọng nam/nữ có sẵn, không bảo đảm tái tạo accent của metadata bài học. Tạo lần đầu có thể cần chờ; các lần sau dùng cache."}),
    )
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WarmInput {
    #[serde(default)]
    lang: Option<String>,
}
// Starts the model in the background so the first Play skips the cold start; never blocks or fails the caller.
async fn warm(
    State(s): State<AppState>,
    _: CurrentUser,
    Json(input): Json<WarmInput>,
) -> StatusCode {
    let lang = input.lang.as_deref();
    let available = match lang {
        Some("zh") => s.speech.zh.is_some(),
        Some("ja") => s.speech.ja,
        Some("ko") => s.speech.ko,
        _ => s.speech.assets.is_some(),
    };
    if !available {
        return StatusCode::NO_CONTENT;
    }
    let speech = s.speech.clone();
    let lang = lang.map(str::to_owned);
    tokio::spawn(async move {
        if let Ok(mut engine) = speech.engine.try_lock()
            && let Ok(port) = speech.ensure_engine(&mut engine).await
        {
            // The runtime loads the model lazily on its first request, so a throwaway sentence pays that cost now.
            let body = match lang.as_deref() {
                Some("zh") => {
                    json!({"model":"qwen3tts","input":"好","response_format":"wav","language":"zh","options":{"voice_id":"vivian","language":"zh","do_sample":false,"max_tokens":80}})
                }
                Some("ja") => {
                    json!({"model":"supertonic","input":"はい","response_format":"wav","language":"ja","options":{"voice_id":"F1"}})
                }
                Some("ko") => {
                    json!({"model":"supertonic","input":"네","response_format":"wav","language":"ko","options":{"voice_id":"F1"}})
                }
                _ => {
                    json!({"model":"supertonic","input":"Hi.","response_format":"wav","language":"en","options":{"voice_id":"F1"}})
                }
            };
            let _ = speech
                .client
                .post(format!("http://127.0.0.1:{port}/v1/audio/speech"))
                .json(&body)
                .send()
                .await;
        }
    });
    StatusCode::ACCEPTED
}
async fn synthesize(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Json(input): Json<Input>,
) -> Result<Json<Value>, ApiError> {
    let engine = if input.lang.as_deref() == Some("zh") {
        "qwen3tts"
    } else {
        "supertonic3"
    };
    let id = s.speech.synthesize(u, input).await?;
    Ok(Json(
        json!({"url":format!("/api/speech/{id}"),"engine":engine}),
    ))
}
async fn audio(
    State(s): State<AppState>,
    CurrentUser(u): CurrentUser,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    if id.len() != 64
        || !id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return Err(ApiError::not_found());
    }
    let file = s.speech.cache.join(u.to_string()).join(format!("{id}.wav"));
    let bytes = tokio::fs::read(file).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            ApiError::not_found()
        } else {
            ApiError::internal(e)
        }
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, "audio/wav"),
            (header::CACHE_CONTROL, "private, max-age=86400"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    ))
}

// A Windows Job Object closes only our own runtime when this app terminates,
// including forced termination. No PID discovery or SuperMOOO process is touched.
#[cfg(windows)]
struct ProcessJob(usize);
#[cfg(windows)]
impl ProcessJob {
    fn attach(pid: u32) -> std::io::Result<Self> {
        use std::ffi::c_void;
        #[repr(C)]
        #[derive(Default)]
        struct Basic {
            process_time: i64,
            job_time: i64,
            flags: u32,
            min_working: usize,
            max_working: usize,
            active: u32,
            affinity: usize,
            priority: u32,
            scheduling: u32,
        }
        #[repr(C)]
        #[derive(Default)]
        struct Limits {
            basic: Basic,
            io: [u64; 6],
            process_memory: usize,
            job_memory: usize,
            peak_process: usize,
            peak_job: usize,
        }
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn CreateJobObjectW(attrs: *const c_void, name: *const u16) -> *mut c_void;
            fn SetInformationJobObject(
                job: *mut c_void,
                class: u32,
                info: *const c_void,
                length: u32,
            ) -> i32;
            fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
            fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
            fn CloseHandle(handle: *mut c_void) -> i32;
        }
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let job = Self(handle as usize);
            let mut limits = Limits::default();
            limits.basic.flags = 0x2000;
            if SetInformationJobObject(
                handle,
                9,
                &limits as *const _ as *const c_void,
                std::mem::size_of::<Limits>() as u32,
            ) == 0
            {
                return Err(std::io::Error::last_os_error());
            }
            let process = OpenProcess(0x101, 0, pid);
            if process.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let assigned = AssignProcessToJobObject(handle, process);
            let error = std::io::Error::last_os_error();
            CloseHandle(process);
            if assigned == 0 {
                return Err(error);
            }
            Ok(job)
        }
    }
}
#[cfg(windows)]
impl Drop for ProcessJob {
    fn drop(&mut self) {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn CloseHandle(handle: *mut std::ffi::c_void) -> i32;
        }
        unsafe {
            CloseHandle(self.0 as *mut _);
        }
    }
}
#[cfg(not(windows))]
struct ProcessJob;
#[cfg(not(windows))]
impl ProcessJob {
    fn attach(_: u32) -> std::io::Result<Self> {
        Ok(Self)
    }
}

#[cfg(test)]
mod tests {
    use super::audio_id;

    #[test]
    fn cache_key_separates_supertonic_languages() {
        let id = |lang| audio_id("stamp", 1, lang, "F1", "123");
        assert_ne!(id("ko"), id("en"));
        assert_ne!(id("ko"), id("ja"));
        assert_eq!(id("ko").len(), 64);
    }
}
