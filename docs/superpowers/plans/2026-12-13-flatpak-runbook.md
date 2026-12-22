# MemOS Desktop: Flatpak release runbook

**Direct download update (2026-12-14):** Use the
[GitHub bundle instructions](../../../packaging/flatpak/README.md) for the
current implementation. It stages `git archive HEAD` and `cargo vendor
--locked` before building offline instead of using a tag and
`cargo-sources.json`. The independent human-authored Flathub path is
separate. The package still needs Linux execution and sandbox validation.

[Release checklist](../specs/2026-12-13-memos-desktop.md) | [Task 6](2026-12-13-memos-desktop.md#6-ship-a-flatpak)

**Two different milestones:** a downloadable `.flatpak` can ship with the first GitHub release. A Flathub listing adds store discovery and managed updates after review. Neither is confirmed available today. This is a proposed operator procedure, not a record of a successful Linux build.

## 1. Decide what the sandbox supports

The current `packaging/flatpak/` already has the launcher, MetaInfo, icons referenced from the crate and a manifest. It names runtime `24.08`, references a future tag, leaves the commit commented out and expects `cargo-sources.json`, which was absent when checked. The MetaInfo comments still call for screenshots and release history. The app already sets the matching Wayland ID.

**Recommended first package: an offline reader.** Keep sample, search, list, Today, graph, inspector and read-only review. Offer native DEB/RPM downloads for MCP writes, host integration and harness setup. This is a proposed change: the current manifest grants access to `org.freedesktop.Flatpak`, and `A/src/core/write_bridge.rs` uses `flatpak-spawn --host`. Removing a permission without changing that behavior would leave a broken Write toggle. Here `A/` is `apps/desktop-gpui/`.

- [ ] Check capabilities before activating settings, shortcuts or a restored writer. In Flatpak show "Host writing requires the native app." Do not run host commands, silently change user preferences or ask for blanket home access. No network by default; show the actual update route instead of polling GitHub. Disable unavailable upload options.
- [ ] Keep Wayland, fallback X11, appropriate IPC and graphics access. Prefer a portal-selected **store directory**, not global home access. Verify GPUI's actual picker grants sibling access. Store app settings in the sandbox's per-app directories. Do not imply desktop read-only behavior means an OS-level read-only grant.
- [ ] Prove a live synthetic store is consistent via the [WAL test](#5-test-the-installed-app). If a directory grant does not preserve sibling visibility, locks and refresh, **do not open that live database**. Offer a verified self-contained backup instead. Keep Create/Optimize and backup export unavailable where the destination or companion files cannot be authorized. Rewrite the onboarding choices accordingly.

References: [Flatpak permissions and portals](https://docs.flatpak.org/en/latest/sandbox-permissions.html), [Flathub requirements](https://docs.flathub.org/docs/for-app-authors/requirements), [SQLite WAL, section 5](https://sqlite.org/wal.html#read_only_databases).

## 2. Prepare a Linux builder

Use a fresh x86_64 Linux VM or CI runner, a clean checkout of the approved candidate and a disposable test account. Start in the repository root in Bash. Follow the [distribution setup instructions](https://flatpak.org/setup/) for Flatpak, then install the distro's `flatpak-builder`, Git, Python 3 and Poetry 2. Keep the commands in one shell.

- [ ] Check branch availability. [Freedesktop 26.08](https://discourse.flathub.org/t/freedesktop-sdk-26-08-0-released/12725) is the proposed baseline, not a claim that this crate compiles against it. [Runtime branches have a two-year lifecycle](https://docs.flathub.org/docs/for-app-authors/runtimes). Confirm all three matching refs and no EOL notices before freezing the branch.

```bash
set -euo pipefail
root="$(git rev-parse --show-toplevel)"
sha="$(git rev-parse HEAD)"
id=io.github.markgatcha.memos
branch=26.08
test "$(flatpak --default-arch)" = x86_64
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
for ref in org.freedesktop.Platform org.freedesktop.Sdk org.freedesktop.Sdk.Extension.rust-stable; do
  flatpak remote-info --user flathub "$ref//$branch"
  flatpak install --user -y flathub "$ref//$branch"
done
flatpak install --user -y flathub org.flatpak.Builder
printf 'Candidate: %s\n' "$sha"
```

- [ ] Record `flatpak --version`, `flatpak-builder --version`, SDK commits, the crate version and candidate SHA. If a ref is missing, stop and choose one supported matching set. Confirm the Rust extension can build the pinned GPUI version and bundled SQLite. A successful native Linux build does not prove SDK dependencies are present.

## 3. Prepare sources without a circular tag dependency

**Human maintainer step.** Read [Flathub's generative AI policy](https://docs.flathub.org/docs/for-app-authors/requirements#generative-ai-policy) before planning a submission. A Flathub manifest must not contain AI-generated or AI-assisted content. Establish the provenance of the existing file; if needed, independently author a compliant manifest using upstream documentation. Do not turn this guide into submission text. Disclose any included generated material as required. The maintainer must handle the submission and review conversation personally.

- [ ] Use a fresh staging directory, outside the checkout, containing the maintainer-prepared `io.github.markgatcha.memos.yml`. For rehearsal use the reachable full candidate commit, not the not-yet-created `desktop-v*` tag. Check that the actual remote source matches `sha`. Do not build from a dirty home directory. Preserve the repo-root source layout: the crate is nested and accesses `../../packaging/flatpak/`.
- [ ] Ensure the desktop ID, executable, icon names, MetaInfo ID and launcher agree. Include an accurate release date/version, license, content rating and stable HTTPS screenshots of the real app with synthetic content. Validate the copy **actually installed by the build**. See [MetaInfo guidance](https://docs.flathub.org/docs/for-app-authors/metainfo-guidelines).
- [ ] Obtain a reviewed, revision-pinned checkout of [flatpak-builder-tools](https://github.com/flatpak/flatpak-builder-tools/blob/master/cargo/README.md) outside the project. Set `TOOLS` to its absolute path and `STAGE` to the staging directory. Generate the offline crate inventory from the exact candidate lockfile. Regenerate on every lockfile change; save the generator revision and output hash with build evidence.

```bash
: "${TOOLS:?Set TOOLS to the checkout of flatpak-builder-tools}"
: "${STAGE:?Set STAGE to the fresh packaging directory}"
manifest="$STAGE/$id.yml"
test -f "$manifest"
git -C "$TOOLS" rev-parse HEAD
(
  cd "$TOOLS/cargo"
  poetry install --no-root
  poetry run python3 flatpak-cargo-generator.py \
    "$root/apps/desktop-gpui/Cargo.lock" -o "$STAGE/cargo-sources.json"
)
sha256sum "$root/apps/desktop-gpui/Cargo.lock" "$STAGE/cargo-sources.json"
```

The current module uses `CARGO_HOME=/run/build/memos-desktop/cargo` and a nested crate working directory. If offline Cargo cannot find a crate, check the generated config location, dependency inventory and lockfile match before blaming the network. Do not enable network during compilation.

## 4. Build, lint and bundle

- [ ] Start with unused `build`, `download` and `repo` paths under staging. Fetch sources once, then prove a fresh build can run with downloads disabled. `stable` below is the bundle branch; verify the exported branch rather than guessing if the manifest overrides it.

```bash
cd "$STAGE"
flatpak-builder --user --download-only download "$manifest"
flatpak-builder --user --sandbox --disable-download --default-branch=stable \
  --repo=repo build "$manifest"
test -x build/files/bin/memos-desktop
test -f "build/files/share/applications/$id.desktop"
flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest "$manifest"
flatpak run --command=flatpak-builder-lint org.flatpak.Builder appstream \
  "build/files/share/metainfo/$id.metainfo.xml"
flatpak run --command=flatpak-builder-lint org.flatpak.Builder repo repo
flatpak build-bundle repo "$id.flatpak" "$id" stable \
  --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo
sha256sum "$id.flatpak"
```

- [ ] Require all three lints to pass. Inspect `build/metadata` and the resolved source commit in `build/files/manifest.json`. Verify the bundle and runtime are x86_64. Attach the versioned bundle and its hash through the same release job as the native packages. Do not include private symbol files. See [builder flags](https://docs.flatpak.org/en/latest/flatpak-builder-command-reference.html) and [single-file bundles](https://docs.flatpak.org/en/latest/single-file-bundles.html).

## 5. Test the installed app

On a second machine with Flatpak set up, transfer only the bundle and checksum. Verify the hash against the staging record. The **first install can require internet for the runtime**; the installed reader should work offline. The commands assume the local bundle filename below.

```bash
id=io.github.markgatcha.memos
sha256sum "$id.flatpak"
flatpak install --user "./$id.flatpak"
flatpak info --user --show-permissions "$id"
flatpak run "$id" --self-test
flatpak run "$id" --support-report
flatpak run "$id"
```

- [ ] No `home`/`host` grants, broad host command access or network by default. Test sample -> search -> graph -> inspector -> exit with no Node and no connection. Confirm desktop menu launch, icon grouping, safe report, font scaling, clipboard and file chooser on GNOME Wayland, KDE Wayland and X11.
- [ ] **WAL test:** use a host-side synthetic database with a writer held open and automatic checkpoints disabled. Commit a known new memory, verify it is visible on the host, then open the selected folder in the reader. Verify that memory and a second live commit appear. Revoke the grant and reopen: require an access prompt, not a stale or empty store. Never copy only the live `.db` or use `immutable=1` on a changing store.
- [ ] On disposable accounts verify a newer bundle preserves settings and store selection, then test uninstall/reinstall without deleting user data. Check the host store after each step. Test migration to the Flathub remote separately; a direct bundle is not automatically subscribed to Flathub updates.

## 6. After the public tag

- [ ] Have a human maintainer verify the public release tag resolves to the tested commit and review the complete [submission requirements](https://docs.flathub.org/docs/for-app-authors/submission). Rebuild from the public source, run `flatpak run --command=flathub-build org.flatpak.Builder --install "$manifest"` in a fresh staging area, lint again and explain every permission during human review. Do not rely on lint alone for permission approval.
- [ ] Only after acceptance and a successful clean install, put these commands on the download page for users who already have the Flathub remote:

```bash
flatpak install flathub io.github.markgatcha.memos
flatpak run io.github.markgatcha.memos
flatpak update io.github.markgatcha.memos
```

Until then, link the tested `.flatpak` download, explain the runtime prerequisite and manual update path, and offer the native packages for users who need host integrations.
