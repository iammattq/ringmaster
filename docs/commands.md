# Commands

`ringmaster help` prints every command with all its flags; this is the short version.

| | |
|---|---|
| **Set up** | `install`, `init`, `sync [--dry]`, `doctor`, `page` |
| **Run** | `pm [--harness claude\|agy\|codex] [CLI args]`, `board [--read-only]`, `watchdog [--dry]`, `previews` |
| **Team** | `team <name> <branch> <brief>`, `team auto …`, `team pick`, `team prune [--dry]`, `close <name>`, `sessions list\|sweep`, `reply [--back] <member> "<text>"`, `report progress\|done\|blocked\|question "<text>"` (a member's) |
| **Work and the queue** | `guide [topic]`, `next add\|take\|hold\|unhold\|unqueue\|close\|category`, `new-task <ID> <slug> "<title>"`, `ask '<json>'`, `looks add\|edit`, `answer <id>`, `withdraw <id> "<why>"`, `show <id>`, `status`, `checkin` |
| **Landing work** | `merge <branch> [<D###\|L###>] [--fix\|--feature\|--breaking]`, `reviewed`, `done`, `suite status`, `land <ID> --direct` (designer only), `commit "<msg>" <files>` |
| **Releases** | `release status\|plan\|ready\|tagged\|deploy`, `stats`, `metrics`, `eval` |
| **Heavy and external** | `heavy <label> --kind … <command>` (`--on pc` with a PC), `codex <card> -- <args>`, `frames <recording>` |

The PM uses most of the middle rows itself; as the designer you mostly need `install`, `init`, `pm`, and the board.


### Codex as PM

Choose Codex in the board’s PM picker to save it for this project, or run
`ringmaster pm --harness codex` for one session. Sign in with the Codex CLI first.
On first launch, review and trust the Ringmaster hooks in Codex. A changed hook
command can trigger another review. The PM uses your Codex default model unless
the project’s PM settings specify a model.

Keep the interactive PM open in its Ringmaster tmux session for automatic member
messages and handoffs. During approvals, member questions wait for the PM to
finish its turn. The guard returns an explicit denial if its child process
fails or exceeds its 20-second deadline. If Codex skips a hook or the hook
process itself dies, Codex can continue the call under its sandbox permissions.

Codex can write to the project directory. For a project with an external
`dataDir`, authorize its existing directory in the machine's
`~/.config/ringmaster/config.json` using canonical absolute paths:

```json
{"codexDataRoots": {"/projects/example": "/data/example"}}
```

Keep Ringmaster's state, installed hooks, and machine settings outside both
writable directories. Commands that need host state may require approval.
Ringmaster runs project `extraGuards` for a Codex PM with
`codex sandbox -P :read-only`. A custom guard needs a CLI with this profile
and should print its findings to stdout.
