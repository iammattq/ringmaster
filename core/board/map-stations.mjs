// Which of the Flow map's two stations that not every project has this one uses (T1105), from its own config.
import { landingOn } from "../suite.mjs";

/** `checks`: PR checks, only for a pull request, which needs a devRemote. `landing`: Landing CI, a bad `landing` too. */
export function mapStations(config) {
  const checks = typeof config?.devRemote === "string" && config.devRemote.trim() !== "";
  try { return { checks, landing: landingOn(config ?? {}) }; } catch { return { checks, landing: true }; }
}
