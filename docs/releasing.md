# Releasing MemOS

This runbook covers two release trains:

| Train | Tag | Version source | Ships |
| --- | --- | --- | --- |
| SDK | `vX.Y.Z` (next: `v1.7.0`) | `package.json` (+ every surface `check-versions` gates) | npm `@mem-os/sdk`, PyPI `mem-os-python`, native prebuilds |
| Desktop | `desktop-vX.Y.Z` (`0.0.1` is rehearsal only) | `apps/desktop-gpui/Cargo.toml` | Windows MSI/ZIP, macOS DMG/tar, Linux Flatpak/DEB/RPM/tar |

The trains are separate: `publish.yml`, `publish-pypi.yml`, and
`prebuilds.yml` skip `desktop-v*` releases. Packaging PRs rehearse without
signing credentials or a release upload.

## 1. Merge the open PR chain into `dev`

Merge in this order. Rebase each PR on `dev` after the previous one lands, and
wait for CI to pass before you merge.

1. **#114**: store backup/restore safety, memfs hardening, desktop CLI parity.
2. **#116**: the 13 requested features. It edits `publish.yml`, so if it
   conflicts with the `desktop-v*` guard, keep both changes.
3. **#117**: desktop perf (smaller binary, faster startup). It is marked
   WIP; finish or split it first.
4. **Diagnostics and CI**: **#120** (local-only diagnostics, `memos doctor`)
   and **#119** (PR-checker gates, Windows desktop job, workflow lint).
   Merge #119 last so its gates run against the final tree.

#114 and #117 both edit `CHANGELOG.md` and `apps/desktop-gpui/CHANGELOG.md`.
When you resolve conflicts, keep every entry under `## [Unreleased]`. Step 3
moves them into the release section.

> **Overlap to settle before the first desktop release:** open PR **#93**
> (per-OS packaging) adds a second Flatpak manifest under
> `apps/desktop-gpui/packaging/` with the ID `io.github.Markgatcha.memos`
> (capital M), plus PNG icons, a macOS `Info.plist`, and a dmg script. Choose
> one manifest and one ID casing. **A Flathub app ID cannot change after
> publication.** Keep #93's icons and dmg script either way.

## 2. Promote `dev` to `main`

Open a `dev` → `main` PR and merge it once CI passes. Releases are tagged on
`main`.

## 3. Bump versions and consolidate the changelog

Run this from a release branch off `main`:

```sh
git switch -c release/v1.7.0 origin/main
node scripts/prepare-release.mjs 1.7.0 --dry-run   # preview the changes
node scripts/prepare-release.mjs 1.7.0             # or: npm run release:prepare -- 1.7.0
git diff --stat
```

The script does the following:

- Bumps `package.json`, `package-lock.json`, `pyproject.toml`, `uv.lock`,
  `memos/__init__.py`, `server.json`, all plugin and marketplace manifests,
  the pinned `@mem-os/sdk@X.Y.Z` MCP args, the README release-status line,
  `llms.txt`, and the Dify OpenAPI spec.
- Moves everything under `## [Unreleased]` into `## [1.7.0] - <today>`. It
  leaves an empty `[Unreleased]` above and updates the compare links in the
  footer. It does not write entries. If `[Unreleased]` is empty, the script
  stops.
- Runs `scripts/check-versions.mjs` as the final gate.

Then edit the new section by hand. Merge duplicate `### Added` and `### Changed`
headings, and drop entries for work that was reverted. Commit the result as
`Release v1.7.0`, open a PR to `main`, and merge it.

The desktop version does not change here. To bump it, edit
`apps/desktop-gpui/Cargo.toml` and `apps/desktop-gpui/CHANGELOG.md` directly,
then refresh the lockfile — `memos-desktop` records its own version in
`Cargo.lock`, and the release workflow builds with `--locked`:

```sh
cd apps/desktop-gpui && cargo check   # rewrites Cargo.lock with the new version
```

## 4. Tag and publish the SDK release

```sh
git switch main && git pull
git tag -a v1.7.0 -m "MemOS 1.7.0"
git push origin v1.7.0
```

Create the GitHub release from the tag and use the new CHANGELOG section as
the notes:

```sh
gh release create v1.7.0 --title "MemOS 1.7.0" --notes-file <(sed -n '/^## \[1.7.0\]/,/^## \[/p' CHANGELOG.md | sed '$d')
```

These workflows run automatically when the release is **published**:

| Workflow | Does |
| --- | --- |
| `publish.yml` | Publishes `@mem-os/sdk` to npm |
| `publish-pypi.yml` | Builds sdist and wheel, then publishes `mem-os-python` to PyPI (environment `pypi`) |
| `prebuilds.yml` | Builds native bindings and attaches them to the release |

**Release drafter:** `.github/release-drafter.yml` exists, but no workflow on
`dev` runs it, and neither does any PR in the chain. Until one is added, the
notes come from the CHANGELOG as shown above. To add it, create a workflow
that runs `release-drafter/release-drafter@v6` on push to `main`.

Verify the release:

```sh
npm view @mem-os/sdk version          # 1.7.0
pip index versions mem-os-python      # 1.7.0 listed
gh release view v1.7.0 --json assets --jq '.assets[].name'
```

## 5. Desktop release: artifacts

`.github/workflows/desktop-release.yml` builds `memos-desktop` on Windows,
macOS, and Linux.

For a preview, select **Desktop release**, choose the reviewed `dev`
revision and leave `tag` blank. Only committed files on the remote branch
are included. Before doing this, rehearse locally from the repository root:

```sh
python -B scripts/check_desktop_release.py
cargo run --locked --release --manifest-path apps/desktop-gpui/Cargo.toml --bin memos-desktop -- --self-test
```

The self-test runs Recall Lab against the real sample schema, including
full-text search and both sides of the install conflict. For each packaged
build, also open `--sample`, compare the two sources and use **Try Recall
Lab** to set a baseline, mute the old npm note and inspect **Show changes**.
Expect one removal and the pnpm decision to remain. Close and reopen the
lab to check that the baseline is gone.

| Trigger | Result |
| --- | --- |
| Push tag `desktop-vX.Y.Z` | Builds and packages, then creates a **draft** release with `--latest=false` |
| Manual dispatch with `tag` | Rebuilds the tag; refuses to replace a published release |
| Packaging PR or manual dispatch, no `tag` | Rehearsal only. Artifacts are kept for two days |
| `apps/desktop-gpui` absent | Prints a notice and skips every job |

The tag must match the `version` in `apps/desktop-gpui/Cargo.toml`, or the run
fails. Assets:

- Windows x64: per-user `.msi` and portable `.zip`
- macOS arm64: `.dmg` preview and developer `.tar.gz`
- Linux x86_64: portable `.AppImage`, offline-reader `.flatpak`, native `.deb`, `.rpm`, Omarchy/Arch `.pkg.tar.zst` and `.tar.gz`
- `SHA256SUMS.txt`

Portable ZIP and tar archives include the native `memos-read` CLI next to the
GUI, license, README, desktop changelog, design notes and illustrated guides.
Open `docs/USER-GUIDE.md` offline and verify the screenshots and link to
`DEBUGGING.md`. Check `memos-read --sample count` returns 16.
On real Windows 10 and 11 machines, Apple silicon, Ubuntu and Debian, test
install, sample, `R`, `Mod+K`, `Mod+1` through `Mod+4`, `Mod+,`, safe mode,
and uninstall. Use Cmd on macOS and Ctrl elsewhere. Record OS build, package,
architecture, display server and driver. Hosted Windows runners are Windows
Server, not evidence for either consumer Windows version. Debian's headless
check does not exercise graphics. Record any untested targets explicitly.

The native desktop and portable CLI use `0.0.1` for the requested local
preview. This does not change the SDK version. Use a separate portable
directory rather than installing over a `0.1.x` build. Before tagging,
check prior tester installs and the local `desktop-v0.1.0` tag. Do not reuse tags. Run
`python scripts/check_desktop_release.py --tag desktop-vX.Y.Z --highest A.B.C`
with the proposed tag and highest previously distributed version (omit
`--highest` only if none was distributed). The tag job enforces a minimum
of greater than `0.1.0` based on desktop changelog history. Advance that
floor after each public release. A local rehearsal is not proof that an
upgrade will work. Require explicit maintainer approval to tag.

Download each artifact from the draft and smoke-test it, check the footprint
(below), then publish the draft. The `desktop-v*` guards keep the npm and PyPI
publishers from running.

**Zero-budget track:** drafts start as prereleases. Assume unsigned Windows
packages and ad-hoc-signed, unnotarized Mac previews unless verified otherwise.
SmartScreen or Gatekeeper may prevent launch. Offer a source build rather than
asking people to disable OS protections. Creating a DMG is free. Apple
[Developer Program membership](https://developer.apple.com/programs/whats-included/)
normally costs USD 99/year and is needed for Developer ID notarization.
The workflow needs no signing subscription or purchase for preview builds.
Use only standard public-repo runners; check storage quotas before dispatch.

## 6. Flathub, after the first desktop release

The direct bundle is not a Flathub listing. See the
[Flatpak runbook](superpowers/plans/2026-12-13-flatpak-runbook.md) for the
clean-machine tests and human-only distribution requirements. Do not
submit the GitHub bundle recipe to Flathub.

## 7. Footprint targets

Check these on every desktop release and publish the numbers in the release
notes.

| Target | Budget | How to measure |
| --- | --- | --- |
| Installed size | **< 50 MB** | The workflow job summary lists each binary's size and warns above 50 MB. For the `.deb`, check `Installed-Size` (KiB) with `dpkg-deb --info`. For Flatpak, run `flatpak info --show-size io.github.markgatcha.memos` (excluding the runtime) |
| Idle RAM | **< 150 MB** | Launch the app with a typical store, leave it idle for 60 s, then read resident memory. Windows: `(Get-Process memos-desktop).WorkingSet64 / 1MB`. macOS and Linux: `ps -o rss= -p $(pgrep -x memos-desktop)` (KiB). On Linux, `smem -P memos-desktop` (PSS) is more accurate |

Report the measured numbers and the machine they were taken on. If a number is
over budget, open a blocking issue and do not ship with it.

## Optional signing secrets

- **macOS:** requires a signing identity installed on the runner, not just its
  name. If membership is already available, configure
  `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_TEAM_ID`, and
  `APPLE_APP_PASSWORD` to enable Developer ID signing and notarization.
- **Windows:** `.msi` and `.zip` build automatically in CI; configure
  `WINDOWS_SIGN_CERT_BASE64` and `WINDOWS_SIGN_CERT_PASSWORD` to enable
  Authenticode signing.
- **Linux:** the AppImage job builds on Ubuntu 22.04 separately from the
  24.04 native packages to reduce the glibc requirement. The packager
  verifies pinned linuxdeploy and runtime hashes. Rehearse with
  `bash apps/desktop-gpui/packaging/linux/build-appimage.sh X.Y.Z` from
  the repository root after a native Linux release build. Verify both
  [launch paths](desktop-app.md#portable-linux-appimage) on clean machines
  before claiming distribution compatibility.
