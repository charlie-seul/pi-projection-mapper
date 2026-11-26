#!/usr/bin/env bash
# Launch Chromium fullscreen on the projector output.
# Usage: scripts/kiosk.sh [url] [slot]   (default http://localhost:3000/output.html, slot 1)
# Slot = which output this Chromium drives (1 or 2). It only changes the profile directory and the
# Wayland app_id (projection-mapper-<slot>), which the compositor uses to put the window on its output
# (see scripts/labwc-rc.xml). Slot 1 keeps the original profile directory.
URL="${1:-http://localhost:3000/output.html}"
SLOT="${2:-1}"
# EXPERIMENTAL span mode: when data/span exists (written by the server while span is on), both outputs load their
# half of the wide canvas from the port-1 server instead of their own page.
APPDIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$APPDIR/data/span" ]; then
  case "$SLOT" in
    1) URL="http://localhost:3000/output.html?view=left" ;;
    2) URL="http://localhost:3000/output.html?view=right" ;;
  esac
fi
PROFILE="${HOME}/.config/projection-mapper-chromium"
[ "$SLOT" != "1" ] && PROFILE="${PROFILE}-${SLOT}"

# Started from systemd (no desktop session env): find the compositor's Wayland socket ourselves.
: "${XDG_RUNTIME_DIR:=/run/user/$(id -u)}"; export XDG_RUNTIME_DIR
if [ -z "${WAYLAND_DISPLAY:-}" ]; then
  for _ in $(seq 1 60); do
    sock="$(ls "$XDG_RUNTIME_DIR"/wayland-[0-9]* 2>/dev/null | grep -v '\.lock$' | head -n1)"
    [ -n "$sock" ] && { WAYLAND_DISPLAY="$(basename "$sock")"; export WAYLAND_DISPLAY; break; }
    sleep 1
  done
fi
BROWSER="$(command -v chromium-browser || command -v chromium || true)"
[ -z "$BROWSER" ] && { echo "chromium not found (sudo apt install chromium-browser)"; exit 1; }

# Audio: optional per-display output chosen in the control UI (data/audio-sink for slot 1, data<slot>/audio-sink
# otherwise). Chromium follows PULSE_SINK; if the device is not there (e.g. HDMI display not connected yet)
# wait a little, then fall back to the system default rather than starting silent.
SINKFILE="$APPDIR/data$([ "$SLOT" = "1" ] || echo "$SLOT")/audio-sink"
if [ -s "$SINKFILE" ] && command -v pactl >/dev/null 2>&1; then
  want="$(head -n1 "$SINKFILE")"
  for _ in $(seq 1 20); do
    if pactl list short sinks 2>/dev/null | cut -f2 | grep -qxF "$want"; then export PULSE_SINK="$want"; break; fi
    sleep 1
  done
  [ -z "${PULSE_SINK:-}" ] && echo "kiosk: audio output '$want' not found, using the system default" >&2
fi

# Wait for the server so we don't start on an error page.
BASE="${URL%%\?*}"
for _ in $(seq 1 60); do curl -fs "${BASE%/output.html}/api/state" >/dev/null && break; sleep 1; done

# Pi OS Bookworm/Trixie run labwc (Wayland); Chromium otherwise tries X11 and exits.
OZONE=()
[ -n "${WAYLAND_DISPLAY:-}" ] && OZONE=(--ozone-platform=wayland)

exec "$BROWSER" "${OZONE[@]}" \
  --kiosk --noerrdialogs --disable-infobars --incognito \
  --autoplay-policy=no-user-gesture-required \
  --password-store=basic \
  --disable-session-crashed-bubble --disable-pinch --overscroll-history-navigation=0 \
  --check-for-update-interval=31536000 \
  --class="projection-mapper-${SLOT}" \
  --user-data-dir="${PROFILE}" \
  "$URL"
