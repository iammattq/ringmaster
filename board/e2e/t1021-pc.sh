#!/bin/sh
# T1021: the send button and the other controls' hit areas on a phone, on <commit>'s board (which must fail) and on this
# branch's (which must pass), with this branch's script on both.
#   ringmaster heavy t1021 --kind capture --on pc --out <dir> sh board/e2e/t1021-pc.sh <the commit before> [--list] [--shots] [--only <…>]
set -eu
from=$1; shift
tmp=$(mktemp -d)
base=
trap '[ -z "$base" ] || kill "$base" 2>/dev/null || :; rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base; base=
cd board
old=0; new=0
# the two at the same time: each has its own browser and servers
node e2e/t1021.mjs "$tmp/base/board/dist" before "$@" >"$tmp/before.log" & base=$!
node e2e/t1021.mjs dist after "$@" >"$tmp/after.log" || new=$?
wait $base || old=$?; base=
cat "$tmp/before.log" "$tmp/after.log"
case " $* " in *" --shots "*) [ $old = 0 ] && [ $new = 0 ]; exit ;; esac
# (its own count of what failed: a script that broke exits 1 too)
[ $old = 1 ] && grep -q '^before: [0-9]* failed$' "$tmp/before.log" || { echo "the check should fail on $from and didn't, or broke (exit $old)"; exit 1; }
# (a wrong size with a mouse there isn't the failure it should have: the sizes this check holds the branch to are wrong)
if grep -q '^before: with a mouse, [0-9]* failed$' "$tmp/before.log"; then echo "the mouse sizes this check expects aren't $from's"; exit 1; fi
exit $new
