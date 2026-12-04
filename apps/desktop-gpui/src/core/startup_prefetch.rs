//! Starts the list's first page query while the GUI is still initializing.
//!
//! GPUI's platform init (OLE, DirectWrite, DirectX, the first window) takes
//! 130-450 ms before the app's first background task can run, and none of the
//! store's first I/O depends on it. `main` starts a [`StartupPrefetch`] right
//! after telemetry init; the app adopts its [`SharedStore`] (so the connection
//! is opened once) and takes its result instead of repeating the work. A
//! mismatched path, an onboarding launch or an error simply fall back to the
//! normal load.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

use crate::core::db::{DbError, LIST_PAGE_SIZE, ListPageResult, ReadOnlyStore};
use crate::core::model::{DbOverview, QueryFilter};
use crate::core::store_cache::SharedStore;

/// Totals plus the first page for one filter: the list's fast startup phase.
pub struct FastSnapshot {
    pub overview: DbOverview,
    pub page: ListPageResult,
    pub total_matching: usize,
    /// When the page query started (for the `first_list_page` startup span).
    pub list_start: Instant,
}

/// Load node totals, contradiction ids and the first list page for `filter`.
pub fn load_fast_snapshot(
    store: &ReadOnlyStore,
    db_path: &Path,
    filter: &QueryFilter,
) -> Result<FastSnapshot, DbError> {
    let (node_count, contradiction_ids) = store.load_list_fast_meta()?;
    let overview = DbOverview::fast(db_path.to_path_buf(), node_count, contradiction_ids);
    let list_start = Instant::now();
    let page = store.query_nodes_page(
        filter,
        &overview.contradiction_node_ids,
        None,
        LIST_PAGE_SIZE,
    )?;
    let total_matching = if !page.has_more {
        page.items.len()
    } else if filter.is_empty() {
        node_count
    } else {
        store.count_matching_nodes(filter)?.max(page.items.len())
    };
    Ok(FastSnapshot {
        overview,
        page,
        total_matching,
        list_start,
    })
}

enum State {
    Pending,
    Ready(Box<Result<FastSnapshot, DbError>>),
    Taken,
}

/// A fast snapshot being computed on its own thread.
pub struct StartupPrefetch {
    db_path: PathBuf,
    filter: QueryFilter,
    store: SharedStore,
    state: Mutex<State>,
    ready: Condvar,
}

static PENDING: Mutex<Option<Arc<StartupPrefetch>>> = Mutex::new(None);

impl StartupPrefetch {
    /// Spawn the prefetch thread and park its handle for [`Self::take`].
    ///
    /// `on_open` receives the start and end of the store open so the caller
    /// can record it as a startup phase.
    pub fn start(
        db_path: PathBuf,
        filter: QueryFilter,
        on_open: impl FnOnce(Instant, Instant) + Send + 'static,
    ) {
        let prefetch = Arc::new(Self {
            db_path,
            filter,
            store: SharedStore::new(),
            state: Mutex::new(State::Pending),
            ready: Condvar::new(),
        });
        let worker = prefetch.clone();
        let spawned = std::thread::Builder::new()
            .name("startup-prefetch".into())
            .spawn(move || {
                let open_start = Instant::now();
                let result = worker.store.ensure_open(&worker.db_path).and_then(|()| {
                    on_open(open_start, Instant::now());
                    worker.store.with_store(&worker.db_path, |store| {
                        load_fast_snapshot(store, &worker.db_path, &worker.filter)
                    })
                });
                *lock(&worker.state) = State::Ready(Box::new(result));
                worker.ready.notify_all();
            });
        if spawned.is_ok() {
            *lock(&PENDING) = Some(prefetch);
        }
    }

    /// Hand the parked prefetch to its consumer if it was started for `db_path`.
    pub fn take(db_path: &Path) -> Option<Arc<Self>> {
        let prefetch = lock(&PENDING).take()?;
        (prefetch.db_path == db_path).then_some(prefetch)
    }

    /// The filter the first page was queried with.
    pub fn filter(&self) -> &QueryFilter {
        &self.filter
    }

    /// The store the prefetch opened; adopting it avoids a second open.
    pub fn store(&self) -> SharedStore {
        self.store.clone()
    }

    /// The result if it is already in, without waiting.
    pub fn try_take_result(&self) -> Option<Result<FastSnapshot, DbError>> {
        let mut state = lock(&self.state);
        match std::mem::replace(&mut *state, State::Taken) {
            State::Ready(result) => Some(*result),
            other => {
                *state = other;
                None
            }
        }
    }

    /// Wait for the result. `None` if it was already taken.
    pub fn wait_result(&self) -> Option<Result<FastSnapshot, DbError>> {
        let mut state = lock(&self.state);
        while matches!(*state, State::Pending) {
            state = self
                .ready
                .wait(state)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
        match std::mem::replace(&mut *state, State::Taken) {
            State::Ready(result) => Some(*result),
            _ => None,
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    // `start` parks one global handle; keep these tests from interleaving.
    static SERIAL: Mutex<()> = Mutex::new(());

    fn temp_store_path(label: &str) -> PathBuf {
        std::env::temp_dir()
            .join(format!("memos-prefetch-{label}-{}", uuid::Uuid::new_v4()))
            .join("memos.db")
    }

    #[test]
    fn prefetched_page_and_store_are_handed_over() {
        let _serial = lock(&SERIAL);
        let path = temp_store_path("ok");
        crate::core::store_init::create_store(&path).expect("create store");

        // A prefetch for a different path is never handed out.
        StartupPrefetch::start(path.clone(), QueryFilter::default(), |_, _| {});
        assert!(StartupPrefetch::take(&path.with_file_name("other.db")).is_none());

        StartupPrefetch::start(path.clone(), QueryFilter::default(), |_, _| {});
        let prefetch = StartupPrefetch::take(&path).expect("parked for this path");
        assert!(StartupPrefetch::take(&path).is_none(), "taken only once");
        let snap = prefetch
            .wait_result()
            .expect("result present")
            .expect("fast snapshot");
        assert_eq!(snap.overview.node_count, 0);
        assert_eq!(snap.total_matching, 0);
        assert!(snap.page.items.is_empty());
        assert!(prefetch.wait_result().is_none(), "result taken only once");

        // The adopted store reuses the prefetch's connection.
        let store = prefetch.store();
        store
            .with_store(&path, |s| s.load_overview())
            .expect("overview on adopted store");
        assert_eq!(store.open_count(), 1);
        let _ = std::fs::remove_dir_all(path.parent().expect("temp dir"));
    }

    #[test]
    fn missing_store_reports_not_found() {
        let _serial = lock(&SERIAL);
        let path = temp_store_path("missing");
        StartupPrefetch::start(path.clone(), QueryFilter::default(), |_, _| {
            panic!("store must not open");
        });
        let prefetch = StartupPrefetch::take(&path).expect("parked for this path");
        assert!(matches!(
            prefetch.wait_result(),
            Some(Err(DbError::NotFound))
        ));
        assert!(prefetch.try_take_result().is_none());
    }
}
