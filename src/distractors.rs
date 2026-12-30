//! Competitive distractors for vocabulary multiple-choice cards (EFFECTIVENESS_PLAN.md §2.7):
//! same part of speech first, then close form or close meaning, then the same lesson.
use std::collections::HashSet;

use rand::{Rng, RngExt, seq::SliceRandom};

use crate::courses::CourseWord;

/// Same-part-of-speech candidates from which three strong competitors are sure to be found.
const ENOUGH: usize = 30;

fn pos(w: &CourseWord) -> Vec<&str> {
    if let Some(z) = &w.zh {
        z.pos.iter().map(String::as_str).collect()
    } else if let Some(j) = &w.ja {
        j.pos.iter().map(String::as_str).collect()
    } else if let Some(k) = &w.ko {
        vec![k.pos.as_str()]
    } else if w.part_of_speech.is_empty() {
        Vec::new()
    } else {
        vec![w.part_of_speech.as_str()]
    }
}

fn senses(meaning: &str) -> impl Iterator<Item = &str> {
    meaning
        .split([';', ',', '/', '；', '、', '，'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn tokens(meaning: &str) -> impl Iterator<Item = &str> {
    meaning
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
}

/// 0..1: edit distance, or a shared stem (prefix or suffix of at least three letters).
fn form_similarity(a: &[char], b: &[char], row: &mut Vec<usize>) -> f32 {
    let longest = a.len().max(b.len());
    if longest == 0 {
        return 0.0;
    }
    row.clear();
    row.extend(0..=b.len());
    for (i, x) in a.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let cost = diagonal + usize::from(x != y);
            diagonal = row[j + 1];
            row[j + 1] = cost.min(row[j] + 1).min(row[j + 1] + 1);
        }
    }
    let prefix = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let suffix = a
        .iter()
        .rev()
        .zip(b.iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let stem = prefix.max(suffix);
    let stem = if stem >= 3 { stem } else { 0 };
    (longest - row[b.len()]).max(stem) as f32 / longest as f32
}

/// Orders `candidates` from the strongest competitor of `w` down, dropping words that share a
/// whole sense with it: those would be a second right answer.
pub(crate) fn rank<R: Rng>(w: &CourseWord, candidates: &mut Vec<&CourseWord>, rng: &mut R) {
    let meaning = w.meaning_vi.to_lowercase();
    let own_senses: HashSet<&str> = senses(&meaning).collect();
    let own_tokens: HashSet<&str> = tokens(&meaning).collect();
    let own_pos = pos(w);
    let term: Vec<char> = w.term.to_lowercase().chars().collect();
    let (mut other, mut row) = (Vec::new(), Vec::new());
    // Ties (and near ties) rotate between sessions.
    candidates.shuffle(rng);
    let same_pos = |p: &CourseWord| pos(p).iter().any(|t| own_pos.contains(t));
    // With enough words of the same kind the others cannot win: skip scoring them.
    if candidates.iter().filter(|p| same_pos(p)).count() >= ENOUGH {
        candidates.retain(|p| same_pos(p));
    }
    let mut scored: Vec<(f32, &CourseWord)> = Vec::with_capacity(candidates.len());
    for p in candidates.drain(..) {
        let theirs = p.meaning_vi.to_lowercase();
        if senses(&theirs).any(|s| own_senses.contains(s)) {
            continue;
        }
        // Repeated syllables count twice: close enough for ranking, and nothing to allocate.
        let (mut count, mut shared) = (0, 0);
        for t in tokens(&theirs) {
            count += 1;
            shared += usize::from(own_tokens.contains(t));
        }
        let union = (count + own_tokens.len()).saturating_sub(shared);
        other.clear();
        other.extend(p.term.chars().flat_map(char::to_lowercase));
        let score = f32::from(u8::from(same_pos(p))) * 100.0
            + form_similarity(&term, &other, &mut row) * 20.0
            + shared as f32 / union.max(1) as f32 * 20.0
            + f32::from(u8::from(p.lesson_id == w.lesson_id)) * 4.0
            + rng.random_range(0.0f32..6.0);
        scored.push((score, p));
    }
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    candidates.extend(scored.into_iter().map(|s| s.1));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(term: &str, pos: &str, meaning: &str) -> CourseWord {
        serde_json::from_value(serde_json::json!({
            "id": term, "lesson_id": "l", "term": term, "part_of_speech": pos,
            "meaning_vi": meaning, "image_url": null,
        }))
        .unwrap()
    }

    #[test]
    fn same_part_of_speech_and_close_form_come_first() {
        let w = word("accept", "verb", "chấp nhận");
        let pool = [
            word("table", "noun", "cái bàn"),
            word("except", "verb", "loại trừ"),
            word("sing", "verb", "hát"),
            word("access", "noun", "lối vào"),
            word("agree", "verb", "đồng ý, chấp nhận"),
        ];
        let mut c: Vec<_> = pool.iter().collect();
        rank(&w, &mut c, &mut rand::rng());
        let terms: Vec<_> = c.iter().map(|p| p.term.as_str()).collect();
        assert_eq!(&terms[..2], &["except", "sing"]);
        assert!(!terms.contains(&"agree"), "a synonym is not a distractor");
    }
}
