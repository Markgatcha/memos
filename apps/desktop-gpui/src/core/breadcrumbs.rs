//! In-memory flight recorder of recent app events ("breadcrumbs").
//!
//! Crash reports, `--debug-report` and Copy diagnostics include the most recent
//! entries so a backtrace comes with the story of what the app was doing: the
//! store reads in flight, the MCP tool that timed out, the dialog that opened.
//!
//! **Private by construction.** A breadcrumb can only carry `&'static str`
//! labels, integer fields and the source location of the call site. There is
//! no way to put a runtime string (memory text, a query, a path) into one, so
//! the recorder cannot leak user data even before the scrubber runs.
//!
//! Recording is a short mutex push into a fixed-size ring, cheap enough for
//! every store read. The panic hook reads it with `try_lock`, so a panic that
//! happens while the ring is held can never deadlock the crash path.

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::panic::Location;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

/// How many events the ring keeps. Old entries fall off the front.
pub const CAPACITY: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    Info,
    Warn,
    Error,
}

impl Level {
    fn tag(self) -> &'static str {
        match self {
            Level::Info => "info",
            Level::Warn => "WARN",
            Level::Error => "ERROR",
        }
    }
}

/// Up to four integer fields; enough for a duration, a count and a flag
/// without allocating per breadcrumb.
pub type Fields = [(&'static str, i64)];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Crumb {
    /// Milliseconds since the process started recording.
    pub at_ms: u64,
    pub level: Level,
    pub category: &'static str,
    pub event: &'static str,
    pub fields: Vec<(&'static str, i64)>,
    pub site: Option<&'static Location<'static>>,
}

struct Ring {
    started: Instant,
    entries: VecDeque<Crumb>,
    /// Total ever recorded, so a report can say how many fell off.
    recorded: u64,
}

fn ring() -> &'static Mutex<Ring> {
    static RING: OnceLock<Mutex<Ring>> = OnceLock::new();
    RING.get_or_init(|| {
        Mutex::new(Ring {
            started: Instant::now(),
            entries: VecDeque::with_capacity(CAPACITY),
            recorded: 0,
        })
    })
}

/// Start the clock early (called from telemetry init) so `at_ms` is close to
/// process uptime.
pub fn start() {
    let _ = ring();
}

/// Milliseconds since recording started.
pub fn uptime_ms() -> u64 {
    match ring().try_lock() {
        Ok(r) => r.started.elapsed().as_millis() as u64,
        Err(_) => 0,
    }
}

fn push(
    level: Level,
    category: &'static str,
    event: &'static str,
    fields: &Fields,
    site: Option<&'static Location<'static>>,
) {
    let Ok(mut r) = ring().lock() else {
        return;
    };
    let at_ms = r.started.elapsed().as_millis() as u64;
    if r.entries.len() >= CAPACITY {
        r.entries.pop_front();
    }
    r.entries.push_back(Crumb {
        at_ms,
        level,
        category,
        event,
        fields: fields.iter().take(4).copied().collect(),
        site,
    });
    r.recorded += 1;
}

/// Record an event. The call site is captured automatically.
#[track_caller]
pub fn record(category: &'static str, event: &'static str, fields: &Fields) {
    push(
        Level::Info,
        category,
        event,
        fields,
        Some(Location::caller()),
    );
}

#[track_caller]
pub fn warn(category: &'static str, event: &'static str, fields: &Fields) {
    push(
        Level::Warn,
        category,
        event,
        fields,
        Some(Location::caller()),
    );
}

#[track_caller]
pub fn error(category: &'static str, event: &'static str, fields: &Fields) {
    push(
        Level::Error,
        category,
        event,
        fields,
        Some(Location::caller()),
    );
}

/// Record with an explicit site, for wrappers that already captured their
/// caller (e.g. the shared store records where the read was requested).
pub fn record_at(
    level: Level,
    category: &'static str,
    event: &'static str,
    fields: &Fields,
    site: &'static Location<'static>,
) {
    push(level, category, event, fields, Some(site));
}

/// Record without a call site, for events whose site would be meaningless
/// (the panic hook's own line, for instance).
pub fn record_unsited(level: Level, category: &'static str, event: &'static str, fields: &Fields) {
    push(level, category, event, fields, None);
}

/// Copy of the ring, oldest first, plus how many earlier entries were dropped.
/// Uses `try_lock`: from a panic hook this returns empty rather than block.
pub fn snapshot() -> (Vec<Crumb>, u64) {
    match ring().try_lock() {
        Ok(r) => {
            let dropped = r.recorded.saturating_sub(r.entries.len() as u64);
            (r.entries.iter().cloned().collect(), dropped)
        }
        Err(_) => (Vec::new(), 0),
    }
}

/// Render the newest `limit` crumbs, oldest first, one per line:
/// `+   12.345s WARN  store  slow read  ms=412 rows=3  (src/ui/app.rs:2226)`.
pub fn format(crumbs: &[Crumb], dropped: u64, limit: usize) -> String {
    let skip = crumbs.len().saturating_sub(limit);
    let mut out = String::new();
    let hidden = dropped + skip as u64;
    if hidden > 0 {
        let _ = writeln!(out, "  ({hidden} earlier events not shown)");
    }
    for c in &crumbs[skip..] {
        let _ = write!(
            out,
            "  +{:>9.3}s {:<5} {:<10} {}",
            c.at_ms as f64 / 1000.0,
            c.level.tag(),
            c.category,
            c.event
        );
        for (k, v) in &c.fields {
            let _ = write!(out, "  {k}={v}");
        }
        if let Some(site) = c.site {
            let _ = write!(out, "  ({}:{})", short_file(site.file()), site.line());
        }
        out.push('\n');
    }
    if out.is_empty() {
        out.push_str("  (no events recorded)\n");
    }
    out
}

/// Source files relative to the crate (`src/...`), never an absolute build
/// path that would reveal the builder's home directory.
fn short_file(file: &'static str) -> &'static str {
    let normalized = file.rfind("src/").or_else(|| file.rfind("src\\"));
    match normalized {
        Some(ix) => &file[ix..],
        None => file.rsplit(['/', '\\']).next().unwrap_or(file),
    }
}

/// Clear the ring (tests only).
#[cfg(test)]
pub(crate) fn clear_for_tests() {
    if let Ok(mut r) = ring().lock() {
        r.entries.clear();
        r.recorded = 0;
    }
}

#[cfg(test)]
pub(crate) fn test_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(|p| p.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_keeps_the_newest_events_and_counts_the_rest() {
        let _g = test_lock();
        clear_for_tests();
        for i in 0..(CAPACITY as i64 + 10) {
            record("test", "tick", &[("i", i)]);
        }
        let (crumbs, dropped) = snapshot();
        assert_eq!(crumbs.len(), CAPACITY);
        assert_eq!(dropped, 10);
        assert_eq!(crumbs.first().unwrap().fields, vec![("i", 10)]);
        assert_eq!(
            crumbs.last().unwrap().fields,
            vec![("i", CAPACITY as i64 + 9)]
        );
        clear_for_tests();
    }

    #[test]
    fn format_shows_level_fields_and_relative_site() {
        let _g = test_lock();
        clear_for_tests();
        warn("store", "slow read", &[("ms", 412), ("ok", 1)]);
        let (crumbs, dropped) = snapshot();
        let text = format(&crumbs, dropped, 10);
        assert!(text.contains("WARN"), "{text}");
        assert!(text.contains("store"));
        assert!(text.contains("slow read  ms=412  ok=1"), "{text}");
        assert!(text.contains("(src/core/breadcrumbs.rs:"), "{text}");
        clear_for_tests();
    }

    #[test]
    fn format_limits_and_reports_hidden_events() {
        let crumbs: Vec<Crumb> = (0..5)
            .map(|i| Crumb {
                at_ms: i,
                level: Level::Info,
                category: "c",
                event: "e",
                fields: vec![("i", i as i64)],
                site: None,
            })
            .collect();
        let text = format(&crumbs, 7, 2);
        assert!(
            text.starts_with("  (10 earlier events not shown)"),
            "{text}"
        );
        assert_eq!(text.lines().count(), 3);
        assert_eq!(format(&[], 0, 10), "  (no events recorded)\n");
    }

    #[test]
    fn short_file_never_returns_an_absolute_build_path() {
        assert_eq!(
            short_file("/home/builder/memos/apps/desktop-gpui/src/ui/app.rs"),
            "src/ui/app.rs"
        );
        assert_eq!(
            short_file("C:\\Users\\b\\memos\\src\\core\\db.rs"),
            "src\\core\\db.rs"
        );
        assert_eq!(short_file("/rustc/abc/library/std/lib.rs"), "lib.rs");
    }
}
