# Run by push.sh studies, on an app signed in to the stand-in board (the real server, a made-up project, studies.mjs): what the
# app's answers to a study and a build guide do there, and the unread count on both (T1043). An answer the board takes only from
# its own page isn't given from here: that one shows in the app is ArtifactTests'.
port=$(cat "$at/port") seen="?project=Trailhead"
# page <expression of s, the state the board's page gets>
page() { curl -s "http://127.0.0.1:$port/api/state$seen" | node --input-type=module -e '
  import fs from "node:fs"; const { unreadChats } = await import(process.cwd() + "/core/board/unread.mjs");
  const s = JSON.parse(fs.readFileSync(0)), news = unreadChats(s).map((u) => u.id).sort().join(), study = (n) => [...(s.studies ?? []), ...(s.studiesDecided ?? [])].find((x) => x.name === n), idea = s.ideas.find((i) => i.id === "Q1"), chat = s.questions.find((q) => q.id === "Q1");
  const v = new Function("s", "study", "idea", "chat", "news", "return " + process.argv[1])(s, study, idea, chat, news); console.log(typeof v === "string" ? v : JSON.stringify(v));' "$1" 2>&1; }
has() { for _ in $(seq 60); do [ "$(page "$2")" = "$3" ] && { echo "ok: $1"; return; }; sleep 0.25; done; echo "FAILED: $1. It has: $(page "$2" | cut -c1-600)"; ok=0; }
go() { sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -notices.asked YES "$@" > /dev/null; }
is() { if eval "$2"; then echo "ok: $1"; else echo "FAILED: $1"; ok=0; fi; }
press see app "Turn on"; press tap app "Turn on"; press tap ios "Allow"; sleep 2 # for the notification at the end

# unread, on both: news is what the board's own page counts
has "four chats are new on the board" news Q1,Q5,Q6,Q7
go; press tap app "Unread, 4"; sleep 1; shot real-unread
curl -s -X POST -H 'content-type: application/json' -d '{"kind":"question-read","id":"Q5"}' "http://127.0.0.1:$port/api/action$seen" | grep -q '"ok":true' || { echo "FAILED: the board can't read Q5"; ok=0; }
press see app "Unread, 3"; echo "ok: read on the board, it is off the app's count"
press tap app "Benches at the lake"; press see app "Oak lasts ten winters."
has "read in the app, it is off the board's" news Q1,Q7
go -unread yes; press tap app "Is the lake road open?"; press see app "once the snow has gone"
has "a question nothing was made from, read in the app, is off the board's" news Q1

# a study approved, one refined, one discarded
go -idea Q1 -list open; press see app "A clip on each corner"; sleep 1; shot real-list
press in app "A clip on each corner|Approve"; has "approved" 'study("case-clip")?.decided?.how ?? ""' go
press gone app "A clip on each corner|Approve"
press in app "A strap across it|Refine"; sleep 1; press write app "A softer cloth"
# something else holds the board's queue for longer than a press waits: it says so, and the words stay in the box
mkdir -p "$at/Trailhead/.ringmaster/.queue-lock"; ( exec 3< "$at/Trailhead/.ringmaster/.queue-lock"; flock 3; sleep 9 ) & held=$!; sleep 0.5
press in app "A strap across it|Send"; press see app "The queue is busy"; press see app "A softer cloth"; echo "ok: a busy board keeps the words"; sleep 1; shot real-busy; is "nothing was taken" '! grep -rq "A softer cloth" "$at/Trailhead/.ringmaster"'; wait $held
press in app "A strap across it|Send"; until_ "sent again, it is refined with its words" 60 'grep -rq "A softer cloth" "$at/Trailhead/.ringmaster"'; sleep 1; shot real-refined
press in app "Magnets in the edge|Discard"; sleep 1; shot real-discard; is "asking discarded nothing" '[ "$(page "!!study(\"case-magnet\")")" = true ]'
press tap app "Discard"; has "discarded" '!study("case-magnet")' true
is "its page is gone, the others stay" '[ ! -e "$at/previews/case-magnet" ] && [ -e "$at/previews/case-clip" ] && [ -e "$at/previews/case-strap" ]'

# the guide queued, and what is being made stopped
guide='chat.thread.find((t) => t.id === "Q2").answer.guide'
press in app "The folding map case|Queue"; has "queued" "!!$guide.queued" true
press gone app "The folding map case|Queue"; sleep 1; shot real-queued
is "the PM was told of it once" '[ "$(grep -rho "queued a build guide on the idea Q1" "$at/Trailhead" "$at/state" | wc -l)" -eq 1 ]'
press tap app "Stop"; has "the one being made is stopped" 'chat.work[0].state' stopped

# a chat renamed
go -idea Q1 -rename Q1; press see app "Rename"; sleep 1; shot real-rename; press write app ", redrawn"; press tap app "Rename"; has "renamed" 'idea.name ?? ""' "A map case for windy days, redrawn"
sed -E 's/\?[^ ]*//' "$at/requests.log" | sort | uniq -c
page 'JSON.stringify({ idea, studies: s.studies, decided: s.studiesDecided, chat }, null, 1)' > "$HEAVY_OUT/state.json"
cp -R "$at/Trailhead" "$at/previews" "$HEAVY_OUT/" # for the board's own page, taken on the PC
