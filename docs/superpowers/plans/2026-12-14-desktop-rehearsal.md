# MemOS Desktop: Windows rehearsal and remaining gates

December 14, 2026. Target: a release candidate on January 8, 2027. This
is a local preview, not a tag, public release or promise of compatibility.
The checkout is `dev` at `983dee9` plus uncommitted work. That commit alone
does not reproduce these results. Use the [full checklist](2026-12-13-memos-desktop.md)
for the acceptance requirements.

## Try the preview

From `apps/desktop-gpui` in PowerShell:

```powershell
.\target\candidate\release\memos-desktop.exe --sample
```

Select Graph, then 3D Preview. Select the newer, red-outlined `pnpm` note.
Focus should preserve its conflict and lockfile link. Drag to orbit, use
Shift-drag to pan and `0` to reset. Open should show the note and its
contradicting `npm` guide. Return to 2D or exit the sample.

Use the portable ZIP for a first look. The ZIP, per-user MSI and
`SHA256SUMS.txt` are local build products under `target/preview-windows-x64`.
Neither Windows package is signed. Do not distribute this internal version
or install it over an older tester's build.

## Evidence from this host

- [x] **Automated checks:** release Clippy with warnings denied, rustfmt,
  160 library tests, eight diagnostics/recovery/sandbox tests, two smoke
  tests, all 12 self-test checks and four version validator cases passed.
  A separate CLI-only build ran 99 library tests; these overlap the GUI
  library suite. The two smoke tests do not measure 3D frame times.
- [x] **Version:** Cargo and macOS short version agree on `0.0.1`, which the
  desktop changelog calls an internal preview. Local tag `desktop-v0.1.0`
  exists; no remote `desktop-v*` tags were returned. PR #127 is open.
  The workflow metadata step accepted a PR with a tag-like branch name
  and a no-tag rehearsal; it rejected `desktop-v0.0.1` and a mismatched tag.
- [x] **First run:** CUA created an empty, disposable store and found
  Explore sample on the revised picker. The new window showed 16 synthetic
  memories, one conflict, and Sample / Read-only. Closing it left the
  original picker available. The final extracted ZIP also showed a
  read-only health check instead of integration setup in an empty safe-mode store.
- [x] **Diagnostics:** CUA opened the palette, searched for diagnostics
  and invoked Copy diagnostics. The notification appeared. Automated tests
  verified the report excludes seeded identifiers and paths. Raw local
  `--diagnostics` is not suitable for posting.
- [x] **Recovery:** an invalid settings file led to the safe-mode picker
  without an explicit flag. CUA opened the empty store read-only. The
  damaged settings survived close. A missing file still means first run.
- [x] **Backups:** exercised the SQLite backup of a live WAL fixture,
  manifest checks, reopening a matching snapshot and rejection of a
  mismatched manifest. No destructive restore was attempted.
- [x] **Atlas:** CUA switched projection, picked the current decision,
  focused its neighborhood, rotated the scene, switched back to 2D and
  inspected the expected memory and source. The projection test covers
  overlapping nodes, unknown dates and layout-only versus stored edges.
- [x] **Windows packaging:** built an unsigned ZIP and MSI. The WiX file
  table contained only `memos-desktop.exe`. ICE91 is expected for a
  per-user-only install. ZIP CRC, extracted EXE hash, portable self-test
  and both package checksums passed. These are not an install,
  upgrade, repair or uninstall test.
- [x] **Cross-platform preparation:** linted both workflows, parsed the
  packaging shell scripts and XML, verified matching app IDs, and checked
  the generated Flatpak source selection and scoped permission list.
  These are static checks, not Mac or Linux build results.

## Remaining schedule

| Target | Gate |
| --- | --- |
| Dec 16 | Review the existing uncommitted changes with the maintainer. Reconcile PR #127 and choose a version higher than `0.1.0`. Update all release metadata together. |
| Dec 19 | Rehearse on a reviewed commit without a tag. Check all native packages, checksums and free runner/storage limits. Resolve any unrelated CI failures separately. |
| Dec 22 | Clean Windows account: test per-user install, earlier-version upgrade, downgrade refusal, repair and uninstall while preserving a synthetic store. Test the ZIP outside the build tree. |
| Dec 26 | Apple silicon: mount the ad-hoc DMG, check bundle and icon, and document Gatekeeper behavior on a clean Mac. Do not claim notarization. |
| Dec 29 | Linux: build and install DEB, RPM, tar, Flatpak and Omarchy/Arch packages. Test X11, Wayland, portal access, offline sample, WAL and host-writer refusal. Follow the [sandbox runbook](2026-12-13-flatpak-runbook.md). |
| Jan 2 | Restore a backup to a new location and compare content and relationships. Exercise the optional writer with a local test MCP implementation. Verify denied and corrupt-store cases. |
| Jan 5 | Qualify 3D on real hardware with dense graphs, frame timings, keyboard and reduced motion. Check high DPI, screen readers and light/dark contrast. Keep 2D as the default. |
| Jan 8 | Decide go/no-go using the full checklist. Require maintainer approval before tagging or publishing. Keep the Mac release a preview unless Developer ID and notarization are verified. |

### AppImage acceptance

- [ ] Confirm the dedicated Linux build produces one x86_64 AppImage and
  runs the packaged self-test and offline sample report without FUSE.
- [ ] Verify the [download instructions](../../desktop-app.md#portable-linux-appimage)
  and SHA-256 on an older supported Ubuntu installation, Fedora and Omarchy.
  Test normal launch and `--appimage-extract-and-run` without root.
- [ ] Check first-run sample, file picker and Atlas on Wayland and X11.
  Record the glibc version and GPU driver, including any missing libraries.

### Omarchy acceptance

- [ ] Confirm the release job builds the Arch package, installs it on a fresh
  Arch image, runs self-test and sample checks, and removes it successfully.
- [ ] On Omarchy x86_64, follow the [install guide](../../desktop-app.md#omarchy-and-arch-linux).
  Run `bash packaging/arch/check-hyprland.sh` from the checkout with `jq`
  installed. Confirm the sample maps as native Wayland, not XWayland.
- [ ] Check launcher icon, tiled resizing, fractional scaling, clipboard,
  file picker, graph orbit, selection and return to 2D. Verify upgrade and
  removal preserve a disposable store. Record GPU and Omarchy version.

The direct Linux bundle is distinct from a Flathub submission. No paid
certificate or service is required for this rehearsal. Retain the unsigned
preview labels and source-build alternative where OS policies prevent launch.
