//! Kana classes, folding, mora tables and romaji ↔ kana (JAPANESE_PLAN.md §2.3, §3.1–3.2).
use std::sync::OnceLock;

pub fn is_hiragana(c: char) -> bool {
    matches!(c, '\u{3041}'..='\u{3096}' | 'ゝ' | 'ゞ')
}

pub fn is_katakana(c: char) -> bool {
    matches!(c, '\u{30A1}'..='\u{30FA}' | 'ヽ' | 'ヾ' | '\u{31F0}'..='\u{31FF}')
}

/// Hiragana, katakana or the long-vowel mark ー.
pub fn is_kana(c: char) -> bool {
    is_hiragana(c) || is_katakana(c) || c == 'ー'
}

pub fn all_kana(s: &str) -> bool {
    !s.is_empty() && s.chars().all(is_kana)
}

/// Katakana → hiragana (ヴ → ゔ); other characters unchanged. Readings compare in this form.
pub fn to_hiragana(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\u{30A1}'..='\u{30F6}' => char::from_u32(c as u32 - 0x60).unwrap_or(c),
            c => c,
        })
        .collect()
}

/// Hiragana → katakana; other characters unchanged.
pub fn to_katakana(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\u{3041}'..='\u{3096}' => char::from_u32(c as u32 + 0x60).unwrap_or(c),
            c => c,
        })
        .collect()
}

const A_ROW: &str = "ぁあかがさざただなはばぱまゃやらゎわ";
const I_ROW: &str = "ぃいきぎしじちぢにひびぴみり";
const U_ROW: &str = "ぅうくぐすずつづぬふぶぷむゅゆるゔ";
const E_ROW: &str = "ぇえけげせぜてでねへべぺめれ";
const O_ROW: &str = "ぉおこごそぞとどのほぼぽもょよろを";

/// Vowel kana (あいうえお) that a hiragana ends in; None for ん, っ and non-kana.
pub fn vowel_kana(c: char) -> Option<char> {
    [
        (A_ROW, 'あ'),
        (I_ROW, 'い'),
        (U_ROW, 'う'),
        (E_ROW, 'え'),
        (O_ROW, 'お'),
    ]
    .into_iter()
    .find(|(row, _)| row.contains(c))
    .map(|(_, v)| v)
}

/// Replaces ー by the vowel of the kana before it (hiragana input), for comparing loanword readings.
pub fn expand_choon(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if c == 'ー'
            && let Some(v) = out.chars().last().and_then(vowel_kana)
        {
            out.push(v);
            continue;
        }
        out.push(c);
    }
    out
}

const HALF: &str = "ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ";
const FULL: &str = "ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン";
const VOICED_SRC: &str = "かきくけこさしすせそたちつてとはひふへほう";
const VOICED_DST: &str = "がぎぐげござじずぜぞだぢづでどばびぶべぼゔ";
const SEMI_SRC: &str = "はひふへほ";
const SEMI_DST: &str = "ぱぴぷぺぽ";

/// Half-width katakana → full-width; ﾞ ﾟ become combining marks for `compose_voicing`.
pub fn halfwidth_to_full(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'ﾞ' => '\u{3099}',
            'ﾟ' => '\u{309A}',
            '､' => '、',
            '｡' => '。',
            '｢' => '「',
            '｣' => '」',
            '･' => '・',
            c => HALF
                .chars()
                .position(|h| h == c)
                .and_then(|i| FULL.chars().nth(i))
                .unwrap_or(c),
        })
        .collect()
}

fn mark(base: char, src: &str, dst: &str) -> Option<char> {
    let h = to_hiragana(&base.to_string()).chars().next()?;
    let out = dst.chars().nth(src.chars().position(|c| c == h)?)?;
    if is_katakana(base) {
        to_katakana(&out.to_string()).chars().next()
    } else {
        Some(out)
    }
}

/// Joins a base kana with a following dakuten/handakuten written as a combining mark (NFD text,
/// U+3099/309A), a spacing mark (゛゜) or half-width ﾞ ﾟ: か+゙ → が, ハ+゚ → パ.
pub fn compose_voicing(s: &str) -> String {
    let mut out: Vec<char> = Vec::new();
    for c in s.chars() {
        let joined = match (c, out.last()) {
            ('\u{3099}' | '\u{309B}' | 'ﾞ', Some(&b)) => mark(b, VOICED_SRC, VOICED_DST),
            ('\u{309A}' | '\u{309C}' | 'ﾟ', Some(&b)) => mark(b, SEMI_SRC, SEMI_DST),
            _ => None,
        };
        match (joined, out.last_mut()) {
            (Some(j), Some(last)) => *last = j,
            _ => out.push(c),
        }
    }
    out.into_iter().collect()
}

/// Voiced and semi-voiced kana → plain hiragana (が → か, ぱ → は, ゔ → う).
pub fn fold_voicing(s: &str) -> String {
    to_hiragana(s)
        .chars()
        .map(|h| {
            [(VOICED_DST, VOICED_SRC), (SEMI_DST, SEMI_SRC)]
                .iter()
                .find_map(|(dst, src)| {
                    dst.chars()
                        .position(|d| d == h)
                        .and_then(|i| src.chars().nth(i))
                })
                .unwrap_or(h)
        })
        .collect()
}

// (hiragana, modified Hepburn). ぢ/づ/を take the pronunciation of じ/ず/お.
pub const BASIC: &[(&str, &str)] = &[
    ("あ", "a"),
    ("い", "i"),
    ("う", "u"),
    ("え", "e"),
    ("お", "o"),
    ("か", "ka"),
    ("き", "ki"),
    ("く", "ku"),
    ("け", "ke"),
    ("こ", "ko"),
    ("さ", "sa"),
    ("し", "shi"),
    ("す", "su"),
    ("せ", "se"),
    ("そ", "so"),
    ("た", "ta"),
    ("ち", "chi"),
    ("つ", "tsu"),
    ("て", "te"),
    ("と", "to"),
    ("な", "na"),
    ("に", "ni"),
    ("ぬ", "nu"),
    ("ね", "ne"),
    ("の", "no"),
    ("は", "ha"),
    ("ひ", "hi"),
    ("ふ", "fu"),
    ("へ", "he"),
    ("ほ", "ho"),
    ("ま", "ma"),
    ("み", "mi"),
    ("む", "mu"),
    ("め", "me"),
    ("も", "mo"),
    ("や", "ya"),
    ("ゆ", "yu"),
    ("よ", "yo"),
    ("ら", "ra"),
    ("り", "ri"),
    ("る", "ru"),
    ("れ", "re"),
    ("ろ", "ro"),
    ("わ", "wa"),
    ("を", "o"),
    ("ん", "n"),
];
pub const DAKUTEN: &[(&str, &str)] = &[
    ("が", "ga"),
    ("ぎ", "gi"),
    ("ぐ", "gu"),
    ("げ", "ge"),
    ("ご", "go"),
    ("ざ", "za"),
    ("じ", "ji"),
    ("ず", "zu"),
    ("ぜ", "ze"),
    ("ぞ", "zo"),
    ("だ", "da"),
    ("ぢ", "ji"),
    ("づ", "zu"),
    ("で", "de"),
    ("ど", "do"),
    ("ば", "ba"),
    ("び", "bi"),
    ("ぶ", "bu"),
    ("べ", "be"),
    ("ぼ", "bo"),
    ("ぱ", "pa"),
    ("ぴ", "pi"),
    ("ぷ", "pu"),
    ("ぺ", "pe"),
    ("ぽ", "po"),
];
pub const YOON: &[(&str, &str)] = &[
    ("きゃ", "kya"),
    ("きゅ", "kyu"),
    ("きょ", "kyo"),
    ("しゃ", "sha"),
    ("しゅ", "shu"),
    ("しょ", "sho"),
    ("ちゃ", "cha"),
    ("ちゅ", "chu"),
    ("ちょ", "cho"),
    ("にゃ", "nya"),
    ("にゅ", "nyu"),
    ("にょ", "nyo"),
    ("ひゃ", "hya"),
    ("ひゅ", "hyu"),
    ("ひょ", "hyo"),
    ("みゃ", "mya"),
    ("みゅ", "myu"),
    ("みょ", "myo"),
    ("りゃ", "rya"),
    ("りゅ", "ryu"),
    ("りょ", "ryo"),
    ("ぎゃ", "gya"),
    ("ぎゅ", "gyu"),
    ("ぎょ", "gyo"),
    ("じゃ", "ja"),
    ("じゅ", "ju"),
    ("じょ", "jo"),
    ("ぢゃ", "ja"),
    ("ぢゅ", "ju"),
    ("ぢょ", "jo"),
    ("びゃ", "bya"),
    ("びゅ", "byu"),
    ("びょ", "byo"),
    ("ぴゃ", "pya"),
    ("ぴゅ", "pyu"),
    ("ぴょ", "pyo"),
];
/// Mostly katakana-only loanword sounds (ティ, ファ, ヴ); stored as hiragana like the rest.
pub const EXT: &[(&str, &str)] = &[
    ("てぃ", "thi"),
    ("でぃ", "dhi"),
    ("とぅ", "twu"),
    ("どぅ", "dwu"),
    ("ふぁ", "fa"),
    ("ふぃ", "fi"),
    ("ふぇ", "fe"),
    ("ふぉ", "fo"),
    ("ふゅ", "fyu"),
    ("うぃ", "wi"),
    ("うぇ", "we"),
    ("うぉ", "who"),
    ("ゔ", "vu"),
    ("ゔぁ", "va"),
    ("ゔぃ", "vi"),
    ("ゔぇ", "ve"),
    ("ゔぉ", "vo"),
    ("しぇ", "she"),
    ("じぇ", "je"),
    ("ちぇ", "che"),
    ("つぁ", "tsa"),
];

fn morae() -> impl Iterator<Item = &'static (&'static str, &'static str)> {
    BASIC.iter().chain(DAKUTEN).chain(YOON).chain(EXT)
}

/// Romaji spellings accepted on input besides Hepburn: kunrei, wāpuro and IME small-kana keys.
const ALIASES: &[(&str, &str)] = &[
    ("wo", "を"),
    ("si", "し"),
    ("ti", "ち"),
    ("tu", "つ"),
    ("hu", "ふ"),
    ("zi", "じ"),
    ("sya", "しゃ"),
    ("syu", "しゅ"),
    ("syo", "しょ"),
    ("tya", "ちゃ"),
    ("tyu", "ちゅ"),
    ("tyo", "ちょ"),
    ("cya", "ちゃ"),
    ("cyu", "ちゅ"),
    ("cyo", "ちょ"),
    ("zya", "じゃ"),
    ("zyu", "じゅ"),
    ("zyo", "じょ"),
    ("jya", "じゃ"),
    ("jyu", "じゅ"),
    ("jyo", "じょ"),
    ("di", "ぢ"),
    ("du", "づ"),
    ("dya", "ぢゃ"),
    ("dyu", "ぢゅ"),
    ("dyo", "ぢょ"),
    ("xtu", "っ"),
    ("ltu", "っ"),
    ("xtsu", "っ"),
    ("ltsu", "っ"),
];

fn romaji_table() -> &'static Vec<(String, String)> {
    static T: OnceLock<Vec<(String, String)>> = OnceLock::new();
    T.get_or_init(|| {
        let mut t: Vec<(String, String)> = morae()
            .filter(|(h, _)| !h.starts_with('ぢ') && *h != "づ" && *h != "を" && *h != "ん")
            .map(|(h, r)| (r.to_string(), h.to_string()))
            .collect();
        t.extend(ALIASES.iter().map(|(r, h)| (r.to_string(), h.to_string())));
        for p in ["x", "l"] {
            for (r, h) in [
                ("a", "ぁ"),
                ("i", "ぃ"),
                ("u", "ぅ"),
                ("e", "ぇ"),
                ("o", "ぉ"),
                ("ya", "ゃ"),
                ("yu", "ゅ"),
                ("yo", "ょ"),
                ("wa", "ゎ"),
            ] {
                t.push((format!("{p}{r}"), h.to_string()));
            }
        }
        t.sort_by_key(|(r, _)| std::cmp::Reverse(r.len()));
        t
    })
}

fn is_vowel(c: char) -> bool {
    matches!(c, 'a' | 'i' | 'u' | 'e' | 'o')
}

fn parse_romaji(s: &str) -> String {
    let ch: Vec<char> = s.chars().collect();
    let (mut i, mut out) = (0, String::new());
    while i < ch.len() {
        let c = ch[i];
        let next = ch.get(i + 1).copied();
        let before_vowel = |at: usize| ch.get(at).is_some_and(|&n| is_vowel(n) || n == 'y');
        if c == '-' {
            out.push('ー');
        } else if c == '\'' {
            // only separates ん from a following vowel
        } else if c == 'n' && next == Some('\'') {
            out.push('ん');
            i += 1;
        } else if c == 'n' && next == Some('n') {
            // "nna" is ん+な; "nn" before a consonant or at the end is a single ん.
            out.push('ん');
            if !before_vowel(i + 2) {
                i += 1;
            }
        } else if c == 'n' && !before_vowel(i + 1) {
            out.push('ん');
        } else if (c.is_ascii_lowercase() && !is_vowel(c) && c != 'n' && next == Some(c))
            || (c == 't' && next == Some('c') && ch.get(i + 2) == Some(&'h'))
        {
            out.push('っ');
        } else {
            let rest: String = ch[i..].iter().collect();
            match romaji_table()
                .iter()
                .find(|(r, _)| rest.starts_with(r.as_str()))
            {
                Some((r, h)) => {
                    out.push_str(h);
                    i += r.chars().count() - 1;
                }
                None => out.push(c),
            }
        }
        i += 1;
    }
    out
}

/// Spellings of a macron/circumflex vowel; ō and ē are ambiguous (おう/おお, えい/ええ).
fn macron_variants(s: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        let c = match (c, it.peek()) {
            (b, Some('\u{304}' | '\u{302}')) if is_vowel(b) => {
                it.next();
                match b {
                    'a' => 'ā',
                    'i' => 'ī',
                    'u' => 'ū',
                    'e' => 'ē',
                    _ => 'ō',
                }
            }
            (c, _) => c,
        };
        let opts: &[&str] = match c {
            'ā' | 'â' => &["aa"],
            'ī' | 'î' => &["ii"],
            'ū' | 'û' => &["uu"],
            'ē' | 'ê' => &["ee", "ei"],
            'ō' | 'ô' => &["oo", "ou"],
            _ => &[],
        };
        if opts.is_empty() {
            out.iter_mut().for_each(|o| o.push(c));
        } else if out.len() < 16 {
            out = out
                .iter()
                .flat_map(|o| opts.iter().map(move |v| format!("{o}{v}")))
                .collect();
        } else {
            out.iter_mut().for_each(|o| o.push_str(opts[0]));
        }
    }
    out
}

/// Every hiragana reading of a romaji string (Hepburn, kunrei, wāpuro; a macron gives both
/// おう and おお). Characters that are not romaji pass through, so callers check `all_kana`.
pub fn romaji_to_kana_all(s: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for v in macron_variants(&s.to_lowercase()) {
        let k = parse_romaji(&v);
        if !out.contains(&k) {
            out.push(k);
        }
    }
    out
}

/// First reading of `romaji_to_kana_all` (a macron reads as a doubled vowel).
#[allow(dead_code)] // used by the lookup wave and tests
pub fn romaji_to_kana(s: &str) -> String {
    romaji_to_kana_all(s).into_iter().next().unwrap_or_default()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)] // Kunrei is exercised by tests; the UI picks Hepburn/wāpuro
pub enum Style {
    Hepburn,
    Kunrei,
    Wapuro,
}

fn style_mora(kana: &str, hep: &str, style: Style) -> String {
    match (style, kana) {
        (Style::Hepburn, _) => hep.into(),
        (Style::Wapuro, "を") => "wo".into(),
        (Style::Wapuro, "ぢ") => "di".into(),
        (Style::Wapuro, "づ") => "du".into(),
        (Style::Wapuro, "ぢゃ") => "dya".into(),
        (Style::Wapuro, "ぢゅ") => "dyu".into(),
        (Style::Wapuro, "ぢょ") => "dyo".into(),
        (Style::Wapuro, _) => hep.into(),
        (Style::Kunrei, "ぢ") => "zi".into(),
        (Style::Kunrei, "づ") => "zu".into(),
        (Style::Kunrei, "ぢゃ" | "ぢゅ" | "ぢょ") => format!("zy{}", &hep[1..]),
        (Style::Kunrei, _) => match hep {
            "shi" => "si".into(),
            "chi" => "ti".into(),
            "tsu" => "tu".into(),
            "fu" => "hu".into(),
            "ji" => "zi".into(),
            h if h.len() == 3 && (h.starts_with("sh") || h.starts_with("ch")) => {
                format!("{}y{}", if h.starts_with('s') { "s" } else { "t" }, &h[2..])
            }
            h if h.len() == 2 && h.starts_with('j') => format!("zy{}", &h[1..]),
            h => h.into(),
        },
    }
}

/// Kana (either script) → romaji. ー repeats the previous vowel, っ doubles the next consonant,
/// ん before a vowel or y is written n' (nn in wāpuro).
pub fn to_romaji(kana: &str, style: Style) -> String {
    let h: Vec<char> = to_hiragana(kana).chars().collect();
    // (is a mora, text)
    let mut parts: Vec<(bool, String)> = Vec::new();
    let mut i = 0;
    while i < h.len() {
        let pair: String = h[i..h.len().min(i + 2)].iter().collect();
        let one = h[i].to_string();
        let hit = morae()
            .find(|(k, _)| pair.chars().count() == 2 && *k == pair)
            .map(|m| (m, 2))
            .or_else(|| morae().find(|(k, _)| *k == one).map(|m| (m, 1)));
        match hit {
            Some(((k, r), n)) => {
                parts.push((true, style_mora(k, r, style)));
                i += n;
            }
            None => {
                parts.push((false, one));
                i += 1;
            }
        }
    }
    let mut out = String::new();
    let mut sokuon = false;
    for (idx, (mora, t)) in parts.iter().enumerate() {
        match (mora, t.as_str()) {
            (false, "っ") => sokuon = true,
            (false, "ー") => match out.chars().last() {
                Some(v) if is_vowel(v) => out.push(v),
                _ => out.push('-'),
            },
            (true, "n") => {
                out.push('n');
                let sep = parts
                    .get(idx + 1)
                    .is_some_and(|(m, nx)| *m && nx.starts_with(|c: char| is_vowel(c) || c == 'y'));
                if sep {
                    out.push(if style == Style::Wapuro { 'n' } else { '\'' });
                }
            }
            (_, t) => {
                if sokuon {
                    out.extend(if t.starts_with("ch") {
                        Some('t')
                    } else {
                        t.chars().next()
                    });
                    sokuon = false;
                }
                out.push_str(t);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kana_classes_and_folding() {
        assert!(all_kana("コーヒー") && all_kana("たべる"));
        assert!(!all_kana("食べる") && !all_kana(""));
        assert_eq!(to_hiragana("コーヒー"), "こーひー");
        assert!(is_katakana('ヴ') && !is_hiragana('ヴ'));
    }

    #[test]
    fn romaji_all_styles_to_kana() {
        for (r, k) in [
            ("shinbun", "しんぶん"),
            ("sinbun", "しんぶん"),
            ("tsukue", "つくえ"),
            ("tukue", "つくえ"),
            ("fuji", "ふじ"),
            ("huzi", "ふじ"),
            ("konnichiha", "こんにちは"),
            ("konnichiwa", "こんにちわ"),
            ("kan'i", "かんい"),
            ("kanni", "かんに"),
            ("nn", "ん"),
            ("gakkou", "がっこう"),
            ("matcha", "まっちゃ"),
            ("kyou", "きょう"),
            ("zyosei", "じょせい"),
            ("hanadi", "はなぢ"),
            ("kodu", "こづ"),
            ("kōhī", "こおひい"),
            ("ryokō", "りょこお"),
            ("xtu", "っ"),
            ("ltsu", "っ"),
            ("chi-zu", "ちーず"),
            ("wo", "を"),
        ] {
            assert_eq!(romaji_to_kana(r), k, "{r}");
        }
        assert_eq!(
            romaji_to_kana_all("tōkyō"),
            ["とおきょお", "とおきょう", "とうきょお", "とうきょう"]
        );
        assert_eq!(romaji_to_kana("to\u{304}kyo\u{304}"), "とおきょお");
    }

    #[test]
    fn kana_to_romaji_by_style() {
        let r = to_romaji;
        assert_eq!(r("しんぶん", Style::Hepburn), "shinbun");
        assert_eq!(r("しんぶん", Style::Kunrei), "sinbun");
        assert_eq!(r("ちぢむ", Style::Hepburn), "chijimu");
        assert_eq!(r("ちぢむ", Style::Wapuro), "chidimu");
        assert_eq!(r("つづく", Style::Kunrei), "tuzuku");
        assert_eq!(r("きって", Style::Hepburn), "kitte");
        assert_eq!(r("まっちゃ", Style::Hepburn), "matcha");
        assert_eq!(r("まっちゃ", Style::Kunrei), "mattya");
        assert_eq!(r("こんにちは", Style::Hepburn), "konnichiha");
        assert_eq!(r("きんえん", Style::Hepburn), "kin'en");
        assert_eq!(r("きんえん", Style::Wapuro), "kinnen");
        assert_eq!(r("コーヒー", Style::Hepburn), "koohii");
        assert_eq!(r("ティー", Style::Hepburn), "thii");
        assert_eq!(r("じゃがいも", Style::Kunrei), "zyagaimo");
        assert_eq!(r("をんな", Style::Wapuro), "wonna");
    }

    #[test]
    fn script_and_voicing_helpers() {
        assert_eq!(to_katakana("ひらがな"), "ヒラガナ");
        assert_eq!(expand_choon("こーひー"), "こおひい");
        assert_eq!(compose_voicing(&halfwidth_to_full("ｶﾞｷﾞﾊﾟｳﾞﾝ")), "ガギパヴン");
        assert_eq!(compose_voicing("か\u{3099}は゜う゛"), "がぱゔ");
        assert_eq!(fold_voicing("ガゔぱぢ"), "かうはち");
        assert_eq!(HALF.chars().count(), FULL.chars().count());
        assert_eq!((BASIC.len(), DAKUTEN.len(), YOON.len()), (46, 25, 36));
    }
}

#[cfg(test)]
mod fixture_tests {
    use super::*;

    /// Shared with ja.js (romaji preview while typing): both sides must pass the same vectors.
    #[test]
    fn matches_shared_romaji_fixture() {
        let v: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/ja-romaji.json")).unwrap();
        for c in v["to_kana"].as_array().unwrap() {
            let want: Vec<&str> = c[1]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| x.as_str().unwrap())
                .collect();
            assert_eq!(romaji_to_kana_all(c[0].as_str().unwrap()), want, "{}", c[0]);
        }
        for c in v["from_kana"].as_array().unwrap() {
            for (name, style) in [
                ("hepburn", Style::Hepburn),
                ("kunrei", Style::Kunrei),
                ("wapuro", Style::Wapuro),
            ] {
                assert_eq!(
                    to_romaji(c[0].as_str().unwrap(), style),
                    c[1][name].as_str().unwrap(),
                    "{} {name}",
                    c[0]
                );
            }
        }
    }
}
