#!/usr/bin/env bash
set -e

RES="${RES_INPUT:-1080x1920}"
W="${RES%x*}"; H="${RES#*x}"
case "$W$H" in ''|*[!0-9]*) W=1080; H=1920 ;; esac
echo "W=$W H=$H"

# Install Roblox
echo "=== downloading Roblox ==="
mkdir -p /tmp/rbx
TAG=""
for i in 1 2 3; do
  TAG=$(curl -fsSLI -o /dev/null -w '%{url_effective}' \
    https://github.com/Roblox-DeployHistory-Updates/android-runner/releases/latest 2>/dev/null \
    | sed -n 's#.*/releases/tag/##p' || true)
  [ -n "$TAG" ] && break
  sleep 5
done
[ -n "$TAG" ] || TAG=25104
echo "Roblox build: $TAG"
BASE="https://github.com/Roblox-DeployHistory-Updates/android-runner/releases/download/$TAG"
curl -fL --retry 3 -o /tmp/rbx/base.apk "$BASE/com.roblox.client-$TAG.apk"
curl -fL --retry 3 -o /tmp/rbx/x64.apk "$BASE/com.roblox.client-config.x86_64-$TAG.apk"
adb install-multiple -r -g /tmp/rbx/base.apk /tmp/rbx/x64.apk
echo "=== installed ==="
adb shell pm path com.roblox.client | tr -d '\r'

# Launch Roblox
adb shell am start -a android.intent.action.VIEW -d "roblox://" com.roblox.client/com.roblox.client.ActivityProtocolLaunch 2>&1 || true
sleep 5
adb shell pidof com.roblox.client && echo "Roblox running" || echo "Roblox not running"

# Start ws-scrcpy
(cd "$HOME/ws-scrcpy" && nohup npm start > /tmp/ws.log 2>&1 &)
sleep 25
echo "=== ws-scrcpy log tail ==="
tail -20 /tmp/ws.log || true

# Start cloudflared tunnel
curl -sL -o /tmp/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
chmod +x /tmp/cloudflared
nohup /tmp/cloudflared tunnel --url http://localhost:8000 > /tmp/cf.log 2>&1 &
sleep 20
URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' /tmp/cf.log | tail -1)
echo "Stream: $URL"
echo "$URL" > /tmp/stream_url.txt

# Publish to ntfy
curl -s -d "$URL" "https://ntfy.sh/waveycloud-roblox-stream" || true

# Keep alive
echo "=== waiting ==="
sleep 9000