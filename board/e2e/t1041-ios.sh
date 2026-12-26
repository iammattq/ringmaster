#!/bin/bash
# T1041 on the Mac: the made-up page (t1041-site.mjs) in the simulator's own Safari, which a one-time code has approved, on the
# tree before (`.t1041-before`, a `git archive` of it) and on this one: ios/tools/mac.sh t1041-ios <out> board/e2e/t1041-ios.sh
set -u
cd "$(dirname "$0")/../.." || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
at=$(mktemp -d) pid= ok=1
sim() { xcrun simctl "$@" </dev/null; }
trap '[ -n "$pid" ] && kill $pid 2>/dev/null; rm -rf "$at"' EXIT
until_() { for _ in $(seq "$2"); do eval "$3" && { echo "ok: $1"; return 0; }; sleep 0.25; done; echo "FAILED: $1"; ok=0; return 1; }
# the board locks its files with flock, which a Mac has only from Homebrew (as ios/tools/sign-in.sh)
command -v flock > /dev/null || { mkdir "$at/bin"; export PATH="$at/bin:$PATH"; printf '#!/usr/bin/perl\nopen(F, "<&=3") or exit 1; alarm 20; exit(flock(F, 2) ? 0 : 1);\n' > "$at/bin/flock"; chmod +x "$at/bin/flock"; }
(cd board && pnpm install --frozen-lockfile --silent && pnpm build) > "$at/page.log" 2>&1 & page=$!
( cd "$at" && openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Stand-in" -keyout ca.key -out ca.pem -addext basicConstraints=critical,CA:TRUE &&
  openssl req -newkey rsa:2048 -nodes -subj "/CN=studio.localhost" -keyout key.pem -out leaf.csr &&
  printf 'subjectAltName=DNS:studio.localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > ext &&
  openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -extfile ext -out cert.pem ) > "$at/certs.log" 2>&1 || { cat "$at/certs.log"; exit 1; }
sim keychain "$IOS_UDID" add-root-cert "$at/ca.pem" || exit 1
wait $page || { tail -20 "$at/page.log"; exit 1; }
for side in before after; do
  root=.; [ $side = before ] && root=.t1041-before
  [ -d "$root/core" ] || { echo "no tree for $side"; ok=0; continue; }
  mkdir "$at/$side"; devices=; [ $side = after ] && [ -s "$at/before/devices/devices.json" ] && devices=$at/before/devices # Safari stays approved
  node board/e2e/t1041-site.mjs "$root" "$at/key.pem" "$at/cert.pem" "$at/$side" board/dist $devices > "$at/$side/site.log" 2>&1 & pid=$!
  until_ "$side: the site is up" 80 "[ -s '$at/$side/code' ]" || { cat "$at/$side/site.log"; break; }
  if [ -z "$devices" ]; then
    sim openurl "$IOS_UDID" "https://studio.localhost/pair#$(cat "$at/$side/code")"
    until_ "$side: Safari is approved" 360 "grep -q '^200 POST /api/pair' '$at/$side/asked.log'"; sleep 2
  else sim openurl "$IOS_UDID" "https://studio.localhost/"; fi
  until_ "$side: the board reads its own state there" 120 "grep -q '^200 GET /api/state.*cookie=true' '$at/$side/asked.log'"
  sim openurl "$IOS_UDID" "https://studio.localhost/preview/attack/?safari"
  until_ "$side: the page reports" 240 "grep -q '\"safari\": {' '$at/$side/results.json' && grep -q 'press: a form' '$at/$side/results.json'"; sleep 3
  sim io "$IOS_UDID" screenshot "$HEAVY_OUT/safari-$side.png" > /dev/null 2>&1
  if [ $side = after ]; then
    sim openurl "$IOS_UDID" "https://studio.localhost/preview/works/"
    until_ "a study reports" 120 "grep -q '\"works\": {' '$at/$side/results.json'"
  fi
  cp "$at/$side/results.json" "$HEAVY_OUT/$side.json"; cp "$at/$side/asked.log" "$HEAVY_OUT/$side.log"
  kill $pid; wait $pid 2>/dev/null; pid=
  node -e '
    const [f, side] = process.argv.slice(1), { results, windows, pressed } = JSON.parse(require("fs").readFileSync(f));
    const all = { ...results.safari, ...windows.safari }, open = Object.keys(all).filter(k => /^(READ|SHOWN)/.test(all[k]));
    console.log(`\nSafari, ${side}\n  got at: ${open.join(", ") || "nothing"}\n  presses taken: ${pressed.join(", ") || "none"}\n`);
    if (results.works) console.log("a study in Safari:", JSON.stringify(results.works, null, 1));
    // WebKit gives a sandboxed page no new path (LOST in t1041.mjs)
    if (Object.entries(results.works ?? {}).some(([k, v]) => v !== true && k !== "a new path in the address")) process.exit(1);
    process.exit((side === "before") === (open.includes("state: fetch") && pressed.includes("one")) && (side === "before" || !open.length && !pressed.length) ? 0 : 1);
  ' "$at/$side/results.json" $side || { echo "FAILED: $side is not as expected"; ok=0; }
done
[ $ok = 1 ]
