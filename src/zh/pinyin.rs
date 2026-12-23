//! Pinyin helpers: tone mark ↔ number conversion, syllable splitting and per-syllable grading.
//! Internally ü is written `v` (lv, nv, lve, nve); after j/q/x/y it is plain `u` as in spelling.
// Public API is consumed by later phases (roadmap, scoring, speech); not every item is used yet.
#![allow(dead_code)]
use std::collections::HashSet;
use std::sync::OnceLock;

/// Base letter of a tone-marked pinyin vowel (ü folds to u so "lu" finds lǜ).
pub fn fold_char(c: char) -> Option<char> {
    Some(match c {
        'ā' | 'á' | 'ǎ' | 'à' => 'a',
        'ē' | 'é' | 'ě' | 'è' => 'e',
        'ī' | 'í' | 'ǐ' | 'ì' => 'i',
        'ō' | 'ó' | 'ǒ' | 'ò' => 'o',
        'ū' | 'ú' | 'ǔ' | 'ù' | 'ü' | 'ǖ' | 'ǘ' | 'ǚ' | 'ǜ' => 'u',
        'ń' | 'ň' | 'ǹ' => 'n',
        'ḿ' => 'm',
        _ => return None,
    })
}

/// Lowercase pinyin without tone marks, so searches can ignore tones.
pub fn fold(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
        .map(|c| fold_char(c).unwrap_or(c))
        .collect()
}

const SYLLABLES: &str = "a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu \
ca cai can cang cao ce cei cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo \
da dai dan dang dao de dei den deng di dia dian diao die ding diu dong dou du duan dui dun duo e ei en eng er \
fa fan fang fei fen feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo \
ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun \
ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun kuo \
la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lun luo lv lve \
ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu \
na nai nan nang nao ne nei nen neng ni nian niang niao nie nin ning niu nong nou nu nuan nun nuo nv nve o ou \
pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun \
ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo \
sa sai san sang sao se sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo \
ta tai tan tang tao te teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wu \
xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun \
za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo";

fn table() -> &'static HashSet<&'static str> {
    static T: OnceLock<HashSet<&'static str>> = OnceLock::new();
    T.get_or_init(|| SYLLABLES.split_whitespace().collect())
}

/// One pinyin syllable. `tone` 1–4, 0 = neutral; `marked` is false when the input carried no
/// tone mark or digit at all (so a missing tone is told apart from an explicit neutral tone).
/// The erhua suffix is its own syllable with base `r`, matching the character 儿.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Syllable {
    pub base: String,
    pub tone: u8,
    pub marked: bool,
}

const MARKS: [(char, &str); 6] = [
    ('a', "āáǎà"),
    ('e', "ēéěè"),
    ('i', "īíǐì"),
    ('o', "ōóǒò"),
    ('u', "ūúǔù"),
    ('v', "ǖǘǚǜ"),
];

fn mark_char(c: char) -> Option<(char, u8)> {
    MARKS
        .iter()
        .find_map(|&(b, row)| row.chars().position(|x| x == c).map(|p| (b, p as u8 + 1)))
}

fn marked(c: char, tone: u8) -> char {
    MARKS
        .iter()
        .find(|(b, _)| *b == c)
        .and_then(|(_, row)| row.chars().nth(usize::from(tone).wrapping_sub(1)))
        .unwrap_or(c)
}

enum Tok {
    Letter(char, u8),
    Digit(u8),
    Sep,
}

/// Accepts tone marks (precomposed or NFD), digits 0–5, v / u: / ü; other punctuation separates.
fn tokenize(s: &str) -> Option<Vec<Tok>> {
    let mut out: Vec<Tok> = Vec::new();
    for c in s.chars() {
        match c {
            '\u{0300}' | '\u{0301}' | '\u{0304}' | '\u{030C}' => {
                let t = match c {
                    '\u{0304}' => 1,
                    '\u{0301}' => 2,
                    '\u{030C}' => 3,
                    _ => 4,
                };
                match out.last_mut() {
                    Some(Tok::Letter(_, m)) if *m == 0 => *m = t,
                    _ => return None,
                }
            }
            '\u{0308}' => match out.last_mut() {
                Some(Tok::Letter(l, _)) if *l == 'u' => *l = 'v',
                _ => return None,
            },
            ':' | '：' => match out.last_mut() {
                Some(Tok::Letter(l, _)) if *l == 'u' => *l = 'v',
                _ => out.push(Tok::Sep),
            },
            '0'..='5' => out.push(Tok::Digit(if c == '5' { 0 } else { c as u8 - b'0' })),
            '6'..='9' => return None,
            c => {
                let lc = c.to_lowercase().next().unwrap_or(c);
                if lc == 'ü' || lc == 'v' {
                    out.push(Tok::Letter('v', 0));
                } else if lc.is_ascii_lowercase() {
                    out.push(Tok::Letter(lc, 0));
                } else if let Some((b, t)) = mark_char(lc) {
                    out.push(Tok::Letter(b, t));
                } else if lc.is_alphabetic() {
                    return None;
                } else {
                    out.push(Tok::Sep);
                }
            }
        }
    }
    Some(out)
}

/// Splits a run of letters into syllable lengths: fewest syllables, longer first on ties.
/// A trailing lone `r` is the erhua suffix when a syllable precedes it (in the run or before).
fn segment(w: &[char], after_syllable: bool) -> Option<Vec<usize>> {
    let n = w.len();
    let valid = |i: usize, len: usize| {
        let s: String = w[i..i + len].iter().collect();
        table().contains(s.as_str())
            || (len == 1 && w[i] == 'r' && i + 1 == n && (i > 0 || after_syllable))
    };
    let mut best: Vec<Option<(usize, usize)>> = vec![None; n + 1];
    best[n] = Some((0, 0));
    for i in (0..n).rev() {
        for len in (1..=6.min(n - i)).rev() {
            if let Some((cnt, _)) = best[i + len]
                && valid(i, len)
                && best[i].is_none_or(|(c, _)| cnt + 1 < c)
            {
                best[i] = Some((cnt + 1, len));
            }
        }
    }
    let mut lens = Vec::new();
    let mut i = 0;
    while i < n {
        let (_, len) = best[i]?;
        lens.push(len);
        i += len;
    }
    Some(lens)
}

type Chunk = (Vec<(char, u8)>, Option<u8>);

/// `guide` (the reference's syllable bases) pins boundaries such as xi'an vs xian when the
/// answer is spelled with the same letters.
fn parse(s: &str, guide: Option<&[String]>) -> Option<Vec<Syllable>> {
    // chunks: letters (with their marks) closed by a separator or a tone digit
    let mut chunks: Vec<Chunk> = Vec::new();
    let mut cur: Vec<(char, u8)> = Vec::new();
    for t in tokenize(s)? {
        match t {
            Tok::Letter(c, m) => cur.push((c, m)),
            Tok::Digit(d) => {
                if cur.is_empty() {
                    return None;
                }
                chunks.push((std::mem::take(&mut cur), Some(d)));
            }
            Tok::Sep => {
                if !cur.is_empty() {
                    chunks.push((std::mem::take(&mut cur), None));
                }
            }
        }
    }
    if !cur.is_empty() {
        chunks.push((cur, None));
    }
    if chunks.is_empty() {
        return None;
    }
    // j/q/x/y + ü is spelled u
    for (letters, _) in &mut chunks {
        for i in 1..letters.len() {
            if letters[i].0 == 'v' && "jqxy".contains(letters[i - 1].0) {
                letters[i].0 = 'u';
            }
        }
    }
    let flat: String = chunks
        .iter()
        .flat_map(|(l, _)| l.iter().map(|x| x.0))
        .collect();
    let mut cuts = HashSet::new();
    if let Some(g) = guide
        && g.concat() == flat
    {
        let mut acc = 0;
        for b in g {
            acc += b.chars().count();
            cuts.insert(acc);
        }
    }
    let mut out: Vec<Syllable> = Vec::new();
    let mut offset = 0;
    for (letters, digit) in chunks {
        let chars: Vec<char> = letters.iter().map(|x| x.0).collect();
        let lens = if cuts.is_empty() {
            segment(&chars, !out.is_empty())?
        } else {
            let (mut v, mut start) = (Vec::new(), 0);
            for k in 1..=chars.len() {
                if k == chars.len() || cuts.contains(&(offset + k)) {
                    let p: String = chars[start..k].iter().collect();
                    if !table().contains(p.as_str()) && p != "r" {
                        return None;
                    }
                    v.push(k - start);
                    start = k;
                }
            }
            v
        };
        let first = out.len();
        let mut pos = 0;
        for len in lens {
            let base: String = chars[pos..pos + len].iter().collect();
            let mut marks: Vec<u8> = letters[pos..pos + len]
                .iter()
                .map(|x| x.1)
                .filter(|&m| m != 0)
                .collect();
            marks.dedup();
            if marks.len() > 1 {
                return None;
            }
            let mark = marks.first().copied();
            out.push(Syllable {
                tone: mark.unwrap_or(0),
                marked: mark.is_some() || base == "r",
                base,
            });
            pos += len;
        }
        offset += chars.len();
        if let Some(d) = digit {
            // the digit closes the chunk; a trailing erhua r hands it to the syllable before
            let mut idx = out.len() - 1;
            if out[idx].base == "r" && idx > first && !out[idx - 1].marked {
                idx -= 1;
            }
            if out[idx].base != "r" && out[idx].marked && out[idx].tone != d {
                return None;
            }
            out[idx].tone = d;
            out[idx].marked = true;
        }
    }
    Some(out)
}

/// Syllables of `s` (marks, digits, ü/v/u:, ' and - accepted), or None if it is not pinyin.
pub fn split_syllables(s: &str) -> Option<Vec<Syllable>> {
    parse(s, None)
}

/// Number of syllables, counting the erhua r as one (like the character 儿).
pub fn syllable_count(s: &str) -> Option<usize> {
    split_syllables(s).map(|v| v.len())
}

fn join(syls: &[Syllable], render: impl Fn(&Syllable) -> String) -> String {
    let mut out = String::new();
    for s in syls {
        if !out.is_empty() && s.base != "r" {
            out.push(' ');
        }
        out.push_str(&render(s));
    }
    out
}

/// Canonical tone-number form: "nǐhǎo" → "ni3 hao3" (ü kept, neutral = 5, unmarked = no digit).
pub fn normalize_pinyin(s: &str) -> Option<String> {
    let v = split_syllables(s)?;
    Some(join(&v, |s| {
        let mut t = s.base.replace('v', "ü");
        if s.marked && s.base != "r" {
            t.push(char::from(b'0' + if s.tone == 0 { 5 } else { s.tone }));
        }
        t
    }))
}

/// Tone-mark form: "ni3hao3" → "nǐ hǎo".
pub fn to_marks(s: &str) -> Option<String> {
    let v = split_syllables(s)?;
    Some(join(&v, |s| {
        let mut cs: Vec<char> = s.base.chars().collect();
        if (1..=4).contains(&s.tone) {
            let at = cs
                .iter()
                .position(|&c| c == 'a' || c == 'e')
                .or_else(|| {
                    s.base
                        .contains("ou")
                        .then(|| cs.iter().position(|&c| c == 'o'))
                        .flatten()
                })
                .or_else(|| cs.iter().rposition(|c| "iouv".contains(*c)));
            if let Some(i) = at {
                cs[i] = marked(cs[i], s.tone);
            }
        }
        cs.iter().map(|&c| if c == 'v' { 'ü' } else { c }).collect()
    }))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PinyinGrade {
    Correct,
    /// Same syllables, wrong tones at `positions` (syllable indexes); `missing` when the answer
    /// carried no tone marks or digits at all.
    ToneOnly {
        positions: Vec<usize>,
        missing: bool,
    },
    Wrong,
}

fn tone_ok(r: &[Syllable], got: &[Syllable], i: usize, hanzi: Option<&[char]>) -> bool {
    let g = got[i].tone;
    if g == r[i].tone {
        return true;
    }
    let next = r.get(i + 1).filter(|s| s.base != "r").map(|s| s.tone);
    let is = |base: &str, ch: char| {
        r[i].base == base && hanzi.is_none_or(|h| h.len() != r.len() || h[i] == ch)
    };
    let alt: &[u8] = match (r[i].tone, next) {
        // References never write 3-3 sandhi (CHINESE_PLAN.md §2.3), so a 2-3 reference is a real
        // second tone (没有 méiyǒu) and "mei3 you3" stays a tone error.
        (3, Some(3)) => &[2],
        (4, Some(4)) if is("bu", '不') => &[2],
        (2, Some(4)) if is("bu", '不') => &[4],
        (1, Some(4)) if is("yi", '一') => &[2],
        (1, Some(1..=3)) if is("yi", '一') => &[4],
        (2, Some(4)) if is("yi", '一') => &[1],
        (4, Some(1..=3)) if is("yi", '一') => &[1],
        _ => &[],
    };
    alt.contains(&g)
}

/// Grades an answer syllable by syllable against `reference` (word pinyin in citation tones).
/// Accepts 3-3 sandhi both ways and 一/不 sandhi; pass the Han text to restrict yi/bu sandhi to
/// the real characters 一/不 (without it any yi/bu syllable gets the allowance).
pub fn grade_pinyin(answer: &str, reference: &str, hanzi: Option<&str>) -> PinyinGrade {
    let Some(r) = split_syllables(reference) else {
        return PinyinGrade::Wrong;
    };
    let guide: Vec<String> = r.iter().map(|s| s.base.clone()).collect();
    let Some(a) = parse(answer, Some(&guide)) else {
        return PinyinGrade::Wrong;
    };
    if a.len() != r.len() || a.iter().zip(&r).any(|(x, y)| x.base != y.base) {
        return PinyinGrade::Wrong;
    }
    let hz: Option<Vec<char>> =
        hanzi.map(|h| h.chars().filter(|&c| super::text::is_han(c)).collect());
    let positions: Vec<usize> = (0..r.len())
        .filter(|&i| r[i].base != "r" && !tone_ok(&r, &a, i, hz.as_deref()))
        .collect();
    if positions.is_empty() {
        PinyinGrade::Correct
    } else {
        PinyinGrade::ToneOnly {
            positions,
            missing: a.iter().all(|s| !s.marked),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tones(s: &str) -> Vec<(String, u8)> {
        split_syllables(s)
            .unwrap()
            .into_iter()
            .map(|x| (x.base, x.tone))
            .collect()
    }

    #[test]
    fn fold_strips_tones_and_umlaut() {
        assert_eq!(fold("Àihào lǜsè Nǚ"), "aihao luse nu");
        assert_eq!(fold("ma\u{030C}"), "ma");
    }

    #[test]
    fn syllable_table_is_complete() {
        assert!(table().len() >= 400, "{}", table().len());
    }

    #[test]
    fn splits_marks_digits_and_nfd() {
        let want = vec![("ni".to_string(), 3), ("hao".to_string(), 3)];
        assert_eq!(tones("nǐhǎo"), want);
        assert_eq!(tones("ni3 hao3"), want);
        assert_eq!(tones("ni3hao3"), want);
        assert_eq!(tones("ni\u{030C}ha\u{030C}o"), want);
        assert_eq!(tones("Nǐ-hǎo"), want);
        assert_eq!(syllable_count("Zhōngguó"), Some(2));
    }

    #[test]
    fn umlaut_spellings() {
        for s in ["lǜ", "lv4", "lu:4", "lü4", "lu\u{0308}\u{0300}", "LÜ4"] {
            assert_eq!(tones(s), vec![("lv".to_string(), 4)], "{s}");
        }
        assert_eq!(tones("nǚ"), vec![("nv".to_string(), 3)]);
        assert_eq!(tones("jü2")[0].0, "ju");
        assert_eq!(tones("xuǎn")[0].0, "xuan");
        assert_eq!(tones("lüè"), vec![("lve".to_string(), 4)]);
    }

    #[test]
    fn neutral_and_missing_tones() {
        let v = split_syllables("māma").unwrap();
        assert_eq!((v[1].tone, v[1].marked), (0, false));
        for s in ["ma5", "ma0"] {
            let v = split_syllables(s).unwrap();
            assert_eq!((v[0].tone, v[0].marked), (0, true), "{s}");
        }
        assert_eq!(normalize_pinyin("māma").unwrap(), "ma1 ma");
        assert_eq!(normalize_pinyin("ma5").unwrap(), "ma5");
    }

    #[test]
    fn erhua_is_its_own_syllable() {
        assert_eq!(syllable_count("yìdiǎnr"), Some(3));
        assert_eq!(
            tones("huār"),
            vec![("hua".to_string(), 1), ("r".to_string(), 0)]
        );
        assert_eq!(normalize_pinyin("hua1r").unwrap(), "hua1r");
        assert_eq!(tones("er2"), vec![("er".to_string(), 2)]);
        assert_eq!(tones("érzi").len(), 2);
        assert_eq!(syllable_count("r"), None);
    }

    #[test]
    fn apostrophe_and_ambiguity() {
        assert_eq!(syllable_count("xī'ān"), Some(2));
        assert_eq!(syllable_count("xian"), Some(1));
        assert_eq!(syllable_count("tiān'ānmén"), Some(3));
        assert_eq!(grade_pinyin("xi1an1", "xī'ān", None), PinyinGrade::Correct);
        assert_eq!(grade_pinyin("xī'ān", "xī'ān", None), PinyinGrade::Correct);
    }

    #[test]
    fn rejects_non_pinyin() {
        for s in ["", "abc", "ni7", "3ni", "你好", "bāx", "hǎò"] {
            assert!(split_syllables(s).is_none(), "{s}");
        }
        assert!(split_syllables("nǐ3").is_some());
        assert!(split_syllables("nǐ4").is_none());
    }

    #[test]
    fn converts_between_marks_and_numbers() {
        assert_eq!(to_marks("ni3hao3").unwrap(), "nǐ hǎo");
        assert_eq!(to_marks("lv4").unwrap(), "lǜ");
        assert_eq!(
            to_marks("dou1 gou3 liu2 hui4 xue2").unwrap(),
            "dōu gǒu liú huì xué"
        );
        assert_eq!(to_marks("nv3").unwrap(), "nǚ");
        assert_eq!(to_marks("hua1r").unwrap(), "huār");
        assert_eq!(normalize_pinyin("nǐ hǎo").unwrap(), "ni3 hao3");
        assert_eq!(normalize_pinyin("lǜsè").unwrap(), "lü4 se4");
        assert_eq!(normalize_pinyin("Zhōng'guó").unwrap(), "zhong1 guo2");
    }

    #[test]
    fn grading_basic() {
        assert_eq!(
            grade_pinyin("Zhōngguó", "zhong1guo2", None),
            PinyinGrade::Correct
        );
        assert_eq!(
            grade_pinyin("zhong1 guo4", "zhōngguó", None),
            PinyinGrade::ToneOnly {
                positions: vec![1],
                missing: false
            }
        );
        assert_eq!(
            grade_pinyin("zhongguo", "zhōngguó", None),
            PinyinGrade::ToneOnly {
                positions: vec![0, 1],
                missing: true
            }
        );
        assert_eq!(
            grade_pinyin("zhong1 gua2", "zhōngguó", None),
            PinyinGrade::Wrong
        );
        assert_eq!(grade_pinyin("zhong1", "zhōngguó", None), PinyinGrade::Wrong);
        assert_eq!(grade_pinyin("!!", "zhōngguó", None), PinyinGrade::Wrong);
        assert_eq!(grade_pinyin("ma", "ma5", None), PinyinGrade::Correct);
        assert_eq!(grade_pinyin("lü4", "lǜ", None), PinyinGrade::Correct);
        assert_eq!(grade_pinyin("huar1", "huār", None), PinyinGrade::Correct);
    }

    #[test]
    fn grading_sandhi() {
        // 3-3: citation reference accepts both the citation and the spoken form
        assert_eq!(grade_pinyin("ní hǎo", "nǐ hǎo", None), PinyinGrade::Correct);
        assert_eq!(grade_pinyin("nǐ hǎo", "nǐ hǎo", None), PinyinGrade::Correct);
        // a genuine 2-3 word is not a 3-3 sandhi: 没有 typed with a third tone is wrong
        assert_eq!(
            grade_pinyin("mei3 you3", "méiyǒu", Some("没有")),
            PinyinGrade::ToneOnly {
                positions: vec![0],
                missing: false
            }
        );
        assert!(matches!(
            grade_pinyin("ni1 hao3", "nǐ hǎo", None),
            PinyinGrade::ToneOnly { .. }
        ));
        // 不 before 4th tone, 一 before 4th / 1-3 / last
        assert_eq!(
            grade_pinyin("bú shì", "bù shì", Some("不是")),
            PinyinGrade::Correct
        );
        assert_eq!(
            grade_pinyin("bù shì", "bú shì", Some("不是")),
            PinyinGrade::Correct
        );
        assert_eq!(
            grade_pinyin("yí gè", "yī gè", Some("一个")),
            PinyinGrade::Correct
        );
        assert_eq!(
            grade_pinyin("yì tiān", "yī tiān", Some("一天")),
            PinyinGrade::Correct
        );
        assert_eq!(
            grade_pinyin("yī tiān", "yì tiān", Some("一天")),
            PinyinGrade::Correct
        );
        // other characters get no allowance once the Han text is known
        assert!(matches!(
            grade_pinyin("yí yuàn", "yī yuàn", Some("医院")),
            PinyinGrade::ToneOnly { .. }
        ));
        assert_eq!(
            grade_pinyin("yí yuàn", "yī yuàn", None),
            PinyinGrade::Correct
        );
        assert!(matches!(
            grade_pinyin("bú hǎo", "bù hǎo", Some("不好")),
            PinyinGrade::ToneOnly { .. }
        ));
        // sandhi never excuses a wrong base syllable
        assert_eq!(
            grade_pinyin("ní hāo", "nǐ hǎo", None),
            PinyinGrade::ToneOnly {
                positions: vec![1],
                missing: false
            }
        );
    }

    #[test]
    fn lexicon_pinyin_all_segment() {
        let mut checked = 0;
        for raw in [
            include_str!("../../content/zh/vocab/hsk1.json"),
            include_str!("../../content/zh/vocab/hsk2.json"),
            include_str!("../../content/zh/vocab/hsk3.json"),
        ] {
            let v: serde_json::Value = serde_json::from_str(raw).unwrap();
            for w in v["course_words"].as_array().unwrap() {
                let term = w["term"].as_str().unwrap();
                let z = &w["zh"];
                let han = super::super::text::count_han(term);
                let py = z["pinyin"].as_str().unwrap();
                // multi-reading entries (a/b) and placeholders are not one syllable run
                if !py.contains(['/', '…', '(']) && !term.contains(['…', '/', '(', '（']) {
                    assert_eq!(syllable_count(py), Some(han), "{term} {py}");
                    checked += 1;
                }
                for e in z["examples"].as_array().into_iter().flatten() {
                    let (ez, ep) = (e["zh"].as_str().unwrap(), e["pinyin"].as_str().unwrap());
                    assert_eq!(
                        syllable_count(ep),
                        Some(super::super::text::count_han(ez)),
                        "{ez} {ep}"
                    );
                    checked += 1;
                }
            }
        }
        assert!(checked > 1000, "{checked}");
    }
}
