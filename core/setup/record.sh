#!/usr/bin/env bash
# Records `ringmaster setup --intro` to a GIF and an MP4 (T256), with vhs (its own terminal: ttyd + headless
# Chromium), at 120x36 and 80x24, in a dark theme (#bebebe on #121212) and the JetBrainsMono Nerd Font.
# A heavy capture: run it on the PC,
#   ringmaster heavy t256-intro --kind capture --on pc --out <out> bash core/setup/record.sh <out>
# Needs vhs, ttyd and ffmpeg on PATH and the font installed. GLYPHS=octant|braille (default octant). JetBrainsMono has
# no octants (U+1CD00) and xterm.js draws none itself, so the font list falls back to GNU Unifont Upper 16 for them
# (unifont_upper-16.*.otf from unifoundry.com in ~/.local/share/fonts; record.sh stops if it's missing).
#   record.sh <out> steps     the opening, then the steps on a scripted machine (demo.mjs): welcome, the checks, a
#                             failure and its r, a fix and its yes
#   record.sh <out> doctor    `ringmaster setup --doctor` on a scripted machine (demo.mjs --doctor, T277), at 120x36:
#                             a healthy run, then one with Codex missing (optional: answered n, so skipped), the
#                             board's unit failed and the watchdog's timer stopped, the board's fix answered y and
#                             the timer's n, and the end page's undo; each end page
#                             scrolled to its top (PgUp) and back (PgDn)
#   record.sh <out> e2e arch|ubuntu
#                             the whole thing on a clean machine: a fresh docker container with a user who can sudo
#                             and nothing else, install.sh from this commit, then every step of the setup, answered
#                             by the tape. Dummy credentials stand in for the Claude sign-in (never real ones); the
#                             container has no user bus, so the setup's s goes on without the units; python3 is missing
#                             until a helper installs it, so the failure page and its r are on the recording.
#   record.sh <out> e2e fedora
#                             the same on Fedora, whose own node is new enough: install.sh's dnf lists what it adds
#                             and asks. python3 is put in beforehand (its failure page is on the Arch recording).
#   record.sh <out> e2e ubuntu npm
#                             the same, on an Ubuntu that has the distro's node 18 and npm already: install.sh lists
#                             what removing npm takes with it, and apt asks before it removes them.
#   record.sh <out> e2e arch units
#                             the same, on a machine that boots systemd (a privileged container, systemd as its
#                             first process) with the user's manager running, as a desktop login has it: the units
#                             start, the board serves, and the done page opens it with xdg-open in Chromium, headless
#                             (there's no display), which saves what it shows to e2e-arch-units-board.png.
set -euo pipefail
out="${1:?usage: record.sh <out dir> [intro|steps|doctor|e2e arch [units]|e2e ubuntu [npm]|e2e fedora]}"
what="${2:-intro}"
distro="${3:-}"
variant="${4:-}"
units="" npm=""
case "$variant" in units) units=1 ;; npm) npm=1 ;; "") ;; *) echo "record.sh: e2e takes units (arch) or npm (ubuntu)" >&2; exit 2 ;; esac
mkdir -p "$out"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# a non-login ssh: the user-level installs (~/.local/bin) and nvm's node aren't on PATH yet
export PATH="$HOME/.local/bin:$PATH"
if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null; fi
fonts="$(fc-list)"
grep -q "JetBrainsMono Nerd Font" <<<"$fonts" || { echo "record.sh: the JetBrainsMono Nerd Font is not installed" >&2; exit 1; }
if [[ " ${GLYPHS:-octant} " == *" octant "* ]] && [ -z "$(fc-list ':charset=1cd00' family)" ]; then
  echo "record.sh: no font with the octants (U+1CD00): put GNU Unifont Upper 16 in ~/.local/share/fonts, or GLYPHS=braille" >&2; exit 1
fi
for tool in vhs ttyd ffmpeg node; do command -v "$tool" >/dev/null || { echo "record.sh: $tool is not on PATH" >&2; exit 1; }; done

theme='{ "name": "dark", "background": "#121212", "foreground": "#bebebe", "cursor": "#bebebe", "selection": "#2a2a2a",
  "black": "#121212", "red": "#e05252", "green": "#bce4e2", "yellow": "#d98a8a", "blue": "#c23030", "purple": "#a87878",
  "cyan": "#879cbd", "white": "#bebebe", "brightBlack": "#333333", "brightRed": "#f06a6a", "brightGreen": "#f0f0f0",
  "brightYellow": "#e8a5a5", "brightBlue": "#d84a4a", "brightPurple": "#c49a9a", "brightCyan": "#b0b0b0", "brightWhite": "#bebebe" }'

# The window's size in pixels for a terminal of `cols` x `rows`: vhs's cell for this font is about 12.2 x 26.7 px (line
# height 1, a pixel between letters: about the 2.2 to 1 of a real terminal, so the logo is round, not tall), but not
# exactly, so a short probe tape asks the terminal (stty size) and the window is nudged until it says cols x rows.
fit() {
  local cols="$1" rows="$2" w h r c try
  w=$((56 + cols * 1225 / 100 + 1)) h=$((56 + rows * 27 + 8))
  for try in 1 2 3 4 5; do
    cat >"$out/probe.tape" <<EOF
Output "$out/probe.gif"
Set Shell "bash"
Set FontFamily "JetBrainsMono Nerd Font"
Set FontSize 20
Set LineHeight 1.0
Set LetterSpacing 1
Set Padding 28
Set Width $w
Set Height $h
Hide
Type "stty size > '$out/probe.size'"
Enter
Sleep 300ms
EOF
    vhs "$out/probe.tape" >/dev/null 2>&1
    read -r r c <"$out/probe.size"
    if [ "$r" = "$rows" ] && [ "$c" = "$cols" ]; then rm -f "$out"/probe.*; echo "$w $h"; return; fi
    w=$((w + (cols - c) * 11)) h=$((h + (rows - r) * 31))
  done
  echo "record.sh: no window size gives $cols x $rows (last: $c x $r at ${w}x${h} px)" >&2; return 1
}

# vhs captures about nine frames a second of a busy screen, and plays what it got at its set rate (so a fast scene
# comes out short and sped up): the setup runs SLOW times slower (RINGMASTER_SLOW), vhs records at FPS / SLOW, and
# ffmpeg plays it back SLOW times faster, at FPS.
slow="${SLOW:-5}" fps="${FPS:-40}"
at() { echo "$(($1 * slow))ms"; } # a pause in the setup's own time
sizes="120x36 80x24"
[ "$what" = doctor ] && sizes=120x36
if [ "$what" = e2e ]; then
  case "$distro" in arch|ubuntu|fedora) ;; *) echo "record.sh: e2e needs arch, ubuntu or fedora" >&2; exit 2 ;; esac
  command -v docker >/dev/null || { echo "record.sh: docker is not on PATH" >&2; exit 1; }
  slow=1 fps="${FPS:-10}" sizes=120x36
  box="t256-e2e-$distro${variant:+-$variant}"
  # the container: a user `me` who can sudo (without a password, so the tape needn't type one), and nothing else
  docker rm -f "$box" >/dev/null 2>&1 || true
  if [ -n "$units" ]; then
    [ "$distro" = arch ] || { echo "record.sh: e2e units runs on arch (its Chromium is a package; Ubuntu's is a snap)" >&2; exit 2; }
    # systemd as the first process, a browser for xdg-open; the image is kept, so later runs start at once
    printf 'FROM archlinux:latest\nRUN pacman -Syu --noconfirm sudo chromium xdg-utils >/dev/null\nCMD ["/usr/lib/systemd/systemd"]\n' |
      docker build -q -t t256-e2e-arch-units - >/dev/null
    docker run -d --name "$box" --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock t256-e2e-arch-units >/dev/null
    timeout 60 bash -c "until s=\$(docker exec $box systemctl is-system-running 2>/dev/null); [ \"\$s\" = running ] || [ \"\$s\" = degraded ]; do sleep 1; done"
  elif [ "$distro" = fedora ]; then
    docker run -d --name "$box" fedora:latest sleep infinity >/dev/null
    docker exec "$box" bash -c 'dnf install -y -q sudo python3 >/dev/null'
  elif [ "$distro" = arch ]; then
    docker run -d --name "$box" archlinux:latest sleep infinity >/dev/null
    docker exec "$box" bash -c 'pacman -Sy --noconfirm sudo >/dev/null'
  else
    docker run -d --name "$box" ubuntu:24.04 sleep infinity >/dev/null
    # curl, certificates and tzdata: the bootstrap is `curl … | bash`, so a machine running it has them; and every installed
    # Ubuntu has tzdata, whose first install asks for a timezone (NodeSource's script pulls it in on a bare container)
    docker exec "$box" bash -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq sudo curl ca-certificates tzdata >/dev/null'
    # npm: the distro's own node (18) and npm are in already, as on a machine that once installed them
    if [ -n "$npm" ]; then docker exec "$box" bash -c 'DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs npm >/dev/null'; fi
  fi
  docker exec "$box" bash -c 'useradd -m -s /bin/bash me && echo "me ALL=(ALL) NOPASSWD: ALL" > /etc/sudoers.d/me'
  # the user's manager and bus, as a login starts them (docker exec opens no session, so it's started here), and the
  # session's variables for the shell the tape opens; xdg-open's browser (BROWSER, and the http handler) is Chromium,
  # headless, saving a shot
  envs="" after=""
  if [ -n "$units" ]; then
    uid="$(docker exec "$box" id -u me)"
    docker exec "$box" bash -c "loginctl enable-linger me && systemctl start user@$uid"
    envs="-e XDG_RUNTIME_DIR=/run/user/$uid -e DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$uid/bus"
    envs="$envs -e BROWSER=board-browser"
    docker exec "$box" bash -c 'printf "#!/bin/sh\nexec chromium --headless=new --no-sandbox --hide-scrollbars --window-size=1440,900 --virtual-time-budget=8000 --screenshot=/home/me/board.png \"\$@\"\n" > /usr/local/bin/board-browser
      printf "systemctl --user list-units \"ringmaster*\" --no-pager\ncurl -s -o /dev/null -w \"board: HTTP %%{http_code}\\\\n\" http://localhost:4777\n" > /home/me/after.sh
      chmod +x /usr/local/bin/board-browser
      mkdir -p /home/me/.local/share/applications /home/me/.config
      printf "[Desktop Entry]\nType=Application\nName=Board browser\nExec=board-browser %%u\nMimeType=x-scheme-handler/http;\n" > /home/me/.local/share/applications/board-browser.desktop
      printf "[Default Applications]\nx-scheme-handler/http=board-browser.desktop\nx-scheme-handler/https=board-browser.desktop\n" > /home/me/.config/mimeapps.list'
    # after the setup: the units running, and the board answering
    after=$'Type "clear; docker exec -u me '"$envs $box"$' sh /home/me/after.sh"\nEnter\nSleep 8s'
  fi
  # this commit, as a repo with a main to clone (RINGMASTER_REPO), and the install.sh in it
  rm -rf "$out/rm.git"; git init -q --bare "$out/rm.git"
  git -C "$here" push -q "$out/rm.git" HEAD:refs/heads/main; git -C "$out/rm.git" symbolic-ref HEAD refs/heads/main
  docker cp "$out/rm.git" "$box:/home/me/rm.git"; docker cp "$here/install.sh" "$box:/home/me/install.sh"
  # a stand-in sign-in: dummy credentials, so the sign-in check passes without a real account
  docker exec "$box" bash -c 'mkdir -p /home/me/.claude && echo "{\"claudeAiOauth\":{\"accessToken\":\"stand-in\",\"subscriptionType\":\"stand-in\"}}" > /home/me/.claude/.credentials.json
    printf "[user]\n\tname = Me\n\temail = me@example.com\n" > /home/me/.gitconfig; chown -R me:me /home/me'
  # Arch: python3 arrives a few seconds after pnpm does, as if from another terminal, so its failure shows and r passes.
  # Ubuntu has it before the checks: NodeSource's nodejs depends on python3
  # the package manager's own question after install.sh's yes: pacman (-Syu, no --noconfirm) asks before it upgrades,
  # and apt asks before it removes the distro's npm; on the line the cursor is on (vhs's Screen stops matching once the output scrolls)
  pmask=""
  [ "$distro" = arch ] && pmask=$'Wait+Line@600s /Proceed with installation\\?/\nSleep 3s\nType "Y"\nEnter'
  # apt (no -y) asks for NodeSource's nodejs, and before that for the npm removal
  apt=$'Wait+Line@600s /Do you want to continue\\?/\nSleep 3s\nType "Y"\nEnter\nSleep 2s'
  [ "$distro" = ubuntu ] && pmask="$apt"
  [ "$distro" = fedora ] && pmask=$'Wait+Line@600s /Is this ok/\nSleep 3s\nType "y"\nEnter\nSleep 2s'

  [ -n "$npm" ] && pmask="$apt"$'\n'"$apt"
  pywait="" nobus=$'Wait+Screen@60s /go on without them/\nSleep 3s\nType "s"'
  [ -n "$units" ] && nobus=""
  if [ "$distro" = arch ]; then
    docker exec -d "$box" timeout 1900 bash -c "for i in \$(seq 1800); do [ -x /home/me/.local/bin/pnpm ] && break; sleep 1; done; sleep 8; pacman -S --noconfirm python >/dev/null 2>&1"
    pywait=$'Wait+Screen@600s /python3 isn\'t installed/\nSleep 20s\nType "r"\nSleep 20s\nType "r"'
  fi
fi
# the tape's half for e2e: waits on what's on screen, since real installs take as long as they take
e2e_tape() {
  cat <<EOF
Type "docker exec -it -u me -w /home/me -e TERM=xterm-256color -e COLORTERM=truecolor -e LANG=C.UTF-8 -e RINGMASTER_GLYPHS=$glyphs $envs $box env RINGMASTER_REPO=/home/me/rm.git bash install.sh"
Enter
Wait+Screen@60s /1 or 2\?/
Sleep 2s
Enter
Wait+Screen@60s /Run it\?/
Sleep 3s
Type "y"
Enter
$pmask
Wait+Screen@600s /enter begin/
Sleep 3s
Enter
$nobus
Wait+Screen@60s /y yes . n no/
Sleep 3s
Type "y"
Sleep 3s
Wait+Screen@600s /y yes . n no/
Sleep 3s
Type "y"
$pywait
Wait+Screen@1200s /2 of 4/
Wait+Screen@1200s /enter go on/
Sleep 3s
Enter
Wait+Screen@60s /use this folder/
Sleep 2s
Type@120ms "my-app"
Sleep 1s
Enter
Wait+Screen@60s /y yes . n no/
Sleep 2s
Type "y"
Wait+Screen@300s /enter go on/
Sleep 3s
Enter
Wait+Screen@60s /enter close/
Sleep 6s
Enter
Sleep 2s
$after
EOF
}
for glyphs in ${GLYPHS:-octant}; do
  font="JetBrainsMono Nerd Font"; [ "$glyphs" = octant ] && font="JetBrainsMono Nerd Font, Unifont Upper"
  for size in $sizes; do
    cols="${size%x*}" rows="${size#*x}" name="$what${distro:+-$distro}${variant:+-$variant}-$size-$glyphs"
    wh="$(fit "$cols" "$rows")"; read -r width height <<<"$wh"
    cat >"$out/$name.tape" <<EOF
Output "$out/$name.raw.webm"
Set Shell "bash"
Set FontFamily "$font"
Set FontSize 20
Set LineHeight 1.0
Set LetterSpacing 1
Set Padding 28
Set Width $width
Set Height $height
Set Framerate $((fps / slow))
Set PlaybackSpeed 1
Set TypingSpeed 0
Set Theme $theme
Hide
Type "cd '$here' && export COLORTERM=truecolor RINGMASTER_GLYPHS=$glyphs RINGMASTER_SLOW=$slow && stty size > '$out/$name.size' && clear"
Enter
Sleep 500ms
Show
Sleep $(at 300)
EOF
    if [ "$what" = e2e ]; then
      e2e_tape >>"$out/$name.tape"
    elif [ "$what" = steps ]; then
      cat >>"$out/$name.tape" <<EOF
Type "node core/setup/demo.mjs"
Sleep $(at 200)
Enter
Sleep $(at 7000)
Enter
Sleep $(at 4500)
Type "r"
Sleep $(at 3500)
Type "y"
Sleep $(at 5000)
Enter
Sleep $(at 600)
EOF
    elif [ "$what" = doctor ]; then
      cat >>"$out/$name.tape" <<EOF
Type "node core/setup/demo.mjs --doctor"
Sleep $(at 200)
Enter
Wait+Screen@120s /Everything is ok/
Sleep $(at 2000)
PageUp
Sleep $(at 3000)
PageDown
Sleep $(at 2000)
Enter
Wait+Screen@120s /Codex isn't installed/
Sleep $(at 3000)
Type "n"
Wait+Screen@120s /service is failed/
Sleep $(at 2500)
Type "y"
Wait+Screen@120s /timer is inactive/
Sleep $(at 2500)
Type "n"
Wait+Screen@120s /enter go on/
Sleep $(at 2000)
Enter
Wait+Screen@120s /enter close/
Sleep $(at 2000)
PageUp
Sleep $(at 3000)
PageDown
Sleep $(at 3000)
Enter
Sleep $(at 600)
EOF
    else
      cat >>"$out/$name.tape" <<EOF
Type "bin/ringmaster setup --intro"
Sleep $(at 200)
Enter
Sleep $(at 6000)
Type "x"
Sleep $(at 600)
EOF
    fi
    vhs "$out/$name.tape"
    read -r r c <"$out/$name.size"
    [ "$r $c" = "$rows $cols" ] || { echo "record.sh: $name came out $c x $r, not $cols x $rows" >&2; exit 1; }
    ffmpeg -loglevel error -y -i "$out/$name.raw.webm" -vf "pad=ceil(iw/2)*2:ceil(ih/2)*2:color=0x121212,setpts=PTS/$slow" -r "$fps" -c:v libx264 -pix_fmt yuv420p -crf 18 "$out/$name.mp4"
    ffmpeg -loglevel error -y -i "$out/$name.mp4" -vf "fps=25,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" "$out/$name.gif"
    rm -f "$out/$name.raw.webm"
    if [ -n "$units" ]; then docker cp "$box:/home/me/board.png" "$out/e2e-arch-units-board.png" || echo "record.sh: no board.png: xdg-open didn't open the board" >&2; fi
    echo "$name: $cols x $rows (${width}x${height} px), $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$out/$name.mp4") s"
  done
done
ls -la "$out"
