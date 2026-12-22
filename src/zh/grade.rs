//! Offline heuristics for Chinese writing, speaking and translation (Đợt 3A): character counts,
//! connectors, level profile and chrF. Until then production.rs counts Han characters only.

/// Writing length for HSK: Han characters, since Chinese has no word spacing.
pub fn length(text: &str) -> usize {
    super::text::count_han(text)
}
