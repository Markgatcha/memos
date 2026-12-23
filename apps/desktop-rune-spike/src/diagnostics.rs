//! A COPY of the GPUI-free parts of `desktop-gpui/src/telemetry.rs` (`log_dir`,
//! `build_diagnostics_text`).
//!
//! This copy is itself one of the spike's findings. `telemetry` is compiled only with the `gui`
//! feature, and that feature also enables `gpui`, `sentry` and `tracing`. A second UI front-end
//! therefore can't call it without linking GPUI. A real port would first split telemetry into a
//! UI-neutral feature or crate. These lines are left out because they need code behind that
//! feature: `dsn_configured` (`resolve_dsn`), the SQLite version (`rusqlite` is not a direct
//! dependency here), table counts and harness detection (the crash window passes `None` and
//! `&[]` for those anyway).

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use directories::{BaseDirs, ProjectDirs};
use memos_desktop::core::settings::{AppSettings, ResolvedDbPath};

pub const RUNE_REV: &str = "596e51e77b30";

/// Mirrors `telemetry::log_dir`.
pub fn log_dir() -> PathBuf {
    if let Some(home) = env::var_os("MEMOS_DESKTOP_HOME") {
        let path = PathBuf::from(home);
        if !path.as_os_str().is_empty() {
            return path.join("logs");
        }
    }
    #[cfg(target_os = "macos")]
    if let Some(base) = BaseDirs::new() {
        return base.home_dir().join("Library").join("Logs").join("MemOS Desktop");
    }
    if let Some(proj) = ProjectDirs::from("ai", "memos", "MemOS Desktop") {
        proj.data_local_dir().join("logs")
    } else if let Some(base) = BaseDirs::new() {
        base.home_dir().join(".memos").join("desktop-logs")
    } else {
        PathBuf::from("memos-desktop-logs")
    }
}

/// Mirrors `telemetry::build_diagnostics_text(resolved_db, None, settings, log_dir, &[])`.
/// Never includes memory text, tags or queries.
pub fn build(resolved_db: &ResolvedDbPath, settings: &AppSettings, log_directory: &Path) -> String {
    let mut lines = vec![
        format!("MemOS Desktop v{} (rune spike)", env!("CARGO_PKG_VERSION")),
        format!("ui: rune {RUNE_REV}"),
        format!("os: {} ({})", env::consts::OS, env::consts::ARCH),
        format!("install_id: {}", settings.install_id),
        format!(
            "crash_reporting: {}",
            match settings.crash_reporting_consent {
                None => "off (first-run opt-in pending)",
                Some(false) => "off (declined)",
                Some(true) => "on (scrubbed)",
            }
        ),
        format!(
            "db_path: {} (source: {}, exists: {})",
            resolved_db.path.display(),
            resolved_db.source.label(),
            resolved_db.path.exists()
        ),
        format!("log_dir: {}", log_directory.display()),
    ];
    if let Ok(entries) = fs::read_dir(log_directory) {
        let mut files: Vec<(String, u64)> = entries
            .flatten()
            .filter_map(|e| Some((e.file_name().to_string_lossy().into_owned(), e.metadata().ok()?.len())))
            .collect();
        files.sort();
        if files.is_empty() {
            lines.push("log_files: (none yet)".into());
        } else {
            let list: Vec<String> = files.into_iter().map(|(n, sz)| format!("{n} ({sz} B)")).collect();
            lines.push(format!("log_files: {}", list.join(", ")));
        }
    }
    lines.push("table_counts: (database not opened)".into());
    lines.push("harnesses (read-only detection):".into());
    lines.join("\n")
}
