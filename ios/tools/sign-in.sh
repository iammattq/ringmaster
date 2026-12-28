#!/bin/bash
# On the Mac, as a heavy check: the app signs in to a stand-in board (stand-in-board.mjs) with a real one-time code, answers,
# approves a merge with one press (T1087), opens again by itself, and is removed. It leaves a recording, four pictures and what the
# board was asked: ios/tools/mac.sh <label> <out> ios/tools/sign-in.sh
set -u
cd "$(dirname "$0")/../.." || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
at=$(mktemp -d) bg=() ok=1
sim() { xcrun simctl "$@" </dev/null; }
trap 'kill "${bg[@]}" 2>/dev/null; cp "$at"/*.log "$HEAVY_OUT/" 2>/dev/null; rm -rf "$at"' EXIT
until_() { for _ in $(seq "$2"); do eval "$3" && { echo "ok: $1"; return 0; }; sleep 0.25; done; echo "FAILED: $1"; ok=0; return 1; }
code() { node -e 'import(process.cwd()+"/core/board/devices.mjs").then(m=>console.log(m.newCode(process.argv[1])))' "$at/state/.devices"; }
asked() { grep -Eq "$1" "$at/requests.log" 2>/dev/null; }

# the board locks its files with flock, which a Mac has only from Homebrew
command -v flock > /dev/null || { mkdir "$at/bin"; export PATH="$at/bin:$PATH"; printf '#!/usr/bin/perl\nopen(F, "<&=3") or exit 1; alarm 20; exit(flock(F, 2) ? 0 : 1);\n' > "$at/bin/flock"; chmod +x "$at/bin/flock"; }

# heavy's own build isn't signed, and iOS gives an unsigned app no Keychain: this one is signed for the simulator alone.
# It and the board's page build side by side
xcodebuild build -project ios/Ringmaster.xcodeproj -scheme Ringmaster -destination "id=$IOS_UDID" -derivedDataPath "$HOME/ringmaster-heavy/ios-signed-dd" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= > "$at/build.log" 2>&1 & app=$!
(cd board && pnpm install --frozen-lockfile --silent && pnpm build) > "$at/page.log" 2>&1 & page=$!
( cd "$at" && openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Stand-in" -keyout ca.key -out ca.pem -addext basicConstraints=critical,CA:TRUE &&
  openssl req -newkey rsa:2048 -nodes -subj "/CN=studio.localhost" -keyout key.pem -out leaf.csr &&
  printf 'subjectAltName=DNS:studio.localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > ext &&
  openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -extfile ext -out cert.pem ) > "$at/certs.log" 2>&1 || { cat "$at/certs.log"; exit 1; }
sim keychain "$IOS_UDID" add-root-cert "$at/ca.pem" || exit 1
wait $app || { grep error: "$at/build.log" | head; exit 1; }
wait $page || { tail -20 "$at/page.log"; exit 1; }
node ios/tools/stand-in-board.mjs "$at" > "$at/board.log" 2>&1 & bg+=($!)
until_ "the board is up" 40 '[ -s "$at/port" ]' || { cat "$at/board.log"; exit 1; }
sim install "$IOS_UDID" "$HOME/ringmaster-heavy/ios-signed-dd/Build/Products/Debug-iphonesimulator/Ringmaster.app" || exit 1
sim status_bar "$IOS_UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularMode active --cellularBars 4
shot() { sim io "$IOS_UDID" screenshot "$HEAVY_OUT/$1.png" > /dev/null 2>&1; }

# Safari has an approval of its own
sim openurl "$IOS_UDID" "https://studio.localhost/pair#$(code)"
until_ "Safari is approved" 360 'asked "^200 POST /api/pair by=nothing origin=yes"'
sleep 1.5; sim terminate "$IOS_UDID" "$IOS_BUNDLE_ID" 2>/dev/null

xcrun simctl io "$IOS_UDID" recordVideo --codec h264 --force "$HEAVY_OUT/sign-in.mp4" 2> "$at/rec" </dev/null & rec=$!; bg+=($rec)
until_ "recording" 40 'grep -q "Recording started" "$at/rec"'
# the address alone, as someone who approved Safari types it: the app says it needs a code of its own
n=$(grep -c "403 GET /api/hello by=nothing" "$at/requests.log")
sim launch "$IOS_UDID" "$IOS_BUNDLE_ID" -scan "https://studio.localhost" > /dev/null
until_ "without a code, it isn't let in" 60 '[ "$(grep -c "403 GET /api/hello by=nothing" "$at/requests.log")" -gt "$n" ]'; sleep 2; shot 1-approve
pages() { grep -cE " GET /(\?[^ ]*)? by=cookie" "$at/requests.log"; } # the board opened in Safari
opened=$(pages)
sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -scan "https://studio.localhost/pair#$(code)" -demo sign-in > /dev/null
until_ "the app is approved" 60 'asked "^200 POST /api/pair by=nothing origin=no"'; sleep 1.2; shot 2-connected
until_ "its socket opens" 40 'asked "^101 GET .*by=app"' # a 101 is only ever the socket
sleep 5; shot 3-for-you
until_ "its answer is taken" 80 'grep -q "30 days" "$at/Trailhead/.ringmaster/decisions-answers.json" 2>/dev/null'
# the demo's second press comes 9.5 s after For you opens, and is held for 5 more: sent before the app is started again
merged() { node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1]))["D-T41"];process.exit((a?.text??a)==="Merge"?0:1)' "$at/Trailhead/.ringmaster/decisions-answers.json" 2>/dev/null; }
posts() { grep -c "^200 POST /api/action.* by=app" "$at/requests.log"; }
until_ "one press approves the merge" 80 'merged && [ "$(posts)" -ge 2 ]'; sleep 1.5
[ "$(posts)" = 2 ] && echo "ok: each press went once" || { echo "FAILED: $(posts) presses were sent"; ok=0; }
[ "$(pages)" = "$opened" ] && echo "ok: no page opened for it" || { echo "FAILED: a page opened in Safari"; ok=0; }

n=$(grep -c "GET /api/state.*by=app" "$at/requests.log")
sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" > /dev/null
until_ "opened again, it is still signed in" 40 '[ "$(grep -c "GET /api/state.*by=app" "$at/requests.log")" -gt "$n" ]'; sleep 1.5
at_=http://localhost:$(cat "$at/port")
id=$(curl -s "$at_/api/devices" | node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>console.log(JSON.parse(t).devices.find(d=>/app/.test(d.name)).id))')
curl -s -o /dev/null -w 'removed on the computer: %{http_code}\n' -H 'content-type: application/json' -d "{\"id\":\"$id\"}" "$at_/api/devices/remove"
until_ "removed, it is refused" 40 'asked "^403 GET /api/hello.*by=app"'; sleep 1.5; shot 4-removed; sleep 2.5
sim status_bar "$IOS_UDID" override --time 9:42; sleep 0.5 # the clip ends at the last change, so one more
kill -INT $rec; wait $rec
sed -E 's/\?[^ ]*//' "$at/requests.log" | sort | uniq -c
[ $ok = 1 ]
