use std::ops::Range;

use gpui::{FontWeight, HighlightStyle, SharedString, StyledText};

use super::ThemePalette;
use crate::core::{db::search_tokens, model::parse_citation_prefix};

pub(super) fn highlight_terms(query: &str) -> Vec<String> {
    if parse_citation_prefix(query).is_some() {
        Vec::new()
    } else {
        search_tokens(query)
    }
}

/// Keep byte ranges with the original string. Lowercasing an entire Unicode
/// string and using those offsets on the original can split a character.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct SearchText {
    pub text: SharedString,
    matches: Vec<Range<usize>>,
}

impl SearchText {
    pub fn new(text: impl Into<SharedString>, terms: &[String]) -> Self {
        let text = text.into();
        let mut matches = Vec::new();
        if !terms.is_empty() {
            let mut start = 0;
            for (end, ch) in text.char_indices().chain([(text.len(), ' ')]) {
                if ch.is_alphanumeric() {
                    continue;
                }
                let word = &text[start..end];
                if !word.is_empty() && matches_word(word, terms) {
                    matches.push(start..end);
                }
                start = end + ch.len_utf8();
            }
        }
        Self { text, matches }
    }

    pub fn render(&self, theme: ThemePalette) -> StyledText {
        let text = StyledText::new(self.text.clone());
        if self.matches.is_empty() {
            return text;
        }
        let style = HighlightStyle {
            background_color: Some(theme.selection_bg),
            color: Some(theme.text_primary),
            font_weight: Some(FontWeight::SEMIBOLD),
            ..Default::default()
        };
        text.with_highlights(self.matches.iter().cloned().map(|range| (range, style)))
    }
}

fn matches_word(word: &str, terms: &[String]) -> bool {
    let folded;
    let word = if word.is_ascii() {
        word
    } else {
        folded = word.to_lowercase();
        &folded
    };
    terms.iter().any(|term| {
        (term.len() >= 2 || word.len() == term.len())
            && word
                .get(..term.len())
                .is_some_and(|prefix| prefix.eq_ignore_ascii_case(term))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_prefixes_once_and_preserves_original_byte_boundaries() {
        let terms = highlight_terms("the caf cafe launch la");
        let line = SearchText::new("The Caf\u{e9} launches, relaunch cafe.", &terms);
        let hits: Vec<_> = line.matches.iter().map(|r| &line.text[r.clone()]).collect();
        assert_eq!(hits, ["Caf\u{e9}", "launches", "cafe"]);
        assert!(highlight_terms("[mem:ab12]").is_empty());
        assert!(SearchText::new("plain text", &[]).matches.is_empty());
    }
}
