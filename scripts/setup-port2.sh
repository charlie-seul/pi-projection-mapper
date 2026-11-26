#!/usr/bin/env bash
# One-time root setup for the second output (port 2). Run from the repo dir:
#   sudo bash scripts/setup-port2.sh [--compositor]
# What it does (read it first, it is short):
#   1. installs projection-mapper-2.service and projection-mapper-2-kiosk.service (disabled until you flip
#      the "Port 2" switch in the UI), and updates projection-mapper.service so instance 1 may control them
#   2. adds a sudoers rule that lets the service user run ONLY these systemctl commands without a password:
#        systemctl enable --now projection-mapper-2-kiosk.service
#        systemctl disable --now projection-mapper-2-kiosk.service projection-mapper-2.service
#        systemctl reboot | systemctl poweroff      (the Reboot / Shutdown buttons in the UI)
#        systemctl restart projection-mapper-kiosk.service | projection-mapper-2-kiosk.service  (audio output change)
#   3. with --compositor (Pi OS *Lite*, no desktop installed): installs labwc, a systemd unit that runs it on
#      tty1 at boot, boots to graphical.target, and installs the per-output window rules.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
USER_NAME="${SUDO_USER:?run through sudo from your normal user}"
USER_HOME="$(getent passwd "$USER_NAME" | cut -d: -f6)"
USER_UID="$(id -u "$USER_NAME")"
DIR="$(cd "$(dirname "$0")/.." && pwd)"

render() { sed -e "s#__USER__#$USER_NAME#g" -e "s#__DIR__#$DIR#g" -e "s#__UID__#$USER_UID#g" "$1" > "$2"; }

render "$DIR/deploy/projection-mapper.service"          /etc/systemd/system/projection-mapper.service
render "$DIR/deploy/projection-mapper-2.service"        /etc/systemd/system/projection-mapper-2.service
render "$DIR/deploy/projection-mapper-2-kiosk.service"  /etc/systemd/system/projection-mapper-2-kiosk.service
render "$DIR/deploy/projection-mapper-kiosk.service"    /etc/systemd/system/projection-mapper-kiosk.service
chmod +x "$DIR"/scripts/*.sh

SUDOERS=/etc/sudoers.d/projection-mapper-port2
cat > "$SUDOERS.tmp" <<EOF
$USER_NAME ALL=(root) NOPASSWD: /usr/bin/systemctl enable --now projection-mapper-2-kiosk.service, /usr/bin/systemctl disable --now projection-mapper-2-kiosk.service projection-mapper-2.service, /usr/bin/systemctl reboot, /usr/bin/systemctl poweroff, /usr/bin/systemctl restart projection-mapper-kiosk.service, /usr/bin/systemctl restart projection-mapper-2-kiosk.service
EOF
chmod 440 "$SUDOERS.tmp"
visudo -cf "$SUDOERS.tmp" >/dev/null && mv "$SUDOERS.tmp" "$SUDOERS" || { rm -f "$SUDOERS.tmp"; echo "sudoers check failed"; exit 1; }

if [ "${1:-}" = "--compositor" ]; then
  apt-get install -y labwc wlr-randr seatd
  render "$DIR/deploy/labwc-kiosk.service" /etc/systemd/system/labwc-kiosk.service
  install -d -o "$USER_NAME" -g "$USER_NAME" "$USER_HOME/.config/labwc"
  [ -f "$USER_HOME/.config/labwc/rc.xml" ] || install -o "$USER_NAME" -g "$USER_NAME" "$DIR/scripts/labwc-rc.xml" "$USER_HOME/.config/labwc/rc.xml"
  systemctl set-default graphical.target
  systemctl daemon-reload
  systemctl enable labwc-kiosk.service
  echo "Compositor installed. Reboot to start it (HDMI display(s) should be plugged in)."
fi

systemctl daemon-reload

# Output 1's Chromium now runs as projection-mapper-kiosk.service (so the UI can restart it when the audio
# output changes). Drop the old labwc autostart line that launched it, stop the instance it started, then
# start the unit. The autostart file is backed up first.
AUTOSTART="$USER_HOME/.config/labwc/autostart"
if [ -f "$AUTOSTART" ] && grep -q "scripts/kiosk.sh" "$AUTOSTART"; then
  cp -p "$AUTOSTART" "$AUTOSTART.bak-port2"
  grep -v "scripts/kiosk.sh" "$AUTOSTART.bak-port2" > "$AUTOSTART" || true
fi
pkill -u "$USER_NAME" -f 'user-data-dir=[^ ]*/projection-mapper-chromium( |$)' || true
systemctl restart projection-mapper.service
systemctl enable --now projection-mapper-kiosk.service
echo "Done. Flip 'Port 2' in the control UI (http://$(hostname).local:3000/)."
