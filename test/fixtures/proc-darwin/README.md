# macOS ps/lsof output (T270)

**Written from the documented formats, not recorded on a Mac** (no Mac on hand; T267 fork 1). They follow ps(1) and
lsof(8) on macOS: `ps -axo pid=,ppid=,stat=,lstart=,args=` (right-aligned pid columns, `lstart` as
`Tue Nov  4 08:01:12 2026` with a space-padded day, args last so it may hold spaces), `ps -axo pid=,comm=` (comm is the
program's full path on macOS), and `lsof -w -a -d cwd -Fpn` (one field per line: `p<pid>`, `f<fd>`, `n<name>`). Run
under `LC_ALL=C`, as core/proc.mjs does. Replace them with real recordings at M6 (the real-Mac session).

The processes: launchd (1), Ghostty (512) running a login shell (600), a Claude Code native binary named by its version
(700, the PM, `--name pm-proj`), two of its Bash-tool shells (710, 711) with a child each (720, 721), a member's Claude
from Homebrew named `claude` (800), Chrome (900, its path has spaces), a zombie (950), a `ringmaster heavy` job (960),
and a process whose stale session file names a reused pid (990).
