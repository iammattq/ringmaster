// T698: one review round can cover several kinds of finding.
export const REVIEW_CLASSES = ["edge-case", "requirement", "regression", "evidence", "brief", "other"];

/** Remove repeated --class pairs from a review send-back's arguments before the message separator. */
export function reviewClasses(args) {
  const classes = new Set();
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== "--class") rest.push(args[i]);
    else {
      const value = args[++i];
      if (!REVIEW_CLASSES.includes(value)) return null;
      classes.add(value);
    }
  }
  return classes.size ? { classes: [...classes], rest } : null;
}
