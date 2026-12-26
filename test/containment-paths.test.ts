import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { containmentPaths, needsReview } from "../core/containment-paths.mjs";
import { GUARD_PATHS } from "../core/tiers.mjs";

it("lists real paths and covers the guard set, sandbox launchers, permissions and enforcement", () => {
  for (const p of containmentPaths) expect(fs.existsSync(path.resolve(__dirname, "..", p)), p).toBe(true);
  const policy = fs.readdirSync(path.resolve(__dirname, "../core"))
    .filter(f => /guard|permission|sandbox|worker-config|gate|enforce/.test(f)).map(f => "core/" + f);
  for (const file of [...GUARD_PATHS, ...policy, "core/codex-member.mjs", "core/codex-commit.mjs",
    ".ringmaster/config.json", "core/env.mjs", ".github/workflows/private-data-scan.yml",
    ".github/workflows/new-check.yml", "core/agy-member.mjs", "core/pm-codex.mjs", "core/pm-agy.mjs", "core/team.sh",
    "core/settings/new-hook.json", "core/heavy.mjs", "core/laptop.mjs", "core/pre-push.mjs",
    "core/private-check.mjs", "core/feedback.mjs", "core/feedback-sort.mjs", "core/board/feedback.mjs", "playbook/SORTER.md", "core/reviewed.mjs", "core/merge-heads.mjs", "core/stack.mjs", "core/notices.mjs", "core/security-review.mjs",
    "core/containment-paths.mjs", "core/suite.mjs", "core/ledger.mjs", "core/answer.mjs", "core/ask.mjs"]) expect(needsReview([file]), file).toBe(true);
  // signed presses (T803): the check and what acts on a press
  for (const file of ["core/press-sign.mjs", "core/press-check.mjs", "core/board/press-touch.mjs", "core/board/press-open.mjs", "core/pm-config.mjs",
    "core/next.mjs", "core/looks.mjs", "core/board/questions.mjs", "core/board/options.mjs", "core/pm-interactive.mjs", "core/doorbell-check.mjs", "core/release.mjs", "doorbell/hooks/bell.ts",
    "board/src/passkey.ts", "board/src/Keys.tsx", "board/src/pairs.ts"]) expect(needsReview([file]), file).toBe(true);
  // the installer, at the repo's root only (T1056)
  expect(needsReview(["install.sh"])).toBe(true);
  expect(needsReview(["core/setup/install.sh", "install.sh.old", "test/install-sh.test.ts"])).toBe(false);
  // a Knowledge rule's words (T886)
  for (const file of ["core/rule-guard.mjs", "core/knowledge-docs.mjs", "core/okf.mjs", "core/pm-commit.sh"]) expect(needsReview([file]), file).toBe(true);
  expect(needsReview(["test/tool-guard.test.ts", "core/merge.mjs.old", "core/settings-ui/x", "README.md"])).toBe(false);
});
