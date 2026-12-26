#!/bin/bash
# On the Mac, as a heavy check: each line of clips.txt is "<name> <launch arguments>", recorded in light, or in dark with
# LOOK=dark HEAVY_ENV=LOOK. The app plays the clip itself (App/Demo.swift) and prints when it starts and ends; offsets.txt
# says where that is in each recording.
set -u
cd "$(dirname "$0")" || exit 1
sim() { xcrun simctl "$@" </dev/null; }
now() { perl -MTime::HiRes=time -e 'print time'; }
sim status_bar "$IOS_UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularMode active --cellularBars 4 >/dev/null
for d in com.apple.keyboard.preferences com.apple.Preferences; do sim spawn "$IOS_UDID" defaults write $d DidShowContinuousPathIntroduction -bool true; done # as in shots.sh
LOOK=${LOOK:-light}; sim ui "$IOS_UDID" appearance "$LOOK"
sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" >/dev/null; sleep 6
while read -r name args; do
  [[ "$name" =~ ${ONLY:-.} ]] || continue
  # shellcheck disable=SC2086
  sim launch --terminate-running-process --stdout="$HEAVY_OUT/$name.log" "$IOS_UDID" "$IOS_BUNDLE_ID" $args -look "$LOOK" >/dev/null &
  xcrun simctl io "$IOS_UDID" recordVideo --codec h264 --force "$HEAVY_OUT/$name.mp4" 2> "$HEAVY_OUT/$name.rec" </dev/null & rec=$!
  for _ in $(seq 40); do grep -q "Recording started" "$HEAVY_OUT/$name.rec" && break; sleep 0.1; done
  t=$(now)
  for _ in $(seq 100); do grep -q "MARK end" "$HEAVY_OUT/$name.log" 2>/dev/null && break; sleep 0.25; done
  sleep 0.3; kill -INT $rec; wait $rec
  awk -v t="$t" -v n="$name" '/^MARK/ { printf "%s %s %.2f\n", n, $2, $NF - t }' "$HEAVY_OUT/$name.log" | tee -a "$HEAVY_OUT/offsets.txt"
done < clips.txt
