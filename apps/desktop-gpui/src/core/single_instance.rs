//! Cross-platform single-instance lock using OS advisory file locks.
//!
//! Uses `std::fs::File::try_lock` (`LockFileEx` on Windows, `flock` on
//! macOS/Linux) so stale lock files left behind by a crash are automatically
//! released by the operating system kernel.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::core::settings::AppSettings;

/// Holds the process-wide single-instance lock for the lifetime of the GUI.
pub struct InstanceGuard {
    _file: File,
    path: PathBuf,
}

impl InstanceGuard {
    /// Attempt to acquire the default MemOS Desktop instance lock.
    /// Returns `Ok(Some(guard))` when this process is the primary instance,
    /// `Ok(None)` when another instance already holds the lock, or `Err` on I/O failure.
    pub fn try_acquire_default() -> Result<Option<Self>, std::io::Error> {
        let dir = AppSettings::config_path()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(std::env::temp_dir);
        Self::try_acquire_at(dir.join("memos-desktop.lock"))
    }

    pub fn try_acquire_at(path: PathBuf) -> Result<Option<Self>, std::io::Error> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .open(&path)?;
        match file.try_lock() {
            Ok(()) => {
                let _ = file.set_len(0);
                let _ = writeln!(file, "{}", std::process::id());
                let _ = file.flush();
                Ok(Some(Self { _file: file, path }))
            }
            Err(std::fs::TryLockError::WouldBlock) => Ok(None),
            Err(std::fs::TryLockError::Error(err)) => Err(err),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn second_instance_is_blocked_until_first_drops() {
        let dir = std::env::temp_dir().join(format!("memos-lock-{}", Uuid::new_v4()));
        let lock_path = dir.join("memos-desktop.lock");

        let first = InstanceGuard::try_acquire_at(lock_path.clone())
            .expect("acquire first")
            .expect("first should succeed");
        assert_eq!(first.path(), lock_path.as_path());

        let second = InstanceGuard::try_acquire_at(lock_path.clone()).expect("try second");
        assert!(
            second.is_none(),
            "second instance must detect existing lock"
        );

        drop(first);

        let third = InstanceGuard::try_acquire_at(lock_path.clone())
            .expect("acquire after drop")
            .expect("lock must be released on drop");
        drop(third);
        let _ = fs::remove_dir_all(&dir);
    }
}
