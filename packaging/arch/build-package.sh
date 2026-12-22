#!/usr/bin/env bash
# Run on a Linux Docker host. Neither container needs access to the checkout.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=${1:?Expected the desktop workflow version}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-dev\.[0-9a-f]+)?$ ]] || exit 2
name="memos-desktop-$version-linux-x64"
work=$(mktemp -d)
mkdir "$work/input" "$work/out"
tar -xzf "dist/$name.tar.gz" -C "$work/input" --strip-components=1 \
    "$name/memos-desktop" "$name/LICENSE"
cp packaging/arch/PKGBUILD "$work/"
cp packaging/flatpak/io.github.markgatcha.memos.{desktop,metainfo.xml} \
   apps/desktop-gpui/packaging/linux/icons/memos-desktop-{128,256,512}.png "$work/input/"

# makepkg must run unprivileged. The clean second image tests declared runtime deps.
docker run --rm -e MEMOS_ARCH_VERSION="$version" -v "$work:/stage" archlinux:base-devel bash -euc '
    useradd -m builder
    cp -R /stage /home/builder/build
    chown -R builder:builder /home/builder/build
    cd /home/builder/build
    runuser -u builder -- makepkg --nodeps --noconfirm
    cp ./*.pkg.tar.zst /stage/out/
'
docker run --rm -v "$work:/stage:ro" archlinux:base bash -euc '
    set -o pipefail
    pacman -Syu --noconfirm --needed desktop-file-utils diffutils
    pacman -U --noconfirm /stage/out/*.pkg.tar.zst
    pacman -Qk memos-desktop
    cmp /stage/input/memos-desktop /usr/bin/memos-desktop
    desktop-file-validate /usr/share/applications/io.github.markgatcha.memos.desktop
    useradd -m tester
    runuser -u tester -- memos-desktop --self-test
    runuser -u tester -- memos-desktop --sample --support-report | grep -q "store: open"
    pacman -R --noconfirm memos-desktop
    test ! -e /usr/bin/memos-desktop
'
cp "$work"/out/*.pkg.tar.zst dist/
