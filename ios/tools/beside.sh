#!/bin/sh
# The board's page at 390, to lay the app's pictures beside (beside.mjs), on the PC:
#   ringmaster heavy <label> --kind capture --on pc --out <dir> sh ios/tools/beside.sh [live <what push.sh studies brought back>]
set -eu
cd "$(dirname "$0")/../.."
(cd board && pnpm install --frozen-lockfile --silent && pnpm build) > /tmp/beside-build.$$ 2>&1 || { tail -30 /tmp/beside-build.$$; rm -f /tmp/beside-build.$$; exit 1; }
rm -f /tmp/beside-build.$$
[ $# = 0 ] || exec node ios/tools/beside.mjs "$@"
node ios/tools/beside.mjs & a=$!; node ios/tools/beside.mjs study; wait $a
