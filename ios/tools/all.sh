#!/bin/bash
# On the Mac: the tests, the pictures and the recordings in one job (heavy runs one script); name some to run only those.
cd "$(dirname "$0")" || exit 1
[ $# -gt 0 ] || set -- test shots clips
for s in "$@"; do bash "./$s.sh" || exit; done
