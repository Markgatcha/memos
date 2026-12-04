//! Small read-only SQLite connection pool that stays warm across WAL writes.
//!
//! Opening a `ReadOnlyStore` re-introspects every table (`PRAGMA table_info`)
//! and starts with a cold statement cache and page cache. In SQLite WAL mode,
//! an already-open read-only connection immediately sees new commits without
//! reopening; it only needs to reopen when the database path changes, the
//! schema cookie (`PRAGMA schema_version`) changes, or the main file is
//! replaced/restored.
//!
//! Pooling up to [`MAX_POOL_SIZE`] read-only connections and releasing the
//! mutex while queries run prevents slow background work (overview/health,
//! graph layout) from head-of-line blocking interactive search or detail clicks.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use crate::core::db::{DbError, ReadOnlyStore};

const MAX_POOL_SIZE: usize = 3;

type FileStamp = (u64, Option<SystemTime>);

struct PooledStore {
    store: ReadOnlyStore,
    schema_version: i64,
}

#[derive(Default)]
struct PoolState {
    path: Option<PathBuf>,
    generation: u64,
    idle: Vec<PooledStore>,
    #[cfg(test)]
    opens: usize,
}

/// Cloneable handle sharing a small pool of read-only SQLite connections.
#[derive(Clone, Default)]
pub struct SharedStore {
    state: Arc<Mutex<PoolState>>,
}

impl SharedStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Open at least one store connection now if the pool is empty for `path`.
    ///
    /// Useful for recording the `db_open` startup phase separately from the
    /// first query.
    pub fn ensure_open(&self, path: &Path) -> Result<(), DbError> {
        let (pooled, generation) = self.checkout(path)?;
        self.checkin(path, generation, pooled);
        Ok(())
    }

    /// Run `f` against a pooled read-only connection without holding the pool
    /// mutex during query execution.
    pub fn with_store<T>(
        &self,
        path: &Path,
        f: impl FnOnce(&ReadOnlyStore) -> Result<T, DbError>,
    ) -> Result<T, DbError> {
        let (mut pooled, generation) = self.checkout(path)?;
        // Check if DDL changed the schema or the connection became stale
        // (e.g. database file replaced out from under us).
        match pooled.store.schema_version() {
            Ok(ver) if ver == pooled.schema_version => {}
            _ => {
                pooled = self.open_fresh(path)?;
            }
        }
        let result = f(&pooled.store);
        // If the query hit a database error (e.g. file replaced/restored),
        // drop this connection instead of returning a possibly stale handle.
        if result.is_ok() {
            self.checkin(path, generation, pooled);
        }
        result
    }

    /// Drop all cached connections (used after the configured database changes
    /// or after an in-place restore/replace).
    pub fn invalidate(&self) {
        let mut state = self.lock();
        state.idle.clear();
        state.path = None;
        state.generation = state.generation.wrapping_add(1);
    }

    /// Release unused SQLite page-cache memory on all currently idle pooled
    /// connections (called when the window moves to the background).
    pub fn shrink_memory(&self) {
        let mut state = self.lock();
        for entry in &mut state.idle {
            entry.store.shrink_memory();
        }
    }

    fn checkout(&self, path: &Path) -> Result<(PooledStore, u64), DbError> {
        let generation = {
            let mut state = self.lock();
            if state.path.as_deref() != Some(path) {
                state.idle.clear();
                state.path = Some(path.to_path_buf());
                state.generation = state.generation.wrapping_add(1);
            }
            if let Some(entry) = state.idle.pop() {
                return Ok((entry, state.generation));
            }
            state.generation
        };
        let pooled = self.open_fresh(path)?;
        Ok((pooled, generation))
    }

    fn open_fresh(&self, path: &Path) -> Result<PooledStore, DbError> {
        let store = ReadOnlyStore::open(path)?;
        let schema_version = store.schema_version().unwrap_or(0);
        #[cfg(test)]
        {
            self.lock().opens += 1;
        }
        Ok(PooledStore {
            store,
            schema_version,
        })
    }

    fn checkin(&self, path: &Path, generation: u64, pooled: PooledStore) {
        let mut state = self.lock();
        if state.generation != generation || state.path.as_deref() != Some(path) {
            return;
        }
        if state.idle.len() < MAX_POOL_SIZE {
            state.idle.push(pooled);
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, PoolState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    #[cfg(test)]
    pub fn open_count(&self) -> usize {
        self.lock().opens
    }
}

/// Length and mtime of the main file plus its WAL, matching the change
/// detection the app already uses for live reloads.
pub fn file_stamp(db_path: &Path) -> Option<FileStamp> {
    let main_meta = std::fs::metadata(db_path).ok()?;
    let wal_path = PathBuf::from(format!("{}-wal", db_path.display()));
    let (wal_len, wal_mod) = std::fs::metadata(&wal_path)
        .ok()
        .map(|m| (m.len(), m.modified().ok()))
        .unwrap_or((0, None));
    let combined_len = main_meta.len().saturating_add(wal_len);
    let latest_mod = match (main_meta.modified().ok(), wal_mod) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };
    Some((combined_len, latest_mod))
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn reuses_connection_across_wal_writes_and_reopens_on_schema_change() {
        let dir = std::env::temp_dir().join(format!("memos-cache-{}", Uuid::new_v4()));
        let path = dir.join("memos.db");
        crate::core::store_init::create_store(&path).expect("create store");

        let shared = SharedStore::new();
        for _ in 0..5 {
            let count = shared
                .with_store(&path, |store| store.load_overview())
                .expect("overview")
                .node_count;
            assert_eq!(count, 0);
        }
        assert_eq!(
            shared.open_count(),
            1,
            "repeated reads must reuse the connection"
        );

        // Ordinary WAL write: existing read-only connection sees it immediately
        // without reopening or discarding its 16 MB page cache.
        {
            let writer = rusqlite::Connection::open(&path).expect("open for write");
            let now = 1_700_000_000_000_i64;
            writer
                .execute(
                    "INSERT INTO nodes (id, content, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
                    rusqlite::params!["cache-test-1", "written outside the app", now],
                )
                .expect("external write");
        }

        let count = shared
            .with_store(&path, |store| store.load_overview())
            .expect("overview after write")
            .node_count;
        assert_eq!(count, 1);
        assert_eq!(
            shared.open_count(),
            1,
            "WAL write must not reopen or flush the connection cache"
        );

        // Schema change (DDL): schema_version bumps, triggering a clean reopen.
        {
            let writer = rusqlite::Connection::open(&path).expect("open for ddl");
            writer
                .execute(
                    "CREATE TABLE IF NOT EXISTS _cache_ddl_probe (id INTEGER)",
                    [],
                )
                .expect("ddl");
        }
        let count = shared
            .with_store(&path, |store| store.load_overview())
            .expect("overview after ddl")
            .node_count;
        assert_eq!(count, 1);
        assert_eq!(
            shared.open_count(),
            2,
            "DDL schema_version change must reopen once"
        );

        shared.shrink_memory();
        drop(shared);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_reads_do_not_block_each_other() {
        let dir = std::env::temp_dir().join(format!("memos-pool-{}", Uuid::new_v4()));
        let path = dir.join("memos.db");
        crate::core::store_init::create_store(&path).expect("create store");

        let shared = SharedStore::new();
        let barrier = Arc::new(std::sync::Barrier::new(2));

        let s1 = shared.clone();
        let p1 = path.clone();
        let b1 = barrier.clone();
        let t1 = std::thread::spawn(move || {
            s1.with_store(&p1, |store| {
                b1.wait();
                store.load_overview()
            })
            .expect("thread 1")
            .node_count
        });

        let s2 = shared.clone();
        let p2 = path.clone();
        let b2 = barrier.clone();
        let t2 = std::thread::spawn(move || {
            s2.with_store(&p2, |store| {
                b2.wait();
                store.load_overview()
            })
            .expect("thread 2")
            .node_count
        });

        // If the pool mutex were held across the closure, both threads would
        // deadlock at the barrier.
        assert_eq!(t1.join().expect("t1"), 0);
        assert_eq!(t2.join().expect("t2"), 0);
        assert_eq!(shared.open_count(), 2);

        drop(shared);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
