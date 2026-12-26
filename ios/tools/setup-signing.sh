#!/usr/bin/env bash
# Lets the team sign this app and upload it to TestFlight (T1001). The designer runs it, on the laptop, in their own
# terminal; the steps around it are in ios/tools/app-release.md.
#
#   setup-signing.sh install <….mobileprovision>   puts the app's App Store profile on the Mac, then checks
#   setup-signing.sh check                         says whether the Mac is ready to sign, or what is missing
#   setup-signing.sh --remove                      deletes all of that and the upload script's logs, and nothing else
#
# The API key, the certificate and its keychain are the Apple team's, not one app's, and another app's own setup has
# already put them in the Mac's `builder` account. This script finds that folder (~/.<app>-signing) by what is in it and
# only ever reads it: nothing is copied, changed or deleted there. This app's own part is one profile where Xcode looks
# for it, and ~/.ringmaster-signing (its details, no secret). When that certificate is renewed, this profile is made again.
#
# The Mac's address is the machine config's `mac`, the one `ringmaster heavy --on mac` uses; RINGMASTER_MAC overrides it.
# The laptop half sends this file to the Mac's bash over SSH, followed by its input (the last line of the file).
set -euo pipefail

APP_ID=dev.ringmasterai.app
die() { printf 'setup-signing: %s\n' "$*" >&2; exit 1; }
note() { printf '%s\n' "$*" >&2; }

# ---------------------------------------------------------------------------------------------------------- the laptop

# on_mac <command>: runs this file's Mac half, with this function's own input as the command's input
on_mac() {
  local mac
  mac=${RINGMASTER_MAC:-$(node "$(dirname "$SELF")/../../core/machine.mjs" get mac)}
  [ -n "$mac" ] || die "no address for the Mac: \"mac\" in ~/.config/ringmaster/config.json, or RINGMASTER_MAC"
  [[ $mac =~ ^[A-Za-z0-9][A-Za-z0-9._@-]*$ ]] || die "the Mac's address must be an SSH host, or builder@<address>"
  { cat "$SELF"; cat; } | ssh -T -o ClearAllForwardings=yes -o ForwardAgent=no "$mac" /bin/bash -s -- --on-mac "$@"
}

laptop_install() {
  [ $# = 1 ] && [[ $1 == *.mobileprovision ]] || die "give one file, the profile you downloaded: a .mobileprovision"
  [ -f "$1" ] && [ -r "$1" ] || die "can't read this file: $1"
  { base64 < "$1" | tr -d '\n'; echo; } | on_mac install || die "not installed (see above)"
  # a second connection: signing has to work in a session that did not do the installing
  on_mac check </dev/null
}

# ------------------------------------------------------------------------------------------- the Mac, as builder

DIR="${HOME:?}/.ringmaster-signing"
PROFILES="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
SSL=/usr/bin/openssl

setting() { sed -n "s/^$1=//p" "$DIR/settings" 2>/dev/null || true; }
shared() { sed -n "s/^$1=//p" "$SHARED/settings"; }
# push_in <a profile's plist>: whether what it signs may get notifications
push_in() { [ "$(plutil -extract Entitlements.aps-environment raw -o - "$1" 2>/dev/null)" = production ]; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# sets SHARED, the folder with the team's key, certificate and keychain; on a failure prints why
find_shared() {
  local f d found=''
  SHARED=''
  for f in "$HOME"/.*-signing/settings; do
    d=$(dirname "$f")
    [ "$d" != "$DIR" ] && [ -f "$f" ] && [ -f "$d/certificate.pem" ] && [ -f "$d/keychain-password" ] || continue
    [ -z "$found" ] || { echo "two apps' signing folders are on the Mac, and this script can't tell which to use"; return 1; }
    found=$d
  done
  [ -n "$found" ] || { echo "no Apple Distribution certificate and API key on the Mac: the app that has them is set up first"; return 1; }
  SHARED=$found
  [ "$(shared THROWAWAY)" != 1 ] || { echo "the certificate on the Mac is a throwaway one"; return 1; }
}
# the keychain's password goes in on `security -i`'s input, so that it never shows in `ps`
unlock() { printf 'unlock-keychain -p %s "%s"\n' "$(cat "$SHARED/keychain-password")" "$SHARED/$(shared KEYCHAIN)" | security -i >/dev/null; }

mac_install() {
  local profile64 new team uuid bundle old have=0 i=0
  IFS= read -r profile64
  find_shared > "$T/why" || die "$(cat "$T/why")"
  # everything is checked here first: a wrong file leaves the profile already installed as it was
  new="$T/profile"; printf '%s' "$profile64" | base64 -D > "$new"
  # openssl, not `security cms`: that one needs a default keychain, which builder doesn't have
  $SSL cms -verify -noverify -inform DER -in "$new" -out "$new.plist" 2>/dev/null && plutil -lint -s "$new.plist" >/dev/null || die "the .mobileprovision file is not a provisioning profile"
  pl() { plutil -extract "$1" raw -o - "$new.plist" 2>/dev/null; }
  if pl ProvisionedDevices >/dev/null || pl ProvisionsAllDevices >/dev/null || [ "$(pl Entitlements.get-task-allow)" = true ] || [[ " $(/usr/libexec/PlistBuddy -c 'Print :Platform' "$new.plist" 2>/dev/null | tr '\n' ' ') " != *" iOS "* ]]; then
    die "this is not an App Store Connect profile for iOS (under Distribution, choose App Store Connect)"
  fi
  team=$(pl TeamIdentifier.0) || true; uuid=$(pl UUID) || true
  bundle=$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$new.plist" 2>/dev/null) || true
  [[ $uuid =~ ^[0-9A-Fa-f-]{36}$ ]] || die "the profile has no id"
  [ "${bundle#*.}" = "$APP_ID" ] || die "the profile is for another app: make it with the App ID $APP_ID"
  push_in "$new.plist" || die "the profile has no Push Notifications: tick it on the App ID $APP_ID, save, then Edit, Save and Download the profile"
  [ "$team" = "$(shared TEAM)" ] || die "the profile belongs to another Apple team than the certificate on the Mac"
  [[ $(pl ExpirationDate) > $(now) ]] || die "the profile has expired"
  $SSL x509 -in "$SHARED/certificate.pem" -outform DER | base64 | tr -d '\n' > "$T/cert"
  while pl "DeveloperCertificates.$i" > "$T/one"; do
    [ "$(tr -d ' \n' < "$T/one")" != "$(cat "$T/cert")" ] || have=1
    i=$((i + 1))
  done
  [ $have = 1 ] || die "the profile was made with another certificate. Edit it, choose the one that ends $($SSL x509 -in "$SHARED/certificate.pem" -noout -enddate | cut -d= -f2), and download it again"

  old=$(setting PROFILE)
  # a file of that name that this script didn't put there is another app's
  [ "$uuid" = "$old" ] || [ ! -e "$PROFILES/$uuid.mobileprovision" ] || cmp -s "$new" "$PROFILES/$uuid.mobileprovision" || die "another profile with this one's id is on the Mac: make a new one"
  mkdir -p "$DIR" "$PROFILES"
  mv "$new" "$PROFILES/$uuid.mobileprovision"
  printf '%s\n' "PROFILE=$uuid" "PROFILE_EXPIRES=$(pl ExpirationDate)" "CERT_SHA1=$(shared CERT_SHA1)" "SHARED=$SHARED" > "$DIR/settings.new"
  mv "$DIR/settings.new" "$DIR/settings"
  [ -z "$old" ] || [ "$old" = "$uuid" ] || rm -f "${PROFILES:?}/${old:?}.mobileprovision"
  note "Installed."
}

mac_check() {
  local missing='' sha
  no() { note "  missing: $1"; missing="${missing:+$missing; }$1"; }
  if ! find_shared > "$T/why"; then echo "NOT READY. Missing: $(cat "$T/why")."; return 1; fi
  sha=$(shared CERT_SHA1)
  if [ -f "$SHARED/AuthKey_$(shared KEY_ID).p8" ]; then note "  API key: there"; else no "the API key"; fi
  if $SSL x509 -in "$SHARED/certificate.pem" -noout -checkend 0 >/dev/null 2>&1; then note "  Certificate: there, until $($SSL x509 -in "$SHARED/certificate.pem" -noout -enddate | cut -d= -f2)"; else no "a certificate that hasn't expired"; fi
  cp /bin/echo "$T/binary"
  if unlock 2>"$T/why" && codesign -f -s "$sha" "$T/binary" 2>"$T/why" && codesign --verify "$T/binary" 2>>"$T/why"; then note "  Signing with no dialog: works"; else no "signing (codesign says:$(tail -1 "$T/why" | sed -e 's/^[^:]*binary://' -e "s#$SHARED#<signing folder>#g"))"; fi
  security find-identity -v -p codesigning "$SHARED/$(shared KEYCHAIN)" > "$T/ids" || true
  if grep -q "$sha" "$T/ids"; then note "  Trusted by macOS as Apple's: yes"; else no "a certificate macOS trusts (it may be revoked)"; fi
  if [ -z "$(setting PROFILE)" ]; then no "Ringmaster's App Store profile ('install')"
  elif [ ! -f "$PROFILES/$(setting PROFILE).mobileprovision" ] || [[ ! $(setting PROFILE_EXPIRES) > $(now) ]]; then no "a profile that hasn't expired: make a new one, then 'install'"
  elif [ "$(setting CERT_SHA1)" != "$sha" ]; then no "a profile made with the certificate now on the Mac: make a new one, then 'install'"
  elif ! $SSL cms -verify -noverify -inform DER -in "$PROFILES/$(setting PROFILE).mobileprovision" -out "$T/installed.plist" 2>/dev/null || ! push_in "$T/installed.plist"; then no "a profile with Push Notifications: tick it on the App ID, then Edit, Save and Download the profile, then 'install'"
  else note "  Profile: there, with Push Notifications, until $(setting PROFILE_EXPIRES | cut -dT -f1)"; fi
  if [ -n "$missing" ]; then echo "NOT READY. Missing: $missing."; return 1; fi
  echo "READY. The Mac can sign Ringmaster for TestFlight."
}

mac_remove() {
  local uuid; uuid=$(setting PROFILE)
  # the upload script's logs, which name the Team
  rm -rf "${HOME:?}/ringmaster-upload"
  [ -z "$uuid" ] || rm -f "${PROFILES:?}/${uuid:?}.mobileprovision"
  rm -rf "${HOME:?}/.ringmaster-signing"
  note "Ringmaster's profile, its details and the upload logs are off the Mac. The API key and the certificate stay: the other app uses them."
}

on_the_mac() {
  umask 077
  [ "$(uname -s)" = Darwin ] || die "that address is not a Mac"
  [ "$(id -un)" = builder ] || die "this has to be the Mac's builder account, not $(id -un)"
  T=$(mktemp -d); trap 'rm -rf "${T:?}"' EXIT
  case ${1:-} in install) mac_install;; check) mac_check;; remove) mac_remove;; *) die "unknown: ${1:-}";; esac
}

main() {
  local cmd=${1:-}; shift || true
  if [ "$cmd" = --on-mac ]; then on_the_mac "$@"; return; fi
  SELF=${BASH_SOURCE[0]}
  case $cmd in
    install) laptop_install "$@";;
    check) on_mac check </dev/null;;
    --remove|remove) on_mac remove </dev/null;;
    *) die "use: install <….mobileprovision> | check | --remove";;
  esac
}

# one line, and the last: on the Mac bash reads this file from its input, and what follows it is the command's own input
main "$@"; exit $?
