//! Stroke-order data for the writing practice: `content/<lang>/strokes/*.json`, key `char_strokes`
//! (an object char -> {strokes, medians}), in a 1024×1024 box with y pointing down.
//! Built by scripts/{zh,ja,ko}/build_strokes.cjs; served by `GET /api/strokes/{lang}/{char}`.

use std::collections::HashMap;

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
    ko::hangul,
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

/// Target rectangle of one jamo inside the syllable box: x0, y0, x1, y1.
type Rect = [i32; 4];

/// Rectangles for lead, vowel and final, by where the vowel sits (right, below or around).
fn layout(vowel: char, has_tail: bool) -> (Rect, Rect, Rect) {
    let mixed = hangul::split(vowel).is_some();
    let below = matches!(vowel, 'ㅗ' | 'ㅛ' | 'ㅜ' | 'ㅠ' | 'ㅡ');
    let (lead, v) = match (mixed, below, has_tail) {
        (true, _, false) => ([130, 130, 520, 500], [90, 100, 930, 920]),
        (true, _, true) => ([150, 90, 520, 320], [90, 70, 930, 610]),
        (_, true, false) => ([250, 100, 774, 470], [90, 560, 934, 920]),
        (_, true, true) => ([270, 80, 754, 320], [90, 400, 934, 580]),
        (_, false, false) => ([90, 180, 500, 840], [640, 100, 900, 920]),
        (_, false, true) => ([110, 100, 500, 540], [640, 70, 900, 590]),
    };
    let tail = if below {
        [240, 670, 784, 940]
    } else {
        [220, 660, 804, 930]
    };
    (lead, v, tail)
}

/// Scale and offset taking `lo..hi` onto `to0..to1`; a flat extent (ㅡ, ㅣ) is only centred.
fn fit(lo: i32, hi: i32, to0: i32, to1: i32) -> (f64, f64) {
    let scale = if hi > lo {
        f64::from(to1 - to0) / f64::from(hi - lo)
    } else {
        0.75
    };
    let offset = f64::from(to0 + to1) / 2.0 - scale * f64::from(lo + hi) / 2.0;
    (scale, offset)
}

/// Appends `jamo` scaled into `rect`. Paths hold only M, L and Z with absolute coordinates.
fn place(jamo: &StrokeChar, rect: Rect, out: &mut StrokeChar) {
    let points = || jamo.medians.iter().flatten();
    let extent = |i: usize| {
        let values = points().map(move |p| p[i]);
        (values.clone().min(), values.max())
    };
    let ((Some(x0), Some(x1)), (Some(y0), Some(y1))) = (extent(0), extent(1)) else {
        return;
    };
    let axes = [fit(x0, x1, rect[0], rect[2]), fit(y0, y1, rect[1], rect[3])];
    let map = |v: i32, axis: usize| (f64::from(v) * axes[axis].0 + axes[axis].1).round() as i32;
    for d in &jamo.strokes {
        let spaced = d
            .replace('M', " M ")
            .replace('L', " L ")
            .replace('Z', " Z ");
        let mut axis = 0;
        let parts: Vec<String> = spaced
            .split_whitespace()
            .map(|tok| match tok.parse::<i32>() {
                Ok(v) => {
                    let mapped = map(v, axis);
                    axis = 1 - axis;
                    mapped.to_string()
                }
                Err(_) => tok.to_string(),
            })
            .collect();
        out.strokes.push(parts.join(" "));
    }
    for m in &jamo.medians {
        out.medians
            .push(m.iter().map(|p| [map(p[0], 0), map(p[1], 1)]).collect());
    }
}

/// Stroke data of a Hangul syllable, composed from the jamo table in writing order.
pub fn syllable_strokes(table: &HashMap<String, StrokeChar>, ch: char) -> Option<StrokeChar> {
    let (lead, vowel, tail) = hangul::decompose(ch)?;
    let (lead_box, vowel_box, tail_box) = layout(vowel, tail.is_some());
    let mut out = StrokeChar {
        strokes: Vec::new(),
        medians: Vec::new(),
    };
    let mut add = |c: char, rect: Rect| {
        place(table.get(&c.to_string())?, rect, &mut out);
        Some(())
    };
    add(lead, lead_box)?;
    add(vowel, vowel_box)?;
    if let Some(t) = tail {
        // 겹받침 have no glyph of their own: the two letters share the final's place.
        match hangul::split(t) {
            Some((a, b)) => {
                let [x0, y0, x1, y1] = tail_box;
                let mid = (x0 + x1) / 2;
                add(a, [x0 - 60, y0, mid - 30, y1])?;
                add(b, [mid + 30, y0, x1 + 60, y1])?;
            }
            None => add(t, tail_box)?,
        }
    }
    Some(out)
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
    let table = s
        .library
        .strokes
        .get(&lang)
        .ok_or_else(ApiError::not_found)?;
    let data = match table.get(&ch) {
        Some(d) => d.clone(),
        None => ch
            .chars()
            .next()
            .filter(|_| lang == "ko")
            .and_then(|c| syllable_strokes(table, c))
            .ok_or_else(ApiError::not_found)?,
    };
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
    fn every_composed_syllable_is_valid() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content");
        let jamo = std::fs::read_to_string(dir.join("ko/strokes/jamo.json")).unwrap();
        let value: Value = serde_json::from_str(&jamo).unwrap();
        let mut lib = Library::default();
        let mut rep = LoadReport::default();
        load(
            "ko/strokes/jamo.json",
            &value["char_strokes"],
            &mut lib,
            &mut rep,
        );
        let table = lib.strokes.get_mut("ko").unwrap();
        let all: Vec<(String, StrokeChar)> = ('가'..='힣')
            .map(|c| (c.to_string(), syllable_strokes(table, c).unwrap()))
            .collect();
        assert_eq!(all.len(), 11_172);
        // 닭: ㄷ(2) ㅏ(2) ㄹ(3) ㄱ(1)
        assert_eq!(syllable_strokes(table, '닭').unwrap().strokes.len(), 8);
        assert!(syllable_strokes(table, 'a').is_none());
        table.extend(all);
        let mut errors = Vec::new();
        validate(&lib, &mut errors, &mut Vec::new());
        assert!(errors.is_empty(), "{:?}", &errors[..errors.len().min(5)]);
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
