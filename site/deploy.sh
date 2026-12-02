#!/usr/bin/env bash
# ringmasterai.dev's deploy (T388): main's checkout to the Vercel project "ringmasterai", production, behind the
# designer's Vercel sign-in (Deployment Protection: Vercel Authentication on all deployments, as the designer's other Vercel projects). The
# build runs on Vercel (vercel.json: pnpm install --dir site, site/build.sh), never here. In order, each step refusing
# the deploy when it fails:
#   1. link: writes .vercel/project.json (gitignored) for the ringmasterai project, no `vercel link` (it would write an
#      .env.local token and edit .gitignore);
#   2. protection: reads the project back from the API; anything but ssoProtection.deploymentType "all" refuses;
#   3. upload list: `vercel deploy --dry` lists what would leave the laptop (.vercelignore decides); a path outside
#      vercel.json, install.sh and site/'s sources, or with any part starting with a dot (.env.local …), refuses;
#   4. `vercel deploy --prod`, then `vercel inspect --wait` until READY;
#   5. the check: without cookies, https://ringmasterai.dev/, /install.sh, the project's .vercel.app address and the
#      deploy's own address each answer 302 to vercel.com/sso-api. Anything else (a 200 above all) fails loudly: the
#      site is then public, and the deploy is still up.
# Usage: site/deploy.sh [--any-branch]   from main (refuses another branch or a tree with uncommitted changes to the
# uploaded files, unless --any-branch). Needs the Vercel CLI signed in as the designer (`pnpm dlx vercel whoami`).
# While the sign-in stays on, the install line (curl -fsSL https://ringmasterai.dev/install.sh | bash) works for no one
# else: they get Vercel's sign-in redirect, not the script.
set -euo pipefail

PROJECT=ringmasterai
PROJECT_ID=prj_YVhTHuQA7gO3kZLVEAZ37EhCOQoN
TEAM_ID=team_275FpZXJdHTvOVyAmxlXMvmr
DOMAIN=ringmasterai.dev
VERCEL_APP=ringmasterai.vercel.app
VERCEL=(pnpm dlx vercel@68.0.0)

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
say() { printf 'site/deploy.sh: %s\n' "$*"; }
die() { printf 'site/deploy.sh: %s\n' "$*" >&2; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# 0. the tree: main, nothing uncommitted in what goes up
branch="$(git rev-parse --abbrev-ref HEAD)"
if [ "${1:-}" != --any-branch ]; then
  [ "$branch" = main ] || die "on $branch, not main (site/deploy.sh --any-branch to deploy it anyway)"
  dirty="$(git status --porcelain -- vercel.json install.sh site .vercelignore)"
  [ -z "$dirty" ] || die "uncommitted changes in what goes up:
$dirty"
fi

# 1. link
mkdir -p .vercel
printf '{"projectId":"%s","orgId":"%s","projectName":"%s"}\n' "$PROJECT_ID" "$TEAM_ID" "$PROJECT" > .vercel/project.json

# 2. protection
"${VERCEL[@]}" api "/v9/projects/$PROJECT_ID?teamId=$TEAM_ID" --raw > "$tmp/project.json" 2>"$tmp/api.err" \
  || die "couldn't read the project back from the API: $(tail -3 "$tmp/api.err")"
protection="$(node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(p.ssoProtection?.deploymentType ?? "none")' "$tmp/project.json")"
[ "$protection" = all ] || die "the project's Vercel Authentication covers \"$protection\", not \"all\": refusing to deploy"
say "protection: Vercel Authentication on all deployments"

# 3. upload list
"${VERCEL[@]}" deploy --dry --json > "$tmp/dry.json" 2>"$tmp/dry.err" || die "the dry run failed: $(tail -3 "$tmp/dry.err")"
node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).files.map(f=>f.path).join("\n"))' "$tmp/dry.json" > "$tmp/files"
outside="$( { grep -vE '^(vercel\.json|install\.sh|site/(app/.+|build\.sh|next\.config\.mjs|package\.json|pnpm-lock\.yaml|postcss\.config\.mjs|tsconfig\.json))$' "$tmp/files"; grep -E '(^|/)\.' "$tmp/files"; } | sort -u || true)"
[ -z "$outside" ] || die "these would go up but aren't build inputs (fix .vercelignore):
$outside"
grep -qx install.sh "$tmp/files" && grep -qx site/package.json "$tmp/files" || die "the upload is missing install.sh or site/package.json"
say "uploading $(wc -l < "$tmp/files") files: vercel.json, install.sh and site/'s sources"

# 4. deploy, wait for READY
url="$("${VERCEL[@]}" deploy --prod --yes 2>"$tmp/deploy.err")" || die "the deploy failed: $(tail -5 "$tmp/deploy.err")"
url="$(printf '%s\n' "$url" | grep -Eo 'https://[^ ]+\.vercel\.app' | tail -1 || true)"
[ -n "$url" ] || die "the deploy printed no address: $(tail -5 "$tmp/deploy.err")"
"${VERCEL[@]}" inspect "$url" --wait --timeout 10m > "$tmp/inspect" 2>&1 || die "$url didn't come READY: $(tail -5 "$tmp/inspect")"
grep -q 'Ready' "$tmp/inspect" || die "$url isn't READY: $(cat "$tmp/inspect")"
say "$url is READY on production"

# 5. the check: no cookies, every address answers Vercel's sign-in
failed=0
for u in "https://$DOMAIN/" "https://$DOMAIN/install.sh" "https://$VERCEL_APP/" "$url/"; do
  hdrs="$(curl -sI --max-time 20 "$u" || true)"
  status="$(printf '%s\n' "$hdrs" | head -1 | tr -d '\r')"
  location="$(printf '%s\n' "$hdrs" | grep -i '^location:' | tr -d '\r' || true)"
  if printf '%s' "$status" | grep -q ' 302' && printf '%s' "$location" | grep -qiE '^location: https://vercel\.com/sso-api'; then
    say "ok    $u  $status  ${location%%\?*}"
  else
    say "FAIL  $u  ${status:-no answer}  $location"; failed=1
  fi
done
[ "$failed" = 0 ] || die "an address doesn't answer with the sign-in: if it's a 200, the site is public now (the deploy is still up)"
say "done: $url, behind the sign-in"
