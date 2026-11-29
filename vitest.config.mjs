// The harness tests (test/). The doorbell's are the engine's own: `pnpm test:doorbell` (claude plugin test).
// fsModuleCache off (T275): vitest 5's file module cache lives in the root node_modules/.vitest-cache, so a
// PC slot whose board/node_modules was reinstalled at another levain pin kept serving the old modules.
// Option per vitest 5.1.1's InlineConfig (`fsModuleCache?: boolean`, default true).
// MACHINE_MEMBER_WINDOWS (T289): members open in windows in the tests, as they were written for; hidden members are
// test/hidden-members.test.ts's, which drops it.
export default { test: { include: ["test/**/*.test.ts"], fsModuleCache: false, env: { MACHINE_MEMBER_WINDOWS: "windows", RINGMASTER_ASKER: "off" } } };
