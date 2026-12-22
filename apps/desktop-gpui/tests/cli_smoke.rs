#![cfg(feature = "cli")]

use std::process::Command;

fn cli() -> Command {
    Command::new(env!("CARGO_BIN_EXE_memos"))
}

#[test]
fn help_and_version_work_without_opening_a_store() {
    let missing = std::env::temp_dir().join(format!("missing-{}.db", uuid::Uuid::new_v4()));
    let run = |arg| {
        cli()
            .arg("--db")
            .arg(&missing)
            .args(["--json", arg])
            .output()
            .unwrap()
    };
    let help = run("--help");
    assert!(help.status.success());
    assert!(String::from_utf8_lossy(&help.stdout).contains("memos sdk"));
    let version = run("--version");
    assert!(version.status.success());
    let json: serde_json::Value = serde_json::from_slice(&version.stdout).unwrap();
    assert_eq!(json["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(json["read_only"], true);
    let error = run("count");
    assert!(!error.status.success());
    assert!(String::from_utf8_lossy(&error.stderr).contains("database not found"));
    assert!(!missing.exists());
}

#[test]
fn sample_count_and_filtered_search_agree() {
    for (args, expected) in [
        (vec!["count"], 16),
        (
            vec!["count", "install dependencies", "--namespace", "Atlas"],
            2,
        ),
        (
            vec!["count", "install dependencies", "--namespace", "Studio"],
            0,
        ),
    ] {
        let result = cli()
            .args(["--sample", "--json"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let json: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(json["count"], expected);
    }
    let result = cli()
        .args(["--sample", "--db", "ignored.db", "count"])
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("--sample"));
}

#[test]
fn search_reports_relaxation_and_strict_search_agrees_with_count() {
    let run = |args: &[&str]| {
        let result = cli()
            .args(["--sample", "--json"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        serde_json::from_slice::<serde_json::Value>(&result.stdout).unwrap()
    };
    let broad = run(&[
        "search",
        "pnpm bridge",
        "--namespace",
        "Atlas",
        "--limit",
        "1",
    ]);
    assert_eq!(broad["match_mode"], "any");
    assert_eq!(broad["has_more"], true);
    let strict = run(&["search", "pnpm bridge", "--namespace", "Atlas", "--strict"]);
    assert_eq!(strict["match_mode"], "all");
    assert_eq!(strict["returned"], 0);
    assert_eq!(
        run(&["count", "pnpm bridge", "--namespace", "Atlas", "--strict"])["count"],
        0
    );
    assert_eq!(
        run(&["search", "install dependencies", "--strict"])["returned"],
        2
    );
    assert_eq!(run(&["search", "!!!"])["returned"], 0);
    assert_eq!(run(&["count", "!!!"])["count"], 0);
    assert_eq!(run(&["recall-lab", "!!!"])["included_count"], 0);
}

#[test]
fn pack_only_emits_the_selected_prompt_in_slot_order() {
    let result = cli()
        .args([
            "--sample",
            "pack",
            "install dependencies",
            "--exclude",
            "atlas-npm",
            "--format",
            "markdown",
        ])
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let text = String::from_utf8(result.stdout).unwrap();
    assert!(text.starts_with("# MemOS Recall Context"));
    assert!(text.contains("with pnpm install"));
    assert!(!text.contains("with npm install"));
    assert!(!text.contains("elapsed_us"));

    let tiny = cli()
        .args(["--sample", "pack", "install", "--budget", "1"])
        .output()
        .unwrap();
    assert!(tiny.status.success());
    assert!(tiny.stdout.is_empty());
    assert!(
        !cli()
            .args(["--sample", "pack"])
            .output()
            .unwrap()
            .status
            .success()
    );
}

#[test]
fn malformed_scope_or_exclusion_does_not_print_a_prompt() {
    for args in [
        &["pack", "install", "--namespace="][..],
        &["pack", "install", "--ns", "  "],
        &["pack", "install", "--exclude="],
        &["pack", "install", "--exclude", "--linear"],
        &["recall-lab", "install", "--exclude", "a,,b"],
        &["count", "install", "--namespace", "--strict"],
    ] {
        let output = cli()
            .args(["--sample", "--json"])
            .args(args)
            .output()
            .unwrap();
        assert!(!output.status.success(), "{args:?}");
        assert!(output.stdout.is_empty(), "{args:?}");
    }
}

#[test]
fn legacy_filters_match_only_the_defaults_shown_in_list_rows() {
    let path = std::env::temp_dir().join(format!("legacy-{}.db", uuid::Uuid::new_v4()));
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(
            "CREATE TABLE nodes(id TEXT PRIMARY KEY, content TEXT);
         INSERT INTO nodes VALUES ('row1', 'legacy note');",
        )
        .unwrap();
    let mut actual = Vec::new();
    for (opt, value) in [
        ("--namespace", "Atlas"),
        ("--namespace", "default"),
        ("--type", "decision"),
        ("--type", "fact"),
        ("--provenance", "model"),
        ("--provenance", "user"),
        ("--tag", "missing"),
    ] {
        let result = cli()
            .arg("--db")
            .arg(&path)
            .args(["--json", "count", "legacy", opt, value])
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let data: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
        actual.push(data["count"].as_u64().unwrap());
    }
    std::fs::remove_file(path).unwrap();
    assert_eq!(actual, [0, 1, 0, 1, 0, 1, 0]);
}

#[test]
fn phrase_search_and_count_respect_word_order_and_keep_function_words() {
    for (query, expected) in [
        ("install dependencies", 2),
        ("dependencies install", 0),
        ("dependencies with npm", 1),
        ("dependencies npm", 0),
        ("pnpm ins", 0),
        ("npm install", 1),
        ("npm\" OR \"pnpm", 0),
        ("!!!", 0),
    ] {
        for (command, key) in [("search", "returned"), ("count", "count")] {
            let result = cli()
                .args(["--sample", "--json", command, "--phrase", query])
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            let data: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
            assert_eq!(data[key], expected, "{command}: {query}");
            if command == "search" {
                assert_eq!(data["match_mode"], "phrase");
            }
        }
    }
}

#[test]
fn current_view_matches_recall_before_paging_and_keeps_inspection_available() {
    let path = std::env::temp_dir().join(format!("current-{}.db", uuid::Uuid::new_v4()));
    rusqlite::Connection::open(&path).unwrap().execute_batch(
        "CREATE TABLE nodes (id TEXT PRIMARY KEY, content TEXT, created_at INTEGER,
                             valid_from INTEGER, valid_to INTEGER, expires_at INTEGER, quarantined INTEGER);
         INSERT INTO nodes VALUES
          ('live','orchard active',1,1,NULL,4102444800,0),
          ('held','orchard pending',2,NULL,NULL,NULL,1),
          ('old','orchard prior',3,NULL,1600000000000,NULL,0),
          ('expired','orchard timeout',4,NULL,NULL,1600000000,0),
          ('scheduled','orchard scheduled',5,4102444800000,NULL,NULL,0),
          ('future','orchard future',4102444800,NULL,NULL,NULL,0);
         CREATE VIRTUAL TABLE nodes_fts USING fts5(content);
         INSERT INTO nodes_fts(rowid,content) SELECT rowid,content FROM nodes;"
    ).unwrap();
    let read = |args: &[&str]| {
        let output = cli()
            .arg("--db")
            .arg(&path)
            .arg("--json")
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<serde_json::Value>(&output.stdout).unwrap()
    };
    assert_eq!(read(&["count", "orchard"])["count"], 6);
    assert_eq!(read(&["count", "--current", "orchard"])["count"], 1);
    assert_eq!(
        read(&["list", "--current", "-n", "1"])["items"][0]["id"],
        "live"
    );
    let page = read(&["search", "--current", "--phrase", "orchard", "-n", "1"]);
    assert_eq!(page["items"][0]["id"], "live");
    assert_eq!(page["has_more"], false);
    assert_eq!(read(&["recall-lab", "orchard"])["hits"][0]["id"], "live");
    std::fs::remove_file(path).unwrap();
    assert!(
        !cli()
            .args(["--sample", "list", "--current", "--quarantined"])
            .output()
            .unwrap()
            .status
            .success()
    );
}

#[test]
fn sdk_handoff_is_explicit_and_preserves_flags_and_exit_status() {
    let no_sdk = cli()
        .env_remove("MEMOS_SDK_CLI")
        .args(["sdk", "help"])
        .output()
        .unwrap();
    assert!(!no_sdk.status.success());
    assert!(String::from_utf8_lossy(&no_sdk.stderr).contains("MEMOS_SDK_CLI"));
    if Command::new("node").arg("--version").output().is_err() {
        return;
    }
    let path = std::env::temp_dir().join(format!("test cli {}.cjs", uuid::Uuid::new_v4()));
    std::fs::write(
        &path,
        "process.stdout.write(JSON.stringify(process.argv.slice(2)));process.exitCode=7;",
    )
    .unwrap();
    let args = [
        "retrieve",
        "a & b",
        "--db",
        "my store.db",
        "--json",
        "--help",
    ];
    let result = cli()
        .env("MEMOS_SDK_CLI", &path)
        .arg("sdk")
        .args(args)
        .output()
        .unwrap();
    std::fs::remove_file(path).unwrap();
    assert_eq!(result.status.code(), Some(7));
    assert_eq!(
        serde_json::from_slice::<Vec<String>>(&result.stdout).unwrap(),
        args
    );
}
