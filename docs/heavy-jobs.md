# Heavy jobs

Running whole test suites, benchmarks, builds and headless browsers, on the working machine or on a second machine (the PC).

Whole test suites, benchmarks, builds and headless browsers are heavy. In the PM's and members' sessions a hook refuses them as plain commands on the working machine when a PC is set up and up; the single way to run them is `ringmaster heavy`:

```sh
ringmaster heavy <label> --kind suite pnpm test
```

`--kind` is `suite`, `capture`, `bench` or `build`. With no PC set up this runs the command on the working machine, under a slot lock so concurrent jobs queue instead of piling up (`--on laptop` says so explicitly). Nothing else needs configuring: this is the default.

**If you have a second machine** (a "PC"), point Ringmaster at it and the same command runs there. Set `pc` in the machine config (`~/.config/ringmaster/config.json`) or `heavy.pc` in the project's config to an SSH host name. Then jobs go to the PC when it answers within 2 seconds, and to the working machine when it doesn't (the board shows a run item while it's down); `--on pc` insists on the PC:

```sh
ringmaster heavy <label> --kind suite --on pc pnpm test     # fails ("asked for the pc, but pc off") if the PC isn't there
```

On the PC the working tree is pushed to a bare repo (`~/<repo>.git`, made on first use), checked out, its dependencies installed when the lockfile changed, and the command run with its output streamed back. Jobs take slot locks on each machine so they never overload it, wait in arrival order when all are busy, and a bench takes the whole machine. Limits per kind (`pcLimits`) and the slot folder (`pcLockDir`) are in [`playbook/CONFIG.md`](../playbook/CONFIG.md); the rest is at the top of `core/heavy.mjs` and with each function there.
