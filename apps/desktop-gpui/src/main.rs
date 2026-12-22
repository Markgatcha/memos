use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use memos_desktop::core::db::ReadOnlyStore;
use memos_desktop::core::harness;
use memos_desktop::core::health::now_unix_ms;
use memos_desktop::core::settings::{AppSettings, SessionMode, resolve_db_path_with_settings};
use memos_desktop::core::single_instance::InstanceGuard;
use memos_desktop::core::startup_prefetch::StartupPrefetch;
use memos_desktop::core::store_init::SampleStore;
use memos_desktop::telemetry::{self, StartupTimeline, TelemetryHandle};
use memos_desktop::ui::app::{
    LaunchOptions, initial_query_filter, launch_crash_dialog, launch_main_app, run_self_test,
};

#[derive(Default)]
struct CliArgs {
    db: Option<PathBuf>,
    startup_report: Option<PathBuf>,
    diagnostics: bool,
    support_report: bool,
    safe_mode: bool,
    sample: bool,
    backup: bool,
    crash_test: bool,
    crash_dialog: Option<PathBuf>,
    smoke_exit_after_first_frame: bool,
    bench_frames: u32,
    self_test: bool,
    no_fun: bool,
    allow_multiple: bool,
    help: bool,
}

fn parse_args() -> CliArgs {
    let mut parsed = CliArgs::default();
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        let s = arg.to_string_lossy();
        if s == "--db" {
            if let Some(val) = args.next() {
                parsed.db = Some(PathBuf::from(val));
            }
        } else if let Some(val) = s.strip_prefix("--db=") {
            parsed.db = Some(PathBuf::from(val));
        } else if s == "--startup-report" {
            if let Some(val) = args.next() {
                parsed.startup_report = Some(PathBuf::from(val));
            }
        } else if let Some(val) = s.strip_prefix("--startup-report=") {
            parsed.startup_report = Some(PathBuf::from(val));
        } else if s == "--diagnostics" {
            parsed.diagnostics = true;
        } else if s == "--support-report" {
            parsed.support_report = true;
        } else if s == "--safe-mode" {
            parsed.safe_mode = true;
        } else if s == "--sample" {
            parsed.sample = true;
        } else if s == "--open-backup" {
            parsed.backup = true;
            parsed.db = args.next().map(PathBuf::from);
        } else if s == "--crash-test" {
            parsed.crash_test = true;
        } else if s == "--crash-dialog" {
            if let Some(val) = args.next() {
                parsed.crash_dialog = Some(PathBuf::from(val));
            }
        } else if s == "--smoke-exit-after-first-frame" {
            parsed.smoke_exit_after_first_frame = true;
        } else if s == "--bench-frames" {
            if let Some(val) = args.next() {
                parsed.bench_frames = val.to_string_lossy().parse().unwrap_or(0);
            }
        } else if s == "--self-test" {
            parsed.self_test = true;
        } else if s == "--no-fun" {
            parsed.no_fun = true;
        } else if s == "--allow-multiple" || s == "--new-window" {
            parsed.allow_multiple = true;
        } else if s == "--help" || s == "-h" {
            parsed.help = true;
        }
    }
    parsed
}

fn main() {
    let started_at = Instant::now();
    let cli = parse_args();
    let timeline = StartupTimeline::new(started_at, cli.startup_report);

    if cli.help {
        println!(
            "MemOS Desktop v{} (read-only GPUI viewer)\n\
             Usage: memos-desktop [--db <path>] [--startup-report <path>] [--bench-frames <n>] [--diagnostics] [--self-test] [--no-fun] [--allow-multiple] [--help]\n\
             --support-report   Shareable report without paths, IDs or memory text\n\
             --diagnostics      Local only: includes file paths and install ID\n\
             --safe-mode        Ignore preferences and integrations for this launch\n\
             --sample           Explore a disposable read-only workspace\n\
             --open-backup PATH Verify and inspect a desktop backup, without restoring\n\
             Env:   MEMOS_DB, MEMOS_DESKTOP_HOME, MEMOS_DESKTOP_SENTRY_DSN",
            telemetry::APP_VERSION
        );
        return;
    }

    let settings_start = Instant::now();
    if cli.sample && (cli.backup || cli.db.is_some()) || cli.safe_mode && (cli.sample || cli.backup)
    {
        eprintln!("Choose just one of --sample, --open-backup or --safe-mode.");
        std::process::exit(2);
    }
    let sample = cli.sample.then(|| {
        SampleStore::new().unwrap_or_else(|err| {
            eprintln!("Could not prepare the sample: {}", err.ui_summary());
            std::process::exit(1);
        })
    });
    let mut settings = if cli.sample {
        AppSettings::isolated(SessionMode::Sample)
    } else if cli.backup {
        let Some(path) = cli.db.as_deref() else {
            eprintln!("--open-backup requires a path");
            std::process::exit(2);
        };
        if memos_desktop::core::export::verify_backup(path).is_err() {
            eprintln!(
                "Could not verify this backup. Check the database and its .manifest.json file."
            );
            std::process::exit(1);
        }
        AppSettings::isolated(SessionMode::Backup)
    } else if cli.safe_mode {
        AppSettings::isolated(SessionMode::Recovery)
    } else {
        AppSettings::load()
    };
    let recovery = settings.session == SessionMode::Recovery;
    if recovery && !cli.safe_mode {
        eprintln!("Settings could not be read. Safe mode will leave them unchanged.");
    }
    if !settings.integrations_enabled() {
        settings.write_mode = false;
        settings.check_for_updates = false;
        settings.crash_reporting_consent = Some(false);
    }
    let path = sample.as_ref().map(SampleStore::path).or(cli.db.as_deref());
    let resolved_db = resolve_db_path_with_settings(path, &settings);
    if cli.support_report {
        let opened = ReadOnlyStore::open(&resolved_db.path).is_ok();
        println!("{}", telemetry::build_support_report(&settings, opened));
        return;
    }
    timeline.record_span("settings", settings_start, Instant::now());

    #[cfg(debug_assertions)]
    if cli.crash_test {
        telemetry::run_crash_test(&settings);
    }

    #[cfg(not(debug_assertions))]
    if cli.crash_test {
        eprintln!("--crash-test is only available in debug builds");
        std::process::exit(2);
    }

    let telemetry_start = Instant::now();
    let telemetry = Arc::new(TelemetryHandle::init(&settings));
    let telemetry_end = Instant::now();
    timeline.record_span("telemetry_init", telemetry_start, telemetry_end);
    timeline.mark_tracing_ready();

    if cli.diagnostics {
        let overview = ReadOnlyStore::open(&resolved_db.path)
            .ok()
            .and_then(|s| s.load_overview().ok());
        let harnesses = if settings.integrations_enabled() {
            harness::detect_all()
        } else {
            Vec::new()
        };
        let out = telemetry::build_diagnostics_text(
            &resolved_db,
            overview.as_ref(),
            &settings,
            &telemetry::log_dir(),
            &harnesses,
        );
        println!("{out}");
        return;
    }

    if cli.self_test {
        if let Err(err) = run_self_test(resolved_db, settings, telemetry) {
            eprintln!("self-test failed: {err}");
            std::process::exit(1);
        }
        return;
    }

    if let Some(report_path) = cli.crash_dialog {
        launch_crash_dialog(report_path, settings, telemetry);
        return;
    }

    // Overlap the store's first open and page query with GPUI platform init.
    // Skipped when onboarding will show instead of the list.
    let smoke = cli.smoke_exit_after_first_frame || cli.bench_frames > 0;
    let _instance_guard = if !smoke
        && !cli.allow_multiple
        && settings.session == SessionMode::Personal
    {
        match InstanceGuard::try_acquire_default() {
            Ok(Some(guard)) => Some(guard),
            Ok(None) => {
                eprintln!(
                    "MemOS Desktop is already running. Pass --allow-multiple to open a second window."
                );
                return;
            }
            Err(_) => None,
        }
    } else {
        None
    };
    if smoke || settings.onboarding_completed {
        let (filter, _) = initial_query_filter(&settings, now_unix_ms());
        let tl = timeline.clone();
        StartupPrefetch::start(resolved_db.path.clone(), filter, move |start, end| {
            tl.record_span("db_open", start, end);
        });
    }

    launch_main_app(
        resolved_db,
        settings,
        telemetry,
        timeline,
        LaunchOptions {
            // A frame bench is a smoke run that redraws N more frames before exiting.
            smoke_exit_after_first_frame: smoke,
            bench_frames: cli.bench_frames,
            no_fun: cli.no_fun || recovery,
        },
    );
}
