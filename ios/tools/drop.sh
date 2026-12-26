# Run by push.sh drop, on an app signed in to the stand-in board (the real server, a made-up project): what a Drop from the app
# does to that board's files (T1029). Then, on the sample, the pictures and the clip of what only a finger opens: the swipes.
q="$at/Trailhead/.ringmaster/questions.json"
has() { grep -q "$1" "$at"/Trailhead/.ringmaster/question*.json; }
is() { if eval "$2"; then echo "ok: $1"; else echo "FAILED: $1"; ok=0; fi; }
go() { sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -notices.asked YES "$@" > /dev/null; }
drops() { grep -c "^$1 POST /api/action" "$at/requests.log"; }
press see app "Turn on"; press tap app "Turn on"; press tap ios "Allow"; sleep 2 # for the notification at the end
go; press see app "Kites that fold flat"

press swipe app "left 170 Paper boats"; press see app "Park"; press none app "Drop"; shot real-with-tasks
go; press swipe app "left 170 Kites that fold flat"; press tap app "Drop"
press see app "Drop this idea?"; press see app "This deletes its chat."; sleep 1; shot real-confirm; is "asking deleted nothing" 'has "thin rods" && has Kites'
press tap app "Keep"; sleep 1; is "Keep deleted nothing" 'has "thin rods" && has Kites'

press swipe app "left 170 Kites that fold flat"; press tap app "Drop"; press see app "Drop this idea?"
# someone asks on while the confirm is up: its key is of a list that is no more
node -e 'const f=process.argv[1],fs=require("fs"),q=JSON.parse(fs.readFileSync(f));q.push({id:"Q9",followUp:"Q1",at:new Date().toISOString(),text:"How long a tail?"});fs.writeFileSync(f,JSON.stringify(q))' "$q"
no=$(drops 400); press tap app "Drop"; press see app "Something on it changed since you were asked"; sleep 1; shot real-asked-again
is "an old key deleted nothing" 'has "thin rods" && has Kites && has "How long a tail" && [ "$(drops 400)" -gt "$no" ]'
press tap app "Drop"; until_ "the right key deleted it, and its chat" 60 '! has Kites && ! has "thin rods" && ! has "How long a tail"'
press see app "Kites that fold flat: dropped"; shot real-dropped; is "the others stay" 'has "Paper boats" && has "Wax them" && has "A lantern"'

# in a chat, from its "…"
press tap app "A lantern for the porch"; press see app "Tin, with a lid."; press tap app "More"; sleep 1; shot real-chat-menu; press tap app "Drop"; press see app "Drop this idea?"; press tap app "Drop"
until_ "a Drop from the chat deleted it" 60 '! has "A lantern" && ! has "Tin, with a lid"'; press see app "A lantern for the porch: dropped"

# a notification of one that was dropped, with the app closed
sim terminate "$IOS_UDID" "$IOS_BUNDLE_ID"; push Decide D-12
node -e 'const f=process.argv[1],fs=require("fs"),p=JSON.parse(fs.readFileSync(f));p.id="Q1";delete p.aps.category;p.aps.alert={title:"Answer · Q1",body:"Cotton holds best."};fs.writeFileSync(f,JSON.stringify(p))' "$at/payload.json"
press lock ios; sleep 1.5; press lock ios; sleep 1.5; sim push "$IOS_UDID" "$IOS_BUNDLE_ID" "$at/payload.json" > /dev/null; sleep 2
press enter ios "Answer · Q1"; press see app "This idea was dropped"; press see app "Paper boats"; sleep 1; shot real-link
sed -E 's/\?[^ ]*//' "$at/requests.log" | sort | uniq -c

# the sample's pictures of an open swipe, and in light the clip: Done by swipe, then Drop and its confirm
swiped() {
  sample; press swipe app "left 170 Trail conditions from other hikers"; sleep 0.5; shot "ideas-swipe-$1"
  sample; press swipe app "right 90 A map that reads in the sun"; sleep 0.5; shot "ideas-swipe-done-$1"
}
sample() { sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" -board sample > /dev/null; press see app "Trail conditions from other hikers"; }
swiped dark; in_ light; swiped light
sample; sleep 1
xcrun simctl io "$IOS_UDID" recordVideo --codec h264 --force "$HEAVY_OUT/ideas-swipe.mp4" 2> "$at/rec" < /dev/null & rec=$!
for _ in $(seq 40); do grep -q "Recording started" "$at/rec" && break; sleep 0.1; done
sleep 1; press swipe app "right 330 A map that reads in the sun"; sleep 1.5
press swipe app "left 170 Trail conditions from other hikers"; sleep 0.8; press tap app "Drop"; press see app "Drop this idea?"; sleep 1.5; press tap app "Drop"; press see app "Trail conditions from other hikers: dropped"; sleep 1.5
kill -INT $rec; wait $rec
