#!/bin/sh
# T1051: the window a press on a queued card opens, and the press on the empty canvas (t1051.mjs).
#   ringmaster heavy t1051-check --kind capture --on pc --out <dir> sh board/e2e/t1051-pc.sh [--only=<name,…>]
set -eu
exec sh "$(dirname "$0")/t1059-pc.sh" --script t1051 "$@"
