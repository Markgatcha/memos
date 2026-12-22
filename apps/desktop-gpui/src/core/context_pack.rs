//! Context packs: a local, read-only bundle of memories formatted for pasting
//! into an agent or chat.
//!
//! A pack never truncates a memory's text. To stay under a token budget it
//! leaves whole memories out (keeping the original order) and reports how many
//! were left out, so what is copied is always faithful to the store.

use std::collections::HashSet;

use serde_json::{Value, json};

use crate::core::model::{ContextPreviewItem, format_timestamp_ms, make_single_line_preview};

/// Where a pack's memories come from.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PackSource {
    /// The memory open in the inspector.
    Selected,
    /// The current list filter, in list order.
    #[default]
    CurrentView,
    /// Memories the user pinned explicitly.
    Pinned,
}

impl PackSource {
    pub const ALL: [PackSource; 3] = [Self::Selected, Self::CurrentView, Self::Pinned];

    pub fn label(self) -> &'static str {
        match self {
            Self::Selected => "Selected",
            Self::CurrentView => "Current view",
            Self::Pinned => "Pinned",
        }
    }
}

/// Output shape of the copied pack.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PackFormat {
    /// Citation header + full text, the same shape agents receive from MemOS.
    #[default]
    Plain,
    /// Headings per memory with a metadata line, for notes and docs.
    Markdown,
    /// One line per memory: citation plus a short preview. A digest, not the
    /// full text; labelled as such in the UI.
    Citations,
    /// A JSON object with one compact object per memory.
    Json,
}

impl PackFormat {
    pub const ALL: [PackFormat; 4] = [Self::Plain, Self::Markdown, Self::Citations, Self::Json];

    pub fn label(self) -> &'static str {
        match self {
            Self::Plain => "Plain",
            Self::Markdown => "Markdown",
            Self::Citations => "Citations",
            Self::Json => "JSON",
        }
    }
}

/// Token budget presets. Estimates use the same chars/4 rule as the rest of
/// the app, which is deliberately conservative for English prose.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PackBudget {
    Tokens1k,
    #[default]
    Tokens2k,
    Tokens4k,
    Tokens8k,
    Unlimited,
}

impl PackBudget {
    pub const ALL: [PackBudget; 5] = [
        Self::Tokens1k,
        Self::Tokens2k,
        Self::Tokens4k,
        Self::Tokens8k,
        Self::Unlimited,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Tokens1k => "1k",
            Self::Tokens2k => "2k",
            Self::Tokens4k => "4k",
            Self::Tokens8k => "8k",
            Self::Unlimited => "No limit",
        }
    }

    pub fn max_tokens(self) -> Option<usize> {
        match self {
            Self::Tokens1k => Some(1_000),
            Self::Tokens2k => Some(2_000),
            Self::Tokens4k => Some(4_000),
            Self::Tokens8k => Some(8_000),
            Self::Unlimited => None,
        }
    }
}

/// Upper bound of memories fetched for a "current view" pack. The budget
/// usually binds first; this keeps the background query bounded.
pub const PACK_VIEW_FETCH_LIMIT: usize = 60;
/// Upper bound of pinned memories, so a pack stays reviewable.
pub const PACK_PIN_LIMIT: usize = 100;

/// Estimated tokens for `chars` characters (chars / 4, rounded up).
pub fn estimate_tokens(chars: usize) -> usize {
    chars.div_ceil(4)
}

/// A built pack ready to copy.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ContextPack {
    pub payload: String,
    /// Ids included, in order.
    pub included_ids: Vec<String>,
    /// Memories fetched but left out to stay within budget.
    pub omitted_for_budget: usize,
    /// Total memories the source matched (may exceed what was fetched).
    pub total_matching: usize,
    pub char_count: usize,
    pub estimated_tokens: usize,
    /// The first memory alone is larger than the budget; it is included anyway
    /// so the pack is never silently empty.
    pub first_exceeds_budget: bool,
}

impl ContextPack {
    pub fn included_count(&self) -> usize {
        self.included_ids.len()
    }

    /// Memories matched by the source but not in the pack, for any reason
    /// (manual exclusions, budget, or beyond the fetch limit).
    pub fn not_included(&self) -> usize {
        self.total_matching.saturating_sub(self.included_ids.len())
    }
}

fn body_text(item: &ContextPreviewItem) -> &str {
    let content = item.content.trim();
    if content.is_empty() {
        item.summary.trim()
    } else {
        content
    }
}

fn format_date(ts: i64) -> Option<String> {
    if ts <= 0 {
        return None;
    }
    // `format_timestamp_ms` yields `YYYY-MM-DD HH:MM:SS UTC`; a date is enough here.
    format_timestamp_ms(ts).get(..10).map(str::to_string)
}

fn header(format: PackFormat, title: &str, count: usize) -> String {
    let noun = if count == 1 { "memory" } else { "memories" };
    match format {
        PackFormat::Plain => format!("# MemOS memory context ({count} {noun})"),
        PackFormat::Markdown => format!("# {title}\n\n_{count} {noun} from MemOS_"),
        PackFormat::Citations => format!("MemOS citations ({count} {noun})"),
        PackFormat::Json => String::new(),
    }
}

fn segment(format: PackFormat, item: &ContextPreviewItem) -> String {
    let body = body_text(item);
    let summary = item.summary.trim();
    match format {
        PackFormat::Plain => {
            let mut s = format!(
                "[mem:{}] {} · {}\n{}",
                item.short_id, item.node_type, item.namespace, body
            );
            if !summary.is_empty() && !item.content.trim().is_empty() && summary != body {
                s.push_str("\nSummary: ");
                s.push_str(summary);
            }
            s
        }
        PackFormat::Markdown => {
            let heading = if summary.is_empty() {
                make_single_line_preview(body, 80)
            } else {
                make_single_line_preview(summary, 80)
            };
            let mut meta = vec![item.node_type.clone(), item.namespace.clone()];
            if !item.tags.is_empty() {
                meta.push(
                    item.tags
                        .iter()
                        .map(|t| format!("#{t}"))
                        .collect::<Vec<_>>()
                        .join(" "),
                );
            }
            if let Some(date) = format_date(item.updated_at) {
                meta.push(format!("updated {date}"));
            }
            format!(
                "## [mem:{}] {heading}\n\n_{}_\n\n{body}",
                item.short_id,
                meta.join(" · ")
            )
        }
        PackFormat::Citations => {
            format!(
                "[mem:{}] {}",
                item.short_id,
                make_single_line_preview(if summary.is_empty() { body } else { summary }, 140)
            )
        }
        PackFormat::Json => {
            let mut obj = json!({
                "citation": format!("[mem:{}]", item.short_id),
                "id": item.id,
                "type": item.node_type,
                "namespace": item.namespace,
                "tags": item.tags,
                "content": body,
            });
            if !summary.is_empty() && summary != body {
                obj["summary"] = Value::String(summary.to_string());
            }
            if let Some(date) = format_date(item.updated_at) {
                obj["updated"] = Value::String(date);
            }
            obj.to_string()
        }
    }
}

fn assemble(format: PackFormat, title: &str, segments: &[&str]) -> String {
    match format {
        PackFormat::Json => {
            let source = Value::String(title.to_string()).to_string();
            let mut out = format!(
                "{{\"source\":{source},\"count\":{},\"memories\":[",
                segments.len()
            );
            for (ix, seg) in segments.iter().enumerate() {
                out.push_str(if ix == 0 { "\n" } else { ",\n" });
                out.push_str(seg);
            }
            out.push_str("\n]}");
            out
        }
        PackFormat::Citations => {
            let mut out = header(format, title, segments.len());
            for seg in segments {
                out.push('\n');
                out.push_str(seg);
            }
            out
        }
        PackFormat::Plain | PackFormat::Markdown => {
            let mut out = header(format, title, segments.len());
            for seg in segments {
                out.push_str("\n\n");
                out.push_str(seg);
            }
            out
        }
    }
}

/// Exact character length of [`assemble`] for `count` segments whose own
/// lengths sum to `segment_chars`, without building the string.
fn assembled_len(format: PackFormat, title: &str, count: usize, segment_chars: usize) -> usize {
    if count == 0 {
        return 0;
    }
    match format {
        PackFormat::Json => {
            let source = Value::String(title.to_string()).to_string();
            let prefix = format!("{{\"source\":{source},\"count\":{count},\"memories\":[");
            // "\n" before the first item, ",\n" before the rest, "\n]}" at the end.
            prefix.chars().count() + 1 + (count - 1) * 2 + segment_chars + 3
        }
        PackFormat::Citations => {
            header(format, title, count).chars().count() + count + segment_chars
        }
        PackFormat::Plain | PackFormat::Markdown => {
            header(format, title, count).chars().count() + count * 2 + segment_chars
        }
    }
}

/// Build a pack from `items` (already in the desired order).
///
/// Whole memories are left out, never cut, when the budget would be exceeded;
/// later, smaller memories may still fit, so the order of what is included is
/// preserved but not necessarily contiguous.
pub fn build_context_pack(
    items: &[ContextPreviewItem],
    total_matching: usize,
    title: &str,
    format: PackFormat,
    budget: PackBudget,
) -> ContextPack {
    PackDraft::new(items, format).build(total_matching, title, budget, &HashSet::new())
}

/// Format once per source/format, not on every budget change or row click.
pub struct PackDraft {
    format: PackFormat,
    entries: Vec<PackEntry>,
}

struct PackEntry {
    id: String,
    text: String,
    chars: usize,
}

impl PackDraft {
    pub fn new(items: &[ContextPreviewItem], format: PackFormat) -> Self {
        let entries = items
            .iter()
            .map(|item| {
                let text = segment(format, item);
                PackEntry {
                    id: item.id.clone(),
                    chars: text.chars().count(),
                    text,
                }
            })
            .collect();
        Self { format, entries }
    }

    /// Per-memory estimates omit the shared header and separators.
    pub fn entry_tokens(&self) -> impl Iterator<Item = usize> + '_ {
        self.entries
            .iter()
            .map(|entry| estimate_tokens(entry.chars))
    }

    pub fn build(
        &self,
        total_matching: usize,
        title: &str,
        budget: PackBudget,
        excluded: &HashSet<String>,
    ) -> ContextPack {
        let limit = budget.max_tokens().map(|tokens| tokens * 4);
        let mut chosen = Vec::new();
        let mut first_eligible = None;
        let mut eligible = 0;
        let mut body_chars = 0;
        for entry in &self.entries {
            if excluded.contains(&entry.id) {
                continue;
            }
            first_eligible.get_or_insert(entry);
            eligible += 1;
            let next = body_chars + entry.chars;
            if limit
                .is_none_or(|max| assembled_len(self.format, title, chosen.len() + 1, next) <= max)
            {
                chosen.push(entry);
                body_chars = next;
            }
        }
        let first_exceeds_budget = chosen.is_empty() && first_eligible.is_some();
        if chosen.is_empty()
            && let Some(entry) = first_eligible
        {
            chosen.push(entry);
            body_chars = entry.chars;
        }
        let refs: Vec<_> = chosen.iter().map(|entry| entry.text.as_str()).collect();
        let payload = if refs.is_empty() {
            String::new()
        } else {
            assemble(self.format, title, &refs)
        };
        let char_count = assembled_len(self.format, title, chosen.len(), body_chars);
        debug_assert_eq!(char_count, payload.chars().count());
        ContextPack {
            included_ids: chosen.iter().map(|entry| entry.id.clone()).collect(),
            omitted_for_budget: eligible - chosen.len(),
            total_matching: total_matching.max(self.entries.len()),
            estimated_tokens: estimate_tokens(char_count),
            char_count,
            first_exceeds_budget,
            payload,
        }
    }
}

/// Toggle `id` in an ordered pin list. Returns `true` when it is now pinned.
/// New pins go to the end; the list is capped at [`PACK_PIN_LIMIT`].
pub fn toggle_pin(pins: &mut Vec<String>, id: &str) -> bool {
    if let Some(pos) = pins.iter().position(|p| p == id) {
        pins.remove(pos);
        false
    } else if pins.len() >= PACK_PIN_LIMIT {
        false
    } else {
        pins.push(id.to_string());
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, content: &str) -> ContextPreviewItem {
        ContextPreviewItem {
            id: id.to_string(),
            short_id: id.chars().take(4).collect(),
            node_type: "fact".to_string(),
            namespace: "auth".to_string(),
            content: content.to_string(),
            summary: String::new(),
            tags: vec!["oauth".to_string()],
            updated_at: 1_793_577_600_000,
        }
    }

    #[test]
    fn review_excludes_only_the_chosen_full_id_and_refits_the_budget() {
        let items = [
            item("atlas-old", &"a".repeat(2400)),
            item("atlas-new", &"b".repeat(2200)),
            item("docs", "Check the lockfile"),
        ];
        let draft = PackDraft::new(&items, PackFormat::Json);
        let original = draft.build(12, "Atlas", PackBudget::Tokens1k, &Default::default());
        assert_eq!(original.included_ids, ["atlas-old", "docs"]);
        assert_eq!(original.omitted_for_budget, 1);

        let excluded = ["atlas-old".to_string()].into();
        let pack = draft.build(12, "Atlas", PackBudget::Tokens1k, &excluded);
        assert_eq!(pack.included_ids, ["atlas-new", "docs"]);
        assert_eq!(pack.omitted_for_budget, 0);
        assert_eq!(pack.total_matching, 12);
        let json: Value = serde_json::from_str(&pack.payload).unwrap();
        assert_eq!(json["count"], 2);
        assert_eq!(json["memories"][0]["id"], "atlas-new");
        assert!(!pack.payload.contains("atlas-old"));
        let plain = PackDraft::new(&items, PackFormat::Plain).build(
            12,
            "Atlas",
            PackBudget::Unlimited,
            &excluded,
        );
        assert_eq!(plain.included_ids, pack.included_ids);
        assert!(!plain.payload.contains("aaaaa"));
    }

    #[test]
    fn oversized_fallback_never_reintroduces_an_excluded_instruction() {
        let items = [item("old", "npm"), item("new", &"b".repeat(5000))];
        let draft = PackDraft::new(&items, PackFormat::Plain);
        let mut excluded = HashSet::from(["old".to_string()]);
        let oversized = draft.build(2, "Atlas", PackBudget::Tokens1k, &excluded);
        assert!(oversized.first_exceeds_budget);
        assert_eq!(oversized.included_ids, ["new"]);
        excluded.insert("new".into());
        let empty = draft.build(2, "Atlas", PackBudget::Tokens1k, &excluded);
        assert!(empty.payload.is_empty());
        assert_eq!(empty.estimated_tokens, 0);
        assert_eq!(empty.omitted_for_budget, 0);
        assert!(!empty.first_exceeds_budget);
    }

    #[test]
    fn unlimited_pack_includes_everything_in_order() {
        let items = vec![item("aaaa1", "first"), item("bbbb2", "second")];
        let pack = build_context_pack(
            &items,
            2,
            "Current view",
            PackFormat::Plain,
            PackBudget::Unlimited,
        );
        assert_eq!(pack.included_ids, vec!["aaaa1", "bbbb2"]);
        assert_eq!(pack.omitted_for_budget, 0);
        assert!(
            pack.payload
                .starts_with("# MemOS memory context (2 memories)")
        );
        assert!(pack.payload.contains("[mem:aaaa] fact · auth\nfirst"));
        assert_eq!(pack.char_count, pack.payload.chars().count());
        assert_eq!(pack.estimated_tokens, pack.char_count.div_ceil(4));
    }

    #[test]
    fn budget_leaves_whole_memories_out_and_never_truncates() {
        let big = "x".repeat(5_000);
        let items = vec![
            item("aaaa1", "short one"),
            item("bbbb2", &big),
            item("cccc3", "short two"),
        ];
        let pack = build_context_pack(&items, 10, "View", PackFormat::Plain, PackBudget::Tokens1k);
        assert_eq!(pack.included_ids, vec!["aaaa1", "cccc3"]);
        assert_eq!(pack.omitted_for_budget, 1);
        assert!(!pack.payload.contains("xxx"));
        assert!(pack.char_count <= 4_000);
        assert_eq!(pack.not_included(), 8);
    }

    #[test]
    fn oversized_first_memory_is_included_with_a_flag() {
        let items = vec![item("aaaa1", &"y".repeat(9_000))];
        let pack = build_context_pack(&items, 1, "View", PackFormat::Plain, PackBudget::Tokens1k);
        assert_eq!(pack.included_count(), 1);
        assert!(pack.first_exceeds_budget);
        assert!(pack.payload.contains(&"y".repeat(9_000)));
    }

    #[test]
    fn json_pack_is_valid_and_carries_metadata() {
        let mut a = item("aaaa1", "Use \"PKCE\" everywhere");
        a.summary = "PKCE decision".to_string();
        let items = vec![a, item("bbbb2", "second")];
        let pack = build_context_pack(
            &items,
            2,
            "Pinned \"set\"",
            PackFormat::Json,
            PackBudget::Unlimited,
        );
        let parsed: Value = serde_json::from_str(&pack.payload).expect("valid json");
        assert_eq!(parsed["count"], 2);
        assert_eq!(parsed["source"], "Pinned \"set\"");
        assert_eq!(parsed["memories"][0]["citation"], "[mem:aaaa]");
        assert_eq!(parsed["memories"][0]["content"], "Use \"PKCE\" everywhere");
        assert_eq!(parsed["memories"][0]["summary"], "PKCE decision");
        assert_eq!(parsed["memories"][0]["tags"][0], "oauth");
        assert_eq!(parsed["memories"][1]["updated"], "2026-11-02");
    }

    #[test]
    fn markdown_and_citation_formats_render_expected_shape() {
        let items = vec![item("aaaa1", "Line one\nLine two")];
        let md = build_context_pack(
            &items,
            1,
            "Auth notes",
            PackFormat::Markdown,
            PackBudget::Unlimited,
        );
        assert!(
            md.payload
                .starts_with("# Auth notes\n\n_1 memory from MemOS_")
        );
        assert!(md.payload.contains("## [mem:aaaa] Line one Line two"));
        assert!(
            md.payload
                .contains("_fact · auth · #oauth · updated 2026-11-02_")
        );
        // Markdown keeps the original line breaks in the body.
        assert!(md.payload.ends_with("Line one\nLine two"));

        let cites =
            build_context_pack(&items, 1, "x", PackFormat::Citations, PackBudget::Unlimited);
        assert_eq!(
            cites.payload,
            "MemOS citations (1 memory)\n[mem:aaaa] Line one Line two"
        );
    }

    #[test]
    fn empty_source_yields_empty_payload() {
        let pack = build_context_pack(&[], 0, "x", PackFormat::Plain, PackBudget::Tokens2k);
        assert!(pack.payload.is_empty());
        assert_eq!(pack.included_count(), 0);
        assert!(!pack.first_exceeds_budget);
    }

    #[test]
    fn pin_toggle_keeps_order_and_caps() {
        let mut pins = Vec::new();
        assert!(toggle_pin(&mut pins, "a"));
        assert!(toggle_pin(&mut pins, "b"));
        assert!(!toggle_pin(&mut pins, "a"));
        assert_eq!(pins, vec!["b"]);
        for i in 0..PACK_PIN_LIMIT {
            toggle_pin(&mut pins, &format!("n{i}"));
        }
        assert_eq!(pins.len(), PACK_PIN_LIMIT);
        assert!(!toggle_pin(&mut pins, "overflow"));
    }
}
