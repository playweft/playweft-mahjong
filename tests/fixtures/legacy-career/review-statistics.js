// Historical test oracle; never imported by browser code.
import { REVIEW_DIMENSIONS } from "./decision-evidence.js";
import { PRISM_REVIEW_MODEL } from "../../../src/game/career/prism-review.js";

const HAND_KEY = /^\d+:\d+:\d+:\d+$/;
const emptyCounters = () => ({ reviewed: 0, qualityTotal: 0, majorMistakes: 0 });
export function prismReviewCounters(prism) {
  return Object.values(prism?.hands ?? {}).reduce((total, hand) => {
    for (const key of Object.keys(total)) total[key] += hand[key];
    return total;
  }, emptyCounters());
}
const counters = (a) => {
  const neural = prismReviewCounters(a.prism);
  return Object.fromEntries(Object.keys(neural).map((key) => [key, (a[key] ?? 0) - neural[key]]));
};
export function accumulateReview(analysis, review) {
  analysis.qualityTotal ??= 0;
  analysis.majorMistakes ??= 0;
  const evidence = review.evidence;
  if (review.prism) {
    analysis.prism ??= { version: 1, model: PRISM_REVIEW_MODEL, hands: {} };
    const hand = analysis.prism.hands[review.prism.hand] ??= emptyCounters();
    hand.reviewed += 1;
    hand.qualityTotal += review.quality;
    hand.majorMistakes += review.major ? 1 : 0;
  } else if (evidence) {
    analysis.evidence ??= { version: 1, legacy: counters(analysis), hands: {} };
    const entries = Object.entries(evidence.dimensions);
    if (!entries.length) return;
    const hand = analysis.evidence.hands[evidence.hand] ??= { weight: 0, dimensions: {} };
    hand.weight += Math.max(...entries.map(([, entry]) => entry.confidence));
    for (const [dimension, entry] of entries) {
      const total = hand.dimensions[dimension] ??= { weight: 0, lossTotal: 0, majorWeight: 0 };
      total.weight += entry.confidence;
      total.lossTotal += entry.loss * entry.confidence;
      total.majorWeight += entry.major ? entry.confidence : 0;
    }
  }
  analysis.reviewed += 1;
  analysis.qualityTotal += review.quality;
  analysis.majorMistakes += review.major ? 1 : 0;
}

function summarizeRuleReviews(analyses) {
  const dimensions = Object.fromEntries(REVIEW_DIMENSIONS.map((name) => [name, { weight: 0, lossTotal: 0, majorWeight: 0 }]));
  let effectiveReviews = 0, legacyCount = 0, legacyQuality = 0, legacyMajor = 0, hasEvidence = false;
  for (const analysis of analyses) {
    const evidence = analysis.evidence;
    const legacy = evidence?.legacy ?? counters(analysis);
    legacyCount += legacy.reviewed;
    legacyQuality += legacy.qualityTotal;
    legacyMajor += legacy.majorMistakes;
    if (!evidence) continue;
    hasEvidence = true;
    for (const hand of Object.values(evidence.hands)) {
      // Multiple related decisions in one hand cannot masquerade as an
      // unlimited number of independent observations. Late errors still enter.
      effectiveReviews += Math.min(12, hand.weight) / 2;
      for (const name of REVIEW_DIMENSIONS) {
        const source = hand.dimensions[name];
        if (!source?.weight) continue;
        const weight = Math.min(6, source.weight);
        dimensions[name].weight += weight;
        dimensions[name].lossTotal += source.lossTotal / source.weight * weight;
        dimensions[name].majorWeight += source.majorWeight / source.weight * weight;
      }
    }
  }
  if (!hasEvidence) return { reviewed: legacyCount, quality: legacyCount ? legacyQuality / legacyCount : 80,
    majorRate: legacyCount ? legacyMajor / legacyCount : 0, dimensions: null };
  let quality = 0, majorRate = 0;
  for (const value of Object.values(dimensions)) {
    value.quality = value.weight ? 100 - value.lossTotal / value.weight : 80;
    const reliability = Math.min(1, value.weight / 12);
    // Unobserved abilities stay neutral, and a handful of successes cannot
    // certify an entire ability. Four fixed shares prevent category dilution.
    quality += (80 + (value.quality - 80) * reliability) / REVIEW_DIMENSIONS.length;
    if (value.weight) majorRate = Math.max(majorRate, value.majorWeight / value.weight);
  }
  const reviewed = effectiveReviews + legacyCount;
  return { reviewed, quality: reviewed ? (quality * effectiveReviews + legacyQuality) / reviewed : 80,
    majorRate: Math.max(majorRate, legacyCount ? legacyMajor / legacyCount : 0), dimensions };
}

export function summarizeReviews(analyses) {
  const rules = summarizeRuleReviews(analyses);
  let reviewed = 0, qualityTotal = 0, majorTotal = 0;
  for (const analysis of analyses) {
    for (const hand of Object.values(analysis.prism?.hands ?? {})) {
      // Every decision still affects the hand's mean after the cap: late
      // mistakes are never discarded, and a long hand cannot certify skill.
      const weight = Math.min(6, hand.reviewed);
      reviewed += weight;
      qualityTotal += hand.qualityTotal / hand.reviewed * weight;
      majorTotal += hand.majorMistakes / hand.reviewed * weight;
    }
  }
  if (!reviewed) return rules;
  const quality = 80 + (qualityTotal / reviewed - 80) * Math.min(1, reviewed / 12);
  const total = reviewed + rules.reviewed;
  return {
    reviewed: total,
    quality: (quality * reviewed + rules.quality * rules.reviewed) / total,
    majorRate: Math.max(majorTotal / reviewed, rules.reviewed ? rules.majorRate : 0),
    dimensions: rules.dimensions,
  };
}

export function validPrismReviews(prism) {
  if (prism === undefined) return true;
  return prism?.version === 1 && prism.model === PRISM_REVIEW_MODEL &&
    prism.hands && typeof prism.hands === "object" && !Array.isArray(prism.hands) &&
    Object.keys(prism.hands).length <= 512 && Object.entries(prism.hands).every(([key, hand]) =>
      HAND_KEY.test(key) && hand &&
      [hand.reviewed, hand.qualityTotal, hand.majorMistakes].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      hand.reviewed > 0 && hand.qualityTotal <= 100 * hand.reviewed && hand.majorMistakes <= hand.reviewed);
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
