#!/usr/bin/env bash
# Commits the working tree's copy of the given files onto main and pushes. The checkout's HEAD and index are left alone
# (it may be on someone else's branch), except when it is on main (T666): main then moves to the new commit, and the
# committed paths' index entries are set to it, so they don't show as staged reversions. A path whose index held a
# staged change of its own (neither main's old copy nor the committed one) keeps it, with a warning; other paths are
# never touched. File paths are relative to the project's main checkout.
#
#   ringmaster commit "message" file...
#
# The commit ends with the config's `commitTrailer` line, if it has one. While a landing round runs, a commit holding any
# path outside the config's fingerprintIgnore prints a warning (T762): that round's green result won't land.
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
# T886: a rule's words in a Knowledge document change only by a question the designer approved; git's own hook never runs
# here (no git commit), so the same check is asked of the tree
RINGMASTER_PROJECT="$project" node "$here/rule-guard.mjs" tree "$base" "$tree" || { rm -f "$GIT_INDEX_FILE"; exit 1; }
c=$(printf '%s\n%s' "$msg" "${trailer:+$'\n'$trailer$'\n'}" | git commit-tree "$tree" -p "$base")
rm -f "$GIT_INDEX_FILE"; unset GIT_INDEX_FILE
git push -q origin "$c:refs/heads/main"
# T762: a landing round running now tests against the old main; one warning line names the committed code paths (those
# outside fingerprintIgnore), since the round's green result won't land then. Never stops the commit
RINGMASTER_PROJECT="$project" node "$here/suite.mjs" _commitwarn "$@" || true
# Before main moves: for a checkout on main, each path whose index entry is main's old copy or the committed one
# (nothing of the designer's staged there), to refresh after.
on_main=; refresh=()
if [ "$(git symbolic-ref -q HEAD || true)" = refs/heads/main ]; then
  on_main=1
  for p in "$@"; do
    # the path's name in the repo (an absolute path or ./sub/x as given), from the new commit's tree
    f=$(git ls-tree -z --full-name --name-only "$c" -- "$p" 2>/dev/null | tr -d '\0' || true)
    new=; [ -n "$f" ] && new=$(git rev-parse -q --verify "$c:$f" 2>/dev/null || true)
    if [ -z "$new" ]; then echo "ringmaster commit: $p: can't find it in the commit; its index entry is left as it was" >&2; continue; fi
    staged=$(git rev-parse -q --verify ":$f" 2>/dev/null || true)
    old=$(git rev-parse -q --verify "HEAD:$f" 2>/dev/null || true)
    if [ "$staged" = "$old" ] || [ "$staged" = "$new" ]; then refresh+=("$p")
    else echo "ringmaster commit: $p has a staged change of its own; its index entry is left as it was" >&2; fi
  done
fi
git update-ref refs/heads/main "$c" 2>/dev/null || true
if [ -n "$on_main" ] && [ ${#refresh[@]} -gt 0 ] && [ "$(git rev-parse HEAD)" = "$c" ]; then
  git reset -q "$c" -- "${refresh[@]}" || true
fi
git log --oneline -1 "$c" | cut -c1-90
