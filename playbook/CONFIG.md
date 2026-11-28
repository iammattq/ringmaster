# Configuration

## The project: `.ringmaster/config.json`

Written by `ringmaster init` and committed with the project. Only `name` and `dataDir` are written; add the rest as the project needs.

| Key | What it does | Default |
|---|---|---|
| `environments` | The project's local and live environments, always in the board's header: `[{"name": "Local", "url": "http://localhost:5173"}, …]`. | none |
| `name` | The project's name: the team's name in members' prompts, the state folder's name. | the folder's name |
| `dataDir` | The data folder: queue, answers, board, ledger, inbox, watch, briefs (`tasks/`), `PM-HANDOFF.md`. | `.ringmaster` |
| `teamDir` | Where members' worktrees live, one folder per member. | `../<name>-team` |
| `pmName` | The PM session's name (what members message; team.sh tells them). | `pm-<name>` |
| `roles` | Each member's role file, by session name; `"*"` for anyone else. Paths are relative to the worktree. `ringmaster team prune` keeps these members' worktrees. | the playbook's `MEMBER.md` |
| `readFirst` | Files every member reads before its role (e.g. `["AGENTS.md"]`). | none |
| `install` | A command run in a member's worktree before its window opens (e.g. `pnpm install --frozen-lockfile --silent`). | none |
| `keep` | Names outside the pool whose worktrees `ringmaster team prune` never removes (e.g. `["fable", "lev"]`), beside the `roles` names. | none |
| `pool` | The worker count: the members eng1…eng<pool> that `ringmaster team auto`/`pick` reuse, each task in a new conversation (core/pool.mjs). 1–10; out of range is clamped with a warning. The board's settings button (In progress head) writes its own `pool` to `<data>/settings.json`, which wins over this. | 4 |
| `keepIgnored` | Ignored files a reused worktree keeps when a new task starts (names or globs matched against each part of a path), beside node_modules, .env* and .claude; everything else `git clean -X` would remove goes, only from a clean worktree. | none |
| `allowedTools` | Extra tools members may use without asking (e.g. `["Bash(pnpm:*)"]`). | git, ls, cat, grep, rg, find, head, tail, wc, sed, node, python3, mkdir, report.sh |
| `wholeSuite` | Adds to or loosens what the tool guard refuses on the laptop. Refused in every project, config or not (D260), while the PC is up (D262: with no PC set up, or after `ringmaster heavy` found it down, they run on the laptop): every test run, touched files included (T298: `vitest`, `jest`, `node --test`, `bun test`, `claude plugin test`, `pnpm\|npm\|yarn\|bun (run )?test`, `npm t\|tst`, `pnpm t` and any package script or turbo task named test, tests or spec), builds (`pnpm\|npm\|yarn (run )?build`, `vite build`, `tsc -b`, `next build`), and headless browsers (`playwright`, `chromium\|chrome --headless`, node/sh running an `e2e/` script, node with playwright or puppeteer); the reason names `ringmaster heavy <label> --kind … --on pc <command>`, which is always allowed, as is `pnpm install`. Typechecks and lint (`tsc`, `vue-tsc`, `eslint`, `biome`, scripts named typecheck, types, tsc or lint) are refused bare, PC up or down, and run as `ringmaster laptop <command>`: one slot shared by every session and project. While the PC is down, everything above runs that way too. A heavy wrapper inside `ringmaster laptop` is refused (it would wait behind its own slot). Plugin tests go to the PC like any test (Q417, replacing D266): heavy puts the PC's `~/.local/bin`, where Claude Code is, on the job's PATH. Keys: `scripts` (package scripts that always run everything), `deny` (more regexes, each judged on one part of the command), `wrappers` (commands that run another, e.g. `{"heavy.sh": {"args": 1, "flags": ["--kind"]}}`), `allow` / `allowPart` (regexes for a whole command / one part of it that may), `allowCwd` (folders where it may). See `core/tool-guard.mjs`. | the default list |
| `extraGuards` | Scripts the PM's Stop guard also runs, from the project root, with the hook's input on stdin; each prints one reason a line to send the PM back for. | none |
| `extraWatch` | Scripts the watchdog also runs each tick, from the project root; each prints run items for the board, one JSON object a line (`{id, title, what, commands}`), nothing when all is well (e.g. a machine that's down). | none |
| `busyFiles` | Lock files (a glob on the file name) whose text starts with the name of someone busy on purpose; the watchdog doesn't flag them. `ringmaster heavy` jobs need none: each leaves a card naming its worktree, which the watchdog reads (T96). | none |
| `heavy` | The PC route (`ringmaster heavy`): `{"pc": "<ssh host>", "repo": "<name on the PC>", "install": "<command>"}`, each optional: the host defaults to the machine's `pc`, the repo to the project's name, the install to pnpm or npm by the lockfile. | the machine's PC |
| `tmpScratch` | The project's tools' scratch folders the /tmp clean-up may delete once stale: `{"tmp": [regex…], "claude": [regex…]}`, names in `/tmp` and in Claude Code's `/tmp/claude-<uid>`. Anything not matched is never touched; `/tmp/ringmaster/<project>/` always is. Whatever the config says, the clean-up also removes the harness's test folders (`/tmp/ringmaster-test-*`) untouched for 2 hours, and Claude Code's edit snapshots (`/tmp/claude-<uid>/bash-edit-diff/`) of sessions that have ended, untouched for 12 hours. | none |
| `publicRepo` | The project's public repository URL (https, ssh and git@ forms all match): the push check (T245) counts it as one of the project's own remotes, so a push to it from any clone isn't refused as another project's main. With it set, the Cut item's tag command ends with `ringmaster release publish <v>` (T304): the tag's tracked tree goes up as one new commit on the public `main` (none of the private history), tagged `<v>`, with a GitHub release on that tag carrying the version's notes, through `gh` and its own sign-in. Before anything is pushed the snapshot's paths and text and the notes are checked for private project names (every registered project's name, folder name and PM name, and the machine config's `privateNames`; levain and ringmaster may be named): a hit stops it and names the file and line. Run again for a published version it does nothing; `--dry` builds and checks the snapshot only. | none |
| `publicAuthor` | The author and committer of `release publish`'s commits and tags, `"Name <email>"` (e.g. the GitHub no-reply address, D215). Required with `publicRepo` for a publish. | none |
| `suite` | The project's whole suite, run on main after every S merge and after a `merge --fix-red` (T104, core/suite.mjs), through `ringmaster heavy --kind suite --on pc`. | `pnpm test` |
| `deploy` | The project's deploy command (T170): a green Deploy on the newest release (Releases → Earlier releases, and the release dialog once Released) asks first, naming the command, then rings the PM, who runs `ringmaster release deploy <v>`. The board never runs it. **Where it runs (T216):** never in the main checkout, but in a temporary worktree checked out (detached) at the tag, under `/tmp/ringmaster/<project>/`, from its root, with `sh -c`; so it ships exactly the tagged commit however far main has moved on. Files git doesn't hold (no `node_modules`, no `.env.local`, no `.vercel`) aren't there unless `deployCopyIn` names them. The worktree is removed afterwards, success or not, and `release deploy` stamps the version deployed or deploy-failed itself (`ringmaster release deployed <v>` / `deploy-failed <v> "<why>"` still stamp by hand). `{tag}` is filled in with the tag (`v0.11.0`), `{version}` with the number (`0.11.0`); e.g. `"vercel deploy --prod"` (a `git checkout {tag}` is no longer needed, and still works). Only a tagged version deploys. | none: no Deploy |
| `deployCopyIn` | Paths (files or folders, relative to the repo; not the repo itself, nothing in `.git`, and not through a link that leads outside it) copied from the main checkout into the deploy's worktree before it runs: what the deploy needs that git doesn't hold, e.g. `[".vercel"]`. One that's missing fails the deploy before it runs. The deploy's output lists what was copied. | none |
| `deployCopyBack` | Paths the deploy writes, e.g. `["docs/releases/not-shipped.json", "RELEASED"]`. Once it succeeds (never on a failure), only what the deploy itself changed comes back: a path it created or changed is copied into the main checkout, one that was there and it removed is removed there, and one it left alone is left alone (main's copy may have moved on since the tag). A copy that fails doesn't undo the deploy: it's still marked deployed, and the output names what didn't come back. The deploy's output lists what came back. | none |
| `deployInstall` | `true`: run the config's `install` in the deploy's worktree before the deploy (a deploy that builds locally needs its dependencies). | false |
| `commitTrailer` | A line `ringmaster commit` adds to its commits. | none |

## The machine: `~/.config/ringmaster/config.json`

| Key | What it does |
|---|---|
| `designer` | The designer's name, as the board shows it. |
| `terminal` | The terminal for members' windows: `ghostty`, `xdg-terminal-exec`, or a program taking the command to run. Found if left out. |
| `memberWindows` | Where members run: `"hidden"` (the default) runs each in a tmux session of its own (`tmux -L ringmaster-<project>`, session `<project>-<name>`), with no window; Watch on its In progress card shows its screen, and Open terminal (on the laptop only) attaches a window to it. `"windows"` gives each its own terminal window, as before. With no tmux installed members open in windows (`ringmaster doctor` checks for it). |
| `workspace` | A Hyprland workspace for members' windows, so the designer's desktop stays clear. |
| `pc` | The designer's PC for heavy jobs: an SSH host (`ringmaster heavy`). |
| `pcInfo` | The PC's info file, a path from its home: `{gpu, renderer, slots, workers}`. Default `.ringmaster-pc.json`. |
| `pcLockDir` | The PC's slot locks, a folder from its home (or absolute): a PC job flocks any free `<i>.lock` there, a bench every slot, until the command ends, and marks its kind in `<i>.kind` beside `<i>.who`. A bench flocks `gate.lock` there as it starts waiting until it holds every slot, so no new job starts ahead of it, and benches queue for the gate on `next.lock`, so a bench behind a bench keeps its place. A job's command runs with the lock fds closed, so a child it leaves behind holds nothing. Any tool on the PC taking the same locks (a project's CI) shares the slots and counts as a suite. Default `.heavy-slots`. |
| `pcLimits` | How many PC jobs of each kind run at once: `{"suite": 5, "capture": 4, "build": 4}` by default (a key here overrides that kind). CI counts as a suite; a kind with no cap (or a job with no `--kind`) is bound only by the PC's slots; a bench always has the PC to itself, in its turn. |
| `port` | The board server's port (`ringmaster board`, localhost only). Default 4777. |
| `remoteHost` | The board on the phone: this machine's tailnet name (e.g. `laptop.tail1234.ts.net`), which `tailscale serve` proxies to the board. The board then accepts that name too, as Host and as an https Origin. Unset: localhost only. Tailscale's own access rules decide which devices reach it. |
| `previewsDir`, `previewsPort` | `ringmaster previews` (the `ringmaster-previews` service): the folder of built previews it serves, default `~/.local/share/ringmaster-previews`, and its port on 127.0.0.1, default 4790. Reached from the phone behind `tailscale serve --set-path /preview`. |
| `tailscale` | Where Tailscale is, when not on PATH with its default socket (a user-space install): `{ "cli": "<path to tailscale>", "socket": "<path to tailscaled.sock>" }`. `ringmaster doctor` uses it to ask what `tailscale serve` serves. |
| `privateNames` | More names `ringmaster release publish` refuses to publish (T304), beside every registered project's own names; kept here, off the public repo. |
| `promptStates` | A folder of per-session JSON files (`{pid, cwd, state}`) a desktop hook writes; `state: "waiting"` means at a permission prompt. |
| `source` | The Ringmaster checkout `ringmaster sync` copies from (set by `ringmaster install`). |
| `projects` | The registered projects (added by `ringmaster init`); the watchdog looks at each. |

## Versions and updates

- **What reaches what:** `ringmaster sync` (at each PM start and every 5 minutes) makes a new harness version current.
  - Hooks and scripts use it at their next call.
  - The board server restarts itself onto it.
  - An open page reloads at a quiet moment, and shows a small "updated" note if the designer is mid-action.
  - The PM's doorbell keeps the version it started with until the PM restarts. The board's header and the PM's guard say so, once.
  - `ringmaster doctor` shows which version each part runs.
- **The compatibility rule:** the data files (core/types.d.ts) and the bell lines change only by adding fields. A reader must ignore fields it doesn't know and must not fail on a kind it doesn't know (an older doorbell rings an unknown bell kind as a plain line). Removing or renaming a field, or changing what one means, needs a version bump (the bell lines' `v`) that both sides handle in the same release.

## Environment

- `RINGMASTER_PM=1` marks the PM session (set by `ringmaster pm`); the PM's hooks do nothing elsewhere.
- `RINGMASTER_PROJECT`: the project's main checkout. Left out, it is the main worktree of the current folder's repo.
- `RINGMASTER_HARNESS` (`~/.local/share/ringmaster`), `RINGMASTER_STATE` (`~/.local/state/ringmaster/<name>`), `RINGMASTER_CONFIG` (the machine file), `RINGMASTER_SOURCE` and `RINGMASTER_REF` (what `sync` copies), `RINGMASTER_TMP`, `RINGMASTER_TMP_USAGE`, `RINGMASTER_CLAUDE_SESSIONS` and `RINGMASTER_STATE_ROOT` (the folder holding every project's state) override the defaults, mostly for tests.
