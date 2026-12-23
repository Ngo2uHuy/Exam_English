//! Stroke-order data for the writing practice: `content/<lang>/strokes/*.json`, key `char_strokes`
//! (an object char -> {strokes, medians}), in a 1024×1024 box with y pointing down.
//! Built by scripts/{zh,ja,ko}/build_strokes.cjs; served by `GET /api/strokes/{lang}/{char}`.

use axum::{
    Json, Router,
    extract::{Path, State},
    routing::get,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    content::{Library, LoadReport},
};

pub const LANGS: [&str; 3] = ["zh", "ja", "ko"];
const BOX: i32 = 1024;
// MMAH medians reach a little past the em box (descenders, wide strokes).
const SLACK: i32 = 160;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StrokeChar {
    /// Filled outline of each stroke as an SVG path `d`.
    pub strokes: Vec<String>,
    /// Centre line of each stroke, in writing direction.
    pub medians: Vec<Vec<[i32; 2]>>,
}

/// Language of a strokes file, from its first path component (`zh/strokes/hanzi.json` -> zh).
fn file_lang(name: &str) -> Option<&'static str> {
    let mut parts = std::path::Path::new(name).components();
    let lang = parts.next()?.as_os_str().to_str()?;
    let dir = parts.next()?.as_os_str().to_str()?;
    (dir == "strokes")
        .then(|| LANGS.into_iter().find(|l| *l == lang))
        .flatten()
}

/// Reads one file's `char_strokes` object into `lib.strokes[lang]`.
pub fn load(name: &str, value: &Value, lib: &mut Library, rep: &mut LoadReport) {
    let Some(obj) = value.as_object() else {
        rep.errors
            .push(format!("{name}: char_strokes phải là object chữ -> nét"));
        return;
    };
    let Some(lang) = file_lang(name) else {
        rep.errors.push(format!(
            "{name}: dữ liệu nét phải nằm trong content/{{zh,ja,ko}}/strokes/"
        ));
        return;
    };
    let table = lib.strokes.entry(lang.to_string()).or_default();
    for (ch, v) in obj {
        match serde_json::from_value::<StrokeChar>(v.clone()) {
            Ok(s) => {
                if table.insert(ch.clone(), s).is_some() {
                    rep.errors
                        .push(format!("{name}: chữ '{ch}' có dữ liệu nét ở hai nơi"));
                }
            }
            Err(e) => rep.errors.push(format!("{name}: nét của '{ch}': {e}")),
        }
    }
}

pub fn validate(lib: &Library, errors: &mut Vec<String>, warnings: &mut Vec<String>) {
    for (lang, table) in &lib.strokes {
        for (ch, s) in table {
            let at = format!("strokes {lang} '{ch}'");
            if ch.chars().count() != 1 {
                errors.push(format!("{at}: khoá phải là một ký tự"));
            }
            if s.strokes.is_empty() || s.strokes.len() != s.medians.len() {
                errors.push(format!(
                    "{at}: số viền nét và đường tâm phải bằng nhau, > 0"
                ));
            }
            if s.strokes
                .iter()
                .any(|d| !d.starts_with('M') || d.len() > 20_000)
            {
                errors.push(format!("{at}: viền nét phải là path SVG bắt đầu bằng M"));
            }
            let in_box = |p: &[i32; 2]| p.iter().all(|v| (-SLACK..=BOX + SLACK).contains(v));
            if s.medians
                .iter()
                .any(|m| m.len() < 2 || !m.iter().all(in_box))
            {
                errors.push(format!("{at}: đường tâm cần ≥ 2 điểm trong hộp 0..{BOX}"));
            }
        }
    }
    // Coverage only warns: new levels may land before scripts/*/build_strokes.cjs is re-run.
    // A content dir without stroke data for a language (test fixtures) is not checked.
    for (lang, chars) in [
        (
            "zh",
            lib.zh_chars
                .iter()
                .map(|c| c.char.as_str())
                .collect::<Vec<_>>(),
        ),
        ("ja", lib.ja_kanji.iter().map(|k| k.char.as_str()).collect()),
    ] {
        let Some(table) = lib.strokes.get(lang) else {
            continue;
        };
        let gone: Vec<&str> = chars
            .into_iter()
            .filter(|c: &&str| !table.contains_key(*c))
            .collect();
        if !gone.is_empty() {
            warnings.push(format!(
                "strokes {lang}: {} chữ chưa có dữ liệu nét (chạy lại scripts/{lang}/build_strokes.cjs): {}",
                gone.len(),
                gone.iter().take(20).copied().collect::<String>()
            ));
        }
    }
}

/// `GET /api/strokes/{lang}/{ch}`: stroke outlines and medians of one character.
async fn one(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Path((lang, ch)): Path<(String, String)>,
) -> Result<Json<Value>, ApiError> {
    if ch.chars().count() != 1 {
        return Err(ApiError::bad_request("Chỉ tra một chữ"));
    }
    let data = s
        .library
        .strokes
        .get(&lang)
        .and_then(|t| t.get(&ch))
        .ok_or_else(ApiError::not_found)?;
    Ok(Json(
        json!({"lang":lang,"char":ch,"strokes":data.strokes,"medians":data.medians}),
    ))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/strokes/{lang}/{ch}", get(one))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_lang_needs_strokes_dir_and_known_lang() {
        assert_eq!(file_lang("zh/strokes/hanzi.json"), Some("zh"));
        assert_eq!(file_lang("ko/strokes/jamo.json"), Some("ko"));
        assert_eq!(file_lang("zh/hanzi/chars.json"), None);
        assert_eq!(file_lang("en/strokes/x.json"), None);
    }

    #[test]
    fn repo_stroke_data_loads_and_covers_every_table_char() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content");
        let (lib, rep) = Library::load(&dir);
        let ours: Vec<_> = rep
            .errors
            .iter()
            .chain(&rep.warnings)
            .filter(|e| e.contains("strokes") || e.contains("nét"))
            .collect();
        assert!(ours.is_empty(), "{ours:?}");
        let zh = &lib.strokes["zh"];
        let ja = &lib.strokes["ja"];
        let ko = &lib.strokes["ko"];
        assert!(lib.zh_chars.iter().all(|c| zh.contains_key(&c.char)));
        assert!(lib.ja_kanji.iter().all(|k| ja.contains_key(&k.char)));
        // All kana and the 40 Hangul jamo (14 + 5 consonants, 10 + 11 vowels).
        for c in ('\u{3041}'..='\u{3096}').chain('\u{30a1}'..='\u{30fa}') {
            assert!(ja.contains_key(&c.to_string()), "{c}");
        }
        assert_eq!(ko.len(), 40);
        for (c, n) in [("ㅇ", 1), ("ㅎ", 3), ("ㄹ", 3), ("ㅃ", 8), ("ㅞ", 5)] {
            assert_eq!(ko[c].strokes.len(), n, "{c}");
        }
        // 九: 2 strokes, the first is the falling stroke from the top.
        assert_eq!(ja["九"].strokes.len(), 2);
        assert!(ja["九"].medians[0][0][1] < 300);
        assert_eq!(zh["我"].strokes.len(), 7);
    }

    #[test]
    fn rejects_unequal_and_out_of_box_data() {
        let mut lib = Library::default();
        let mut rep = LoadReport::default();
        let v = json!({
            "一": {"strokes":["M0 0L1 1Z"],"medians":[[[0,0],[5000,0]]]},
            "二": {"strokes":["M0 0Z","M1 1Z"],"medians":[[[0,0],[9,9]]]},
            "三": {"strokes":["M0 0Z"],"medians":[[[0,0],[9,9]]],"extra":1}
        });
        load("ko/strokes/t.json", &v, &mut lib, &mut rep);
        assert_eq!(rep.errors.len(), 1, "{:?}", rep.errors);
        let mut errors = Vec::new();
        validate(&lib, &mut errors, &mut Vec::new());
        assert!(
            errors
                .iter()
                .any(|e| e.contains("'一'") && e.contains("hộp"))
        );
        assert!(errors.iter().any(|e| e.contains("'二'")));
        load("zh/hanzi/t.json", &v, &mut lib, &mut rep);
        assert!(rep.errors.last().unwrap().contains("strokes/"));
    }
}
