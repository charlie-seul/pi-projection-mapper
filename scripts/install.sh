#!/usr/bin/env bash
# Pi Projection Mapper: complete install on a fresh Raspberry Pi OS (64-bit, Debian 13 "Trixie"; Lite or Desktop).
#
#   git clone <this repository> && cd pi-projection-mapper
#   scripts/install.sh        # then: sudo reboot   (plug the HDMI display(s) in first)
#
# Run it as your normal user (it calls sudo when needed). Idempotent: safe to re-run, for example after a `git pull`.
# Options:
#   --dry-run         print what would be done and change nothing (no sudo needed)
#   --no-compositor   do not set up the labwc kiosk session (you already run a desktop)
#   --compositor      set it up even if a display manager is enabled
#
# What it does:
#   1. apt: Node.js + npm, Chromium, ffmpeg, git, curl, ALSA + PipeWire (audio), wlr-randr (+ labwc and seatd when needed)
#   2. npm install of the project's dependencies
#   3. systemd services: projection-mapper (server, :3000), projection-mapper-kiosk (Chromium on HDMI 1),
#      projection-mapper-2 / -2-kiosk (second, independent output on :3001, off until you flip "Port 2" in the UI),
#      cpu-performance (CPU governor), and on Pi OS Lite labwc-kiosk (a minimal Wayland session on tty1, no desktop)
#   4. a narrow sudoers rule so the web UI can restart outputs, switch port 2 on/off, reboot and shut down, and nothing else
#   5. the labwc window rules that pin each Chromium to its HDMI port

set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DRY=0
COMPOSITOR=auto
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    --compositor) COMPOSITOR=yes ;;
    --no-compositor) COMPOSITOR=no ;;
    -h|--help) sed -n '2,/^$/p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
run() { printf '+ %s\n' "$*"; [ "$DRY" = 1 ] || "$@"; }

# Who is this installed for? A normal user (sudo is called when needed), or root through `sudo` (SUDO_USER).
if [ "$(id -u)" = 0 ]; then
  if [ -z "${SUDO_USER:-}" ] || [ "$SUDO_USER" = root ]; then
    echo "Run this as your normal user (or through sudo from that user), not from a root login." >&2
    exit 1
  fi
  TARGET_USER="$SUDO_USER"
  SUDO=""
else
  TARGET_USER="$(id -un)"
  SUDO="sudo"
fi
TARGET_HOME="$(getent passwd "$TARGET_USER" | cut -d: -f6)"
TARGET_UID="$(id -u "$TARGET_USER")"
as_user() { if [ "$(id -u)" = 0 ]; then sudo -u "$TARGET_USER" -H "$@"; else "$@"; fi; }

# Render a unit template (__USER__, __DIR__, __UID__) into /etc/systemd/system.
render() {
  local src="$1" dst="$2"
  printf '+ render %s -> %s\n' "${src#"$DIR"/}" "$dst"
  [ "$DRY" = 1 ] && return 0
  sed -e "s#__USER__#$TARGET_USER#g" -e "s#__DIR__#$DIR#g" -e "s#__UID__#$TARGET_UID#g" "$src" | $SUDO tee "$dst" >/dev/null
}
apt_install() { run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"; }

# ---- 0. checks ----------------------------------------------------------------------------------------------------
say "Checking the system"
command -v apt-get >/dev/null || { echo "apt-get not found: this installer is for Raspberry Pi OS / Debian." >&2; exit 1; }
[ -f "$DIR/server/index.js" ] || { echo "Run this from a clone of the repository." >&2; exit 1; }
[ "$(uname -m)" = aarch64 ] || echo "warning: expected 64-bit Raspberry Pi OS (aarch64), found $(uname -m)."
grep -aq 'Raspberry Pi' /proc/device-tree/model 2>/dev/null || echo "warning: this does not look like a Raspberry Pi."
echo "user: $TARGET_USER   repository: $DIR   dry-run: $DRY"
if [ "$DRY" != 1 ] && [ -n "$SUDO" ]; then sudo -v; fi

# Is a desktop session already provided? (a display manager is enabled)  If not (Pi OS Lite), we run labwc ourselves.
enabled_units="$(systemctl list-unit-files --state=enabled 2>/dev/null || true)"
need_compositor=0
case "$COMPOSITOR" in
  yes) need_compositor=1 ;;
  no) ;;
  auto) if ! grep -qE '^(lightdm|greetd|gdm3|sddm)\.service' <<<"$enabled_units"; then need_compositor=1; fi ;;
esac
if [ "$need_compositor" = 1 ]; then
  echo "display session: none found, labwc will run on tty1 (Pi OS Lite style)"
else
  echo "display session: using the existing desktop (labwc window rules still apply only if that desktop is labwc)"
fi

# ---- 1. packages ----------------------------------------------------------------------------------------------------
say "Installing packages (Node.js, Chromium, ffmpeg, audio server)"
run $SUDO apt-get update
apt_install nodejs npm ffmpeg curl git alsa-utils pipewire pipewire-pulse wireplumber pulseaudio-utils wlr-randr
# Chromium is "chromium" on current Pi OS and "chromium-browser" on older releases.
command -v chromium >/dev/null || command -v chromium-browser >/dev/null || apt_install chromium || apt_install chromium-browser
[ "$need_compositor" = 1 ] && apt_install labwc seatd

# ---- 2. node dependencies ---------------------------------------------------------------------------------------------
say "Installing Node dependencies"
run as_user mkdir -p "$DIR/data" "$DIR/media"
run as_user chmod +x "$DIR"/scripts/*.sh
( cd "$DIR" && run as_user npm install --omit=dev --no-audit --no-fund )

# ---- 3. systemd units -----------------------------------------------------------------------------------------------
say "Installing systemd services"
render "$DIR/deploy/cpu-performance.service"           /etc/systemd/system/cpu-performance.service
render "$DIR/deploy/projection-mapper.service"         /etc/systemd/system/projection-mapper.service
render "$DIR/deploy/projection-mapper-kiosk.service"   /etc/systemd/system/projection-mapper-kiosk.service
render "$DIR/deploy/projection-mapper-2.service"       /etc/systemd/system/projection-mapper-2.service
render "$DIR/deploy/projection-mapper-2-kiosk.service" /etc/systemd/system/projection-mapper-2-kiosk.service
[ "$need_compositor" = 1 ] && render "$DIR/deploy/labwc-kiosk.service" /etc/systemd/system/labwc-kiosk.service
run $SUDO systemctl daemon-reload

# ---- 4. sudoers: what the web UI may do ---------------------------------------------------------------------------------------
say "Allowing the web UI to restart outputs, toggle port 2, reboot and shut down (nothing else)"
SC=/usr/bin/systemctl
RULE="$TARGET_USER ALL=(root) NOPASSWD: $SC enable --now projection-mapper-2-kiosk.service, $SC disable --now projection-mapper-2-kiosk.service projection-mapper-2.service, $SC restart projection-mapper-kiosk.service, $SC restart projection-mapper-2-kiosk.service, $SC reboot, $SC poweroff"
SUDOERS=/etc/sudoers.d/projection-mapper
if [ "$DRY" = 1 ]; then
  printf '+ install %s: %s\n' "$SUDOERS" "$RULE"
else
  # Staged under a name sudo ignores (contains a dot), validated, then moved into place.
  printf '%s\n' "$RULE" | $SUDO tee "$SUDOERS.tmp" >/dev/null
  $SUDO chmod 0440 "$SUDOERS.tmp"
  if $SUDO visudo -cf "$SUDOERS.tmp" >/dev/null; then
    $SUDO mv "$SUDOERS.tmp" "$SUDOERS"
  else
    $SUDO rm -f "$SUDOERS.tmp"
    echo "The sudoers rule failed validation and was NOT installed." >&2
    exit 1
  fi
  $SUDO rm -f /etc/sudoers.d/projection-mapper-port2   # name used by earlier setups, superseded by the file above
fi

# Wi-Fi from the web UI: NetworkManager only trusts a local login session, so give the service user a narrow polkit rule.
if command -v nmcli >/dev/null 2>&1 && [ -d /etc/polkit-1/rules.d ]; then
  say "Allowing the web UI to scan and join Wi-Fi networks (polkit rule for $TARGET_USER)"
  if [ "$DRY" = 1 ]; then
    printf '+ install /etc/polkit-1/rules.d/50-projection-mapper-nm.rules (user %s)\n' "$TARGET_USER"
  else
    sed "s/__USER__/$TARGET_USER/g" "$DIR/scripts/polkit-nm.rules" | $SUDO tee /etc/polkit-1/rules.d/50-projection-mapper-nm.rules >/dev/null
    $SUDO chmod 0644 /etc/polkit-1/rules.d/50-projection-mapper-nm.rules
  fi
fi

# ---- 5. labwc: one Chromium per HDMI port -----------------------------------------------------------------------------------
LABWC_DIR="$TARGET_HOME/.config/labwc"
say "labwc configuration (window rules + old autostart cleanup)"
run as_user mkdir -p "$LABWC_DIR"
if [ ! -f "$LABWC_DIR/rc.xml" ]; then
  run as_user install -m 0644 "$DIR/scripts/labwc-rc.xml" "$LABWC_DIR/rc.xml"
elif grep -q 'kiosk.sh --class' "$LABWC_DIR/rc.xml"; then
  # An early version of our rc.xml had a "--" inside an XML comment, which makes labwc reject the whole file.
  echo "replacing the earlier projection-mapper rc.xml (backup: rc.xml.bak-projection-mapper)"
  run as_user cp -p "$LABWC_DIR/rc.xml" "$LABWC_DIR/rc.xml.bak-projection-mapper"
  run as_user install -m 0644 "$DIR/scripts/labwc-rc.xml" "$LABWC_DIR/rc.xml"
else
  echo "note: $LABWC_DIR/rc.xml already exists and was left untouched."
  echo "      To pin each Chromium to its HDMI port, merge the <windowRules> of scripts/labwc-rc.xml into it."
fi
# No mouse pointer on the projectors: an invisible cursor theme for the compositor.
run as_user node "$DIR/scripts/make-blank-cursor.js" "$TARGET_HOME/.local/share/icons"
if [ "$DRY" != 1 ] && ! grep -qs '^XCURSOR_THEME=' "$LABWC_DIR/environment"; then
  as_user sh -c "echo 'XCURSOR_THEME=blank' >> '$LABWC_DIR/environment'"
fi
# The original project started Chromium from labwc's autostart. It is a systemd service now (so the UI can restart it).
AUTOSTART="$LABWC_DIR/autostart"
legacy_autostart=0
if [ -f "$AUTOSTART" ] && grep -q 'scripts/kiosk.sh' "$AUTOSTART"; then
  legacy_autostart=1
  echo "removing the old kiosk.sh line from $AUTOSTART (backup: $AUTOSTART.bak-projection-mapper)"
  if [ "$DRY" != 1 ]; then
    as_user cp -p "$AUTOSTART" "$AUTOSTART.bak-projection-mapper"
    as_user sh -c "grep -v 'scripts/kiosk.sh' '$AUTOSTART.bak-projection-mapper' > '$AUTOSTART' || true"
    pkill -u "$TARGET_USER" -f 'user-data-dir=[^ ]*/projection-mapper-chromium( |$)' || true
  fi
fi

# ---- 6. enable and start ------------------------------------------------------------------------------------------------------
say "Enabling and starting services"
[ "$need_compositor" = 1 ] && run $SUDO systemctl set-default graphical.target
run $SUDO systemctl enable --now cpu-performance.service
run $SUDO systemctl enable projection-mapper.service
run $SUDO systemctl restart projection-mapper.service
run $SUDO systemctl enable projection-mapper-kiosk.service
[ "$need_compositor" = 1 ] && run $SUDO systemctl enable labwc-kiosk.service
# Port 2 stays off until you flip the switch in the UI (that choice survives reboots); pick up new code if it runs.
run $SUDO systemctl try-restart projection-mapper-2.service
# A display session is already up (re-run, or a desktop image): (re)start the kiosk now. On a first install on
# Lite it starts at the next boot, together with the labwc session.
if ls "/run/user/$TARGET_UID"/wayland-[0-9]* >/dev/null 2>&1; then
  run $SUDO systemctl restart projection-mapper-kiosk.service
fi
[ "$legacy_autostart" = 1 ] && echo "(old autostart line removed: the kiosk now starts from systemd)"

# ---- done -------------------------------------------------------------------------------------------------------------------------
say "Done"
HOST="$(hostname)"
cat <<EOF
Control UI:        http://$HOST.local:3000/
Second output:     flip "Port 2" in the UI, then use http://$HOST.local:3001/
Display session:   sudo reboot   (plug the HDMI display(s) in first; check ports/audio in the "Raspberry Pi" card)
Security:          shared password, default 'projectionmapper': change it in $DIR/password.txt (applies at once). Keep the Pi on a trusted network.
EOF
[ "$DRY" = 1 ] && echo "(dry run: nothing was changed)"
exit 0
