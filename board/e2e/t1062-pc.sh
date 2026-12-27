#!/bin/sh
# T1062: the plain sentence over the Flow map, checked or pictured on the PC (t1062.mjs).
#   ringmaster heavy t1062-check --kind capture --on pc --out <dir> sh board/e2e/t1062-pc.sh [--shots] [--only=<name,…>]
#   … sh board/e2e/t1062-pc.sh --before <commit> --shots   that commit's page, from this branch's script: the before pictures
exec sh board/e2e/t1059-pc.sh --script t1062 "$@"
