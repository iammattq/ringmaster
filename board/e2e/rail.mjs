// T268: on a computer Ideas starts folded into its rail (closed by default, kept per browser under RAIL_KEY). The checks
// written before it read Ideas' column on desktop, so they open the rail in every context they make: openRail(browser)
// once after the launch. The phone has no rail; the key is harmless there.
export const RAIL_KEY = 'ringmaster:rail:ideas';
export function openRail(browser) {
  const make = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const ctx = await make(...args);
    await ctx.addInitScript(k => { try { localStorage.setItem(k, '1'); } catch { /* storage out of reach: the rail stays closed */ } }, RAIL_KEY);
    return ctx;
  };
  return browser;
}
