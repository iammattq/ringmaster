# Commands

`ringmaster help` prints every command with all its flags; this is the short version.

| | |
|---|---|
| **Set up** | `install`, `init`, `sync [--dry]`, `doctor`, `page` |
| **Run** | `pm [claude args]`, `board [--read-only]`, `watchdog [--dry]`, `previews` |
| **Team** | `team <name> <branch> <brief>`, `team auto …`, `team pick`, `team prune [--dry]`, `close <name>`, `sessions list\|sweep`, `reply [--back] <member> "<text>"`, `report progress\|done\|blocked\|question "<text>"` (a member's) |
| **Work and the queue** | `next add\|take\|hold\|unhold\|unqueue\|close\|category`, `new-task <ID> <slug> "<title>"`, `ask '<json>'`, `looks add\|edit`, `answer <id>`, `withdraw <id> "<why>"`, `show <id>`, `status`, `checkin` |
| **Landing work** | `merge <branch> [<D###\|L###>] [--fix\|--feature\|--breaking]`, `reviewed`, `done`, `suite status\|run`, `commit "<msg>" <files>` |
| **Releases** | `release status\|plan\|ready\|tagged\|deploy`, `stats`, `metrics`, `eval` |
| **Heavy and external** | `heavy <label> --kind … <command>` (`--on pc` with a PC), `codex <card> -- <args>`, `frames <recording>` |

The PM uses most of the middle rows itself; as the designer you mostly need `install`, `init`, `pm`, and the board.
