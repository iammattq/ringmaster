# Releases and deployment

## Plan or prep

- Keep the plan current as work lands. A merge runs `ringmaster release plan`. Plan ahead with `ringmaster release plan <v> <task IDs…>`. Use about ten features or fixes per version. In v0 a breaking change or feature makes a minor, fixes alone a patch. From v1 use strict semantic versioning.
- Assign each done line its actual kind. Reword it with `ringmaster done --edit <code> '<words>'`; the posted Cut and release notes read it there. Use the release commands to update the plan. A ready version can take landed work while its version number stays the same.
- When the first open version's work has landed and it is full or was planned ahead, plan readies it and posts Cut. On Prep next release, run plan first, then `ringmaster release ready <v>` if it still needs readying. Say why if it can't be readied. Keep adding holds the version open even past ten until the designer presses Release or explicitly requests prep. Respect the warning's Not now until the next multiple of ten or the next tag.
- A version bump branch goes through the normal reviewed-head process including its dev PR and required checks. Preparing a release gives the designer something to approve.

## Confirmed Release

1. The designer's confirmed Release is the go. The event names work moved to the next version. Execute the supplied command at the version's last merge on main. It pushes where an origin exists. Run `ringmaster release tagged <v>` once the tag exists, even if the later publish step stopped. It records the release, clears the Cut and writes the metrics snapshot.
2. For a configured public repository the command also calls `ringmaster release publish <v>`. The public snapshot goes to `release/<v>` in a single commit by the configured public author. Review the new binaries listed. The PR to public main requires Test suite, Private-data scan and the new Mac install check. Keep the project's protection settings. The confirmed Release also authorizes finishing this PR.
3. Wait for check-in to announce the checks. Once green, `ringmaster release publish <v> --finish` merges the PR, tags the public merge and creates the GitHub release. Tell the designer it is public. On failure, post the failing check and its link as a run, or a decide when there's a choice. Leave the PR open. Send a code or private-name fix through a new card and version. The next publish can close the old PR.
4. A tag's tree is immutable. A private-data refusal names the commit and file. Remove the data in the next version. Deliberate exceptions and changes to the allow-list or required protection belong to the designer. Respect pre-push checks on every project. For a transient failed step such as gh login, handle it (a run for login), then rerun publish. It advances the next stage only. Record an existing local tag even when the public version stays unpublished.

## Confirmed Deploy

The designer's separate confirmation names the newest tagged version and the command. Execute that command. `ringmaster release deploy <v>` runs in a worktree at the tag and records its own outcome. If an external deployment requires recording the outcome, use `ringmaster release deployed <v>` or `ringmaster release deploy-failed <v> "<why>"`. Tell the designer what happened.

## Review the release

Open with `ringmaster metrics show <v>`. Quote its deltas against the previous and first comparable release. A comparable release has at least three known merged cards. A partial field stays unknown. Include the Changes block with each watched signal and its result, then review the transcripts. If tagging produced no snapshot, use `ringmaster metrics backfill`.
