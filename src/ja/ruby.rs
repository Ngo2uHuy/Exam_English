//! Furigana markup `{漢字|かん|じ}` (JAPANESE_PLAN.md §0.7): one reading for the whole group
//! or one per character. Text outside braces reads as itself.
use super::kana;

/// One run of the markup: `reading` is None for plain text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Segment {
    pub base: String,
    pub reading: Option<String>,
}

/// Parses ruby markup; Err carries the reason in Vietnamese for the validator.
pub fn parse(markup: &str) -> Result<Vec<Segment>, String> {
    let mut out = Vec::new();
    let mut plain = String::new();
    let mut rest = markup;
    while let Some(open) = rest.find(['{', '}']) {
        if rest[open..].starts_with('}') {
            return Err("ngoặc } thừa".into());
        }
        plain.push_str(&rest[..open]);
        let inner_end = rest[open + 1..]
            .find(['{', '}'])
            .filter(|&i| rest[open + 1 + i..].starts_with('}'))
            .ok_or("ngoặc { chưa đóng")?;
        let inner = &rest[open + 1..open + 1 + inner_end];
        rest = &rest[open + 1 + inner_end + 1..];
        let mut parts = inner.split('|');
        let base = parts.next().unwrap_or_default();
        let readings: Vec<&str> = parts.collect();
        if base.is_empty() || readings.is_empty() {
            return Err(format!("nhóm {{{inner}}} cần dạng {{chữ|cách đọc}}"));
        }
        if readings.iter().any(|r| !kana::all_kana(r)) {
            return Err(format!("phần đọc của {{{inner}}} phải là kana"));
        }
        let chars = base.chars().count();
        if readings.len() != 1 && readings.len() != chars {
            return Err(format!(
                "{{{inner}}}: số âm đọc phải là 1 hoặc bằng số chữ ({chars})"
            ));
        }
        if !plain.is_empty() {
            out.push(Segment {
                base: std::mem::take(&mut plain),
                reading: None,
            });
        }
        if readings.len() == 1 {
            out.push(Segment {
                base: base.into(),
                reading: Some(readings[0].into()),
            });
        } else {
            out.extend(base.chars().zip(readings).map(|(c, r)| Segment {
                base: c.to_string(),
                reading: Some(r.into()),
            }));
        }
    }
    plain.push_str(rest);
    if !plain.is_empty() {
        out.push(Segment {
            base: plain,
            reading: None,
        });
    }
    Ok(out)
}

/// Plain text of the markup.
pub fn plain(segments: &[Segment]) -> String {
    segments.iter().map(|s| s.base.as_str()).collect()
}

/// Full kana reading of the markup: ruby groups read as their furigana, plain text as itself.
#[allow(dead_code)] // used by dictation grading (J1F)
pub fn reading(segments: &[Segment]) -> String {
    segments
        .iter()
        .map(|s| s.reading.as_deref().unwrap_or(&s.base))
        .collect()
}

/// Reading of `plain[start..start+len]` (char offsets) when the span starts and ends on
/// segment boundaries, plain text reading as itself; None when it cuts a ruby group.
pub fn reading_of_span(segments: &[Segment], start: usize, len: usize) -> Option<String> {
    let end = start + len;
    let (mut pos, mut out, mut inside) = (0, String::new(), false);
    for s in segments {
        let n = s.base.chars().count();
        let (s0, s1) = (pos, pos + n);
        pos = s1;
        if s1 <= start || s0 >= end {
            continue;
        }
        match &s.reading {
            Some(r) => {
                if s0 < start || s1 > end {
                    return None;
                }
                out.push_str(r);
            }
            None => out.extend(
                s.base
                    .chars()
                    .skip(start.saturating_sub(s0))
                    .take(end.min(s1) - start.max(s0)),
            ),
        }
        inside = true;
    }
    inside.then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_group_and_per_char_ruby() {
        let s = parse("{漢字|かん|じ}を{勉強|べんきょう}する").unwrap();
        assert_eq!(plain(&s), "漢字を勉強する");
        assert_eq!(s.len(), 5);
        assert_eq!(s[0].reading.as_deref(), Some("かん"));
        let start = "漢字を".chars().count();
        assert_eq!(
            reading_of_span(&s, start, 4).as_deref(),
            Some("べんきょうする")
        );
        assert_eq!(reading_of_span(&s, 0, 1).as_deref(), Some("かん"));
        assert_eq!(
            reading_of_span(&parse("{勉強|べんきょう}").unwrap(), 0, 1),
            None
        );
    }

    #[test]
    fn rejects_malformed_markup() {
        for bad in [
            "{漢字|かんじ",
            "漢字}",
            "{漢字}",
            "{漢字|kanji}",
            "{漢字|か|ん|じ}",
            "{{漢|かん}}",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(plain(&parse("ありがとう").unwrap()), "ありがとう");
        assert_eq!(
            reading(&parse("{勉強|べんきょう}する").unwrap()),
            "べんきょうする"
        );
    }
}
