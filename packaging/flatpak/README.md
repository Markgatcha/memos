# Flatpak packaging: MemOS Desktop

| File | Purpose |
| --- | --- |
| `io.github.markgatcha.memos.yml` | Direct-bundle template (Freedesktop 26.08 + rust-stable) |
| `io.github.markgatcha.memos.desktop` | Desktop entry (also shipped in the `.deb`) |
| `io.github.markgatcha.memos.metainfo.xml` | AppStream metadata, used by software centers and Flathub |
| `build-bundle.sh` | Stage the checked-out commit and locked dependencies; build, install and smoke-test on a disposable Linux runner |

## Install a published bundle

Once a tested bundle is available, check its SHA-256 against the release
checksums, then open the `.flatpak` in a software center or run:

```sh
flatpak install --user ./memos-desktop-VERSION-linux-x64.flatpak
flatpak run io.github.markgatcha.memos --sample
```

Replace `VERSION` with the downloaded version. The initial runtime download
needs internet. Browsing does not. This is not a Flathub listing.

## Sandbox permissions

| Permission | Why |
| --- | --- |
| `--socket=wayland`, `--socket=fallback-x11`, `--share=ipc` | Window. X11 only when Wayland is not available |
| `--device=dri` | GPU access; GPUI renders through Vulkan |
| `--filesystem=~/.memos:ro` | Read the default store and existing SQLite WAL/SHM files |

The reader has no network, host spawning or unrestricted home access. For
editing, harness setup or creating a personal store use a native package.
For another location try Browse. If a portal supplies only the main file
of a live WAL database, use a self-contained backup instead. Never delete
SQLite sidecars or copy just the main file of a live store.

## Build and install locally

Use a disposable x86_64 Linux account with Flatpak, flatpak-builder, Git,
Cargo, Python 3 + PyYAML, desktop-file-utils, dbus-x11 and a user Flathub
remote. The script installs the candidate for this user. It takes source from
`git archive HEAD`, not uncommitted edits. It fetches dependencies during
staging with `cargo vendor --locked`, then builds without downloads.

```sh
flatpak install --user flathub org.freedesktop.Platform//26.08 org.freedesktop.Sdk//26.08 \
  org.freedesktop.Sdk.Extension.rust-stable//26.08
bash packaging/flatpak/build-bundle.sh
flatpak run io.github.markgatcha.memos --sample
```

On a headless machine or CI runner, wrap the build in a private session bus
so `flatpak run` can reach the sandbox:

```sh
dbus-run-session -- bash packaging/flatpak/build-bundle.sh
```

The `Flatpak (offline reader)` job in `.github/workflows/desktop-release.yml`
runs that command on `ubuntu-24.04` for packaging PRs and release rehearsals.

Validate the installed permissions and metadata; also run the manual
[store tests](../../docs/superpowers/plans/2026-12-13-flatpak-runbook.md).

```sh
flatpak info --user --show-permissions io.github.markgatcha.memos
appstreamcli validate packaging/flatpak/io.github.markgatcha.memos.metainfo.xml
desktop-file-validate packaging/flatpak/io.github.markgatcha.memos.desktop
```

## Flathub submission

This AI-assisted recipe is only for local and GitHub bundles. **Do not
submit it to Flathub.** After a public release a human maintainer must
independently author and manage a separate submission under the
[current policy](https://docs.flathub.org/docs/for-app-authors/submission/).

For that independent packaging effort:

1. Verify the 128, 256 and 512 px icons, desktop ID and Wayland integration.
2. Add real screenshots and a dated release entry only when publicly available.
3. Confirm the runtime and matching Rust SDK extension are supported.
4. Keep the reader isolated from the host and network.
5. Use the Flathub offline dependency generator for the human-authored manifest.
6. **Pin the source.** Add `commit: <sha>` under the `tag:` in the manifest,
   and generate `cargo-sources.json` from that tag's `Cargo.lock`.
7. Confirm that `flatpak-builder-lint` passes and that the app builds and runs
   locally from the manifest.

Then:

1. Fork <https://github.com/flathub/flathub> and branch from `new-pr`.
2. Add the manifest, `cargo-sources.json`, and any patches at the repository
   root. The desktop entry and metainfo are installed from the source tree.
3. Open a PR against `flathub/flathub:new-pr` titled
   `Add io.github.markgatcha.memos`, and answer the review checklist.
4. Flathub verifies the `io.github.markgatcha` ID against the GitHub account
   that owns `github.com/Markgatcha`.
5. After merge, Flathub creates `flathub/io.github.markgatcha.memos`. Every
   later release is a PR there that bumps `tag`, `commit`, and
   `cargo-sources.json`, and adds a `<release>` entry.
