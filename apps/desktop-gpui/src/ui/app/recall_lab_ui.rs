//! Recall X-Ray & Bitemporal Time-Travel Lab modal.
//!
//! Lets developers simulate any agent query against the local SQLite store,
//! inspect the 4-signal retrieval attribution bar (lexical, importance, trust,
//! recency), scrub bitemporal "As-Of" history to diff what changed since then,
//! toggle U-shape attention ordering, and inspect exact token budget cutoffs.

use std::rc::Rc;
use std::time::{SystemTime, UNIX_EPOCH};

use gpui::{
    AnyElement, AppContext, ClipboardItem, Context, Entity, Focusable, FontWeight,
    InteractiveElement, IntoElement, ParentElement, ScrollHandle, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div, hsla, point,
    prelude::FluentBuilder, px,
};

use super::MemOSApp;
use crate::core::model::format_relative_age;
use crate::core::recall_lab::{
    RecallBudget, RecallExportFormat, RecallHit, RecallQueryOptions, RecallSimulation,
    TimeDiffBadge, TimeTravelPreset,
};
use crate::ui::request::RequestToken;
use crate::ui::views::kit::{
    self, ButtonKind, ModalShell, NoticeKind, Segment, button, button_disabled, empty_state,
    notice, segmented,
};
use crate::ui::views::{
    InputEvent, TextInput, ThemePalette, render_vertical_scroll_overlay, resolved_mono_font_family,
    tabular_nums,
};

#[derive(Default)]
pub(super) struct RecallLabState {
    pub open: bool,
    pub query_input: Option<Entity<TextInput>>,
    pub input_sub: Option<Subscription>,
    pub time_preset: TimeTravelPreset,
    pub budget: RecallBudget,
    pub u_shape: bool,
    pub muted_ids: Vec<String>,
    pub loading: bool,
    pub simulation: Option<RecallSimulation>,
    pub error: Option<String>,
    pub scroll: ScrollHandle,
    pub generation: RequestToken,
    pub task: Option<Task<()>>,
}

impl RecallLabState {
    pub fn new() -> Self {
        Self {
            u_shape: true,
            ..Self::default()
        }
    }
}

impl MemOSApp {
    /// Open the Recall X-Ray & Time-Travel Lab modal, pre-seeding the query
    /// with the current search bar text if present.
    pub(super) fn open_recall_lab(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.dismiss_popovers(super::PopoverOwner::None, cx);
        self.close_all_modals();

        let theme = self.theme;
        let initial_query = self.filter.query.clone();

        let input = match self.recall_lab.query_input.clone() {
            Some(existing) => existing,
            None => {
                let entity = cx.new(|cx| {
                    TextInput::new(
                        cx,
                        "Ask what an agent would recall (e.g. auth, deploy, postgres)...",
                        theme,
                    )
                    .with_leading_icon(crate::ui::views::UiIcon::Search)
                });
                let sub =
                    cx.subscribe_in(&entity, window, |this, _, event, _window, cx| match event {
                        InputEvent::Submit(_) => this.run_recall_simulation(cx),
                        InputEvent::Cancel => {
                            this.close_recall_lab(cx);
                        }
                        InputEvent::Changed(_)
                        | InputEvent::MoveUp
                        | InputEvent::MoveDown
                        | InputEvent::BackspaceWhenEmpty => {}
                    });
                self.recall_lab.query_input = Some(entity.clone());
                self.recall_lab.input_sub = Some(sub);
                entity
            }
        };

        input.update(cx, |ti, cx| {
            ti.set_theme(theme, cx);
            if !initial_query.trim().is_empty() && ti.text().trim().is_empty() {
                ti.set_text(initial_query, cx);
            }
        });

        self.recall_lab.open = true;
        self.recall_lab.scroll.set_offset(point(px(0.), px(0.)));
        let focus_handle = input.focus_handle(cx);
        window.focus(&focus_handle, cx);
        self.run_recall_simulation(cx);
    }

    pub(super) fn close_recall_lab(&mut self, cx: &mut Context<Self>) {
        self.recall_lab.open = false;
        self.recall_lab.generation.advance();
        self.recall_lab.task = None;
        cx.notify();
    }

    fn set_recall_time_preset(&mut self, preset: TimeTravelPreset, cx: &mut Context<Self>) {
        if self.recall_lab.time_preset == preset {
            return;
        }
        self.recall_lab.time_preset = preset;
        self.run_recall_simulation(cx);
    }

    fn set_recall_budget(&mut self, budget: RecallBudget, cx: &mut Context<Self>) {
        if self.recall_lab.budget == budget {
            return;
        }
        self.recall_lab.budget = budget;
        self.run_recall_simulation(cx);
    }

    fn toggle_recall_u_shape(&mut self, cx: &mut Context<Self>) {
        self.recall_lab.u_shape = !self.recall_lab.u_shape;
        self.run_recall_simulation(cx);
    }

    fn mute_recall_hit(&mut self, id: String, cx: &mut Context<Self>) {
        if !self.recall_lab.muted_ids.contains(&id) {
            self.recall_lab.muted_ids.push(id);
            self.run_recall_simulation(cx);
        }
    }

    fn unmute_recall_hit(&mut self, id: &str, cx: &mut Context<Self>) {
        let before = self.recall_lab.muted_ids.len();
        self.recall_lab.muted_ids.retain(|x| x != id);
        if self.recall_lab.muted_ids.len() != before {
            self.run_recall_simulation(cx);
        }
    }

    fn mute_redundant_recall_hits(&mut self, cx: &mut Context<Self>) {
        let Some(sim) = self.recall_lab.simulation.as_ref() else {
            return;
        };
        let ids = sim.redundant_hit_ids();
        let mut changed = false;
        for id in ids {
            if !self.recall_lab.muted_ids.contains(&id) {
                self.recall_lab.muted_ids.push(id);
                changed = true;
            }
        }
        if changed {
            self.run_recall_simulation(cx);
        }
    }

    fn clear_recall_mutes(&mut self, cx: &mut Context<Self>) {
        if !self.recall_lab.muted_ids.is_empty() {
            self.recall_lab.muted_ids.clear();
            self.run_recall_simulation(cx);
        }
    }

    fn copy_recall_prompt(&mut self, format: RecallExportFormat, cx: &mut Context<Self>) {
        let Some(sim) = self.recall_lab.simulation.as_ref() else {
            return;
        };
        let text = sim.format_prompt(format);
        if text.is_empty() {
            self.set_notice("No memories inside the token budget to copy", cx);
            return;
        }
        cx.write_to_clipboard(ClipboardItem::new_string(text));
        let kind = match format {
            RecallExportFormat::Plain => "prompt",
            RecallExportFormat::Markdown => "Markdown prompt",
        };
        let noun = if sim.included_count == 1 {
            "memory"
        } else {
            "memories"
        };
        self.set_notice(
            format!(
                "Copied {kind} ({} {noun} · ~{} tokens)",
                sim.included_count, sim.used_tokens
            ),
            cx,
        );
    }

    pub(super) fn run_recall_simulation(&mut self, cx: &mut Context<Self>) {
        let request = self.recall_lab.generation.advance();
        self.recall_lab.error = None;
        self.recall_lab.loading = true;
        cx.notify();

        let query = self
            .recall_lab
            .query_input
            .as_ref()
            .map(|e| e.read(cx).text().to_string())
            .unwrap_or_default();
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let opts = RecallQueryOptions {
            query,
            namespace: self.filter.namespace.clone(),
            as_of_ms: self.recall_lab.time_preset.as_of_ms(now_ms),
            budget_tokens: self.recall_lab.budget.max_tokens(),
            u_shape_ordered: self.recall_lab.u_shape,
            include_quarantined: false,
            excluded_ids: self.recall_lab.muted_ids.clone(),
        };

        let db_path = self.resolved_db.path.clone();
        let shared = self.shared_store.clone();

        self.recall_lab.task = Some(cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move { shared.with_store(&db_path, |s| s.simulate_recall(&opts)) })
                .await;
            let _ = this.update(cx, |app, cx| {
                if !app.recall_lab.generation.is_current(request) {
                    return;
                }
                app.recall_lab.loading = false;
                match res {
                    Ok(sim) => {
                        for hit in &sim.hits {
                            crate::telemetry::register_sensitive_text(&hit.content);
                        }
                        app.recall_lab.simulation = Some(sim);
                    }
                    Err(err) => {
                        app.recall_lab.error =
                            Some(super::sanitize_db_error(&err, &app.resolved_db.path));
                    }
                }
                cx.notify();
            });
        }));
    }

    pub(super) fn render_recall_lab_modal(
        &self,
        viewport_h: f32,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = self.theme;
        let entity = cx.entity();
        let sim = self.recall_lab.simulation.as_ref();

        let subtitle = match sim {
            Some(s) => {
                let ms = (s.elapsed_us as f64) / 1000.0;
                let ns_tag = s
                    .namespace
                    .as_deref()
                    .map(|n| format!(" · ns:{n}"))
                    .unwrap_or_default();
                format!(
                    "{ms:.1} ms · Focus {}% · {} candidates{ns_tag}",
                    s.focus_pct(),
                    s.candidate_count
                )
            }
            None if self.recall_lab.loading => "Simulating local hybrid recall...".to_string(),
            None => "Simulate what your agent recalls, why it ranked, and what changed over time"
                .to_string(),
        };

        // Time-travel scrubber segments.
        let time_segments = TimeTravelPreset::ALL
            .into_iter()
            .map(|preset| {
                let e = entity.clone();
                Segment::new(
                    preset.label(),
                    self.recall_lab.time_preset == preset,
                    move |_, _, cx| {
                        e.update(cx, |app, cx| app.set_recall_time_preset(preset, cx));
                    },
                )
            })
            .collect();

        // Token budget segments.
        let budget_segments = RecallBudget::ALL
            .into_iter()
            .map(|b| {
                let e = entity.clone();
                Segment::new(b.label(), self.recall_lab.budget == b, move |_, _, cx| {
                    e.update(cx, |app, cx| app.set_recall_budget(b, cx));
                })
            })
            .collect();

        // Query bar + Run button.
        let run_entity = entity.clone();
        let query_row = div()
            .flex()
            .items_center()
            .gap(px(kit::space::S2))
            .when_some(self.recall_lab.query_input.clone(), |el, input| {
                el.child(div().flex_1().min_w_0().child(input))
            })
            .child(
                button("recall-lab-run", "Simulate", ButtonKind::Primary, &theme).on_click(
                    move |_, _, cx| {
                        run_entity.update(cx, |app, cx| app.run_recall_simulation(cx));
                    },
                ),
            );

        // Controls bar: Time-Travel + Budget + U-Shape toggle.
        let u_entity = entity.clone();
        let u_active = self.recall_lab.u_shape;
        let u_btn = div()
            .id("recall-lab-ushape")
            .h(px(kit::CONTROL_H))
            .px(px(10.))
            .rounded(px(kit::CONTROL_RADIUS))
            .border_1()
            .cursor_pointer()
            .flex()
            .items_center()
            .gap(px(6.))
            .text_size(px(kit::text::SM))
            .when(u_active, |el| {
                el.bg(theme.accent_soft)
                    .border_color(theme.accent)
                    .text_color(theme.accent_text)
                    .font_weight(FontWeight::MEDIUM)
            })
            .when(!u_active, |el| {
                el.bg(theme.bg_elevated)
                    .border_color(theme.border)
                    .text_color(theme.text_muted)
            })
            .on_click(move |_, _, cx| {
                u_entity.update(cx, |app, cx| app.toggle_recall_u_shape(cx));
            })
            .child(if u_active {
                "U-Shape: ON"
            } else {
                "U-Shape: OFF"
            });

        let controls_row = div()
            .flex()
            .flex_wrap()
            .items_center()
            .justify_between()
            .gap(px(kit::space::S2))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(kit::space::S2))
                    .child(
                        div()
                            .text_size(px(kit::text::XS))
                            .text_color(theme.text_muted)
                            .child("As-Of"),
                    )
                    .child(segmented(
                        "recall-as-of",
                        "Time travel point",
                        time_segments,
                        &theme,
                    )),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(kit::space::S2))
                    .child(
                        div()
                            .text_size(px(kit::text::XS))
                            .text_color(theme.text_muted)
                            .child("Budget"),
                    )
                    .child(segmented(
                        "recall-budget",
                        "Token budget",
                        budget_segments,
                        &theme,
                    ))
                    .child(u_btn),
            );

        let mut shell = ModalShell::new("recall-lab-dialog", "Recall X-Ray & Time-Travel")
            .subtitle(subtitle)
            .width(820.)
            .child(query_row)
            .child(controls_row);

        if let Some(err) = self.recall_lab.error.as_deref() {
            shell = shell.child(notice(NoticeKind::Danger, err, &theme));
        }

        if let Some(sim) = sim {
            // Token budget & context-density gauge.
            shell = shell.child(render_budget_gauge(sim, &theme));

            // Time-Travel diff banner when scrubbed into the past.
            if sim.as_of_ms.is_some() {
                shell = shell.child(render_time_travel_banner(
                    sim,
                    self.recall_lab.time_preset,
                    entity.clone(),
                    &theme,
                ));
            }

            // Counterfactual What-If & In-Context Redundancy banner.
            if sim.redundant_count > 0 || !self.recall_lab.muted_ids.is_empty() {
                shell = shell.child(render_what_if_and_redundancy_bar(
                    sim,
                    &self.recall_lab.muted_ids,
                    entity.clone(),
                    &theme,
                ));
            }

            // Results list.
            let list_h = (viewport_h - 410.0).clamp(180.0, 360.0);
            if sim.hits.is_empty() {
                shell = shell.child(empty_state(
                    "No matching memories",
                    "Try a broader query, switch As-Of back to Now, or clear active namespace filters.",
                    &theme,
                ));
            } else {
                let mut rows = div()
                    .id("recall-lab-list")
                    .max_h(px(list_h))
                    .overflow_y_scroll()
                    .track_scroll(&self.recall_lab.scroll)
                    .flex()
                    .flex_col()
                    .gap(px(6.));

                let mut showed_cutoff_divider = false;
                for hit in &sim.hits {
                    if !hit.included_in_budget && !showed_cutoff_divider {
                        showed_cutoff_divider = true;
                        rows = rows.child(
                            div()
                                .py(px(4.))
                                .px(px(8.))
                                .rounded(px(4.))
                                .bg(theme.bg_sunken)
                                .border_1()
                                .border_color(theme.border_subtle)
                                .text_size(px(kit::text::XS))
                                .text_color(theme.text_muted)
                                .child(format!(
                                    "─── Cut off by {} token budget ({} dropped) ───",
                                    self.recall_lab.budget.label(),
                                    sim.dropped_count
                                )),
                        );
                    }
                    rows = rows.child(render_recall_hit_row(
                        hit,
                        sim.reference_now_ms,
                        sim.u_shape_ordered,
                        entity.clone(),
                        &theme,
                    ));
                }

                shell = shell.child(div().relative().child(rows).child(
                    render_vertical_scroll_overlay(
                        self.recall_lab.scroll.clone(),
                        theme.bg_floating,
                        theme,
                    ),
                ));
            }

            // Compact signal color legend.
            shell = shell.child(render_signal_legend(&theme));
        }

        // Footer actions.
        let has_included = sim.is_some_and(|s| s.included_count > 0);
        let copy_plain_entity = entity.clone();
        let copy_md_entity = entity.clone();
        let close_entity = entity.clone();

        let copy_plain_btn = if has_included {
            button(
                "recall-copy-plain",
                "Copy Prompt",
                ButtonKind::Primary,
                &theme,
            )
            .on_click(move |_, _, cx| {
                copy_plain_entity.update(cx, |app, cx| {
                    app.copy_recall_prompt(RecallExportFormat::Plain, cx);
                });
            })
            .into_any_element()
        } else {
            button_disabled(
                "recall-copy-plain",
                "Copy Prompt",
                "No memories inside token budget",
                &theme,
            )
            .into_any_element()
        };

        let copy_md_btn = if has_included {
            button(
                "recall-copy-md",
                "Copy Markdown",
                ButtonKind::Secondary,
                &theme,
            )
            .on_click(move |_, _, cx| {
                copy_md_entity.update(cx, |app, cx| {
                    app.copy_recall_prompt(RecallExportFormat::Markdown, cx);
                });
            })
            .into_any_element()
        } else {
            button_disabled(
                "recall-copy-md",
                "Copy Markdown",
                "No memories inside token budget",
                &theme,
            )
            .into_any_element()
        };

        let close_btn = button("recall-close", "Close", ButtonKind::Subtle, &theme)
            .on_click(move |_, _, cx| {
                close_entity.update(cx, |app, cx| app.close_recall_lab(cx));
            })
            .into_any_element();

        let on_dismiss = entity.clone();
        shell
            .footer_note(
                div()
                    .text_size(px(kit::text::XS))
                    .text_color(theme.text_muted)
                    .child("Click any memory to open in Inspector · Local read-only"),
            )
            .action(close_btn)
            .action(copy_md_btn)
            .action(copy_plain_btn)
            .render(
                &theme,
                Rc::new(move |_, cx| {
                    on_dismiss.update(cx, |app, cx| app.close_recall_lab(cx));
                }),
            )
    }
}

fn render_budget_gauge(sim: &RecallSimulation, theme: &ThemePalette) -> AnyElement {
    let fill = sim.budget_fill_ratio();
    let pct = (fill * 100.0).round() as u32;
    let bar_color = if fill >= 0.85 {
        theme.danger
    } else if fill >= 0.55 {
        theme.accent
    } else {
        theme.success
    };
    let density_note = if fill >= 0.85 {
        "Near budget cap"
    } else if fill >= 0.55 {
        "Moderate context density"
    } else {
        "Lean context window"
    };

    div()
        .p(px(10.))
        .rounded(px(8.))
        .bg(theme.bg_elevated)
        .border_1()
        .border_color(theme.border_subtle)
        .flex()
        .flex_col()
        .gap(px(6.))
        .child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .text_size(px(kit::text::SM))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(
                            div()
                                .font_weight(FontWeight::MEDIUM)
                                .font_features(tabular_nums())
                                .text_color(theme.text_primary)
                                .child(format!(
                                    "{} / {} tokens ({pct}%)",
                                    sim.used_tokens, sim.budget_tokens
                                )),
                        )
                        .child(
                            div()
                                .text_size(px(kit::text::XS))
                                .text_color(bar_color)
                                .child(density_note),
                        ),
                )
                .child(
                    div()
                        .text_size(px(kit::text::XS))
                        .font_features(tabular_nums())
                        .text_color(theme.text_muted)
                        .child(format!(
                            "{} in context · {} cut · {}",
                            sim.included_count,
                            sim.dropped_count,
                            if sim.u_shape_ordered {
                                "U-shape attention"
                            } else {
                                "Linear rank"
                            }
                        )),
                ),
        )
        .child(
            div()
                .h(px(6.))
                .w_full()
                .rounded(px(3.))
                .bg(theme.bg_sunken)
                .overflow_hidden()
                .child(
                    div()
                        .h_full()
                        .rounded(px(3.))
                        .bg(bar_color)
                        .w(gpui::relative(fill.max(0.01))),
                ),
        )
        .into_any_element()
}

fn render_time_travel_banner(
    sim: &RecallSimulation,
    preset: TimeTravelPreset,
    entity: Entity<MemOSApp>,
    theme: &ThemePalette,
) -> AnyElement {
    let mut banner = div()
        .p(px(10.))
        .rounded(px(8.))
        .bg(theme.accent_soft)
        .border_1()
        .border_color(theme.accent)
        .flex()
        .flex_col()
        .gap(px(6.))
        .child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(kit::text::SM))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(theme.accent_text)
                        .child(format!("Bitemporal Time-Travel · As of {}", preset.label())),
                )
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(10.))
                        .text_size(px(kit::text::XS))
                        .child(
                            div()
                                .font_features(tabular_nums())
                                .text_color(theme.success)
                                .child(format!("+{} gained since", sim.diff_gained_since)),
                        )
                        .child(
                            div()
                                .font_features(tabular_nums())
                                .text_color(theme.danger)
                                .child(format!("−{} lost/superseded", sim.diff_lost_since)),
                        )
                        .child(
                            div()
                                .font_features(tabular_nums())
                                .text_color(theme.text_muted)
                                .child(format!("~{} re-ranked", sim.diff_shifted)),
                        ),
                ),
        );

    if !sim.gained_since.is_empty() {
        let mut gained_row = div().flex().flex_wrap().items_center().gap(px(6.)).child(
            div()
                .text_size(px(kit::text::XS))
                .text_color(theme.text_muted)
                .child("Added after this point:"),
        );
        for item in sim.gained_since.iter().take(4) {
            let id = item.id.clone();
            let e = entity.clone();
            let chip_id = SharedString::from(format!("recall-gained-{}", item.id));
            gained_row = gained_row.child(
                div()
                    .id(chip_id)
                    .px(px(6.))
                    .py(px(2.))
                    .rounded(px(4.))
                    .bg(theme.bg_elevated)
                    .border_1()
                    .border_color(theme.border)
                    .cursor_pointer()
                    .text_size(px(kit::text::XS))
                    .text_color(theme.text_secondary)
                    .hover(|s| s.border_color(theme.accent))
                    .on_click(move |_, _, cx| {
                        e.update(cx, |app, cx| {
                            app.close_recall_lab(cx);
                            app.select_memory(id.clone(), false, cx);
                        });
                    })
                    .child(format!("+ {}", item.short_id)),
            );
        }
        banner = banner.child(gained_row);
    }

    banner.into_any_element()
}

fn render_recall_hit_row(
    hit: &RecallHit,
    now_ms: i64,
    u_shape_ordered: bool,
    entity: Entity<MemOSApp>,
    theme: &ThemePalette,
) -> AnyElement {
    let click_id = hit.id.clone();
    let row_id = SharedString::from(format!("recall-hit-{}", hit.id));
    let mono = resolved_mono_font_family();

    // Signal segment colors harmonized with the warm obsidian / parchment theme.
    let col_lex = theme.accent;
    let col_imp = theme.success;
    let col_tru = if theme.is_dark {
        hsla(210.0 / 360.0, 0.55, 0.65, 1.0)
    } else {
        hsla(212.0 / 360.0, 0.55, 0.42, 1.0)
    };
    let col_rec = if theme.is_dark {
        hsla(42.0 / 360.0, 0.68, 0.62, 1.0)
    } else {
        hsla(38.0 / 360.0, 0.72, 0.44, 1.0)
    };

    let s = hit.signals;
    let total_pct = (s.total * 100.0).round() as u32;
    let age_label = format_relative_age(hit.updated_at, now_ms);

    let rank_label = match (u_shape_ordered, hit.prompt_slot) {
        (true, Some(slot)) => format!("#{} → Slot {}", hit.relevance_rank, slot),
        (_, Some(_)) => format!("#{}", hit.relevance_rank),
        (_, None) => format!("#{} (cut)", hit.relevance_rank),
    };

    let mut badges = div().flex().items_center().gap(px(5.));
    match hit.diff {
        TimeDiffBadge::LostByNow => {
            badges = badges.child(pill("−LOST BY NOW", theme.danger_soft, theme.danger));
        }
        TimeDiffBadge::RankShifted(delta) => {
            let text = if delta > 0 {
                format!("↑{delta} now")
            } else {
                format!("↓{} now", -delta)
            };
            badges = badges.child(pill(&text, theme.bg_badge, theme.text_muted));
        }
        TimeDiffBadge::Unchanged => {}
    }
    if hit.promoted_by_what_if {
        badges = badges.child(pill("↑ PROMOTED", theme.accent_soft, theme.accent));
    }
    if let Some(pct) = hit.redundant_overlap_pct {
        badges = badges.child(pill(
            &format!("≈ DUP {pct}%"),
            theme.danger_soft,
            theme.danger,
        ));
    }
    if hit.has_contradiction {
        badges = badges.child(pill("CONFLICT", theme.danger_soft, theme.danger));
    }

    let mute_entity = entity.clone();
    let mute_id = hit.id.clone();
    let mute_btn_id = SharedString::from(format!("recall-mute-{}", hit.id));

    div()
        .id(row_id)
        .p(px(9.))
        .rounded(px(7.))
        .border_1()
        .cursor_pointer()
        .when(hit.included_in_budget, |el| {
            el.bg(theme.bg_panel).border_color(theme.border_subtle)
        })
        .when(!hit.included_in_budget, |el| {
            el.bg(theme.bg_sunken)
                .border_color(theme.border_subtle)
                .opacity(0.72)
        })
        .hover(|s| s.border_color(theme.accent).bg(theme.bg_hover))
        .on_click(move |_, _, cx| {
            entity.update(cx, |app, cx| {
                app.close_recall_lab(cx);
                app.select_memory(click_id.clone(), false, cx);
            });
        })
        .flex()
        .flex_col()
        .gap(px(5.))
        // Top line: Rank/Slot, ID, namespace, type, badges, tokens, total score.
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
                        .child(
                            div()
                                .font_family(mono)
                                .text_size(px(kit::text::XS))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(if hit.included_in_budget {
                                    theme.accent
                                } else {
                                    theme.text_muted
                                })
                                .child(rank_label),
                        )
                        .child(
                            div()
                                .font_family(mono)
                                .text_size(px(kit::text::XS))
                                .text_color(theme.text_muted)
                                .child(hit.short_id.clone()),
                        )
                        .child(
                            div()
                                .text_size(px(kit::text::XS))
                                .text_color(theme.text_muted)
                                .child(format!(
                                    "{} · {} · {} ago",
                                    hit.namespace, hit.node_type, age_label
                                )),
                        )
                        .child(badges),
                )
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(
                            div()
                                .font_family(mono)
                                .font_features(tabular_nums())
                                .text_size(px(kit::text::XS))
                                .text_color(theme.text_muted)
                                .child(format!("~{} tok", hit.tokens)),
                        )
                        .child(
                            div()
                                .font_family(mono)
                                .font_features(tabular_nums())
                                .text_size(px(kit::text::SM))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(theme.text_primary)
                                .child(format!("{total_pct}%")),
                        )
                        .child(
                            div()
                                .id(mute_btn_id)
                                .px(px(6.))
                                .py(px(1.))
                                .rounded(px(4.))
                                .bg(theme.bg_sunken)
                                .border_1()
                                .border_color(theme.border_subtle)
                                .text_size(px(kit::text::XS))
                                .text_color(theme.text_muted)
                                .cursor_pointer()
                                .hover(|s| {
                                    s.bg(theme.danger_soft)
                                        .border_color(theme.danger)
                                        .text_color(theme.danger)
                                })
                                .on_click(move |_, _, cx| {
                                    cx.stop_propagation();
                                    mute_entity.update(cx, |app, cx| {
                                        app.mute_recall_hit(mute_id.clone(), cx);
                                    });
                                })
                                .child("Mute"),
                        ),
                ),
        )
        // Preview text.
        .child(
            div()
                .text_size(px(kit::text::BASE))
                .text_color(theme.text_primary)
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .child(hit.preview.clone()),
        )
        // Stacked 4-signal attribution bar + numeric breakdown.
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(10.))
                .child(
                    div()
                        .flex_1()
                        .h(px(5.))
                        .rounded(px(3.))
                        .bg(theme.bg_sunken)
                        .overflow_hidden()
                        .flex()
                        .when(s.lexical_contrib > 0.005, |el| {
                            el.child(
                                div()
                                    .h_full()
                                    .bg(col_lex)
                                    .w(gpui::relative(s.lexical_contrib)),
                            )
                        })
                        .when(s.importance_contrib > 0.005, |el| {
                            el.child(
                                div()
                                    .h_full()
                                    .bg(col_imp)
                                    .w(gpui::relative(s.importance_contrib)),
                            )
                        })
                        .when(s.trust_contrib > 0.005, |el| {
                            el.child(
                                div()
                                    .h_full()
                                    .bg(col_tru)
                                    .w(gpui::relative(s.trust_contrib)),
                            )
                        })
                        .when(s.recency_contrib > 0.005, |el| {
                            el.child(
                                div()
                                    .h_full()
                                    .bg(col_rec)
                                    .w(gpui::relative(s.recency_contrib)),
                            )
                        }),
                )
                .child(
                    div()
                        .font_family(mono)
                        .font_features(tabular_nums())
                        .text_size(px(10.5))
                        .text_color(theme.text_muted)
                        .whitespace_nowrap()
                        .child(format!(
                            "Lex {:.0}% · Imp {:.0}% · Tru {:.0}% · Rec {:.0}%",
                            s.lexical_raw * 100.0,
                            s.importance_raw * 100.0,
                            s.trust_raw * 100.0,
                            s.recency_raw * 100.0
                        )),
                ),
        )
        .into_any_element()
}

fn render_signal_legend(theme: &ThemePalette) -> AnyElement {
    let col_lex = theme.accent;
    let col_imp = theme.success;
    let col_tru = if theme.is_dark {
        hsla(210.0 / 360.0, 0.55, 0.65, 1.0)
    } else {
        hsla(212.0 / 360.0, 0.55, 0.42, 1.0)
    };
    let col_rec = if theme.is_dark {
        hsla(42.0 / 360.0, 0.68, 0.62, 1.0)
    } else {
        hsla(38.0 / 360.0, 0.72, 0.44, 1.0)
    };

    let item = |label: &'static str, color: gpui::Hsla| {
        div()
            .flex()
            .items_center()
            .gap(px(5.))
            .child(div().w(px(8.)).h(px(8.)).rounded(px(2.)).bg(color))
            .child(
                div()
                    .text_size(px(kit::text::XS))
                    .text_color(theme.text_muted)
                    .child(label),
            )
    };

    div()
        .flex()
        .items_center()
        .gap(px(14.))
        .pt(px(2.))
        .child(item("Lexical (FTS5)", col_lex))
        .child(item("Importance", col_imp))
        .child(item("Trust", col_tru))
        .child(item("Recency + Reads", col_rec))
        .into_any_element()
}

fn render_what_if_and_redundancy_bar(
    sim: &RecallSimulation,
    muted_ids: &[String],
    entity: Entity<MemOSApp>,
    theme: &ThemePalette,
) -> AnyElement {
    let mono = resolved_mono_font_family();
    let mut bar = div()
        .p(px(9.))
        .rounded(px(8.))
        .bg(theme.bg_elevated)
        .border_1()
        .border_color(if sim.redundant_count > 0 {
            theme.danger
        } else {
            theme.accent
        })
        .flex()
        .flex_col()
        .gap(px(6.));

    if sim.redundant_count > 0 {
        let mute_dups_entity = entity.clone();
        let noun = if sim.redundant_count == 1 {
            "near-duplicate"
        } else {
            "near-duplicates"
        };
        bar = bar.child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap(px(8.))
                .child(
                    div()
                        .text_size(px(kit::text::XS))
                        .text_color(theme.danger)
                        .font_weight(FontWeight::MEDIUM)
                        .child(format!(
                            "Context waste: {} {noun} in budget (~{} tokens)",
                            sim.redundant_count, sim.redundant_wasted_tokens
                        )),
                )
                .child(
                    div()
                        .id("recall-mute-dups")
                        .px(px(8.))
                        .py(px(3.))
                        .rounded(px(5.))
                        .bg(theme.danger_soft)
                        .border_1()
                        .border_color(theme.danger)
                        .text_size(px(kit::text::XS))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(theme.danger)
                        .cursor_pointer()
                        .hover(|s| s.opacity(0.85))
                        .on_click(move |_, _, cx| {
                            mute_dups_entity.update(cx, |app, cx| {
                                app.mute_redundant_recall_hits(cx);
                            });
                        })
                        .child("Mute duplicates"),
                ),
        );
    }

    if !muted_ids.is_empty() {
        let reset_entity = entity.clone();
        let mut chips = div().flex().flex_wrap().items_center().gap(px(5.));
        for muted in &sim.muted_hits {
            let unmute_entity = entity.clone();
            let id_clone = muted.id.clone();
            let chip_id = SharedString::from(format!("recall-unmute-{}", muted.id));
            chips = chips.child(
                div()
                    .id(chip_id)
                    .px(px(6.))
                    .py(px(2.))
                    .rounded(px(4.))
                    .bg(theme.bg_panel)
                    .border_1()
                    .border_color(theme.border_subtle)
                    .text_size(px(kit::text::XS))
                    .font_family(mono)
                    .text_color(theme.text_secondary)
                    .cursor_pointer()
                    .hover(|s| s.border_color(theme.accent).text_color(theme.text_primary))
                    .on_click(move |_, _, cx| {
                        unmute_entity.update(cx, |app, cx| {
                            app.unmute_recall_hit(&id_clone, cx);
                        });
                    })
                    .child(format!("× {}", muted.short_id)),
            );
        }

        bar = bar.child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap(px(8.))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(
                            div()
                                .text_size(px(kit::text::XS))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(theme.accent)
                                .child(format!(
                                    "What-If: {} muted · {} promoted",
                                    muted_ids.len(),
                                    sim.what_if_promoted_count
                                )),
                        )
                        .child(chips),
                )
                .child(
                    div()
                        .id("recall-reset-mutes")
                        .px(px(7.))
                        .py(px(2.))
                        .rounded(px(4.))
                        .bg(theme.bg_sunken)
                        .border_1()
                        .border_color(theme.border_subtle)
                        .text_size(px(kit::text::XS))
                        .text_color(theme.text_muted)
                        .cursor_pointer()
                        .hover(|s| s.border_color(theme.accent).text_color(theme.text_primary))
                        .on_click(move |_, _, cx| {
                            reset_entity.update(cx, |app, cx| app.clear_recall_mutes(cx));
                        })
                        .child("Reset"),
                ),
        );
    }

    bar.into_any_element()
}

fn pill(label: &str, bg: gpui::Hsla, fg: gpui::Hsla) -> AnyElement {
    div()
        .px(px(5.))
        .py(px(1.))
        .rounded(px(4.))
        .bg(bg)
        .text_size(px(10.0))
        .font_weight(FontWeight::MEDIUM)
        .text_color(fg)
        .child(label.to_string())
        .into_any_element()
}
