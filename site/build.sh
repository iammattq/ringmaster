#!/usr/bin/env bash
# ringmasterai.dev's deploy (T370): the Next.js static export in site/ (levain DS, pinned in site/package.json), copied to
# the out dir. The export also writes /install.sh (the repo's own installer, same commit) and /levain/themes.css (the
# pinned levain's generated themes), both read at build time, so neither has a copy in site/ to drift.
# Usage: site/build.sh [out dir, default dist], after `pnpm install --dir site`. vercel.json runs both.
# T388: site/deploy.sh (from main) puts it live at https://ringmasterai.dev, the Vercel project "ringmasterai", behind the
# designer's Vercel sign-in; Vercel runs this build from the files .vercelignore lets up.
# T379: SITE_BASE_PATH=/preview/site builds the tailnet preview (next.config.mjs's basePath); the built pages are then
# checked for a link, script, style or font that still points at the root, and the build fails naming each one.
#   site/build.sh --check-base <base path> <dir>   only that check, on a built folder
set -euo pipefail

# Each root-absolute href/src (HTML) or url() (CSS) in $2 outside base path $1, as "<file>: <ref>". A preconnect's
# href="/" is no load, so it's left out.
outside_base() {
  local base="$1" dir="$2" refs
  refs="$(grep -rEo --include='*.html' '<link rel="preconnect" href="/"|(href|src)="/[^"]*"' "$dir" || true)
$(grep -rEo --include='*.css' 'url\(["'"'"']?/[^)]*\)' "$dir" || true)"
  printf '%s\n' "$refs" | grep -v -e '^$' -e 'rel="preconnect"' | grep -vE "(\"|\(['\"]?)${base//./\\.}(/|\"|['\")])" || true
}

if [ "${1:-}" = --check-base ]; then
  bad="$(outside_base "$2" "$3")"
  if [ -n "$bad" ]; then printf 'site/build.sh: these still point at the root, not under %s:\n%s\n' "$2" "$bad" >&2; exit 1; fi
  exit 0
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${1:-$root/dist}"
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
cd "$root/site"
rm -rf out
pnpm exec next build
if [ -n "${SITE_BASE_PATH:-}" ]; then "$root/site/build.sh" --check-base "$SITE_BASE_PATH" out; fi
rm -rf "$out"
mkdir -p "$(dirname "$out")"
cp -r out "$out"
