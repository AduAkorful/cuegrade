#!/usr/bin/env bash
# Runs a command inside the disposable sandbox: private HOME, /tmp and PID namespace,
# host /usr overlaid with the unpacked OBS. The real ~/.config/obs-studio is not visible.
set -euo pipefail
cd "$(dirname "$0")/../.."
SB="$PWD/.obs-sandbox"; mkdir -p "$SB/home"
# OBS_SOUND=<sink>: let OBS play its monitored sources to that one sound output. Off by default.
SOUND=()
if [ -n "${OBS_SOUND:-}" ]; then
  SOUND=(--ro-bind "/run/user/$(id -u)/pulse/native" /tmp/pulse-native
    --setenv PULSE_SERVER unix:/tmp/pulse-native --setenv PULSE_SINK "$OBS_SOUND")
fi
exec bwrap --overlay-src /usr --overlay-src "$SB/root/usr" --ro-overlay /usr \
  --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin \
  --ro-bind /etc /etc --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run --tmpfs /home \
  --bind "$PWD" "$PWD" --bind "$SB/home" /home/obs --chdir "$PWD" \
  --unshare-pid --unshare-ipc --die-with-parent --clearenv \
  --setenv HOME /home/obs --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 --setenv XDG_RUNTIME_DIR /tmp \
  --setenv LIBGL_ALWAYS_SOFTWARE 1 --setenv QT_QPA_PLATFORM xcb \
  "${SOUND[@]}" "$@"
