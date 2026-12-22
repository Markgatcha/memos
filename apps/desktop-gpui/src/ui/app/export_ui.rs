//! Export and backup actions: desktop parity with `memos export` and
//! `memos backup`. Both read the store through a read-only connection and
//! write only to the location picked in the native save dialog.

use std::path::{Path, PathBuf};

use gpui::{
    Context, InteractiveElement, IntoElement, ParentElement, Role, SharedString,
    StatefulInteractiveElement, Styled, div, prelude::FluentBuilder, px,
};

use super::MemOSApp;
use crate::core::export::{self, ExportFormat};
use crate::ui::views::{ThemePalette, tooltip_view};

/// What the save dialog is choosing a location for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ExportJob {
    Export(ExportFormat),
    Backup,
}

impl ExportJob {
    fn in_flight_label(self) -> &'static str {
        match self {
            ExportJob::Export(_) => "Exporting…",
            ExportJob::Backup => "Backing up…",
        }
    }
}

/// Where the save dialog opens: Documents for exports, the store's own folder
/// for backups (next to the data they protect), falling back to home.
fn dialog_start_dir(job: ExportJob, db_path: &Path) -> PathBuf {
    let home = || {
        directories::BaseDirs::new()
            .map(|b| b.home_dir().to_path_buf())
            .unwrap_or_else(|| PathBuf::from("."))
    };
    match job {
        ExportJob::Export(_) => directories::UserDirs::new()
            .and_then(|u| u.document_dir().map(Path::to_path_buf))
            .unwrap_or_else(home),
        ExportJob::Backup => db_path
            .parent()
            .filter(|p| p.is_dir())
            .map(Path::to_path_buf)
            .unwrap_or_else(home),
    }
}

impl MemOSApp {
    /// Ask for a destination, then export or back up off the UI thread.
    pub(super) fn start_export_job(&mut self, job: ExportJob, cx: &mut Context<Self>) {
        if let Some(running) = self.export_in_flight {
            self.set_notice(running.in_flight_label(), cx);
            return;
        }
        let db_path = self.resolved_db.path.clone();
        if !db_path.is_file() {
            self.set_notice("There is no memory store to export yet", cx);
            return;
        }
        let suggested = match job {
            ExportJob::Export(format) => format.suggested_name().to_string(),
            ExportJob::Backup => export::default_backup_name(),
        };
        let receiver = cx.prompt_for_new_path(&dialog_start_dir(job, &db_path), Some(&suggested));
        self.export_in_flight = Some(job);
        cx.notify();

        self._export_task = Some(cx.spawn(async move |this, cx| {
            let target = match receiver.await {
                Ok(Ok(Some(path))) => path,
                Ok(Ok(None)) | Err(_) => {
                    let _ = this.update(cx, |app, cx| {
                        app.export_in_flight = None;
                        cx.notify();
                    });
                    return;
                }
                Ok(Err(err)) => {
                    tracing::warn!(error = %err, "save dialog failed to open");
                    let _ = this.update(cx, |app, cx| {
                        app.export_in_flight = None;
                        app.set_notice("Could not open the save dialog", cx);
                    });
                    return;
                }
            };

            let res = cx
                .background_executor()
                .spawn(async move {
                    match job {
                        ExportJob::Export(format) => {
                            export::export_store(&db_path, format, &target)
                                .map(|r| (r.summary(), None))
                        }
                        ExportJob::Backup => export::backup_store(&db_path, &target)
                            .map(|r| (r.summary(), Some(r.path))),
                    }
                })
                .await;

            let _ = this.update(cx, |app, cx| {
                app.export_in_flight = None;
                match res {
                    Ok((summary, path)) => {
                        if path.is_some() {
                            app.verified_backup = path;
                        }
                        app.set_notice(summary, cx);
                    }
                    Err(err) => {
                        tracing::warn!(error = %err, ?job, "export job failed");
                        app.set_notice(err.ui_summary(), cx);
                    }
                }
            });
        }));
    }

    /// Settings → Database: "Back up…", "Export JSON…", "Export Markdown…".
    pub(super) fn render_store_export_row(
        &self,
        theme: ThemePalette,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let running = self.export_in_flight;
        let button = |id: &'static str,
                      job: ExportJob,
                      label: &'static str,
                      aria: &'static str,
                      tip: &'static str,
                      cx: &mut Context<Self>| {
            let text = if running == Some(job) {
                job.in_flight_label()
            } else {
                label
            };
            div()
                .id(id)
                .focusable()
                .role(Role::Button)
                .aria_label(aria)
                .tooltip(tooltip_view(SharedString::from(tip), theme))
                .h(px(28.))
                .px(px(10.))
                .rounded(px(6.))
                .cursor_pointer()
                .bg(gpui::transparent_black())
                .border_1()
                .border_color(theme.border_subtle)
                .hover(move |s| s.bg(theme.bg_elevated))
                .flex()
                .items_center()
                .text_size(px(12.))
                .text_color(theme.text_secondary)
                .on_click(cx.listener(move |this, _, _, cx| this.start_export_job(job, cx)))
                .child(text)
        };

        div()
            .flex()
            .items_center()
            .justify_start()
            .gap(px(8.))
            .flex_wrap()
            .when_some(self.verified_backup.clone(), |row, path| {
                row.child(
                    crate::ui::views::kit::button(
                        "inspect-backup",
                        "Open backup read-only",
                        crate::ui::views::kit::ButtonKind::Subtle,
                        &theme,
                    )
                    .on_click(cx.listener(move |app, _, _, cx| {
                        if std::env::current_exe()
                            .and_then(|exe| {
                                std::process::Command::new(exe)
                                    .arg("--open-backup")
                                    .arg(&path)
                                    .spawn()
                            })
                            .is_err()
                        {
                            app.set_notice("Could not start the backup viewer", cx);
                        }
                    })),
                )
            })
            .child(button(
                "settings-backup-store",
                ExportJob::Backup,
                "Back up…",
                "Back up the memory store",
                "Consistent snapshot plus a manifest; restore with memos restore",
                cx,
            ))
            .child(button(
                "settings-export-json",
                ExportJob::Export(ExportFormat::Json),
                "Export JSON…",
                "Export every memory as JSON",
                "Same shape as memos export; memos import reads it back",
                cx,
            ))
            .child(button(
                "settings-export-html",
                ExportJob::Export(ExportFormat::Html),
                "Export HTML...",
                "Export memory text as an offline HTML snapshot",
                "Includes memory text. Check the file for private information before sharing.",
                cx,
            ))
            .child(button(
                "settings-export-markdown",
                ExportJob::Export(ExportFormat::Markdown),
                "Export Markdown…",
                "Export every memory as Markdown files",
                "One Markdown file per memory, like memos export --format markdown",
                cx,
            ))
    }
}
