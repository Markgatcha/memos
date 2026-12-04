# Releasing MemOS

This runbook covers two release trains:

| Train | Tag | Version source | Ships |
| --- | --- | --- | --- |
| SDK | `vX.Y.Z` (next: `v1.7.0`) | `package.json` (+ every surface `check-versions` gates) | npm `@mem-os/sdk`, PyPI `mem-os-python`, native prebuilds |
| Desktop | `desktop-vX.Y.Z` (next: `desktop-v0.1.0`) | `apps/desktop-gpui/Cargo.toml` | Windows zip, macOS tar.gz, Linux tar.gz + `.deb`, then Flathub |

The trains are separate: `publish.yml`, `publish-pypi.yml`, and
`prebuilds.yml` skip `desktop-v*` releases. `desktop-release.yml` runs only
on `desktop-v*` tags.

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

| Trigger | Result |
| --- | --- |
| Push tag `desktop-vX.Y.Z` | Builds and packages, then creates a **draft** release with `--latest=false` |
| Manual dispatch with `tag` | Rebuilds that tag and replaces the assets on its release |
| Manual dispatch, no `tag` | Builds and packages only. Artifacts are kept for 14 days |
| `apps/desktop-gpui` absent | Prints a notice and skips every job |

The tag must match the `version` in `apps/desktop-gpui/Cargo.toml`, or the run
fails. Assets:

- `memos-desktop-<v>-windows-x64.zip`: portable exe
- `memos-desktop-<v>-macos-arm64.tar.gz`: Apple silicon binary
- `memos-desktop-<v>-linux-x64.tar.gz`, `memos-desktop_<v>_amd64.deb`
- `SHA256SUMS.txt`

```sh
git tag -a desktop-v0.1.0 -m "MemOS Desktop 0.1.0" && git push origin desktop-v0.1.0
```

Download each artifact from the draft and smoke-test it, check the footprint
(below), then publish the draft. The `desktop-v*` guards keep the npm and PyPI
publishers from running.

The binaries are not code-signed. On first launch, Windows SmartScreen shows a
warning. On macOS, run `xattr -d com.apple.quarantine memos-desktop` first.

## 6. Flathub, after the first desktop release

Submit to Flathub once `desktop-v0.1.0` is published. Follow
[`packaging/flatpak/README.md`](https://github.com/Markgatcha/memos/blob/main/packaging/flatpak/README.md): add an icon,
screenshots, and a `<release>` entry, pin the commit, generate
`cargo-sources.json`, run the linter, and open the PR against `flathub/flathub`.

## 7. Footprint targets

Check these on every desktop release and publish the numbers in the release
notes.

| Target | Budget | How to measure |
| --- | --- | --- |
| Installed size | **< 50 MB** | The workflow job summary lists each binary's size and warns above 50 MB. For the `.deb`, check `Installed-Size` (KiB) with `dpkg-deb --info`. For Flatpak, run `flatpak info --show-size io.github.markgatcha.memos` (excluding the runtime) |
| Idle RAM | **< 150 MB** | Launch the app with a typical store, leave it idle for 60 s, then read resident memory. Windows: `(Get-Process memos-desktop).WorkingSet64 / 1MB`. macOS and Linux: `ps -o rss= -p $(pgrep -x memos-desktop)` (KiB). On Linux, `smem -P memos-desktop` (PSS) is more accurate |

Report the measured numbers and the machine they were taken on. If a number is
over budget, record it as a release blocker in
`docs/desktop-v0.1-release-blockers.md` and don't ship with it.

## Deferred

- **macOS:** `.app` bundle, `.dmg`, Developer ID signing, and notarization.
  #93 includes `Info.plist` and `build-dmg.sh` to start from. Also a universal
  (x64 + arm64) build.
- **Windows:** MSI or MSIX installer, and Authenticode signing.
- **Linux:** AppImage, which is kept out of CI because its tooling is fragile.
  Also `.rpm`, and a `.deb` icon (the desktop entry references
  `io.github.markgatcha.memos`, which isn't installed yet).
- **GPUI `app_id`:** set it to `io.github.markgatcha.memos` so Wayland links
  windows to the desktop entry.
- **A release-drafter workflow.**
