//! Export and backup: desktop parity with `memos export` and `memos backup`.
//!
//! Neither touches the store. Exports read through a read-only connection and
//! serialize rows in the SDK's `MemoryNode` JSON shape (the same fields
//! `memos export --format json` emits), so `memos import` reads them back.
//! Markdown exports write one `<id>.md` per memory with the CLI's frontmatter.
//!
//! The backup uses SQLite's online backup API from a read-only connection. It
//! copies a consistent snapshot, including commits that another process has
//! only written to the WAL so far, into a new self-contained file, then
//! writes the same `<backup>.manifest.json` that `memos restore` reads.

use std::collections::HashMap;
use std::fs;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use rusqlite::backup::{Backup, StepResult};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};
use serde_json::{Map, Value, json};
use thiserror::Error;

#[cfg(feature = "gui")]
use crate::telemetry::{ScrubContext, scrub_text};

#[derive(Debug, Error)]
pub enum ExportError {
    #[error("no store at {0}")]
    NotFound(PathBuf),
    #[error("{0} is not a MemOS store")]
    NotAStore(PathBuf),
    #[error("the backup failed its integrity check: {0}")]
    Integrity(String),
    #[error("the store stayed busy; try again")]
    Busy,
    #[error("refusing to overwrite the open store at {0}")]
    WouldOverwriteStore(PathBuf),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

impl ExportError {
    /// Short message for the notice bar. Never includes memory text.
    pub fn ui_summary(&self) -> String {
        match self {
            ExportError::NotFound(_) => "No memory store at this path".to_string(),
            ExportError::NotAStore(_) => "That file is not a MemOS store".to_string(),
            ExportError::Integrity(_) => {
                "Backup failed its integrity check; nothing was saved".to_string()
            }
            ExportError::Busy => "The store stayed busy; try again in a moment".to_string(),
            ExportError::WouldOverwriteStore(_) => {
                "Pick a different file: that is the store itself".to_string()
            }
            ExportError::Io(err) if err.kind() == std::io::ErrorKind::PermissionDenied => {
                "Permission denied writing to that location".to_string()
            }
            ExportError::Io(_) => "Could not write to that location".to_string(),
            ExportError::Sqlite(_) | ExportError::Json(_) => "Could not read the store".to_string(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExportFormat {
    /// Self-contained, text-only snapshot of current, non-quarantined memories.
    #[cfg(feature = "gui")]
    Html,
    /// One JSON array of memories (`memos export --format json`).
    Json,
    /// A folder with one Markdown file per memory (`memos export --format markdown`).
    Markdown,
}

impl ExportFormat {
    pub fn label(self) -> &'static str {
        match self {
            ExportFormat::Json => "JSON",
            #[cfg(feature = "gui")]
            ExportFormat::Html => "HTML",
            ExportFormat::Markdown => "Markdown",
        }
    }

    /// Default file or folder name offered by the save dialog.
    pub fn suggested_name(self) -> &'static str {
        match self {
            ExportFormat::Json => "memories.json",
            #[cfg(feature = "gui")]
            ExportFormat::Html => "memories.html",
            ExportFormat::Markdown => "memos-export",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExportReport {
    pub format: ExportFormat,
    pub count: usize,
    pub path: PathBuf,
}

impl ExportReport {
    pub fn summary(&self) -> String {
        let noun = if self.count == 1 {
            "memory"
        } else {
            "memories"
        };
        format!("Exported {} {noun} as {}", self.count, self.format.label())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BackupReport {
    pub path: PathBuf,
    pub manifest_path: PathBuf,
    pub node_count: i64,
    pub edge_count: i64,
    pub bytes: u64,
}

impl BackupReport {
    pub fn summary(&self) -> String {
        format!(
            "Backed up {} memories and {} links ({})",
            self.node_count,
            self.edge_count,
            human_bytes(self.bytes)
        )
    }
}

fn human_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    let b = bytes as f64;
    if b >= KB * KB {
        format!("{:.1} MB", b / (KB * KB))
    } else {
        format!("{:.1} KB", b / KB)
    }
}

/// Resolve `path` as far as it exists, so a not-yet-created target still
/// compares equal to the store when it names the same file.
fn resolved(path: &Path) -> PathBuf {
    if let Ok(full) = fs::canonicalize(path) {
        return full;
    }
    match (path.parent(), path.file_name()) {
        (Some(parent), Some(name)) => fs::canonicalize(parent)
            .map(|p| p.join(name))
            .unwrap_or_else(|_| path.to_path_buf()),
        _ => path.to_path_buf(),
    }
}

/// A save dialog will happily return the store's own path; writing an export
/// or backup there (or over its `-wal`/`-shm`/`-journal`) would destroy it.
fn ensure_not_store(db_path: &Path, target: &Path) -> Result<(), ExportError> {
    let store = resolved(db_path);
    let target_full = resolved(target);
    let same = |a: &Path, b: &Path| {
        if cfg!(windows) {
            a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
        } else {
            a == b
        }
    };
    let mut guarded = vec![store.clone()];
    for suffix in ["-wal", "-shm", "-journal"] {
        guarded.push(sibling_with_suffix(&store, suffix));
    }
    if guarded.iter().any(|g| same(g, &target_full)) {
        return Err(ExportError::WouldOverwriteStore(target.to_path_buf()));
    }
    Ok(())
}

fn open_read_only(db_path: &Path) -> Result<Connection, ExportError> {
    if !db_path.is_file() {
        return Err(ExportError::NotFound(db_path.to_path_buf()));
    }
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.pragma_update(None, "query_only", "ON")?;
    conn.pragma_update(None, "busy_timeout", 5000i64)?;
    if !has_table(&conn, "nodes")? {
        return Err(ExportError::NotAStore(db_path.to_path_buf()));
    }
    Ok(conn)
}

fn has_table(conn: &Connection, table: &str) -> Result<bool, rusqlite::Error> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        [table],
        |row| row.get::<_, bool>(0),
    )
}

fn table_count(conn: &Connection, table: &str) -> Result<i64, rusqlite::Error> {
    if !has_table(conn, table)? {
        return Ok(0);
    }
    conn.query_row(&format!("SELECT count(*) FROM \"{table}\""), [], |row| {
        row.get(0)
    })
}

fn sql_to_json(value: ValueRef<'_>) -> Option<Value> {
    match value {
        ValueRef::Null => Some(Value::Null),
        ValueRef::Integer(i) => Some(json!(i)),
        ValueRef::Real(f) => Some(json!(f)),
        ValueRef::Text(t) => Some(Value::String(String::from_utf8_lossy(t).into_owned())),
        // Embedding vectors and other binary columns are not part of the
        // SDK's exported node shape.
        ValueRef::Blob(_) => None,
    }
}

/// Map one `nodes` row (column name → value) to the SDK's `MemoryNode` JSON,
/// mirroring `rowToNode` in `src/storage/sqlite.ts`, defaults included.
fn row_to_node(row: &HashMap<String, Value>) -> Value {
    let get = |col: &str| row.get(col).cloned().unwrap_or(Value::Null);
    let or = |col: &str, fallback: Value| match row.get(col) {
        Some(Value::Null) | None => fallback,
        Some(Value::String(s)) if s.is_empty() => fallback,
        Some(v) => v.clone(),
    };
    let parse_json = |col: &str, fallback: Value| match row.get(col) {
        Some(Value::String(s)) if !s.is_empty() => serde_json::from_str(s).unwrap_or(fallback),
        _ => fallback,
    };

    let metadata = parse_json("metadata", json!({}));
    let mut node = Map::new();
    node.insert("id".into(), get("id"));
    node.insert("content".into(), get("content"));
    node.insert("summary".into(), get("summary"));
    node.insert("type".into(), get("type"));
    node.insert("metadata".into(), metadata.clone());
    node.insert("importance".into(), get("importance"));
    node.insert("createdAt".into(), get("created_at"));
    node.insert("updatedAt".into(), get("updated_at"));
    node.insert("accessCount".into(), get("access_count"));
    node.insert("lastAccessed".into(), get("last_accessed"));
    node.insert("tags".into(), parse_json("tags", json!([])));
    node.insert("expiresAt".into(), get("expires_at"));
    node.insert("namespace".into(), or("namespace", json!("default")));
    node.insert("validFrom".into(), get("valid_from"));
    node.insert("validTo".into(), get("valid_to"));
    node.insert("source".into(), or("source", json!("user_input")));
    node.insert("trustScore".into(), or("trust_score", json!(1.0)));
    node.insert("pool".into(), or("pool", json!("event")));
    node.insert("provenance".into(), or("provenance", json!("user")));
    node.insert(
        "quarantined".into(),
        Value::Bool(row.get("quarantined").and_then(Value::as_i64) == Some(1)),
    );
    node.insert("quarantinedAt".into(), get("quarantined_at"));
    node.insert("quarantineReason".into(), get("quarantine_reason"));
    node.insert("harness".into(), or("harness", json!("unknown")));
    if let Some(confidence) = metadata.get("confidence").filter(|v| v.is_number()) {
        node.insert("confidence".into(), confidence.clone());
    }
    if let Some(evidence) = metadata.get("evidenceCount").filter(|v| v.is_number()) {
        node.insert("evidenceCount".into(), evidence.clone());
    }
    Value::Object(node)
}

/// Every memory in the store, in the SDK's exported JSON shape.
pub fn load_export_nodes(db_path: &Path) -> Result<Vec<Value>, ExportError> {
    let conn = open_read_only(db_path)?;
    let mut stmt = conn.prepare("SELECT * FROM nodes")?;
    let columns: Vec<String> = stmt.column_names().map(str::to_string).collect();
    let mut rows = stmt.query([])?;
    let mut nodes = Vec::new();
    while let Some(row) = rows.next()? {
        let mut map = HashMap::with_capacity(columns.len());
        for (idx, name) in columns.iter().enumerate() {
            if let Some(value) = sql_to_json(row.get_ref(idx)?) {
                map.insert(name.clone(), value);
            }
        }
        nodes.push(row_to_node(&map));
    }
    Ok(nodes)
}

/// Write `nodes` as JSON or Markdown to `target`. JSON goes to the file at
/// `target`; Markdown creates `target` as a folder of `<id>.md` files.
pub fn export_store(
    db_path: &Path,
    format: ExportFormat,
    target: &Path,
) -> Result<ExportReport, ExportError> {
    ensure_not_store(db_path, target)?;
    let nodes = load_export_nodes(db_path)?;
    #[cfg(feature = "gui")]
    let mut nodes = nodes;
    match format {
        ExportFormat::Json => write_single_file(target, |out| {
            serde_json::to_writer_pretty(out, &nodes)?;
            Ok(())
        })?,
        #[cfg(feature = "gui")]
        ExportFormat::Html => {
            let now = crate::core::health::now_unix_ms();
            nodes.retain(|node| {
                node["quarantined"] == false
                    && node["metadata"]["reviewStatus"] != "pending"
                    && node["validFrom"].as_i64().is_none_or(|v| v <= now)
                    && ["expiresAt", "validTo"]
                        .iter()
                        .all(|k| node[*k].as_i64().is_none_or(|v| v > now))
            });
            write_single_file(target, |out| write_snapshot(&nodes, out))?;
        }
        ExportFormat::Markdown => write_markdown(&nodes, target)?,
    }
    Ok(ExportReport {
        format,
        count: nodes.len(),
        path: target.to_path_buf(),
    })
}

fn sibling_with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(suffix);
    path.with_file_name(name)
}

#[cfg(feature = "gui")]
fn write_snapshot(nodes: &[Value], out: &mut impl Write) -> Result<(), ExportError> {
    let scrub = ScrubContext::from_environment("");
    out.write_all(br#"<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>MemOS | Memory snapshot</title>
<style>body{margin:clamp(1rem,6vw,5rem) auto;padding:0 1rem;max-width:65ch;background:#f7f5f1;color:#28231f;font:1.125rem/1.55 Georgia,serif}header{border-bottom:3px solid #b4652a}h1{margin:.2em 0}small{font:600 .9rem sans-serif;color:#78421d}article{white-space:pre-wrap;overflow-wrap:anywhere;padding:1.3em 0;border-bottom:1px solid #cdc3b8}</style>
<main><header><small>MemOS / Offline snapshot</small><h1>Memories</h1></header>"#)?;
    if nodes.is_empty() {
        out.write_all(b"<p>No current memories to share.</p>")?;
    }
    for node in nodes {
        let body = node["content"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| node["summary"].as_str())
            .unwrap_or_default();
        // Only insert escaped text nodes. Never interpret Markdown, links or metadata.
        let text = scrub_text(body, &scrub)
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        writeln!(out, "<article>{text}</article>")?;
    }
    out.write_all(b"</main></html>")?;
    Ok(())
}

fn write_single_file(
    target: &Path,
    write: impl FnOnce(&mut BufWriter<fs::File>) -> Result<(), ExportError>,
) -> Result<(), ExportError> {
    let partial = sibling_with_suffix(target, &format!(".{}.partial", uuid::Uuid::new_v4()));
    let mut out = BufWriter::new(fs::File::create_new(&partial)?);
    let result = (|| -> Result<(), ExportError> {
        write(&mut out)?;
        out.flush()?;
        drop(out);
        fs::rename(&partial, target)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

/// File name for one memory: its id when that is a plain token (SDK ids are
/// UUIDs), otherwise the id with every other character replaced, so a
/// crafted id can never name a path outside the export folder.
pub fn markdown_file_name(id: &str) -> String {
    let safe: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let safe = if safe.is_empty() {
        "memory".to_string()
    } else {
        safe
    };
    format!("{safe}.md")
}

fn iso_from_ms(ms: f64) -> Option<String> {
    let nanos = (ms as i128).checked_mul(1_000_000)?;
    let dt = time::OffsetDateTime::from_unix_timestamp_nanos(nanos).ok()?;
    dt.format(time::macros::format_description!(
        "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
    ))
    .ok()
}

/// A JSON string literal: valid YAML, and what the SDK's export writes.
fn json_quote(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

/// Same layout as the SDK's `nodeToMarkdown(node, "markdown")`.
pub fn node_to_markdown(node: &Value) -> String {
    let text = |key: &str| node.get(key).and_then(Value::as_str).unwrap_or_default();
    let tags = node
        .get("tags")
        .and_then(Value::as_array)
        .map(|tags| {
            tags.iter()
                .filter_map(Value::as_str)
                .map(json_quote)
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let mut lines = vec![
        "---".to_string(),
        format!("id: {}", json_quote(text("id"))),
        format!("type: {}", json_quote(text("type"))),
        format!("tags: [{tags}]"),
    ];
    if let Some(created) = node
        .get("createdAt")
        .and_then(Value::as_f64)
        .and_then(iso_from_ms)
    {
        lines.push(format!("created_at: \"{created}\""));
    }
    // `expires_at` is stored in seconds.
    if let Some(expires) = node
        .get("expiresAt")
        .and_then(Value::as_f64)
        .filter(|s| *s > 0.0)
        .and_then(|s| iso_from_ms(s * 1000.0))
    {
        lines.push(format!("expires_at: \"{expires}\""));
    }
    lines.push("---".to_string());
    lines.push(String::new());
    lines.push(text("content").to_string());
    lines.join("\n")
}

fn write_markdown(nodes: &[Value], dir: &Path) -> Result<(), ExportError> {
    fs::create_dir_all(dir)?;
    for node in nodes {
        let id = node.get("id").and_then(Value::as_str).unwrap_or_default();
        fs::write(dir.join(markdown_file_name(id)), node_to_markdown(node))?;
    }
    Ok(())
}

/// Default backup file name, matching `memos backup`'s
/// `memos-backup-<ISO timestamp with : and . replaced>.db`.
pub fn default_backup_name() -> String {
    let now = time::OffsetDateTime::now_utc();
    let stamp = now
        .format(time::macros::format_description!(
            "[year]-[month]-[day]T[hour]-[minute]-[second]-[subsecond digits:3]Z"
        ))
        .unwrap_or_else(|_| now.unix_timestamp().to_string());
    format!("memos-backup-{stamp}.db")
}

/// Copy a consistent snapshot of the store to `target` and write
/// `<target>.manifest.json` for `memos restore`.
pub fn backup_store(db_path: &Path, target: &Path) -> Result<BackupReport, ExportError> {
    ensure_not_store(db_path, target)?;
    let src = open_read_only(db_path)?;
    let partial = sibling_with_suffix(target, &format!(".{}.partial", uuid::Uuid::new_v4()));
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&partial)?;

    let result = (|| -> Result<BackupReport, ExportError> {
        {
            let mut dst = Connection::open(&partial)?;
            let backup = Backup::new(&src, &mut dst)?;
            // One step copies every page under a single read transaction, so
            // the snapshot is consistent even while another process writes.
            let mut attempts = 0;
            loop {
                match backup.step(-1)? {
                    StepResult::Done => break,
                    StepResult::More => continue,
                    StepResult::Busy | StepResult::Locked => {
                        attempts += 1;
                        if attempts > 50 {
                            return Err(ExportError::Busy);
                        }
                        thread::sleep(Duration::from_millis(100));
                    }
                    _ => continue,
                }
            }
        }

        // Make the copy self-contained (no -wal/-shm needed beside it),
        // verify it, and count what it holds.
        let check = Connection::open(&partial)?;
        let _: String = check.query_row("PRAGMA journal_mode = DELETE", [], |r| r.get(0))?;
        let verdict: String = check.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
        if verdict != "ok" {
            return Err(ExportError::Integrity(verdict));
        }
        let node_count = table_count(&check, "nodes")?;
        let edge_count = table_count(&check, "edges")?;
        drop(check);

        fs::rename(&partial, target)?;
        let bytes = fs::metadata(target)?.len();
        let manifest_path = sibling_with_suffix(target, ".manifest.json");
        let manifest = json!({
            "timestamp": iso_from_ms(
                time::OffsetDateTime::now_utc().unix_timestamp_nanos() as f64 / 1_000_000.0
            ),
            "version": format!("desktop-{}", env!("CARGO_PKG_VERSION")),
            "nodeCount": node_count,
            "edgeCount": edge_count,
            "dbSizeBytes": bytes,
        });
        fs::write(&manifest_path, serde_json::to_string_pretty(&manifest)?)?;
        verify_backup(target)?;
        Ok(BackupReport {
            path: target.to_path_buf(),
            manifest_path,
            node_count,
            edge_count,
            bytes,
        })
    })();

    if result.is_err() {
        let _ = fs::remove_file(&partial);
        let _ = fs::remove_file(sibling_with_suffix(&partial, "-journal"));
    }
    result
}

/// Validate the published file pair without consulting the changing live store.
pub fn verify_backup(path: &Path) -> Result<(), ExportError> {
    let db = open_read_only(path)?;
    let verdict: String = db.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
    if verdict != "ok" {
        return Err(ExportError::Integrity(verdict));
    }
    let manifest: Value =
        serde_json::from_slice(&fs::read(sibling_with_suffix(path, ".manifest.json"))?)?;
    if manifest["nodeCount"].as_i64() != Some(table_count(&db, "nodes")?)
        || manifest["edgeCount"].as_i64() != Some(table_count(&db, "edges")?)
        || manifest["dbSizeBytes"].as_u64() != Some(fs::metadata(path)?.len())
    {
        return Err(ExportError::Integrity("backup manifest mismatch".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "gui")]
    #[test]
    fn html_snapshot_is_inert_and_excludes_quarantined_text_paths_and_metadata() {
        let dir = temp_dir("html");
        let (path, db) = make_store(&dir, 2);
        db.execute(
            "UPDATE nodes SET content=?1 WHERE id='id-1'",
            ["<script>demo()</script> & C:\\Users\\Example\\private.txt"],
        )
        .unwrap();
        let output = dir.join("share.html");
        let report = export_store(&path, ExportFormat::Html, &output).unwrap();
        assert_eq!(report.count, 1);
        let page = fs::read_to_string(output).unwrap();
        assert!(page.contains("&lt;script&gt;demo()&lt;/script&gt; &amp;"));
        for hidden in [
            "<script>",
            "private.txt",
            "memory number 0",
            "confidence",
            "deploy",
            "id-1",
        ] {
            assert!(!page.contains(hidden), "{hidden}");
        }
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "memos-export-{tag}-{}-{}",
            std::process::id(),
            time::OffsetDateTime::now_utc().unix_timestamp_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A WAL-mode store shaped like the SDK schema (subset), with `n` nodes.
    fn make_store(dir: &Path, n: usize) -> (PathBuf, Connection) {
        let path = dir.join("memos.db");
        let conn = Connection::open(&path).unwrap();
        let _: String = conn
            .query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0))
            .unwrap();
        // Keep every commit in the WAL so the test proves the backup reads it.
        conn.pragma_update(None, "wal_autocheckpoint", 0i64)
            .unwrap();
        conn.execute_batch(
            "CREATE TABLE nodes (
                id TEXT PRIMARY KEY, content TEXT NOT NULL, summary TEXT, type TEXT,
                metadata TEXT, importance REAL, created_at INTEGER, updated_at INTEGER,
                access_count INTEGER, last_accessed INTEGER, tags TEXT, expires_at INTEGER,
                namespace TEXT, trust_score REAL, quarantined INTEGER, embedding BLOB
             );
             CREATE TABLE edges (id TEXT PRIMARY KEY, source_id TEXT, target_id TEXT, relation TEXT);",
        )
        .unwrap();
        for i in 0..n {
            conn.execute(
                "INSERT INTO nodes (id, content, summary, type, metadata, importance, created_at,
                    updated_at, access_count, tags, expires_at, namespace, trust_score, quarantined,
                    embedding)
                 VALUES (?1, ?2, NULL, 'fact', '{\"confidence\":0.5}', 0.7, 1764400000000,
                    1764400000000, 0, '[\"deploy\",\"sre\"]', NULL, '', 0.9, ?3, x'00ff')",
                rusqlite::params![
                    format!("id-{i}"),
                    format!("memory number {i}"),
                    (i == 0) as i64
                ],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO edges VALUES ('e1', 'id-0', 'id-1', 'related_to')",
            [],
        )
        .unwrap();
        (path, conn)
    }

    #[test]
    fn json_export_matches_the_sdk_node_shape() {
        let dir = temp_dir("json");
        let (db, _writer) = make_store(&dir, 3);
        let out = dir.join("memories.json");
        let report = export_store(&db, ExportFormat::Json, &out).unwrap();
        assert_eq!(report.count, 3);
        assert!(!sibling_with_suffix(&out, ".partial").exists());

        let parsed: Vec<Value> = serde_json::from_str(&fs::read_to_string(&out).unwrap()).unwrap();
        let first = &parsed[0];
        assert_eq!(first["id"], "id-0");
        assert_eq!(first["content"], "memory number 0");
        assert_eq!(first["tags"], json!(["deploy", "sre"]));
        assert_eq!(
            first["namespace"], "default",
            "empty namespace falls back like the SDK"
        );
        assert_eq!(first["quarantined"], true);
        assert_eq!(parsed[1]["quarantined"], false);
        assert_eq!(first["confidence"], 0.5);
        assert_eq!(first["pool"], "event");
        assert_eq!(first["harness"], "unknown");
        assert!(first.get("embedding").is_none(), "blobs are not exported");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn markdown_export_writes_one_file_per_memory_with_cli_frontmatter() {
        let dir = temp_dir("md");
        let (db, _writer) = make_store(&dir, 2);
        let out = dir.join("export");
        let report = export_store(&db, ExportFormat::Markdown, &out).unwrap();
        assert_eq!(report.count, 2);
        let text = fs::read_to_string(out.join("id-1.md")).unwrap();
        assert_eq!(
            text,
            "---\nid: \"id-1\"\ntype: \"fact\"\ntags: [\"deploy\", \"sre\"]\n\
             created_at: \"2025-11-29T07:06:40.000Z\"\n---\n\nmemory number 1"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn markdown_frontmatter_quotes_values_like_the_sdk() {
        let node = json!({
            "id": "id-9", "type": "fact", "content": "x", "createdAt": 1764400000000_i64,
            "tags": ["plain", "say \"hi\"", "a, b", "back\\slash"]
        });
        let text = node_to_markdown(&node);
        assert!(
            text.contains(r#"tags: ["plain", "say \"hi\"", "a, b", "back\\slash"]"#),
            "{text}"
        );
    }

    #[test]
    fn markdown_file_names_cannot_escape_the_folder() {
        assert_eq!(markdown_file_name("abc-123_x"), "abc-123_x.md");
        assert_eq!(
            markdown_file_name("../../etc/passwd"),
            "______etc_passwd.md"
        );
        assert_eq!(markdown_file_name("a\\b:c"), "a_b_c.md");
        assert_eq!(markdown_file_name(""), "memory.md");
    }

    #[test]
    fn backup_includes_wal_commits_and_writes_a_restore_manifest() {
        let dir = temp_dir("backup");
        let (db, writer) = make_store(&dir, 4);
        let wal = sibling_with_suffix(&db, "-wal");
        assert!(
            fs::metadata(&wal).unwrap().len() > 0,
            "commits are still in the WAL"
        );

        let out = dir.join("backup.db");
        let report = backup_store(&db, &out).unwrap();
        assert_eq!(report.node_count, 4);
        assert_eq!(report.edge_count, 1);
        assert!(
            !sibling_with_suffix(&out, "-wal").exists(),
            "backup is self-contained"
        );

        let copy = Connection::open_with_flags(&out, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let n: i64 = copy
            .query_row("SELECT count(*) FROM nodes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 4);
        drop(copy);

        let manifest: Value =
            serde_json::from_str(&fs::read_to_string(&report.manifest_path).unwrap()).unwrap();
        assert_eq!(manifest["nodeCount"], 4);
        assert_eq!(manifest["edgeCount"], 1);
        assert_eq!(manifest["dbSizeBytes"], report.bytes);
        assert!(report.manifest_path.ends_with("backup.db.manifest.json"));
        verify_backup(&out).expect("reopen the saved snapshot");
        let mut damaged = manifest;
        damaged["nodeCount"] = json!(5);
        fs::write(&report.manifest_path, damaged.to_string()).unwrap();
        assert!(matches!(
            verify_backup(&out),
            Err(ExportError::Integrity(_))
        ));

        // The live store is untouched and still writable by its owner.
        writer
            .execute("INSERT INTO nodes (id, content) VALUES ('later', 'x')", [])
            .unwrap();
        drop(writer);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_rejects_a_file_without_a_nodes_table() {
        let dir = temp_dir("notastore");
        let path = dir.join("other.db");
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE t (x INTEGER);")
            .unwrap();
        let out = dir.join("b.db");
        assert!(matches!(
            backup_store(&path, &out),
            Err(ExportError::NotAStore(_))
        ));
        assert!(!out.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_and_backup_refuse_to_overwrite_the_store() {
        let dir = temp_dir("overwrite");
        let (db, writer) = make_store(&dir, 1);
        for target in [db.clone(), sibling_with_suffix(&db, "-wal")] {
            assert!(matches!(
                backup_store(&db, &target),
                Err(ExportError::WouldOverwriteStore(_))
            ));
            assert!(matches!(
                export_store(&db, ExportFormat::Json, &target),
                Err(ExportError::WouldOverwriteStore(_))
            ));
        }
        let n: i64 = writer
            .query_row("SELECT count(*) FROM nodes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
        drop(writer);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn default_backup_name_has_no_path_separators_or_colons() {
        let name = default_backup_name();
        assert!(name.starts_with("memos-backup-") && name.ends_with(".db"));
        assert!(!name.contains(':') && !name.contains('/') && !name.contains('\\'));
    }
}
