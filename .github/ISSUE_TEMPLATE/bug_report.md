---
name: Bug Report
about: Something in MemOS isn't working as expected
title: "[BUG] "
labels: ["bug", "needs-triage"]
assignees: ""
---

## Describe the Bug

A clear and concise description of what the bug is.

## Steps to Reproduce

1. Initialize MemOS with `...`
2. Call `memory.store(...)` with `...`
3. See error

## Expected Behavior

What you expected to happen.

## Actual Behavior

What actually happened? Include only a redacted error code or excerpt.

```
Paste error output here
```

## Environment

For Desktop: include the installer type, OS, graphics adapter and display
session (e.g. Wayland). Review **Copy diagnostics** or `memos-desktop
--support-report` before sharing. Do not attach a database, raw logs or
`--diagnostics` output; the latter includes local paths and an installation ID.

- **MemOS version**: (e.g. `0.1.0`)
- **Runtime**: Desktop / Rust reader CLI / TypeScript SDK / Python server / SDK CLI
- **Desktop only**: OS version and build, CPU architecture, GPU/driver, package type (MSI, ZIP, DMG, DEB, AppImage, other), Wayland/X11 or remote session
- **Desktop checks**: `--self-test` result; does it reproduce with `--sample` or `--safe-mode` separately?
- **Reviewed `--support-report`**: optional; [platform troubleshooting](https://github.com/Markgatcha/memos/blob/dev/apps/desktop-gpui/docs/USER-GUIDE.md#troubleshooting)
- **Node.js version** (if TS): 
- **Python version** (if Python): 
- **OS**: (e.g. Ubuntu 22.04, Windows 11, macOS 14)
- **SQLite version**: 

## Minimal Reproducible Example

```typescript
// Paste the smallest snippet that reproduces the issue
```

## Additional Context

Any other context, screenshots, or logs that might help.
