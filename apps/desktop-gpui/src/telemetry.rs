use std::collections::{BTreeMap, VecDeque};
use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::panic;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, Once, OnceLock, RwLock};
use std::time::{Instant, SystemTime};

use directories::{BaseDirs, ProjectDirs};
use sentry::protocol::{Context as SentryContext, Event, User, Value as SentryValue};
use sentry::types::Dsn;
use serde::Serialize;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Registry, reload};

use crate::core::breadcrumbs;
use crate::core::session_marker::{self, PreviousSession, SessionMarker};

use crate::core::harness::Detection;
use crate::core::model::DbOverview;
use crate::core::settings::{AppSettings, ResolvedDbPath};

pub const APP_NAME: &str = "memos-desktop";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const GPUI_VERSION: &str = "1.29.2";
pub const LOG_MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
pub const LOG_MAX_FILES: usize = 5;
const LOG_BASENAME: &str = "memos-desktop.log";
/// Crash reports kept in the log directory; older ones are pruned.
pub const MAX_CRASH_REPORTS: usize = 20;
/// Default filter: the app at info, dependencies at warn.
pub const DEFAULT_LOG_FILTER: &str = "memos_desktop=info,warn";
/// Filter used by "verbose logging" (palette toggle and `--verbose`).
pub const VERBOSE_LOG_FILTER: &str = "memos_desktop=debug,gpui=info,warn";
const MAX_TRACKED_SENSITIVE_SAMPLES: usize = 64;

static TRACING_INIT: Once = Once::new();
static PANIC_HOOK_INIT: Once = Once::new();
static SENSITIVE_REGISTRY: OnceLock<RwLock<SensitiveData>> = OnceLock::new();
static CRASH_TEST_REPORT_CAPTURE: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static LOG_RELOAD: OnceLock<reload::Handle<EnvFilter, Registry>> = OnceLock::new();
static LOG_FILTER: Mutex<String> = Mutex::new(String::new());
static BASE_LOG_FILTER: OnceLock<String> = OnceLock::new();
static PREVIOUS_SESSIONS: OnceLock<Vec<PreviousSession>> = OnceLock::new();

/// How logging is configured for this run.
///
/// Precedence for the filter: `--log-level` / `--verbose`, then
/// `MEMOS_DESKTOP_LOG`, then `RUST_LOG`, then [`DEFAULT_LOG_FILTER`]. A bare
/// level (`debug`) applies to the app only; anything with `=` or `,` is used
/// as a full `tracing` directive.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LogOptions {
    pub level: Option<String>,
    /// Mirror log lines to stderr (`--log-stderr` or `MEMOS_DESKTOP_LOG_STDERR=1`).
    pub stderr: bool,
}

impl LogOptions {
    pub fn from_env() -> Self {
        Self {
            level: None,
            stderr: env_flag("MEMOS_DESKTOP_LOG_STDERR"),
        }
    }

    pub fn filter_directive(&self) -> String {
        let pick = self
            .level
            .clone()
            .or_else(|| env::var("MEMOS_DESKTOP_LOG").ok())
            .or_else(|| env::var("RUST_LOG").ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        match pick {
            None => DEFAULT_LOG_FILTER.to_string(),
            Some(raw) if raw.contains('=') || raw.contains(',') => raw,
            Some(level) => match level.to_ascii_lowercase().as_str() {
                "trace" | "debug" | "info" | "warn" | "error" | "off" => {
                    format!("memos_desktop={},warn", level.to_ascii_lowercase())
                }
                // A bare target such as `memos_desktop` is a valid directive.
                _ => level,
            },
        }
    }
}

fn env_flag(name: &str) -> bool {
    env::var(name)
        .map(|v| matches!(v.trim(), "1" | "true" | "yes" | "on"))
        .unwrap_or(false)
}

/// The filter currently applied to the log file.
pub fn current_log_filter() -> String {
    LOG_FILTER.try_lock().map(|g| g.clone()).unwrap_or_default()
}

/// Whether verbose (debug) logging is on right now.
pub fn verbose_logging_enabled() -> bool {
    current_log_filter() == VERBOSE_LOG_FILTER
}

/// Switch verbose logging on or off for the rest of this run. Off restores the
/// filter the app started with. Takes effect immediately; nothing persists.
pub fn set_verbose_logging(on: bool) -> Result<String, String> {
    let Some(handle) = LOG_RELOAD.get() else {
        return Err("file logging is not running".to_string());
    };
    let next = if on {
        VERBOSE_LOG_FILTER.to_string()
    } else {
        BASE_LOG_FILTER
            .get()
            .cloned()
            .unwrap_or_else(|| DEFAULT_LOG_FILTER.to_string())
    };
    let filter = EnvFilter::try_new(&next).map_err(|e| e.to_string())?;
    handle.reload(filter).map_err(|e| e.to_string())?;
    if let Ok(mut g) = LOG_FILTER.lock() {
        g.clone_from(&next);
    }
    tracing::info!(filter = %next, "log filter changed");
    breadcrumbs::record("log", if on { "verbose on" } else { "verbose off" }, &[]);
    Ok(next)
}

/// Sessions found to have ended uncleanly when this one started.
pub fn previous_sessions() -> &'static [PreviousSession] {
    PREVIOUS_SESSIONS.get().map(Vec::as_slice).unwrap_or(&[])
}

#[derive(Default)]
struct SensitiveData {
    active_query: Option<String>,
    samples: VecDeque<String>,
}

fn registry() -> &'static RwLock<SensitiveData> {
    SENSITIVE_REGISTRY.get_or_init(|| RwLock::new(SensitiveData::default()))
}

/// Register the active search query so crash scrubbers always strip it if it appears anywhere.
pub fn set_active_query(query: &str) {
    let trimmed = query.trim();
    if let Ok(mut guard) = registry().write() {
        guard.active_query = if trimmed.len() >= 3 {
            Some(trimmed.to_string())
        } else {
            None
        };
    }
}

/// Register a sensitive string (e.g., inspected memory text or test secret) in the bounded scrubber ring.
pub fn register_sensitive_text(text: &str) {
    let trimmed = text.trim();
    if trimmed.len() < 4 {
        return;
    }
    if let Ok(mut guard) = registry().write() {
        if guard.samples.iter().any(|existing| existing == trimmed) {
            return;
        }
        if guard.samples.len() >= MAX_TRACKED_SENSITIVE_SAMPLES {
            guard.samples.pop_front();
        }
        guard.samples.push_back(trimmed.to_string());
    }
}

/// Clear tracked sensitive strings (primarily for unit tests).
pub fn clear_sensitive_text() {
    if let Ok(mut guard) = registry().write() {
        guard.active_query = None;
        guard.samples.clear();
    }
}

fn snapshot_sensitive_terms() -> Vec<String> {
    let mut terms = Vec::new();
    if let Ok(guard) = registry().read() {
        if let Some(q) = &guard.active_query {
            terms.push(q.clone());
        }
        for s in &guard.samples {
            terms.push(s.clone());
            // Also register the first line / trimmed slice in case only a prefix was formatted.
            if let Some(first_line) = s.lines().next() {
                let first_trimmed = first_line.trim();
                if first_trimmed.len() >= 6 && first_trimmed != s {
                    terms.push(first_trimmed.to_string());
                }
            }
        }
    }
    terms.sort_by_key(|t| std::cmp::Reverse(t.len()));
    terms.dedup();
    terms
}

/// Platform log directory (`5 files × 2 MB` rotating logs + local crash reports).
/// Honors `MEMOS_DESKTOP_HOME` when set for isolated test/onboarding runs.
pub fn log_dir() -> PathBuf {
    if let Some(home) = env::var_os("MEMOS_DESKTOP_HOME") {
        let path = PathBuf::from(home);
        if !path.as_os_str().is_empty() {
            return path.join("logs");
        }
    }

    #[cfg(target_os = "macos")]
    if let Some(base) = BaseDirs::new() {
        return base
            .home_dir()
            .join("Library")
            .join("Logs")
            .join("MemOS Desktop");
    }

    if let Some(proj) = ProjectDirs::from("ai", "memos", "MemOS Desktop") {
        proj.data_local_dir().join("logs")
    } else if let Some(base) = BaseDirs::new() {
        base.home_dir().join(".memos").join("desktop-logs")
    } else {
        PathBuf::from("memos-desktop-logs")
    }
}

/// Resolve Sentry DSN from runtime env `MEMOS_DESKTOP_SENTRY_DSN` or compile-time env.
/// Returns `None` for local-only mode.
pub fn resolve_dsn() -> Option<String> {
    if let Ok(val) = env::var("MEMOS_DESKTOP_SENTRY_DSN") {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    option_env!("MEMOS_DESKTOP_SENTRY_DSN")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

/// Size-rotating file writer keeping `max_files` files of at most `max_bytes` each.
pub struct SizeRotatingFileWriter {
    dir: PathBuf,
    base_name: String,
    max_bytes: u64,
    max_files: usize,
    current_bytes: u64,
    file: Option<File>,
}

#[cfg(unix)]
fn restrict_dir(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
}

#[cfg(not(unix))]
fn restrict_dir(_path: &Path) -> io::Result<()> {
    // Windows inherits the user-profile ACL, which is already user-scoped.
    Ok(())
}

#[cfg(unix)]
fn restrict_file(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
}

#[cfg(not(unix))]
fn restrict_file(_path: &Path) -> io::Result<()> {
    Ok(())
}

impl SizeRotatingFileWriter {
    pub fn new(
        dir: PathBuf,
        base_name: impl Into<String>,
        max_bytes: u64,
        max_files: usize,
    ) -> io::Result<Self> {
        fs::create_dir_all(&dir)?;
        let _ = restrict_dir(&dir);
        let base_name = base_name.into();
        let active_path = dir.join(&base_name);
        let current_bytes = fs::metadata(&active_path).map(|m| m.len()).unwrap_or(0);
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&active_path)?;
        let _ = restrict_file(&active_path);
        Ok(Self {
            dir,
            base_name,
            max_bytes: max_bytes.max(1024),
            max_files: max_files.max(1),
            current_bytes,
            file: Some(file),
        })
    }

    fn rotated_path(&self, idx: usize) -> PathBuf {
        if idx == 0 {
            self.dir.join(&self.base_name)
        } else {
            self.dir.join(format!("{}.{}", self.base_name, idx))
        }
    }

    fn rotate(&mut self) -> io::Result<()> {
        if let Some(mut f) = self.file.take() {
            let _ = f.flush();
        }
        let oldest = self.rotated_path(self.max_files - 1);
        if oldest.exists() {
            let _ = fs::remove_file(&oldest);
        }
        for idx in (0..self.max_files - 1).rev() {
            let src = self.rotated_path(idx);
            let dst = self.rotated_path(idx + 1);
            if src.exists() {
                let _ = fs::rename(&src, &dst);
            }
        }
        let fresh = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(self.rotated_path(0))?;
        let _ = restrict_file(&self.rotated_path(0));
        self.current_bytes = 0;
        self.file = Some(fresh);
        Ok(())
    }
}

impl Write for SizeRotatingFileWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.current_bytes + buf.len() as u64 > self.max_bytes {
            self.rotate()?;
        }
        if let Some(file) = self.file.as_mut() {
            let written = file.write(buf)?;
            self.current_bytes += written as u64;
            Ok(written)
        } else {
            Err(io::Error::other("log file closed"))
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        if let Some(file) = self.file.as_mut() {
            file.flush()
        } else {
            Ok(())
        }
    }
}

/// Context passed into the crash-report scrubber.
#[derive(Clone, Debug)]
pub struct ScrubContext {
    pub install_id: String,
    pub usernames: Vec<String>,
    pub hostnames: Vec<String>,
    pub home_dirs: Vec<String>,
    pub sensitive_terms: Vec<String>,
}

impl ScrubContext {
    pub fn from_environment(install_id: impl Into<String>) -> Self {
        let mut usernames = Vec::new();
        for key in ["USERNAME", "USER", "LOGNAME"] {
            if let Ok(val) = env::var(key) {
                let trimmed = val.trim();
                if trimmed.len() >= 2
                    && !usernames
                        .iter()
                        .any(|u: &String| u.eq_ignore_ascii_case(trimmed))
                {
                    usernames.push(trimmed.to_string());
                }
            }
        }

        let mut home_dirs = Vec::new();
        if let Some(base) = BaseDirs::new() {
            let home = base.home_dir();
            if let Some(leaf) = home.file_name().and_then(|s| s.to_str())
                && leaf.len() >= 2
                && !usernames.iter().any(|u| u.eq_ignore_ascii_case(leaf))
            {
                usernames.push(leaf.to_string());
            }
            home_dirs.push(home.to_string_lossy().to_string());
        }
        for key in ["USERPROFILE", "HOME"] {
            if let Ok(val) = env::var(key) {
                let trimmed = val.trim();
                if !trimmed.is_empty() && !home_dirs.iter().any(|h| h == trimmed) {
                    home_dirs.push(trimmed.to_string());
                }
            }
        }

        let mut hostnames = Vec::new();
        for key in ["COMPUTERNAME", "HOSTNAME"] {
            if let Ok(val) = env::var(key) {
                let trimmed = val.trim();
                if trimmed.len() >= 2
                    && !hostnames
                        .iter()
                        .any(|h: &String| h.eq_ignore_ascii_case(trimmed))
                {
                    hostnames.push(trimmed.to_string());
                }
            }
        }

        Self {
            install_id: install_id.into(),
            usernames,
            hostnames,
            home_dirs,
            sensitive_terms: snapshot_sensitive_terms(),
        }
    }

    pub fn with_extra_sensitive(mut self, term: impl Into<String>) -> Self {
        let term = term.into();
        if term.len() >= 4 {
            self.sensitive_terms.push(term);
            self.sensitive_terms
                .sort_by_key(|t| std::cmp::Reverse(t.len()));
            self.sensitive_terms.dedup();
        }
        self
    }
}

/// Scrub sensitive content, search queries, file paths, usernames, and hostnames from free text.
pub fn scrub_text(input: &str, ctx: &ScrubContext) -> String {
    let mut out = input.to_string();

    // 1. Strip explicitly registered memory content, queries, and test secrets first.
    for term in &ctx.sensitive_terms {
        if term.len() >= 4 && out.contains(term) {
            out = out.replace(term, "<redacted-memory>");
        }
    }

    // 2. Strip known home directories before general path scrubbing.
    for home in &ctx.home_dirs {
        if !home.is_empty() {
            out = replace_case_insensitive(&out, home, "<redacted-home>");
        }
    }

    // 3. Strip full Windows/Unix filesystem paths.
    out = scrub_filesystem_paths(&out);

    // 4. Strip structured query/content markers if any slipped into debug strings.
    out = scrub_keyed_markers(&out);

    // 5. Strip usernames and hostnames (case-insensitive, whole-ish tokens).
    for host in &ctx.hostnames {
        out = replace_identifier_case_insensitive(&out, host, "<redacted-host>");
    }
    for user in &ctx.usernames {
        out = replace_identifier_case_insensitive(&out, user, "<redacted-user>");
    }

    out
}

fn replace_case_insensitive(haystack: &str, needle: &str, replacement: &str) -> String {
    if needle.is_empty() || haystack.len() < needle.len() {
        return haystack.to_string();
    }
    let hay_lower = haystack.to_ascii_lowercase();
    let needle_lower = needle.to_ascii_lowercase();
    let mut out = String::with_capacity(haystack.len());
    let mut i = 0usize;
    while let Some(rel) = hay_lower[i..].find(&needle_lower) {
        let pos = i + rel;
        // Ensure char boundary alignment on original string when lengths match ASCII.
        if haystack.is_char_boundary(pos) && haystack.is_char_boundary(pos + needle.len()) {
            out.push_str(&haystack[i..pos]);
            out.push_str(replacement);
            i = pos + needle.len();
        } else {
            out.push_str(&haystack[i..=pos]);
            i = pos + 1;
        }
    }
    out.push_str(&haystack[i..]);
    out
}

fn replace_identifier_case_insensitive(haystack: &str, needle: &str, replacement: &str) -> String {
    if needle.len() < 2 || haystack.len() < needle.len() {
        return haystack.to_string();
    }
    let hay_lower = haystack.to_ascii_lowercase();
    let needle_lower = needle.to_ascii_lowercase();
    let bytes = haystack.as_bytes();
    let mut out = String::with_capacity(haystack.len());
    let mut i = 0usize;
    while let Some(rel) = hay_lower[i..].find(&needle_lower) {
        let pos = i + rel;
        let end = pos + needle.len();
        let left_ok = pos == 0 || !is_ident_char(bytes[pos - 1]);
        let right_ok = end >= bytes.len() || !is_ident_char(bytes[end]);
        if left_ok && right_ok && haystack.is_char_boundary(pos) && haystack.is_char_boundary(end) {
            out.push_str(&haystack[i..pos]);
            out.push_str(replacement);
            i = end;
        } else {
            let next = pos + 1;
            let safe_next = if haystack.is_char_boundary(next) {
                next
            } else {
                haystack.len()
            };
            out.push_str(&haystack[i..safe_next]);
            i = safe_next;
        }
    }
    out.push_str(&haystack[i..]);
    out
}

fn is_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn scrub_filesystem_paths(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        // Windows drive path: e.g. C:\foo or C:/foo
        let is_win_drive = i + 2 < bytes.len()
            && bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && (bytes[i + 2] == b'\\' || bytes[i + 2] == b'/')
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric());

        // UNC path: \\server\share
        let is_unc = i + 2 < bytes.len()
            && bytes[i] == b'\\'
            && bytes[i + 1] == b'\\'
            && !bytes[i + 2].is_ascii_whitespace()
            && (i == 0
                || bytes[i - 1].is_ascii_whitespace()
                || bytes[i - 1] == b'"'
                || bytes[i - 1] == b'\'');

        // Unix home/system paths: ~/..., /Users/..., /home/..., /var/..., /tmp/..., /etc/..., /opt/..., /root/...
        let rest = &input[i..];
        let is_unix_path = (i == 0
            || !bytes[i - 1].is_ascii_alphanumeric()
                && bytes[i - 1] != b':'
                && bytes[i - 1] != b'/')
            && (rest.starts_with("~/")
                || rest.starts_with("~\\")
                || rest.starts_with("/Users/")
                || rest.starts_with("/home/")
                || rest.starts_with("/var/")
                || rest.starts_with("/tmp/")
                || rest.starts_with("/etc/")
                || rest.starts_with("/opt/")
                || rest.starts_with("/root/"));

        if is_win_drive || is_unc || is_unix_path {
            let mut end = i;
            while end < bytes.len() {
                let b = bytes[end];
                if b.is_ascii_whitespace()
                    || matches!(b, b'"' | b'\'' | b')' | b']' | b'>' | b',' | b';')
                {
                    break;
                }
                end += 1;
            }
            out.push_str("<redacted-path>");
            i = end;
        } else {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn scrub_keyed_markers(input: &str) -> String {
    let mut out = input.to_string();
    for key in ["content=", "summary=", "query=", "nodes_fts MATCH "] {
        let mut cursor = 0usize;
        while cursor < out.len()
            && let Some(rel) = out[cursor..].find(key)
        {
            let pos = cursor + rel;
            let val_start = pos + key.len();
            let rest = &out[val_start..];
            let val_end = if let Some(after_quote) = rest.strip_prefix('"') {
                after_quote
                    .find('"')
                    .map(|idx| val_start + 1 + idx + 1)
                    .unwrap_or(out.len())
            } else {
                rest.find(['\n', '\r', ';', ','])
                    .map(|idx| val_start + idx)
                    .unwrap_or(out.len())
            };
            let replacement = if key.starts_with("query") || key.starts_with("nodes_fts") {
                "<redacted-query>"
            } else {
                "<redacted-memory>"
            };
            out.replace_range(val_start..val_end, replacement);
            cursor = val_start + replacement.len();
        }
    }
    out
}

/// Sentry `before_send` scrubber:
/// strips memory content, search queries, full file paths, usernames, and hostnames,
/// while keeping app version, OS, GPUI version, error kind, and random install id.
pub fn scrub_sentry_event(mut event: Event<'static>, ctx: &ScrubContext) -> Option<Event<'static>> {
    // Whole-event pass first: catches nested fields the targeted scrubbers
    // below do not enumerate (contexts, spans, debug_meta, attachments…).
    // If the round-trip fails we keep the original event and still run the
    // explicit field scrubbers, so this can only add coverage.
    if let Ok(mut value) = serde_json::to_value(&event) {
        scrub_json_value(&mut value, ctx);
        if let Ok(cleaned) = serde_json::from_value::<Event<'static>>(value) {
            event = cleaned;
        }
    }

    event.server_name = None;
    event.request = None;
    event.user = Some(User {
        id: Some(ctx.install_id.clone()),
        ..Default::default()
    });

    if let Some(msg) = event.message.as_mut() {
        *msg = scrub_text(msg, ctx);
    }
    if let Some(culprit) = event.culprit.as_mut() {
        *culprit = scrub_text(culprit, ctx);
    }
    if let Some(tx) = event.transaction.as_mut() {
        *tx = scrub_text(tx, ctx);
    }
    if let Some(entry) = event.logentry.as_mut() {
        entry.message = scrub_text(&entry.message, ctx);
        entry.params.clear();
    }

    let mut error_kind = None::<String>;
    for exc in event.exception.values.iter_mut() {
        if error_kind.is_none() && !exc.ty.is_empty() {
            error_kind = Some(exc.ty.clone());
        }
        exc.ty = scrub_text(&exc.ty, ctx);
        if let Some(val) = exc.value.as_mut() {
            *val = scrub_text(val, ctx);
        }
        if let Some(st) = exc.stacktrace.as_mut() {
            scrub_stacktrace(st, ctx);
        }
        if let Some(st) = exc.raw_stacktrace.as_mut() {
            scrub_stacktrace(st, ctx);
        }
    }
    if let Some(st) = event.stacktrace.as_mut() {
        scrub_stacktrace(st, ctx);
    }
    for thread in event.threads.values.iter_mut() {
        thread.name = None;
        if let Some(st) = thread.stacktrace.as_mut() {
            scrub_stacktrace(st, ctx);
        }
    }

    // Strip device/hostname fields from contexts while keeping OS metadata.
    if let Some(SentryContext::Device(device)) = event.contexts.get_mut("device") {
        device.name = None;
        device.model = None;
    }

    // Scrub breadcrumbs (strip query/content/path metadata).
    for bc in event.breadcrumbs.values.iter_mut() {
        if let Some(msg) = bc.message.as_mut() {
            *msg = scrub_text(msg, ctx);
        }
        let keys: Vec<String> = bc.data.keys().cloned().collect();
        for k in keys {
            if is_sensitive_key(&k) {
                bc.data.remove(&k);
            } else if let Some(SentryValue::String(s)) = bc.data.get_mut(&k) {
                *s = scrub_text(s, ctx);
            }
        }
    }

    // Scrub extra map.
    let extra_keys: Vec<String> = event.extra.keys().cloned().collect();
    for k in extra_keys {
        if is_sensitive_key(&k) {
            event.extra.remove(&k);
        } else if let Some(val) = event.extra.get_mut(&k) {
            scrub_json_value(val, ctx);
        }
    }

    // Scrub existing tags, then stamp required metadata tags.
    let tag_keys: Vec<String> = event.tags.keys().cloned().collect();
    for k in tag_keys {
        if is_sensitive_key(&k) {
            event.tags.remove(&k);
        } else if let Some(v) = event.tags.get_mut(&k) {
            *v = scrub_text(v, ctx);
        }
    }

    event
        .tags
        .insert("app_version".to_string(), APP_VERSION.to_string());
    event
        .tags
        .insert("os".to_string(), env::consts::OS.to_string());
    event
        .tags
        .insert("gpui_version".to_string(), GPUI_VERSION.to_string());
    event
        .tags
        .insert("install_id".to_string(), ctx.install_id.clone());
    event.tags.insert(
        "error_kind".to_string(),
        error_kind.unwrap_or_else(|| "runtime_error".to_string()),
    );

    Some(event)
}

fn scrub_stacktrace(st: &mut sentry::protocol::Stacktrace, ctx: &ScrubContext) {
    for frame in st.frames.iter_mut() {
        frame.abs_path = None;
        frame.vars.clear();
        frame.pre_context.clear();
        frame.context_line = None;
        frame.post_context.clear();
        if let Some(filename) = frame.filename.take() {
            let basename = Path::new(&filename)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("<redacted-file>");
            frame.filename = Some(scrub_text(basename, ctx));
        }
    }
}

fn scrub_json_value(val: &mut SentryValue, ctx: &ScrubContext) {
    match val {
        SentryValue::String(s) => *s = scrub_text(s, ctx),
        SentryValue::Array(arr) => {
            for item in arr {
                scrub_json_value(item, ctx);
            }
        }
        SentryValue::Object(map) => {
            let keys: Vec<String> = map.keys().cloned().collect();
            for k in keys {
                if is_sensitive_key(&k) {
                    map.remove(&k);
                } else if let Some(v) = map.get_mut(&k) {
                    scrub_json_value(v, ctx);
                }
            }
        }
        _ => {}
    }
}

fn is_sensitive_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "content"
            | "content_preview"
            | "preview"
            | "summary"
            | "description"
            | "detail"
            | "reason"
            | "memory"
            | "memory_text"
            | "prompt"
            | "response"
            | "payload"
            | "query"
            | "search_query"
            | "metadata"
            | "command"
            | "env"
            | "db"
            | "database"
            | "db_path"
            | "path"
            | "abs_path"
            | "filename"
            | "tags"
            | "username"
            | "user"
            | "hostname"
            | "host"
            | "server_name"
            | "home"
    )
}

/// Last `max_lines` lines of the current log file, scrubbed. Reads at most
/// 64 KB from the end so a large log never slows the crash path.
pub fn log_tail(dir: &Path, max_lines: usize, ctx: &ScrubContext) -> String {
    use std::io::{Seek, SeekFrom};
    let path = dir.join(LOG_BASENAME);
    let Ok(mut file) = File::open(&path) else {
        return "  (no log file yet)\n".to_string();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(64 * 1024);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return "  (log file unreadable)\n".to_string();
    }
    let mut buf = Vec::new();
    let _ = io::Read::read_to_end(&mut file, &mut buf);
    let text = String::from_utf8_lossy(&buf);
    let mut lines: Vec<&str> = text.lines().collect();
    if start > 0 && !lines.is_empty() {
        lines.remove(0); // first line is probably cut mid-way
    }
    let skip = lines.len().saturating_sub(max_lines);
    let mut out = String::new();
    for line in &lines[skip..] {
        out.push_str("  ");
        out.push_str(&scrub_text(line, ctx));
        out.push('\n');
    }
    if out.is_empty() {
        out.push_str("  (log is empty)\n");
    }
    out
}

/// Keep the newest `keep` crash reports in `dir`, delete the rest.
pub fn prune_crash_reports(dir: &Path, keep: usize) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut reports: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with("crash-") && name.ends_with(".txt")
        })
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    if reports.len() <= keep {
        return 0;
    }
    // Newest first by mtime, then by name (names carry the timestamp).
    reports.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    let mut removed = 0;
    for (_, path) in reports.into_iter().skip(keep) {
        if fs::remove_file(path).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Newest crash report in `dir`, if any.
pub fn latest_crash_report(dir: &Path) -> Option<PathBuf> {
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with("crash-") && name.ends_with(".txt")
        })
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .max_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)))
        .map(|(_, p)| p)
}

/// Write a scrubbed local crash report to `<dir>/crash-<unix_ms>-<pid>.txt`.
///
/// Besides the panic itself the report carries the context needed to triage
/// it without a reproduction: thread, uptime, log filter, the app's recent
/// breadcrumbs (static labels and numbers only) and the tail of the log, all
/// passed through the scrubber. Only the newest [`MAX_CRASH_REPORTS`] are kept.
pub fn write_local_crash_report(
    dir: &Path,
    install_id: &str,
    message: &str,
    location: Option<&str>,
    backtrace: &str,
) -> io::Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let _ = restrict_dir(dir);
    let now_ms = session_marker::now_unix_ms();
    let now_secs = now_ms / 1000;
    let pid = std::process::id();
    let mut report_path = dir.join(session_marker::crash_report_name(now_ms, pid));
    // Two panics in the same millisecond (e.g. on two threads) keep both.
    let mut n = 1;
    while report_path.exists() {
        report_path = dir.join(format!("crash-{now_ms}-{pid}-{n}.txt"));
        n += 1;
    }

    let ctx = ScrubContext::from_environment(install_id);
    let scrubbed_message = scrub_text(message, &ctx);
    let scrubbed_location = location.map(|loc| scrub_text(loc, &ctx));
    let scrubbed_bt = scrub_text(backtrace, &ctx);
    let thread = std::thread::current();
    let thread_name = scrub_text(thread.name().unwrap_or("unnamed"), &ctx);
    let (crumbs, dropped) = breadcrumbs::snapshot();
    let crumb_text = breadcrumbs::format(&crumbs, dropped, 60);
    let tail = log_tail(dir, 40, &ctx);
    let filter = current_log_filter();

    let report = format!(
        "MemOS Desktop Crash Report\n\
         app_version: {APP_VERSION}\n\
         gpui_version: {GPUI_VERSION}\n\
         sqlite_version: {sqlite}\n\
         os: {os} ({arch})\n\
         install_id: {install_id}\n\
         timestamp_unix_s: {now_secs}\n\
         pid: {pid}\n\
         thread: {thread_name}\n\
         uptime_s: {uptime:.1}\n\
         log_filter: {filter}\n\
         error_kind: panic\n\
         location: {loc}\n\
         message: {scrubbed_message}\n\
         \n\
         backtrace:\n\
         {scrubbed_bt}\n\
         \n\
         recent events (oldest first; labels and numbers only):\n\
         {crumb_text}\
         \n\
         log tail (scrubbed):\n\
         {tail}",
        sqlite = rusqlite::version(),
        os = env::consts::OS,
        arch = env::consts::ARCH,
        uptime = breadcrumbs::uptime_ms() as f64 / 1000.0,
        loc = scrubbed_location.as_deref().unwrap_or("unknown"),
        filter = if filter.is_empty() {
            "(logging not initialised)"
        } else {
            filter.as_str()
        },
    );

    fs::write(&report_path, &report)?;
    let _ = restrict_file(&report_path);
    let _ = prune_crash_reports(dir, MAX_CRASH_REPORTS);
    if let Some(cell) = CRASH_TEST_REPORT_CAPTURE.get()
        && let Ok(mut guard) = cell.lock()
    {
        *guard = Some(report);
    }
    Ok(report_path)
}

/// Enable capture of the most recent local crash report body for in-process verification tests.
pub fn enable_test_crash_capture() {
    let cell = CRASH_TEST_REPORT_CAPTURE.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = cell.lock() {
        *guard = None;
    }
}

pub fn take_captured_crash_report() -> Option<String> {
    CRASH_TEST_REPORT_CAPTURE
        .get()
        .and_then(|cell| cell.lock().ok())
        .and_then(|mut guard| guard.take())
}

/// Holds the active background tracing worker and optional Sentry client guard.
pub struct TelemetryHandle {
    pub log_dir: PathBuf,
    _log_guard: Option<WorkerGuard>,
    sentry_guard: Mutex<Option<sentry::ClientInitGuard>>,
    session: Mutex<Option<SessionMarker>>,
}

impl TelemetryHandle {
    /// Initialize non-blocking rotating file logs (`5 × 2 MB`) and install the local panic hook.
    /// Does NOT initialize Sentry unless `settings.crash_reporting_enabled()` is true and a DSN exists.
    pub fn init(settings: &AppSettings) -> Self {
        Self::init_with(settings, &LogOptions::from_env())
    }

    /// [`init`](Self::init) with explicit log options (`--log-level`, `--verbose`, `--log-stderr`).
    pub fn init_with(settings: &AppSettings, options: &LogOptions) -> Self {
        breadcrumbs::start();
        let dir = log_dir();
        let mut guard_slot = None;

        TRACING_INIT.call_once(|| {
            let directive = options.filter_directive();
            let filter = EnvFilter::try_new(&directive)
                .unwrap_or_else(|_| EnvFilter::new(DEFAULT_LOG_FILTER));
            let applied = if EnvFilter::try_new(&directive).is_ok() {
                directive
            } else {
                DEFAULT_LOG_FILTER.to_string()
            };
            let (filter_layer, reload_handle) = reload::Layer::new(filter);

            let file_layer = SizeRotatingFileWriter::new(
                dir.clone(),
                LOG_BASENAME,
                LOG_MAX_FILE_BYTES,
                LOG_MAX_FILES,
            )
            .ok()
            .map(|writer| {
                let (non_blocking, worker_guard) = tracing_appender::non_blocking(writer);
                guard_slot = Some(worker_guard);
                tracing_subscriber::fmt::layer()
                    .with_writer(non_blocking)
                    .with_ansi(false)
                    .with_thread_names(true)
            });
            let stderr_layer = options.stderr.then(|| {
                tracing_subscriber::fmt::layer()
                    .with_writer(io::stderr)
                    .with_thread_names(true)
            });
            if tracing_subscriber::registry()
                .with(filter_layer)
                .with(file_layer)
                .with(stderr_layer)
                .try_init()
                .is_ok()
            {
                let _ = LOG_RELOAD.set(reload_handle);
                let _ = BASE_LOG_FILTER.set(applied.clone());
                if let Ok(mut g) = LOG_FILTER.lock() {
                    *g = applied;
                }
            }
        });

        install_panic_hook(dir.clone(), settings.install_id.clone());

        // One header line per run, so every log section says what produced it.
        tracing::info!(
            version = APP_VERSION,
            gpui = GPUI_VERSION,
            sqlite = rusqlite::version(),
            os = env::consts::OS,
            arch = env::consts::ARCH,
            pid = std::process::id(),
            filter = %current_log_filter(),
            "session start"
        );

        let handle = Self {
            log_dir: dir,
            _log_guard: guard_slot,
            sentry_guard: Mutex::new(None),
            session: Mutex::new(None),
        };
        handle.sync_sentry_from_settings(settings);
        handle
    }

    /// Claim this run's session marker and report sessions that ended
    /// uncleanly. Only the main app calls this (not `--diagnostics`,
    /// `--self-test` or the crash dialog).
    pub fn begin_session(&self) -> &'static [PreviousSession] {
        let (marker, previous) = SessionMarker::begin(&self.log_dir, APP_VERSION);
        for p in &previous {
            tracing::warn!(pid = p.pid, version = %p.version, "{}", p.describe());
            breadcrumbs::warn(
                "session",
                match p.end {
                    session_marker::PreviousEnd::Crashed { .. } => "previous session crashed",
                    session_marker::PreviousEnd::Vanished => "previous session vanished",
                },
                &[("pid", i64::from(p.pid))],
            );
        }
        let _ = PREVIOUS_SESSIONS.set(previous);
        if let Ok(mut slot) = self.session.lock() {
            *slot = marker;
        }
        previous_sessions()
    }

    /// Clean quit: remove the session marker so the next start does not
    /// report this run as a crash.
    pub fn end_session(&self) {
        let marker = self.session.lock().ok().and_then(|mut slot| slot.take());
        if let Some(marker) = marker {
            tracing::info!(
                uptime_ms = breadcrumbs::uptime_ms(),
                "session end (clean quit)"
            );
            marker.end();
        }
    }

    /// Enable or disable the Sentry client when user consent changes.
    pub fn sync_sentry_from_settings(&self, settings: &AppSettings) {
        let Ok(mut guard) = self.sentry_guard.lock() else {
            return;
        };
        if !settings.crash_reporting_enabled() {
            *guard = None;
            return;
        }
        if guard.is_some() {
            return;
        }
        let Some(dsn_raw) = resolve_dsn() else {
            tracing::info!(
                install_id = %settings.install_id,
                "crash reporting opted in but no DSN configured; staying in local-only mode"
            );
            return;
        };
        match dsn_raw.parse::<Dsn>() {
            Ok(parsed_dsn) => {
                let install_id = settings.install_id.clone();
                let mut opts = sentry::ClientOptions::default();
                opts.dsn = Some(parsed_dsn);
                opts.release = Some(format!("{APP_NAME}@{APP_VERSION}").into());
                opts.send_default_pii = false;
                opts.attach_stacktrace = true;
                opts.before_send = Some(std::sync::Arc::new(move |event| {
                    let ctx = ScrubContext::from_environment(install_id.clone());
                    scrub_sentry_event(event, &ctx)
                }));
                opts.in_app_include = vec!["memos_desktop"];
                let client_guard = sentry::init(opts);
                *guard = Some(client_guard);
                tracing::info!(
                    install_id = %settings.install_id,
                    "sentry crash reporting initialized (scrubbed)"
                );
            }
            Err(_) => {
                tracing::warn!("invalid MEMOS_DESKTOP_SENTRY_DSN; staying in local-only mode");
            }
        }
    }
}

fn install_panic_hook(dir: PathBuf, install_id: String) {
    PANIC_HOOK_INIT.call_once(move || {
        let prev = panic::take_hook();
        panic::set_hook(Box::new(move |info| {
            let msg = if let Some(s) = info.payload().downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = info.payload().downcast_ref::<String>() {
                s.clone()
            } else {
                "panic".to_string()
            };
            let loc = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()));
            let bt = std::backtrace::Backtrace::force_capture().to_string();

            breadcrumbs::record_unsited(breadcrumbs::Level::Error, "panic", "panic", &[]);
            let report_path =
                write_local_crash_report(&dir, &install_id, &msg, loc.as_deref(), &bt).ok();
            // Also put the panic in the log itself, scrubbed, so a log read on
            // its own still shows where the run ended.
            let ctx = ScrubContext::from_environment(install_id.clone());
            tracing::error!(
                thread = std::thread::current().name().unwrap_or("unnamed"),
                location = %scrub_text(loc.as_deref().unwrap_or("unknown"), &ctx),
                message = %scrub_text(&msg, &ctx),
                report = %report_path
                    .as_ref()
                    .and_then(|p| p.file_name())
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "(not written)".to_string()),
                "panic"
            );

            let suppress_dialog =
                env::var("MEMOS_NO_CRASH_DIALOG").ok().as_deref() == Some("1") || cfg!(test);
            if !suppress_dialog
                && let Some(path) = report_path.as_ref()
                && let Ok(exe) = env::current_exe()
            {
                let _ = std::process::Command::new(exe)
                    .arg("--crash-dialog")
                    .arg(path)
                    .spawn();
            }

            prev(info);
        }));
    });
}

/// Build non-sensitive diagnostics text (`--diagnostics` and "Copy diagnostics").
/// Never includes memory text, tags, or search queries.
pub fn build_diagnostics_text(
    resolved_db: &ResolvedDbPath,
    overview: Option<&DbOverview>,
    settings: &AppSettings,
    log_directory: &Path,
    harnesses: &[Detection],
) -> String {
    let mut lines = Vec::new();
    lines.push(format!("{APP_NAME} v{APP_VERSION}"));
    lines.push(format!("gpui: gpui-unofficial {GPUI_VERSION}"));
    lines.push(format!("os: {} ({})", env::consts::OS, env::consts::ARCH));
    lines.push(format!("sqlite: {}", rusqlite::version()));
    lines.push(format!("install_id: {}", settings.install_id));
    lines.push(format!(
        "crash_reporting: {} (dsn_configured: {})",
        match settings.crash_reporting_consent {
            None => "off (first-run opt-in pending)",
            Some(false) => "off (declined)",
            Some(true) => "on (scrubbed)",
        },
        resolve_dsn().is_some()
    ));
    lines.push(format!(
        "db_path: {} (source: {}, exists: {})",
        resolved_db.path.display(),
        resolved_db.source.label(),
        resolved_db.path.exists()
    ));
    lines.push(format!("log_dir: {}", log_directory.display()));
    lines.push(format!(
        "log_filter: {}",
        match current_log_filter() {
            f if f.is_empty() => "(logging not initialised)".to_string(),
            f => f,
        }
    ));
    lines.push(format!(
        "uptime_s: {:.1}",
        breadcrumbs::uptime_ms() as f64 / 1000.0
    ));
    let previous = previous_sessions();
    if previous.is_empty() {
        lines.push("previous_session: clean (or first run)".to_string());
    } else {
        for p in previous {
            lines.push(format!("previous_session: {}", p.describe()));
        }
    }
    match latest_crash_report(log_directory) {
        Some(path) => {
            let age = path
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.elapsed().ok())
                .map(|d| format!("{} min ago", d.as_secs() / 60))
                .unwrap_or_else(|| "age unknown".to_string());
            lines.push(format!(
                "last_crash_report: {} ({age})",
                path.file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default()
            ));
        }
        None => lines.push("last_crash_report: none".to_string()),
    }

    if let Ok(entries) = fs::read_dir(log_directory) {
        let mut files: Vec<(String, u64)> = entries
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().to_string();
                let len = e.metadata().ok()?.len();
                Some((name, len))
            })
            .collect();
        files.sort_by(|a, b| a.0.cmp(&b.0));
        if files.is_empty() {
            lines.push("log_files: (none yet)".to_string());
        } else {
            let formatted: Vec<String> = files
                .into_iter()
                .map(|(n, sz)| format!("{n} ({sz} B)"))
                .collect();
            lines.push(format!("log_files: {}", formatted.join(", ")));
        }
    }

    if let Some(ov) = overview {
        lines.push("table_counts:".to_string());
        for tbl in &ov.tables {
            if tbl.present {
                lines.push(format!(
                    "  {}: {} rows ({} cols)",
                    tbl.name,
                    tbl.row_count,
                    tbl.columns.len()
                ));
            } else {
                lines.push(format!("  {}: missing", tbl.name));
            }
        }
    } else {
        lines.push("table_counts: (database not opened)".to_string());
    }

    lines.push("harnesses (read-only detection):".to_string());
    let mut sorted: BTreeMap<&str, &Detection> = BTreeMap::new();
    for h in harnesses {
        sorted.insert(h.id, h);
    }
    for (_, h) in sorted {
        lines.push(format!(
            "  {}: installed={} config_paths={} version={}",
            h.id,
            h.installed,
            h.config_paths.len(),
            h.version.as_deref().unwrap_or("unknown")
        ));
    }

    let (crumbs, dropped) = breadcrumbs::snapshot();
    lines.push("recent events (labels and numbers only):".to_string());
    lines.push(
        breadcrumbs::format(&crumbs, dropped, 40)
            .trim_end()
            .to_string(),
    );

    lines.join("\n")
}

/// Everything support needs in one text file: diagnostics, the newest crash
/// report (already scrubbed when written) and the last 200 log lines, scrubbed
/// again. Used by `--debug-report <path>`. Never includes memory text.
pub fn build_debug_report(diagnostics: &str, log_directory: &Path, install_id: &str) -> String {
    let ctx = ScrubContext::from_environment(install_id);
    let mut out = String::new();
    out.push_str("MemOS Desktop debug report\n");
    out.push_str("==========================\n\n");
    out.push_str("## Diagnostics\n\n");
    out.push_str(diagnostics.trim_end());
    out.push_str("\n\n## Latest crash report\n\n");
    match latest_crash_report(log_directory).and_then(|p| fs::read_to_string(p).ok()) {
        Some(body) => out.push_str(&scrub_text(&body, &ctx)),
        None => out.push_str("(none)\n"),
    }
    out.push_str("\n## Log tail (last 200 lines, scrubbed)\n\n");
    out.push_str(&log_tail(log_directory, 200, &ctx));
    out
}

/// Trigger an intentional crash-test panic in debug builds to verify local report + scrubber.
#[cfg(debug_assertions)]
pub fn run_crash_test(settings: &AppSettings) -> ! {
    let _telemetry = TelemetryHandle::init(settings);
    let canary = "MEMOS_SYNTHETIC_SECRET_CANARY_987654";
    register_sensitive_text(canary);

    // Verify Sentry event scrubber directly before panicking.
    let ctx = ScrubContext::from_environment(&settings.install_id);
    let sample = Event {
        message: Some(format!(
            "Crash test query=\"{canary}\" content=\"{canary}\" at {}",
            log_dir().display()
        )),
        ..Default::default()
    };
    let scrubbed = scrub_sentry_event(sample, &ctx).expect("event preserved");
    let scrubbed_msg = scrubbed.message.as_deref().unwrap_or("");
    assert!(
        !scrubbed_msg.contains(canary),
        "scrubber failed to strip synthetic secret"
    );

    tracing::info!(
        install_id = %settings.install_id,
        "running debug --crash-test"
    );
    panic!("memos-desktop --crash-test synthetic panic (secret={canary})");
}

/// One recorded startup phase in milliseconds relative to process start.
#[derive(Clone, Debug, Serialize)]
pub struct StartupPhaseRecord {
    pub phase: String,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub end_ms: f64,
}

/// Machine-readable JSON startup timing report written via `--startup-report <path>`.
#[derive(Clone, Debug, Serialize)]
pub struct StartupReport {
    pub app_name: String,
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub first_frame_ms: Option<f64>,
    pub first_list_page_ms: Option<f64>,
    pub total_ms: f64,
    pub phases: Vec<StartupPhaseRecord>,
}

#[derive(Default)]
struct StartupTimelineState {
    tracing_ready: bool,
    emitted_count: usize,
    report_path: Option<PathBuf>,
    first_frame_ms: Option<f64>,
    first_list_page_ms: Option<f64>,
    phases: Vec<StartupPhaseRecord>,
}

/// Thread-safe accumulator emitting one `tracing` event per startup phase and optional JSON report.
pub struct StartupTimeline {
    started_at: Instant,
    state: Mutex<StartupTimelineState>,
}

impl StartupTimeline {
    pub fn new(started_at: Instant, report_path: Option<PathBuf>) -> std::sync::Arc<Self> {
        let timeline = std::sync::Arc::new(Self {
            started_at,
            state: Mutex::new(StartupTimelineState {
                report_path,
                ..Default::default()
            }),
        });
        timeline.mark_instant("process_start", started_at);
        timeline
    }

    pub fn started_at(&self) -> Instant {
        self.started_at
    }

    pub fn elapsed_ms(&self, at: Instant) -> f64 {
        let ms = at.saturating_duration_since(self.started_at).as_secs_f64() * 1000.0;
        (ms * 1000.0).round() / 1000.0
    }

    pub fn mark_instant(&self, phase: &str, at: Instant) {
        self.record_span(phase, at, at);
    }

    pub fn record_span(&self, phase: &str, start: Instant, end: Instant) {
        let start_ms = self.elapsed_ms(start);
        let end_ms = self.elapsed_ms(end);
        let duration_ms = ((end.saturating_duration_since(start).as_secs_f64() * 1000.0) * 1000.0)
            .round()
            / 1000.0;
        let rec = StartupPhaseRecord {
            phase: phase.to_string(),
            start_ms,
            duration_ms,
            end_ms,
        };

        let to_emit = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            if phase == "first_frame" && state.first_frame_ms.is_none() {
                state.first_frame_ms = Some(end_ms);
            }
            if phase == "first_list_page" && state.first_list_page_ms.is_none() {
                state.first_list_page_ms = Some(end_ms);
            }
            state.phases.push(rec);
            Self::drain_pending_logs_locked(&mut state)
        };

        for rec in to_emit {
            Self::emit_phase_log(&rec);
        }
    }

    pub fn mark_tracing_ready(&self) {
        let to_emit = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            state.tracing_ready = true;
            Self::drain_pending_logs_locked(&mut state)
        };
        for rec in to_emit {
            Self::emit_phase_log(&rec);
        }
    }

    pub fn has_report_path(&self) -> bool {
        self.state
            .lock()
            .map(|s| s.report_path.is_some())
            .unwrap_or(false)
    }

    pub fn snapshot_report(&self) -> StartupReport {
        let Ok(state) = self.state.lock() else {
            return StartupReport {
                app_name: APP_NAME.to_string(),
                app_version: APP_VERSION.to_string(),
                os: env::consts::OS.to_string(),
                arch: env::consts::ARCH.to_string(),
                first_frame_ms: None,
                first_list_page_ms: None,
                total_ms: 0.0,
                phases: Vec::new(),
            };
        };
        let total_ms = state
            .phases
            .iter()
            .map(|p| p.end_ms)
            .fold(0.0_f64, f64::max);
        StartupReport {
            app_name: APP_NAME.to_string(),
            app_version: APP_VERSION.to_string(),
            os: env::consts::OS.to_string(),
            arch: env::consts::ARCH.to_string(),
            first_frame_ms: state.first_frame_ms,
            first_list_page_ms: state.first_list_page_ms,
            total_ms,
            phases: state.phases.clone(),
        }
    }

    pub fn write_report_if_configured(&self) -> io::Result<Option<PathBuf>> {
        let report_path = {
            let Ok(state) = self.state.lock() else {
                return Ok(None);
            };
            state.report_path.clone()
        };
        let Some(path) = report_path else {
            return Ok(None);
        };
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent)?;
        }
        let report = self.snapshot_report();
        let json = serde_json::to_string_pretty(&report)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json)?;
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
        fs::rename(&tmp, &path)?;
        Ok(Some(path))
    }

    fn drain_pending_logs_locked(state: &mut StartupTimelineState) -> Vec<StartupPhaseRecord> {
        if !state.tracing_ready || state.emitted_count >= state.phases.len() {
            return Vec::new();
        }
        let drained = state.phases[state.emitted_count..].to_vec();
        state.emitted_count = state.phases.len();
        drained
    }

    fn emit_phase_log(rec: &StartupPhaseRecord) {
        tracing::info!(
            phase = %rec.phase,
            start_ms = rec.start_ms,
            duration_ms = rec.duration_ms,
            end_ms = rec.end_ms,
            "startup phase"
        );
    }
}
