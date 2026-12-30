//! Korean conjugation (KOREAN_PLAN.md §3): the forms TOPIK I drills, including the irregular
//! classes ㄷ ㅂ ㅅ ㅎ 르 러 우 and ㄹ/ㅡ 탈락. The class comes from the word list (`ko.conj`),
//! because the spelling alone cannot tell 듣다 (들어요) from 받다 (받아요).
use axum::{
    Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::hangul::{compose, decompose, is_syllable};
use crate::api::{ApiError, AppState};
use crate::auth::CurrentUser;
use crate::courses::CourseWord;

pub const FORMS: [(&str, &str); 8] = [
    ("ayo", "-아/어요"),
    ("past", "-았/었어요"),
    ("go", "-고"),
    ("seyo", "-(으)세요"),
    ("formal", "-(스)ㅂ니다"),
    ("myeon", "-(으)면"),
    ("aseo", "-아/어서"),
    ("future", "-(으)ㄹ 거예요"),
];

/// The stems endings attach to.
pub(crate) struct Stems {
    /// Dictionary stem (춥, 살, 가).
    pub plain: String,
    /// Before -(으) endings (추우, 살, 가, 먹으).
    pub eu: String,
    /// ㄹ stem without its ㄹ (사), used before ㄴ, ㅂ and ㅅ.
    pub drop_l: Option<String>,
    /// The 아/어 form without 요 (추워, 살아, 가).
    pub a: String,
    /// Irregular class applied to the stem, if any.
    pub class: Option<&'static str>,
}

fn with_last(s: &str, f: impl FnOnce(char, char, Option<char>) -> Option<char>) -> Option<String> {
    let mut chars: Vec<char> = s.chars().collect();
    let last = chars.pop()?;
    let (l, v, t) = decompose(last)?;
    chars.push(f(l, v, t)?);
    Some(chars.into_iter().collect())
}

/// `stem` with `tail` as the final of its last syllable.
pub(crate) fn with_tail(stem: &str, tail: Option<char>) -> Option<String> {
    with_last(stem, |l, v, _| compose(l, v, tail))
}

fn bright(v: char) -> bool {
    matches!(v, 'ㅏ' | 'ㅗ' | 'ㅑ')
}

/// `None` unless `dict` is Hangul ending in 다. A class that does not fit the stem is ignored.
pub(crate) fn stems(dict: &str, conj: Option<&str>) -> Option<Stems> {
    let plain = dict.strip_suffix('다')?;
    if plain.is_empty() || !plain.chars().all(is_syllable) {
        return None;
    }
    let mut chars: Vec<char> = plain.chars().collect();
    let last = chars.pop()?;
    let head: String = chars.iter().collect();
    let prev = chars.last().copied().and_then(decompose);
    let (l, v, t) = decompose(last)?;
    let open = compose(l, v, None)?;
    let vowel = |b: bool| if b { '아' } else { '어' };
    let class = match conj {
        Some("ㄷ") if t == Some('ㄷ') => Some("ㄷ"),
        Some("ㅂ") if t == Some('ㅂ') => Some("ㅂ"),
        Some("ㅅ") if t == Some('ㅅ') => Some("ㅅ"),
        Some("ㅎ") if t == Some('ㅎ') => Some("ㅎ"),
        Some("르") if last == '르' && prev.is_some() => Some("르"),
        Some("러") if last == '르' => Some("러"),
        Some("우") if last == '푸' => Some("우"),
        _ => None,
    };
    let eu = match (class, t) {
        (Some("ㄷ"), _) => format!("{head}{}으", compose(l, v, Some('ㄹ'))?),
        (Some("ㅂ"), _) => format!("{head}{open}우"),
        (Some("ㅅ"), _) => format!("{head}{open}으"),
        (Some("ㅎ"), _) => format!("{head}{open}"),
        (_, None | Some('ㄹ')) => plain.to_string(),
        _ => format!("{plain}으"),
    };
    let drop_l = (t == Some('ㄹ')).then(|| format!("{head}{open}"));
    let a = match (class, t) {
        (Some("ㄷ"), _) => format!("{head}{}{}", compose(l, v, Some('ㄹ'))?, vowel(bright(v))),
        // Only 돕다 and 곱다 take 와.
        (Some("ㅂ"), _) => format!(
            "{head}{open}{}",
            if matches!(last, '돕' | '곱') {
                '와'
            } else {
                '워'
            }
        ),
        (Some("ㅅ"), _) => format!("{head}{open}{}", vowel(bright(v))),
        (Some("ㅎ"), _) => {
            // 그렇·이렇·저렇·어떻·아무렇 take ㅐ; other ㅓ stems (누렇) take ㅔ.
            let deictic = ["그렇", "이렇", "저렇", "어떻", "아무렇"]
                .iter()
                .any(|s| plain.ends_with(s));
            let v = match v {
                'ㅓ' if !deictic => 'ㅔ',
                'ㅑ' => 'ㅒ',
                'ㅕ' => 'ㅖ',
                _ => 'ㅐ',
            };
            format!("{head}{}", compose(l, v, None)?)
        }
        (Some("르"), _) => {
            let (pl, pv, _) = prev?;
            let front: String = chars[..chars.len() - 1].iter().collect();
            format!(
                "{front}{}{}",
                compose(pl, pv, Some('ㄹ'))?,
                compose('ㄹ', if bright(pv) { 'ㅏ' } else { 'ㅓ' }, None)?
            )
        }
        (Some("러"), _) => format!("{plain}러"),
        (Some("우"), _) => format!("{head}퍼"),
        (_, Some(_)) => format!("{plain}{}", vowel(bright(v))),
        _ if last == '하' => format!("{head}해"),
        _ if plain == "아니" || dict == "이다" => format!("{plain}어"),
        _ => {
            let merged = match v {
                'ㅏ' | 'ㅓ' | 'ㅕ' | 'ㅐ' | 'ㅔ' => Some(v),
                'ㅗ' => Some('ㅘ'),
                'ㅜ' => Some('ㅝ'),
                'ㅣ' => Some('ㅕ'),
                'ㅚ' => Some('ㅙ'),
                'ㅡ' => Some(if prev.is_some_and(|p| bright(p.1)) {
                    'ㅏ'
                } else {
                    'ㅓ'
                }),
                _ => None,
            };
            match merged {
                Some(m) => format!("{head}{}", compose(l, m, None)?),
                None => format!("{plain}{}", vowel(bright(v))),
            }
        }
    };
    Some(Stems {
        plain: plain.to_string(),
        eu,
        drop_l,
        a,
        class,
    })
}

#[derive(Debug, PartialEq)]
pub struct Conjugated {
    pub result: String,
    /// Irregular class or ㄹ탈락 that changed this form.
    pub irregular: Option<&'static str>,
    pub steps: Vec<String>,
}

pub fn conjugate(dict: &str, conj: Option<&str>, form: &str) -> Option<Conjugated> {
    let s = stems(dict, conj)?;
    let open = |x: &str| {
        x.chars()
            .last()
            .and_then(decompose)
            .is_some_and(|j| j.2.is_none())
    };
    let past = format!("{}어요", with_tail(&s.a, Some('ㅆ'))?);
    let drop = s.drop_l.as_deref();
    let (base, result): (&str, String) = match form {
        "ayo" if dict == "이다" || dict == "아니다" => (&s.plain, format!("{}에요", s.plain)),
        "ayo" => (&s.a, format!("{}요", s.a)),
        "past" => (&s.a, past),
        "go" => (&s.plain, format!("{}고", s.plain)),
        "seyo" => {
            let b = drop.unwrap_or(&s.eu);
            (b, format!("{b}세요"))
        }
        "formal" => match drop.or_else(|| open(&s.plain).then_some(s.plain.as_str())) {
            Some(b) => (b, format!("{}니다", with_tail(b, Some('ㅂ'))?)),
            None => (&s.plain, format!("{}습니다", s.plain)),
        },
        "myeon" => (&s.eu, format!("{}면", s.eu)),
        "aseo" if dict == "이다" || dict == "아니다" => (&s.plain, format!("{}라서", s.plain)),
        "aseo" => (&s.a, format!("{}서", s.a)),
        "future" => {
            let stem = if drop.is_some() {
                s.eu.clone()
            } else {
                with_tail(&s.eu, Some('ㄹ'))?
            };
            (&s.eu, format!("{stem} 거예요"))
        }
        _ => return None,
    };
    let dropped = drop.is_some_and(|d| base == d);
    let irregular = match s.class {
        // The class only shows where the stem actually changes.
        Some(c) if !base.starts_with(&s.plain) || c == "러" && base == s.a => Some(c),
        _ => dropped.then_some("ㄹ탈락"),
    };
    let mut steps = vec![format!("Bỏ -다: {}", s.plain)];
    if let Some(c) = irregular {
        steps.push(if c == "ㄹ탈락" {
            format!("ㄹ탈락 trước ㄴ, ㅂ, ㅅ: {} → {base}", s.plain)
        } else {
            format!("Bất quy tắc {c}: {} → {base}", s.plain)
        });
    } else if base != s.plain {
        steps.push(format!("Biến đổi trước đuôi: {} → {base}", s.plain));
    }
    steps.push(format!("Ghép đuôi: {result}"));
    Some(Conjugated {
        result,
        irregular,
        steps,
    })
}

pub(crate) fn is_predicate(pos: &str) -> bool {
    matches!(pos, "동사" | "형용사" | "보조 동사" | "보조 형용사")
}

#[derive(Deserialize)]
pub struct ConjugateQuery {
    #[serde(default)]
    word: String,
    #[serde(default)]
    form: Option<String>,
}

/// Classes listed for a predicate (homographs differ: 묻다 "hỏi" is ㄷ, 묻다 "chôn" is regular),
/// irregular first. An unlisted word is conjugated as regular.
fn classes<'a>(
    words: impl Iterator<Item = &'a CourseWord>,
    dict: &str,
) -> Vec<(Option<&'a str>, Option<&'a str>)> {
    let mut out: Vec<(Option<&str>, Option<&str>)> = Vec::new();
    for w in words {
        let Some(k) = w.ko.as_deref() else { continue };
        if w.term == dict && is_predicate(&k.pos) && !out.iter().any(|o| o.0 == k.conj.as_deref()) {
            out.push((k.conj.as_deref(), Some(w.meaning_vi.as_str())));
        }
    }
    out.sort_by_key(|o| o.0.is_none());
    if out.is_empty() {
        out.push((None, None));
    }
    out
}

/// `GET /api/ko/conjugate?word=&form=`: `{word, form, result, irregular, steps, known,
/// alternatives}`; without `form`, `{word, known, forms:[{form, label, result, irregular, steps}]}`.
pub async fn endpoint(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Query(q): Query<ConjugateQuery>,
) -> Result<Json<Value>, ApiError> {
    let word = super::text::normalize_ko(&q.word);
    if word.chars().count() > 20 || stems(&word, None).is_none() {
        return Err(ApiError::bad_request(
            "Nhập động/tính từ tiếng Hàn ở dạng nguyên thể (kết thúc bằng 다)",
        ));
    }
    let classes = classes(super::lookup::by_term(&s.library, &word), &word);
    let (conj, meaning) = classes[0];
    let known = meaning.is_some();
    let row = |conj: Option<&str>, form: &str, label: &str| {
        conjugate(&word, conj, form).map(|c| {
            json!({"form":form,"label":label,"result":c.result,"irregular":c.irregular,"steps":c.steps})
        })
    };
    let Some(form) = q.form.as_deref().filter(|f| !f.is_empty()) else {
        let forms: Vec<Value> = FORMS.iter().filter_map(|(f, l)| row(conj, f, l)).collect();
        return Ok(Json(
            json!({"word":word,"known":known,"meaning_vi":meaning,"forms":forms}),
        ));
    };
    let (_, label) = FORMS
        .iter()
        .find(|f| f.0 == form)
        .ok_or_else(|| ApiError::bad_request("form không hỗ trợ"))?;
    let mut out = row(conj, form, label).ok_or_else(|| ApiError::bad_request("Không chia được"))?;
    let alternatives: Vec<Value> = classes[1..]
        .iter()
        .filter_map(|c| row(c.0, form, label))
        .filter(|v| v["result"] != out["result"])
        .collect();
    out["word"] = json!(word);
    out["known"] = json!(known);
    out["alternatives"] = json!(alternatives);
    Ok(Json(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(dict: &str, conj: Option<&str>) -> Vec<String> {
        ["ayo", "past", "go", "seyo", "formal", "myeon"]
            .iter()
            .map(|f| conjugate(dict, conj, f).unwrap().result)
            .collect()
    }

    fn check(dict: &str, conj: Option<&str>, expected: &str) {
        assert_eq!(all(dict, conj).join(" "), expected, "{dict}");
    }

    #[test]
    fn regular_stems_contract() {
        check("가다", None, "가요 갔어요 가고 가세요 갑니다 가면");
        check(
            "먹다",
            None,
            "먹어요 먹었어요 먹고 먹으세요 먹습니다 먹으면",
        );
        check("오다", None, "와요 왔어요 오고 오세요 옵니다 오면");
        check("주다", None, "줘요 줬어요 주고 주세요 줍니다 주면");
        check(
            "마시다",
            None,
            "마셔요 마셨어요 마시고 마시세요 마십니다 마시면",
        );
        check("되다", None, "돼요 됐어요 되고 되세요 됩니다 되면");
        check("쉬다", None, "쉬어요 쉬었어요 쉬고 쉬세요 쉽니다 쉬면");
        check(
            "공부하다",
            None,
            "공부해요 공부했어요 공부하고 공부하세요 공부합니다 공부하면",
        );
        check("쓰다", None, "써요 썼어요 쓰고 쓰세요 씁니다 쓰면");
        check(
            "바쁘다",
            None,
            "바빠요 바빴어요 바쁘고 바쁘세요 바쁩니다 바쁘면",
        );
        check(
            "예쁘다",
            None,
            "예뻐요 예뻤어요 예쁘고 예쁘세요 예쁩니다 예쁘면",
        );
        check(
            "받다",
            None,
            "받아요 받았어요 받고 받으세요 받습니다 받으면",
        );
        check(
            "좋다",
            None,
            "좋아요 좋았어요 좋고 좋으세요 좋습니다 좋으면",
        );
        check("이다", None, "이에요 이었어요 이고 이세요 입니다 이면");
        check(
            "아니다",
            None,
            "아니에요 아니었어요 아니고 아니세요 아닙니다 아니면",
        );
    }

    #[test]
    fn irregular_classes_and_rieul_drop() {
        check(
            "듣다",
            Some("ㄷ"),
            "들어요 들었어요 듣고 들으세요 듣습니다 들으면",
        );
        check(
            "춥다",
            Some("ㅂ"),
            "추워요 추웠어요 춥고 추우세요 춥습니다 추우면",
        );
        check(
            "돕다",
            Some("ㅂ"),
            "도와요 도왔어요 돕고 도우세요 돕습니다 도우면",
        );
        check(
            "짓다",
            Some("ㅅ"),
            "지어요 지었어요 짓고 지으세요 짓습니다 지으면",
        );
        check(
            "낫다",
            Some("ㅅ"),
            "나아요 나았어요 낫고 나으세요 낫습니다 나으면",
        );
        check(
            "그렇다",
            Some("ㅎ"),
            "그래요 그랬어요 그렇고 그러세요 그렇습니다 그러면",
        );
        check(
            "빨갛다",
            Some("ㅎ"),
            "빨개요 빨갰어요 빨갛고 빨가세요 빨갛습니다 빨가면",
        );
        check(
            "하얗다",
            Some("ㅎ"),
            "하얘요 하얬어요 하얗고 하야세요 하얗습니다 하야면",
        );
        check(
            "모르다",
            Some("르"),
            "몰라요 몰랐어요 모르고 모르세요 모릅니다 모르면",
        );
        check(
            "부르다",
            Some("르"),
            "불러요 불렀어요 부르고 부르세요 부릅니다 부르면",
        );
        check("살다", None, "살아요 살았어요 살고 사세요 삽니다 살면");
        check(
            "만들다",
            None,
            "만들어요 만들었어요 만들고 만드세요 만듭니다 만들면",
        );
        check("푸다", Some("우"), "퍼요 펐어요 푸고 푸세요 풉니다 푸면");
        assert_eq!(
            conjugate("푸르다", Some("러"), "ayo").unwrap().result,
            "푸르러요"
        );
        let c = conjugate("살다", None, "seyo").unwrap();
        assert_eq!(c.irregular, Some("ㄹ탈락"));
        assert_eq!(conjugate("듣다", Some("ㄷ"), "go").unwrap().irregular, None);
        assert_eq!(
            conjugate("듣다", Some("ㄷ"), "ayo").unwrap().irregular,
            Some("ㄷ")
        );
        assert_eq!(
            conjugate("살다", None, "future").unwrap().result,
            "살 거예요"
        );
        assert_eq!(
            conjugate("듣다", Some("ㄷ"), "future").unwrap().result,
            "들을 거예요"
        );
        assert!(conjugate("학교", None, "ayo").is_none());
        assert!(conjugate("가다", None, "nope").is_none());
    }
}
