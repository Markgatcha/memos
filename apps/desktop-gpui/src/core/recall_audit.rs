//! Read-only evidence about revisions. No memory text in lineage queries.

use std::collections::{HashMap, HashSet};

use rusqlite::{OptionalExtension, types::Value};
use serde::Serialize;

use super::db::{DbError, ReadOnlyStore, build_fts_terms, search_tokens};
use super::model::{format_timestamp_ms, normalize_timestamp_ms};
use super::recall_lab::{RecallQueryOptions, RecallSimulation};

fn db_error(e: rusqlite::Error) -> DbError {
    DbError::from_sqlite(&e, false)
}

pub(super) fn meets_coverage(body: &str, terms: &[String], minimum: u8) -> bool {
    let unique: HashSet<_> = terms.iter().map(|t| t.to_lowercase()).collect();
    if unique.is_empty() {
        return false;
    }
    let mut matched = HashSet::new();
    for word in body.split(|c: char| !c.is_alphanumeric()) {
        if let Some(term) = unique.get(&word.to_lowercase()) {
            matched.insert(term);
        }
    }
    matched.len() * 100 >= unique.len() * usize::from(minimum)
}

#[derive(Clone, Debug, Serialize)]
pub struct RecallDecision {
    pub id: String,
    pub reason: &'static str,
    pub detail: String,
    pub replacement: Option<String>,
    pub prompt_slot: Option<usize>,
    pub rank: Option<usize>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Timeline {
    pub revisions: Vec<Revision>,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Revision {
    pub id: String,
    pub namespace: String,
    pub recorded_ms: Option<i64>,
    pub valid_from_ms: Option<i64>,
    pub valid_to_ms: Option<i64>,
    pub expires_ms: Option<i64>,
    pub held: bool,
}

impl Revision {
    pub fn dates(&self) -> String {
        let date = |time: Option<i64>, fallback: &str| {
            time.map(format_timestamp_ms)
                .unwrap_or_else(|| fallback.to_owned())
        };
        format!(
            "Recorded {}   |   Valid {} to {}   |   Expires {}",
            date(self.recorded_ms, "unknown"),
            date(self.valid_from_ms, "any time"),
            date(self.valid_to_ms, "open"),
            date(self.expires_ms, "never")
        )
    }

    pub fn status(&self, at: i64) -> &'static str {
        self.unavailable(at).unwrap_or("active")
    }

    fn unavailable(&self, at: i64) -> Option<&'static str> {
        if self.held {
            Some("quarantined")
        } else if self.recorded_ms.is_some_and(|t| t > at) {
            Some("not_recorded")
        } else if self.valid_from_ms.is_some_and(|t| t > at) {
            Some("not_yet_valid")
        } else if self.expires_ms.is_some_and(|t| t <= at) {
            Some("expired")
        } else if self.valid_to_ms.is_some_and(|t| t <= at) {
            Some("superseded")
        } else {
            None
        }
    }
}

impl ReadOnlyStore {
    pub fn timeline(&self, id: &str, scope: Option<&str>, at: i64) -> Result<Timeline, DbError> {
        let mut out = Timeline {
            revisions: Vec::new(),
            truncated: false,
        };
        let Some(anchor) = self.revision(id)? else {
            return Ok(out);
        };
        if anchor.held
            || scope.is_some_and(|s| s != anchor.namespace)
            || anchor.recorded_ms.is_some_and(|t| t > at)
        {
            return Ok(out);
        }
        let mut seen = HashSet::from([id.to_owned()]);
        out.revisions.push(anchor);
        for forward in [false, true] {
            let mut cursor = id.to_owned();
            loop {
                let links = self.revision_links(&cursor, forward, at)?;
                if links.is_empty() {
                    break;
                }
                let [next] = links.as_slice() else {
                    out.truncated = true;
                    break;
                };
                if seen.len() >= 32 || !seen.insert(next.clone()) {
                    out.truncated = true;
                    break;
                }
                let Some(row) = self.revision(next)? else {
                    out.truncated = true;
                    break;
                };
                if row.held
                    || row.namespace != out.revisions[0].namespace
                    || row.recorded_ms.is_some_and(|t| t > at)
                {
                    out.truncated = true;
                    break;
                }
                cursor = next.clone();
                out.revisions.push(row);
            }
            if !forward {
                out.revisions.reverse();
            }
        }
        Ok(out)
    }

    pub fn explain_recall(
        &self,
        id: &str,
        opts: &RecallQueryOptions,
        sim: &RecallSimulation,
    ) -> Result<RecallDecision, DbError> {
        let at = sim.as_of_ms.unwrap_or(sim.reference_now_ms);
        let hit = sim.hits.iter().find(|h| h.id == id);
        let mut decision = RecallDecision {
            id: id.to_string(),
            reason: "not_found",
            detail: "No memory has this full ID.".into(),
            replacement: None,
            prompt_slot: hit.and_then(|h| h.prompt_slot),
            rank: hit.map(|h| h.relevance_rank),
        };
        let Some(node) = self.revision(id)? else {
            return Ok(decision);
        };
        let (reason, detail) = if opts
            .namespace
            .as_deref()
            .is_some_and(|ns| ns != node.namespace)
        {
            (
                "outside_namespace",
                "Outside the selected namespace.".into(),
            )
        } else if let Some(reason) = node.unavailable(at) {
            let detail = match reason {
                "quarantined" => "Held for review. No content was returned.".into(),
                "not_recorded" => "Recorded after the selected time.".into(),
                "not_yet_valid" => "Validity starts after the selected time.".into(),
                "expired" => "The time-to-live deadline has passed.".into(),
                _ => {
                    decision.replacement = self.live_successor(id, at, opts)?;
                    match &decision.replacement {
                        Some(next) => {
                            format!("Replaced by {next}. The earlier wording is not served.")
                        }
                        None => {
                            "Validity ended. No unambiguous live replacement is available.".into()
                        }
                    }
                }
            };
            (reason, detail)
        } else if opts.excluded_ids.iter().any(|excluded| excluded == id) {
            ("muted", "Excluded for this simulation only.".into())
        } else if sim.withheld.contains(id) {
            (
                "weak_evidence",
                format!(
                    "Fewer than {}% of query terms matched. No text was served.",
                    sim.min_coverage
                ),
            )
        } else if sim.cut_ids.contains(id) {
            (
                "over_budget",
                format!(
                    "The whole memory did not fit in the {} token budget.",
                    sim.budget_tokens
                ),
            )
        } else if let Some(slot) = decision.prompt_slot {
            let source = hit
                .and_then(|h| h.corrected_from.as_ref())
                .map(|from| format!(" via correction of {from}"))
                .unwrap_or_default();
            (
                "included",
                format!("Included in prompt slot {slot}{source}."),
            )
        } else if self.matches_recall_query(id, &opts.query)? {
            (
                "candidate_limit",
                "Matched, but fell outside the ranked candidate window.".into(),
            )
        } else {
            (
                "no_match",
                "No indexed query term matched this note.".into(),
            )
        };
        decision.reason = reason;
        decision.detail = detail;
        Ok(decision)
    }

    fn matches_recall_query(&self, id: &str, query: &str) -> Result<bool, DbError> {
        if query.trim().is_empty() {
            return Ok(true);
        }
        let terms = search_tokens(query);
        if terms.is_empty() {
            return Ok(false);
        }
        if self.schema().has_table("nodes_fts") {
            return self
                .conn()
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM nodes_fts
                WHERE rowid=(SELECT rowid FROM nodes WHERE id=?) AND nodes_fts MATCH ?)",
                    (id, build_fts_terms(query).join(" OR ")),
                    |r| r.get(0),
                )
                .map_err(db_error);
        }
        let text: String = self
            .conn()
            .query_row("SELECT lower(content) FROM nodes WHERE id=?", [id], |r| {
                r.get(0)
            })
            .map_err(db_error)?;
        Ok(terms.iter().any(|term| text.contains(term)))
    }

    fn revision(&self, id: &str) -> Result<Option<Revision>, DbError> {
        let col = |name: &str, default: &str| {
            if self.schema().has_col("nodes", name) {
                name.to_owned()
            } else {
                default.to_owned()
            }
        };
        let sql = format!(
            "SELECT {},{},{},{},{},{} FROM nodes WHERE id=?",
            col("namespace", "'default'"),
            col("created_at", "NULL"),
            col("valid_from", "NULL"),
            col("valid_to", "NULL"),
            col("expires_at", "NULL"),
            col("quarantined", "0")
        );
        self.conn()
            .prepare_cached(&sql)
            .map_err(db_error)?
            .query_row([id], |row| {
                let time = |i: usize| {
                    row.get::<_, Option<i64>>(i)
                        .map(|v| v.filter(|n| *n > 0).map(normalize_timestamp_ms))
                };
                Ok(Revision {
                    id: id.into(),
                    namespace: row
                        .get::<_, Option<String>>(0)?
                        .unwrap_or_else(|| "default".into()),
                    recorded_ms: time(1)?,
                    valid_from_ms: time(2)?,
                    valid_to_ms: time(3)?,
                    expires_ms: time(4)?,
                    held: row.get::<_, Option<i64>>(5)?.unwrap_or(0) != 0,
                })
            })
            .optional()
            .map_err(db_error)
    }

    fn has_revision_edges(&self) -> bool {
        ["source_id", "target_id", "relation", "metadata"]
            .iter()
            .all(|col| self.schema().has_col("edges", col))
    }

    fn revision_links(&self, id: &str, forward: bool, at: i64) -> Result<Vec<String>, DbError> {
        if !self.has_revision_edges() {
            return Ok(Vec::new());
        }
        let (from, to) = if forward {
            ("source_id", "target_id")
        } else {
            ("target_id", "source_id")
        };
        // Superseding a middle revision closes its prior incoming edge.
        // Retain that edge for history; the node windows decide eligibility.
        let start = if self.schema().has_col("edges", "valid_from") {
            "valid_from"
        } else {
            "NULL"
        };
        let sql = format!("SELECT DISTINCT {to} FROM edges WHERE {from}=?1
            AND relation='temporal_precedes'
            AND CASE WHEN json_valid(metadata) THEN
                json_type(metadata,'$.superseded')='true'
                AND COALESCE(json_extract(metadata,'$.consolidation'),'')!='merge' ELSE 0 END
            AND ({start} IS NULL OR CASE WHEN {start}<10000000000 THEN {start}*1000 ELSE {start} END <= ?2)
            LIMIT 2");
        let mut stmt = self.conn().prepare_cached(&sql).map_err(db_error)?;
        stmt.query_map((id, at), |r| r.get(0))
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)
    }

    fn live_successor(
        &self,
        start: &str,
        at: i64,
        opts: &RecallQueryOptions,
    ) -> Result<Option<String>, DbError> {
        let Some(mut row) = self.revision(start)? else {
            return Ok(None);
        };
        if opts
            .namespace
            .as_deref()
            .is_some_and(|ns| ns != row.namespace)
        {
            return Ok(None);
        }
        let mut seen = HashSet::new();
        while seen.len() < 32 && seen.insert(row.id.clone()) && !opts.excluded_ids.contains(&row.id)
        {
            match row.unavailable(at) {
                None => return Ok((row.id != start).then_some(row.id)),
                Some("superseded") => {}
                _ => break,
            }
            let links = self.revision_links(&row.id, true, at)?;
            let [id] = links.as_slice() else { break };
            let Some(next) = self.revision(id)? else {
                break;
            };
            if next.namespace != row.namespace {
                break;
            }
            row = next;
        }
        Ok(None)
    }

    /// Match all original terms, not any one of them. Only a live endpoint
    /// may be hydrated; never substitute the old text into a prompt.
    pub(super) fn correction_targets(
        &self,
        opts: &RecallQueryOptions,
        terms: &[String],
        fts: &[String],
        at: i64,
    ) -> Result<HashMap<String, String>, DbError> {
        let mut targets = HashMap::new();
        if terms.is_empty()
            || !self.has_revision_edges()
            || !self.schema().has_col("nodes", "valid_to")
        {
            return Ok(targets);
        }
        let mut params = Vec::new();
        let (join, search) = if self.schema().has_table("nodes_fts") {
            params.push(Value::Text(fts.join(" AND ")));
            (
                "JOIN nodes_fts ON nodes_fts.rowid=n.rowid",
                "nodes_fts MATCH ?".into(),
            )
        } else {
            params.push(Value::Text(opts.query.trim().to_lowercase()));
            ("", "instr(lower(n.content), ?) > 0".to_string())
        };
        let mut sql = format!(
            "SELECT n.id,n.content FROM nodes n {join} WHERE {search}
            AND n.valid_to > 0 AND CASE WHEN n.valid_to < 10000000000
            THEN n.valid_to*1000 ELSE n.valid_to END <= ?"
        );
        params.push(Value::Integer(at));
        if let Some(ns) = &opts.namespace
            && self.schema().has_col("nodes", "namespace")
        {
            sql.push_str(" AND n.namespace=?");
            params.push(Value::Text(ns.clone()));
        }
        sql.push_str(" ORDER BY n.valid_to DESC,n.id LIMIT 32");
        let mut stmt = self.conn().prepare_cached(&sql).map_err(db_error)?;
        let ids = stmt
            .query_map(rusqlite::params_from_iter(params), |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(db_error)?;
        for id in ids {
            let (id, body) = id.map_err(db_error)?;
            if !meets_coverage(&body, terms, 100) {
                continue;
            }
            if let Some(current) = self.live_successor(&id, at, opts)? {
                targets.entry(current).or_insert(id);
            }
        }
        Ok(targets)
    }
}
