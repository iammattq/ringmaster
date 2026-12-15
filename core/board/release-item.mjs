// A version mentioned in passing does not mean the card waits on its release.
export const heldVersion = card => /\bwaits? for (v\d+(?:\.\d+)+) to (?:be released|go public)\b/i.exec(card.hold?.reason)?.[1];

// The same wait drives the PM's check-in and the board. Only the live cut
// can open Release. Once the designer gives the go, the PM has the next step.
export function releaseItem(next, cut) {
  if (cut?.status !== "ready" || cut.go || (cut.mac && cut.mac.state !== "passed")) return null;
  const cards = next.filter(x => heldVersion(x) === cut.version)
    .map(x => x.id || x.text);
  if (!cards.length) return null;
  return {
    id: "R-cut-" + cut.version,
    title: `Release ${cut.version}: ${cards.join(", ")} ${cards.length === 1 ? "waits" : "wait"} on it`,
    what: "Review and confirm the release.",
    commands: [],
  };
}
