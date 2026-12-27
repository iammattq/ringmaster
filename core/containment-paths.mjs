// Repository-relative names. A trailing slash covers new files in a policy directory.
export const containmentPaths = [
  // Project tool permissions, push exceptions, landing checks and CI policy.
  ".ringmaster/config.json", "core/env.mjs", ".github/workflows/",
  // Hook settings, worker and PM launchers, command permissions and isolation.
  "bin/ringmaster", "core/settings/", "core/team.sh", "core/permission.mjs",
  "core/tool-guard.mjs", "core/pm-guard.mjs", "core/codex-guard.mjs",
  "core/codex-worker-config.mjs", "core/codex-member.mjs", "core/codex-commit.mjs",
  "core/codex.mjs", "core/agy-member.mjs", "core/asker.mjs", "core/pm-agy.mjs",
  "core/pm-codex.mjs", "core/paths.mjs", "core/heavy.mjs", "core/laptop.mjs",
  // Designer-only actions, file access and private-data checks.
  "core/board/actions.mjs", "core/board/server.mjs", "core/pre-push.mjs", "core/private-check.mjs",
  "core/feedback.mjs", "core/feedback-sort.mjs", "core/board/feedback.mjs", "playbook/SORTER.md",
  // Review and merge refusals. The queue calls merge --check to enforce them.
  "core/tiers.mjs", "core/review-gate.mjs", "core/reviewed.mjs", "core/security-review.mjs",
  // the steps Codex's safety read follows, and the reviewer's tools and limits (T915)
  "playbook/skills/security-auditor.md", "playbook/reviewer.md",
  "core/containment-paths.mjs", "core/merge.mjs", "core/merge-heads.mjs", "core/stack.mjs",
  // gitRead and holds, which the merge guard reads a stack with (T1037)
  "core/notices.mjs",
  "core/pr.mjs", "core/id-code.mjs", "core/rule-guard.mjs",
  "core/knowledge-docs.mjs", "core/okf.mjs", "core/pm-commit.sh",
  // what a discovery worker can write, read and reach, and what may start one (T1042)
  "core/discovery-box.mjs", "core/discovery.mjs", "core/discovery-shoot.mjs", "core/idea-folder.mjs", "playbook/DISCOVERY.md",
  // adding a computer (T986, T987): the script that runs as root there, and who may be let in
  "core/join/",
  "board/src/join/",
  // and the installer, which runs commands as root on a computer that is being added, as core/join/ does (T1056)
  "install.sh",
  // signed presses (T803): the check, what asks for a touch, the readers that act on an answer or a pick
  "core/press-sign.mjs", "core/press-check.mjs", "core/board/press-touch.mjs", "core/board/press-open.mjs",
  "core/pm-config.mjs", "core/next.mjs", "core/looks.mjs", "core/board/questions.mjs", "core/board/options.mjs",
  "core/pm-interactive.mjs", "core/doorbell-check.mjs", "core/release.mjs", "doorbell/hooks/",
  // and the page's half: the touch, a new key's code, the confirm list, the revision an answer says was read
  "board/src/passkey.ts", "board/src/Keys.tsx", "board/src/pairs.ts",
  "core/suite.mjs", "core/ledger.mjs", "core/answer.mjs", "core/ask.mjs", "core/kept-asks.mjs",
  "core/back-count.mjs",
];

export function needsReview(files) {
  return files.some(file => containmentPaths.some(p => p.endsWith("/") ? file.startsWith(p) : file === p));
}
