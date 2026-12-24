//! Pronunciation engine (§3.3, 표준발음법): spelling to spoken Hangul, recording each rule.
//! ㄴ첨가 and tensification inside compounds or Sino-Korean words depend on morphemes and are
//! not derived here; vocabulary carries krdict's `pron` for those.
#![allow(dead_code)]

use super::hangul;

/// One rule applied at syllable `at`; `from`/`to` are the affected syllables.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Step {
    pub rule: &'static str,
    pub from: String,
    pub to: String,
    pub at: usize,
}

#[derive(Debug, Clone)]
pub struct Pron {
    pub text: String,
    pub steps: Vec<Step>,
    /// Whole phrase after each rule stage that changed it.
    pub stages: Vec<String>,
}

#[derive(Clone, Copy)]
struct Syl {
    l: char,
    v: char,
    t: Option<char>,
    /// The next syllable's initial must be tensed (ㄵ ㄻ ㄼ ㄾ stems).
    tensing: bool,
}

#[derive(Clone, Copy)]
enum Unit {
    Syl(Syl),
    Other(char),
}

struct Engine {
    units: Vec<Unit>,
    steps: Vec<Step>,
    stages: Vec<String>,
}

fn show(u: &Unit) -> char {
    match *u {
        Unit::Syl(s) => hangul::compose(s.l, s.v, s.t).expect("rules keep jamo valid"),
        Unit::Other(c) => c,
    }
}

/// Representative sound of a final (7 대표음).
pub fn final_sound(t: char) -> char {
    match t {
        'ㄲ' | 'ㅋ' | 'ㄳ' | 'ㄺ' => 'ㄱ',
        'ㅅ' | 'ㅆ' | 'ㅈ' | 'ㅊ' | 'ㅌ' | 'ㅎ' => 'ㄷ',
        'ㅍ' | 'ㅄ' | 'ㄿ' => 'ㅂ',
        'ㄵ' | 'ㄶ' => 'ㄴ',
        'ㄼ' | 'ㄽ' | 'ㄾ' | 'ㅀ' => 'ㄹ',
        'ㄻ' => 'ㅁ',
        t => t,
    }
}

fn tense(l: char) -> Option<char> {
    Some(match l {
        'ㄱ' => 'ㄲ',
        'ㄷ' => 'ㄸ',
        'ㅂ' => 'ㅃ',
        'ㅅ' => 'ㅆ',
        'ㅈ' => 'ㅉ',
        _ => return None,
    })
}

fn aspirate(c: char) -> Option<char> {
    Some(match c {
        'ㄱ' => 'ㅋ',
        'ㄷ' => 'ㅌ',
        'ㅂ' => 'ㅍ',
        'ㅈ' => 'ㅊ',
        _ => return None,
    })
}

impl Engine {
    fn text(&self) -> String {
        self.units.iter().map(show).collect()
    }

    /// Index of the syllable after `i`, and whether a space lies between. Punctuation and
    /// other text end the phrase.
    fn next(&self, i: usize) -> Option<(usize, bool)> {
        let mut spaced = false;
        for (j, u) in self.units.iter().enumerate().skip(i + 1) {
            match u {
                Unit::Syl(_) => return Some((j, spaced)),
                Unit::Other(' ') => spaced = true,
                Unit::Other(_) => break,
            }
        }
        None
    }

    fn syl(&self, i: usize) -> Option<Syl> {
        match self.units.get(i) {
            Some(Unit::Syl(s)) => Some(*s),
            _ => None,
        }
    }

    /// The syllable at `i` ends its word.
    fn word_end(&self, i: usize) -> bool {
        !matches!(self.units.get(i + 1), Some(Unit::Syl(_)))
    }

    fn record(&mut self, rule: &'static str, at: usize, a: Syl, b: Option<(usize, Syl)>) {
        let end = b.map_or(at, |(j, _)| j);
        let from: String = self.units[at..=end].iter().map(show).collect();
        self.units[at] = Unit::Syl(a);
        if let Some((j, b)) = b {
            self.units[j] = Unit::Syl(b);
        }
        let to: String = self.units[at..=end].iter().map(show).collect();
        if from != to {
            self.steps.push(Step { rule, from, to, at });
        }
    }

    /// Runs one rule stage over every syllable and its successor, left to right.
    fn stage(
        &mut self,
        mut rule: impl FnMut(&Engine, usize, &mut Syl, Option<(&mut Syl, bool)>) -> Option<&'static str>,
    ) {
        let before = self.text();
        for i in 0..self.units.len() {
            let Some(mut a) = self.syl(i) else { continue };
            let mut next = self
                .next(i)
                .and_then(|(j, spaced)| Some((j, self.syl(j)?, spaced)));
            let name = rule(
                self,
                i,
                &mut a,
                next.as_mut().map(|(_, b, spaced)| (b, *spaced)),
            );
            if let Some(name) = name {
                self.record(name, i, a, next.map(|(j, b, _)| (j, b)));
            }
        }
        let after = self.text();
        if before != after {
            self.stages.push(after);
        }
    }
}

/// Vowels that change with their initial: ㅢ after a consonant, and 져 쪄 쳐.
fn vowel_rule(
    _: &Engine,
    _: usize,
    a: &mut Syl,
    _: Option<(&mut Syl, bool)>,
) -> Option<&'static str> {
    match (a.l, a.v) {
        (l, 'ㅢ') if l != 'ㅇ' => a.v = 'ㅣ',
        ('ㅈ' | 'ㅉ' | 'ㅊ', 'ㅕ') => a.v = 'ㅓ',
        _ => return None,
    }
    Some("vowel")
}

/// 겹받침 before a consonant or at the end.
fn cluster(e: &Engine, i: usize, a: &mut Syl, b: Option<(&mut Syl, bool)>) -> Option<&'static str> {
    let t = a.t?;
    hangul::split(t)?;
    let next = b.map(|(b, spaced)| (b.l, b.v, spaced));
    match next {
        // Linked or merged with ㅎ by the later stages.
        Some(('ㅇ', _, false)) | Some(('ㅎ', _, _)) => return None,
        _ => {}
    }
    if matches!(t, 'ㄶ' | 'ㅀ') && next.is_some() {
        return None;
    }
    let word = hangul::compose(a.l, a.v, a.t);
    let next_char = e.next(i).and_then(|(j, _)| e.units.get(j)).map(show);
    // 밟- and 넓죽/넓둥 keep ㅂ.
    let keeps_bieup = t == 'ㄼ'
        && (word == Some('밟') || (word == Some('넓') && matches!(next_char, Some('죽' | '둥'))));
    // Predicate stems read ㄺ as ㄹ before ㄱ (읽고); nouns keep ㄱ (닭고기).
    let stem_riul = t == 'ㄺ'
        && matches!(next, Some(('ㄱ', _, false)))
        && e.next(i)
            .is_some_and(|(j, _)| e.word_end(j) && matches!(next_char, Some('고' | '게' | '기')));
    a.tensing = stem_riul || matches!(t, 'ㄵ' | 'ㄻ' | 'ㄼ' | 'ㄾ');
    a.t = Some(if keeps_bieup {
        'ㅂ'
    } else if stem_riul {
        'ㄹ'
    } else {
        final_sound(t)
    });
    Some("cluster")
}

/// ㅎ: aspiration with a neighbouring plain stop, or ㅎ dropping before a vowel.
fn hieut(
    noun: bool,
) -> impl FnMut(&Engine, usize, &mut Syl, Option<(&mut Syl, bool)>) -> Option<&'static str> {
    move |_, _, a, b| {
        let t = a.t?;
        let (b, spaced) = b?;
        let rest = match t {
            'ㅎ' => Some(None),
            'ㄶ' => Some(Some('ㄴ')),
            'ㅀ' => Some(Some('ㄹ')),
            _ => None,
        };
        if let Some(rest) = rest {
            return match b.l {
                'ㄱ' | 'ㄷ' | 'ㅈ' => {
                    b.l = aspirate(b.l)?;
                    a.t = rest;
                    Some("aspiration")
                }
                'ㅅ' => {
                    b.l = 'ㅆ';
                    a.t = rest;
                    Some("tensification")
                }
                'ㄴ' if t == 'ㅎ' => {
                    a.t = Some('ㄴ');
                    Some("nasalization")
                }
                'ㅇ' | 'ㄴ' => {
                    a.t = rest;
                    Some("h_drop")
                }
                _ => None,
            };
        }
        if b.l != 'ㅎ' {
            return None;
        }
        // (what stays as the final, what merges with ㅎ)
        let (stays, merges) = match t {
            'ㄺ' => (Some('ㄹ'), 'ㄱ'),
            'ㄼ' => (Some('ㄹ'), 'ㅂ'),
            'ㄵ' => (Some('ㄴ'), 'ㅈ'),
            'ㅈ' => (None, 'ㅈ'),
            t => (None, final_sound(t)),
        };
        if noun && !spaced && matches!(merges, 'ㄱ' | 'ㄷ' | 'ㅂ') {
            return None;
        }
        let mut lead = aspirate(merges)?;
        // 닫히다 -> 다치다: ㄷ/ㅌ finals palatalise before 히.
        if matches!(t, 'ㄷ' | 'ㅌ') && b.v == 'ㅣ' {
            lead = 'ㅊ';
        }
        b.l = lead;
        a.t = stays;
        Some("aspiration")
    }
}

/// 연음: a final moves onto a following silent ㅇ.
fn liaison(_: &Engine, _: usize, a: &mut Syl, b: Option<(&mut Syl, bool)>) -> Option<&'static str> {
    let t = a.t?;
    let (b, spaced) = b?;
    if b.l != 'ㅇ' || t == 'ㅇ' {
        return None;
    }
    // Before a new word the final is first reduced to its representative sound (옷 안 [오단]).
    let (stays, moves) = if spaced {
        (None, final_sound(t))
    } else {
        match hangul::split(t) {
            Some((first, 'ㅅ')) => (Some(first), 'ㅆ'),
            Some((first, second)) => (Some(first), second),
            None => (None, t),
        }
    };
    a.t = stays;
    b.l = moves;
    // 구개음화: a ㄷ/ㅌ that has just linked to ㅣ.
    if !spaced && b.v == 'ㅣ' && matches!(moves, 'ㄷ' | 'ㅌ') {
        b.l = if moves == 'ㄷ' { 'ㅈ' } else { 'ㅊ' };
        return Some("palatalization");
    }
    Some("liaison")
}

fn finals(_: &Engine, _: usize, a: &mut Syl, _: Option<(&mut Syl, bool)>) -> Option<&'static str> {
    a.t = Some(final_sound(a.t?));
    Some("final_sound")
}

fn tensify(e: &Engine, i: usize, a: &mut Syl, b: Option<(&mut Syl, bool)>) -> Option<&'static str> {
    let (b, spaced) = b?;
    // Dictionary forms of ㅁ stems (참다 [참따]).
    let stem_mieum = a.t == Some('ㅁ')
        && e.next(i)
            .is_some_and(|(j, _)| e.word_end(j) && show(&e.units[j]) == '다');
    if spaced || !(a.tensing || stem_mieum || matches!(a.t, Some('ㄱ' | 'ㄷ' | 'ㅂ'))) {
        return None;
    }
    b.l = tense(b.l)?;
    Some("tensification")
}

fn nasal(_: &Engine, _: usize, a: &mut Syl, b: Option<(&mut Syl, bool)>) -> Option<&'static str> {
    let t = a.t?;
    let (b, _) = b?;
    // ㄹ turns into ㄴ after ㅁ, ㅇ and after stops, which then nasalise too.
    let riul = b.l == 'ㄹ' && matches!(t, 'ㅁ' | 'ㅇ' | 'ㄱ' | 'ㅂ');
    if riul {
        b.l = 'ㄴ';
    }
    if matches!(b.l, 'ㄴ' | 'ㅁ') {
        a.t = Some(match t {
            'ㄱ' => 'ㅇ',
            'ㄷ' => 'ㄴ',
            'ㅂ' => 'ㅁ',
            t => t,
        });
    }
    (riul || a.t != Some(t)).then_some("nasalization")
}

fn liquid(_: &Engine, _: usize, a: &mut Syl, b: Option<(&mut Syl, bool)>) -> Option<&'static str> {
    let (b, spaced) = b?;
    match (a.t, b.l) {
        (Some('ㄴ'), 'ㄹ') if !spaced => a.t = Some('ㄹ'),
        (Some('ㄹ'), 'ㄴ') => b.l = 'ㄹ',
        _ => return None,
    }
    Some("liquidization")
}

fn run(s: &str, tensing: bool, noun: bool) -> Pron {
    let units = s
        .chars()
        .map(|c| match hangul::decompose(c) {
            Some((l, v, t)) => Unit::Syl(Syl {
                l,
                v,
                t,
                tensing: false,
            }),
            None => Unit::Other(c),
        })
        .collect();
    let mut e = Engine {
        units,
        steps: Vec::new(),
        stages: Vec::new(),
    };
    // RR writes 의 and 져 as spelled (광희문 Gwanghuimun).
    if tensing {
        e.stage(vowel_rule);
    }
    e.stage(cluster);
    e.stage(hieut(noun));
    e.stage(liaison);
    e.stage(finals);
    if tensing {
        e.stage(tensify);
    }
    e.stage(nasal);
    e.stage(liquid);
    Pron {
        text: e.text(),
        steps: e.steps,
        stages: e.stages,
    }
}

pub fn pron(s: &str) -> Pron {
    run(s, true, false)
}

/// Pronunciation as Revised Romanization sees it: no 경음화.
pub fn pron_for_rr(s: &str, noun: bool) -> Pron {
    run(s, false, noun)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_and_standard_examples() {
        for (word, spoken) in [
            ("좋다", "조타"),
            ("축하", "추카"),
            ("좋아", "조아"),
            ("음악", "으막"),
            ("읽어", "일거"),
            ("같이", "가치"),
            ("합니다", "함니다"),
            ("심리", "심니"),
            ("신라", "실라"),
            ("학교", "학꾜"),
            ("값", "갑"),
            ("값이", "갑씨"),
            ("없어", "업써"),
            ("닭", "닥"),
            ("읽고", "일꼬"),
            ("닭고기", "닥꼬기"),
            ("밟다", "밥따"),
            ("넓다", "널따"),
            ("앉다", "안따"),
            ("젊다", "점따"),
            ("많이", "마니"),
            ("많고", "만코"),
            ("싫어", "시러"),
            ("놓는", "논는"),
            ("좋소", "조쏘"),
            ("굳이", "구지"),
            ("닫히다", "다치다"),
            ("해돋이", "해도지"),
            ("입학", "이팍"),
            ("못 해", "모 태"),
            ("꽃", "꼳"),
            ("부엌", "부억"),
            ("옷 안", "오 단"),
            ("국민", "궁민"),
            ("종로", "종노"),
            ("협력", "혐녁"),
            ("설날", "설랄"),
            ("희망", "히망"),
            ("가져오다", "가저오다"),
            ("밥 먹어요", "밤 머거요"),
            ("꽃이 피었어요.", "꼬치 피어써요."),
        ] {
            assert_eq!(pron(word).text, spoken, "{word}");
        }
    }

    #[test]
    fn steps_name_the_rules_in_order() {
        let p = pron("읽는");
        assert_eq!(p.text, "잉는");
        assert_eq!(
            p.steps.iter().map(|s| s.rule).collect::<Vec<_>>(),
            ["cluster", "nasalization"]
        );
        assert_eq!(
            (p.steps[0].from.as_str(), p.steps[0].to.as_str()),
            ("읽는", "익는")
        );
        assert_eq!(p.stages, ["익는", "잉는"]);
        assert!(pron("나무").steps.is_empty());
    }

    /// Done-criterion: ≥ 90% agreement with krdict's `pron` on 초급 words
    /// (content/ko/vocab, CC BY-SA 2.0 KR). The pipeline stores `pron` only when it differs
    /// from the spelling and krdict lacks it for 193 words, so those are subtracted from the
    /// unchanged words (worst case). Mismatches are printed for review.
    #[test]
    fn matches_krdict_pronunciations() {
        const NO_KRDICT_PRON: usize = 193;
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content/ko/vocab");
        let (mut total, mut differing, mut missed_differing, mut miss) = (0, 0, 0, Vec::new());
        for file in ["topik1.json", "topik2.json"] {
            let raw = std::fs::read_to_string(dir.join(file)).unwrap();
            let json: serde_json::Value = serde_json::from_str(&raw).unwrap();
            for w in json["course_words"].as_array().unwrap() {
                let term = w["term"].as_str().unwrap();
                let listed = w["ko"]["pron"].as_str();
                if listed.is_some() && w["ko"]["src"]["pron"] != "krdict" {
                    continue;
                }
                let want = listed.unwrap_or(term);
                let got = pron(term).text;
                total += 1;
                differing += usize::from(listed.is_some());
                if got != want {
                    missed_differing += usize::from(listed.is_some());
                    miss.push(format!("{term}:{got}≠{want}"));
                }
            }
        }
        let (all, hit) = (total - NO_KRDICT_PRON, total - NO_KRDICT_PRON - miss.len());
        println!(
            "krdict {hit}/{all}; spelling differs {}/{differing}: {}",
            differing - missed_differing,
            miss.join(" ")
        );
        assert!(differing >= 300, "{differing}");
        assert!(hit * 10 >= all * 9, "{hit}/{all}");
    }
}
