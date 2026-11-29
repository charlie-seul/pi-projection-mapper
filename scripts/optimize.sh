#!/usr/bin/env bash
# Trim a Pi that only projects: stop the background services it never uses so the CPU/RAM go to video.
# Safe to re-run. Usage:  sudo scripts/optimize.sh [--dry-run]
#
# What it does (nothing else is touched; SSH, avahi (.local names), NetworkManager, audio and the app stay):
#   - disables file sharing (Samba: smbd nmbd winbind wsdd2) and Bluetooth
#   - disables the automatic apt update/upgrade timers (no surprise upgrade or reboot during a show)
#   - turns Wi-Fi power saving off (less latency on the control page and the sync)
# The CPU governor is already 'performance' (set by cpu-performance.service from install.sh).
set -u
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1
if [ "$DRY" = 0 ] && [ "$(id -u)" != 0 ]; then echo "Run it with sudo: sudo $0" >&2; exit 1; fi
run() { if [ "$DRY" = 1 ]; then echo "+ $*"; else "$@"; fi; }

for u in smbd nmbd winbind wsdd2 bluetooth hciuart; do
  if systemctl list-unit-files "$u.service" --no-legend 2>/dev/null | grep -q .; then
    echo "disable $u"; run systemctl disable --now "$u.service" >/dev/null 2>&1
  fi
done
for t in apt-daily.timer apt-daily-upgrade.timer man-db.timer; do
  if systemctl list-unit-files "$t" --no-legend 2>/dev/null | grep -q .; then
    echo "disable $t"; run systemctl disable --now "$t" >/dev/null 2>&1
  fi
done

# Wi-Fi power saving off: now (no reconnect) and persistently (applies from the next boot).
if [ -d /etc/NetworkManager/conf.d ]; then
  echo "wifi power save off"
  if [ "$DRY" = 1 ]; then echo "+ write /etc/NetworkManager/conf.d/90-wifi-powersave-off.conf"
  else printf '[connection]\nwifi.powersave = 2\n' > /etc/NetworkManager/conf.d/90-wifi-powersave-off.conf; fi
  command -v iw >/dev/null && run iw dev wlan0 set power_save off 2>/dev/null || true
fi

echo; echo "governor: $(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null)"
[ "$DRY" = 1 ] && echo "(dry run: nothing changed)" || echo "done. Nothing needs a reboot."
