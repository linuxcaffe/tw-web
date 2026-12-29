#!/usr/bin/env bash
# Screenshots of tw-web with made-up tasks, for the README, the help and anywhere public: never real ones.
# Starts a scratch server for this folder (.tools/scratch-server.sh), fills it with an invented household
# (.tools/demo-shots.cjs: 25 open tasks, half a year of finished ones, 13 weeks of history, a nag, holidays and
# moon phases, all relative to today), takes the pictures, and removes everything again.
#   .tools/demo-shots.sh OUT [VIEW[:LOOK…][@WxH|@phone]…]
#       VIEW: list kanban agenda calendar day month dashboard history (calendar is the week)
#       LOOK: lines (not cards), mix (Kanban: some lanes of each), dark, virtual (the Tags sidebar lists the
#             virtual tags; else the active ones); any of them together. The sidebars need 860 px or more.
#       @phone: 390x844, as a touch screen
#   .tools/demo-shots.sh /tmp/shots dashboard list:lines:dark:virtual@1100x780 kanban:dark@phone
# DEMO_RC: settings to add, such as $'tag.errand.indicator=🛒\ntag.call.indicator=📞' (images/list-tag-symbols.png).
# Without views: every one, 1180x800. A height of 0 is the whole page. Look at a picture before you publish it;
# for images/: pngquant --quality 80-98 -o images/NAME.png OUT/NAME.png
set -euo pipefail
[ $# -ge 1 ] || { sed -n '2,15p' "$0"; exit 2; }
out=$(mkdir -p "$1" && cd "$1" && pwd -P); shift
cd "$(dirname "$0")/.."
.tools/scratch-server.sh up >/dev/null
trap '.tools/scratch-server.sh down >/dev/null' EXIT
eval "$(.tools/scratch-server.sh env)"
[ -z "${DEMO_RC-}" ] || printf '\n%s\n' "$DEMO_RC" >> "$TASKRC"
node .tools/demo-shots.cjs "$out" "$@"
