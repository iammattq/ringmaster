#!/usr/bin/env bash
# Runs the suite (or the test files given) as the release check's runner does, in test/ci/ubuntu-runner's container (T327):
# from the repo's root on a machine with docker (the PC: `ringmaster heavy <label> --kind suite --on pc bash
# test/ci/ubuntu-runner/run.sh [files…]`). HEAD (under heavy, the snapshot of the tree, uncommitted work included) is
# cloned in as actions/checkout does (CI_DEPTH: its fetch-depth, default 0, the whole history, as the workflow asks;
# 1 is checkout's own default, a shallow clone), installed as the workflow does, then `pnpm test`. CI_CPUS (default 4,
# the runner's) caps the container's CPUs; --init stands in for the runner's systemd, which reaps orphans. CI_FAKETIME
# (e.g. "2026-11-29 00:40:00", UTC) starts the tests' clock there, through libfaketime.
set -euo pipefail
cd "$(dirname "$0")/../../.."
docker build -q -t ringmaster-ci-ubuntu26 test/ci/ubuntu-runner >/dev/null
docker run --rm --init --cpus="${CI_CPUS:-4}" -e CI_DEPTH="${CI_DEPTH:-0}" -e CI_FAKETIME="${CI_FAKETIME:-}" -v "$PWD:/src:ro" -v ringmaster-ci-pnpm:/home/runner/.pnpm-store \
  ringmaster-ci-ubuntu26 bash -c '
  set -euo pipefail
  sudo chown runner /home/runner/.pnpm-store
  git config --global --add safe.directory /src
  git init -q . && git remote add origin file:///src
  if [ "$CI_DEPTH" = 0 ]; then git fetch -q origin HEAD; else git fetch -q --depth "$CI_DEPTH" origin HEAD; fi
  git checkout -q --detach FETCH_HEAD
  pnpm config set store-dir /home/runner/.pnpm-store >/dev/null
  pnpm install --frozen-lockfile --reporter=silent
  pnpm --dir board install --frozen-lockfile --reporter=silent
  if [ -n "$CI_FAKETIME" ]; then exec faketime "$CI_FAKETIME" pnpm test "$@"; fi
  pnpm test "$@"' run "$@"
