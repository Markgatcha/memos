//! Spike: the MemOS crash-report window (`desktop-gpui/src/ui/crash_dialog.rs`) on Rune.
//!
//! Run: `cargo run -- ` opens the window on a sample report. Set `MEMOS_CRASH_REPORT=<path>` to
//! show a real one. Debug builds also take Rune's headless flags, e.g. `-- --snap crash.png`.

mod diagnostics;
mod model;
mod theme;

use std::path::PathBuf;
use std::sync::OnceLock;

use memos_desktop::core::settings::{AppSettings, ResolvedDbPath, resolve_db_path_with_settings};
use rune::color::hex;
use rune::{AppSpec, Color, Cursor, Cx, El, Latest, ScrollSpec, TextStyle, Tx, Waker, col, el, row, text};

use model::{CrashDialog, Effect, Intent};
use theme::Palette;

/// `AppSpec::init` is a plain `fn() -> S`, not a closure, so launch arguments can't be captured.
/// GPUI's `open_window(.., move |..| CrashDialogView::new(report_path, ..))` can; here they go
/// through a process-wide cell that `main` fills before `rune::run`.
struct Launch {
    report_path: PathBuf,
    resolved_db: ResolvedDbPath,
    settings: AppSettings,
}

static LAUNCH: OnceLock<Launch> = OnceLock::new();

fn launch() -> &'static Launch {
    LAUNCH.get_or_init(|| {
        let settings = AppSettings::load();
        let resolved_db = resolve_db_path_with_settings(None, &settings);
        let report_path = std::env::var_os("MEMOS_CRASH_REPORT").map(PathBuf::from).unwrap_or_else(sample_report);
        Launch { report_path, resolved_db, settings }
    })
}

/// A stand-in report so the spike opens without a real crash.
fn sample_report() -> PathBuf {
    let path = std::env::temp_dir().join("memos-rune-spike-crash.txt");
    let body = (1..=40)
        .map(|i| format!("  frame {i:02}: memos_desktop::ui::app::<redacted> (scrubbed)"))
        .collect::<Vec<_>>()
        .join("\n");
    let _ = std::fs::write(
        &path,
        format!("MemOS Desktop crash report (sample)\nthread 'main' panicked at <redacted>\nbacktrace:\n{body}\n"),
    );
    path
}

struct State {
    dialog: CrashDialog,
    palette: Palette,
    /// Off-UI-thread work: Rune's `Latest` replaces GPUI's `cx.spawn` + `background_executor()`.
    report: Latest<std::io::Result<String>>,
    diagnostics: Latest<String>,
}

fn init() -> State {
    let l = launch();
    State {
        dialog: CrashDialog::new(l.report_path.clone(), diagnostics::log_dir()),
        palette: theme::for_mode(l.settings.theme),
        report: Latest::default(),
        diagnostics: Latest::default(),
    }
}

fn setup(s: &mut State, waker: Waker) {
    s.report.set_waker(waker.clone());
    s.diagnostics.set_waker(waker);
    s.report.request(s.dialog.report_path.clone(), std::fs::read_to_string);
}

/// Runs on the UI thread at the start of each frame; lands background results in state.
fn poll(s: &mut State, _t: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if let Some(result) = s.report.take() {
        s.dialog.report_loaded(result);
        changed = true;
    }
    if let Some(base) = s.diagnostics.take() {
        let effect = s.dialog.diagnostics_ready(base);
        apply(s, effect, tx);
        changed = true;
    }
    changed
}

fn press(s: &mut State, intent: Intent, tx: &mut Tx) {
    if let Some(effect) = s.dialog.press(intent) {
        apply(s, effect, tx);
    }
}

fn apply(s: &mut State, effect: Effect, tx: &mut Tx) {
    match effect {
        Effect::OpenFolder(dir) => {
            // One mkdir on the UI thread; Rune then opens the folder off the UI thread itself.
            let _ = std::fs::create_dir_all(&dir);
            let _ = tx.open_path(&dir);
        }
        Effect::BuildDiagnostics => {
            s.diagnostics.request(s.dialog.log_dir.clone(), |log_dir| {
                let l = launch();
                diagnostics::build(&l.resolved_db, &l.settings, &log_dir)
            });
        }
        Effect::Copy(text) => tx.copy(text),
        Effect::Quit => tx.quit(),
    }
}

fn c(rgb: u32) -> Color {
    hex(&format!("#{rgb:06x}")).expect("6-digit hex")
}

/// GPUI's `text_xs`, `text_base` and font weights, as Rune text styles.
const XS: TextStyle = TextStyle::new(12.0, 400.0);
const XS_MEDIUM: TextStyle = TextStyle::new(12.0, 500.0);
const HEADLINE: TextStyle = TextStyle::new(16.0, 600.0);

struct ButtonStyle {
    fill: u32,
    text: u32,
    font: TextStyle,
    border: bool,
    hover: bool,
}

fn button(key: &'static str, label: &'static str, b: ButtonStyle, p: &Palette, intent: Intent) -> El {
    let mut e = el()
        .key(key)
        .role("button")
        .label(label)
        .focusable(true)
        .px(12.0)
        .py(6.0)
        .radius(6.0)
        .fill(c(b.fill))
        .cursor(Cursor::Pointer)
        .on_press_tx(move |s: &mut State, tx: &mut Tx| press(s, intent, tx))
        .child(text(label).font(b.font).color(c(b.text)));
    if b.border {
        e = e.border(1.0, c(p.border));
    }
    if b.hover {
        e = e.hover_fill(c(p.bg_hover));
    }
    e
}

fn view(s: &State, _cx: &mut Cx<State>) -> El {
    let p = &s.palette;
    let header = row()
        .items_center()
        .justify_between()
        .child(text("MemOS Desktop encountered an unexpected error").font(HEADLINE).color(c(p.danger)))
        .children(s.dialog.copied.then(|| {
            text("Diagnostics copied").key("copied").font(XS).color(c(p.success))
        }));
    let body = col()
        .key("crash-report-body")
        .grow(1.0)
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .padding(10.0)
        .radius(6.0)
        .fill(c(p.bg_panel))
        .border(1.0, c(p.border))
        .child(text(s.dialog.preview.text()).key("crash-report-text").font(XS).color(c(p.text_secondary)).wrap().selectable(true));
    let quiet = |text| ButtonStyle { fill: p.bg_elevated, text, font: XS, border: true, hover: true };
    let actions = row()
        .justify_end()
        .gap(8.0)
        .child(button("crash-open-logs", "Open logs", quiet(p.text_primary), p, Intent::OpenLogs))
        .child(button(
            "crash-copy-diag",
            "Copy diagnostics",
            ButtonStyle { fill: p.accent_soft, text: p.accent_text, font: XS_MEDIUM, border: false, hover: true },
            p,
            Intent::CopyDiagnostics,
        ))
        .child(button("crash-close", "Close", ButtonStyle { hover: false, ..quiet(p.text_secondary) }, p, Intent::Close));
    col()
        .w_full()
        .h_full()
        .padding(18.0)
        .gap(12.0)
        .fill(c(p.bg_app))
        .child(header)
        .child(text(s.dialog.saved_at_line()).font(XS).color(c(p.text_muted)).wrap())
        .child(body)
        .child(actions)
}

fn main() {
    let _ = launch();
    rune::run(AppSpec::<State> {
        setup: Some(setup),
        poll: Some(poll),
        scenes: &[
            ("loaded", |s| s.dialog.report_loaded(Ok("thread 'main' panicked at <redacted>".into()))),
            ("copied", |s| {
                s.dialog.report_loaded(Ok("thread 'main' panicked at <redacted>".into()));
                s.dialog.copied = true;
            }),
        ],
        ..AppSpec::new("MemOS — Crash report", (680.0, 500.0), init, view)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    fn runtime(dark: bool) -> Runtime<State> {
        let mut state = init();
        state.palette = if dark { theme::DARK } else { theme::LIGHT };
        let mut rt = Runtime::new(state, view, (680.0, 500.0), Env { system_dark: dark, scale: 1.0 });
        rt.frame(0.0);
        rt
    }

    fn click(rt: &mut Runtime<State>, key: &str) {
        let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is laid out"));
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(1.0 / 60.0);
    }

    #[test]
    fn lays_out_the_body_and_all_three_buttons() {
        let rt = runtime(true);
        for key in ["crash-report-body", "crash-open-logs", "crash-copy-diag", "crash-close"] {
            assert!(rt.find(key).is_some(), "{key} missing");
        }
        assert!(rt.find("copied").is_none(), "no badge before a copy");
    }

    #[test]
    fn copy_starts_one_background_build() {
        let mut rt = runtime(false);
        click(&mut rt, "crash-copy-diag");
        click(&mut rt, "crash-copy-diag");
        // The worker may already have answered (no `is_pending` check: that races), but the
        // answer only lands through `poll`, so the badge must not show yet.
        assert!(rt.state.dialog.copying && !rt.state.dialog.copied);
        assert!(rt.find("copied").is_none());
    }

    #[test]
    fn open_logs_asks_the_host_to_open_the_log_folder() {
        let mut rt = runtime(true);
        click(&mut rt, "crash-open-logs");
        let requests = rt.take_path_requests();
        assert_eq!(requests.len(), 1, "{requests:?}");
        assert_eq!(requests[0].path, diagnostics::log_dir());
    }

    /// The whole copy flow: press → worker builds the text → `poll` lands it → clipboard + badge.
    /// Writing `rt.state` directly would not re-run the view (as with GPUI without `cx.notify()`);
    /// `Runtime::update` is what the window's waker-driven `poll` path amounts to.
    #[test]
    fn copied_diagnostics_reach_the_clipboard_and_show_the_badge() {
        let mut rt = runtime(true);
        let board = rune::clipboard::memory();
        rt.use_clipboard(&board);
        click(&mut rt, "crash-copy-diag");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while rt.state.diagnostics.is_pending() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        rt.update(|s, tx| {
            assert!(poll(s, 0.0, tx), "the diagnostics answer landed");
        });
        rt.frame(1.0 / 60.0);
        assert!(rt.find("copied").is_some(), "badge shows");
        let text = board.text().expect("diagnostics on the clipboard");
        assert!(text.contains("ui: rune ") && text.contains("last_crash_report: "), "{}", &*text);
    }
}
