//! Link two memories (`memos link`): pick a target by searching the store,
//! choose a relation, and create the edge through the MCP writer.

use std::collections::HashSet;
use std::rc::Rc;

use gpui::{
    AnyElement, AppContext, Context, Entity, Focusable, InteractiveElement, IntoElement,
    ParentElement, Role, SharedString, StatefulInteractiveElement, Styled, Subscription, Task,
    Window, div, px,
};

use super::{MemOSApp, WriteRetryAction};
use crate::core::model::{MemoryListItem, QueryFilter, SortOrder};
use crate::core::write_bridge::LinkInput;
use crate::ui::views::kit::{
    self, ButtonKind, ModalShell, NoticeKind, Segment, button, button_disabled, notice, segmented,
};
use crate::ui::views::{InputEvent, TextInput, ThemePalette, status_dot};

/// How many candidate targets the picker shows.
const LINK_RESULTS: usize = 8;

/// Relations offered in the picker: the SDK's `memos_link` enum minus
/// `temporal_precedes` (versions come from Edit) and `custom`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum LinkRelation {
    RelatesTo,
    Supports,
    DerivedFrom,
    PartOf,
    Contradicts,
}

impl LinkRelation {
    const ALL: [LinkRelation; 5] = [
        LinkRelation::RelatesTo,
        LinkRelation::Supports,
        LinkRelation::DerivedFrom,
        LinkRelation::PartOf,
        LinkRelation::Contradicts,
    ];

    pub fn key(self) -> &'static str {
        match self {
            LinkRelation::RelatesTo => "relates_to",
            LinkRelation::Supports => "supports",
            LinkRelation::DerivedFrom => "derived_from",
            LinkRelation::PartOf => "part_of",
            LinkRelation::Contradicts => "contradicts",
        }
    }

    fn label(self) -> &'static str {
        match self {
            LinkRelation::RelatesTo => "Relates to",
            LinkRelation::Supports => "Supports",
            LinkRelation::DerivedFrom => "Derived from",
            LinkRelation::PartOf => "Part of",
            LinkRelation::Contradicts => "Contradicts",
        }
    }
}

pub(super) struct LinkState {
    pub open: bool,
    pub source_id: String,
    pub source_preview: String,
    pub input: Entity<TextInput>,
    pub results: Vec<MemoryListItem>,
    pub highlighted: usize,
    pub relation: LinkRelation,
    pub error: Option<String>,
    search_generation: u64,
    _search_task: Option<Task<()>>,
}

impl LinkState {
    pub fn new(
        theme: ThemePalette,
        window: &mut Window,
        cx: &mut Context<MemOSApp>,
    ) -> (Self, Subscription) {
        let input = cx.new(|cx| TextInput::new(cx, "Search for the memory to link to", theme));
        let sub = cx.subscribe_in(&input, window, |this, _, event, window, cx| match event {
            InputEvent::Changed(text) => this.search_link_targets(text.clone(), cx),
            InputEvent::Submit(_) => this.submit_link(window, cx),
            InputEvent::Cancel => this.close_link_modal(window, cx),
            InputEvent::MoveDown => {
                if this.link.highlighted + 1 < this.link.results.len() {
                    this.link.highlighted += 1;
                    cx.notify();
                }
            }
            InputEvent::MoveUp => {
                this.link.highlighted = this.link.highlighted.saturating_sub(1);
                cx.notify();
            }
            InputEvent::BackspaceWhenEmpty => {}
        });
        (
            Self {
                open: false,
                source_id: String::new(),
                source_preview: String::new(),
                input,
                results: Vec::new(),
                highlighted: 0,
                relation: LinkRelation::RelatesTo,
                error: None,
                search_generation: 0,
                _search_task: None,
            },
            sub,
        )
    }
}

impl MemOSApp {
    pub(super) fn open_link_modal(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.settings.write_mode {
            self.explain_write_mode(window, cx);
            return;
        }
        let Some(detail) = self.detail_view.read(cx).detail().cloned() else {
            self.set_notice("Select a memory first", cx);
            return;
        };
        self.dismiss_popovers(super::PopoverOwner::None, cx);
        self.close_all_modals();
        let preview = if detail.summary.trim().is_empty() {
            detail.content.clone()
        } else {
            detail.summary.clone()
        };
        self.link.open = true;
        self.link.source_id = detail.id.clone();
        self.link.source_preview = crate::core::model::make_single_line_preview(&preview, 90);
        self.link.relation = LinkRelation::RelatesTo;
        self.link.error = None;
        self.link.results.clear();
        self.link.highlighted = 0;
        self.link.input.update(cx, |i, cx| i.clear(cx));
        let focus = self.link.input.focus_handle(cx);
        window.focus(&focus, cx);
        // Start with the most recent memories so a target is one click away.
        self.search_link_targets(String::new(), cx);
        cx.notify();
    }

    pub(super) fn close_link_modal(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.link.open = false;
        window.focus(&self.focus_handle, cx);
        cx.notify();
    }

    fn search_link_targets(&mut self, query: String, cx: &mut Context<Self>) {
        self.link.search_generation = self.link.search_generation.wrapping_add(1);
        let generation = self.link.search_generation;
        let db_path = self.resolved_db.path.clone();
        let shared = self.shared_store.clone();
        let exclude = self.link.source_id.clone();
        self.link._search_task = Some(cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move {
                    let filter = QueryFilter {
                        query: query.trim().to_string(),
                        sort: SortOrder::Recency,
                        ..Default::default()
                    };
                    shared.with_store(&db_path, |store| {
                        store.query_nodes(&filter, &HashSet::new(), LINK_RESULTS + 1)
                    })
                })
                .await;
            let _ = this.update(cx, |app, cx| {
                if app.link.search_generation != generation || !app.link.open {
                    return;
                }
                match res {
                    Ok(items) => {
                        app.link.results = items
                            .into_iter()
                            .filter(|it| it.id != exclude)
                            .take(LINK_RESULTS)
                            .collect();
                        app.link.highlighted = 0;
                        app.link.error = None;
                    }
                    Err(err) => {
                        app.link.results.clear();
                        app.link.error =
                            Some(super::sanitize_db_error(&err, &app.resolved_db.path));
                    }
                }
                cx.notify();
            });
        }));
    }

    pub(super) fn submit_link(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.link.open {
            return;
        }
        if self.write_in_flight {
            self.link.error = Some("Still saving. Try again in a moment.".into());
            cx.notify();
            return;
        }
        let Some(target) = self.link.results.get(self.link.highlighted) else {
            self.link.error = Some("Pick the memory to link to".into());
            cx.notify();
            return;
        };
        let input = LinkInput {
            source_id: self.link.source_id.clone(),
            target_id: target.id.clone(),
            relation: Some(self.link.relation.key().to_string()),
            weight: None,
        };
        self.link.open = false;
        window.focus(&self.focus_handle, cx);
        self.execute_write_action(WriteRetryAction::Link { input }, cx);
    }

    pub(super) fn render_link_modal(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        let entity = cx.entity();

        let segments: Vec<Segment> = LinkRelation::ALL
            .iter()
            .map(|rel| {
                let rel = *rel;
                let seg_entity = entity.clone();
                Segment::new(rel.label(), self.link.relation == rel, move |_, _, cx| {
                    seg_entity.update(cx, |app, cx| {
                        app.link.relation = rel;
                        cx.notify();
                    });
                })
            })
            .collect();

        let rows: Vec<AnyElement> = self
            .link
            .results
            .iter()
            .enumerate()
            .map(|(ix, item)| {
                let selected = ix == self.link.highlighted;
                let row_entity = entity.clone();
                let aria: SharedString = format!("Link to {}", item.preview).into();
                div()
                    .id(("link-result", ix))
                    .focusable()
                    .role(Role::ListItem)
                    .aria_label(aria)
                    .aria_selected(selected)
                    .cursor_pointer()
                    .w_full()
                    .min_w(px(0.))
                    .px(px(10.))
                    .py(px(7.))
                    .rounded(px(6.))
                    .bg(if selected {
                        theme.bg_selected
                    } else {
                        gpui::transparent_black()
                    })
                    .hover(move |s| {
                        s.bg(if selected {
                            theme.bg_selected
                        } else {
                            theme.bg_hover
                        })
                    })
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .on_click(move |_, _, cx| {
                        row_entity.update(cx, |app, cx| {
                            app.link.highlighted = ix;
                            cx.notify();
                        });
                    })
                    .child(status_dot(theme.type_color(&item.node_type)))
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(0.))
                            .text_size(px(kit::text::SM))
                            .text_color(theme.text_primary)
                            .truncate()
                            .child(SharedString::from(item.preview.to_string())),
                    )
                    .child(
                        div()
                            .flex_shrink_0()
                            .font_family(kit::MONO_FONT)
                            .text_size(px(kit::text::XS))
                            .text_color(theme.text_muted)
                            .child(SharedString::from(format!("#{}", item.short_id))),
                    )
                    .into_any_element()
            })
            .collect();

        let results: AnyElement = if rows.is_empty() {
            div()
                .py(px(10.))
                .text_size(px(kit::text::SM))
                .text_color(theme.text_muted)
                .child("No other memories match")
                .into_any_element()
        } else {
            div()
                .flex()
                .flex_col()
                .gap(px(2.))
                .children(rows)
                .into_any_element()
        };

        let mut shell = ModalShell::new("link-dialog", "Link memory")
            .subtitle(SharedString::from(format!(
                "From: {}",
                self.link.source_preview
            )))
            .width(600.)
            .child(div().w_full().child(self.link.input.clone()))
            .child(segmented("link-relation", "Relation", segments, &theme))
            .child(results);
        if let Some(err) = &self.link.error {
            shell = shell.child(notice(NoticeKind::Danger, err.clone(), &theme));
        }
        shell = shell.footer_note(div().child("↑ ↓ to choose · Enter to link"));
        if self.write_in_flight {
            shell = shell.action(button_disabled(
                "link-save",
                "Saving…",
                "a save is in progress",
                &theme,
            ));
        } else {
            let save_entity = entity.clone();
            shell = shell.action(
                button("link-save", "Link", ButtonKind::Primary, &theme).on_click(
                    move |_, window, cx| {
                        save_entity.update(cx, |app, cx| app.submit_link(window, cx));
                    },
                ),
            );
        }
        shell.render(
            &theme,
            Rc::new(move |window, cx| {
                entity.update(cx, |app, cx| app.close_link_modal(window, cx));
            }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::LinkRelation;

    #[test]
    fn relations_are_values_memos_link_accepts() {
        // The `relation` enum of `memos_link` in src/mcp.ts.
        const SDK: [&str; 7] = [
            "relates_to",
            "contradicts",
            "supports",
            "derived_from",
            "part_of",
            "temporal_precedes",
            "custom",
        ];
        for rel in LinkRelation::ALL {
            assert!(SDK.contains(&rel.key()), "{}", rel.key());
        }
    }
}
