#!/bin/sh
# The config's ios.build: there is no web build, so it only writes down the tools' versions, before xcodebuild runs, so
# they come back even when the app doesn't compile.
{ xcodebuild -version; xcrun --sdk iphonesimulator --show-sdk-version; xcrun simctl list runtimes; } > "$HEAVY_OUT/versions.txt" 2>&1
cat "$HEAVY_OUT/versions.txt"
