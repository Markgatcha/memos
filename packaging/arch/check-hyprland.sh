#!/usr/bin/env bash
# Run inside an Omarchy desktop session. Only query the disposable sample's PID.
set -euo pipefail
for tool in hyprctl jq memos-desktop; do
    command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
: "${WAYLAND_DISPLAY:?Run this check in a Wayland session}"
profile=$(mktemp -d)
export MEMOS_DESKTOP_HOME="$profile" MEMOS_DB="$profile/unused.db"
memos-desktop --sample --support-report | grep -q 'store: open'
memos-desktop --sample --allow-multiple &
pid=$!
for ((attempt=0; attempt<60; attempt++)); do
    kill -0 "$pid" 2>/dev/null || break
    if hyprctl clients -j | jq -e --argjson pid "$pid" '
        any(.[]; .pid == $pid and .mapped == true and .xwayland == false
            and .class == "io.github.markgatcha.memos")
    ' >/dev/null; then
        echo 'PASS: native Wayland sample mapped with the MemOS app ID.'
        echo 'Try Graph > 3D Preview, then close the sample.'
        wait "$pid"
        exit 0
    fi
    sleep 0.25
done
echo 'No matching native Wayland window. Check session, Vulkan and app ID. Close any remaining sample window.' >&2
exit 1
