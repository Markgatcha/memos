//! Detect sessions that ended without a clean quit.
//!
//! The panic hook only sees Rust panics. A process that is killed, runs out of
//! memory, aborts inside a GPU driver or loses power leaves no crash report,
//! which makes "it just disappeared" reports impossible to triage.
//!
//! Each running app holds `session-<pid>.lock` in the log directory with an
//! exclusive OS file lock. A clean quit removes it. On the next start, any
//! marker whose lock can be taken belongs to a process that is gone, so that
//! session ended uncleanly; a marker that is still locked belongs to another
//! window that is running right now and is left alone. The OS drops the lock
//! when a process dies however it dies, so no pid-liveness probing is needed
//! on any platform.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const PREFIX: &str = "session-";
const SUFFIX: &str = ".lock";

/// How a previous session ended, as far as the files can tell.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PreviousEnd {
    /// A panic: the crash report written for that process is attached.
    Crashed { report: PathBuf },
    /// No report: killed, out of memory, native abort, power loss.
    Vanished,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PreviousSession {
    pub pid: u32,
    pub started_unix_ms: i64,
    pub version: String,
    pub end: PreviousEnd,
}

impl PreviousSession {
    /// One line for the log and diagnostics. No paths beyond a file name.
    pub fn describe(&self) -> String {
        match &self.end {
            PreviousEnd::Crashed { report } => format!(
                "previous session (v{}, pid {}) crashed; report {}",
                self.version,
                self.pid,
                report
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default()
            ),
            PreviousEnd::Vanished => format!(
                "previous session (v{}, pid {}) ended without quitting and left no crash report (killed, out of memory, native abort or power loss)",
                self.version, self.pid
            ),
        }
    }
}

/// The live marker for this process. Dropping it without [`end`] leaves the
/// file behind on purpose: that is exactly what a crash looks like.
pub struct SessionMarker {
    path: PathBuf,
    file: Option<File>,
}

pub fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Crash report file name for a process; the pid suffix ties a report to the
/// session marker it belongs to.
pub fn crash_report_name(unix_ms: i64, pid: u32) -> String {
    format!("crash-{unix_ms}-{pid}.txt")
}

fn parse_marker(body: &str) -> (Option<u32>, Option<i64>, String) {
    let mut pid = None;
    let mut started = None;
    let mut version = String::from("unknown");
    for line in body.lines() {
        if let Some((k, v)) = line.split_once('=') {
            match k.trim() {
                "pid" => pid = v.trim().parse().ok(),
                "started_unix_ms" => started = v.trim().parse().ok(),
                "version" => version = v.trim().chars().take(32).collect(),
                _ => {}
            }
        }
    }
    (pid, started, version)
}

/// Newest crash report written by `pid` at or after `since_ms`.
fn find_crash_report(dir: &Path, pid: u32, since_ms: i64) -> Option<PathBuf> {
    let suffix = format!("-{pid}.txt");
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let ts: i64 = name
                .strip_prefix("crash-")?
                .strip_suffix(&suffix)?
                .parse()
                .ok()?;
            (ts >= since_ms).then(|| (ts, e.path()))
        })
        .max_by_key(|(ts, _)| *ts)
        .map(|(_, p)| p)
}

impl SessionMarker {
    /// Collect sessions that ended uncleanly, then claim a marker for this
    /// process. Never fails the launch: I/O problems just mean no marker.
    pub fn begin(dir: &Path, version: &str) -> (Option<Self>, Vec<PreviousSession>) {
        let pid = std::process::id();
        let mut previous = Vec::new();
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.starts_with(PREFIX) || !name.ends_with(SUFFIX) {
                    continue;
                }
                let path = entry.path();
                let Ok(mut file) = OpenOptions::new().read(true).write(true).open(&path) else {
                    continue;
                };
                // Still locked: another window of the app is running now.
                if file.try_lock().is_err() {
                    continue;
                }
                let mut body = String::new();
                let _ = file.read_to_string(&mut body);
                let (old_pid, started, old_version) = parse_marker(&body);
                if let (Some(old_pid), Some(started)) = (old_pid, started)
                    && old_pid != pid
                {
                    let end = match find_crash_report(dir, old_pid, started) {
                        Some(report) => PreviousEnd::Crashed { report },
                        None => PreviousEnd::Vanished,
                    };
                    previous.push(PreviousSession {
                        pid: old_pid,
                        started_unix_ms: started,
                        version: old_version,
                        end,
                    });
                }
                let _ = file.unlock();
                drop(file);
                let _ = fs::remove_file(&path);
            }
        }
        previous.sort_by_key(|p| p.started_unix_ms);

        let marker = (|| -> std::io::Result<SessionMarker> {
            fs::create_dir_all(dir)?;
            let path = dir.join(format!("{PREFIX}{pid}{SUFFIX}"));
            let mut file = OpenOptions::new()
                .create(true)
                .truncate(true)
                .write(true)
                .read(true)
                .open(&path)?;
            file.try_lock().map_err(std::io::Error::other)?;
            write!(
                file,
                "pid={pid}\nstarted_unix_ms={}\nversion={version}\n",
                now_unix_ms()
            )?;
            file.flush()?;
            Ok(SessionMarker {
                path,
                file: Some(file),
            })
        })()
        .ok();
        (marker, previous)
    }

    /// Clean quit: release and delete the marker.
    pub fn end(mut self) {
        if let Some(file) = self.file.take() {
            let _ = file.unlock();
            drop(file);
        }
        let _ = fs::remove_file(&self.path);
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("memos-session-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn stale_marker(dir: &Path, pid: u32, started: i64) {
        fs::write(
            dir.join(format!("session-{pid}.lock")),
            format!("pid={pid}\nstarted_unix_ms={started}\nversion=0.0.9\n"),
        )
        .unwrap();
    }

    #[test]
    fn stale_marker_without_report_is_reported_as_vanished_and_removed() {
        let dir = tmp();
        stale_marker(&dir, 999_991, 1_000);
        let (marker, prev) = SessionMarker::begin(&dir, "0.1.0");
        assert_eq!(prev.len(), 1);
        assert_eq!(prev[0].pid, 999_991);
        assert_eq!(prev[0].version, "0.0.9");
        assert_eq!(prev[0].end, PreviousEnd::Vanished);
        assert!(prev[0].describe().contains("no crash report"));
        assert!(!dir.join("session-999991.lock").exists());
        let marker = marker.expect("own marker");
        assert!(marker.path().exists());
        marker.end();
        assert!(
            fs::read_dir(&dir).unwrap().next().is_none(),
            "clean quit leaves nothing"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stale_marker_with_its_crash_report_is_reported_as_crashed() {
        let dir = tmp();
        stale_marker(&dir, 999_992, 5_000);
        // An older report from the same pid must not be attributed to it.
        fs::write(dir.join(crash_report_name(4_000, 999_992)), "old").unwrap();
        fs::write(dir.join(crash_report_name(6_000, 999_992)), "new").unwrap();
        fs::write(dir.join(crash_report_name(7_000, 1)), "other pid").unwrap();
        let (marker, prev) = SessionMarker::begin(&dir, "0.1.0");
        assert_eq!(
            prev[0].end,
            PreviousEnd::Crashed {
                report: dir.join(crash_report_name(6_000, 999_992))
            }
        );
        assert!(prev[0].describe().contains("crash-6000-999992.txt"));
        marker.unwrap().end();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_marker_held_by_a_running_instance_is_left_alone() {
        let dir = tmp();
        // Simulate another live window: a different handle holding the lock.
        let path = dir.join("session-999993.lock");
        fs::write(&path, "pid=999993\nstarted_unix_ms=1\nversion=x\n").unwrap();
        let held = OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)
            .unwrap();
        held.try_lock().unwrap();
        let (marker, prev) = SessionMarker::begin(&dir, "0.1.0");
        assert!(prev.is_empty());
        assert!(path.exists());
        drop(held);
        marker.unwrap().end();
        let _ = fs::remove_dir_all(&dir);
    }
}
