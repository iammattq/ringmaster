#!/bin/sh
# On the Mac, as a heavy check: the unit tests, in the simulator heavy started; -only-testing:RingmasterTests/<suite> runs one.
cd "$(dirname "$0")/.." || exit 1
xcodebuild test -project Ringmaster.xcodeproj -scheme Ringmaster -destination "id=$IOS_UDID" -derivedDataPath "$HOME/ringmaster-heavy/ios-tests-dd" CODE_SIGNING_ALLOWED=NO "$@" > "$HEAVY_OUT/tests.log" 2>&1
code=$?
grep -E 'error:|✘|Test run with|TEST (SUCCEEDED|FAILED)' "$HEAVY_OUT/tests.log" | sort -u | head -60
exit $code
