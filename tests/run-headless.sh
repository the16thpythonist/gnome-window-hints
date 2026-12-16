#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Runs the extension in a throwaway headless GNOME Shell and drives it with the
# test extension in tests/driver. Your own session and settings are not touched:
# the shell gets its own D-Bus session, settings database, data and runtime dirs.
#
# Screenshots land in tests/out/ (override with OUT=...).
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
UUID=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' "$REPO/metadata.json")
DRIVER_UUID=window-hints-test@the16thpythonist.github.io
OUT=${OUT:-$REPO/tests/out}
TIMEOUT=${TIMEOUT:-120}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/data/gnome-shell/extensions" "$TMP/config" "$TMP/runtime" "$OUT"
chmod 700 "$TMP/runtime"

glib-compile-schemas "$REPO/schemas"
ln -s "$REPO" "$TMP/data/gnome-shell/extensions/$UUID"
ln -s "$REPO/tests/driver" "$TMP/data/gnome-shell/extensions/$DRIVER_UUID"

MODE=user
[ -f /usr/share/gnome-shell/modes/ubuntu.json ] && MODE=ubuntu

cat > "$TMP/session.sh" <<EOF
gsettings set org.gnome.shell enabled-extensions "['$UUID', '$DRIVER_UUID']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
exec gnome-shell --headless --virtual-monitor 1920x1080 --virtual-monitor 1280x720 --virtual-monitor 1280x720 --mode=$MODE --no-x11
EOF

# The environment must be set *before* dbus-run-session: services it starts on
# demand (dconf among them) inherit it. Set inside the session instead, dconf
# would write the test settings into your real settings database.
env -u WAYLAND_DISPLAY -u DISPLAY \
    XDG_DATA_HOME="$TMP/data" XDG_CONFIG_HOME="$TMP/config" XDG_RUNTIME_DIR="$TMP/runtime" \
    WH_DEMO_SOCKET="${WH_DEMO_SOCKET:-}" WH_TEST_UUID="$UUID" WH_TEST_OUT="$OUT" WH_TEST_REPO="$REPO" GSK_RENDERER=cairo \
    timeout "$TIMEOUT" dbus-run-session -- bash "$TMP/session.sh" > "$TMP/shell.log" 2>&1 || true

cp "$TMP/shell.log" "$OUT/shell.log"

if [ ! -f "$TMP/config/dconf/user" ]; then
    echo "ERROR: the test shell did not use its own settings database" >&2
    exit 2
fi

grep -o 'WHTEST .*' "$TMP/shell.log" | sed 's/^WHTEST //' || true

status=0
if grep -q 'needs an allocation' "$TMP/shell.log"; then
    echo "FAIL layout: Clutter reported actors without an allocation"
    status=1
fi
grep -q 'WHTEST FAIL' "$TMP/shell.log" && status=1
grep -q 'WHTEST DONE' "$TMP/shell.log" || { echo "FAIL: the driver did not finish (see $OUT/shell.log)"; status=1; }
grep -E 'JS ERROR|window-hints: ' "$TMP/shell.log" && status=1

[ $status -eq 0 ] && echo "All checks passed. Screenshots: $OUT" || echo "Some checks failed. Log: $OUT/shell.log"
exit $status
