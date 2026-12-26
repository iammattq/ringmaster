#!/bin/sh
# From the repo's root on the laptop: ios/tools/mac.sh <label> <out folder> [a script and its arguments]. The Mac builds the app through heavy
# with this branch's config, not main's. No script: one picture of the app as it opens.
label=$1 out=$2; shift 2
RINGMASTER_PROJECT_CONFIG="$PWD/.ringmaster/config.json" exec ringmaster heavy "$label" --on mac --kind ios --out "$out" "$@"
