# MemOS 0.0.1 launch preparation

**Goal:** Keep the preview version, make a first run reproducible, and let
readers inspect the work behind the desktop app.

**Architecture:** Keep native browsing independent of Node. Route full SDK
commands only through an explicit handoff. Keep the static ContextCore site
and GitHub guide usable before any public desktop release exists.

**Tech stack:** Rust, GPUI, SQLite, Next.js static export, Playwright.

## Checks

- [x] Verify the new dependencies with release Clippy, tests and the actual Windows binary.
- [x] Exercise the CLI with a sample, an invalid store and an explicit SDK handoff.
- [x] Share primary shortcut bindings between Cmd and Ctrl and extend the CI matrix.
- [x] Separate shareable support information from logs and private diagnostics.
- [x] Verify the article, downloads and navigation at phone, tablet and desktop widths.
- [x] Re-measure before quoting numbers. Do not tag, publish or post.
- [ ] Before public distribution: run CI, then exercise the installers, display
  sessions, shortcuts and real writer against disposable stores on each target
  in [the release checklist](../../releasing.md).
