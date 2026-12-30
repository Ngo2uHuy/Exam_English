//! Conjugation and deinflection of dictionary forms (JAPANESE_PLAN.md §3.4).
//! `deinflect` tries every dictionary-form guess and keeps those that `conjugate` reproduces,
//! so the irregular verbs (行く, する, 来る, ある, いい) live in one place.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    /// Ichidan (食べる).
    V1,
    /// Godan (飲む).
    V5,
    /// する and compounds (勉強する).
    Suru,
    /// 来る / くる.
    Kuru,
    AdjI,
    AdjNa,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    Masu,
    MasuNeg,
    MasuPast,
    MasuVolitional,
    Nai,
    NaiPast,
    Te,
    Ta,
    Tara,
    Ba,
    Potential,
    Passive,
    Causative,
    Volitional,
    Imperative,
    Tai,
    /// い-adjective く, な-adjective に.
    Adverb,
}

pub const ALL_FORMS: [Form; 17] = [
    Form::Masu,
    Form::MasuNeg,
    Form::MasuPast,
    Form::MasuVolitional,
    Form::Nai,
    Form::NaiPast,
    Form::Te,
    Form::Ta,
    Form::Tara,
    Form::Ba,
    Form::Potential,
    Form::Passive,
    Form::Causative,
    Form::Volitional,
    Form::Imperative,
    Form::Tai,
    Form::Adverb,
];

impl Form {
    /// Vietnamese rule name, e.g. "thể て" (`rule_vi` of the lookup API reads "thể て của 食べる").
    pub fn label_vi(self) -> &'static str {
        match self {
            Form::Masu => "thể ます",
            Form::MasuNeg => "thể ません",
            Form::MasuPast => "thể ました",
            Form::MasuVolitional => "thể ましょう",
            Form::Nai => "thể ない",
            Form::NaiPast => "thể なかった",
            Form::Te => "thể て",
            Form::Ta => "thể た",
            Form::Tara => "thể たら",
            Form::Ba => "thể ば",
            Form::Potential => "thể khả năng",
            Form::Passive => "thể bị động",
            Form::Causative => "thể sai khiến",
            Form::Volitional => "thể ý chí",
            Form::Imperative => "thể mệnh lệnh",
            Form::Tai => "thể muốn (たい)",
            Form::Adverb => "dạng trạng từ",
        }
    }
}

/// Maps JMdict-style tags (`v1`, `v5`, `vs`, `vk`, `adj-i`, `adj-na`) to a class.
pub fn class_from_pos(pos: &[String]) -> Option<Class> {
    pos.iter().find_map(|p| match p.as_str() {
        "v1" => Some(Class::V1),
        "v5" => Some(Class::V5),
        "vs" => Some(Class::Suru),
        "vk" => Some(Class::Kuru),
        "adj-i" => Some(Class::AdjI),
        "adj-na" => Some(Class::AdjNa),
        _ => None,
    })
}

// ending, a-row, i-row, e-row, o-row, te, ta
const GODAN: [(char, &str, &str, &str, &str, &str, &str); 9] = [
    ('う', "わ", "い", "え", "お", "って", "った"),
    ('く', "か", "き", "け", "こ", "いて", "いた"),
    ('ぐ', "が", "ぎ", "げ", "ご", "いで", "いだ"),
    ('す', "さ", "し", "せ", "そ", "して", "した"),
    ('つ', "た", "ち", "て", "と", "って", "った"),
    ('ぬ', "な", "に", "ね", "の", "んで", "んだ"),
    ('ぶ', "ば", "び", "べ", "ぼ", "んで", "んだ"),
    ('む', "ま", "み", "め", "も", "んで", "んだ"),
    ('る', "ら", "り", "れ", "ろ", "って", "った"),
];

const IKU: [&str; 4] = ["行く", "いく", "ゆく", "逝く"];
const U_TE: [&str; 3] = ["問う", "乞う", "請う"];
/// Honorific godan verbs whose ます stem ends in い (いらっしゃる → いらっしゃいます).
const HONORIFIC: [&str; 5] = ["いらっしゃる", "おっしゃる", "仰る", "くださる", "なさる"];

fn split_last(s: &str) -> Option<(&str, char)> {
    let c = s.chars().last()?;
    Some((&s[..s.len() - c.len_utf8()], c))
}

/// Conjugates a dictionary form; None when `class` does not fit the word or the form is not
/// defined for it (e.g. たい of an adjective).
pub fn conjugate(dict: &str, class: Class, form: Form) -> Option<String> {
    use Form::*;
    match class {
        Class::V1 => {
            let stem = dict.strip_suffix('る')?;
            if stem.is_empty() {
                return None;
            }
            let (suffix, _) = match form {
                Masu => ("ます", 0),
                MasuNeg => ("ません", 0),
                MasuPast => ("ました", 0),
                MasuVolitional => ("ましょう", 0),
                Nai => ("ない", 0),
                NaiPast => ("なかった", 0),
                Te => ("て", 0),
                Ta => ("た", 0),
                Tara => ("たら", 0),
                Ba => ("れば", 0),
                Potential | Passive => ("られる", 0),
                Causative => ("させる", 0),
                Volitional => ("よう", 0),
                Imperative => ("ろ", 0),
                Tai => ("たい", 0),
                Adverb => return None,
            };
            Some(format!("{stem}{suffix}"))
        }
        Class::V5 => {
            let (prefix, end) = split_last(dict)?;
            let g = GODAN.iter().find(|g| g.0 == end)?;
            if prefix.is_empty() {
                return None;
            }
            let honorific = HONORIFIC.iter().any(|h| dict.ends_with(h));
            let i_row = if honorific && end == 'る' {
                "い"
            } else {
                g.2
            };
            let (te, ta) = if IKU.iter().any(|v| dict.ends_with(v)) {
                ("って", "った")
            } else if U_TE.iter().any(|v| dict.ends_with(v)) {
                ("うて", "うた")
            } else {
                (g.5, g.6)
            };
            Some(match form {
                Masu => format!("{prefix}{i_row}ます"),
                MasuNeg => format!("{prefix}{i_row}ません"),
                MasuPast => format!("{prefix}{i_row}ました"),
                MasuVolitional => format!("{prefix}{i_row}ましょう"),
                Nai if matches!(dict, "ある" | "有る" | "在る") => "ない".to_string(),
                NaiPast if matches!(dict, "ある" | "有る" | "在る") => "なかった".to_string(),
                Nai => format!("{prefix}{}ない", g.1),
                NaiPast => format!("{prefix}{}なかった", g.1),
                Te => format!("{prefix}{te}"),
                Ta => format!("{prefix}{ta}"),
                Tara => format!("{prefix}{ta}ら"),
                Ba => format!("{prefix}{}ば", g.3),
                Potential => format!("{prefix}{}る", g.3),
                Passive => format!("{prefix}{}れる", g.1),
                Causative => format!("{prefix}{}せる", g.1),
                Volitional => format!("{prefix}{}う", g.4),
                Imperative => format!("{prefix}{}", g.3),
                Tai => format!("{prefix}{i_row}たい"),
                Adverb => return None,
            })
        }
        Class::Suru => {
            let prefix = dict.strip_suffix("する")?;
            let tail = match form {
                Masu => "します",
                MasuNeg => "しません",
                MasuPast => "しました",
                MasuVolitional => "しましょう",
                Nai => "しない",
                NaiPast => "しなかった",
                Te => "して",
                Ta => "した",
                Tara => "したら",
                Ba => "すれば",
                Potential => "できる",
                Passive => "される",
                Causative => "させる",
                Volitional => "しよう",
                Imperative => "しろ",
                Tai => "したい",
                Adverb => return None,
            };
            Some(format!("{prefix}{tail}"))
        }
        Class::Kuru => {
            let prefix = dict
                .strip_suffix("来る")
                .or_else(|| dict.strip_suffix("くる"))?;
            let kanji = dict.ends_with('来') || dict.ends_with("来る");
            let (ki, ko, ku) = if kanji {
                ("来", "来", "来")
            } else {
                ("き", "こ", "く")
            };
            let tail = match form {
                Masu => format!("{ki}ます"),
                MasuNeg => format!("{ki}ません"),
                MasuPast => format!("{ki}ました"),
                MasuVolitional => format!("{ki}ましょう"),
                Nai => format!("{ko}ない"),
                NaiPast => format!("{ko}なかった"),
                Te => format!("{ki}て"),
                Ta => format!("{ki}た"),
                Tara => format!("{ki}たら"),
                Ba => format!("{ku}れば"),
                Potential | Passive => format!("{ko}られる"),
                Causative => format!("{ko}させる"),
                Volitional => format!("{ko}よう"),
                Imperative => format!("{ko}い"),
                Tai => format!("{ki}たい"),
                Adverb => return None,
            };
            Some(format!("{prefix}{tail}"))
        }
        Class::AdjI => {
            let stem = if matches!(dict, "いい" | "かっこいい" | "格好いい") {
                dict.strip_suffix("いい")?.to_string() + "よ"
            } else {
                dict.strip_suffix('い')?.to_string()
            };
            if stem.is_empty() {
                return None;
            }
            Some(match form {
                Nai => format!("{stem}くない"),
                NaiPast => format!("{stem}くなかった"),
                Te => format!("{stem}くて"),
                Ta => format!("{stem}かった"),
                Tara => format!("{stem}かったら"),
                Ba => format!("{stem}ければ"),
                Adverb => format!("{stem}く"),
                _ => return None,
            })
        }
        Class::AdjNa => Some(match form {
            Nai => format!("{dict}じゃない"),
            NaiPast => format!("{dict}じゃなかった"),
            Te => format!("{dict}で"),
            Ta => format!("{dict}だった"),
            Tara => format!("{dict}だったら"),
            Ba => format!("{dict}なら"),
            Adverb => format!("{dict}に"),
            _ => return None,
        }),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Deinflected {
    pub base: String,
    pub class: Class,
    pub form: Form,
}

impl Deinflected {
    /// "thể て của 食べる".
    pub fn rule_vi(&self) -> String {
        format!("{} của {}", self.form.label_vi(), self.base)
    }
}

/// Dictionary forms that conjugate to `surface`. Guesses are not checked against a lexicon;
/// the caller keeps the ones whose base (and `pos`, via `class_from_pos`) exists.
#[cfg(test)]
pub fn deinflect(surface: &str) -> Vec<Deinflected> {
    deinflect_if(surface, |_| true)
}

/// `deinflect` trying only bases that `known` accepts: looking up a long text calls this for every
/// substring, and conjugating every guess of every one of them took seconds.
pub fn deinflect_if(surface: &str, known: impl Fn(&str) -> bool) -> Vec<Deinflected> {
    let chars: Vec<char> = surface.chars().collect();
    let mut out: Vec<Deinflected> = Vec::new();
    for cut in (0..chars.len()).rev().take(8) {
        let prefix: String = chars[..cut].iter().collect();
        let mut bases: Vec<(String, Class)> = Vec::new();
        if !prefix.is_empty() {
            bases.push((format!("{prefix}る"), Class::V1));
            bases.extend(
                GODAN
                    .iter()
                    .map(|g| (format!("{prefix}{}", g.0), Class::V5)),
            );
            bases.push((format!("{prefix}い"), Class::AdjI));
            bases.push((prefix.clone(), Class::AdjNa));
        }
        bases.push((format!("{prefix}する"), Class::Suru));
        bases.push((format!("{prefix}来る"), Class::Kuru));
        bases.push((format!("{prefix}くる"), Class::Kuru));
        bases.extend(["ある", "有る", "在る"].map(|b| (b.to_string(), Class::V5)));
        if prefix.ends_with("いい") || prefix == "よ" || prefix.ends_with('よ') {
            bases.push((
                format!("{}いい", prefix.trim_end_matches('よ')),
                Class::AdjI,
            ));
        }
        for (base, class) in bases {
            if !known(&base) {
                continue;
            }
            for form in ALL_FORMS {
                if conjugate(&base, class, form).as_deref() == Some(surface) && base != surface {
                    let d = Deinflected {
                        base: base.clone(),
                        class,
                        form,
                    };
                    if !out.contains(&d) {
                        out.push(d);
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use Class::*;
    use Form::*;

    fn c(d: &str, k: Class, f: Form) -> String {
        conjugate(d, k, f).unwrap_or_default()
    }

    #[test]
    fn ichidan_and_godan() {
        assert_eq!(c("食べる", V1, Te), "食べて");
        assert_eq!(c("食べる", V1, Potential), "食べられる");
        assert_eq!(c("食べる", V1, Nai), "食べない");
        assert_eq!(c("食べる", V1, Imperative), "食べろ");
        for (d, te, ta, nai) in [
            ("書く", "書いて", "書いた", "書かない"),
            ("泳ぐ", "泳いで", "泳いだ", "泳がない"),
            ("話す", "話して", "話した", "話さない"),
            ("待つ", "待って", "待った", "待たない"),
            ("死ぬ", "死んで", "死んだ", "死なない"),
            ("遊ぶ", "遊んで", "遊んだ", "遊ばない"),
            ("飲む", "飲んで", "飲んだ", "飲まない"),
            ("帰る", "帰って", "帰った", "帰らない"),
            ("買う", "買って", "買った", "買わない"),
        ] {
            assert_eq!(
                (c(d, V5, Te), c(d, V5, Ta), c(d, V5, Nai)),
                (te.into(), ta.into(), nai.into()),
                "{d}"
            );
        }
        assert_eq!(c("飲む", V5, Masu), "飲みます");
        assert_eq!(c("飲む", V5, Ba), "飲めば");
        assert_eq!(c("飲む", V5, Volitional), "飲もう");
        assert_eq!(c("飲む", V5, Potential), "飲める");
        assert_eq!(c("飲む", V5, Causative), "飲ませる");
        assert_eq!(c("飲む", V5, Tai), "飲みたい");
        assert_eq!(c("いらっしゃる", V5, Masu), "いらっしゃいます");
    }

    #[test]
    fn irregular_verbs_and_special_cases() {
        assert_eq!(c("行く", V5, Te), "行って");
        assert_eq!(c("連れて行く", V5, Ta), "連れて行った");
        assert_eq!(c("いく", V5, Te), "いって");
        assert_eq!(c("問う", V5, Te), "問うて");
        assert_eq!(c("ある", V5, Nai), "ない");
        assert_eq!(c("ある", V5, NaiPast), "なかった");
        assert_eq!(c("ある", V5, Masu), "あります");
        assert_eq!(c("勉強する", Suru, Te), "勉強して");
        assert_eq!(c("する", Suru, Nai), "しない");
        assert_eq!(c("する", Suru, Potential), "できる");
        assert_eq!(c("する", Suru, Volitional), "しよう");
        assert_eq!(c("来る", Kuru, Nai), "来ない");
        assert_eq!(c("くる", Kuru, Nai), "こない");
        assert_eq!(c("くる", Kuru, Masu), "きます");
        assert_eq!(c("くる", Kuru, Imperative), "こい");
        assert_eq!(c("持ってくる", Kuru, Te), "持ってきて");
    }

    #[test]
    fn adjectives() {
        assert_eq!(c("高い", AdjI, Nai), "高くない");
        assert_eq!(c("高い", AdjI, Ta), "高かった");
        assert_eq!(c("高い", AdjI, Te), "高くて");
        assert_eq!(c("高い", AdjI, Ba), "高ければ");
        assert_eq!(c("いい", AdjI, Nai), "よくない");
        assert_eq!(c("いい", AdjI, Ta), "よかった");
        assert_eq!(c("かっこいい", AdjI, Ta), "かっこよかった");
        assert_eq!(c("かわいい", AdjI, Nai), "かわいくない");
        assert_eq!(c("静か", AdjNa, Nai), "静かじゃない");
        assert_eq!(c("静か", AdjNa, Ta), "静かだった");
        assert_eq!(c("静か", AdjNa, Te), "静かで");
        assert_eq!(c("静か", AdjNa, Adverb), "静かに");
        assert_eq!(conjugate("高い", AdjI, Masu), None);
        // 連体詞 (大きな, この) never conjugate, so lookup never deinflects to them.
        assert_eq!(class_from_pos(&["adj-pn".to_string()]), None);
    }

    fn has(s: &str, base: &str, class: Class, form: Form) -> bool {
        deinflect(s).contains(&Deinflected {
            base: base.into(),
            class,
            form,
        })
    }

    #[test]
    fn deinflects_to_dictionary_form() {
        assert!(has("食べました", "食べる", V1, MasuPast));
        assert!(has("食べて", "食べる", V1, Te));
        assert!(has("書いて", "書く", V5, Te));
        assert!(has("行って", "行く", V5, Te));
        assert!(has("飲まなかった", "飲む", V5, NaiPast));
        assert!(has("ない", "ある", V5, Nai));
        assert!(has("勉強しました", "勉強する", Suru, MasuPast));
        assert!(has("来ない", "来る", Kuru, Nai));
        assert!(has("こない", "くる", Kuru, Nai));
        assert!(has("高くなかった", "高い", AdjI, NaiPast));
        assert!(has("よかった", "いい", AdjI, Ta));
        assert!(has("静かだった", "静か", AdjNa, Ta));
        assert!(deinflect("食べる").iter().all(|d| d.base != "食べる"));
        assert_eq!(
            deinflect("食べて")
                .iter()
                .find(|d| d.base == "食べる")
                .map(Deinflected::rule_vi)
                .as_deref(),
            Some("thể て của 食べる")
        );
    }
}
