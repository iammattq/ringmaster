# Run by push.sh approve, on an app signed in to the stand-in board (the real server, a made-up project, a key saved on its
# computer): an approval goes with one press, with no key asked and no page opened (T1087). The clip is of the first.
is() { if eval "$2"; then echo "ok: $1"; else echo "FAILED: $1"; ok=0; fi; }
go() { sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -notices.asked YES "$@" > /dev/null; }
posts() { grep -c "POST /api/action" "$at/requests.log"; }

go -page build -sheet foryou -item D-T41; press see app "Merge the snow line on the map?"; sleep 1; shot real-merge
is "nothing is sent before the press" '[ "$(posts)" = 0 ]'
xcrun simctl io "$IOS_UDID" recordVideo --codec h264 --force "$HEAVY_OUT/real-merge.mp4" 2> "$at/rec" < /dev/null & rec=$!
for _ in $(seq 40); do grep -q "Recording started" "$at/rec" && break; sleep 0.1; done
sleep 1; press tap app "a, Merge, Recommended"; sleep 1; shot real-merge-pressed
answered D-T41 Merge; sleep 3; kill -INT $rec; wait $rec
is "it went once" '[ "$(posts)" = 1 ]' # the log has a press only once it is answered, a moment after the board has it
is "the app asked for no key" '! grep -q "/api/touch" "$at/requests.log"'
press see app "New"; echo "ok: the app is still in front"; shot real-merge-gone

# the key an earlier app made is looked for once: the real keychain answered, and that is noted. A simulator has no chip, so none is there
kept="$(sim get_app_container "$IOS_UDID" "$IOS_BUNDLE_ID" data)/Library/Preferences/$IOS_BUNDLE_ID.plist"
until_ "the app looked for its old key and won't again" 40 '[ "$(plutil -extract "press-key-gone" raw "$kept" 2>/dev/null)" = true ]'

# a look and its merge: one press for both
before=$(posts); go -page build -sheet foryou -item L-T42 -press 0; press see app "Back to the look"; press tap app "a, Merge, Recommended"
answered D-T42 Merge; answered L-T42 Good; sleep 1
is "both went as one press" '[ "$(posts)" = $((before + 1)) ]'
sed -E 's/\?[^ ]*//' "$at/requests.log" | sort | uniq -c
