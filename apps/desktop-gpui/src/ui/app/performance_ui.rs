//! An on-demand view of reads the user has already made. Rendering this
//! dialog never initiates a store query, a network request or a sampling loop.
use std::rc::Rc;
use std::time::Duration;

use gpui::{
    AnyElement, ClipboardItem, Context, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Role, StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder, px,
};

use super::{MemOSApp, PopoverOwner};
use crate::core::db::DbError;
use crate::core::health::HealthPanelFilter;
use crate::ui::performance::{HISTORY, Operation, Performance, duration_label, search_label};
use crate::ui::views::kit::{self, ButtonKind, ModalShell};
use crate::ui::views::{ThemePalette, tabular_nums, tooltip_view};

impl MemOSApp {
    pub(super) fn record_read<T>(
        &mut self,
        op: Operation,
        elapsed: Duration,
        result: &Result<T, DbError>,
        cx: &mut Context<Self>,
    ) {
        self.performance.record(op, elapsed, result);
        if self.show_performance {
            cx.notify();
        }
    }

    pub(super) fn open_performance(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.dismiss_popovers(PopoverOwner::None, cx);
        self.close_all_modals();
        self.show_performance = true;
        window.focus(&self.focus_handle, cx);
        cx.notify();
    }

    pub(super) fn close_performance(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.show_performance = false;
        window.focus(&self.focus_handle, cx);
        cx.notify();
    }

    pub(super) fn performance_button(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        div()
            .id("footer-performance")
            .focusable()
            .role(Role::Button)
            .aria_label("Performance and read timings")
            .cursor_pointer()
            .tooltip(tooltip_view("Inspect startup and read timings", theme))
            .flex_shrink_0()
            .flex()
            .items_center()
            .gap(px(6.))
            .rounded(px(4.))
            .px(px(6.))
            .h(px(22.))
            .text_size(px(12.))
            .text_color(theme.text_secondary)
            .hover(move |s| s.bg(theme.bg_elevated).text_color(theme.text_primary))
            .focus_visible(move |s| s.border_1().border_color(theme.accent))
            .child(
                div().flex().items_end().gap(px(2.)).children(
                    [5., 11., 8., 13.]
                        .map(|h| div().w(px(2.)).h(px(h)).bg(theme.accent).rounded(px(1.))),
                ),
            )
            .child("Performance")
            .on_click(cx.listener(|app, _, window, cx| app.open_performance(window, cx)))
            .into_any_element()
    }

    pub(super) fn render_performance(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        let entity = cx.entity();
        let startup = self.timeline.snapshot_report();
        let frame = startup.first_frame_ms;
        let page = startup.first_list_page_ms;
        let fts = self.overview.as_ref().and_then(|ov| ov.has_fts5());
        let metrics = [
            ("First frame", duration_label(frame)),
            ("First list ready", duration_label(page)),
            ("Text search", search_label(fts).to_owned()),
        ];
        let mut shell = ModalShell::new("performance-dialog", "Performance")
            .subtitle(format!(
                "This window · Last {HISTORY} reads per operation · Nothing is uploaded"
            ))
            .width(606.)
            .child(
                div()
                    .flex()
                    .flex_shrink_0()
                    .w_full()
                    .rounded(px(8.))
                    .overflow_hidden()
                    .bg(theme.bg_app)
                    .border_1()
                    .border_color(theme.border)
                    .children(metrics.into_iter().enumerate().map(|(i, (label, value))| {
                        div()
                            .flex_1()
                            .min_w(px(0.))
                            .flex()
                            .flex_col()
                            .gap(px(4.))
                            .py(px(12.))
                            .px(px(14.))
                            .when(i > 0, |s| s.border_l_1().border_color(theme.border))
                            .child(kit::section_label(label, &theme))
                            .child(
                                div()
                                    .text_size(px(20.))
                                    .line_height(px(25.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .font_features(tabular_nums())
                                    .text_color(theme.text_primary)
                                    .truncate()
                                    .child(value),
                            )
                    })),
            );
        let peak = self.performance.peak_ms();
        let mut readings = div()
            .w_full()
            .flex()
            .flex_col()
            .flex_shrink_0()
            .font_features(tabular_nums())
            .text_size(px(12.))
            .text_color(theme.text_secondary)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .pb(px(7.))
                    .text_color(theme.text_muted)
                    .child(div().w(px(120.)).child("Operation"))
                    .child(div().flex_1().child("Oldest → latest"))
                    .child(numeric("Last"))
                    .child(numeric("Median"))
                    .child(div().w(px(42.)).text_right().child("Runs")),
            );
        for op in Operation::ALL {
            let samples = self.performance.samples(op);
            let last = samples.back();
            let failures = samples.iter().filter(|s| s.failure.is_some()).count();
            let last_label = duration_label(last.map(|s| s.ms));
            let median_label = duration_label(self.performance.median(op));
            let count = samples.len();
            let error = last.and_then(|s| s.failure);
            let description = match error {
                Some(cause) => format!("{} · {cause}", op.label()),
                None => op.label().to_owned(),
            };
            readings = readings.child(
                div().id(("performance-row", op as usize)).role(Role::Status)
                    .aria_label(format!("{description}. Last {last_label}, median {median_label}, {count} runs, {failures} failed"))
                    .flex().items_center().gap(px(8.)).py(px(9.)).border_t_1().border_color(theme.border)
                    .child(div().w(px(120.)).flex().flex_col()
                        .text_color(theme.text_primary).font_weight(FontWeight::MEDIUM)
                        .child(op.label())
                        .when(failures > 0, |col| col.child(div().text_size(px(11.)).text_color(theme.danger)
                            .child(error.map_or_else(|| format!("{failures} failed"), str::to_owned)))))
                    .child(div().flex_1().min_w(px(0.)).h(px(24.)).flex().items_end().gap(px(2.))
                        .children((0..HISTORY).map(|slot| {
                            let sample = slot.checked_sub(HISTORY - count).and_then(|i| samples.get(i));
                            let (height, color) = match sample {
                                Some(s) => ((s.ms / peak.max(0.01) * 24.).max(2.) as f32,
                                    if s.failure.is_some() { theme.danger } else { theme.accent }),
                                None => (1., theme.border_strong),
                            };
                            div().flex_1().h(px(height)).bg(color).rounded(px(1.))
                        })))
                    .child(numeric(last_label))
                    .child(numeric(median_label))
                    .child(div().w(px(42.)).text_right().text_color(theme.text_muted).child(count.to_string()))
            );
        }
        let helper = if self.performance.is_empty() {
            "Search, scroll to another page, open a memory or switch to Graph to collect timings."
                .to_string()
        } else {
            format!(
                "Tallest bar = {}. Medians exclude failed reads. Timings include background scheduling and exclude typing delay, graph layout and painting.",
                duration_label(Some(peak))
            )
        };
        shell = shell.child(readings).child(explanation(helper, theme));
        if fts == Some(false) {
            shell = shell.child(kit::notice(kit::NoticeKind::Info,
                "This store uses substring search. A query may scan every memory. Store health explains the missing text index.", &theme));
        }
        if let Some(report) = &self.health_report
            && report
                .missing_indexes
                .iter()
                .any(|name| name == "idx_nodes_recency_sort")
        {
            shell = shell.child(kit::notice(
                kit::NoticeKind::Warning,
                "The recency index is missing. Open Store health to review list performance.",
                &theme,
            ));
        }
        shell
            .footer_note(div().child("No paths, IDs or memory text"))
            .action(
                kit::button(
                    "performance-reset",
                    "Reset reads",
                    ButtonKind::Subtle,
                    &theme,
                )
                .on_click(cx.listener(|app, _, _, cx| {
                    app.performance = Performance::default();
                    cx.notify();
                })),
            )
            .action(
                kit::button(
                    "performance-health",
                    "Store health",
                    ButtonKind::Secondary,
                    &theme,
                )
                .on_click(cx.listener(|app, _, window, cx| {
                    app.open_health_modal(HealthPanelFilter::All, window, cx);
                })),
            )
            .action(
                kit::button(
                    "performance-copy",
                    "Copy timings",
                    ButtonKind::Primary,
                    &theme,
                )
                .on_click(cx.listener(move |app, _, window, cx| {
                    let report = app.performance.report(frame, page, fts);
                    cx.write_to_clipboard(ClipboardItem::new_string(report));
                    app.close_performance(window, cx);
                    app.set_notice("Timings copied without memory text, queries or paths", cx);
                })),
            )
            .render(
                &theme,
                Rc::new(move |window, cx| {
                    entity.update(cx, |app, cx| app.close_performance(window, cx))
                }),
            )
    }
}

fn numeric(value: impl Into<gpui::SharedString>) -> gpui::Div {
    div().w(px(76.)).text_right().child(value.into())
}

fn explanation(text: String, theme: ThemePalette) -> gpui::Div {
    div()
        .text_size(px(12.))
        .line_height(px(17.))
        .text_color(theme.text_muted)
        .child(text)
}
