#!/usr/bin/env bash
# Unpacks OBS Studio + Xvfb + espeak-ng from the Ubuntu archive into .obs-sandbox/root.
# Nothing is installed system-wide; delete .obs-sandbox to remove it entirely.
set -euo pipefail
cd "$(dirname "$0")/../.."
SB="$PWD/.obs-sandbox"; mkdir -p "$SB/debs" "$SB/root"
SKIP='^(vlc.*|libvlc.*|qt5-.*|libqt5.*|qttranslations5.*|qtwayland5|.*-l10n|fonts-.*|libmatroska.*|libebml.*|libsidplay.*|libresid.*|libdvbpsi.*|libkate.*|libcddb.*|libupnp.*|libixml.*|libopenmpt-modplug1|libproxy-tools|libmng2|libvncclient1|libaribb24.*|liblirc.*|libspatialaudio.*)$'
PK=$(apt-get install -s obs-studio xvfb espeak-ng 2>/dev/null | awk '/^Inst/{print $2}' | grep -vE "$SKIP")
( cd "$SB/debs" && for p in $PK; do ls "${p}"_*.deb >/dev/null 2>&1 || {
    # ESM packages need root-held credentials; take the newest version from the public archive.
    v=$(apt-cache madison "$p" | grep -v 'esm.ubuntu.com' | head -1 | awk -F'|' '{gsub(/ /,"",$2);print $2}')
    apt-get download -q "$p=$v"; }; done )
for d in "$SB"/debs/*.deb; do dpkg -x "$d" "$SB/root"; done
rm -rf "$SB/debs"
du -sh "$SB/root"
