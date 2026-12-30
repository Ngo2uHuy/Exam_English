//! Tap-a-word lookup for Korean (KOREAN_PLAN.md §1.4). Predicates are indexed under every stem
//! `conjugate` can build (추우-, 들어-, 사-…), nouns are found by peeling particles off the end.
//! An ambiguous surface (걸어요: 걷다 or 걸다) returns every candidate.
use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    conjugate::{is_predicate, stems, with_tail},
    hangul::decompose,
    text::normalize_ko,
};
use crate::api::{ApiError, AppState};
use crate::auth::CurrentUser;
use crate::content::Library;
use crate::courses::CourseWord;

/// Which stem a key is, i.e. which endings may follow it.
#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Plain,
    DropL,
    Eu,
    A,
    Past,
    Nieun,
    Rieul,
    Bieup,
}

impl Kind {
    /// Endings separated by spaces; `_` stands for no ending.
    fn endings(self) -> &'static str {
        match self {
            Kind::Plain => {
                "다 고 고요 고서 게 지 지만 지요 죠 지도 지는 지를 네 네요 겠다 겠어 겠어요 겠습니다 겠지만 겠네요 는 는데 는데요 는지 습니다 습니까 기 기가 기는 기를 기로 기에 거나 자 던 던데 다가 도록 는다 든지 더니 거든 거든요"
            }
            Kind::DropL => {
                "는 는데 는데요 는지 세요 셔요 셔서 셨어요 십니다 시고 시면 시는 신 실 네 네요 니까 는다"
            }
            Kind::Eu => {
                "면 면요 면서 며 므로 려고 려고요 러 니 니까 세요 셔요 셔서 셨어요 셨다 십니다 십시오 시고 시면 시는 신 실"
            }
            Kind::A => {
                "_ 요 서 서요 도 도요 야 야지 야죠 야지요 라 지다 져요 졌어요 진 주다 줘요 줘 주세요 줄 보다 봐요 보세요 봤어요 있다 있어요 버렸어요"
            }
            Kind::Past => {
                "다 어 어요 어서 습니다 습니까 고 지만 지 지요 죠 네 네요 는데 는데요 던 을 으니까 으면 었어요 겠 겠어요 겠네요"
            }
            Kind::Nieun => "_ 데 데요 지 가 가요 다 다고",
            Kind::Rieul => "_ 게 게요 까 까요 래 래요 지",
            Kind::Bieup => "니다 니까 시다 시오",
        }
    }

    fn takes(self, rest: &str) -> bool {
        let rest = if rest.is_empty() { "_" } else { rest };
        self.endings().split(' ').any(|e| e == rest)
    }
}

/// Built once per library (`Library::ko_dict`); values index into `course_words`.
pub(crate) struct DictIndex {
    stems: HashMap<String, Vec<(u32, Kind)>>,
    words: HashMap<String, Vec<u32>>,
}

fn index(lib: &Library) -> &DictIndex {
    lib.ko_dict.get_or_init(|| {
        let mut d = DictIndex {
            stems: HashMap::new(),
            words: HashMap::new(),
        };
        for (i, w) in lib.course_words.iter().enumerate() {
            let Some(k) = w.ko.as_deref() else { continue };
            let i = i as u32;
            let term = w.term.replace('-', "");
            d.words.entry(term.clone()).or_default().push(i);
            if !is_predicate(&k.pos) {
                continue;
            }
            let Some(s) = stems(&term, k.conj.as_deref()) else {
                continue;
            };
            let mut add = |key: Option<String>, kind: Kind| {
                if let Some(key) = key {
                    let list = d.stems.entry(key).or_default();
                    if !list.iter().any(|&(o, k)| o == i && k == kind) {
                        list.push((i, kind));
                    }
                }
            };
            add(Some(s.eu.clone()), Kind::Eu);
            // ㄹ drops before ㄴ and ㅂ; before ㄹ the stem already ends in it.
            let open = s.drop_l.as_deref().unwrap_or(&s.eu);
            add(with_tail(open, Some('ㄴ')), Kind::Nieun);
            add(with_tail(open, Some('ㅂ')), Kind::Bieup);
            if s.drop_l.is_none() {
                add(with_tail(&s.eu, Some('ㄹ')), Kind::Rieul);
            } else {
                add(Some(s.plain.clone()), Kind::Rieul);
            }
            add(with_tail(&s.a, Some('ㅆ')), Kind::Past);
            add(s.drop_l, Kind::DropL);
            add(Some(s.a), Kind::A);
            add(Some(s.plain), Kind::Plain);
        }
        d
    })
}

/// Course words written exactly `term`, without scanning the whole list.
pub(crate) fn by_term<'a>(lib: &'a Library, term: &str) -> impl Iterator<Item = &'a CourseWord> {
    let ids = index(lib).words.get(term).into_iter().flatten();
    ids.map(|&i| &lib.course_words[i as usize])
}

#[derive(Clone, Copy)]
enum Before {
    Any,
    Batchim,
    Vowel,
}

/// Particles and copula endings, with what the noun before them must end in.
const PARTICLES: &[(Before, &str)] = &[
    (
        Before::Any,
        "에 에서 에게 에게서 한테 한테서 께 께서 도 만 하고 의 부터 까지 보다 처럼 마다 밖에 들 쯤 씩 조차 마저 요 입니다 입니까 인 일 이다",
    ),
    (
        Before::Batchim,
        "은 이 을 과 이랑 으로 으로는 으로도 이나 이에요 이었어요 이었다 이고 이지만 이라서 이라고 이면 이야",
    ),
    (
        Before::Vowel,
        "는 가 를 와 랑 로 로는 로도 나 예요 였어요 였다 고 지만 라서 라고 면 야",
    ),
];

/// Contracted pronoun forms that no particle rule can undo.
const CONTRACTED: &[(&str, &str)] = &[
    ("제가", "저"),
    ("제", "저"),
    ("내가", "나"),
    ("내", "나"),
    ("네가", "너"),
    ("누가", "누구"),
    ("뭘", "무엇"),
    ("이게", "이것"),
    ("이건", "이것"),
    ("이걸", "이것"),
    ("그게", "그것"),
    ("그건", "그것"),
    ("그걸", "그것"),
    ("저게", "저것"),
];

fn fits(noun: &str, before: Before, particle: &str) -> bool {
    let tail = noun.chars().last().and_then(decompose).map(|j| j.2);
    match (before, tail) {
        (Before::Any, _) | (_, None) => true,
        (Before::Batchim, Some(t)) => {
            t.is_some() && !(t == Some('ㄹ') && particle.starts_with("으로"))
        }
        (Before::Vowel, Some(t)) => t.is_none() || t == Some('ㄹ') && particle.starts_with('로'),
    }
}

/// `(remainder, particles removed)` for `s` and every way of peeling up to three particles.
fn peel<'a>(s: &'a str, depth: u8, out: &mut Vec<(&'a str, u8)>) {
    out.push((s, depth));
    if depth == 3 {
        return;
    }
    for (before, list) in PARTICLES {
        for p in list.split(' ') {
            if let Some(rest) = s.strip_suffix(p)
                && !rest.is_empty()
                && fits(rest, *before, p)
            {
                peel(rest, depth + 1, out);
            }
        }
    }
}

/// Word ids for one eojeol, the most literal reading (fewest characters stripped) first.
fn find(lib: &Library, surface: &str) -> Vec<u32> {
    let d = index(lib);
    let mut found: Vec<(usize, u32)> = Vec::new();
    let mut parts = Vec::new();
    peel(surface, 0, &mut parts);
    for (rest, _) in &parts {
        let stripped = surface.len() - rest.len();
        for &i in d.words.get(*rest).into_iter().flatten() {
            found.push((stripped, i));
        }
    }
    for (surface_form, noun) in CONTRACTED {
        if surface == *surface_form {
            found.extend(d.words.get(*noun).into_iter().flatten().map(|&i| (0, i)));
        }
    }
    for (at, c) in surface.char_indices() {
        let end = at + c.len_utf8();
        let rest = &surface[end..];
        for &(i, kind) in d.stems.get(&surface[..end]).into_iter().flatten() {
            if kind.takes(rest) {
                found.push((rest.len(), i));
            }
        }
    }
    found.sort_by_key(|&(stripped, i)| {
        let level = lib.course_words[i as usize]
            .ko
            .as_ref()
            .map_or(9, |k| k.topik);
        (stripped, level, i)
    });
    let mut ids: Vec<u32> = Vec::new();
    for (_, i) in found {
        if !ids.contains(&i) {
            ids.push(i);
        }
    }
    ids
}

#[derive(Deserialize)]
pub struct LookupQuery {
    #[serde(default)]
    q: String,
}

/// `GET /api/ko/lookup?q=`: `{surface, lemma, candidates:[{id, term, pos, meaning_vi, level}]}`.
pub async fn lookup(
    State(s): State<AppState>,
    CurrentUser(_u): CurrentUser,
    Query(q): Query<LookupQuery>,
) -> Result<Json<Value>, ApiError> {
    if q.q.chars().count() > 40 {
        return Err(ApiError::bad_request("Chọn một từ (tối đa 40 ký tự)"));
    }
    let surface: String = normalize_ko(&q.q)
        .trim_matches(|c: char| !c.is_alphanumeric())
        .to_string();
    if surface.is_empty() {
        return Err(ApiError::bad_request("Chọn một từ để tra"));
    }
    let candidates: Vec<Value> = find(&s.library, &surface)
        .into_iter()
        .take(10)
        .map(|i| {
            let w = &s.library.course_words[i as usize];
            let k = w.ko.as_deref();
            json!({"id":w.id,"term":w.term,"pos":k.map(|k| &k.pos),"meaning_vi":w.meaning_vi,"level":k.map(|k| k.topik)})
        })
        .collect();
    let lemma = candidates.first().map(|c| c["term"].clone());
    Ok(Json(
        json!({"surface":surface,"lemma":lemma,"candidates":candidates}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lib() -> &'static Library {
        static LIB: std::sync::OnceLock<Library> = std::sync::OnceLock::new();
        LIB.get_or_init(|| Library::load(std::path::Path::new("content")).0)
    }

    fn terms(surface: &str) -> Vec<String> {
        find(lib(), surface)
            .into_iter()
            .map(|i| lib().course_words[i as usize].term.clone())
            .collect()
    }

    #[test]
    fn particles_endings_and_irregular_stems_are_undone() {
        for (surface, term) in [
            ("학교에서는", "학교"),
            ("친구를", "친구"),
            ("집으로", "집"),
            ("학생이에요.", "학생"),
            ("갔어요", "가다"),
            ("먹으면", "먹다"),
            ("추워서", "춥다"),
            ("들었어요", "듣다"),
            ("몰라요", "모르다"),
            ("사세요", "살다"),
            ("만듭니다", "만들다"),
            ("도와주세요", "돕다"),
            ("공부합니다", "공부하다"),
            ("예쁜", "예쁘다"),
            ("그래요", "그렇다"),
            ("제가", "저"),
        ] {
            let surface = surface.trim_end_matches('.');
            assert!(
                terms(surface).iter().any(|t| t == term),
                "{surface} → {term}: {:?}",
                terms(surface)
            );
        }
        assert!(terms("뷁뷁").is_empty());
    }

    #[test]
    fn ambiguous_forms_return_every_candidate() {
        let found = terms("걸어요");
        assert!(found.iter().any(|t| t == "걷다"), "{found:?}");
        assert!(found.iter().any(|t| t == "걸다"), "{found:?}");
    }
}
