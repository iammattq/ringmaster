# Visual evidence and looks

## From a recording to a review

1. For a recording attached to a card, run `ringmaster frames <recording>` for the overview, then use `--from` and `--to` around the glitch. Put the affected frame times in milliseconds in the brief. Give studies and visual changes a first step within about 20 minutes, beside the reference.
2. Have the member capture a matched pair for each changed frame. Use the same viewport size, theme, app state, scroll and settled screen. The before shows main today, or the reference being copied. The after shows the reviewed branch. Browser scripts run on the PC as captures.
3. Send all capture paths, the branch, base and report to the reviewer. Read its per-pair findings. On a retake or second round send the new paths. Personally open a review frame when its words leave a specific doubt.
4. Before posting, open the real running preview and the exact final pair yourself, side by side or on the slider. Zoom in. Play motion and check each motion step from the brief against the frame strip. Describe what the strip shows. A screen still loading needs a fresh capture. Fix visible defects before asking, subject to the three-send-back decision.
5. For a few-pixel position or size change, put three to five choices side by side on one look. For a study whose deliverable is a page, open the published page and post a study look with its URL.

## Posting

- For a standalone branch look use `ringmaster looks add '<look json>' --capture <after.png>`. Supply `branch`, `target` (the before image of the same frame), `kind` (fix, feature or breaking), and for a fix `area` and `fixes`. The command fills `screenshot` and stamps `verifiedAt` from the branch.
- For a merge decide with a look, use `ringmaster ask '<decide json>' --look '<look json>' --capture <after.png>`. Checks on the look run before either item is added. The look inherits the branch and kind from the decide and its `for` is the decide ID. For a non-merge visual decision, post its decide first and attach one look with `for`. The designer answers both as one card.
- A target is a PNG, JPEG or WebP. Use `reference: true` for a design being copied. A genuinely new screen takes `noBefore: "<why>"`. Retake mismatched sizes unless the difference is essential and can be explained with `--sizes-differ "<why>"`. A blank or near-solid PNG or a screenshot already used by another look can be refused.
- On a standalone look offering choices, use `options` and a `rec` exactly matching one option. Good chooses the recommendation and can merge when the look has a branch. Another choice wakes you. Give the look a `feature` so notes enter its decision ledger. If the feature has open Needs work notes, explain how you addressed them in `answers`. Good supersedes those notes.
- A study uses `study: true` and the published address as `link`. Use `ringmaster previews publish <name> <folder> --card <ID>` for a new study. For another round keep its address and follow the bell's source/republish instruction.

## A moved head

Review the new commits, update its dev PR and post a fresh approval at the new head. A re-look may use `--relook <L-id>` when the existing image still shows exactly what will ship. The command checks files that affect the page. In Ringmaster it tracks the board and its imports; another project has narrower detection. A change confined to capture scripts can qualify. Re-look checks skip merge commits, so personally open the render after a conflict resolution. Where the render could have changed, retake the pair.
