//! Window-local latency samples. No query strings, identifiers, paths, log
//! messages or row counts enter this model, including on failed operations.
use std::collections::VecDeque;
use std::time::Duration;

use crate::core::db::DbError;

pub(super) const HISTORY: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Operation {
    Search,
    Page,
    Inspect,
    Graph,
}

impl Operation {
    pub const ALL: [Self; 4] = [Self::Search, Self::Page, Self::Inspect, Self::Graph];

    pub fn label(self) -> &'static str {
        match self {
            Self::Search => "Search & filters",
            Self::Page => "Next page",
            Self::Inspect => "Inspector",
            Self::Graph => "Graph data",
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Sample {
    pub ms: f64,
    pub failure: Option<&'static str>,
}

#[derive(Default)]
pub(super) struct Performance {
    history: [VecDeque<Sample>; Operation::ALL.len()],
}

impl Performance {
    pub fn record<T>(&mut self, op: Operation, elapsed: Duration, result: &Result<T, DbError>) {
        let history = &mut self.history[op as usize];
        if history.len() == HISTORY {
            history.pop_front();
        }
        let failure = result.as_ref().err().map(|err| match err {
            DbError::NotFound => "Store not found",
            DbError::MissingNodesTable => "Missing nodes table",
            DbError::OpenFailed { .. } => "Open failed",
            DbError::QueryFailed { .. } => "Query failed",
        });
        history.push_back(Sample {
            ms: elapsed.as_secs_f64() * 1000.0,
            failure,
        });
    }

    pub fn samples(&self, op: Operation) -> &VecDeque<Sample> {
        &self.history[op as usize]
    }

    pub fn is_empty(&self) -> bool {
        self.history.iter().all(VecDeque::is_empty)
    }

    /// A failed read must not make typical latency look better or worse.
    pub fn median(&self, op: Operation) -> Option<f64> {
        let mut values: Vec<_> = self
            .samples(op)
            .iter()
            .filter(|s| s.failure.is_none())
            .map(|s| s.ms)
            .collect();
        if values.is_empty() {
            return None;
        }
        values.sort_unstable_by(f64::total_cmp);
        Some((values[(values.len() - 1) / 2] + values[values.len() / 2]) / 2.0)
    }

    pub fn peak_ms(&self) -> f64 {
        self.history
            .iter()
            .flatten()
            .map(|s| s.ms)
            .fold(0.0, f64::max)
    }

    pub fn report(&self, frame: Option<f64>, page: Option<f64>, search: Option<bool>) -> String {
        use std::fmt::Write;
        let mut out = format!(
            "memos.desktop-performance.v1\nMemOS {} | {} {} | SQLite {}\nFirst frame: {}\nFirst list ready: {}\nSearch: {}\n",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            rusqlite::version(),
            duration_label(frame),
            duration_label(page),
            search_label(search)
        );
        for op in Operation::ALL {
            let samples = self.samples(op);
            let failures = samples.iter().filter(|s| s.failure.is_some()).count();
            let last = samples.back();
            let _ = writeln!(
                out,
                "{}: runs={}, failures={}, last={}, median={}{}",
                op.label(),
                samples.len(),
                failures,
                duration_label(last.map(|s| s.ms)),
                duration_label(self.median(op)),
                last.and_then(|s| s.failure)
                    .map_or(String::new(), |e| format!(", error={e}"))
            );
        }
        out
    }
}

pub(super) fn search_label(has_fts: Option<bool>) -> &'static str {
    match has_fts {
        Some(true) => "FTS5",
        Some(false) => "Substring",
        None => "Unknown",
    }
}

pub(super) fn duration_label(ms: Option<f64>) -> String {
    match ms {
        None => "—".into(),
        Some(value) if value < 0.1 => "<0.1 ms".into(),
        Some(value) if value < 100.0 => format!("{value:.1} ms"),
        Some(value) => format!("{value:.0} ms"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn independent_bounded_history_and_even_median() {
        let mut perf = Performance::default();
        assert!(perf.is_empty());
        for t in 0..=HISTORY {
            perf.record(Operation::Page, Duration::from_millis(t as u64), &Ok(()));
        }
        assert_eq!(perf.samples(Operation::Page).len(), HISTORY);
        assert_eq!(perf.samples(Operation::Page).front().unwrap().ms, 1.0);
        assert_eq!(perf.median(Operation::Page), Some(12.5));
        assert_eq!(perf.median(Operation::Graph), None);
        assert_eq!(perf.peak_ms(), 24.0);
    }

    #[test]
    fn failed_reads_use_fixed_categories_and_do_not_affect_medians() {
        let mut perf = Performance::default();
        let err = DbError::QueryFailed {
            code: "private-db-path-and-query".into(),
        };
        perf.record(
            Operation::Search,
            Duration::from_millis(2),
            &Ok("secret memory"),
        );
        perf.record::<()>(Operation::Search, Duration::from_millis(81), &Err(err));
        let report = perf.report(Some(4.2), None, Some(false));
        assert!(
            report.contains("runs=2, failures=1, last=81.0 ms, median=2.0 ms, error=Query failed")
        );
        assert!(report.contains("Search: Substring"));
        assert!(!report.contains("private"));
        assert!(!report.contains("secret"));
        assert_eq!(duration_label(Some(0.03)), "<0.1 ms");
        assert_eq!(duration_label(None), "—");
    }
}
