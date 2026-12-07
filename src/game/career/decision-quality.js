export const DECISION_LOSS_AT_60 = 0.005;

/** Continuous action quality in Prism placement-utility units, not match pt.
 * Linear from 100 to 60; the tail matches its first two derivatives at 60. */
export function decisionQuality(loss) {
  if (!Number.isFinite(loss) || loss < 0) throw new RangeError("Invalid value loss");
  if (loss <= DECISION_LOSS_AT_60) return 100 - 40 * loss / DECISION_LOSS_AT_60;
  const u = (loss - DECISION_LOSS_AT_60) / (1.5 * DECISION_LOSS_AT_60);
  return 60 / (1 + u + u * u);
}

/** Rounding never turns a positive loss into a perfect recommendation. */
export function decisionRecommendationScore(loss) {
  const quality = decisionQuality(loss);
  return loss === 0 ? 100 : Math.min(99, Math.round(quality));
}
