import { describe, expect, test } from 'claude-code/testing'

// T146 step 1: can the doorbell load its handlers' code at run time from a path (HARNESS/current/doorbell)? No. A hooks
// module's environment has no code generation: `eval` and `new Function` over a string throw (the API's globals doc), and
// a module holding `import()` does not load at all, so it can't be shown in a test that loads. Static `import`s reach
// only the plugin's own files, bound when the module loads.
describe('loading code at run time in a hooks module', () => {
  test('eval and new Function over a string throw', () => {
    expect(() => (0, eval)('1 + 1')).toThrow()
    expect(() => new Function('return 1')).toThrow()
  })
})
