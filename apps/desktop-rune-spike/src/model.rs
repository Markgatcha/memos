//! Framework-neutral model of the crash-report window.
//!
//! The GPUI version (`apps/desktop-gpui/src/ui/crash_dialog.rs`) keeps this state on a
//! `CrashDialogView` entity and mutates it from `cx.listener` closures and `cx.spawn` tasks.
//! Here the state is plain data and every transition is a pure method, so the same model could
//! sit under GPUI, Rune or a test harness. The UI layer only maps buttons to [`Intent`]s and
//! carries out the [`Effect`]s a transition asks for.

use std::path::PathBuf;

/// Text shown while the report is read off the UI thread (same copy as the GPUI window).
pub const LOADING_TEXT: &str = "Loading sanitized local crash report…";

/// What the report body currently shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Preview {
    Loading,
    Loaded(String),
    /// Reading failed; the message is shown in place of the report, as GPUI does.
    Unreadable(String),
}

impl Preview {
    pub fn text(&self) -> &str {
        match self {
            Preview::Loading => LOADING_TEXT,
            Preview::Loaded(text) | Preview::Unreadable(text) => text,
        }
    }
}

/// Buttons in the window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Intent {
    OpenLogs,
    CopyDiagnostics,
    Close,
}

/// Side effects a transition asks the UI layer to run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Effect {
    /// Create the log folder if needed and open it in the file manager (off the UI thread).
    OpenFolder(PathBuf),
    /// Build the diagnostics text off the UI thread, then call [`CrashDialog::diagnostics_ready`].
    BuildDiagnostics,
    /// Put this text on the clipboard.
    Copy(String),
    Quit,
}

#[derive(Clone, Debug)]
pub struct CrashDialog {
    pub report_path: PathBuf,
    pub log_dir: PathBuf,
    pub preview: Preview,
    /// Set once diagnostics reached the clipboard; shows the "Diagnostics copied" badge.
    pub copied: bool,
    /// A diagnostics build is in flight; a second press does not start another.
    pub copying: bool,
}

impl CrashDialog {
    pub fn new(report_path: PathBuf, log_dir: PathBuf) -> Self {
        Self { report_path, log_dir, preview: Preview::Loading, copied: false, copying: false }
    }

    pub fn saved_at_line(&self) -> String {
        format!("Sanitized local report saved at: {}", self.report_path.display())
    }

    /// The background read finished.
    pub fn report_loaded(&mut self, result: std::io::Result<String>) {
        self.preview = match result {
            Ok(text) => Preview::Loaded(text),
            Err(e) => Preview::Unreadable(format!("Unable to read local crash report: {e}")),
        };
    }

    pub fn press(&mut self, intent: Intent) -> Option<Effect> {
        match intent {
            Intent::OpenLogs => Some(Effect::OpenFolder(self.log_dir.clone())),
            Intent::CopyDiagnostics if self.copying => None,
            Intent::CopyDiagnostics => {
                self.copying = true;
                Some(Effect::BuildDiagnostics)
            }
            Intent::Close => Some(Effect::Quit),
        }
    }

    /// The background diagnostics build finished; returns the clipboard write to perform.
    pub fn diagnostics_ready(&mut self, base: String) -> Effect {
        self.copying = false;
        self.copied = true;
        Effect::Copy(format!("{base}\nlast_crash_report: {}", self.report_path.display()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dialog() -> CrashDialog {
        CrashDialog::new(PathBuf::from("crash-1.txt"), PathBuf::from("logs"))
    }

    #[test]
    fn starts_loading_and_shows_the_loaded_report() {
        let mut d = dialog();
        assert_eq!(d.preview.text(), LOADING_TEXT);
        d.report_loaded(Ok("panic at the disco".into()));
        assert_eq!(d.preview.text(), "panic at the disco");
    }

    #[test]
    fn an_unreadable_report_explains_why_in_place_of_the_body() {
        let mut d = dialog();
        d.report_loaded(Err(std::io::Error::new(std::io::ErrorKind::NotFound, "gone")));
        assert!(matches!(d.preview, Preview::Unreadable(_)));
        assert!(d.preview.text().starts_with("Unable to read local crash report: gone"));
    }

    #[test]
    fn copy_builds_once_then_appends_the_report_path() {
        let mut d = dialog();
        assert_eq!(d.press(Intent::CopyDiagnostics), Some(Effect::BuildDiagnostics));
        assert_eq!(d.press(Intent::CopyDiagnostics), None, "no second build while one runs");
        assert!(!d.copied);
        let Effect::Copy(text) = d.diagnostics_ready("MemOS Desktop v0".into()) else {
            panic!("expected a clipboard write");
        };
        assert!(d.copied && !d.copying);
        assert!(text.ends_with("last_crash_report: crash-1.txt"));
    }

    #[test]
    fn open_logs_and_close_map_to_effects() {
        let mut d = dialog();
        assert_eq!(d.press(Intent::OpenLogs), Some(Effect::OpenFolder(PathBuf::from("logs"))));
        assert_eq!(d.press(Intent::Close), Some(Effect::Quit));
    }
}
