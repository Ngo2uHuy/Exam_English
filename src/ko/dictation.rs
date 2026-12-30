//! Korean dictation (KOREAN_PLAN.md §1.4): syllables are aligned, then each wrong one is named by
//! the jamo that differs. Spacing is reported but never costs accuracy.
use axum::Json;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{grade, hangul, pron, text::normalize_ko};
use crate::api::ApiError;
use crate::auth::CurrentUser;
use crate::cjk::text::{Align, align};

/// Syllables without punctuation or spaces, each with its char offset in `s`, and the syllable
/// counts after which a space was written.
fn units(s: &str) -> (Vec<(usize, char)>, Vec<usize>) {
    let (mut chars, mut spaces) = (Vec::new(), Vec::new());
    for (at, c) in s.chars().enumerate() {
        // Circled option numbers are numeric but are not part of the sentence.
        if c.is_alphabetic() || c.is_ascii_digit() {
            chars.push((at, c));
        } else if c.is_whitespace() && !chars.is_empty() && spaces.last() != Some(&chars.len()) {
            spaces.push(chars.len());
        }
    }
    spaces.retain(|&n| n < chars.len());
    (chars, spaces)
}

/// `spoken` is the syllable as pronounced in context.
fn kind(expected: char, got: char, spoken: Option<char>) -> &'static str {
    if spoken == Some(got) {
        return "liaison";
    }
    let (Some(e), Some(g)) = (hangul::decompose(expected), hangul::decompose(got)) else {
        return "other";
    };
    let same_series = |a, b| matches!((hangul::laryngeal(a), hangul::laryngeal(b)), (Some(x), Some(y)) if x.0 == y.0);
    match (e.0 != g.0, e.1 != g.1, e.2 != g.2) {
        (true, false, false) if same_series(e.0, g.0) => "laryngeal",
        (false, true, false) => "vowel",
        (false, false, true) => match (e.2, g.2) {
            (Some(a), Some(b))
                if same_series(a, b) && pron::final_sound(a) != pron::final_sound(b) =>
            {
                "laryngeal"
            }
            _ => "batchim",
        },
        _ => "other",
    }
}

/// `{lang, accuracy, expected, diff:[{at, expected, got, kind}]}`; `at` counts chars of the
/// normalised `expected`.
pub fn grade(text: &str, typed: &str) -> Value {
    let expected = normalize_ko(text);
    let (want, want_spaces) = units(&expected);
    let (got, got_spaces) = units(&normalize_ko(typed));
    let plain = |u: &[(usize, char)]| u.iter().map(|x| x.1).collect::<String>();
    let (a, b) = (plain(&want), plain(&got));
    let spoken: Vec<char> = pron::pron(&expected)
        .text
        .chars()
        .filter(|c| c.is_alphabetic() || c.is_ascii_digit())
        .collect();
    let spoken = (spoken.len() == want.len()).then_some(spoken);
    let at = |i: usize| {
        want.get(i)
            .map_or_else(|| expected.chars().count(), |u| u.0)
    };
    let mut diff = Vec::new();
    let mut i = 0;
    for step in align(&a, &b) {
        let row = match step {
            Align::Same(_) => None,
            Align::Sub(e, g) => Some((
                e.to_string(),
                g.to_string(),
                kind(e, g, spoken.as_ref().map(|s| s[i])),
            )),
            Align::Missing(e) => Some((e.to_string(), String::new(), "other")),
            Align::Extra(g) => Some((String::new(), g.to_string(), "other")),
        };
        if let Some((e, g, k)) = row {
            diff.push(json!({"at":at(i),"expected":e,"got":g,"kind":k}));
        }
        if !matches!(step, Align::Extra(_)) {
            i += 1;
        }
    }
    // Word boundaries are comparable only when the syllables match.
    if a == b {
        for &n in want_spaces.iter().filter(|n| !got_spaces.contains(n)) {
            diff.push(json!({"at":at(n),"expected":" ","got":"","kind":"spacing"}));
        }
        for &n in got_spaces.iter().filter(|n| !want_spaces.contains(n)) {
            diff.push(json!({"at":at(n),"expected":"","got":" ","kind":"spacing"}));
        }
    }
    json!({"lang":"ko","accuracy":grade::dictation_accuracy(&a, &b),"expected":expected,"diff":diff,
        "note_vi":"So khớp theo âm tiết, bỏ qua dấu câu; khoảng cách từ chỉ nhắc, không trừ điểm. Nhãn gợi ý loại lỗi chữ, không đo phát âm."})
}

#[derive(Deserialize)]
pub struct DictationInput {
    text: String,
    typed: String,
}

/// `POST /api/ko/dictation`.
pub async fn endpoint(
    CurrentUser(_u): CurrentUser,
    Json(i): Json<DictationInput>,
) -> Result<Json<Value>, ApiError> {
    // Alignment is quadratic: bound both sides.
    if i.text.trim().is_empty() || i.text.chars().count() > 500 || i.typed.chars().count() > 1000 {
        return Err(ApiError::bad_request(
            "text 1–500 ký tự, typed tối đa 1000 ký tự",
        ));
    }
    Ok(Json(grade(&i.text, &i.typed)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(text: &str, typed: &str) -> Vec<String> {
        grade(text, typed)["diff"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["kind"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn mistakes_are_named_at_jamo_level() {
        assert!(kinds("가방이 있어요.", "가방이 있어요").is_empty());
        assert_eq!(kinds("커피", "거피"), ["laryngeal"]);
        assert_eq!(kinds("있어요", "잇어요"), ["batchim"]);
        assert_eq!(kinds("밥", "밮"), ["batchim"]);
        assert_eq!(kinds("한국", "항국"), ["batchim"]);
        assert_eq!(kinds("네 개", "내 개"), ["vowel"]);
        assert_eq!(kinds("음악", "으막"), ["liaison", "liaison"]);
        assert_eq!(kinds("한국 사람", "한국사람"), ["spacing"]);
        assert_eq!(kinds("가요", "가"), ["other"]);
        let r = grade("저는 학생", "저는 학셍");
        assert_eq!(r["diff"][0]["at"], 4);
        assert_eq!(grade("① 네", "네")["accuracy"], 1.0);
    }
}
