import { PRISM_REVIEW_MODEL } from "./prism-review.js";

export function recordReviewSample(analysis, review) {
  if (review.prism) {
    analysis.prism ??= { version: 1, model: PRISM_REVIEW_MODEL, hands: {} };
    const hand = analysis.prism.hands[review.prism.hand] ??= { reviewed: 0 };
    hand.reviewed += 1;
  }
  analysis.reviewed += 1;
}

/** Preserve the existing six-sample hand cap independently of any quality curve. */
export function effectiveReviewCount(analyses) {
  return analyses.reduce((total, analysis) => {
    const hands = Object.values(analysis.prism?.hands ?? {});
    const neuralCount = hands.reduce((sum, hand) => sum + hand.reviewed, 0);
    const legacy = analysis.evidence;
    const legacyCount = analysis.legacyReviewed ?? (legacy
      ? legacy.legacy.reviewed + Object.values(legacy.hands).reduce((sum, hand) => sum + Math.min(12, hand.weight) / 2, 0)
      : Math.max(0, analysis.reviewed - neuralCount));
    return total + legacyCount + hands.reduce((sum, hand) => sum + Math.min(6, hand.reviewed), 0);
  }, 0);
}

/** Keep sample confidence from older saves; discard unused historical ratings. */
export function normalizeAnalysis(analysis) {
  if (analysis.evidence) {
    const neural = Object.values(analysis.prism?.hands ?? {}).reduce((sum, hand) => sum + Math.min(6, hand.reviewed), 0);
    analysis.legacyReviewed = effectiveReviewCount([analysis]) - neural;
  }
  delete analysis.evidence;
  delete analysis.qualityTotal;
  delete analysis.majorMistakes;
  for (const hand of Object.values(analysis.prism?.hands ?? {})) {
    delete hand.qualityTotal;
    delete hand.majorMistakes;
  }
  return analysis;
}
