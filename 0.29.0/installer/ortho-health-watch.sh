#!/usr/bin/env bash
# Watches the Ortho apps on this server and sends a Bale message when one goes down or comes back
# (owner's scenario S9, decisions/0028). Run every two minutes by ortho-health-watch.timer.
# Settings in /etc/ortho-health-watch.env (root only):
#   BALE_BOT_TOKEN=<token from @botfather in Bale>
#   BALE_CHAT_ID=<chat to alert; `sudo ortho-health-watch chat-id` lists them after you message the bot>
#   WATCH="clinic=https://clinic.ortho.ir/health core=https://core.ortho.ir/up lab=https://lab.ortho.ir/up"
# An app counts as down after two failed checks in a row, so one slow answer does not page anyone.
# Never sends anything but the app's name, its state and the time.
set -euo pipefail
CONF=/etc/ortho-health-watch.env
STATE=/var/lib/ortho-health-watch
[[ -f "$CONF" ]] && . "$CONF"
WATCH="${WATCH:-clinic=http://127.0.0.1:3300/health}"
BALE_API="https://tapi.bale.ai/bot${BALE_BOT_TOKEN:-}"

if [[ "${1:-}" == "chat-id" ]]; then
  [[ -n "${BALE_BOT_TOKEN:-}" ]] || { echo "Set BALE_BOT_TOKEN in $CONF first." >&2; exit 1; }
  curl -fsS -m 15 "$BALE_API/getUpdates" | grep -o '"chat":{"id":-\?[0-9]*' | sed 's/.*"id"://' | sort -u
  exit 0
fi

send() {
  [[ -n "${BALE_BOT_TOKEN:-}" && -n "${BALE_CHAT_ID:-}" ]] || { echo "alert (Bale not set): $1"; return 0; }
  curl -fsS -m 15 -o /dev/null --data-urlencode "chat_id=$BALE_CHAT_ID" --data-urlencode "text=$1" "$BALE_API/sendMessage" || echo "Bale send failed: $1" >&2
}

install -d -m 0700 "$STATE"
for item in $WATCH; do
  name="${item%%=*}"; url="${item#*=}"
  if curl -fs -m 10 -o /dev/null "$url"; then now=up; else now=down; fi
  prev="$(cat "$STATE/$name" 2>/dev/null || echo up)"
  fails="$(cat "$STATE/$name.fails" 2>/dev/null || echo 0)"
  if [[ $now == down ]]; then fails=$((fails + 1)); else fails=0; fi
  echo "$fails" > "$STATE/$name.fails"
  when="$(TZ=Asia/Tehran date '+%Y-%m-%d %H:%M')"
  if [[ $prev == up && $now == down && $fails -ge 2 ]]; then
    echo down > "$STATE/$name"; send "🔴 $name پاسخ نمی‌دهد ($when)"
  elif [[ $prev == down && $now == up ]]; then
    echo up > "$STATE/$name"; send "🟢 $name دوباره کار می‌کند ($when)"
  fi
done
