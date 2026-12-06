# Taking and starting work

## Take or hold

`ringmaster next` lists the approved queue. Keep parked ideas in To do. `next add` assigns the card number. Set the category with `--category` on add or `next category <id> <name>` before taking. Existing categories include feature, fix, polish, harness and research. Add one with `next category --new <name> "<meaning>"` only if none fits. `next take <id> --tier S|V|L|H` keeps the number unless deliberately renamed with `--as`. Use `next unqueue <id> "<why>"` to remove an unstarted card.

Start approved cards as slots allow. Hold conflicting cards with an explanation the board can show. Automatic holds use the brief's Touches, the running branch's diff, and queued touches. Holds you write are yours to lift. For a dependency write its brief when you hold it: `ringmaster next hold <id> "<reason>" --after <id>` (the reason is required; only `--after harness` stands without one). At the blocker's done, lift the hold and use `team … --base <branch>` to start stacked. The harness sends rebase notices after merges. A nudged card gets the next available start or an explanation on the board.

H covers core/, doorbell/, bin/, playbook/, .claude/, systemd/, .ringmaster/, package.json files, and the vitest/vite/jest config. test/ alone is product. Two H cards can run concurrently with disjoint Touches. Missing Touches counts as an overlap. Use `next hold <id> --after harness` to follow the harness line as the active cards change.

## Brief

- `ringmaster new-task <ID> <slug> "<title>" [feature…] --body <file|->` places the body above the ledger's Settled lines. Without a body it copies the template. Fill Target, Touches, exclusions (the template's “Not this”), Done =, steps of at most 20 minutes and Stop if. Done = names the touched tests on the PC, never the whole suite: the PR's check runs that once after review (T487). Use the inputs the card names. For a recording follow `ringmaster guide looks` before writing it.
- For L and H, name one or two existing `Watch:` signals above Settled. Signals include `refused <rule>`, `back <why>`, check minutes, rerun-pass, repair harness/board, incident type and answered minutes. A week after merge, a worse signal rings you once. Give the designer the before and after. A small sample is inconclusive. The Changes block later records the comparison.
- Brief a new check that can refuse work with a dry run on each registered project. Done = names the per-project results table. For a legitimate check-file exception record `Dry run: not needed: <why>`.
- For S use a short file or a paragraph stating the card ID, what, where, Done = and Touches. Only S cards batch, up to four on one branch with matching model, agent and effort. Require a commit for each fix, its subject starting with the card ID. Each kept commit supplies a done line. Route any visual change as V.
- A Codex brief declares `Codex: <runs> runs, <effort>`. The default budget is three runs at medium. Members invoke `ringmaster codex <card> -- …` on their own card. Present the first exploration as a look or decide and record the designer's pick with `ringmaster codex go <card>`. See `ringmaster codex status` for the card's gate or usage reset. Budget increases require the designer.

## Start or resume

Commit the brief. `ringmaster team auto <branch> <brief>` chooses the lowest free pool slot. `ringmaster team pick` reports the free slot or explains why each is busy. A free slot needs a clean tree, clear board status, no running member and no unanswered blocker or question. The designer sets the pool size (1–10, default 4). Role-named members start by name outside the pool. `ringmaster team` sets the member's now as it starts (a fresh start only; a resume or WAIT=1 leaves the line); you only correct it. Its commit hook updates progress on git 2.54 and later; on earlier git maintain the line yourself.

A new task opens a fresh conversation in its worktree. `CONTINUE=1` resumes the recorded conversation for that branch and brief. Use `RESUME=<id>` for a known older conversation; otherwise open it fresh. `WAIT=1` opens an idle Claude. The member's inbox and board use the short member name, and Claude messaging uses its session name `<project>-<name>` (older sessions can still have a bare name). Use the project's actual PM session name.

Let the card's agent, model and effort carry through. For new work the card's explicit agent overrides the project's default worker harness, which can match the PM (Codex maps to Claude). An existing conversation resumes with its recorded agent. `AGENT`, `MODEL` and `EFFORT` provide explicit overrides for fresh launches. Give an override its reason with `PICK_WHY="<why>"` beside `MODEL=`/`EFFORT=`: it goes on the launch's stamp (T467). Experiment sides are the launcher's, never yours to pick (T474): `SIDE=<side>` with `PICK_WHY="<why>"` overrides one card's opening block and is counted in `ringmaster experiment`. Antigravity workers use pool slots, refuse WAIT and max effort, and require at least 30% weekly Gemini allowance. An explicit Claude choice overrides a Gemini default. Unqueue drops model picks.

Before resuming or re-tasking read the last inbox line. Use `ringmaster reply <member> "<answer>"` for an open question. Follow the command's instructions if an older Claude needs SendMessage. An agy worker uses reply alone. `reply --back` resumes finished work for another round, by recorded branch when needed. Keep the designer's images and notes with it.

Relay a designer's stop with `ringmaster reply --stop <member> "<their words>"`, their words only: nothing added, no plan of yours under their name (T433).
