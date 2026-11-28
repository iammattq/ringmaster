#!/usr/bin/env bash
# check.sh's stand-in run (T279): the new user's whole path in a throwaway Ubuntu 24.04 container, so the check is
# run for real before GitHub's Macs ever see it. Run it on a machine with docker (the PC):
#
#   ringmaster heavy t279-ci --kind suite --on pc bash test/mac-ci/linux-container.sh
#
# The container starts as a new Ubuntu user would have it, bar what a desktop has and a bare image lacks: sudo (with no
# password, as GitHub's runners have), curl, ca-certificates, python3 (drive.py's), and git (to clone this checkout).
# The user `newuser` clones this checkout's HEAD as main, then runs `check.sh all` as GitHub's Mac would. The Mac-only
# parts (Homebrew's removal and install, zsh) are skipped by check.sh's and install.sh's own OS tests; there is no
# systemd in a container, so the setup's "go on without them" is taken, and the board started by hand.
# Its logs come back in MAC_CI_LOGS on the host (default /tmp/mac-ci-logs-<pid>), the container is removed after.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
image="${MAC_CI_IMAGE:-ubuntu:24.04}"
logs="${MAC_CI_LOGS:-/tmp/mac-ci-logs-$$}"
mkdir -p "$logs"; chmod 777 "$logs"
command -v docker >/dev/null || { echo "linux-container.sh: no docker here" >&2; exit 2; }
sha="$(git -C "$repo" rev-parse HEAD)"
echo "Checking $sha in $image; logs in $logs"
# --init: a real pid 1 that reaps, as a machine has (the board and the member's window are detached)
docker run --rm --init -v "$repo:/src:ro" -v "$logs:/logs" -e SHA="$sha" "$image" bash -euc '
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq >/dev/null
  apt-get install -y -qq sudo curl ca-certificates python3 git >/dev/null
  useradd -m -s /bin/bash newuser
  echo "newuser ALL=(ALL) NOPASSWD:ALL" >/etc/sudoers.d/newuser
  # (the mount is root-owned, so git is told to trust it for the clone, then forgets it: the new user keeps no git config)
  su - newuser -c "git config --global --add safe.directory /src && git config --global --add safe.directory /src/.git && git clone -q --no-checkout /src ~/ringmaster && rm ~/.gitconfig && git -C ~/ringmaster checkout -q -B main $SHA"
  su - newuser -c "cd ~/ringmaster && MAC_CI_OK=1 MAC_CI_LOGS=/logs bash test/mac-ci/check.sh all"
'
