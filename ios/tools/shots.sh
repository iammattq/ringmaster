#!/bin/bash
# On the Mac, as a heavy check: each line of frames.txt is "<name> <launch arguments>", taken in light, then all again in
# dark. ONLY=<regex> with HEAVY_ENV=ONLY takes some of them.
set -u
cd "$(dirname "$0")" || exit 1
sim() { xcrun simctl "$@" </dev/null; }
sim status_bar "$IOS_UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularMode active --cellularBars 4 >/dev/null
# a new simulator's keyboard opens on a tip about sliding a finger
for d in com.apple.keyboard.preferences com.apple.Preferences; do sim spawn "$IOS_UDID" defaults write $d DidShowContinuousPathIntroduction -bool true; done
sim launch --terminate-running-process "$IOS_UDID" "$IOS_BUNDLE_ID" >/dev/null; sleep 6 # the first launches of a new simulator are slow
for look in light dark; do
  sim ui "$IOS_UDID" appearance $look; sleep 1
  echo "$look: the simulator says $(sim ui "$IOS_UDID" appearance)"
  while read -r name args; do
    [ -n "$name" ] && [ "${name#\#}" = "$name" ] || continue
    [[ "$name" =~ ${ONLY:-.} ]] || continue
    # shellcheck disable=SC2086
    sim launch --terminate-running-process --stdout="$HEAVY_OUT/$name-$look.log" "$IOS_UDID" "$IOS_BUNDLE_ID" $args -look $look >/dev/null || { echo "didn't open: $name"; exit 1; }
    sleep "${SETTLE:-2.5}";
    sim io "$IOS_UDID" screenshot "$HEAVY_OUT/$name-$look.png" >/dev/null 2>&1 || echo "no picture: $name-$look"
  done < frames.txt
done
