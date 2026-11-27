#!/usr/bin/env bash
# Commits the working tree's copy of the given files onto main and pushes, without touching HEAD or the index (the main
# checkout may be on someone else's branch). File paths are relative to the project's main checkout.
#
#   ringmaster commit "message" file...
#
# The commit ends with the config's `commitTrailer` line, if it has one.
set -euo pipefail
here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
vars="$(node "$here/env.mjs")" || { echo "ringmaster commit: no project here (set RINGMASTER_PROJECT)" >&2; exit 2; }
eval "$vars"
cd "$project"
msg="${1:?message}"; shift
[ $# -gt 0 ] || { echo "ringmaster commit: name the files to commit" >&2; exit 2; }
git fetch -q origin main
base=$(git rev-parse origin/main)
export GIT_INDEX_FILE=$(mktemp -u "${TMPDIR:-/tmp}/pm-index.XXXXXX")
git read-tree "$base"
git update-index --add -- "$@"
tree=$(git write-tree)
if [ "$tree" = "$(git rev-parse "$base^{tree}")" ]; then echo "nothing to commit"; rm -f "$GIT_INDEX_FILE"; exit 0; fi
c=$(printf '%s\n%s' "$msg" "${trailer:+$'\n'$trailer$'\n'}" | git commit-tree "$tree" -p "$base")
rm -f "$GIT_INDEX_FILE"; unset GIT_INDEX_FILE
git push -q origin "$c:refs/heads/main"
git update-ref refs/heads/main "$c" 2>/dev/null || true
git log --oneline -1 "$c" | cut -c1-90
