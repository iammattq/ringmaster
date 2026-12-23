// The harness tests (test/). The doorbell's are the engine's own: `pnpm test:doorbell` (claude plugin test).
// fsModuleCache off (T275): vitest 5's file module cache lives in the root node_modules/.vitest-cache, so a
// PC slot whose board/node_modules was reinstalled at another levain pin kept serving the old modules.
// Option per vitest 5.1.1's InlineConfig (`fsModuleCache?: boolean`, default true).
// testTimeout 20 s (T354): tests timed out at vitest's 5 s default when the PC was busy.
// MACHINE_MEMBER_WINDOWS (T289): members open in windows in the tests, as they were written for; hidden members are
// test/hidden-members.test.ts's, which drops it.
// HEAVY_LOADAVG (T479): a load file that doesn't exist reads as load 0, so the PC job script's wait for a quiet PC
// (T478, loadWaitLines) never waits in the tests that run it through a stub ssh; test/heavy-load-wait.test.ts sets its own.
// RINGMASTER_AGY_BRAIN (T631): no agy brain, so tests that bank never read the real Gemini transcripts.
// HEAVY_TMP (T882): what the PC job script takes for the PC's /tmp. No folder, so a test that runs the script through a stub
// ssh never sweeps the real /tmp of the machine the tests run on; the tests of the sweep set their own.
// TEST_WORKERS (T357): a whole number is the run's maxWorkers (`ringmaster heavy` sets it for a PC suite: the PC's
// threads over its suite cap); unset or not a number, vitest's default. vitest 5 has no minWorkers to keep below it.
const workers = Math.floor(Number(process.env.TEST_WORKERS));
export default { test: { include: ["test/**/*.test.ts"], fsModuleCache: false, testTimeout: 20_000, env: { MACHINE_MEMBER_WINDOWS: "windows", RINGMASTER_ASKER: "off", RINGMASTER_SORTER: "off", HEAVY_LOADAVG: "/nonexistent/ringmaster-test-loadavg", HEAVY_TMP: "/nonexistent/ringmaster-test-tmp", RINGMASTER_AGY_BRAIN: "/nonexistent/ringmaster-test-agy-brain" }, ...(workers >= 1 ? { maxWorkers: workers } : {}) } };
