import { PRISM_SKILL_DEFAULTS, PRISM_SKILL_VERSION, prismSkillObservation } from "./prism-skill.js";

// Gauss–Legendre on [-1, 1], mapped through sin² to resolve both ends of [0, 1].
function quadrature(n) {
  const nodes = new Float64Array(n), weights = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let x = Math.cos(Math.PI * (i + .75) / (n + .5));
    let derivative;
    for (let step = 0; step < 20; step++) {
      let prev = 1, p = x;
      for (let j = 2; j <= n; j++) {
        const next = ((2 * j - 1) * x * p - (j - 1) * prev) / j;
        prev = p;
        p = next;
      }
      derivative = n * (prev - x * p) / (1 - x * x);
      x -= p / derivative;
      if (Math.abs(p / derivative) < 1e-15) break;
    }
    const angle = Math.PI * (x + 1) / 4;
    nodes[i] = Math.sin(angle) ** 2;
    weights[i] = Math.PI * Math.sin(2 * angle) / (2 * (1 - x * x) * derivative ** 2);
  }
  return { nodes, weights };
}

function logSumExp(logs) {
  const peak = Math.max(...logs);
  let sum = 0;
  for (let i = 0; i < logs.length; i++) sum += Math.exp(logs[i] - peak);
  return peak + Math.log(sum);
}

// The maximum-entropy distribution of per-decision precision r given E[r] = s.
// Its mean increases strictly with the tilt, so bisection has a unique solution.
function precisionLaw({ nodes, weights }, skill) {
  let lo = -1e12, hi = 1e12;
  const logs = new Float64Array(nodes.length);
  for (let step = 0; step < 90; step++) {
    const tilt = (lo + hi) / 2;
    for (let i = 0; i < nodes.length; i++) {
      logs[i] = Math.log(weights[i]) + tilt * (nodes[i] - (tilt > 0 ? 1 : 0));
    }
    const normalizer = logSumExp(logs);
    let mean = 0;
    for (let i = 0; i < nodes.length; i++) {
      logs[i] -= normalizer;
      mean += Math.exp(logs[i]) * nodes[i];
    }
    if (Math.abs(mean - skill) < 1e-13) return logs;
    if (mean < skill) lo = tilt;
    else hi = tilt;
  }
  throw new Error("Unable to resolve the precision distribution");
}

function createModel({ skillNodes, precisionNodes, valueUnit, priorAlpha, priorBeta }) {
  const { nodes, weights } = quadrature(skillNodes);
  const precision = quadrature(precisionNodes);
  return {
    nodes,
    logPrior: nodes.map((s, i) => Math.log(weights[i]) + (priorAlpha - 1) * Math.log(s) + (priorBeta - 1) * Math.log1p(-s)),
    beta: precision.nodes.map((r) => 2 * Math.atanh(r) / valueUnit),
    laws: Array.from(nodes, (s) => precisionLaw(precision, s)),
  };
}

function posteriorMean(logs, nodes) {
  const normalizer = logSumExp(logs);
  let mean = 0;
  for (let i = 0; i < nodes.length; i++) mean += Math.exp(logs[i] - normalizer) * nodes[i];
  return mean;
}

let model;

/** Compare two posteriors on exactly the same menus. No hypothetical future
 * boards are generated. This calculation belongs in a worker. */
export function estimatePrismSkill(observations) {
  const { nodes, logPrior, beta, laws } = model ??= createModel(PRISM_SKILL_DEFAULTS);
  const actual = logPrior.slice(), best = logPrior.slice();
  const logZ = new Float64Array(beta.length), terms = new Float64Array(beta.length);
  let informativeDecisions = 0;
  for (const input of observations) {
    const { losses, selected } = prismSkillObservation(input);
    if (!losses.some((d) => d > 0)) continue;
    informativeDecisions++;
    const loss = losses[selected];
    for (let k = 0; k < beta.length; k++) {
      let sum = 0;
      for (const d of losses) sum += Math.exp(-beta[k] * d);
      logZ[k] = Math.log(sum);
    }
    for (let i = 0; i < nodes.length; i++) {
      const law = laws[i];
      for (let k = 0; k < beta.length; k++) terms[k] = law[k] - logZ[k];
      const logBest = logSumExp(terms);
      best[i] += logBest;
      if (loss === 0) actual[i] += logBest;
      else {
        for (let k = 0; k < beta.length; k++) terms[k] -= beta[k] * loss;
        actual[i] += logSumExp(terms);
      }
    }
  }
  if (!informativeDecisions) return null;
  const mean = 100 * (posteriorMean(actual, nodes) / posteriorMean(best, nodes));
  if (!Number.isFinite(mean) || mean < 0 || mean > 100) throw new Error("Invalid course score");
  return {
    version: PRISM_SKILL_VERSION, config: PRISM_SKILL_DEFAULTS,
    observations: observations.length, score: { mean }, diagnostics: { converged: true },
  };
}
