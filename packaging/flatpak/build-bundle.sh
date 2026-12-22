#!/usr/bin/env bash
# Direct-download builds use the exact checked-out commit, including before tagging.
set -euo pipefail
cd "$(dirname "$0")/../.."
id=io.github.markgatcha.memos
root=$PWD
version=${1:-$(sed -n 's/^version = "\(.*\)"$/\1/p' apps/desktop-gpui/Cargo.toml | head -1)}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-dev\.[0-9a-f]+)?$ ]]
test "$(flatpak --default-arch)" = x86_64
work=$(mktemp -d)
echo "Flatpak staging directory: $work"
mkdir "$work/source"
git archive HEAD apps/desktop-gpui packaging/flatpak LICENSE | tar -x -C "$work/source"
cd "$work"

# Only dependency acquisition uses the network. Build the crate fully offline.
(
  cd source/apps/desktop-gpui
  mkdir -p .cargo
  cargo vendor --locked vendor > ../cargo-config.toml
  mv ../cargo-config.toml .cargo/config.toml
)
python3 - "$id" "$(git -C "$root" rev-parse HEAD)" <<'PY'
import pathlib
import sys
import yaml

name = sys.argv[1] + ".yml"
recipe = yaml.safe_load((pathlib.Path("source/packaging/flatpak") / name).read_text())
module, = recipe["modules"]
module["sources"] = [{"type": "dir", "path": "source"}]
recipe["build-options"]["env"]["MEMOS_BUILD_SHA"] = sys.argv[2]
pathlib.Path(name).write_text(yaml.safe_dump(recipe, sort_keys=False))
PY
flatpak-builder --user --sandbox --disable-download --default-branch=stable \
  --repo=repo build "$id.yml"
test -x build/files/bin/memos-desktop
test -s "build/files/share/applications/$id.desktop"
test -s "build/files/share/metainfo/$id.metainfo.xml"
desktop-file-validate "build/files/share/applications/$id.desktop"
mkdir -p "$root/dist"
out="$root/dist/memos-desktop-$version-linux-x64.flatpak"
flatpak build-bundle repo "$out" "$id" stable \
  --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user --noninteractive "$out"
flatpak info --user --show-permissions "$id"
flatpak run "$id" --sample --support-report | grep -q 'store: open'
sha256sum "$out"
