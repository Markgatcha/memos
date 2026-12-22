#![cfg(feature = "cli")]

use std::path::PathBuf;
use std::process::Command;

use rusqlite::Connection;
use serde_json::Value;

struct Fixture(PathBuf);

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

impl Fixture {
    fn new() -> Self {
        let db = Self(std::env::temp_dir().join(format!("trust-{}.db", uuid::Uuid::new_v4())));
        db.exec(
            "CREATE TABLE nodes(id TEXT PRIMARY KEY,content TEXT,namespace TEXT,
              created_at INTEGER,valid_from INTEGER,valid_to INTEGER,expires_at INTEGER,quarantined INTEGER);
             INSERT INTO nodes VALUES
               ('old','aquamarine compiler guide','blue',1600000000,NULL,1610000000,NULL,0),
               ('middle','blue cluster','blue',1610000000,NULL,1620000000,NULL,0),
               ('new','use green runner','blue',1620000000,1620000000,NULL,NULL,0),
               ('held','do not disclose','blue',1620000000,NULL,NULL,NULL,1),
               ('other','off limits','red',1620000000,NULL,NULL,NULL,0);
             CREATE TABLE edges(source_id TEXT,target_id TEXT,relation TEXT,metadata TEXT,valid_from INTEGER);
             INSERT INTO edges VALUES
               ('old','middle','temporal_precedes','{\"superseded\":true}',1610000000),
               ('middle','new','temporal_precedes','{\"superseded\":true}',1620000000),
               ('old','held','contradicts','{}',1610000000),
               ('old','other','temporal_precedes','{\"consolidation\":\"merge\"}',1610000000);
             CREATE VIRTUAL TABLE nodes_fts USING fts5(content);
             INSERT INTO nodes_fts(rowid,content) SELECT rowid,content FROM nodes;"
        );
        db
    }

    fn exec(&self, sql: &str) {
        Connection::open(&self.0)
            .unwrap()
            .execute_batch(sql)
            .unwrap();
    }

    fn read(&self, args: &[&str]) -> Value {
        let out = Command::new(env!("CARGO_BIN_EXE_memos"))
            .arg("--db")
            .arg(&self.0)
            .arg("--json")
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice(&out.stdout).unwrap()
    }
}

#[test]
fn timeline_walks_both_directions_and_stops_at_hidden_or_ambiguous_links() {
    let db = Fixture::new();
    db.exec("UPDATE nodes SET valid_from=1609999999 WHERE id='middle'");
    let history = db.read(&["history", "middle"]);
    assert_eq!(history["revisions"][0]["id"], "old");
    assert_eq!(history["revisions"][1]["recorded_ms"], 1610000000000_i64);
    assert_eq!(history["revisions"][1]["valid_from_ms"], 1609999999000_i64);
    assert_eq!(history["revisions"][2]["id"], "new");
    assert_eq!(history["truncated"], false);
    db.exec("UPDATE nodes SET quarantined=1 WHERE id='old'");
    let redacted = db.read(&["history", "new"]);
    assert_eq!(redacted["revisions"].as_array().unwrap().len(), 2);
    assert_eq!(redacted["truncated"], true);
    assert!(!redacted.to_string().contains("old"));
    assert!(!redacted.to_string().contains("runner"));
    assert_eq!(
        db.read(&["history", "held"])["revisions"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
}

#[test]
fn coverage_withholds_weak_evidence_before_packing_and_explains_abstention() {
    let db = Fixture::new();
    assert_eq!(db.read(&["pack", "runner saffron"])["included_count"], 1);
    let prompt = db.read(&["pack", "runner saffron", "--min-coverage", "80"]);
    assert_eq!(prompt["abstained"], true);
    assert_eq!(prompt["prompt"], "");
    assert_eq!(prompt["withheld_count"], 1);
    assert_eq!(
        db.read(&[
            "recall-lab",
            "runner saffron",
            "--why",
            "new",
            "--min-coverage",
            "80"
        ])["reason"],
        "weak_evidence"
    );
    assert_eq!(
        db.read(&["pack", "runner saffron", "--min-coverage", "50"])["included_count"],
        1
    );
    assert_eq!(
        db.read(&["pack", "aquamarine", "--min-coverage", "100"])["included_count"],
        1
    );
    assert_eq!(
        db.read(&["pack", "aquamar", "--min-coverage", "100"])["included_count"],
        0
    );
}

#[test]
fn dashboard_counts_misses_unwanted_evidence_and_false_answers_separately() {
    let db = Fixture::new();
    let cases = db.0.with_extension("json");
    std::fs::write(
        &cases,
        r#"[
        {"query":"runner","expected":["new"],"forbidden":["old"]},
        {"query":"saffron","expected":["new"]},
        {"query":"saffron","abstain":true},
        {"query":"runner","abstain":true,"forbidden":["new"]}
    ]"#,
    )
    .unwrap();
    let report = db.read(&["accuracy", cases.to_str().unwrap()]);
    std::fs::remove_file(cases).unwrap();
    assert_eq!(report["passed"], 2);
    assert_eq!(report["hits"], 1);
    assert_eq!(report["false_answers"], 1);
    assert_eq!(report["forbidden_hits"], 1);
    assert_eq!(report["cases"][1]["missing"][0], "new");
    assert!(!report.to_string().contains("use green runner"));
}

#[test]
fn why_reports_the_decision_not_the_memory_body() {
    let db = Fixture::new();
    for (id, reason) in [
        ("old", "superseded"),
        ("held", "quarantined"),
        ("other", "outside_namespace"),
        ("new", "included"),
        ("missing", "not_found"),
    ] {
        let explain = db.read(&[
            "recall-lab",
            "aquamarine",
            "--namespace",
            "blue",
            "--why",
            id,
        ]);
        assert_eq!(explain["reason"], reason);
        assert!(!explain.to_string().contains("do not disclose"));
        if id == "old" {
            assert_eq!(explain["replacement"], "new");
        }
    }
    assert_eq!(
        db.read(&["recall-lab", "runner", "--why", "new", "--budget", "1"])["reason"],
        "over_budget"
    );
    assert_eq!(
        db.read(&["recall-lab", "runner", "--why", "new", "--exclude", "new"])["reason"],
        "muted"
    );
    assert_eq!(
        db.read(&["recall-lab", "saffron", "--why", "new"])["reason"],
        "no_match"
    );
}

#[test]
fn follows_only_unambiguous_in_scope_corrections() {
    let db = Fixture::new();
    let prompt = db.read(&["pack", "aquamarine"]);
    assert!(prompt["prompt"].as_str().unwrap().contains("green runner"));
    assert!(!prompt.to_string().contains("compiler guide"));
    assert_eq!(
        db.read(&["recall-lab", "aquamarine", "--as-of", "1605000000000"])["hits"][0]["id"],
        "old"
    );
    for args in [
        &["--namespace", "red"],
        &["--exclude", "new"],
        &["--exclude", "middle"],
    ] {
        assert_eq!(
            db.read(&["pack", "aquamarine", args[0], args[1]])["included_count"],
            0
        );
    }
    db.exec("INSERT INTO edges VALUES('middle','other','temporal_precedes','{\"superseded\":true}',1620000000)");
    assert_eq!(db.read(&["pack", "aquamarine"])["included_count"], 0);
    db.exec("UPDATE edges SET target_id='old' WHERE source_id='middle'");
    assert_eq!(db.read(&["pack", "aquamarine"])["included_count"], 0);
}
