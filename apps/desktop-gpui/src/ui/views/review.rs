//! Review surface: the approval queue and the quarantine queue.
//!
//! Both lists load read-only from SQLite (the approval list goes through the
//! writer only when write mode is on). Decisions run through the MCP writer
//! one memory at a time; the app drives a batch and reports progress here.

use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

use gpui::{
    AnyElement, Context, EventEmitter, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Render, Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled, Toggled, Window,
    div, prelude::FluentBuilder, px, relative,
};

use crate::core::model::{format_relative_age, humanize_quarantine_reason};
use crate::core::write_bridge::ReviewQueueItem;
use crate::ui::views::kit::{self, ButtonKind, NoticeKind, Segment};
use crate::ui::views::{
    ThemePalette, UiIcon, render_ui_icon, render_vertical_scroll_overlay, status_dot, tabular_nums,
    tooltip_view,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReviewTab {
    /// Memories an agent asked to store with review on.
    Pending,
    /// Memories the write gate held back as possibly unsafe.
    Quarantined,
}

/// A decision that can run on one memory or many.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BatchKind {
    Approve,
    Reject,
    Release,
    Forget,
}

impl BatchKind {
    pub fn verb(self) -> &'static str {
        match self {
            BatchKind::Approve => "Approve",
            BatchKind::Reject => "Reject",
            BatchKind::Release => "Release",
            BatchKind::Forget => "Forget",
        }
    }

    fn progressive(self) -> &'static str {
        match self {
            BatchKind::Approve => "Approving",
            BatchKind::Reject => "Rejecting",
            BatchKind::Release => "Releasing",
            BatchKind::Forget => "Forgetting",
        }
    }

    fn past(self) -> &'static str {
        match self {
            BatchKind::Approve => "Approved",
            BatchKind::Reject => "Rejected",
            BatchKind::Release => "Released",
            BatchKind::Forget => "Forgot",
        }
    }

    /// Deletes memories; asks for a second click first.
    pub fn is_destructive(self) -> bool {
        matches!(self, BatchKind::Reject | BatchKind::Forget)
    }

    pub fn tab(self) -> ReviewTab {
        match self {
            BatchKind::Approve | BatchKind::Reject => ReviewTab::Pending,
            BatchKind::Release | BatchKind::Forget => ReviewTab::Quarantined,
        }
    }
}

fn memories(n: usize) -> &'static str {
    if n == 1 { "memory" } else { "memories" }
}

/// Toast after a batch. Partial failures name how many and the first error;
/// the failed memories stay selected so Retry is one click.
pub fn batch_summary(
    kind: BatchKind,
    succeeded: usize,
    total: usize,
    first_error: Option<&str>,
) -> String {
    let failed = total.saturating_sub(succeeded);
    if failed == 0 {
        return format!("{} {succeeded} {}", kind.past(), memories(succeeded));
    }
    let err = first_error.unwrap_or("unknown error");
    if succeeded == 0 {
        format!(
            "Could not {} {total} {}: {err}",
            kind.verb().to_lowercase(),
            memories(total)
        )
    } else {
        format!(
            "{} {succeeded} of {total} {}. {failed} failed: {err}",
            kind.past(),
            memories(total)
        )
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BatchProgress {
    pub kind: BatchKind,
    pub done: usize,
    pub total: usize,
}

pub fn batch_progress_label(p: BatchProgress) -> String {
    if p.total <= 1 {
        format!("{}…", p.kind.progressive())
    } else {
        format!(
            "{} {} of {}…",
            p.kind.progressive(),
            (p.done + 1).min(p.total),
            p.total
        )
    }
}

/// Checked ids in on-screen order, so a batch walks the list top-down.
pub fn checked_in_order(items: &[ReviewQueueItem], checked: &HashSet<String>) -> Vec<String> {
    items
        .iter()
        .filter(|i| checked.contains(&i.id))
        .map(|i| i.id.clone())
        .collect()
}

#[derive(Clone, Debug)]
pub enum ReviewEvent {
    Refresh,
    OpenMemory(String),
    /// Run one decision over these ids, in order.
    Run(BatchKind, Vec<String>),
    OpenSettings,
}

pub fn is_review_mutation_enabled(write_mode: bool, busy: bool) -> bool {
    write_mode && !busy
}

pub fn review_gate_notice(write_mode: bool) -> Option<&'static str> {
    if write_mode {
        None
    } else {
        Some("Viewing only. Turn on editing in Settings to approve, reject, release or forget.")
    }
}

pub fn review_selectable_ids(items: &[ReviewQueueItem]) -> Vec<String> {
    items.iter().map(|i| i.id.clone()).collect()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReviewLoadError {
    CapabilityMissing(String),
    Other(String),
}

impl ReviewLoadError {
    pub fn is_capability_missing(&self) -> bool {
        matches!(self, ReviewLoadError::CapabilityMissing(_))
    }

    pub fn message(&self) -> &str {
        match self {
            ReviewLoadError::CapabilityMissing(msg) | ReviewLoadError::Other(msg) => msg,
        }
    }

    pub fn title(&self) -> &'static str {
        match self {
            ReviewLoadError::CapabilityMissing(_) => "Review queue unavailable",
            ReviewLoadError::Other(_) => "Could not load review queue",
        }
    }
}

/// Status under the Review title. Counts live on the queue tabs, so this is
/// only shown while loading or when the approval queue can't be read.
pub fn review_header_subtitle(
    loading: bool,
    pending: usize,
    quarantined: usize,
    error: Option<&ReviewLoadError>,
) -> Option<&'static str> {
    match error {
        Some(ReviewLoadError::CapabilityMissing(_)) => Some("This writer can't list approvals"),
        Some(ReviewLoadError::Other(_)) => Some("Approval queue didn't load"),
        None if loading && pending == 0 && quarantined == 0 => Some("Loading…"),
        // The writer can take a few seconds to start; don't claim zero.
        None if loading => Some("Loading approvals…"),
        None => None,
    }
}

/// A destructive decision waiting for its confirming click.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Armed {
    kind: BatchKind,
    /// `None` arms the toolbar (all checked rows); `Some` arms one row.
    row: Option<String>,
}

pub struct ReviewView {
    tab: ReviewTab,
    items: Vec<ReviewQueueItem>,
    quarantined: Vec<ReviewQueueItem>,
    checked: HashSet<String>,
    selected_id: Option<String>,
    armed: Option<Armed>,
    loading: bool,
    progress: Option<BatchProgress>,
    error: Option<ReviewLoadError>,
    write_mode: bool,
    overlay_right_inset: gpui::Pixels,
    scroll_handle: ScrollHandle,
    theme: ThemePalette,
}

impl EventEmitter<ReviewEvent> for ReviewView {}

impl ReviewView {
    pub fn new(theme: ThemePalette, write_mode: bool) -> Self {
        Self {
            tab: ReviewTab::Pending,
            items: Vec::new(),
            quarantined: Vec::new(),
            checked: HashSet::new(),
            selected_id: None,
            armed: None,
            loading: false,
            progress: None,
            error: None,
            write_mode,
            overlay_right_inset: px(0.),
            scroll_handle: ScrollHandle::new(),
            theme,
        }
    }

    pub fn set_theme(&mut self, theme: ThemePalette, cx: &mut Context<Self>) {
        self.theme = theme;
        cx.notify();
    }

    pub fn set_write_mode(&mut self, write_mode: bool, cx: &mut Context<Self>) {
        if self.write_mode != write_mode {
            self.write_mode = write_mode;
            if !write_mode {
                self.armed = None;
            }
            cx.notify();
        }
    }

    pub fn set_overlay_right_inset(&mut self, inset: gpui::Pixels, cx: &mut Context<Self>) {
        if self.overlay_right_inset != inset {
            self.overlay_right_inset = inset;
            cx.notify();
        }
    }

    pub fn tab(&self) -> ReviewTab {
        self.tab
    }

    pub fn set_tab(&mut self, tab: ReviewTab, cx: &mut Context<Self>) {
        if self.tab != tab {
            self.tab = tab;
            self.checked.clear();
            self.armed = None;
            self.selected_id = None;
            self.scroll_handle.set_offset(gpui::point(px(0.), px(0.)));
            cx.notify();
        }
    }

    pub fn set_loading(&mut self, loading: bool, cx: &mut Context<Self>) {
        self.loading = loading;
        if loading {
            self.error = None;
        }
        cx.notify();
    }

    fn retain_live_state(&mut self) {
        let live: HashSet<&str> = self
            .items
            .iter()
            .chain(self.quarantined.iter())
            .map(|i| i.id.as_str())
            .collect();
        self.checked.retain(|id| live.contains(id.as_str()));
        if self
            .selected_id
            .as_deref()
            .is_some_and(|sel| !live.contains(sel))
        {
            self.selected_id = None;
        }
        if self
            .armed
            .as_ref()
            .and_then(|a| a.row.as_deref())
            .is_some_and(|row| !live.contains(row))
        {
            self.armed = None;
        }
    }

    pub fn set_items(&mut self, items: Vec<ReviewQueueItem>, cx: &mut Context<Self>) {
        self.items = items;
        self.loading = false;
        self.error = None;
        self.retain_live_state();
        cx.notify();
    }

    pub fn set_quarantined_items(&mut self, items: Vec<ReviewQueueItem>, cx: &mut Context<Self>) {
        self.quarantined = items;
        self.retain_live_state();
        cx.notify();
    }

    pub fn set_load_error(&mut self, error: Option<ReviewLoadError>, cx: &mut Context<Self>) {
        self.error = error;
        self.loading = false;
        cx.notify();
    }

    pub fn set_progress(&mut self, progress: Option<BatchProgress>, cx: &mut Context<Self>) {
        self.progress = progress;
        if progress.is_some() {
            self.armed = None;
        }
        cx.notify();
    }

    /// End of a batch: memories that failed stay checked for a retry.
    pub fn finish_batch(&mut self, failed: Vec<String>, cx: &mut Context<Self>) {
        self.progress = None;
        self.armed = None;
        self.checked = failed.into_iter().collect();
        cx.notify();
    }

    fn current(&self) -> &[ReviewQueueItem] {
        match self.tab {
            ReviewTab::Pending => &self.items,
            ReviewTab::Quarantined => &self.quarantined,
        }
    }

    pub fn highlighted_id(&self) -> Option<&str> {
        self.selected_id.as_deref()
    }

    pub fn set_selected(&mut self, id: Option<String>, cx: &mut Context<Self>) {
        if self.selected_id != id {
            self.selected_id = id;
            cx.notify();
        }
    }

    pub fn select_relative(&mut self, delta: isize, cx: &mut Context<Self>) {
        let ids = review_selectable_ids(self.current());
        if ids.is_empty() {
            return;
        }
        let current = self
            .selected_id
            .as_ref()
            .and_then(|sel| ids.iter().position(|id| id == sel));
        let next_ix = match current {
            Some(ix) => {
                (ix as isize + delta).clamp(0, ids.len().saturating_sub(1) as isize) as usize
            }
            None if delta < 0 => ids.len() - 1,
            None => 0,
        };
        self.selected_id = Some(ids[next_ix].clone());
        cx.notify();
    }

    pub fn open_selected(&mut self, cx: &mut Context<Self>) {
        let target = self
            .selected_id
            .clone()
            .filter(|sel| self.current().iter().any(|it| &it.id == sel))
            .or_else(|| self.current().first().map(|it| it.id.clone()));
        if let Some(id) = target {
            self.selected_id = Some(id.clone());
            cx.emit(ReviewEvent::OpenMemory(id));
            cx.notify();
        }
    }

    /// Space on the highlighted row.
    pub fn toggle_highlighted(&mut self, cx: &mut Context<Self>) {
        if self.progress.is_some() {
            return;
        }
        let Some(id) = self
            .selected_id
            .clone()
            .filter(|sel| self.current().iter().any(|it| &it.id == sel))
        else {
            return;
        };
        self.toggle_checked(id, cx);
    }

    fn toggle_checked(&mut self, id: String, cx: &mut Context<Self>) {
        if !self.checked.remove(&id) {
            self.checked.insert(id);
        }
        self.armed = None;
        cx.notify();
    }

    fn toggle_all(&mut self, cx: &mut Context<Self>) {
        let ids = review_selectable_ids(self.current());
        if !ids.is_empty() && ids.iter().all(|id| self.checked.contains(id)) {
            self.checked.clear();
        } else {
            self.checked = ids.into_iter().collect();
        }
        self.armed = None;
        cx.notify();
    }

    /// First click on a destructive action arms it; the second runs it.
    fn request(&mut self, kind: BatchKind, row: Option<String>, cx: &mut Context<Self>) {
        if !is_review_mutation_enabled(self.write_mode, self.progress.is_some()) {
            return;
        }
        let ids = match &row {
            Some(id) => vec![id.clone()],
            None => checked_in_order(self.current(), &self.checked),
        };
        if ids.is_empty() {
            return;
        }
        let armed = Armed { kind, row };
        if kind.is_destructive() && self.armed.as_ref() != Some(&armed) {
            self.armed = Some(armed);
            cx.notify();
            return;
        }
        self.armed = None;
        cx.emit(ReviewEvent::Run(kind, ids));
        cx.notify();
    }

    fn render_checkbox(
        &self,
        id: impl Into<gpui::ElementId>,
        state: Toggled,
        label: SharedString,
        enabled: bool,
    ) -> gpui::Stateful<gpui::Div> {
        let theme = self.theme;
        let on = state != Toggled::False;
        div()
            .id(id)
            .focusable()
            .role(Role::CheckBox)
            .aria_toggled(state)
            .aria_label(label)
            .flex_shrink_0()
            .size(px(18.))
            .rounded(px(4.))
            .border_1()
            .border_color(if on {
                theme.accent
            } else {
                theme.border_strong
            })
            .bg(if on { theme.accent } else { theme.bg_sunken })
            .flex()
            .items_center()
            .justify_center()
            .when(enabled, |el| el.cursor_pointer())
            .when(!enabled, |el| el.opacity(0.5))
            .focus_visible(move |s| s.border_color(theme.text_primary))
            .on_mouse_down(gpui::MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .when(state == Toggled::True, |el| {
                el.child(render_ui_icon(UiIcon::Check, 11.0, theme.primary_btn_fg))
            })
            .when(state == Toggled::Mixed, |el| {
                el.child(div().w(px(8.)).h(px(2.)).bg(theme.primary_btn_fg))
            })
    }

    fn action_button(
        &self,
        id: impl Into<gpui::ElementId>,
        kind: BatchKind,
        label: String,
        armed: bool,
        row: Option<String>,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = self.theme;
        if !self.write_mode {
            return kit::button_disabled(id, label, "turn on editing in Settings", &theme)
                .tooltip(tooltip_view("Turn on editing in Settings first", theme))
                .into_any_element();
        }
        if self.progress.is_some() {
            return kit::button_disabled(id, label, "another change is running", &theme)
                .into_any_element();
        }
        let style = match kind {
            BatchKind::Approve if row.is_none() => ButtonKind::Primary,
            BatchKind::Approve | BatchKind::Release => ButtonKind::Secondary,
            BatchKind::Reject | BatchKind::Forget => ButtonKind::Danger,
        };
        let label = if armed {
            format!("Confirm {}", label.to_lowercase())
        } else {
            label
        };
        let tip: SharedString = match (kind, armed) {
            (_, true) => "Click again to delete. This cannot be undone.".into(),
            (BatchKind::Approve, _) => "Make recallable by agents".into(),
            (BatchKind::Reject, _) => "Delete without storing".into(),
            (BatchKind::Release, _) => "Let agents recall it again".into(),
            (BatchKind::Forget, _) => "Delete from the store".into(),
        };
        kit::button(id, label, style, &theme)
            .when(armed, |el| {
                el.bg(theme.danger_soft).border_color(theme.danger)
            })
            .tooltip(tooltip_view(tip, theme))
            .on_mouse_down(gpui::MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(move |this, _, _, cx| {
                cx.stop_propagation();
                this.request(kind, row.clone(), cx);
            }))
            .into_any_element()
    }

    fn cancel_button(&self, id: impl Into<gpui::ElementId>, cx: &mut Context<Self>) -> AnyElement {
        kit::button(id, "Cancel", ButtonKind::Subtle, &self.theme)
            .on_mouse_down(gpui::MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(|this, _, _, cx| {
                cx.stop_propagation();
                this.armed = None;
                cx.notify();
            }))
            .into_any_element()
    }

    fn row_kinds(&self) -> (BatchKind, BatchKind) {
        match self.tab {
            ReviewTab::Pending => (BatchKind::Approve, BatchKind::Reject),
            ReviewTab::Quarantined => (BatchKind::Release, BatchKind::Forget),
        }
    }

    fn render_item_row(
        &self,
        ix: usize,
        item: &ReviewQueueItem,
        now_ms: i64,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = self.theme;
        let is_highlighted = self.selected_id.as_deref() == Some(item.id.as_str());
        let is_checked = self.checked.contains(&item.id);
        let id_open = item.id.clone();
        let id_check = item.id.clone();
        let (keep, drop) = self.row_kinds();
        let armed_drop = self
            .armed
            .as_ref()
            .is_some_and(|a| a.row.as_deref() == Some(item.id.as_str()));

        let age = format_relative_age(item.created_at, now_ms);
        let type_color = theme.type_color(&item.node_type);
        let mut meta_parts = vec![item.node_type.clone()];
        if item.namespace != "default" {
            meta_parts.push(item.namespace.clone());
        }
        meta_parts.push(if self.tab == ReviewTab::Quarantined {
            format!("held {age} ago")
        } else {
            format!("{age} ago")
        });
        if let Some(conf) = item.confidence {
            meta_parts.push(format!("confidence {:.0}%", conf * 100.0));
        }
        let reason_line: Option<String> = match self.tab {
            ReviewTab::Pending => item.reason.clone(),
            ReviewTab::Quarantined => {
                let reasons = humanize_quarantine_reason(item.reason.as_deref().unwrap_or(""));
                Some(if reasons.is_empty() {
                    "Flagged by the write gate".to_string()
                } else {
                    reasons.join(" · ")
                })
            }
        };
        let preview: SharedString = if is_highlighted && item.id.starts_with("draft:") {
            item.content.clone()
        } else {
            item.preview.clone()
        }
        .into();

        div()
            .id(("review-row", ix))
            .focusable()
            .role(Role::ListItem)
            .aria_selected(is_highlighted)
            .aria_label(preview.clone())
            .cursor_pointer()
            .w_full()
            .px(px(12.))
            .py(px(12.))
            .rounded(px(8.))
            .border_1()
            .border_color(if is_highlighted {
                theme.accent
            } else {
                gpui::transparent_black()
            })
            .bg(if is_checked {
                theme.bg_selected
            } else {
                theme.bg_panel
            })
            .hover(move |s| {
                s.bg(if is_checked {
                    theme.bg_selected
                } else {
                    theme.bg_hover
                })
            })
            .focus_visible(move |s| s.border_color(theme.accent))
            .flex()
            .items_start()
            .gap(px(12.))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.selected_id = Some(id_open.clone());
                cx.emit(ReviewEvent::OpenMemory(id_open.clone()));
                cx.notify();
            }))
            .child(
                div().pt(px(1.)).child(
                    self.render_checkbox(
                        ("review-check", ix),
                        if is_checked {
                            Toggled::True
                        } else {
                            Toggled::False
                        },
                        format!("Select: {}", item.preview).into(),
                        self.progress.is_none(),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        cx.stop_propagation();
                        if this.progress.is_none() {
                            this.toggle_checked(id_check.clone(), cx);
                        }
                    })),
                ),
            )
            .child(
                div()
                    .flex_1()
                    .min_w(px(0.))
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(7.))
                            .min_w(px(0.))
                            .child(status_dot(type_color))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w(px(0.))
                                    .text_size(px(kit::text::READ))
                                    .line_height(px(20.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(theme.text_primary)
                                    .child(preview),
                            ),
                    )
                    .child(
                        div()
                            .text_size(px(kit::text::SM))
                            .line_height(px(17.))
                            .font_features(tabular_nums())
                            .text_color(theme.text_muted)
                            .child(SharedString::from(meta_parts.join(" · "))),
                    )
                    .when_some(reason_line, |col, reason| {
                        let quarantined = self.tab == ReviewTab::Quarantined;
                        col.child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(6.))
                                .when(quarantined, |r| {
                                    r.child(render_ui_icon(UiIcon::Warning, 12.0, theme.danger))
                                })
                                .child(
                                    div()
                                        .text_size(px(kit::text::SM))
                                        .line_height(px(17.))
                                        .text_color(theme.text_secondary)
                                        .child(SharedString::from(reason)),
                                ),
                        )
                    }),
            )
            .child(
                div()
                    .flex_shrink_0()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .when(!armed_drop, |el| {
                        el.child(self.action_button(
                            ("review-keep", ix),
                            keep,
                            keep.verb().to_string(),
                            false,
                            Some(item.id.clone()),
                            cx,
                        ))
                    })
                    .when(armed_drop, |el| {
                        el.child(self.cancel_button(("review-cancel", ix), cx))
                    })
                    .child(self.action_button(
                        ("review-drop", ix),
                        drop,
                        drop.verb().to_string(),
                        armed_drop,
                        Some(item.id.clone()),
                        cx,
                    )),
            )
            .into_any_element()
    }

    fn render_toolbar(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        let ids = review_selectable_ids(self.current());
        let n_checked = ids.iter().filter(|id| self.checked.contains(*id)).count();
        let state = if n_checked == 0 {
            Toggled::False
        } else if n_checked == ids.len() {
            Toggled::True
        } else {
            Toggled::Mixed
        };
        let (keep, drop) = self.row_kinds();
        let armed_bulk = self.armed.as_ref().is_some_and(|a| a.row.is_none());
        let label = if n_checked == 0 {
            "Select all".to_string()
        } else {
            format!("{n_checked} selected")
        };

        let actions: AnyElement = if let Some(p) = self.progress {
            let fraction = if p.total == 0 {
                0.0
            } else {
                p.done as f32 / p.total as f32
            };
            div()
                .id("review-batch-progress")
                .role(Role::ProgressIndicator)
                .aria_label(SharedString::from(batch_progress_label(p)))
                .flex()
                .items_center()
                .gap(px(10.))
                .child(
                    div()
                        .text_size(px(kit::text::SM))
                        .font_features(tabular_nums())
                        .text_color(theme.text_secondary)
                        .child(SharedString::from(batch_progress_label(p))),
                )
                .child(
                    div()
                        .w(px(120.))
                        .h(px(4.))
                        .rounded(px(2.))
                        .bg(theme.bg_sunken)
                        .child(
                            div()
                                .h_full()
                                .rounded(px(2.))
                                .w(relative(fraction.max(0.04)))
                                .bg(theme.accent),
                        ),
                )
                .into_any_element()
        } else if n_checked == 0 {
            div()
                .text_size(px(kit::text::SM))
                .text_color(theme.text_muted)
                .child("Select memories to act on several at once")
                .into_any_element()
        } else {
            div()
                .flex()
                .items_center()
                .gap(px(6.))
                .when(armed_bulk, |el| {
                    el.child(self.cancel_button("review-bulk-cancel", cx))
                })
                .when(!armed_bulk, |el| {
                    el.child(self.action_button(
                        "review-bulk-keep",
                        keep,
                        format!("{} {n_checked}", keep.verb()),
                        false,
                        None,
                        cx,
                    ))
                })
                .child(self.action_button(
                    "review-bulk-drop",
                    drop,
                    format!("{} {n_checked}", drop.verb()),
                    armed_bulk,
                    None,
                    cx,
                ))
                .into_any_element()
        };

        div()
            .id("review-toolbar")
            .w_full()
            .min_h(px(44.))
            .pl(px(32.))
            .pr(px(20.) + self.overlay_right_inset)
            .py(px(6.))
            .border_b_1()
            .border_color(theme.border_subtle)
            .flex()
            .items_center()
            .justify_between()
            .gap(px(12.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(
                        self.render_checkbox(
                            "review-check-all",
                            state,
                            "Select all".into(),
                            self.progress.is_none(),
                        )
                        .on_click(cx.listener(|this, _, _, cx| {
                            if this.progress.is_none() {
                                this.toggle_all(cx);
                            }
                        })),
                    )
                    .child(
                        div()
                            .text_size(px(kit::text::SM))
                            .font_features(tabular_nums())
                            .text_color(theme.text_secondary)
                            .child(SharedString::from(label)),
                    ),
            )
            .child(actions)
            .into_any_element()
    }

    fn render_error(&self, err: &ReviewLoadError, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        let bar = if err.is_capability_missing() {
            NoticeKind::Warning
        } else {
            NoticeKind::Danger
        };
        div()
            .flex_1()
            .px(px(24.))
            .flex()
            .items_center()
            .justify_center()
            .child(
                div()
                    .id("review-error-card")
                    .w_full()
                    .max_w(px(480.))
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .child(
                        div()
                            .text_size(px(kit::text::READ))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(theme.text_primary)
                            .child(err.title()),
                    )
                    .child(kit::notice(bar, err.message().to_string(), &theme))
                    .child(
                        div()
                            .flex()
                            .gap(px(8.))
                            .child(
                                kit::button(
                                    "review-retry-btn",
                                    "Retry",
                                    ButtonKind::Secondary,
                                    &theme,
                                )
                                .on_click(cx.listener(
                                    |_, _, _, cx| {
                                        cx.emit(ReviewEvent::Refresh);
                                    },
                                )),
                            )
                            .child(
                                kit::button(
                                    "review-error-settings-btn",
                                    "Settings",
                                    ButtonKind::Subtle,
                                    &theme,
                                )
                                .on_click(cx.listener(
                                    |_, _, _, cx| {
                                        cx.emit(ReviewEvent::OpenSettings);
                                    },
                                )),
                            ),
                    ),
            )
            .into_any_element()
    }
}

impl Render for ReviewView {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = self.theme;
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let scroll_handle = self.scroll_handle.clone();
        let subtitle = review_header_subtitle(
            self.loading,
            self.items.len(),
            self.quarantined.len(),
            self.error.as_ref(),
        );

        let header = div()
            .id("review-page-header")
            .w_full()
            .min_w(px(0.))
            .pt(px(22.))
            .pb(px(12.))
            .pl(px(20.))
            .pr(px(20.) + self.overlay_right_inset)
            .flex()
            .items_start()
            .justify_between()
            .gap(px(12.))
            .child(
                div()
                    .min_w(px(0.))
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .child(
                        div()
                            .text_size(px(kit::text::TITLE))
                            .line_height(px(26.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(theme.text_primary)
                            .child("Review"),
                    )
                    .children(subtitle.map(|subtitle| {
                        div()
                            .text_size(px(kit::text::BASE))
                            .line_height(px(18.))
                            .text_color(theme.text_muted)
                            .child(subtitle)
                    })),
            )
            .child(
                kit::button(
                    "review-refresh-btn",
                    "Refresh",
                    ButtonKind::Secondary,
                    &theme,
                )
                .tooltip(tooltip_view("Reload both queues", theme))
                .on_click(cx.listener(|_, _, _, cx| cx.emit(ReviewEvent::Refresh))),
            );

        let weak = cx.entity().downgrade();
        let weak2 = weak.clone();
        let tabs = div()
            .w_full()
            .pl(px(20.))
            .pr(px(20.) + self.overlay_right_inset)
            .pb(px(12.))
            .border_b_1()
            .border_color(theme.border_subtle)
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(div().flex().child(kit::segmented(
                "review-tabs",
                "Review queues",
                vec![
                    Segment::new(
                        format!("Needs approval · {}", self.items.len()),
                        self.tab == ReviewTab::Pending,
                        move |_, _, cx| {
                            let _ = weak.update(cx, |v, cx| v.set_tab(ReviewTab::Pending, cx));
                        },
                    ),
                    Segment::new(
                        format!("Quarantined · {}", self.quarantined.len()),
                        self.tab == ReviewTab::Quarantined,
                        move |_, _, cx| {
                            let _ =
                                weak2.update(cx, |v, cx| v.set_tab(ReviewTab::Quarantined, cx));
                        },
                    ),
                ],
                &theme,
            )))
            .child(
                div()
                    .text_size(px(kit::text::SM))
                    .line_height(px(17.))
                    .text_color(theme.text_muted)
                    .child(match self.tab {
                        ReviewTab::Pending => {
                            "Agents asked to store these. Approve to make them recallable; reject to delete them."
                        }
                        ReviewTab::Quarantined => {
                            "Held back because they look like prompt injection or data theft. Release only what you trust; forget deletes."
                        }
                    }),
            )
            .when_some(review_gate_notice(self.write_mode), |col, notice| {
                col.child(
                    div()
                        .flex()
                        .items_center()
                        .justify_between()
                        .gap(px(10.))
                        .child(kit::notice(NoticeKind::Info, notice, &theme))
                        .child(
                            kit::button(
                                "review-open-settings-btn",
                                "Settings",
                                ButtonKind::Secondary,
                                &theme,
                            )
                            .on_click(cx.listener(|_, _, _, cx| {
                                cx.emit(ReviewEvent::OpenSettings);
                            })),
                        ),
                )
            });

        let current_empty = self.current().is_empty();
        let show_error = self.tab == ReviewTab::Pending && self.error.is_some();
        let body: AnyElement = if show_error {
            let err = self
                .error
                .clone()
                .unwrap_or(ReviewLoadError::Other(String::new()));
            self.render_error(&err, cx)
        } else if self.loading && current_empty {
            div()
                .flex_1()
                .flex()
                .items_center()
                .justify_center()
                .child(
                    div()
                        .text_size(px(kit::text::BASE))
                        .text_color(theme.text_muted)
                        .child("Loading…"),
                )
                .into_any_element()
        } else if current_empty {
            let (title, hint) = match self.tab {
                ReviewTab::Pending => (
                    "Nothing waiting for approval",
                    "When an agent stores a memory with review on, it waits here until you decide.",
                ),
                ReviewTab::Quarantined => (
                    "Nothing quarantined",
                    "Memories that look like prompt injection or data theft are held here instead of being recalled.",
                ),
            };
            div()
                .id("review-empty-state")
                .flex_1()
                .px(px(24.))
                .flex()
                .items_center()
                .justify_center()
                .child(kit::empty_state(title, hint, &theme))
                .into_any_element()
        } else {
            let rows: Vec<AnyElement> = self
                .current()
                .to_vec()
                .iter()
                .enumerate()
                .map(|(ix, item)| self.render_item_row(ix, item, now_ms, cx))
                .collect();
            div()
                .flex_1()
                .min_h(px(0.))
                .w_full()
                .flex()
                .flex_col()
                .child(self.render_toolbar(cx))
                .child(
                    div()
                        .relative()
                        .flex_1()
                        .min_h(px(0.))
                        .w_full()
                        .child(
                            div()
                                .id("review-scroll")
                                .size_full()
                                .overflow_y_scroll()
                                .track_scroll(&self.scroll_handle)
                                .pl(px(20.))
                                .pr(px(20.) + self.overlay_right_inset)
                                .py(px(12.))
                                .flex()
                                .flex_col()
                                .gap(px(8.))
                                .children(rows),
                        )
                        .child(render_vertical_scroll_overlay(
                            scroll_handle,
                            theme.bg_app,
                            theme,
                        )),
                )
                .into_any_element()
        };

        div()
            .id("review-view-root")
            .flex_1()
            .h_full()
            .min_w(px(0.))
            .overflow_hidden()
            .bg(theme.bg_app)
            .flex()
            .flex_col()
            .child(header)
            .child(tabs)
            .child(body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str) -> ReviewQueueItem {
        ReviewQueueItem {
            id: id.to_string(),
            short_id: id.to_string(),
            preview: id.to_string(),
            content: id.to_string(),
            node_type: "fact".to_string(),
            namespace: "default".to_string(),
            created_at: 100,
            confidence: None,
            reason: None,
        }
    }

    #[test]
    fn review_gate_and_selection_helpers_enforce_write_mode() {
        assert!(!is_review_mutation_enabled(false, false));
        assert!(is_review_mutation_enabled(true, false));
        assert!(!is_review_mutation_enabled(true, true));
        assert!(review_gate_notice(false).is_some());
        assert_eq!(review_gate_notice(true), None);

        let items = vec![item("m1"), item("m2")];
        assert_eq!(review_selectable_ids(&items), vec!["m1", "m2"]);

        let cap_err = ReviewLoadError::CapabilityMissing(
            "This writer exposes 24 tools and not `memos_review`.".to_string(),
        );
        assert!(cap_err.is_capability_missing());
        assert_eq!(cap_err.title(), "Review queue unavailable");
        assert_eq!(
            review_header_subtitle(false, 0, 2, Some(&cap_err)),
            Some("This writer can't list approvals")
        );
        // Loaded counts are on the tabs; the header doesn't repeat them.
        assert_eq!(review_header_subtitle(false, 3, 0, None), None);
        assert_eq!(review_header_subtitle(true, 0, 0, None), Some("Loading…"));
        assert_eq!(
            review_header_subtitle(true, 0, 2, None),
            Some("Loading approvals…")
        );
    }

    #[test]
    fn batch_summaries_report_partial_failures() {
        assert_eq!(
            batch_summary(BatchKind::Approve, 3, 3, None),
            "Approved 3 memories"
        );
        assert_eq!(
            batch_summary(BatchKind::Release, 1, 1, None),
            "Released 1 memory"
        );
        assert_eq!(
            batch_summary(BatchKind::Forget, 2, 3, Some("Writer timed out")),
            "Forgot 2 of 3 memories. 1 failed: Writer timed out"
        );
        assert_eq!(
            batch_summary(BatchKind::Reject, 0, 2, Some("Writer timed out")),
            "Could not reject 2 memories: Writer timed out"
        );
    }

    #[test]
    fn batch_progress_and_order_follow_the_list() {
        let p = BatchProgress {
            kind: BatchKind::Approve,
            done: 1,
            total: 5,
        };
        assert_eq!(batch_progress_label(p), "Approving 2 of 5…");
        assert_eq!(
            batch_progress_label(BatchProgress {
                kind: BatchKind::Forget,
                done: 0,
                total: 1
            }),
            "Forgetting…"
        );
        let items = vec![item("a"), item("b"), item("c")];
        let checked: HashSet<String> = ["c", "a"].iter().map(|s| s.to_string()).collect();
        assert_eq!(checked_in_order(&items, &checked), vec!["a", "c"]);
        assert!(BatchKind::Reject.is_destructive());
        assert!(!BatchKind::Release.is_destructive());
        assert_eq!(BatchKind::Forget.tab(), ReviewTab::Quarantined);
    }
}
