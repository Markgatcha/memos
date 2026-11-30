//! Forget everything from one source (`memos forget --source`): count what
//! the source holds with a dry run, then delete it through the MCP writer.
//! Every deletion writes a proof-of-forgetting certificate.

use std::rc::Rc;

use gpui::{
    AnyElement, Context, IntoElement, ParentElement, StatefulInteractiveElement, Styled, div, px,
};

use super::MemOSApp;
use crate::core::model::SourceSelector;
use crate::ui::views::kit::{self, ButtonKind, ModalShell, NoticeKind, button, notice};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum ForgetSourcePhase {
    Counting,
    Ready { matched: usize },
    Deleting { matched: usize },
    Failed(String),
}

#[derive(Clone, Debug)]
pub(super) struct ForgetSourceState {
    pub selector: SourceSelector,
    pub phase: ForgetSourcePhase,
}

/// Toast after the deletion. Names the certificate count, since proof of
/// forgetting is the point of this flow over deleting one by one.
pub(super) fn forget_source_summary(label: &str, deleted: usize, certificates: usize) -> String {
    let noun = if deleted == 1 { "memory" } else { "memories" };
    match certificates {
        0 => format!("Forgot {deleted} {noun} from {label}"),
        1 => format!("Forgot {deleted} {noun} from {label} · 1 certificate"),
        n => format!("Forgot {deleted} {noun} from {label} · {n} certificates"),
    }
}

/// The metadata key in words, for the dialog.
fn field_noun(field: &str) -> &str {
    match field {
        "sourcePath" => "file path",
        "sourceId" => "source ID",
        "url" => "URL",
        _ => "source",
    }
}

impl MemOSApp {
    pub(super) fn open_forget_source(&mut self, selector: SourceSelector, cx: &mut Context<Self>) {
        if !self.settings.write_mode {
            self.set_notice("Turn on editing in Settings to forget memories", cx);
            return;
        }
        if self.write_in_flight {
            self.set_notice("Wait for the current save to finish", cx);
            return;
        }
        self.close_all_modals();
        self.forget_source = Some(ForgetSourceState {
            selector: selector.clone(),
            phase: ForgetSourcePhase::Counting,
        });
        cx.notify();
        self.flush_dirty_settings();
        let cmd = self.settings.effective_writer_command().to_string();
        self.write_bridge.configure(&cmd, &self.resolved_db.path);
        let bridge = self.write_bridge.clone();
        self._forget_source_task = Some(cx.spawn(async move |this, cx| {
            let sel = selector.clone();
            let res = cx
                .background_executor()
                .spawn(async move { bridge.forget_source(&sel.value, &sel.field, true) })
                .await;
            let _ = this.update(cx, |app, cx| {
                let Some(state) = app.forget_source.as_mut() else {
                    return;
                };
                if state.selector != selector {
                    return;
                }
                state.phase = match res {
                    Ok(preview) => ForgetSourcePhase::Ready {
                        matched: preview.matched,
                    },
                    Err(err) => ForgetSourcePhase::Failed(err.ui_summary()),
                };
                cx.notify();
            });
        }));
    }

    pub(super) fn close_forget_source(&mut self, cx: &mut Context<Self>) {
        if matches!(
            self.forget_source.as_ref().map(|s| &s.phase),
            Some(ForgetSourcePhase::Deleting { .. })
        ) {
            return;
        }
        self.forget_source = None;
        self._forget_source_task = None;
        cx.notify();
    }

    fn confirm_forget_source(&mut self, cx: &mut Context<Self>) {
        let Some(state) = self.forget_source.as_mut() else {
            return;
        };
        let ForgetSourcePhase::Ready { matched } = state.phase else {
            return;
        };
        if matched == 0 || self.write_in_flight || !self.settings.write_mode {
            return;
        }
        state.phase = ForgetSourcePhase::Deleting { matched };
        let selector = state.selector.clone();
        self.write_in_flight = true;
        cx.notify();
        let bridge = self.write_bridge.clone();
        self._forget_source_task = Some(cx.spawn(async move |this, cx| {
            let sel = selector.clone();
            let res = cx
                .background_executor()
                .spawn(async move { bridge.forget_source(&sel.value, &sel.field, false) })
                .await;
            let _ = this.update(cx, |app, cx| {
                app.write_in_flight = false;
                match res {
                    Ok(done) => {
                        app.forget_source = None;
                        if app
                            .selected_id
                            .as_ref()
                            .is_some_and(|sel| done.node_ids.contains(sel))
                        {
                            app.selected_id = None;
                            app.detail_open = false;
                        }
                        app.set_notice(
                            forget_source_summary(&selector.label, done.deleted, done.certificates),
                            cx,
                        );
                        app.reload_store_after_write(None, cx);
                    }
                    Err(err) => {
                        if let Some(state) = app.forget_source.as_mut() {
                            state.phase = ForgetSourcePhase::Failed(err.ui_summary());
                        }
                        cx.notify();
                    }
                }
            });
        }));
    }

    pub(super) fn render_forget_source_modal(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = self.theme;
        let Some(state) = self.forget_source.as_ref() else {
            return div().into_any_element();
        };
        let sel = &state.selector;
        let mut shell = ModalShell::new(
            "forget-source-dialog",
            "Forget everything from this source?",
        )
        .width(480.)
        .subtitle(sel.label.clone())
        .child(
            div()
                .text_size(px(kit::text::SM))
                .text_color(theme.text_muted)
                .child(format!(
                    "Every memory whose {} is {}",
                    field_noun(&sel.field),
                    sel.value
                )),
        );
        let body = match &state.phase {
            ForgetSourcePhase::Counting => notice(
                NoticeKind::Info,
                "Counting memories from this source…",
                &theme,
            ),
            ForgetSourcePhase::Ready { matched: 0 } => notice(
                NoticeKind::Info,
                "No memories match this source any more. Nothing to forget.",
                &theme,
            ),
            ForgetSourcePhase::Ready { matched } | ForgetSourcePhase::Deleting { matched } => {
                let noun = if *matched == 1 { "memory" } else { "memories" };
                notice(
                    NoticeKind::Danger,
                    format!(
                        "{matched} {noun} came from this source. Each is deleted and gets a \
                         proof-of-forgetting certificate. This can't be undone."
                    ),
                    &theme,
                )
            }
            ForgetSourcePhase::Failed(msg) => notice(NoticeKind::Danger, msg.clone(), &theme),
        };
        shell = shell.child(body);

        let entity = cx.entity();
        let cancel = button(
            "forget-source-cancel",
            "Cancel",
            ButtonKind::Secondary,
            &theme,
        )
        .on_click(cx.listener(|this, _, _, cx| this.close_forget_source(cx)));
        shell = shell.action(cancel);
        match state.phase {
            ForgetSourcePhase::Ready { matched } if matched > 0 => {
                let noun = if matched == 1 { "memory" } else { "memories" };
                shell = shell.action(
                    button(
                        "forget-source-confirm",
                        format!("Forget {matched} {noun}"),
                        ButtonKind::Danger,
                        &theme,
                    )
                    .on_click(cx.listener(|this, _, _, cx| this.confirm_forget_source(cx))),
                );
            }
            ForgetSourcePhase::Deleting { .. } => {
                shell = shell.action(kit::button_disabled(
                    "forget-source-confirm",
                    "Forgetting…",
                    "deletion in progress",
                    &theme,
                ));
            }
            _ => {}
        }
        shell.render(
            &theme,
            Rc::new(move |_, cx| entity.update(cx, |app, cx| app.close_forget_source(cx))),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forget_source_summary_names_certificates() {
        assert_eq!(
            forget_source_summary("notes.md", 6, 6),
            "Forgot 6 memories from notes.md · 6 certificates"
        );
        assert_eq!(
            forget_source_summary("notes.md", 1, 1),
            "Forgot 1 memory from notes.md · 1 certificate"
        );
        assert_eq!(forget_source_summary("x", 2, 0), "Forgot 2 memories from x");
    }
}
