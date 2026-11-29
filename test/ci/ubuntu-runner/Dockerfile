# A stand-in for the release check's runner (T327): GitHub's ubuntu-latest (ubuntu-26.04 since Nov 2026) with what
# .github/workflows/release-check.yml installs: node 24, pnpm 10, tmux, ffmpeg, rsync. Its coreutils are uutils' (Rust)
# multicall binary, as the runner's are. run.sh builds and runs it on the PC.
FROM node:24-bookworm AS node
FROM ubuntu:26.04
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git ca-certificates sudo procps psmisc \
      util-linux curl jq lsof xz-utils python3 build-essential faketime tmux ffmpeg rsync >/dev/null && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && npm i -g -s pnpm@10
RUN useradd -m -u 1001 runner && echo 'runner ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/runner \
      && mkdir -p /home/runner/work/ringmaster/ringmaster /home/runner/.pnpm-store && chown -R runner /home/runner
USER runner
RUN git config --global user.name release-check && git config --global user.email release-check@example.com \
      && git config --global init.defaultBranch main
# the runner's environment: its service's INVOCATION_ID (the runner runs under systemd), CI, UTC
ENV CI=true GITHUB_ACTIONS=true TZ=UTC INVOCATION_ID=0123456789abcdef0123456789abcdef
WORKDIR /home/runner/work/ringmaster/ringmaster
