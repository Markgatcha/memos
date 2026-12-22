use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use gpui::{
    AnyElement, ClipboardItem, Context, EventEmitter, FontWeight, InteractiveElement, IntoElement,
    MouseButton, ParentElement, Render, Role, ScrollHandle, SharedString,
    StatefulInteractiveElement, Styled, Task, Window, div, point, prelude::FluentBuilder, px,
};

use crate::core::model::{
    EdgeDirection, LinkedEdge, MemoryDetail, format_last_read, format_time_relative_and_absolute,
    format_timestamp_ms,
};
use crate::core::similar::Neighbors;
use crate::ui::views::kit::{ButtonKind, button};
use crate::ui::views::search_text::{SearchText, highlight_terms};
use crate::ui::views::{
    ThemePalette, UiIcon, render_ui_icon, render_vertical_scroll_overlay,
    resolved_mono_font_family, status_dot, tabular_nums, tooltip_view,
};

#[derive(Clone, Debug)]
pub enum DetailEvent {
    /// Look up the inspected memory's nearest neighbours on demand.
    Similar,
    /// Share the selected row's Markdown clipboard action.
    CopyMarkdown,
    SelectMemory(String),
    RevealInGraph(String),
    PreviewContext,
    TogglePin,
    /// Open the side-by-side comparison with the contradicting memory.
    Compare(String),
    EditSelected,
    ForgetSelected,
    /// Forget every memory from the same source (`memos forget --source`).
    ForgetSource(crate::core::model::SourceSelector),
    /// Open the picker to link this memory to another one (`memos link`).
    LinkSelected,
    /// Release the selected quarantined memory (`memos quarantine release`).
    ReleaseQuarantine(String),
    /// Make the version this memory superseded current again (`memos revert`).
    RevertToEarlier(String),
    Close,
}

/// Earlier and newer versions of a memory, read from its supersession edges.
#[derive(Debug, Default)]
pub struct VersionLinks<'a> {
    pub older: Vec<&'a LinkedEdge>,
    pub newer: Vec<&'a LinkedEdge>,
}

/// What the inspector says about a quarantined memory.
#[derive(Debug, PartialEq, Eq)]
pub struct QuarantineCallout {
    /// Held in the approval queue rather than flagged as unsafe.
    pub pending: bool,
    pub title: &'static str,
    /// Plain-language reasons; never the raw rule codes.
    pub reasons: Vec<String>,
    pub consequence: &'static str,
}

pub fn quarantine_callout(raw_reason: &str) -> QuarantineCallout {
    if raw_reason.trim() == "review:pending" {
        return QuarantineCallout {
            pending: true,
            title: "Waiting for approval",
            reasons: Vec::new(),
            consequence: "Agents won't recall it until you approve it in Review.",
        };
    }
    let mut reasons = crate::core::model::humanize_quarantine_reason(raw_reason);
    if reasons.is_empty() {
        reasons.push("Flagged by the write gate".to_string());
    }
    QuarantineCallout {
        pending: false,
        title: "Quarantined",
        reasons,
        consequence: "Agents won't recall it until it is released.",
    }
}

/// One line on where this version stands.
pub fn version_status(closed: bool, links: &VersionLinks<'_>) -> &'static str {
    if closed {
        "Not current: a newer version or a revert closed this one"
    } else if links.newer.is_empty() {
        "This is the current version"
    } else if links.newer.iter().all(|e| e.valid_to.is_some()) {
        "Current again: the newer version was reverted"
    } else {
        "A newer version exists"
    }
}

/// The SDK's `supersede()` links `old --temporal_precedes--> new`; older
/// stores may instead carry `new --supersedes--> old`. Newest first.
pub fn version_links(edges: &[LinkedEdge]) -> VersionLinks<'_> {
    let mut links = VersionLinks::default();
    for edge in edges {
        let peer_is_older = match (edge.relation.to_ascii_lowercase().as_str(), edge.direction) {
            ("temporal_precedes", EdgeDirection::Incoming) => true,
            ("temporal_precedes", EdgeDirection::Outgoing) => false,
            ("supersedes", EdgeDirection::Outgoing) => true,
            ("supersedes", EdgeDirection::Incoming) => false,
            _ => continue,
        };
        if peer_is_older {
            links.older.push(edge);
        } else {
            links.newer.push(edge);
        }
    }
    links.older.sort_by_key(|e| std::cmp::Reverse(e.created_at));
    links.newer.sort_by_key(|e| std::cmp::Reverse(e.created_at));
    links
}

pub fn is_sticky_header_visible(scroll_y: f32) -> bool {
    scroll_y >= 56.0
}

pub struct DetailView {
    pub(crate) similar: Option<Result<Neighbors, &'static str>>,
    detail: Option<MemoryDetail>,
    terms: Vec<String>,
    summary: Option<SearchText>,
    body: Vec<MarkdownBlock>,
    metadata_entries: Arc<Vec<(String, String)>>,
    tags_line: Option<SharedString>,
    entities_line: Option<SharedString>,
    loading: bool,
    error: Option<String>,
    copied_label: Option<&'static str>,
    details_expanded: bool,
    write_mode: bool,
    /// First click on Revert arms it; the second click confirms.
    revert_armed: bool,
    /// Same two-step confirm for releasing a quarantined memory into recall.
    release_armed: bool,
    scroll_handle: ScrollHandle,
    pinned_ids: Arc<HashSet<String>>,
    _copy_clear_task: Option<Task<()>>,
    theme: ThemePalette,
}

impl EventEmitter<DetailEvent> for DetailView {}

impl DetailView {
    pub fn new(theme: ThemePalette) -> Self {
        Self {
            similar: None,
            detail: None,
            terms: Vec::new(),
            summary: None,
            body: Vec::new(),
            metadata_entries: Arc::new(Vec::new()),
            tags_line: None,
            entities_line: None,
            loading: false,
            error: None,
            copied_label: None,
            details_expanded: false,
            write_mode: false,
            revert_armed: false,
            release_armed: false,
            scroll_handle: ScrollHandle::new(),
            pinned_ids: Arc::new(HashSet::new()),
            _copy_clear_task: None,
            theme,
        }
    }

    pub fn set_write_mode(&mut self, write_mode: bool, cx: &mut Context<Self>) {
        if self.write_mode != write_mode {
            self.write_mode = write_mode;
            cx.notify();
        }
    }

    pub fn set_pinned_ids(&mut self, ids: Arc<HashSet<String>>, cx: &mut Context<Self>) {
        self.pinned_ids = ids;
        cx.notify();
    }

    pub fn set_theme(&mut self, theme: ThemePalette, cx: &mut Context<Self>) {
        self.theme = theme;
        cx.notify();
    }

    pub fn set_loading(&mut self, loading: bool, cx: &mut Context<Self>) {
        self.loading = loading;
        cx.notify();
    }

    pub fn set_detail(&mut self, detail: Option<MemoryDetail>, cx: &mut Context<Self>) {
        self.refresh_detail(detail);
        cx.notify();
    }

    fn refresh_detail(&mut self, detail: Option<MemoryDetail>) {
        self.similar = None;
        let id_changed = self.detail.as_ref().map(|d| &d.id) != detail.as_ref().map(|d| &d.id);
        // A new snapshot may change links or counters without changing any
        // displayed text. Compare the inputs, not the update timestamp.
        let previous = self.detail.as_ref().filter(|_| !id_changed);
        let body_changed = if let Some(next) = &detail {
            if previous.is_none_or(|old| old.metadata_json != next.metadata_json) {
                self.metadata_entries = Arc::new(format_metadata_entries(&next.metadata_json));
            }
            if previous.is_none_or(|old| old.tags != next.tags) {
                self.tags_line =
                    (!next.tags.is_empty()).then(|| format!("#{}", next.tags.join("  #")).into());
            }
            if previous.is_none_or(|old| old.entities != next.entities) {
                self.entities_line =
                    (!next.entities.is_empty()).then(|| next.entities.join(", ").into());
            }
            previous.is_none_or(|old| old.content != next.content || old.summary != next.summary)
        } else {
            self.metadata_entries = Arc::default();
            self.tags_line = None;
            self.entities_line = None;
            id_changed
        };
        self.detail = detail;
        if body_changed {
            self.prepare_body();
        }
        self.loading = false;
        self.error = None;
        self.copied_label = None;
        if id_changed {
            // Refreshes of the same memory (reloads, the WAL watcher) must
            // not disarm a Revert the user is about to confirm.
            self.revert_armed = false;
            self.release_armed = false;
            self.scroll_handle.set_offset(point(px(0.), px(0.)));
        }
    }

    pub fn set_search_query(&mut self, query: &str, cx: &mut Context<Self>) {
        let terms = highlight_terms(query);
        if self.terms != terms {
            self.terms = terms;
            self.prepare_body();
            cx.notify();
        }
    }

    // Scrolling triggers a render on every tick. Parse Markdown and wrap
    // long tokens once per selection or completed search, never per frame.
    fn prepare_body(&mut self) {
        self.summary = None;
        self.body.clear();
        let Some(detail) = &self.detail else { return };
        let body = if detail.content.trim().is_empty() {
            &detail.summary
        } else {
            if !detail.summary.trim().is_empty() && detail.summary.trim() != detail.content.trim() {
                self.summary = Some(SearchText::new(
                    wrap_unbroken_tokens(&detail.summary, 38),
                    &self.terms,
                ));
            }
            &detail.content
        };
        self.body = parse_markdown_blocks(body, &self.terms);
    }

    fn similar_section(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        let mut section = div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .min_w(px(0.))
            .text_size(theme.reading(12.))
            .text_color(theme.text_secondary)
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(px(6.))
                    .child(
                        button(
                            "detail-similar",
                            "Similar memories",
                            ButtonKind::Secondary,
                            &theme,
                        )
                        .on_click(cx.listener(|_, _, _, cx| cx.emit(DetailEvent::Similar))),
                    )
                    .child(
                        button(
                            "detail-markdown",
                            "Copy Markdown",
                            ButtonKind::Subtle,
                            &theme,
                        )
                        .on_click(cx.listener(|_, _, _, cx| cx.emit(DetailEvent::CopyMarkdown))),
                    ),
            );
        match &self.similar {
            None => {}
            Some(Err(message)) => section = section.child(*message),
            Some(Ok(data)) => {
                section = section.child(format!("{} / {} dimensions", data.model, data.dimensions));
                if data.hits.is_empty() {
                    section =
                        section.child("No other live memories in this namespace use this model.");
                }
                for (ix, hit) in data.hits.iter().enumerate() {
                    let id = hit.id.clone();
                    let label = format!("{:.2}  {}", hit.score, hit.preview);
                    section = section.child(
                        div()
                            .id(("similar-peer", ix))
                            .focusable()
                            .role(Role::Button)
                            .aria_label(label.clone())
                            .cursor_pointer()
                            .text_color(theme.accent)
                            .truncate()
                            .py(px(4.))
                            .hover(|s| s.underline())
                            .focus_visible(move |s| s.border_1().border_color(theme.accent))
                            .on_click(cx.listener(move |_, _, _, cx| {
                                cx.emit(DetailEvent::SelectMemory(id.clone()))
                            }))
                            .child(label),
                    );
                }
            }
        }
        section.into_any_element()
    }

    fn copy_content(&mut self, cx: &mut Context<Self>) {
        if let Some(detail) = &self.detail {
            cx.write_to_clipboard(ClipboardItem::new_string(detail.content.clone()));
            self.flash_copied("Copied content", cx);
        }
    }

    pub fn detail(&self) -> Option<&MemoryDetail> {
        self.detail.as_ref()
    }

    pub fn set_error(&mut self, err: Option<String>, cx: &mut Context<Self>) {
        self.error = err;
        self.loading = false;
        cx.notify();
    }

    fn flash_copied(&mut self, label: &'static str, cx: &mut Context<Self>) {
        self.copied_label = Some(label);
        cx.notify();
        self._copy_clear_task = Some(cx.spawn(async move |this, cx| {
            cx.background_executor()
                .timer(Duration::from_millis(1600))
                .await;
            let _ = this.update(cx, |view, cx| {
                view.copied_label = None;
                cx.notify();
            });
        }));
    }

    fn render_meta_row(&self, key: &str, value: String, monospace: bool) -> AnyElement {
        let wrapped = wrap_unbroken_tokens(&value, 32);
        self.render_meta_row_text(key, &wrapped, monospace)
    }

    /// Same as [`Self::render_meta_row`] for values that are already wrapped.
    fn render_meta_row_text(&self, key: &str, wrapped: &str, monospace: bool) -> AnyElement {
        let theme = self.theme;
        let val_el = div()
            .flex_1()
            .min_w(px(0.))
            .overflow_hidden()
            .text_size(theme.reading(12.))
            .line_height(theme.reading(17.))
            .text_color(theme.text_primary)
            .when(monospace, |el| {
                el.font_family(crate::ui::views::kit::MONO_FONT)
            })
            .child(SharedString::from(wrapped.to_string()));

        div()
            .w_full()
            .min_w(px(0.))
            .flex()
            .items_start()
            .gap(px(10.))
            .child(
                div()
                    .w(px(96.))
                    .flex_shrink_0()
                    .truncate()
                    .text_size(px(12.))
                    .line_height(px(17.))
                    .text_color(theme.text_muted)
                    .child(SharedString::from(key.to_string())),
            )
            .child(val_el)
            .into_any_element()
    }

    fn render_time_row(&self, key: &str, value: String) -> AnyElement {
        let theme = self.theme;
        div()
            .w_full()
            .min_w(px(0.))
            .flex()
            .items_start()
            .gap(px(10.))
            .child(
                div()
                    .w(px(96.))
                    .flex_shrink_0()
                    .truncate()
                    .text_size(px(12.))
                    .line_height(px(18.))
                    .text_color(theme.text_muted)
                    .child(SharedString::from(key.to_string())),
            )
            .child(
                div()
                    .flex_1()
                    .min_w(px(0.))
                    .overflow_hidden()
                    .text_size(px(13.))
                    .line_height(px(18.))
                    .font_features(tabular_nums())
                    .text_color(theme.text_primary)
                    .child(SharedString::from(value)),
            )
            .into_any_element()
    }
}

pub fn build_detail_time_rows(detail: &MemoryDetail, now_ms: i64) -> Vec<(&'static str, String)> {
    let mut rows = vec![
        (
            "Created",
            format_time_relative_and_absolute(detail.created_at, now_ms),
        ),
        (
            "Updated",
            format_time_relative_and_absolute(detail.updated_at, now_ms),
        ),
        ("Last read", format_last_read(detail.last_accessed, now_ms)),
        ("Reads", detail.access_count.to_string()),
    ];
    if let Some(ts) = detail.expires_at {
        rows.push(("Expires", format_time_relative_and_absolute(ts, now_ms)));
    }
    if let Some(ts) = detail.valid_from {
        rows.push(("Valid from", format_time_relative_and_absolute(ts, now_ms)));
    }
    if let Some(ts) = detail.valid_to {
        rows.push(("Valid to", format_time_relative_and_absolute(ts, now_ms)));
    }
    rows
}

fn wrap_unbroken_tokens(text: &str, max_run: usize) -> String {
    if max_run < 8 || text.len() <= max_run {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len() + 8);
    for (line_ix, line) in text.split('\n').enumerate() {
        if line_ix > 0 {
            out.push('\n');
        }
        let mut run_len = 0usize;
        for ch in line.chars() {
            if ch.is_whitespace() {
                out.push(ch);
                run_len = 0;
                continue;
            }
            out.push(ch);
            run_len += 1;
            if run_len >= max_run
                || (run_len >= max_run.saturating_sub(8)
                    && matches!(ch, '/' | '\\' | ',' | ':' | ';' | '&' | '=' | '?'))
            {
                out.push('\n');
                run_len = 0;
            }
        }
    }
    out
}

fn format_metadata_entries(raw: &str) -> Vec<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "{}" {
        return Vec::new();
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return vec![("raw".to_string(), wrap_unbroken_tokens(trimmed, 32))];
    };
    let Some(obj) = val.as_object() else {
        let pretty = serde_json::to_string_pretty(&val).unwrap_or_else(|_| trimmed.to_string());
        return vec![("value".to_string(), wrap_unbroken_tokens(&pretty, 32))];
    };
    obj.iter()
        .take(40)
        .map(|(k, v)| {
            let formatted = match v {
                serde_json::Value::Null => "null".to_string(),
                serde_json::Value::Bool(b) => b.to_string(),
                serde_json::Value::Number(n) => n.to_string(),
                serde_json::Value::String(s) => s.clone(),
                serde_json::Value::Array(arr) => {
                    let all_scalar = arr.iter().all(|item| {
                        matches!(
                            item,
                            serde_json::Value::String(_)
                                | serde_json::Value::Number(_)
                                | serde_json::Value::Bool(_)
                        )
                    });
                    if all_scalar && arr.len() <= 12 {
                        arr.iter()
                            .map(|item| match item {
                                serde_json::Value::String(s) => s.clone(),
                                other => other.to_string(),
                            })
                            .collect::<Vec<_>>()
                            .join(", ")
                    } else {
                        serde_json::to_string_pretty(v).unwrap_or_else(|_| v.to_string())
                    }
                }
                serde_json::Value::Object(_) => {
                    serde_json::to_string_pretty(v).unwrap_or_else(|_| v.to_string())
                }
            };
            (k.clone(), wrap_unbroken_tokens(&formatted, 32))
        })
        .collect()
}

/// One-line summary under the inspector header: where the memory lives, how
/// fresh it is, and how much it is trusted. Built once per render from
/// already-loaded fields; no parsing.
pub fn detail_meta_strip(detail: &MemoryDetail, now_ms: i64) -> String {
    let mut parts: Vec<String> = Vec::with_capacity(5);
    let ns = detail.namespace.trim();
    if !ns.is_empty() {
        parts.push(ns.to_string());
    }
    let updated = if detail.updated_at > 0 {
        detail.updated_at
    } else {
        detail.created_at
    };
    if updated > 0 {
        parts.push(format!(
            "updated {} ago",
            crate::core::model::format_relative_age(updated, now_ms)
        ));
    }
    parts.push(format!(
        "trust {:.0}%",
        (detail.trust_score.clamp(0.0, 1.0) * 100.0).round()
    ));
    if !detail.contradictions.is_empty() {
        let n = detail.contradictions.len();
        parts.push(if n == 1 {
            "1 conflict".to_string()
        } else {
            format!("{n} conflicts")
        });
    }
    if detail.access_count > 0 {
        parts.push(format!("read {}×", detail.access_count));
    }
    parts.join(" · ")
}

fn copy_icon(theme: ThemePalette) -> AnyElement {
    render_ui_icon(UiIcon::Copy, 16.0, theme.text_primary)
}

fn cite_icon(theme: ThemePalette) -> AnyElement {
    render_ui_icon(UiIcon::Citation, 16.0, theme.text_primary)
}

fn graph_icon(theme: ThemePalette) -> AnyElement {
    render_ui_icon(UiIcon::RevealInGraph, 16.0, theme.text_primary)
}

impl Render for DetailView {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = self.theme;
        let container = div()
            .w_full()
            .min_w(px(0.))
            .h_full()
            .overflow_hidden()
            .bg(theme.bg_panel)
            .border_l_1()
            .border_color(theme.border_subtle)
            .flex()
            .flex_col();

        if let Some(err) = &self.error {
            return container
                .child(
                    div()
                        .h(px(44.))
                        .px(px(16.))
                        .border_b_1()
                        .border_color(theme.border_subtle)
                        .flex()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(13.))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(theme.danger)
                                .child("Error"),
                        )
                        .child(
                            div()
                                .id("detail-close-err")
                                .focusable()
                                .cursor_pointer()
                                .w(px(28.))
                                .h(px(28.))
                                .rounded(px(6.))
                                .hover(move |s| s.bg(theme.bg_elevated))
                                .focus_visible(move |s| s.border_1().border_color(theme.accent))
                                .flex()
                                .items_center()
                                .justify_center()
                                .child(render_ui_icon(UiIcon::Close, 14.0, theme.text_secondary))
                                .on_click(cx.listener(|_, _, _, cx| {
                                    cx.emit(DetailEvent::Close);
                                })),
                        ),
                )
                .child(
                    div()
                        .p(px(16.))
                        .text_size(px(13.))
                        .text_color(theme.text_muted)
                        .child(err.clone()),
                )
                .into_any_element();
        }

        let Some(detail) = self.detail.as_ref() else {
            return container
                .child(
                    div()
                        .flex_1()
                        .p(px(20.))
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_size(px(13.))
                        .text_color(theme.text_muted)
                        .child(if self.loading {
                            "Loading memory…"
                        } else {
                            "Select a memory to inspect"
                        }),
                )
                .into_any_element();
        };

        let citation_to_copy = detail.citation_token.clone();
        let reveal_id = detail.id.clone();

        let header_status: SharedString = if let Some(copied) = self.copied_label {
            copied.into()
        } else {
            format!("{} · {}", detail.node_type, detail.short_id).into()
        };
        let is_pinned = self.pinned_ids.contains(&detail.id);
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let meta_strip: SharedString = detail_meta_strip(detail, now_ms).into();
        let header_status_color = if self.copied_label.is_some() {
            theme.success
        } else {
            theme.text_muted
        };

        let contradiction_rows: Vec<AnyElement> = detail
            .contradictions
            .iter()
            .enumerate()
            .map(|(ix, c)| {
                let peer_id = c.peer_id.clone();
                let compare_id = c.peer_id.clone();
                let open_aria: SharedString = format!(
                    "Open contradicting memory {}: {}",
                    c.peer_short_id, c.status
                )
                .into();
                let header: SharedString = format!(
                    "{} · {}",
                    crate::ui::views::brief::format_contradiction_status_label(&c.status),
                    c.peer_short_id
                )
                .into();
                let preview: SharedString = c.peer_preview.clone().into();
                div()
                    .w_full()
                    .min_w(px(0.))
                    .pl(px(10.))
                    .border_l_2()
                    .border_color(theme.danger)
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .gap(px(8.))
                            .child(
                                div()
                                    .text_size(px(12.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(theme.danger)
                                    .child(header),
                            )
                            .child(
                                crate::ui::views::kit::button(
                                    ("detail-compare", ix),
                                    "Compare",
                                    crate::ui::views::kit::ButtonKind::Secondary,
                                    &theme,
                                )
                                .h(px(24.))
                                .text_size(px(12.))
                                .on_click(cx.listener(
                                    move |_, _, _, cx| {
                                        cx.emit(DetailEvent::Compare(compare_id.clone()));
                                    },
                                )),
                            ),
                    )
                    .child(
                        div()
                            .id(("detail-contradiction", ix))
                            .focusable()
                            .cursor_pointer()
                            .role(Role::Link)
                            .aria_label(open_aria)
                            .rounded(px(4.))
                            .text_size(px(13.))
                            .line_height(px(18.))
                            .text_color(theme.text_primary)
                            .hover(move |s| s.text_color(theme.accent))
                            .focus_visible(move |s| s.bg(theme.bg_hover))
                            .on_click(cx.listener(move |_, _, _, cx| {
                                cx.emit(DetailEvent::SelectMemory(peer_id.clone()));
                            }))
                            .child(preview),
                    )
                    .into_any_element()
            })
            .collect();

        let edge_rows: Vec<AnyElement> = detail
            .edges
            .iter()
            .enumerate()
            .map(|(ix, edge)| {
                let peer_id = edge.peer_id.clone();
                let arrow = match edge.direction {
                    EdgeDirection::Outgoing => "→",
                    EdgeDirection::Incoming => "←",
                };
                let rel_label: SharedString = if edge.peer_type.is_empty() {
                    format!("{arrow} {}", edge.relation).into()
                } else {
                    format!("{arrow} {} · {}", edge.relation, edge.peer_type).into()
                };
                let preview: SharedString = edge.peer_preview.clone().into();
                div()
                    .id(("detail-edge", ix))
                    .focusable()
                    .cursor_pointer()
                    .w_full()
                    .p(px(10.))
                    .rounded(px(6.))
                    .bg(theme.bg_elevated)
                    .hover(move |s| s.bg(theme.bg_selected))
                    .focus_visible(move |s| s.border_1().border_color(theme.accent))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(DetailEvent::SelectMemory(peer_id.clone()));
                    }))
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .child(
                        div()
                            .text_size(px(12.))
                            .text_color(theme.text_muted)
                            .child(rel_label),
                    )
                    .child(
                        div()
                            .text_size(px(13.))
                            .line_height(px(18.))
                            .text_color(theme.text_primary)
                            .truncate()
                            .child(preview),
                    )
                    .into_any_element()
            })
            .collect();

        let metadata_entries = self.metadata_entries.clone();
        let tags_line: Option<SharedString> = self.tags_line.clone();
        let entities_line: Option<SharedString> = self.entities_line.clone();
        let sticky_scroll_y = (-self.scroll_handle.offset().y.as_f32()).max(0.0);
        let show_sticky_header = is_sticky_header_visible(sticky_scroll_y);
        let sticky_short_id: SharedString = detail.short_id.clone().into();
        let sticky_type: SharedString = detail.node_type.clone().into();
        let sticky_type_color = theme.type_color(&detail.node_type);
        let sticky_citation_copy = citation_to_copy.clone();

        container
            .child(
                div()
                    .h(px(44.))
                    .px(px(16.))
                    .border_b_1()
                    .border_color(theme.border_subtle)
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(0.))
                            .text_size(px(12.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(header_status_color)
                            .truncate()
                            .child(header_status),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(4.))
                            .flex_shrink_0()
                            .child(
                                div()
                                    .id("btn-pin-memory")
                                    .focusable()
                                    .role(Role::Button)
                                    .aria_label(if is_pinned {
                                        "Unpin from context pack"
                                    } else {
                                        "Pin to context pack"
                                    })
                                    .tooltip(tooltip_view(
                                        if is_pinned {
                                            "Pinned to the context pack (P)"
                                        } else {
                                            "Pin to the context pack (P)"
                                        },
                                        theme,
                                    ))
                                    .cursor_pointer()
                                    .h(px(26.))
                                    .px(px(8.))
                                    .rounded(px(6.))
                                    .border_1()
                                    .border_color(if is_pinned {
                                        theme.accent
                                    } else {
                                        gpui::transparent_black()
                                    })
                                    .hover(move |s| s.bg(theme.bg_elevated))
                                    .focus_visible(move |s| s.border_color(theme.accent))
                                    .flex()
                                    .items_center()
                                    .text_size(px(12.))
                                    .text_color(if is_pinned {
                                        theme.accent
                                    } else {
                                        theme.text_secondary
                                    })
                                    .on_click(cx.listener(|_, _, _, cx| {
                                        cx.emit(DetailEvent::TogglePin);
                                    }))
                                    .child(if is_pinned { "Pinned" } else { "Pin" }),
                            )
                            .child(
                                div()
                                    .id("btn-context-preview")
                                    .focusable()
                                    .role(Role::Button)
                                    .aria_label("Context pack for this memory")
                                    .tooltip(tooltip_view(
                                        "What your AI receives for this memory (C)",
                                        theme,
                                    ))
                                    .cursor_pointer()
                                    .h(px(26.))
                                    .px(px(8.))
                                    .rounded(px(6.))
                                    .border_1()
                                    .border_color(gpui::transparent_black())
                                    .hover(move |s| s.bg(theme.bg_elevated))
                                    .focus_visible(move |s| s.border_color(theme.accent))
                                    .flex()
                                    .items_center()
                                    .text_size(px(12.))
                                    .text_color(theme.text_secondary)
                                    .on_click(cx.listener(|_, _, _, cx| {
                                        cx.emit(DetailEvent::PreviewContext);
                                    }))
                                    .child("Context"),
                            )
                            .child(
                                div()
                                    .id("btn-copy-content")
                                    .focusable()
                                    .role(Role::Button)
                                    .aria_label("Copy content")
                                    .tooltip(tooltip_view("Copy content", theme))
                                    .cursor_pointer()
                                    .w(px(28.))
                                    .h(px(28.))
                                    .rounded(px(6.))
                                    .hover(move |s| s.bg(theme.bg_elevated))
                                    .focus_visible(move |s| s.border_1().border_color(theme.accent))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.copy_content(cx);
                                    }))
                                    .child(copy_icon(theme)),
                            )
                            .child(
                                div()
                                    .id("btn-copy-citation")
                                    .focusable()
                                    .cursor_pointer()
                                    .role(Role::Button)
                                    .aria_label("Copy citation")
                                    .tooltip(tooltip_view("Copy citation", theme))
                                    .w(px(28.))
                                    .h(px(28.))
                                    .rounded(px(6.))
                                    .hover(move |s| s.bg(theme.bg_elevated))
                                    .focus_visible(move |s| s.border_1().border_color(theme.accent))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        cx.write_to_clipboard(ClipboardItem::new_string(
                                            citation_to_copy.clone(),
                                        ));
                                        this.flash_copied("Copied citation", cx);
                                    }))
                                    .child(cite_icon(theme)),
                            )
                            .child(
                                div()
                                    .id("btn-reveal-graph")
                                    .focusable()
                                    .cursor_pointer()
                                    .role(Role::Button)
                                    .aria_label("Reveal in graph")
                                    .tooltip(tooltip_view("Reveal in graph", theme))
                                    .w(px(28.))
                                    .h(px(28.))
                                    .rounded(px(6.))
                                    .hover(move |s| s.bg(theme.bg_elevated))
                                    .focus_visible(move |s| s.border_1().border_color(theme.accent))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .on_click(cx.listener(move |_, _, _, cx| {
                                        cx.emit(DetailEvent::RevealInGraph(reveal_id.clone()));
                                    }))
                                    .child(graph_icon(theme)),
                            )
                            .child(
                                div()
                                    .id("btn-close-detail")
                                    .focusable()
                                    .cursor_pointer()
                                    .role(Role::Button)
                                    .aria_label("Close details")
                                    .tooltip(tooltip_view("Close details (Esc)", theme))
                                    .w(px(28.))
                                    .h(px(28.))
                                    .rounded(px(6.))
                                    .hover(move |s| s.bg(theme.bg_elevated))
                                    .focus_visible(move |s| s.border_1().border_color(theme.accent))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .child(render_ui_icon(
                                        UiIcon::Close,
                                        14.0,
                                        theme.text_secondary,
                                    ))
                                    .on_click(cx.listener(|_, _, _, cx| {
                                        cx.emit(DetailEvent::Close);
                                    })),
                            ),
                    ),
            )
            .child(
                div()
                    .flex_shrink_0()
                    .px(px(16.))
                    .py(px(6.))
                    .border_b_1()
                    .border_color(theme.border_subtle)
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .font_features(tabular_nums())
                    .text_color(theme.text_muted)
                    .truncate()
                    .child(meta_strip),
            )
            .child({
                let scroll_handle = self.scroll_handle.clone();
                div()
                    .relative()
                    .w_full()
                    .flex_1()
                    .min_w(px(0.))
                    .min_h(px(0.))
                    .child(
                        div()
                            .id("detail-scroll")
                            .track_scroll(&self.scroll_handle)
                            .on_scroll(cx.listener(|_, _, _, cx| cx.notify()))
                            .w_full()
                            .h_full()
                            .min_w(px(0.))
                            .min_h(px(0.))
                            .overflow_y_scroll()
                            .overflow_x_hidden()
                            .px(px(16.))
                            .py(px(16.))
                            .when(show_sticky_header, |el| el.pt(px(52.)))
                            .flex()
                            .flex_col()
                            .gap(px(16.))
                            .when(detail.quarantined, |el| {
                                let raw = detail.quarantine_reason.clone().unwrap_or_default();
                                let callout = quarantine_callout(&raw);
                                let (fg, bg) = if callout.pending {
                                    (theme.warning, theme.warning_soft)
                                } else {
                                    (theme.danger, theme.danger_soft)
                                };
                                el.child(
                                    div()
                                        .id("detail-quarantine-callout")
                                        .w_full()
                                        .min_w(px(0.))
                                        .p(px(10.))
                                        .rounded(px(6.))
                                        .bg(bg)
                                        .flex()
                                        .flex_col()
                                        .gap(px(3.))
                                        .child(
                                            div()
                                                .text_size(px(12.))
                                                .font_weight(FontWeight::MEDIUM)
                                                .text_color(fg)
                                                .child(callout.title),
                                        )
                                        .children(callout.reasons.into_iter().map(|reason| {
                                            div()
                                                .w_full()
                                                .min_w(px(0.))
                                                .text_size(px(13.))
                                                .line_height(px(18.))
                                                .text_color(theme.text_primary)
                                                .child(SharedString::from(reason))
                                        }))
                                        .child(
                                            div()
                                                .text_size(px(12.))
                                                .line_height(px(17.))
                                                .text_color(theme.text_secondary)
                                                .child(callout.consequence),
                                        )
                                        .when(!callout.pending && !raw.trim().is_empty(), |c| {
                                            c.child(
                                                div()
                                                    .w_full()
                                                    .min_w(px(0.))
                                                    .pt(px(2.))
                                                    .text_size(px(11.))
                                                    .line_height(px(15.))
                                                    .font_family(super::kit::MONO_FONT)
                                                    .text_color(theme.text_muted)
                                                    .child(SharedString::from(
                                                        wrap_unbroken_tokens(
                                                            &raw.replace(';', "; "),
                                                            44,
                                                        ),
                                                    )),
                                            )
                                        }),
                                )
                            })
                            .when_some(self.summary.as_ref(), |el, summary| {
                                el.child(
                                    div()
                                        .w_full()
                                        .min_w(px(0.))
                                        .text_size(theme.reading(13.))
                                        .line_height(theme.reading(18.))
                                        .font_weight(FontWeight::MEDIUM)
                                        .text_color(theme.text_secondary)
                                        .child(summary.render(theme)),
                                )
                            })
                            .child(
                                div()
                                    .id("detail-content-body")
                                    .w_full()
                                    .min_w(px(0.))
                                    .flex()
                                    .flex_col()
                                    .gap(px(8.))
                                    .when(self.body.is_empty(), |el| {
                                        el.text_size(theme.reading(15.))
                                            .line_height(theme.reading(22.))
                                            .text_color(theme.text_muted)
                                            .child("(No memory content recorded)")
                                    })
                                    .children(render_markdown_body(&self.body, theme, cx)),
                            )
                            .child(self.similar_section(cx))
                            .when_some(tags_line, |el, tags| {
                                el.child(
                                    div()
                                        .text_size(px(12.))
                                        .line_height(px(17.))
                                        .text_color(theme.text_muted)
                                        .child(tags),
                                )
                            })
                            .when_some(entities_line, |el, entities| {
                                el.child(
                                    div()
                                        .flex()
                                        .flex_col()
                                        .gap(px(4.))
                                        .child(
                                            div()
                                                .text_size(px(12.))
                                                .font_weight(FontWeight::MEDIUM)
                                                .text_color(theme.text_muted)
                                                .child("Entities"),
                                        )
                                        .child(
                                            div()
                                                .text_size(px(13.))
                                                .line_height(px(18.))
                                                .text_color(theme.text_secondary)
                                                .child(entities),
                                        ),
                                )
                            })
                            .when(self.write_mode, |el| {
                                el.child(
                                    div()
                                        .flex()
                                        .items_center()
                                        .gap(px(8.))
                                        .child(
                                            crate::ui::views::kit::button(
                                                "btn-edit-memory",
                                                "Edit",
                                                crate::ui::views::kit::ButtonKind::Secondary,
                                                &theme,
                                            )
                                            .tooltip(tooltip_view(
                                                "Saves a new version that supersedes this one",
                                                theme,
                                            ))
                                            .on_click(
                                                cx.listener(|_, _, _, cx| {
                                                    cx.emit(DetailEvent::EditSelected);
                                                }),
                                            ),
                                        )
                                        .child(
                                            crate::ui::views::kit::button(
                                                "btn-forget-memory",
                                                "Forget…",
                                                crate::ui::views::kit::ButtonKind::Subtle,
                                                &theme,
                                            )
                                            .tooltip(tooltip_view(
                                                "Asks for confirmation first",
                                                theme,
                                            ))
                                            .on_click(
                                                cx.listener(|_, _, _, cx| {
                                                    cx.emit(DetailEvent::ForgetSelected);
                                                }),
                                            ),
                                        )
                                        .when_some(
                                            crate::core::model::memory_source_selector(
                                                &detail.metadata_json,
                                            ),
                                            |row, selector| {
                                                let tip: SharedString = format!(
                                                    "Forget every memory from {}. Shows the count first.",
                                                    selector.label
                                                )
                                                .into();
                                                row.child(
                                                    crate::ui::views::kit::button(
                                                        "btn-forget-source",
                                                        "Forget source…",
                                                        crate::ui::views::kit::ButtonKind::Subtle,
                                                        &theme,
                                                    )
                                                    .tooltip(tooltip_view(tip, theme))
                                                    .on_click(cx.listener(
                                                        move |_, _, _, cx| {
                                                            cx.emit(DetailEvent::ForgetSource(
                                                                selector.clone(),
                                                            ));
                                                        },
                                                    )),
                                                )
                                            },
                                        )
                                        .children(self.render_version_actions(detail, cx)),
                                )
                            })
                            .children(self.render_versions_section(detail, cx))
                            .child(self.render_receipts_section(detail, cx))
                            .when(!contradiction_rows.is_empty(), |el| {
                                el.child(
                                    div()
                                        .flex()
                                        .flex_col()
                                        .gap(px(8.))
                                        .child(
                                            div()
                                                .text_size(px(12.))
                                                .font_weight(FontWeight::MEDIUM)
                                                .text_color(theme.text_muted)
                                                .child(format!(
                                                    "Contradictions ({})",
                                                    contradiction_rows.len()
                                                )),
                                        )
                                        .children(contradiction_rows),
                                )
                            })
                            .when(!edge_rows.is_empty(), |el| {
                                el.child(
                                    div()
                                        .flex()
                                        .flex_col()
                                        .gap(px(8.))
                                        .child(
                                            div()
                                                .text_size(px(12.))
                                                .font_weight(FontWeight::MEDIUM)
                                                .text_color(theme.text_muted)
                                                .child(format!(
                                                    "Connections ({})",
                                                    edge_rows.len()
                                                )),
                                        )
                                        .children(edge_rows),
                                )
                            })
                            .child(
                                div()
                                    .border_t_1()
                                    .border_color(theme.border_subtle)
                                    .pt(px(12.))
                                    .flex()
                                    .flex_col()
                                    .gap(px(10.))
                                    .child(
                                        div()
                                            .id("btn-toggle-details")
                                            .focusable()
                                            .cursor_pointer()
                                            .role(Role::Button)
                                            .aria_label("Toggle technical details")
                                            .aria_expanded(self.details_expanded)
                                            .h(px(28.))
                                            .rounded(px(6.))
                                            .hover(move |s| s.bg(theme.bg_elevated))
                                            .focus_visible(move |s| {
                                                s.border_1().border_color(theme.accent)
                                            })
                                            .px(px(4.))
                                            .flex()
                                            .items_center()
                                            .justify_between()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.details_expanded = !this.details_expanded;
                                                cx.notify();
                                            }))
                                            .child(
                                                div()
                                                    .text_size(px(13.))
                                                    .font_weight(FontWeight::MEDIUM)
                                                    .text_color(theme.text_primary)
                                                    .child("Details"),
                                            )
                                            .child(render_ui_icon(
                                                if self.details_expanded {
                                                    UiIcon::ChevronDown
                                                } else {
                                                    UiIcon::ChevronRight
                                                },
                                                12.0,
                                                theme.text_muted,
                                            )),
                                    )
                                    .when(self.details_expanded, |col| {
                                        col.child(
                                            div()
                                                .flex()
                                                .flex_col()
                                                .gap(px(6.))
                                                .child(self.render_meta_row(
                                                    "ID",
                                                    detail.id.clone(),
                                                    true,
                                                ))
                                                .child(self.render_meta_row(
                                                    "Citation",
                                                    detail.citation_token.clone(),
                                                    true,
                                                ))
                                                .child(self.render_meta_row(
                                                    "Namespace",
                                                    detail.namespace.clone(),
                                                    false,
                                                ))
                                                .child(self.render_meta_row(
                                                    "Provenance",
                                                    detail.provenance.clone(),
                                                    false,
                                                ))
                                                .child(self.render_meta_row(
                                                    "Importance",
                                                    format!("{:.2}", detail.importance),
                                                    false,
                                                ))
                                                .child(self.render_meta_row(
                                                    "Trust",
                                                    format!("{:.2}", detail.trust_score),
                                                    false,
                                                ))
                                                .when_some(detail.confidence, |el, c| {
                                                    el.child(self.render_meta_row(
                                                        "Confidence",
                                                        format!("{c:.2}"),
                                                        false,
                                                    ))
                                                })
                                                .child(self.render_meta_row(
                                                    "Pool",
                                                    detail.pool.clone(),
                                                    false,
                                                ))
                                                .when(!detail.harness.is_empty(), |el| {
                                                    el.child(self.render_meta_row(
                                                        "Harness",
                                                        detail.harness.clone(),
                                                        false,
                                                    ))
                                                })
                                                .child(self.render_meta_row(
                                                    "Source",
                                                    detail.source.clone(),
                                                    false,
                                                ))
                                                .child({
                                                    let now_ms = SystemTime::now()
                                                        .duration_since(UNIX_EPOCH)
                                                        .map(|d| d.as_millis() as i64)
                                                        .unwrap_or(0);
                                                    let time_rows =
                                                        build_detail_time_rows(detail, now_ms);
                                                    div()
                                                        .w_full()
                                                        .min_w(px(0.))
                                                        .mt(px(4.))
                                                        .p(px(10.))
                                                        .rounded(px(6.))
                                                        .bg(theme.bg_sunken)
                                                        .border_1()
                                                        .border_color(theme.border_subtle)
                                                        .flex()
                                                        .flex_col()
                                                        .gap(px(6.))
                                                        .child(
                                                            div()
                                                                .text_size(px(11.))
                                                                .font_weight(FontWeight::MEDIUM)
                                                                .text_color(theme.text_muted)
                                                                .child("Time"),
                                                        )
                                                        .children(time_rows.into_iter().map(
                                                            |(k, v)| self.render_time_row(k, v),
                                                        ))
                                                })
                                                .when(!metadata_entries.is_empty(), |el| {
                                                    el.child(
                                                        div()
                                                            .w_full()
                                                            .min_w(px(0.))
                                                            .mt(px(4.))
                                                            .p(px(10.))
                                                            .rounded(px(6.))
                                                            .bg(theme.bg_sunken)
                                                            .border_1()
                                                            .border_color(theme.border_subtle)
                                                            .flex()
                                                            .flex_col()
                                                            .gap(px(6.))
                                                            .child(
                                                                div()
                                                                    .text_size(px(11.))
                                                                    .font_weight(FontWeight::MEDIUM)
                                                                    .text_color(theme.text_muted)
                                                                    .child("Metadata"),
                                                            )
                                                            .children(metadata_entries.iter().map(
                                                                |(k, v)| {
                                                                    self.render_meta_row_text(
                                                                        k, v, true,
                                                                    )
                                                                },
                                                            )),
                                                    )
                                                }),
                                        )
                                    }),
                            ),
                    )
                    .child(render_vertical_scroll_overlay(
                        scroll_handle,
                        theme.bg_panel,
                        theme,
                    ))
                    .when(show_sticky_header, |wrapper| {
                        wrapper.child(
                            div()
                                .id("detail-sticky-header")
                                .absolute()
                                .top(px(0.))
                                .left(px(0.))
                                .right(px(0.))
                                .h(px(40.))
                                .px(px(16.))
                                .bg(theme.bg_panel)
                                .border_b_1()
                                .border_color(theme.border)
                                .cursor_pointer()
                                .tooltip(tooltip_view("Click to scroll to top", theme))
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.scroll_handle.set_offset(point(px(0.), px(0.)));
                                    cx.notify();
                                }))
                                .flex()
                                .items_center()
                                .justify_between()
                                .gap(px(8.))
                                .child(
                                    div()
                                        .flex_1()
                                        .min_w(px(0.))
                                        .flex()
                                        .items_center()
                                        .gap(px(8.))
                                        .child(
                                            div()
                                                .px(px(6.))
                                                .py(px(2.))
                                                .rounded(px(4.))
                                                .bg(theme.bg_elevated)
                                                .border_1()
                                                .border_color(theme.border_subtle)
                                                .flex()
                                                .items_center()
                                                .gap(px(5.))
                                                .flex_shrink_0()
                                                .child(status_dot(sticky_type_color))
                                                .child(
                                                    div()
                                                        .text_size(px(11.))
                                                        .text_color(theme.text_secondary)
                                                        .child(sticky_type),
                                                ),
                                        )
                                        .child(
                                            div()
                                                .font_family(crate::ui::views::kit::MONO_FONT)
                                                .text_size(px(12.))
                                                .font_weight(FontWeight::MEDIUM)
                                                .text_color(theme.text_primary)
                                                .truncate()
                                                .child(sticky_short_id),
                                        ),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .items_center()
                                        .gap(px(4.))
                                        .flex_shrink_0()
                                        .child(
                                            div()
                                                .id("sticky-copy-content")
                                                .focusable()
                                                .role(Role::Button)
                                                .aria_label("Copy content")
                                                .tooltip(tooltip_view("Copy content", theme))
                                                .cursor_pointer()
                                                .w(px(26.))
                                                .h(px(26.))
                                                .rounded(px(5.))
                                                .hover(move |s| s.bg(theme.bg_elevated))
                                                .flex()
                                                .items_center()
                                                .justify_center()
                                                .on_mouse_down(MouseButton::Left, |_, _, cx| {
                                                    cx.stop_propagation();
                                                })
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    cx.stop_propagation();
                                                    this.copy_content(cx);
                                                }))
                                                .child(copy_icon(theme)),
                                        )
                                        .child(
                                            div()
                                                .id("sticky-copy-citation")
                                                .focusable()
                                                .role(Role::Button)
                                                .aria_label("Copy citation")
                                                .tooltip(tooltip_view("Copy citation", theme))
                                                .cursor_pointer()
                                                .w(px(26.))
                                                .h(px(26.))
                                                .rounded(px(5.))
                                                .hover(move |s| s.bg(theme.bg_elevated))
                                                .flex()
                                                .items_center()
                                                .justify_center()
                                                .on_mouse_down(MouseButton::Left, |_, _, cx| {
                                                    cx.stop_propagation();
                                                })
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    cx.stop_propagation();
                                                    cx.write_to_clipboard(
                                                        ClipboardItem::new_string(
                                                            sticky_citation_copy.clone(),
                                                        ),
                                                    );
                                                    this.flash_copied("Copied citation", cx);
                                                }))
                                                .child(cite_icon(theme)),
                                        )
                                        .child(
                                            div()
                                                .px(px(6.))
                                                .py(px(2.))
                                                .rounded(px(4.))
                                                .bg(theme.bg_elevated)
                                                .flex()
                                                .items_center()
                                                .gap(px(4.))
                                                .text_size(px(11.))
                                                .text_color(theme.text_muted)
                                                .child(render_ui_icon(
                                                    UiIcon::ArrowUp,
                                                    11.0,
                                                    theme.text_muted,
                                                ))
                                                .child("Top"),
                                        ),
                                ),
                        )
                    })
            })
            .into_any_element()
    }
}

impl DetailView {
    /// Write-mode buttons that only apply to some memories: release a
    /// quarantined one, or revert a version to the one it superseded.
    fn render_version_actions(
        &self,
        detail: &MemoryDetail,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        use crate::ui::views::kit::{ButtonKind, button};
        let theme = self.theme;
        let mut out = vec![
            button("btn-link-memory", "Link…", ButtonKind::Subtle, &theme)
                .tooltip(tooltip_view(
                    "Connect this memory to another one, like memos link",
                    theme,
                ))
                .on_click(cx.listener(|_, _, _, cx| cx.emit(DetailEvent::LinkSelected)))
                .into_any_element(),
        ];
        if detail.quarantined {
            // Releasing puts flagged text back into agent recall, so it takes
            // a second, deliberate click like Revert.
            let id = detail.id.clone();
            let armed = self.release_armed;
            out.push(
                button(
                    "btn-release-quarantine",
                    if armed { "Confirm release" } else { "Release…" },
                    if armed { ButtonKind::Danger } else { ButtonKind::Secondary },
                    &theme,
                )
                .tooltip(tooltip_view(
                    if armed {
                        "Click again to let agents recall this memory. The quarantine record is kept"
                    } else {
                        "Release from quarantine after checking the reasons above"
                    },
                    theme,
                ))
                .on_click(cx.listener(move |this, _, _, cx| {
                    if this.release_armed {
                        this.release_armed = false;
                        cx.emit(DetailEvent::ReleaseQuarantine(id.clone()));
                    } else {
                        this.release_armed = true;
                    }
                    cx.notify();
                }))
                .into_any_element(),
            );
        }
        let is_current = detail.valid_to.is_none();
        if is_current && !version_links(&detail.edges).older.is_empty() {
            let id = detail.id.clone();
            let armed = self.revert_armed;
            out.push(
                button(
                    "btn-revert-version",
                    if armed { "Confirm revert" } else { "Revert…" },
                    if armed {
                        ButtonKind::Danger
                    } else {
                        ButtonKind::Subtle
                    },
                    &theme,
                )
                .tooltip(tooltip_view(
                    if armed {
                        "Click again to make the earlier version current. This one stays in history"
                    } else {
                        "Make the earlier version current again, like memos revert"
                    },
                    theme,
                ))
                .on_click(cx.listener(move |this, _, _, cx| {
                    if this.revert_armed {
                        this.revert_armed = false;
                        cx.emit(DetailEvent::RevertToEarlier(id.clone()));
                    } else {
                        this.revert_armed = true;
                    }
                    cx.notify();
                }))
                .into_any_element(),
            );
        }
        out
    }

    /// "Versions": earlier and newer versions linked by supersession.
    fn render_versions_section(
        &self,
        detail: &MemoryDetail,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let theme = self.theme;
        let links = version_links(&detail.edges);
        if links.older.is_empty() && links.newer.is_empty() {
            return None;
        }
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let rows: Vec<(&'static str, &LinkedEdge)> = links
            .newer
            .iter()
            .map(|e| {
                // `memos revert` closes the reverted version's edges.
                let label = if e.valid_to.is_some() {
                    "Reverted"
                } else {
                    "Newer"
                };
                (label, *e)
            })
            .chain(links.older.iter().map(|e| ("Earlier", *e)))
            .take(8)
            .collect();
        let status = version_status(detail.valid_to.is_some(), &links);
        Some(
            div()
                .id("detail-versions")
                .w_full()
                .min_w(px(0.))
                .p(px(12.))
                .rounded(px(8.))
                .border_1()
                .border_color(theme.border_subtle)
                .flex()
                .flex_col()
                .gap(px(4.))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .justify_between()
                        .gap(px(8.))
                        .child(
                            div()
                                .text_size(px(12.))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(theme.text_primary)
                                .child("Versions"),
                        )
                        .child(
                            div()
                                .text_size(px(11.))
                                .text_color(theme.text_muted)
                                .child(status),
                        ),
                )
                .children(rows.into_iter().enumerate().map(|(ix, (label, edge))| {
                    let peer_id = edge.peer_id.clone();
                    // Short relative age keeps room for the version's text;
                    // the absolute time stays in the accessible label.
                    let when = format!(
                        "{} ago",
                        crate::core::model::format_relative_age(edge.created_at, now_ms)
                    );
                    let aria: SharedString = format!(
                        "{label} version: {} ({})",
                        edge.peer_preview,
                        format_timestamp_ms(edge.created_at)
                    )
                    .into();
                    div()
                        .id(("detail-version-link", ix))
                        .focusable()
                        .cursor_pointer()
                        .role(Role::Button)
                        .aria_label(aria)
                        .px(px(6.))
                        .py(px(4.))
                        .rounded(px(6.))
                        .hover(move |s| s.bg(theme.bg_hover))
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .on_click(cx.listener(move |_, _, _, cx| {
                            cx.emit(DetailEvent::SelectMemory(peer_id.clone()));
                        }))
                        .child(
                            div()
                                .w(px(52.))
                                .flex_shrink_0()
                                .text_size(px(11.))
                                .text_color(theme.text_muted)
                                .child(label),
                        )
                        .child(
                            div()
                                .flex_1()
                                .min_w(px(0.))
                                .text_size(px(12.))
                                .text_color(theme.text_secondary)
                                .truncate()
                                .child(SharedString::from(edge.peer_preview.clone())),
                        )
                        .child(
                            div()
                                .flex_shrink_0()
                                .text_size(px(11.))
                                .text_color(theme.text_muted)
                                .child(SharedString::from(when)),
                        )
                }))
                .into_any_element(),
        )
    }

    fn render_receipts_section(&self, detail: &MemoryDetail, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        let causal = causal_edges(&detail.edges);
        let has_receipts = !detail.receipts.is_empty();

        let mut origin_parts = Vec::new();
        if !detail.provenance.is_empty() {
            origin_parts.push(detail.provenance.clone());
        }
        if !detail.source.is_empty() && detail.source != detail.provenance {
            origin_parts.push(detail.source.clone());
        }
        if !detail.harness.is_empty() && detail.harness != "unknown" {
            origin_parts.push(detail.harness.clone());
        }
        if !detail.pool.is_empty() {
            origin_parts.push(format!("pool {}", detail.pool));
        }
        let origin_line = if origin_parts.is_empty() {
            "unknown origin".to_string()
        } else {
            origin_parts.join(" · ")
        };

        div()
            .id("detail-receipts")
            .w_full()
            .min_w(px(0.))
            .p(px(12.))
            .rounded(px(8.))
            .bg(theme.bg_sunken)
            .border_1()
            .border_color(theme.border_subtle)
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .child(status_dot(if has_receipts {
                                theme.success
                            } else {
                                theme.text_muted
                            }))
                            .child(
                                div()
                                    .text_size(px(12.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(theme.text_primary)
                                    .child("Receipts & provenance"),
                            ),
                    )
                    .child(div().text_size(px(11.)).text_color(theme.text_muted).child(
                        if has_receipts {
                            let n = detail.receipts.len();
                            if n == 1 {
                                "1 receipt".to_string()
                            } else {
                                format!("{n} receipts")
                            }
                        } else {
                            "No receipts yet".to_string()
                        },
                    )),
            )
            .child(
                div()
                    .text_size(px(12.))
                    .line_height(px(17.))
                    .text_color(theme.text_secondary)
                    .child(SharedString::from(origin_line)),
            )
            .when(!causal.is_empty(), |col| {
                col.child(
                    div()
                        .pt(px(2.))
                        .flex()
                        .flex_col()
                        .gap(px(4.))
                        .child(
                            div()
                                .text_size(px(11.))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(theme.text_muted)
                                .child("Causal lineage"),
                        )
                        .children(causal.into_iter().enumerate().map(|(ix, edge)| {
                            let peer_id = edge.peer_id.clone();
                            let arrow = match edge.direction {
                                EdgeDirection::Outgoing => "->",
                                EdgeDirection::Incoming => "<-",
                            };
                            let causal_aria: SharedString = format!(
                                "{} {} {} ({})",
                                edge.relation, arrow, edge.peer_preview, edge.peer_short_id
                            )
                            .into();
                            div()
                                .id(("receipt-causal-link", ix))
                                .focusable()
                                .cursor_pointer()
                                .role(Role::Button)
                                .aria_label(causal_aria)
                                .px(px(6.))
                                .py(px(4.))
                                .rounded(px(6.))
                                .hover(move |s| s.bg(theme.bg_hover))
                                .flex()
                                .items_center()
                                .justify_between()
                                .gap(px(8.))
                                .on_click(cx.listener(move |_, _, _, cx| {
                                    cx.emit(DetailEvent::SelectMemory(peer_id.clone()));
                                }))
                                .child(
                                    div()
                                        .text_size(px(12.))
                                        .text_color(theme.text_secondary)
                                        .truncate()
                                        .child(SharedString::from(format!(
                                            "{} {} {}",
                                            edge.relation, arrow, edge.peer_preview
                                        ))),
                                )
                                .child(
                                    div()
                                        .font_family(crate::ui::views::kit::MONO_FONT)
                                        .text_size(px(11.))
                                        .text_color(theme.text_muted)
                                        .flex_shrink_0()
                                        .child(SharedString::from(format!(
                                            "#{}",
                                            edge.peer_short_id
                                        ))),
                                )
                        })),
                )
            })
            .when(has_receipts, |col| {
                let extra = detail.receipts.len().saturating_sub(3);
                col.child(
                    div()
                        .pt(px(2.))
                        .border_t_1()
                        .border_color(theme.border_subtle)
                        .flex()
                        .flex_col()
                        .gap(px(4.))
                        .children(detail.receipts.iter().take(3).map(|r| {
                            let hash = short_receipt_hash(if !r.entry_hash.is_empty() {
                                &r.entry_hash
                            } else {
                                &r.node_hash
                            });
                            div()
                                .flex()
                                .items_center()
                                .justify_between()
                                .gap(px(8.))
                                .child(
                                    div()
                                        .text_size(px(12.))
                                        .text_color(theme.text_secondary)
                                        .truncate()
                                        .child(SharedString::from(format!(
                                            "#{} {} · {}",
                                            r.seq,
                                            r.op,
                                            format_timestamp_ms(r.ts)
                                        ))),
                                )
                                .child(
                                    div()
                                        .font_family(crate::ui::views::kit::MONO_FONT)
                                        .text_size(px(11.))
                                        .text_color(theme.text_muted)
                                        .flex_shrink_0()
                                        .child(SharedString::from(hash)),
                                )
                        }))
                        .when(extra > 0, |c| {
                            c.child(
                                div().text_size(px(11.)).text_color(theme.text_muted).child(
                                    SharedString::from(format!("+{extra} earlier receipts")),
                                ),
                            )
                        }),
                )
            })
            .into_any_element()
    }
}

fn short_receipt_hash(hash: &str) -> String {
    let trimmed = hash.trim();
    if trimmed.is_empty() {
        return "—".to_string();
    }
    let short: String = trimmed.chars().take(8).collect();
    short
}

fn causal_edges(edges: &[LinkedEdge]) -> Vec<&LinkedEdge> {
    edges
        .iter()
        .filter(|e| {
            let rel = e.relation.to_ascii_lowercase();
            matches!(
                rel.as_str(),
                "derived_from"
                    | "supersedes"
                    | "contradicts"
                    | "caused_by"
                    | "merged_from"
                    | "consolidated_from"
                    | "promoted_from"
            )
        })
        .take(4)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::db::ReadOnlyStore;
    use crate::core::settings::ThemeMode;
    use crate::core::store_init::SampleStore;
    use std::hint::black_box;
    use std::time::Instant;

    fn sample_detail() -> MemoryDetail {
        let sample = SampleStore::new().unwrap();
        let store = ReadOnlyStore::open(sample.path()).unwrap();
        store.load_node_detail("atlas-pnpm").unwrap().unwrap()
    }

    #[test]
    fn inspector_refresh_reuses_unchanged_text_and_resets_on_selection_change() {
        let mut view = DetailView::new(ThemePalette::for_mode(ThemeMode::Dark));
        let mut item = sample_detail();
        item.metadata_json = r#"{"source":"guide"}"#.into();
        view.refresh_detail(Some(item.clone()));
        let metadata = Arc::clone(&view.metadata_entries);
        let body = view.body.as_ptr();
        item.access_count += 1;
        view.refresh_detail(Some(item.clone()));
        assert_eq!(view.detail().unwrap().access_count, item.access_count);
        assert!(Arc::ptr_eq(&metadata, &view.metadata_entries));
        item.tags = vec!["docs".into()];
        view.refresh_detail(Some(item.clone()));
        assert_eq!(view.tags_line.as_deref(), Some("#docs"));
        item.entities = vec!["Atlas".into()];
        view.refresh_detail(Some(item.clone()));
        assert_eq!(view.entities_line.as_deref(), Some("Atlas"));
        item.metadata_json = r#"{"source":"notes"}"#.into();
        view.refresh_detail(Some(item.clone()));
        assert_eq!(view.metadata_entries[0].1, "notes");
        assert_eq!(body, view.body.as_ptr());

        item.summary = "Revised".into();
        view.refresh_detail(Some(item.clone()));
        assert_eq!(view.summary.as_ref().unwrap().text.as_ref(), "Revised");
        item.content.clear();
        view.refresh_detail(Some(item.clone()));
        assert!(view.summary.is_none());
        assert_eq!(view.body, parse_markdown_blocks("Revised", &[]));
        view.revert_armed = true;
        item.id = "different".into();
        view.refresh_detail(Some(item));
        assert!(!view.revert_armed);
        view.refresh_detail(None);
        assert!(view.body.is_empty() && view.metadata_entries.is_empty());
        assert!(view.tags_line.is_none() && view.entities_line.is_none());
    }

    #[test]
    #[ignore = "manual release-mode inspector refresh benchmark"]
    fn bench_inspector_refresh() {
        let mut item = sample_detail();
        item.content = "# Setup\n\n- Install dependencies\n- Run the tests\n\n".repeat(256);
        item.metadata_json = serde_json::json!({"notes": "example ".repeat(1024)}).to_string();
        let mut view = DetailView::new(ThemePalette::for_mode(ThemeMode::Dark));
        view.refresh_detail(Some(item.clone()));
        for switch in [true, false] {
            let mut times = Vec::new();
            for i in 0..201 {
                let mut next = item.clone();
                if switch && i % 2 == 1 {
                    next.id = "another".into();
                }
                let start = Instant::now();
                view.refresh_detail(Some(black_box(next)));
                black_box(&view);
                times.push(start.elapsed());
            }
            times.sort_unstable();
            println!(
                "inspector switch={switch} p50={:?} p95={:?}",
                times[100], times[190]
            );
        }
    }

    fn edge(relation: &str, direction: EdgeDirection, peer: &str, created_at: i64) -> LinkedEdge {
        LinkedEdge {
            id: format!("e-{peer}"),
            direction,
            relation: relation.to_string(),
            weight: 1.0,
            peer_id: peer.to_string(),
            peer_short_id: peer.to_string(),
            peer_preview: peer.to_string(),
            peer_type: "fact".to_string(),
            created_at,
            valid_from: None,
            valid_to: None,
        }
    }

    #[test]
    fn version_links_follow_sdk_supersession_direction() {
        let edges = vec![
            // SDK supersede(): old --temporal_precedes--> new.
            edge("temporal_precedes", EdgeDirection::Incoming, "v1", 10),
            edge("temporal_precedes", EdgeDirection::Incoming, "v2", 20),
            edge("temporal_precedes", EdgeDirection::Outgoing, "v4", 40),
            // Legacy: new --supersedes--> old.
            edge("supersedes", EdgeDirection::Outgoing, "legacy-old", 5),
            edge("related_to", EdgeDirection::Outgoing, "unrelated", 1),
        ];
        let links = version_links(&edges);
        let older: Vec<_> = links.older.iter().map(|e| e.peer_id.as_str()).collect();
        let newer: Vec<_> = links.newer.iter().map(|e| e.peer_id.as_str()).collect();
        assert_eq!(older, vec!["v2", "v1", "legacy-old"]);
        assert_eq!(newer, vec!["v4"]);
        assert_eq!(version_status(false, &links), "A newer version exists");
        assert_eq!(
            version_status(true, &links),
            "Not current: a newer version or a revert closed this one"
        );

        // After `memos revert` of v4 its edges are closed: this one is current again.
        let mut reverted = edge("temporal_precedes", EdgeDirection::Outgoing, "v4", 40);
        reverted.valid_to = Some(50);
        let after = [reverted];
        assert_eq!(
            version_status(false, &version_links(&after)),
            "Current again: the newer version was reverted"
        );
        assert_eq!(
            version_status(false, &version_links(&[])),
            "This is the current version"
        );
    }

    #[test]
    fn formats_json_metadata_entries_and_wraps_long_tokens() {
        let raw = r#"{"source":"cli","tags":["rust","gpui"],"url":"https://example.com/very/long/path/that/would/otherwise/overflow/horizontally"}"#;
        let entries = format_metadata_entries(raw);
        assert_eq!(entries.len(), 3);
        let url_entry = entries.iter().find(|(k, _)| k == "url").unwrap();
        assert!(
            url_entry.1.contains('\n'),
            "expected wrapped long url: {}",
            url_entry.1
        );
        let tags_entry = entries.iter().find(|(k, _)| k == "tags").unwrap();
        assert_eq!(tags_entry.1, "rust, gpui");
    }

    #[test]
    fn receipt_helpers_extract_causal_edges_and_short_hashes() {
        assert_eq!(short_receipt_hash("abcdef123456"), "abcdef12");
        assert_eq!(short_receipt_hash("  "), "—");

        let mk = |rel: &str| LinkedEdge {
            id: rel.to_string(),
            direction: EdgeDirection::Outgoing,
            relation: rel.to_string(),
            weight: 1.0,
            peer_id: "p1".to_string(),
            peer_short_id: "p1".to_string(),
            peer_preview: "Peer".to_string(),
            peer_type: "fact".to_string(),
            created_at: 100,
            valid_from: None,
            valid_to: None,
        };
        let edges = vec![mk("related_to"), mk("derived_from"), mk("supersedes")];
        let causal = causal_edges(&edges);
        assert_eq!(causal.len(), 2);
        assert_eq!(causal[0].relation, "derived_from");
        assert_eq!(causal[1].relation, "supersedes");
    }

    #[test]
    fn meta_strip_reads_namespace_age_trust_reads_and_conflicts() {
        let now = 1_800_000_000_000_i64;
        let mut d = sample_detail_for_strip();
        d.updated_at = now - 3 * 3_600_000;
        d.trust_score = 0.624;
        d.access_count = 4;
        assert_eq!(
            detail_meta_strip(&d, now),
            "auth · updated 3h ago · trust 62% · read 4×"
        );
        d.access_count = 0;
        d.contradictions
            .push(crate::core::model::LinkedContradiction {
                id: "c".into(),
                status: "unresolved".into(),
                detected_at: now,
                peer_id: "p".into(),
                peer_short_id: "p".into(),
                peer_preview: "x".into(),
            });
        assert_eq!(
            detail_meta_strip(&d, now),
            "auth · updated 3h ago · trust 62% · 1 conflict"
        );
    }

    fn sample_detail_for_strip() -> MemoryDetail {
        MemoryDetail {
            id: "id".into(),
            short_id: "abcd".into(),
            citation_token: "[mem:abcd]".into(),
            content: "c".into(),
            summary: String::new(),
            node_type: "fact".into(),
            namespace: "auth".into(),
            provenance: "user".into(),
            source: "user_input".into(),
            pool: "event".into(),
            harness: String::new(),
            importance: 0.5,
            trust_score: 1.0,
            confidence: None,
            evidence_count: None,
            created_at: 0,
            updated_at: 0,
            access_count: 0,
            last_accessed: 0,
            valid_from: None,
            valid_to: None,
            expires_at: None,
            quarantined: false,
            quarantined_at: None,
            quarantine_reason: None,
            tags: Vec::new(),
            entities: Vec::new(),
            metadata_json: "{}".into(),
            edges: Vec::new(),
            contradictions: Vec::new(),
            receipts: Vec::new(),
        }
    }

    #[test]
    fn sticky_header_threshold_activates_at_56px_scroll() {
        assert!(!is_sticky_header_visible(0.0));
        assert!(!is_sticky_header_visible(55.9));
        assert!(is_sticky_header_visible(56.0));
        assert!(is_sticky_header_visible(240.0));
    }

    #[test]
    fn detail_time_rows_show_never_recalled_and_relative_plus_absolute() {
        let now_ms = 1_700_010_000_000_i64;
        let base_detail = MemoryDetail {
            id: "mem-1".to_string(),
            short_id: "mem-1".to_string(),
            citation_token: "[mem:mem-1]".to_string(),
            content: "Body".to_string(),
            summary: String::new(),
            node_type: "fact".to_string(),
            namespace: "default".to_string(),
            provenance: "user".to_string(),
            source: "user_input".to_string(),
            pool: "semantic".to_string(),
            harness: String::new(),
            importance: 0.8,
            trust_score: 1.0,
            confidence: None,
            evidence_count: None,
            created_at: now_ms - 7_200_000,
            updated_at: now_ms - 120_000,
            access_count: 0,
            last_accessed: 0,
            valid_from: None,
            valid_to: None,
            expires_at: None,
            quarantined: false,
            quarantined_at: None,
            quarantine_reason: None,
            tags: Vec::new(),
            entities: Vec::new(),
            metadata_json: "{}".to_string(),
            edges: Vec::new(),
            contradictions: Vec::new(),
            receipts: Vec::new(),
        };

        let unaccessed_rows = build_detail_time_rows(&base_detail, now_ms);
        assert_eq!(unaccessed_rows[0].0, "Created");
        assert!(unaccessed_rows[0].1.starts_with("2h ago · 2023-11-"));
        assert_eq!(unaccessed_rows[1].0, "Updated");
        assert!(unaccessed_rows[1].1.starts_with("2m ago · 2023-11-"));
        assert_eq!(
            unaccessed_rows[2],
            ("Last read", "Never recalled".to_string())
        );
        assert_eq!(unaccessed_rows[3], ("Reads", "0".to_string()));
        assert_eq!(unaccessed_rows.len(), 4);

        let mut recalled = base_detail;
        recalled.access_count = 4;
        recalled.last_accessed = now_ms - 300_000;
        recalled.expires_at = Some((now_ms + 172_800_000) / 1000);
        recalled.valid_from = Some(now_ms - 3_600_000);
        recalled.valid_to = Some(now_ms + 86_400_000);
        let recalled_rows = build_detail_time_rows(&recalled, now_ms);
        assert_eq!(recalled_rows[2].0, "Last read");
        assert!(
            recalled_rows[2].1.starts_with("5m ago · 2023-11-"),
            "unexpected last read format: {}",
            recalled_rows[2].1
        );
        assert_eq!(recalled_rows[3], ("Reads", "4".to_string()));
        assert!(
            recalled_rows
                .iter()
                .any(|(k, v)| *k == "Expires" && v.starts_with("in 2d · "))
        );
        assert!(
            recalled_rows
                .iter()
                .any(|(k, v)| *k == "Valid from" && v.starts_with("1h ago · "))
        );
        assert!(
            recalled_rows
                .iter()
                .any(|(k, v)| *k == "Valid to" && v.starts_with("in 1d · "))
        );
    }

    #[test]
    fn quarantine_callout_separates_approval_from_safety() {
        let pending = quarantine_callout("review:pending");
        assert!(pending.pending);
        assert_eq!(pending.title, "Waiting for approval");
        assert!(pending.reasons.is_empty());

        let unsafe_one =
            quarantine_callout("suspicious:role-marker;exfil:imperative-with-destination");
        assert!(!unsafe_one.pending);
        assert_eq!(unsafe_one.title, "Quarantined");
        assert_eq!(
            unsafe_one.reasons,
            vec![
                "Imitates a system or role message".to_string(),
                "Asks the agent to send data somewhere".to_string(),
            ]
        );
        assert_eq!(
            quarantine_callout("").reasons,
            vec!["Flagged by the write gate".to_string()]
        );
    }

    #[test]
    fn markdown_block_parser_handles_headings_code_lists_quotes_and_paragraphs() {
        let md = "# Architecture\n\nIntro line\nsecond line\n\n```rust\nfn main() {}\n```\n\n- first\n- second\n\n> quoted note";
        let blocks = parse_markdown_blocks(md, &[]);
        let plain = |s: &'static str| SearchText::new(s, &[]);
        assert_eq!(
            blocks,
            vec![
                MarkdownBlock::Heading {
                    level: 1,
                    text: plain("Architecture")
                },
                MarkdownBlock::Paragraph(plain("Intro line\nsecond line")),
                MarkdownBlock::CodeBlock {
                    language: Some("rust".into()),
                    code: "fn main() {}".into(),
                    display: plain("fn main() {}")
                },
                MarkdownBlock::ListItem {
                    marker: "•".into(),
                    text: plain("first")
                },
                MarkdownBlock::ListItem {
                    marker: "•".into(),
                    text: plain("second")
                },
                MarkdownBlock::Blockquote(plain("quoted note")),
            ]
        );
    }
}

#[derive(Debug, PartialEq, Eq)]
enum MarkdownBlock {
    Heading {
        level: u8,
        text: SearchText,
    },
    CodeBlock {
        language: Option<SharedString>,
        code: SharedString,
        display: SearchText,
    },
    ListItem {
        marker: SharedString,
        text: SearchText,
    },
    Blockquote(SearchText),
    Paragraph(SearchText),
}

fn parse_markdown_blocks(input: &str, terms: &[String]) -> Vec<MarkdownBlock> {
    let prepare = |raw: &str, width| SearchText::new(wrap_unbroken_tokens(raw, width), terms);
    let mut blocks = Vec::new();
    let mut para_lines: Vec<&str> = Vec::new();
    let mut lines = input.lines().peekable();

    let flush_para = |para: &mut Vec<&str>, out: &mut Vec<MarkdownBlock>| {
        if !para.is_empty() {
            out.push(MarkdownBlock::Paragraph(prepare(&para.join("\n"), 40)));
            para.clear();
        }
    };

    while let Some(line) = lines.next() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            flush_para(&mut para_lines, &mut blocks);
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("```") {
            flush_para(&mut para_lines, &mut blocks);
            let lang = rest.trim();
            let language = (!lang.is_empty()).then(|| lang.into());
            let mut code_lines = Vec::new();
            for next in lines.by_ref() {
                if next.trim().starts_with("```") {
                    break;
                }
                code_lines.push(next);
            }
            let code = code_lines.join("\n");
            blocks.push(MarkdownBlock::CodeBlock {
                language,
                display: prepare(&code, 54),
                code: code.into(),
            });
            continue;
        }
        if let Some(h) = trimmed.strip_prefix("### ") {
            flush_para(&mut para_lines, &mut blocks);
            blocks.push(MarkdownBlock::Heading {
                level: 3,
                text: prepare(h.trim(), 36),
            });
            continue;
        }
        if let Some(h) = trimmed.strip_prefix("## ") {
            flush_para(&mut para_lines, &mut blocks);
            blocks.push(MarkdownBlock::Heading {
                level: 2,
                text: prepare(h.trim(), 36),
            });
            continue;
        }
        if let Some(h) = trimmed.strip_prefix("# ") {
            flush_para(&mut para_lines, &mut blocks);
            blocks.push(MarkdownBlock::Heading {
                level: 1,
                text: prepare(h.trim(), 36),
            });
            continue;
        }
        if let Some(item) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
        {
            flush_para(&mut para_lines, &mut blocks);
            blocks.push(MarkdownBlock::ListItem {
                marker: "•".into(),
                text: prepare(item.trim(), 38),
            });
            continue;
        }
        if let Some((num, rest)) = trimmed.split_once(". ")
            && !num.is_empty()
            && num.chars().all(|c| c.is_ascii_digit())
        {
            flush_para(&mut para_lines, &mut blocks);
            blocks.push(MarkdownBlock::ListItem {
                marker: format!("{num}.").into(),
                text: prepare(rest.trim(), 38),
            });
            continue;
        }
        if let Some(quote) = trimmed.strip_prefix("> ") {
            flush_para(&mut para_lines, &mut blocks);
            let mut quote_lines = vec![quote.trim()];
            while let Some(peek) = lines.peek() {
                if let Some(more) = peek.trim().strip_prefix("> ") {
                    quote_lines.push(more.trim());
                    lines.next();
                } else {
                    break;
                }
            }
            blocks.push(MarkdownBlock::Blockquote(prepare(
                &quote_lines.join("\n"),
                38,
            )));
            continue;
        }
        para_lines.push(line);
    }
    flush_para(&mut para_lines, &mut blocks);
    blocks
}

fn render_markdown_body(
    blocks: &[MarkdownBlock],
    theme: ThemePalette,
    cx: &mut Context<DetailView>,
) -> Vec<AnyElement> {
    let mono = resolved_mono_font_family();
    blocks
        .iter()
        .enumerate()
        .map(|(ix, block)| match block {
            MarkdownBlock::Heading { level, text } => {
                let (size, lh) = match level {
                    1 => (18., 24.),
                    2 => (16., 22.),
                    _ => (15., 20.),
                };
                div()
                    .w_full()
                    .min_w(px(0.))
                    .pt(px(if ix == 0 { 0. } else { 4. }))
                    .text_size(theme.reading(size))
                    .line_height(theme.reading(lh))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(theme.text_primary)
                    .child(text.render(theme))
                    .into_any_element()
            }
            MarkdownBlock::CodeBlock {
                language,
                code,
                display,
            } => {
                let copy_code = code.clone();
                let lang_label = language.clone().unwrap_or_else(|| "code".into());
                div()
                    .w_full()
                    .min_w(px(0.))
                    .rounded(px(6.))
                    .bg(theme.bg_elevated)
                    .border_1()
                    .border_color(theme.border_subtle)
                    .overflow_hidden()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .px(px(10.))
                            .py(px(5.))
                            .border_b_1()
                            .border_color(theme.border_subtle)
                            .child(
                                div()
                                    .font_family(mono)
                                    .text_size(px(11.))
                                    .text_color(theme.text_muted)
                                    .child(lang_label),
                            )
                            .child(
                                div()
                                    .id(("detail-code-copy", ix))
                                    .px(px(7.))
                                    .py(px(2.))
                                    .rounded(px(4.))
                                    .text_size(px(11.))
                                    .text_color(theme.text_secondary)
                                    .cursor_pointer()
                                    .hover(move |s| {
                                        s.bg(theme.bg_hover).text_color(theme.text_primary)
                                    })
                                    .child("Copy")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        cx.write_to_clipboard(ClipboardItem::new_string(
                                            copy_code.to_string(),
                                        ));
                                        this.flash_copied("Copied code", cx);
                                    })),
                            ),
                    )
                    .child(
                        div()
                            .w_full()
                            .min_w(px(0.))
                            .p(px(10.))
                            .font_family(mono)
                            .text_size(theme.reading(12.))
                            .line_height(theme.reading(18.))
                            .text_color(theme.text_primary)
                            .child(display.render(theme)),
                    )
                    .into_any_element()
            }
            MarkdownBlock::ListItem { marker, text } => div()
                .w_full()
                .min_w(px(0.))
                .flex()
                .items_start()
                .gap(px(8.))
                .pl(px(4.))
                .child(
                    div()
                        .flex_shrink_0()
                        .text_size(theme.reading(14.))
                        .line_height(theme.reading(22.))
                        .text_color(theme.text_muted)
                        .child(marker.clone()),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w(px(0.))
                        .text_size(theme.reading(15.))
                        .line_height(theme.reading(22.))
                        .text_color(theme.text_primary)
                        .child(text.render(theme)),
                )
                .into_any_element(),
            MarkdownBlock::Blockquote(text) => div()
                .w_full()
                .min_w(px(0.))
                .pl(px(12.))
                .py(px(2.))
                .border_l_2()
                .border_color(theme.accent)
                .text_size(theme.reading(14.))
                .line_height(theme.reading(21.))
                .text_color(theme.text_secondary)
                .child(text.render(theme))
                .into_any_element(),
            MarkdownBlock::Paragraph(text) => div()
                .w_full()
                .min_w(px(0.))
                .text_size(theme.reading(15.))
                .line_height(theme.reading(22.))
                .text_color(theme.text_primary)
                .child(text.render(theme))
                .into_any_element(),
        })
        .collect()
}
