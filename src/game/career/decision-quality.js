import { createPrismSkillModel, prismSkillProbabilities } from "./prism-skill.js";

// A shared uniform discrimination prior for action display, independent of the
// player's history and the career estimator's prior over precision mixtures.
const model = createPrismSkillModel({ centerScore: 50, resolution: 129 });

/** Relative posterior precision for all semantically distinct legal choices.
 * Callers deduplicate physical copies and supply losses with minimum zero.
 * This display normalization is not an estimator of whole-match player skill. */
export function decisionQualities(losses) {
  if (!Array.isArray(losses) || !losses.length ||
      losses.some((loss) => !Number.isFinite(loss) || loss < 0) || Math.min(...losses) !== 0) {
    throw new RangeError("Expected finite nonnegative candidate losses with minimum zero");
  }
  const mass = new Float64Array(losses.length), moment = new Float64Array(losses.length);
  for (let k = 0; k < model.r.length; k++) {
    const probabilities = prismSkillProbabilities(model, { losses }, k);
    const prior = model.alpha[k] / model.config.priorStrength;
    for (let a = 0; a < losses.length; a++) {
      const weight = prior * probabilities[a];
      mass[a] += weight;
      moment[a] += weight * model.r[k];
    }
  }
  const precision = Array.from(mass, (value, a) => moment[a] / value);
  const best = precision[losses.indexOf(0)];
  return precision.map((value, a) => losses[a] === 0 ? 100 : Math.min(100, 100 * value / best));
}

/** Display rounding reserves 100 for an exactly optimal action. */
export function decisionRecommendationScores(losses) {
  return decisionQualities(losses).map((quality, a) => losses[a] === 0 ? 100 : Math.min(99, Math.round(quality)));
}
