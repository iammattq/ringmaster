#!/usr/bin/env bash
# Builds the iPhone app on the Mac and uploads it to TestFlight (T1001). A team session runs it on the laptop, once the
# designer has done ios/tools/app-release.md, and only when they ask for a build.
#
#   upload-testflight.sh             builds, signs, checks with Apple, uploads
#   upload-testflight.sh --dry-run   all but the check with Apple and the upload; signs only if the Mac can
#
# It takes the commit that is checked out here, with nothing uncommitted; a real upload takes only the head of main.
# It uploads and stops there: it never sends a build to App Review or to testers, which stay the designer's.
#
# The Mac half runs as a heavy job, in heavy's own copy of the commit. It reads the Team, the certificate and the API key
# from where setup-signing.sh found them, and gives them to Xcode in a settings file it deletes at the end, so none is in
# the project. It stops at the first step that fails, says why, and keeps each step's full output on the Mac, in
# ~/ringmaster-upload/logs: that output names the Team, so it isn't brought back.
set -euo pipefail

die() { printf 'upload-testflight: %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------------------------------------------------- the laptop

laptop() {
  local dry=0 head commit
  case "$*" in '') ;; --dry-run) dry=1;; *) die "use: upload-testflight.sh [--dry-run]";; esac
  cd "$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
  [ -z "$(git status --porcelain)" ] || die "there are uncommitted changes here: a build is of a commit"
  head=$(git rev-parse HEAD); commit=${head:0:8}
  # an older commit of main would get a newer number than the build the phone has, and replace it
  [ $dry = 1 ] || [ "$head" = "$(git rev-parse main)" ] || die "$commit is not the head of main: only that is uploaded (--dry-run takes any commit)"
  echo "Ringmaster for iPhone, from $(git log -1 --format='%h "%s"' "$head")"
  # this branch's own config, as mac.sh does; an hour, since a job stopped during the upload leaves its result unknown;
  # HEAVY_COMMIT, since heavy takes its copy only once the Mac is free, and the files here may have changed by then
  HEAVY_COMMIT=$head RINGMASTER_PROJECT_CONFIG="$PWD/.ringmaster/config.json" exec ringmaster heavy "testflight-$commit" --on mac --kind ios --limit 60 bash ios/tools/upload-testflight.sh --on-mac "$dry"
}

# ------------------------------------------------------------------------------------------- the Mac, as builder

DIR="${HOME:?}/.ringmaster-signing"
WORK="$HOME/ringmaster-upload"
APP_ID=dev.ringmasterai.app
SHARED=''

setting() { sed -n "s/^$1=//p" "$DIR/settings" 2>/dev/null || true; }
shared() { sed -n "s/^$1=//p" "$SHARED/settings"; }
# a failed step's output, for the terminal: without the Team, the key's names, the name on the certificate and the other app's folder
masked() {
  if [ -n "$SHARED" ]; then
    sed -e 's/Apple Distribution: [^"(]*(/Apple Distribution: <name> (/g' -e "s/$(shared TEAM)/<Team>/g" -e "s/$(shared KEY_ID)/<Key ID>/g" -e "s/$(shared ISSUER_ID)/<Issuer ID>/g" -e "s#$SHARED#<signing folder>#g"
  else cat; fi
}
# step <name> <command…>: runs it with its output in the log; on a failure, says which step, shows the end of it and stops
step() {
  local name=$1 from=$SECONDS; shift
  N=$((N + 1)); LOG="$LOGS/$N-$(echo "$name" | tr ' ' '-').log"
  if "$@" </dev/null >"$LOG" 2>&1; then echo "  $name: done ($((SECONDS - from)) s)"
  else failed "$name"; fi
}
failed() {
  echo "  $1: FAILED"
  # the lines that say why, when there are any; then the end, whatever it says
  { grep -aE '(^|[^A-Za-z])(error|ERROR|Error):|errSec|refus' "$LOG" | sort -u | head -8 || true; echo '  …'; tail -8 "$LOG"; } | masked | sed 's/^/    /'
  die "stopped at: $1. Nothing after it was done. Full output on the Mac: $LOG"
}

# the build number: the time in UTC as <day>.<minutes>, or one more than the last upload's if that isn't higher
next_build() {
  local day min last lday lmin
  day=$(date -u +%Y%m%d); min=$((10#$(date -u +%H) * 60 + 10#$(date -u +%M)))
  last=$(cat "$DIR/last-build" 2>/dev/null) || last=0.0
  lday=${last%.*}; lmin=${last#*.}
  if [ "$day" -lt "$lday" ] || { [ "$day" -eq "$lday" ] && [ "$min" -le "$lmin" ]; }; then day=$lday; min=$((lmin + 1)); fi
  echo "$day.$min"
}

# same <what> <Info.plist> <key> <wanted>
same() {
  local got; got=$(plutil -extract "$3" raw -o - "$2" 2>/dev/null) || got='(nothing)'
  [ "$got" = "$4" ] || die "stopped: the $1 says $3 is $got, not $4"
}
# check_app <what> <Info.plist>: what Apple would refuse, or would ask the designer about at every upload
check_app() {
  same "$1" "$2" CFBundleVersion "$BUILD"; same "$1" "$2" CFBundleIdentifier "$APP_ID"
  same "$1" "$2" CFBundleIcons.CFBundlePrimaryIcon.CFBundleIconName AppIcon; same "$1" "$2" ITSAppUsesNonExemptEncryption false
}

# Xcode's settings for this build alone, over the project's own
xcode_settings() {
  echo "CURRENT_PROJECT_VERSION = $BUILD"
  if [ "$SIGN" = 1 ]; then printf '%s\n' "CODE_SIGN_STYLE = Manual" "DEVELOPMENT_TEAM = $(shared TEAM)" "CODE_SIGN_IDENTITY = $(shared CERT_SHA1)" "PROVISIONING_PROFILE_SPECIFIER = $(setting PROFILE)"
  else echo "CODE_SIGNING_ALLOWED = NO"; fi
}
export_options() {
  cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>signingStyle</key><string>manual</string>
  <key>teamID</key><string>$(shared TEAM)</string>
  <key>signingCertificate</key><string>$(shared CERT_SHA1)</string>
  <key>provisioningProfiles</key><dict><key>$APP_ID</key><string>$(setting PROFILE)</string></dict>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict></plist>
PLIST
}

altool() { API_PRIVATE_KEYS_DIR="$SHARED" xcrun altool "$@" --api-key "$(shared KEY_ID)" --api-issuer "$(shared ISSUER_ID)"; }
# altool logs this when there is no interrupted upload to resume, then uploads as usual
NO_RESUME="ERROR: \[ContentDelivery\.Uploader\.[^]]*\] Failed to create URL for 'CDUploaderStateInfoResumeFilePath'\."
# altool should fail by its exit code; its own error lines count too, but for that one
no_errors() { if [ -n "$(grep -avE "$NO_RESUME" "$LOG" | grep -aE '^\*\*\* Error|(^|[^A-Za-z])ERROR(:| ITMS)')" ]; then failed "$1"; fi; }

send_to_apple() {  # <.ipa>
  step "Apple's check" altool --validate-app "$1"; no_errors "Apple's check"
  # kept before the upload: Apple may have the number even if the upload then fails
  echo "$BUILD" > "$DIR/last-build"
  step "upload" altool --upload-package "$1"; no_errors "upload"
  [ -n "$(grep -a 'UPLOAD SUCCEEDED with no errors' "$LOG")" ] || die "the upload's result is unclear: altool reported no error, but didn't say the upload succeeded. Look in TestFlight before trying again. Full output on the Mac: $LOG"
}

on_the_mac() {
  local dry=$1 ready app ipa version; SIGN=1; N=0
  umask 077
  [ "$(uname -s)" = Darwin ] || die "this half runs on the Mac"
  [ "$(id -un)" = builder ] || die "this has to be the Mac's builder account, not $(id -un)"
  # first, what would stop the upload at the end
  echo "Signing, as setup-signing.sh finds it:"
  if ready=$(bash ios/tools/setup-signing.sh --on-mac check 2>&1); then SHARED=$(setting SHARED); else SIGN=0; fi
  printf '%s\n' "$ready"
  [ $SIGN = 1 ] || [ "$dry" = 1 ] || die "the Mac can't sign this app yet (ios/tools/app-release.md)"

  mkdir -p "$WORK/logs"
  # heavy runs one job at a time here, so a folder already there is a dead run's
  rm -rf "${HOME:?}"/ringmaster-upload/run.*
  RUN=$(mktemp -d "$WORK/run.XXXXXX"); trap 'rm -rf "${RUN:?}"' EXIT
  BUILD=$(next_build); LOGS="$WORK/logs/$BUILD"; mkdir -p "$LOGS"
  echo "Build number $BUILD$([ "$dry" = 0 ] || echo '. DRY RUN: nothing is uploaded, and the API key is not used')"

  xcode_settings > "$RUN/build.xcconfig"
  step "archive" xcodebuild -project ios/Ringmaster.xcodeproj -scheme Ringmaster -configuration Release -destination 'generic/platform=iOS' -archivePath "$RUN/Ringmaster.xcarchive" -derivedDataPath "$RUN/derived" -xcconfig "$RUN/build.xcconfig" archive
  app="$RUN/Ringmaster.xcarchive/Products/Applications/Ringmaster.app"
  check_app archive "$app/Info.plist"
  [ -f "$app/PrivacyInfo.xcprivacy" ] || die "stopped: the archive has no privacy manifest (PrivacyInfo.xcprivacy)"
  version=$(plutil -extract CFBundleShortVersionString raw -o - "$app/Info.plist")
  echo "  the archive is Ringmaster $version ($BUILD), with its icon and privacy manifest"
  if [ $SIGN = 0 ]; then
    echo "DRY RUN finished, unsigned. Not done, as the Mac can't sign this app yet: the signed archive, the export, Apple's check and the upload."
    return 0
  fi

  export_options > "$RUN/export.plist"
  step "export" xcodebuild -exportArchive -archivePath "$RUN/Ringmaster.xcarchive" -exportOptionsPlist "$RUN/export.plist" -exportPath "$RUN/export"
  ipa=$(ls "$RUN"/export/*.ipa 2>/dev/null) || die "stopped: the export made no .ipa file"
  unzip -p "$ipa" 'Payload/*.app/Info.plist' > "$RUN/ipa.plist"; check_app "exported app" "$RUN/ipa.plist"
  if [ "$dry" = 1 ]; then
    echo "DRY RUN finished: signed and exported. Not done, as both need the API key: Apple's check and the upload."
    return 0
  fi

  send_to_apple "$ipa"
  echo "UPLOADED Ringmaster $version ($BUILD). TestFlight shows it once Apple has processed it. Nothing was sent to App Review."
}

main() { if [ "${1:-}" = --on-mac ]; then on_the_mac "$2"; else laptop "$@"; fi; }
main "$@"
