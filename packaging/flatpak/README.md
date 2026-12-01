# Flatpak packaging: MemOS Desktop

| File | Purpose |
| --- | --- |
| `io.github.markgatcha.memos.yml` | flatpak-builder manifest (freedesktop 24.08 + rust-stable) |
| `io.github.markgatcha.memos.desktop` | Desktop entry (also shipped in the `.deb`) |
| `io.github.markgatcha.memos.metainfo.xml` | AppStream metadata, used by software centers and Flathub |
| `cargo-sources.json` | **Generated, not committed yet.** Offline crate sources for `cargo` |

The manifest builds `memos-desktop` from `apps/desktop-gpui` at the
`desktop-v0.1.0` tag. Flatpak builds have no network access, so every crate
in `Cargo.lock` must be listed in `cargo-sources.json`.

## Sandbox permissions

| Permission | Why |
| --- | --- |
| `--socket=wayland`, `--socket=fallback-x11`, `--share=ipc` | Window. X11 only when Wayland is not available |
| `--device=dri` | GPU access; GPUI renders through Vulkan |
| `--filesystem=~/.memos:create` | The memory store (`~/.memos/memos.db`) |

There is no network access, because the app is local-first. Two features
need more access than this. Grant it per user:

```sh
# Opt-in crash reports upload over HTTPS:
flatpak override --user --share=network io.github.markgatcha.memos
# Harness setup writes agent config files in your home dir (~/.claude, ~/.codex, ...):
flatpak override --user --filesystem=home io.github.markgatcha.memos
```

Write mode works without an override: the app starts the MCP writer on the
host through the Flatpak portal (`flatpak-spawn --host …`). It needs `npx`
(or a `memos` CLI install) on the **host**, since neither exists inside the
sandbox. Read and search flows never leave the sandbox.

A store that lives outside `~/.memos` (set with `MEMOS_DB` or a saved setting)
needs its own `--filesystem=` override.

## Build and install locally

Requires `flatpak`, `flatpak-builder`, and the Flathub remote.

```sh
flatpak install --user flathub org.freedesktop.Platform//24.08 org.freedesktop.Sdk//24.08 \
  org.freedesktop.Sdk.Extension.rust-stable//24.08

# 1. Generate offline cargo sources from the lockfile (re-run when Cargo.lock changes)
pip install --user aiohttp tomlkit
curl -LO https://raw.githubusercontent.com/flatpak/flatpak-builder-tools/master/cargo/flatpak-cargo-generator.py
python3 flatpak-cargo-generator.py apps/desktop-gpui/Cargo.lock -o packaging/flatpak/cargo-sources.json

# 2. Build and install for the current user
flatpak-builder --user --install --force-clean build-dir packaging/flatpak/io.github.markgatcha.memos.yml

# 3. Run
flatpak run io.github.markgatcha.memos
```

To build your working tree instead of the tag, temporarily replace the `git`
source with:

```yaml
      - type: dir
        path: ../..
```

Lint the manifest and metadata before you open a PR:

```sh
flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest packaging/flatpak/io.github.markgatcha.memos.yml
appstreamcli validate packaging/flatpak/io.github.markgatcha.memos.metainfo.xml
desktop-file-validate packaging/flatpak/io.github.markgatcha.memos.desktop
```

## Flathub submission

Submit **after the first desktop release** (`desktop-v0.1.0` published by
`.github/workflows/desktop-release.yml`). Flathub builds from a pinned tag and
commit, and reviewers expect a public release to point at.

Do these before you submit:

1. **Icon.** Add `apps/desktop-gpui/assets/memos-icon-256.png` (256×256 or
   larger; SVG is better). Until it exists, the manifest skips the icon with a
   warning, and the Flathub linter rejects the build.
2. **Metainfo.** Add a `<screenshots>` block with a stable image URL, and a
   `<release version="0.1.0" date="…"/>` entry for the tag.
3. **Wayland app_id.** Set GPUI's `WindowOptions.app_id` to
   `io.github.markgatcha.memos`. Without it, Wayland compositors don't link the
   window to the desktop entry or its icon.
4. **Runtime.** Check that freedesktop `24.08` is not end-of-life. Flathub
   rejects EOL runtimes. If it is, change `runtime-version` (and the
   rust-stable branch) to the current release.
5. **flatpak-spawn warning.** The linter flags
   `--talk-name=org.freedesktop.Flatpak` as `finish-args-flatpak-spawn-access`.
   Expect a review round about it; the justification is write mode starting
   the MCP writer on the host (documented above). If reviewers reject it,
   write mode degrades to read/search-only inside Flatpak.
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
