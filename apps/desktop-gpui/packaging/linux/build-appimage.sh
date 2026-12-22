#!/usr/bin/env bash
# Run after a native x86_64 Linux release build. No FUSE or root required.
set -euo pipefail
cd "$(dirname "$0")/../../../.."
version=${1:?Pass the desktop release or rehearsal version}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-dev\.[0-9a-f]+)?$ ]] || exit 2
app=apps/desktop-gpui
id=io.github.markgatcha.memos
exe="$app/target/release/memos-desktop"
test -x "$exe"
work=$(mktemp -d)
dir="$work/AppDir"
output="$PWD/dist/memos-desktop-$version-linux-x64.AppImage"
test ! -e "$output"

install -Dm755 "$exe" "$dir/usr/bin/memos-desktop"
install -Dm644 LICENSE "$dir/usr/share/licenses/memos-desktop/LICENSE"
install -Dm644 "packaging/flatpak/$id.desktop" "$dir/usr/share/applications/$id.desktop"
for size in 128 256 512; do
    install -Dm644 "$app/packaging/linux/icons/memos-desktop-$size.png" \
        "$dir/usr/share/icons/hicolor/${size}x${size}/apps/$id.png"
done

# Pin both the packager and the embedded runtime rather than using continuous builds.
fetch() {
    curl -fsSL --retry 3 "$1" -o "$work/$2"
    printf '%s  %s\n' "$3" "$work/$2" | sha256sum --check --strict
}
fetch https://github.com/linuxdeploy/linuxdeploy/releases/download/1-alpha-20251107-1/linuxdeploy-x86_64.AppImage \
    linuxdeploy c20cd71e3a4e3b80c3483cef793cda3f4e990aca14014d23c544ca3ce1270b4d
fetch https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64 \
    runtime 2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
chmod +x "$work/linuxdeploy"
mkdir -p dist
ARCH=x86_64 VERSION="$version" APPIMAGE_EXTRACT_AND_RUN=1 \
    LDAI_OUTPUT="$output" LDAI_RUNTIME_FILE="$work/runtime" \
    "$work/linuxdeploy" --appdir "$dir" --output appimage
test -x "$output"
test -x "$dir/AppRun"
test -s "$dir/$id.desktop"
test -s "$dir/$id.png"

# Exercise the packaged app, not the original binary or the build directory.
cd "$work"
export MEMOS_DESKTOP_HOME="$work/profile" MEMOS_DB="$work/profile/unused.db"
"$output" --appimage-extract-and-run --self-test
"$output" --appimage-extract-and-run --sample --support-report | grep -q 'store: open'
sha256sum "$output"
