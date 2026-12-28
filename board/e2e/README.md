# Board checks in a real browser

Browsers never run on the laptop (D219). All of this runs on the PC, in one job, through `pc.sh`:

```sh
ringmaster heavy wb2-e2e --kind capture --on pc --out private/tasks/reports/WB2 sh board/e2e/pc.sh private/tasks/reports/WB2
```

- `fixture-server.mjs [port]`: a stand-in for `ringmaster board` that serves the built page and a sample project's state
  (`fixture/state.json` and its two images: invented, no real names or text), applies actions in memory, and has two
  test hooks (a version change, a 503). Times are shifted to read as now. With no port it takes a free one from the OS and prints it on its first line;
  every server here does, so two runs at once never collide.
- `interact.mjs <url>`: every interaction (park, Start, Drop; answers; Releases' filter), the retry after a 503, drafts surviving a reload, and the reload rules on a new version. PASS or FAIL each.
- `capture.mjs <url> <out>`: screenshots at 1440 and 390 wide, and a recording of a card opening into its dialog.

They use playwright-core (a devDependency) and the machine's Chromium (`CHROMIUM`, else the usual paths). The files each
action writes, and the bell line it rings, are the server's (core/board/actions.mjs) and tested there.

## Pictures by recipe

A card's before and after pictures come from a recipe, not a script of its own: `shots.mjs` starts the board, opens the
page at each width and mode, runs the frame's steps and saves the picture. Write `shots.json` in the card's report folder:

```json
{
  "card": "T17",
  "state": "ideas",
  "patch": { "next": [{ "id": "T9", "text": "A quieter click", "at": "2026-12-07T14:00:00.000Z" }] },
  "query": "?tab=project",
  "replies": { "/api/flow": { "cards": {}, "last": null } },
  "widths": ["desktop", "phone"],
  "modes": ["light", "dark"],
  "frames": [
    { "name": "queued-list", "steps": [{ "station": 0 }, { "click": { "role": "button", "name": "Pause" } }] },
    { "name": "add-task", "only": ["phone-dark"], "clip": "[data-fab-menu]", "steps": [{ "add": "task" }, { "type": { "into": { "css": "#add-task-text" }, "text": "A lamp" } }] }
  ]
}
```

- `state`: `"sample"` (the default, `fixture/state.json`), another fixture's name (`fixture/<name>.json`), a state file
  beside the recipe (`"./board.json"`), or `"real"`: the real board server on an empty scratch home (`"home"`: a folder
  beside the recipe copied in as that home). `patch` is laid over a sample state: an object goes deeper, a list or value
  replaces, `null` removes. A patched or named state is shown at its own `recordedAt`, so both sides read alike.
- `query` goes on the address (`mode` is added). `replies` answers a call the stand-in has none for.
- `widths`: `"desktop"` (1440×900, a mouse), `"phone"` (390×844, a finger) or a number. `modes`: `"light"`, `"dark"`.
  Both default to both. A frame's `only` (`["phone-dark"]`) takes it at those alone.
- A frame is a fresh board and page, then its `steps`, then the picture once animations end: what the window shows, the
  whole page with `"full": true`, or one part with `"clip": "<css>"`.
- Steps: `click`, `hover`, `waitFor`, `centre` (a part of the Flow map dragged to the middle) take a target;
  `{"type": {"into": <target>, "text": "…"}}`; `{"press": "Escape"}`; `{"wait": 300}`; `{"station": 0}` (a stop's
  details); `{"add": "task"}` (the + window). `"on": "phone"` or `"desktop"` beside a step runs it at that width alone.
  A target is words on the page (`"Queued"`), `{"text": "Queued"}` (exactly those), `{"role": "button", "name": "Pause"}`,
  `{"label": "Name"}` or `{"css": "…"}`; the first match.
- Files: `<frame>-<width>-<mode>.png`, and `<frame>-<width>-<mode>-before.png` with `--side before`, in `--out`, else the
  job's `HEAVY_OUT`, else `<tasks>/reports/<card>/`. A look's `--capture` pairs them by those names.
- A target that isn't there, a page error or the wrong mode fails the run with the frame, the step and what the page's
  console said; that picture is not saved.

Check it on the laptop (no browser): `ringmaster shots <tasks>/reports/T17/shots.json --dry` lists the pictures. Take
them on the PC, where `shots-pc.sh` builds the board first (`shots.mjs` builds nothing; `--root` is the checkout shown):

```sh
ringmaster heavy t17-after --kind capture --on pc --out <tasks>/reports/T17 --resume sh board/e2e/shots-pc.sh
ringmaster heavy t17-before --kind capture --on pc --out <tasks>/reports/T17 --resume sh board/e2e/shots-pc.sh --before "$(git rev-parse main)"
```

`--resume` sends the report folder, the recipe in it, along with the job; a recipe kept in the tree is named instead
(`sh board/e2e/shots-pc.sh path/to/recipe.json [--before <commit>]`). The before is main's commit unpacked with
`git archive` into a scratch folder and built there, shown by this branch's tool and recipe. A card that needs what a
recipe can't do (checks on what the page measures, a state each side's own code works out, a recording) keeps its own
script in its report folder, not here.
