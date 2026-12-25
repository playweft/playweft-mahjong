export const PRISM_SKILL_VERSION = "prism-course-v2";
export const PRISM_SKILL_DEFAULTS = Object.freeze({
  priorAlpha: 4, priorBeta: 1, valueUnit: .005, skillNodes: 48, precisionNodes: 96,
});

export function prismSkillConfigKey(config = PRISM_SKILL_DEFAULTS) {
  return JSON.stringify([PRISM_SKILL_VERSION, ...Object.keys(PRISM_SKILL_DEFAULTS).map((key) => config[key])]);
}

/** Merge semantically identical options before computing the choice likelihood. */
export function prismSkillObservation({ values, losses, keys, selected }) {
  const input = values ?? losses;
  if (!Array.isArray(input) || !input.length || input.some((v) => !Number.isFinite(v)) ||
      !Number.isInteger(selected) || selected < 0 || selected >= input.length ||
      (keys && (keys.length !== input.length || keys.some((key) => typeof key !== "string")))) {
    throw new TypeError("Expected finite Prism values, a valid selected index, and optional semantic keys");
  }
  const scores = values ?? losses.map((loss) => -loss);
  const grouped = [], indices = new Map();
  for (let i = 0; i < scores.length; i++) {
    const key = keys?.[i] ?? i;
    if (!indices.has(key)) { indices.set(key, grouped.length); grouped.push(scores[i]); }
    else grouped[indices.get(key)] = Math.max(grouped[indices.get(key)], scores[i]);
  }
  const best = Math.max(...grouped);
  return { losses: grouped.map((score) => best - score), selected: indices.get(keys?.[selected] ?? selected) };
}
