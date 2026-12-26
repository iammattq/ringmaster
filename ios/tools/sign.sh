# Run by push.sh sign, on an app signed in to the stand-in board (the real server, a made-up project): this phone's key made in
# Settings, saved with the very command the board gives, and approvals signed with it (T1013). The simulator's Face ID is
# told what it sees. Its key is a stand-in: a simulator has no secure chip.
is() { if eval "$2"; then echo "ok: $1"; else echo "FAILED: $1"; ok=0; fi; }
go() { sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -notices.asked YES "$@" > /dev/null; }
face() { sleep 1.5; sim spawn "$IOS_UDID" notifyutil -p "com.apple.BiometricKit_Sim.pearl.$1"; }
rows="$at/Trailhead/.ringmaster/answer-presses.jsonl"
taken() { grep -c '"status":"received"' "$rows" 2>/dev/null || true; }
posts() { grep -c "POST /api/action" "$at/requests.log"; }
# keys <code to save, or nothing>: what the board says about its keys, from the Mac itself
keys() { node -e 'fetch(`http://localhost:${process.argv[1]}/api/press-keys${process.argv[2] ? "?save=" + encodeURIComponent(process.argv[2]) : ""}`).then(r => r.json()).then(k => console.log(process.argv[2] ? k.command : k.waiting.find(w => w.app)?.code ?? ""))' "$(cat "$at/port")" "${1:-}"; }
sim spawn "$IOS_UDID" notifyutil -s com.apple.BiometricKit.enrollmentChanged 1; sim spawn "$IOS_UDID" notifyutil -p com.apple.BiometricKit.enrollmentChanged

go -tab settings -at keys; press see app "Add this phone’s key to your board"; sleep 1; shot real-key-none
press tap app "Add this phone’s key to your board"; press see app "Not saved yet"; sleep 1; shot real-key-waiting
code=$(keys); is "the board shows the app's key as waiting: $code" '[ -n "$code" ]'; press see app "Code $code"

# not saved yet: it signs nothing, and the approval is left to Safari
before=$(grep -c "POST /api/touch" "$at/requests.log"); go -sheet foryou -item D-T41 -press 0; sleep 5; is "before it is saved nothing is signed or sent, though it was pressed" '[ "$(grep -c "POST /api/touch" "$at/requests.log")" -gt "$before" ] && [ "$(posts)" = 0 ] && [ "$(taken)" = "" -o "$(taken)" = 0 ]'

# the command from the board's page, without the sudo and at this board's own file
keys "$code" | sed -e 's/sudo //g' -e 's/ -o root -g root//' -e "s#/etc/ringmaster#$at/etc#g" > "$at/save"; sh "$at/save"
is "the file has both keys" 'grep -q "\"kind\": *\"app\"" "$at/etc/press-keys.json" && [ "$(grep -o "\"publicKey\"" "$at/etc/press-keys.json" | wc -l)" -eq 2 ]'
go -tab settings -at keys; press see app "Signs with Face ID"; sleep 1; shot real-key-saved

# with the key saved it waits behind the green button, and Face ID is asked only there
go -page build -sheet foryou -item D-T41 -press 0; press see app "1 approval waits for Face ID"; is "waiting, nothing is signed or sent" '[ "$(posts)" = 0 ]'
press tap app "Close"; sleep 1; shot real-waits; press tap app "1 approval waits for Face ID"; press see app "Approve with Face ID"; press see app "1 of 5 wait, in Trailhead"; sleep 1; shot real-list
press tap app "Approve with Face ID"; sleep 2; shot real-face-id-ask; n=$((n + 1)); echo "tree ios ask.txt" > "$at/press/$n.do"; sleep 5
if grep -q "label: 'OK'" "$at/press/ask.txt"; then press tap ios "OK"; elif grep -q "label: 'Allow'" "$at/press/ask.txt"; then press tap ios "Allow"; fi # iOS asks once whether the app may use Face ID
face nomatch; sleep 1.5; shot real-face-id-no; press tap ios "Cancel"
press see app "Approve with Face ID"; is "a face it doesn't know signed and sent nothing" '[ "$(posts)" = 0 ]'
press tap app "Approve with Face ID"; face match; answered D-T41 Merge
sleep 1; is "it went once" '[ "$(posts)" = 1 ]' # the log has a press only once it is answered, a moment after the board has it
is "the board's record says the app's key signed it" 'grep "\"signed\":" "$rows" | tail -1 | grep -oE "\"ids\":\[[^]]*\]|\"kind\":\"app\"" | tr "\n" " " | grep "D-T41.*app"'
sleep 1; shot real-signed

# a look and its merge: two lines, one Face ID, one press
before=$(posts); go -page build -sheet foryou -item L-T42 -press 0; press see app "Back to the look"; press tap app "a, Merge, Recommended"; press see app "2 approvals wait for Face ID"
press tap app "Close"; press tap app "2 approvals wait for Face ID"; press see app "Approve all 2 with Face ID"; sleep 1; shot real-list-two
press tap app "Approve all 2 with Face ID"; face match; answered D-T42 Merge; answered L-T42 Good
sleep 1 # as above
is "both went as one press, signed once" '[ "$(posts)" = $((before + 1)) ] && grep "\"signed\":" "$rows" | tail -1 | grep -oE "\"ids\":\[[^]]*\]|\"kind\":\"app\"" | tr "\n" " " | grep "T42.*T42.*app"'
sed -E 's/\?[^ ]*//' "$at/requests.log" | sort | uniq -c
