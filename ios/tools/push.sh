#!/bin/bash
# On the Mac, as a heavy check: the app's notifications on a simulator's Lock Screen (T1006). The app signs in to a stand-in
# board (stand-in-board.mjs), asks for notifications, and then gets what the board would send, made by the server's own code
# (core/board/apns.mjs) and handed over by simctl, as nothing here has Apple's key. Each kind's buttons are pressed on the
# Lock Screen (press/), and the stand-in board is read for the answer:
#   ios/tools/mac.sh <label> <out> ios/tools/push.sh
# With "drop", "sign" or "studies" after it, what drop.sh, sign.sh or studies.sh does instead, on the same signed-in app and against the real server:
# Drop (T1029), approvals signed with this phone's own key (T1013), or a study and a build guide answered (T1043).
set -u
cd "$(dirname "$0")/../.." || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
mode=${1:-push} at=$(mktemp -d) bg=() ok=1 n=0
mkdir "$at/press"
sim() { xcrun simctl "$@" </dev/null; }
trap 'echo end > "$at/press/$((n + 1)).do"; sleep 1; kill "${bg[@]}" 2>/dev/null; cp "$at"/press/*.png "$at"/*.log "$at"/press/*.txt "$HEAVY_OUT/" 2>/dev/null; rm -rf "$at"' EXIT
until_() { for _ in $(seq "$2"); do eval "$3" && { echo "ok: $1"; return 0; }; sleep 0.25; done; echo "FAILED: $1"; ok=0; return 1; }
# this computer's own ideas and previews: what runs here is made up, so nothing in either may be new or changed after it (T1043)
own() { for d in ringmaster-ideas ringmaster-previews; do echo "$d: $(find "$HOME/.local/share/$d" 2>/dev/null | wc -l | tr -d ' ') files and folders"; find "$HOME/.local/share/$d" -ls 2>/dev/null | sort -k 11; done; }
untouched() {
  own > "$at/own-after"; echo "this computer's own, before:"; grep -E "^ringmaster-" "$at/own-before"; ls -l "$HOME/.local/share/ringmaster-ideas" 2>&1; echo "and after:"; grep -E "^ringmaster-" "$at/own-after"
  if cmp -s "$at/own-before" "$at/own-after"; then echo "ok: nothing in either is new or changed"; else echo "FAILED: this computer's own changed"; diff "$at/own-before" "$at/own-after"; ok=0; fi
}
own > "$at/own-before"
asked() { grep -Eq "$1" "$at/requests.log" 2>/dev/null; }
shot() { press shot ios "$1.png"; } # simctl's own screenshot is of an older screen once the phone was locked
# press <verb> <app|ios> <words>: what press/Press/Press.swift does
press() {
  n=$((n + 1)); echo "$*" > "$at/press/.next"; mv "$at/press/.next" "$at/press/$n.do"
  for _ in $(seq 480); do [ -s "$at/press/$n.done" ] && break; sleep 0.25; done
  [ "$(cat "$at/press/$n.done" 2>/dev/null)" = ok ] && return
  echo "FAILED: $*: $(cat "$at/press/$n.done" 2>/dev/null || echo 'no answer')"; sim io "$IOS_UDID" screenshot "$HEAVY_OUT/failed.png" > /dev/null 2>&1; n=$((n + 1)); echo "tree $2 failed.txt" > "$at/press/$n.do"; sleep 8; exit 1 # what follows needs it
}
# push <kind> <id>: the server's own notification of what waits there now; "none" when it has no button
push() {
  RINGMASTER_CONFIG="$at/machine.json" RINGMASTER_STATE="$at/state" RINGMASTER_STATE_ROOT="$at/state" node --input-type=module -e '
    const [at, kind, id] = process.argv.slice(1), at_ = process.cwd() + "/core/", repo = at + "/Trailhead";
    const { projectPaths } = await import(at_ + "paths.mjs"), { workItems, blockedItems, message } = await import(at_ + "board/notify.mjs"), { buttons, appPayload } = await import(at_ + "board/apns.mjs"), { pressKeys } = await import(at_ + "press-sign.mjs");
    const p = projectPaths(repo), item = (kind === "Alarm" ? blockedItems(p) : workItems(p)).find(i => i.kind === kind && i.id === id);
    const it = { project: "Trailhead", kind, id, ...(kind === "Alarm" ? { key: item.key } : {}), ...message(item, "Trailhead", false) };
    const payload = appPayload(it, buttons(repo, it, pressKeys({ file: at + "/etc/press-keys.json", owner: process.getuid() })));
    console.error(`${id}: ${payload.aps.category ?? "none"}`); console.log(JSON.stringify(payload));
  ' "$at" "$1" "$2" > "$at/payload.json" 2> "$at/said" || { cat "$at/said"; ok=0; return 1; }
  cat "$at/said"; sleep 1; sim push "$IOS_UDID" "$IOS_BUNDLE_ID" "$at/payload.json" > /dev/null || { echo "FAILED: push $2"; ok=0; }
  sleep 2
}
answered() { until_ "$1: the board has “$2”" 60 "node -e 'const a=JSON.parse(require(\"fs\").readFileSync(process.argv[1]))[process.argv[2]];process.exit((a?.text??a)===process.argv[3]?0:1)' '$at/Trailhead/.ringmaster/decisions-answers.json' '$1' '$2' 2>/dev/null"; }

command -v flock > /dev/null || { mkdir "$at/bin"; export PATH="$at/bin:$PATH"; printf '#!/usr/bin/perl\nuse Getopt::Std; getopts("w:E:", \\my %%o); $SIG{ALRM} = sub { exit($o{E} // 1) };\nopen(F, "<&=3") or exit 1; alarm($o{w} || 20); exit(flock(F, 2) ? 0 : 1);\n' > "$at/bin/flock"; chmod +x "$at/bin/flock"; } # as in sign-in.sh, and it gives up when it is told to
xcodebuild build -project ios/Ringmaster.xcodeproj -scheme Ringmaster -destination "id=$IOS_UDID" -derivedDataPath "$HOME/ringmaster-heavy/ios-signed-dd" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= > "$at/build.log" 2>&1 & app=$!
xcodebuild build-for-testing -project ios/tools/press/Press.xcodeproj -scheme Press -destination "id=$IOS_UDID" -derivedDataPath "$HOME/ringmaster-heavy/ios-press-dd" > "$at/press-build.log" 2>&1 & presser=$!
( cd "$at" && openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Stand-in" -keyout ca.key -out ca.pem -addext basicConstraints=critical,CA:TRUE &&
  openssl req -newkey rsa:2048 -nodes -subj "/CN=studio.localhost" -keyout key.pem -out leaf.csr &&
  printf 'subjectAltName=DNS:studio.localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > ext &&
  openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -extfile ext -out cert.pem ) > "$at/certs.log" 2>&1 || { cat "$at/certs.log"; exit 1; }
sim keychain "$IOS_UDID" add-root-cert "$at/ca.pem" || exit 1
wait $app || { grep error: "$at/build.log" | cut -c1-300 | head; exit 1; }
wait $presser || { grep -E "error|FAILED" "$at/press-build.log" | cut -c1-300 | head; exit 1; }
node ios/tools/stand-in-board.mjs "$at" "$mode" > "$at/board.log" 2>&1 & bg+=($!)
until_ "the board is up" 40 '[ -s "$at/port" ]' || { cat "$at/board.log"; exit 1; }
sim install "$IOS_UDID" "$HOME/ringmaster-heavy/ios-signed-dd/Build/Products/Debug-iphonesimulator/Ringmaster.app" || exit 1
# pressing goes through iOS's accessibility, which a simulator loads only if it starts with it on
for k in AccessibilityEnabled ApplicationAccessibilityEnabled AutomationEnabled; do sim spawn "$IOS_UDID" defaults write com.apple.Accessibility $k -bool true; done
sim spawn "$IOS_UDID" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true # iOS's tip about its keyboard would cover the field
presser() { for _ in 1 2; do [ -e "$at/press/ready" ] || TEST_RUNNER_PRESS_DIR="$at/press" xcodebuild test-without-building -project ios/tools/press/Press.xcodeproj -scheme Press -destination "id=$IOS_UDID" -derivedDataPath "$HOME/ringmaster-heavy/ios-press-dd" >> "$at/presser.log" 2>&1 </dev/null; done; }
# in_ <light|dark>: the simulator started in that look, with a presser. While one runs nothing changes the look, and a second needs a fresh start
in_() {
  [ -z "${pressing:-}" ] || { n=$((n + 1)); echo end > "$at/press/$n.do"; wait "$pressing"; }
  rm -f "$at"/press/*.do "$at"/press/*.done "$at/press/ready"; n=0
  sim ui "$IOS_UDID" appearance "$1"; sim shutdown "$IOS_UDID"; sim boot "$IOS_UDID"; sim bootstatus "$IOS_UDID" > /dev/null
  sim status_bar "$IOS_UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularMode active --cellularBars 4
  presser & pressing=$!; bg+=($!)
  until_ "the presser is up, $1" 1000 '[ -e "$at/press/ready" ]' || { tail -20 "$at/presser.log" | cut -c1-300; exit 1; }
  [ "$(sim ui "$IOS_UDID" appearance)" = "$1" ] || { echo "FAILED: the simulator isn't $1"; exit 1; }
}
in_ dark

code=$(node -e 'import(process.cwd()+"/core/board/devices.mjs").then(m=>console.log(m.newCode(process.argv[1])))' "$at/state/.devices")
sim launch "$IOS_UDID" "$IOS_BUNDLE_ID" -scan "https://studio.localhost/pair#$code" > /dev/null
until_ "the app is approved" 80 'asked "^200 POST /api/pair by=nothing origin=no"'
sleep 2; press tap app "Open the board"
[ "$mode" != push ] && { . "ios/tools/$mode.sh"; untouched; [ $ok = 1 ]; exit; }
press see app "Turn on"; sleep 1; shot ask-dark
press tap app "Turn on"; press tap ios "Allow"
sleep 2

# to the Lock Screen, awake
lock() { sleep 1; press lock ios; sleep 1.5; press lock ios; sleep 1.5; } # to sleep, and awake again
lock
kept="30 days: long enough for a season’s walks"
push Decide D-12; press open ios "D-12, Answer 1"; sleep 1.5; shot lock-decide-dark; press tap ios "Answer 1"; answered D-12 "$kept"
sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -tab settings > /dev/null; sleep 4; press show app "on the Lock Screen of this phone"; shot settings-dark

# the rest in light, from the ask again, with a browser on the board that gets notifications too
RINGMASTER_CONFIG="$at/machine.json" RINGMASTER_STATE="$at/state" RINGMASTER_STATE_ROOT="$at/state" node --input-type=module -e '
  const at = process.cwd() + "/core/board/", { newCode, redeem, deviceName } = await import(at + "devices.mjs"), { subscribe } = await import(at + "push.mjs"), s = process.argv[1];
  const r = redeem(s + "/.devices", newCode(s + "/.devices"), { name: deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1", true) });
  subscribe(s + "/.push", { endpoint: "https://push.invalid/1", keys: { p256dh: "BPk", auth: "YXV0" } }, r.device.id);' "$at/state" || { echo "FAILED: no browser"; ok=0; }
in_ light; sim launch "$IOS_UDID" "$IOS_BUNDLE_ID" -notices.asked NO -notices.on NO > /dev/null; press see app "Also on this phone?"; sleep 1; shot ask-light; sim terminate "$IOS_UDID" "$IOS_BUNDLE_ID"
echo '{}' > "$at/Trailhead/.ringmaster/decisions-answers.json"; lock # asked again
push Decide D-12; press open ios "D-12, Answer 1"; sleep 1.5; shot lock-decide-light; press tree ios lock.txt; press tap ios "Answer 1"; answered D-12 "$kept"
push Decide D-15; press open ios "D-15, Yes"; press tap ios "Yes"; answered D-15 Yes
# with a key registered, Good on a branch needs it, so it is a button only while none is
mv "$at/etc/press-keys.json" "$at/etc/aside"
push Look L-7; press open ios "L-7, Good"; sleep 1; shot lock-look-light; press tap ios "Good"; answered L-7 Good
mv "$at/etc/aside" "$at/etc/press-keys.json"
# with Needs work alone iOS opens it straight to the field for the words
push Look L-8; grep -q good "$at/payload.json" && { echo "FAILED: L-8 offers Good"; ok=0; }; press open ios "L-8, Send"; shot lock-words; press type ios "Longest first"; press tap ios "Send"; answered L-8 "Needs work: Longest first"
push Run R-3; press open ios "R-3, Done"; press tap ios "Done"; answered R-3 Done
push Alarm W-1; press open ios "W-1, Silence 1 hour"; press tap ios "Silence 1 hour"; until_ "W-1: the board has the silence" 60 'asked "^200 POST /api/silence by=app"'

# an answer that needs the key isn't a button: the notification opens the item in the app
push Decide D-T41; press open ios "D-T41, Answer 2"; sleep 1.5; shot lock-needs-key; press see ios "Answer 2"; press none ios "Answer 1"
n0=$(grep -c "POST /api/action" "$at/requests.log")
press tap ios "D-T41"; press see app "Merge the snow line on the map?"; sleep 1.5; shot opened
[ "$(grep -c "POST /api/action" "$at/requests.log")" = "$n0" ] && ! grep -q T41 "$at/Trailhead/.ringmaster/decisions-answers.json" && echo "ok: opening it answered nothing" || { echo "FAILED: something was answered"; ok=0; }

# an answer to a question asked on opens its thread, not the first item that waits
press home ios; lock
push Answer Q9; press enter ios "Answer · Q9"; press see app "The lake loop. It is flat"; sleep 1.5; shot opened-answer

# what it showed isn't what waits there any more: not sent, and said. Last here, as the notice that says so stays
press home ios; lock; mv "$at/etc/press-keys.json" "$at/etc/aside"
push Look L-9; node -e 'const f=process.argv[1],fs=require("fs"),q=JSON.parse(fs.readFileSync(f));q.look.find(l=>l.id==="L-9").what="Four signs.";fs.writeFileSync(f,JSON.stringify(q))' "$at/Trailhead/.ringmaster/decisions.json"
sleep 1; press open ios "L-9, Good"; press tap ios "Good"; press see ios "It changed since"; sleep 1; shot lock-not-sent
grep -q "L-9" "$at/Trailhead/.ringmaster/decisions-answers.json" && { echo "FAILED: L-9 was answered"; ok=0; }
mv "$at/etc/aside" "$at/etc/press-keys.json"

# Apple gives a simulator its address in its own time, and the app hands it on by itself; then the app's Settings
if for _ in $(seq 120); do asked "^200 POST /api/app-push by=app" && break; sleep 0.25; done; asked "^200 POST /api/app-push by=app"; then echo "ok: the app gives the board its address"; else echo "not seen here: Apple gave the simulator no address, so the app had none to hand on (address.log)"; sim spawn "$IOS_UDID" log show --last 12m --style compact --predicate 'process == "apsd" AND (eventMessage CONTAINS "cert/nonce/sig" OR eventMessage CONTAINS "Disconnect token")' > "$at/address.log" 2>&1; fi
sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -tab settings > /dev/null; sleep 4; press show app "on the Lock Screen of this phone"; press tree app settings.txt; shot settings-light
sed -E 's/\?[^ ]*//' "$at/requests.log" | sort | uniq -c
untouched; [ $ok = 1 ]
