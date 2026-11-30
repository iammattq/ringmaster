// The harness tests (test/). The doorbell's are the engine's own: `pnpm test:doorbell` (claude plugin test).
// fsModuleCache off (T275): vitest 5's file module cache lives in the root node_modules/.vitest-cache, so a
// PC slot whose board/node_modules was reinstalled at another levain pin kept serving the old modules.
// Option per vitest 5.1.1's InlineConfig (`fsModuleCache?: boolean`, default true).
// testTimeout 20 s (T354): tests timed out at vitest's 5 s default when the PC was busy.
// MACHINE_MEMBER_WINDOWS (T289): members open in windows in the tests, as they were written for; hidden members are
// test/hidden-members.test.ts's, which drops it.
// TEST_WORKERS (T357): a whole number is the run's maxWorkers (`ringmaster heavy` sets it for a PC suite: the PC's
// threads over its suite cap); unset or not a number, vitest's default. vitest 5 has no minWorkers to keep below it.
const workers = Math.floor(Number(process.env.TEST_WORKERS));
export default { test: { include: ["test/**/*.test.ts"], fsModuleCache: false, testTimeout: 20_000, env: { MACHINE_MEMBER_WINDOWS: "windows", RINGMASTER_ASKER: "off" }, ...(workers >= 1 ? { maxWorkers: workers } : {}) } };
