#!/usr/bin/env bash
# Starts the disposable OBS (headless) on ws://127.0.0.1:${OBS_PORT:-4466}.
# Non-default port so it can never be confused with a real OBS on 4455.
set -euo pipefail
cd "$(dirname "$0")/../.."
PORT="${OBS_PORT:-4466}"; SB="$PWD/.obs-sandbox"; C="$SB/home/.config/obs-studio"
mkdir -p "$C/basic/profiles/Cuegrade_Test" "$C/plugin_config/obs-websocket" "$SB/recordings"
[ -f "$SB/password" ] || (umask 077; head -c 18 /dev/urandom | base64 | tr -d '/+=' > "$SB/password")
PW=$(cat "$SB/password")
# OBS rewrites these files on exit, so always lay down the known starting profile.
cat > "$C/plugin_config/obs-websocket/config.json" <<J
{"alerts_enabled":false,"auth_required":true,"first_load":false,"server_enabled":true,"server_password":"$PW","server_port":$PORT}
J
chmod 600 "$C/plugin_config/obs-websocket/config.json"
cat > "$C/global.ini" <<'J'
[General]
MaxLogs=5
InfoIncrement=1000
LastVersion=536936448
FirstRun=true
J
cat > "$C/user.ini" <<'J'
[General]
FirstRun=true
ConfirmOnExit=false
[Basic]
Profile=Cuegrade Test
ProfileDir=Cuegrade_Test
SceneCollection=Cuegrade Test
SceneCollectionFile=Cuegrade_Test
ConfigOnNewProfile=false
J
cat > "$C/basic/profiles/Cuegrade_Test/basic.ini" <<J
[General]
Name=Cuegrade Test
[Output]
Mode=Advanced
[AdvOut]
RecType=Standard
RecFilePath=$SB/recordings
RecFormat2=mkv
RecTracks=${REC_TRACKS:-7}
RecEncoder=obs_x264
RecAudioEncoder=ffmpeg_aac
TrackIndex=1
Track1Bitrate=160
Track2Bitrate=160
Track3Bitrate=160
[Video]
BaseCX=640
BaseCY=360
OutputCX=640
OutputCY=360
FPSType=0
FPSCommon=30
[Audio]
SampleRate=48000
ChannelSetup=Stereo
MonitoringDeviceId=${OBS_SOUND:-default}
MonitoringDeviceName=${OBS_SOUND:-Default}
J
exec scripts/obs/enter.sh bash -c 'Xvfb :77 -screen 0 1280x800x24 -nolisten tcp >/dev/null 2>&1 & sleep 1.5; export DISPLAY=:77; exec obs --multi --disable-updater --disable-missing-files-check --disable-shutdown-check --minimize-to-tray --profile "Cuegrade Test"'
