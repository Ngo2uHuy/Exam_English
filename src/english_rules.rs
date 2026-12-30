//! Offline rules for the English mistakes Vietnamese learners make most. Every rule is narrow on
//! purpose: a missed mistake costs little, a false alarm teaches something wrong.

/// `original` is the exact text found and `corrected` its replacement in the same casing.
#[derive(Debug, PartialEq)]
pub struct Hit {
    pub category: &'static str,
    pub start: usize,
    pub original: String,
    pub corrected: String,
    pub explanation_vi: &'static str,
}

/// Error groups shared by the offline rules, the AI grader and the reports.
pub const CATEGORIES: [(&str, &str); 13] = [
    ("article", "Mạo từ a/an/the"),
    ("uncountable", "Danh từ không đếm được"),
    ("plural", "Số ít, số nhiều"),
    ("agreement", "Hòa hợp chủ ngữ – động từ"),
    ("verb_form", "Dạng động từ"),
    ("tense", "Thì của động từ"),
    ("preposition", "Giới từ"),
    ("comparison", "So sánh"),
    ("linking", "Từ nối, liên kết ý"),
    ("sentence_boundary", "Ranh giới câu (nối câu bằng dấu phẩy)"),
    ("word_choice", "Chọn từ, kết hợp từ"),
    ("word_order", "Trật tự từ"),
    ("other", "Lỗi khác"),
];

pub fn category(code: &str) -> &'static str {
    CATEGORIES
        .iter()
        .find(|(c, _)| *c == code)
        .map_or("other", |(c, _)| *c)
}

pub fn label_vi(code: &str) -> &'static str {
    CATEGORIES
        .iter()
        .find(|(c, _)| *c == code)
        .map_or("Lỗi khác", |(_, l)| *l)
}

const PHRASES: &[(&str, &str, &str, &str)] = &[
    ("discuss about", "discuss", "preposition", "Discuss đi thẳng với tân ngữ, không có about."),
    ("discussed about", "discussed", "preposition", "Discuss đi thẳng với tân ngữ, không có about."),
    ("discussing about", "discussing", "preposition", "Discuss đi thẳng với tân ngữ, không có about."),
    ("emphasize on", "emphasize", "preposition", "Động từ emphasize không đi với on."),
    ("despite of", "despite", "preposition", "Dùng despite + danh từ, hoặc in spite of."),
    ("explain me", "explain to me", "preposition", "Explain something to someone."),
    ("married with", "married to", "preposition", "Be married to someone."),
    ("depend of", "depend on", "preposition", "Depend đi với on."),
    ("depends of", "depends on", "preposition", "Depend đi với on."),
    ("interested about", "interested in", "preposition", "Interested đi với in."),
    ("in nowadays", "nowadays", "preposition", "Nowadays là trạng từ, không cần in."),
    ("since long time", "for a long time", "preposition", "For + khoảng thời gian; since + mốc thời gian."),
    ("i am agree", "I agree", "verb_form", "Agree là động từ, không dùng với am/is/are."),
    ("i'm agree", "I agree", "verb_form", "Agree là động từ, không dùng với am/is/are."),
    ("can able to", "can", "verb_form", "Dùng can hoặc be able to, không dùng cả hai."),
    ("there have many", "there are many", "verb_form", "Diễn đạt \"có\" bằng there is/are."),
    ("there has many", "there are many", "verb_form", "Diễn đạt \"có\" bằng there is/are."),
    ("according to me", "in my opinion", "word_choice", "According to dùng cho nguồn khác; ý của mình là in my opinion."),
    ("much people", "many people", "plural", "People đếm được: dùng many."),
    ("many information", "much information", "uncountable", "Information không đếm được: dùng much."),
    ("furnitures", "furniture", "uncountable", "Furniture không dùng dạng số nhiều -s."),
    ("homeworks", "homework", "uncountable", "Homework không dùng dạng số nhiều -s."),
    ("luggages", "luggage", "uncountable", "Luggage không dùng dạng số nhiều -s."),
    ("knowledges", "knowledge", "uncountable", "Knowledge không dùng dạng số nhiều -s."),
];

const THIRD: &[(&str, &str)] = &[
    ("go", "goes"), ("have", "has"), ("do", "does"), ("make", "makes"), ("need", "needs"),
    ("want", "wants"), ("like", "likes"), ("work", "works"), ("live", "lives"), ("know", "knows"),
    ("get", "gets"), ("take", "takes"), ("help", "helps"), ("give", "gives"), ("become", "becomes"),
    ("provide", "provides"), ("seem", "seems"), ("think", "thinks"), ("say", "says"),
    ("play", "plays"), ("study", "studies"), ("look", "looks"), ("use", "uses"),
    ("show", "shows"), ("mean", "means"),
];

const AFTER_DID: &[(&str, &str)] = &[
    ("went", "go"), ("had", "have"), ("saw", "see"), ("came", "come"), ("took", "take"),
    ("made", "make"), ("got", "get"), ("bought", "buy"), ("thought", "think"), ("knew", "know"),
    ("gave", "give"), ("found", "find"), ("did", "do"), ("said", "say"), ("told", "tell"),
    ("left", "leave"), ("kept", "keep"), ("felt", "feel"), ("ran", "run"), ("wrote", "write"),
    ("ate", "eat"), ("spoke", "speak"),
];

const FORWARD: &[(&str, &str)] = &[
    ("hear", "hearing"), ("see", "seeing"), ("meet", "meeting"), ("receive", "receiving"),
    ("work", "working"), ("join", "joining"), ("visit", "visiting"), ("discuss", "discussing"),
];

const NOUNS: &[(&str, &str)] = &[
    ("student", "students"), ("employee", "employees"), ("country", "countries"),
    ("company", "companies"), ("person", "people"), ("child", "children"),
    ("problem", "problems"), ("reason", "reasons"), ("way", "ways"), ("year", "years"),
    ("day", "days"), ("month", "months"), ("week", "weeks"), ("advantage", "advantages"),
    ("benefit", "benefits"), ("customer", "customers"), ("product", "products"),
    ("book", "books"), ("place", "places"), ("thing", "things"), ("factor", "factors"),
];

const COMPARATIVES: &[&str] = &[
    "better", "easier", "cheaper", "faster", "bigger", "smaller", "stronger", "healthier",
    "happier", "safer", "harder", "older", "younger", "busier",
];

const UNCOUNTABLE: &[&str] = &[
    "information", "advice", "equipment", "furniture", "homework", "luggage", "baggage", "evidence",
];

/// Words that show the noun before them is not modifying another noun ("a furniture shop").
const AFTER_NOUN: &[&str] = &[
    "about", "on", "for", "to", "is", "was", "are", "were", "that", "which", "who", "from", "of",
    "in", "at", "and", "because", "when", "if", "by", "with", "have", "can", "will",
];

const COUNTS: &[&str] = &[
    "many", "several", "these", "those", "two", "three", "four", "five", "six", "seven", "eight",
    "nine", "ten",
];

struct Word<'a> {
    text: &'a str,
    lower: String,
    start: usize,
    end: usize,
    /// First word of a sentence.
    first: bool,
}

fn words(text: &str) -> Vec<Word<'_>> {
    let mut out: Vec<Word> = Vec::new();
    let mut start = None;
    let mut push = |from: usize, to: usize| {
        let raw = &text[from..to];
        let trimmed = raw.trim_end_matches(['\'', '’']);
        if trimmed.is_empty() {
            return;
        }
        let first = out
            .last()
            .is_none_or(|p| text[p.end..from].contains(['.', '!', '?', '\n', ';', ':']));
        out.push(Word {
            text: trimmed,
            lower: trimmed.to_ascii_lowercase().replace('’', "'"),
            start: from,
            end: from + trimmed.len(),
            first,
        });
    };
    for (i, c) in text.char_indices() {
        let inside = c.is_alphanumeric() || (start.is_some() && matches!(c, '\'' | '’'));
        match (start, inside) {
            (None, true) => start = Some(i),
            (Some(s), false) => {
                push(s, i);
                start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = start {
        push(s, text.len());
    }
    out
}

fn swap(list: &[(&str, &'static str)], word: &str) -> Option<&'static str> {
    list.iter().find(|(a, _)| *a == word).map(|(_, b)| *b)
}

/// Gives `corrected` the leading capital of `original`.
fn cased(original: &str, corrected: &str) -> String {
    let mut chars = corrected.chars();
    match (original.chars().next(), chars.next()) {
        (Some(o), Some(c)) if o.is_uppercase() => c.to_uppercase().chain(chars).collect(),
        _ => corrected.to_string(),
    }
}

/// "a" before a vowel sound, "an" before a consonant sound; `None` when spelling cannot tell.
fn article_for(word: &str) -> Option<&'static str> {
    let starts = |list: &[&str]| list.iter().any(|p| word.starts_with(p));
    if starts(&["hour", "honest", "honor", "honour", "heir"]) {
        return Some("an");
    }
    if starts(&["uni", "use", "usu", "uti", "eu", "one", "once", "ubi", "usa", "uri", "unanim"]) {
        // "unimportant", "uninteresting" and "unidentified" start with a vowel sound.
        return (!starts(&["unim", "unin", "unid"])).then_some("a");
    }
    match word.chars().next()? {
        'a' | 'e' | 'i' | 'o' | 'u' => Some("an"),
        'h' => ["house", "hotel", "hospital", "holiday", "high", "huge", "help"]
            .contains(&word)
            .then_some("a"),
        'b'..='z' => Some("a"),
        _ => None,
    }
}

/// Mistakes in reading order. Overlapping finds keep the first one.
pub fn find(text: &str) -> Vec<Hit> {
    let w = words(text);
    let mut hits: Vec<Hit> = Vec::new();
    let mut add = |category, start: usize, end: usize, corrected: String, explanation_vi| {
        let original = text[start..end].to_string();
        let corrected = cased(&original, &corrected);
        hits.push(Hit {
            category,
            start,
            original,
            corrected,
            explanation_vi,
        });
    };
    // Same length as `text`: ASCII folding only.
    let lower = text.to_ascii_lowercase();
    for &(wrong, right, category, why) in PHRASES {
        for (start, _) in lower.match_indices(wrong) {
            let end = start + wrong.len();
            let edge = |c: Option<char>| !c.is_some_and(char::is_alphanumeric);
            if edge(lower[..start].chars().next_back()) && edge(lower[end..].chars().next()) {
                add(category, start, end, right.to_string(), why);
            }
        }
    }
    let empty = String::new();
    for i in 0..w.len() {
        let word = w[i].lower.as_str();
        let prev = i.checked_sub(1).map_or(empty.as_str(), |j| w[j].lower.as_str());
        // The next word only when nothing but one space separates them.
        let joined = |j: usize| w.get(j + 1).is_some_and(|n| &text[w[j].end..n.start] == " ");
        let next = if joined(i) { w[i + 1].lower.as_str() } else { "" };
        let noun_ends = |j: usize| !joined(j) || AFTER_NOUN.contains(&w[j + 1].lower.as_str());
        if next.is_empty() {
            continue;
        }
        let (from, to) = (w[i].start, w[i + 1].end);
        match word {
            "he" | "she" | "it" => {
                let clause = w[i].first
                    || ["because", "but", "when", "although", "while"].contains(&prev);
                if next == "don't" {
                    add("agreement", from, to, format!("{} doesn't", w[i].text), "He/she/it đi với doesn't.");
                } else if let Some(third) = swap(THIRD, next).filter(|_| clause && (word, next) != ("he", "go")) {
                    add("agreement", from, to, format!("{} {third}", w[i].text), "Hiện tại đơn ngôi thứ ba số ít cần -s/-es.");
                }
            }
            "didn't" => {
                if let Some(base) = swap(AFTER_DID, next) {
                    add("verb_form", from, to, format!("{} {base}", w[i].text), "Sau didn't dùng động từ nguyên mẫu.");
                }
            }
            "should" | "must" if next == "to" && !["a", "the"].contains(&prev) => {
                add("verb_form", from, to, w[i].text.to_string(), "Sau should/must dùng động từ nguyên mẫu không to.");
            }
            "forward" if next == "to" && joined(i + 1) => {
                if let Some(ing) = swap(FORWARD, &w[i + 2].lower) {
                    add("verb_form", from, w[i + 2].end, format!("forward to {ing}"), "Look forward to + V-ing.");
                }
            }
            "more" if COMPARATIVES.contains(&next) && !["many", "some", "few", "no", "any"].contains(&prev) => {
                add("comparison", from, to, next.to_string(), "Tính từ đã ở dạng so sánh hơn thì không thêm more.");
            }
            "people" | "children" if ["is", "was", "has"].contains(&next) && (w[i].first || i > 0 && w[i - 1].first && prev == "the") && (word, next) != ("people", "is") => {
                let verb = match next {
                    "is" => "are",
                    "was" => "were",
                    _ => "have",
                };
                add("agreement", from, to, format!("{} {verb}", w[i].text), "People/children là số nhiều.");
            }
            "since" if joined(i + 1) => {
                let unit = w[i + 2].lower.as_str();
                let ago = joined(i + 2) && w[i + 3].lower == "ago";
                let count = COUNTS.contains(&next) && !["these", "those"].contains(&next)
                    || next.bytes().all(|b| b.is_ascii_digit()) && next.len() < 3;
                if count && ["years", "months", "weeks", "days", "hours"].contains(&unit) && !ago {
                    add("preposition", from, to, format!("for {}", w[i + 1].text), "For + khoảng thời gian; since + mốc thời gian.");
                }
            }
            "every" | "each" => {
                if let Some((one, _)) = NOUNS.iter().find(|(_, many)| *many == next)
                    && !text[to..].starts_with(['\'', '’'])
                {
                    add("plural", from, to, format!("{} {one}", w[i].text), "Every/each đi với danh từ số ít.");
                }
            }
            "a" | "an" => {
                let (raw, known) = (w[i + 1].text, ["information", "advice"].contains(&next) && word == "a");
                if known {
                    // The older pattern list in production.rs already reports these two.
                } else if UNCOUNTABLE.contains(&next) && noun_ends(i + 1) {
                    add("article", from, to, next.to_string(), "Danh từ không đếm được không đi với a/an.");
                // A capital is often a name (An) or an option label (A), not the article.
                } else if w[i].text == word
                    && next.len() >= 3
                    && raw.bytes().all(|b| b.is_ascii_lowercase())
                    && !["and", "are", "after", "although"].contains(&next)
                    && !["option", "vitamin", "plan", "part", "section", "group", "grade"].contains(&prev)
                    && let Some(right) = article_for(next).filter(|r| *r != word)
                {
                    add("article", from, to, format!("{right} {next}"), "Chọn a/an theo âm đầu của từ đứng sau.");
                }
            }
            _ if COUNTS.contains(&word) && noun_ends(i + 1) => {
                if let Some(many) = swap(NOUNS, next) {
                    add("plural", from, to, format!("{} {many}", w[i].text), "Sau số lượng nhiều hơn một dùng danh từ số nhiều.");
                }
            }
            _ => {}
        }
    }
    // "Although A, but B" and "Because A, so B": one linker is enough.
    for (i, head) in w.iter().enumerate().filter(|(_, x)| x.first) {
        let (linker, why) = match head.lower.as_str() {
            "although" | "though" => ("but", "Đã có although/though thì không dùng thêm but."),
            "because" => ("so", "Đã có because thì không dùng thêm so."),
            _ => continue,
        };
        let comma = (i + 1..w.len())
            .take_while(|&j| !w[j].first)
            .find(|&j| text[w[j - 1].end..w[j].start].contains(','));
        if let Some(j) = comma.filter(|&j| w[j].lower == linker)
            && let Some(after) = w.get(j + 1).filter(|n| !n.first)
            && !["many", "much", "that", "few", "little", "as", "far"].contains(&after.lower.as_str())
        {
            let before = &w[j - 1];
            add("linking", before.start, after.end, format!("{}, {}", before.text, after.text), why);
        }
    }
    hits.sort_by_key(|h| h.start);
    let mut end = 0;
    hits.retain(|h| {
        let keep = h.start >= end;
        if keep {
            end = h.start + h.original.len();
        }
        keep
    });
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixed(text: &str) -> String {
        let mut out = text.to_string();
        for h in find(text).iter().rev() {
            out.replace_range(h.start..h.start + h.original.len(), &h.corrected);
        }
        out
    }

    #[test]
    fn corrects_common_mistakes_in_place() {
        for (wrong, right) in [
            ("She have a car.", "She has a car."),
            ("He don't agree.", "He doesn't agree."),
            ("We didn't went there.", "We didn't go there."),
            ("You should to call us.", "You should call us."),
            ("It is more better now.", "It is better now."),
            ("I look forward to hear from you.", "I look forward to hearing from you."),
            ("Although it was late, but he stayed.", "Although it was late, he stayed."),
            ("Because I was ill, so I left.", "Because I was ill, I left."),
            ("I have lived here since two years.", "I have lived here for two years."),
            ("Every students know it.", "Every student know it."),
            ("There are many reason for this.", "There are many reasons for this."),
            ("She is an university teacher.", "She is a university teacher."),
            ("It was a interesting day.", "It was an interesting day."),
            ("The children was happy.", "The children were happy."),
            ("We discuss about prices.", "We discuss prices."),
            ("I am agree with you.", "I agree with you."),
        ] {
            assert_eq!(fixed(wrong), right);
        }
    }

    /// Published passages and band 7+ samples are correct English, so every hit is a false alarm.
    #[test]
    fn stays_silent_on_good_english() {
        let (lib, _) = crate::content::Library::load(std::path::Path::new("content"));
        let mut texts: Vec<&str> = lib
            .items
            .iter()
            .filter(|i| i.exam.lang() == "en")
            .flat_map(|i| i.passages.iter().map(|p| p.text.as_str()).chain(i.audio_script.iter().map(|l| l.text.as_str())))
            .collect();
        texts.extend(lib.course_words.iter().filter(|w| lib.course_word_lang(w) == "en").map(|w| w.example_en.as_str()));
        let count: usize = texts.iter().map(|t| t.split_whitespace().count()).sum();
        let hits: Vec<_> = texts.iter().flat_map(|t| find(t)).collect();
        for h in &hits {
            println!("{} | {} -> {}", h.category, h.original, h.corrected);
        }
        println!("{} hits in {count} words", hits.len());
        assert!(count > 10_000);
        assert!(hits.len() * 10_000 < count, "{} in {count} words", hits.len());
    }

    #[test]
    fn leaves_correct_sentences_alone() {
        for ok in [
            "I suggest that he go home.",
            "Does she have a car? Let it go.",
            "Although it rained, we went out, but it was cold.",
            "Because it was free, so many people came that we left.",
            "It has improved since two years ago.",
            "He waited an hour for a European visitor and a one-way ticket.",
            "It is a must to see, and many more better jobs exist.",
            "Several company policies and two year groups changed.",
            "Is it option a or b? Choose option a and leave.",
            "An equipment supplier called about a furniture shop.",
            "A group of people has arrived. The number of young children is low.",
            "An moved to a unanimous vote on an unidentified, usable part.",
            "",
            "’ '' Tiếng Việt – không lỗi.",
        ] {
            assert_eq!(find(ok), vec![], "{ok}");
        }
    }
}
