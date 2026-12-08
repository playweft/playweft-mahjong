// Validation of existing save records is confined to the read boundary.
import { PRISM_REVIEW_MODEL } from "./prism-review.js";
const HAND_KEY = /^\d+:\d+:\d+:\d+$/;
const REVIEW_DIMENSIONS = ["efficiency", "defense", "value", "placement"];
export function validLegacyPrismReviews(prism) {
  if (prism === undefined) return true;
  return prism?.version === 1 && prism.model === PRISM_REVIEW_MODEL &&
    prism.hands && typeof prism.hands === "object" && !Array.isArray(prism.hands) &&
    Object.keys(prism.hands).length <= 512 && Object.entries(prism.hands).every(([key, hand]) =>
      HAND_KEY.test(key) && hand &&
      Number.isSafeInteger(hand.reviewed) && hand.reviewed > 0 &&
      (hand.qualityTotal === undefined || (Number.isSafeInteger(hand.qualityTotal) && hand.qualityTotal >= 0 && hand.qualityTotal <= 100 * hand.reviewed)) &&
      (hand.majorMistakes === undefined || (Number.isSafeInteger(hand.majorMistakes) && hand.majorMistakes >= 0 && hand.majorMistakes <= hand.reviewed)));
}

export function validReviewEvidence(evidence) {
  if (evidence === undefined) return true; // Existing career records remain readable.
  const nonnegative = (n) => Number.isSafeInteger(n) && n >= 0;
  const validCounters = (a) => a && [a.reviewed, a.qualityTotal, a.majorMistakes].every(nonnegative) &&
    a.qualityTotal <= 100 * a.reviewed && a.majorMistakes <= a.reviewed;
  return evidence?.version === 1 && validCounters(evidence.legacy) &&
    evidence.hands && !Array.isArray(evidence.hands) && typeof evidence.hands === "object" &&
    Object.keys(evidence.hands).length <= 512 && Object.entries(evidence.hands).every(([key, hand]) =>
      /^\d+:\d+:\d+:\d+$/.test(key) && hand && nonnegative(hand.weight) && hand.dimensions &&
      typeof hand.dimensions === "object" && !Array.isArray(hand.dimensions) && Object.keys(hand.dimensions).length > 0 &&
      Object.entries(hand.dimensions).every(([name, value]) =>
        REVIEW_DIMENSIONS.includes(name) && value && [value.weight, value.lossTotal, value.majorWeight].every(nonnegative) &&
        value.weight > 0 && value.weight <= hand.weight && value.lossTotal <= 100 * value.weight && value.majorWeight <= value.weight));
}
