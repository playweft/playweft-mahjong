// Bayesian skill model, shared by the offline experiment and career score worker.
// Inputs are Prism values and observed choices; no reference player's policy or
// calibration position bank participates in either the prior or the likelihood.
export const PRISM_SKILL_VERSION = "prism-precision-mixture-v1";
export const PRISM_SKILL_DEFAULTS = Object.freeze({
  centerScore: 90, priorStrength: 12, valueUnit: .005, resolution: 33,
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

/** Resolution is numerical, not a corpus-dependent difficulty calibration. */
export function createPrismSkillModel(options = {}) {
  const config = Object.fromEntries(Object.entries(PRISM_SKILL_DEFAULTS).map(([key, fallback]) => [key, options[key] ?? fallback]));
  const { centerScore, priorStrength, valueUnit, resolution } = config;
  if (!(centerScore > 0 && centerScore < 100 && priorStrength > 0 && Number.isFinite(priorStrength) &&
      valueUnit > 0 && Number.isFinite(valueUnit) && Number.isInteger(resolution) && resolution >= 9 && resolution <= 257)) {
    throw new RangeError("Invalid skill prior or numerical resolution");
  }
  // r = tanh(beta * valueUnit / 2). Extra near-one nodes resolve differences
  // between almost optimal options without changing the behavioral score scale.
  const nodes = Array.from({ length: resolution }, (_, i) => (1 - Math.cos(Math.PI * i / (resolution - 1))) / 2);
  for (let exponent = 2; exponent < 14; exponent += .5) nodes.push(1 - 10 ** -exponent);
  const r = Float64Array.from([...new Set(nodes)].sort((a, b) => a - b));
  const beta = r.map((v) => v === 1 ? Infinity : 2 * Math.atanh(v) / valueUnit);
  const widths = r.map((v, i) => (i === r.length - 1 ? 1 : (v + r[i + 1]) / 2) -
    (i === 0 ? 0 : (r[i - 1] + v) / 2));
  // Maximum-entropy continuous base density exp(t*r), discretized by cells.
  // Solve its tilt from the requested mean. No observed positions enter here.
  const base = new Float64Array(r.length);
  let lo = -1e6, hi = 1e6;
  for (let iteration = 0; iteration < 100; iteration++) {
    const tilt = (lo + hi) / 2;
    let total = 0, mean = 0;
    for (let k = 0; k < r.length; k++) {
      base[k] = widths[k] * Math.exp(tilt * (r[k] - (tilt > 0 ? 1 : 0)));
      total += base[k]; mean += base[k] * r[k];
    }
    if (mean / total < centerScore / 100) lo = tilt; else hi = tilt;
  }
  const total = base.reduce((a, b) => a + b, 0);
  const alpha = base.map((p) => priorStrength * p / total);
  return { version: PRISM_SKILL_VERSION, config, r, beta, alpha };
}

export function prismSkillProbabilities(model, observation, component) {
  const beta = model.beta[component];
  const q = observation.losses.map((loss) => beta === Infinity ? Number(loss === 0) : Math.exp(-beta * loss));
  const total = q.reduce((a, b) => a + b, 0);
  return q.map((v) => v / total);
}

function prepared(model, observations) {
  const rows = observations.map((input, index) => ({ ...prismSkillObservation(input), inputIndex: index }))
    .filter((o) => o.losses.length > 1 && o.losses.some((loss) => loss > 0));
  const size = model.r.length, q = new Float64Array(rows.length * size);
  rows.forEach((o, i) => {
    for (let k = 0; k < size; k++) q[i * size + k] = prismSkillProbabilities(model, o, k)[o.selected];
  });
  return { rows, q, size };
}

export function predictPrismSkill(model, weights, input) {
  const observation = prismSkillObservation(input);
  const probabilities = new Float64Array(observation.losses.length);
  for (let k = 0; k < model.r.length; k++) {
    const q = prismSkillProbabilities(model, observation, k);
    for (let a = 0; a < q.length; a++) probabilities[a] += weights[k] * q[a];
  }
  return Array.from(probabilities);
}

function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function gamma(shape, random) {
  if (shape < 1) return gamma(shape + 1, random) * Math.exp(Math.log(Math.max(random(), Number.MIN_VALUE)) / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = Math.sqrt(-2 * Math.log(Math.max(random(), Number.MIN_VALUE))) * Math.cos(2 * Math.PI * random());
    let v = 1 + c * x;
    if (v <= 0) continue;
    v **= 3;
    const u = random();
    if (u < 1 - .0331 * x ** 4 || Math.log(u) < .5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
function dirichlet(alpha, random) {
  const w = alpha.map((a) => gamma(a, random));
  const total = w.reduce((a, b) => a + b, 0);
  if (!(total > 0)) throw new Error("Numerical underflow in skill prior");
  return w.map((v) => v / total);
}
const dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
const quantile = (sorted, p) => {
  const at = p * (sorted.length - 1), low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
};
function diagnostics(chains) {
  const split = chains.flatMap((c) => [c.slice(0, Math.floor(c.length / 2)), c.slice(-Math.floor(c.length / 2))]);
  const n = split[0].length, m = split.length;
  const means = split.map((c) => c.reduce((a, b) => a + b, 0) / n);
  const overall = means.reduce((a, b) => a + b, 0) / m;
  const variances = split.map((c, k) => c.reduce((s, v) => s + (v - means[k]) ** 2, 0) / (n - 1));
  const W = variances.reduce((a, b) => a + b, 0) / m;
  const B = n * means.reduce((s, v) => s + (v - overall) ** 2, 0) / (m - 1);
  const variance = (n - 1) * W / n + B / n;
  let sum = 0;
  for (let lag = 1; lag + 1 < n; lag += 2) {
    let pair = 0;
    for (const at of [lag, lag + 1]) {
      let covariance = 0;
      for (let j = 0; j < m; j++) for (let i = 0; i < n - at; i++) covariance += (split[j][i] - means[j]) * (split[j][i + at] - means[j]);
      covariance /= m * (n - at);
      pair += 1 - (W - covariance) / variance;
    }
    if (pair <= 0) break;
    sum += pair;
  }
  return { splitRhat: W === 0 ? (B === 0 ? 1 : Infinity) : Math.sqrt(variance / W),
    effectiveSamples: variance === 0 ? m * n : Math.min(m * n, m * n / Math.max(1, 1 + 2 * sum)) };
}

/** Exact latent-allocation Gibbs updates for the finite Dirichlet mixture.
 * Run off the UI thread. Report conditional credible intervals separately from
 * between-match uncertainty; conditional choices do not make matches independent.
 */
export function estimatePrismSkill(observations, options = {}) {
  const model = options.model ?? createPrismSkillModel(options);
  const { rows, q, size } = prepared(model, observations);
  const { chains = 4, warmup = 1500, draws = 1500, thin = 2, seed = 20261207, relocationMoves = 6 } = options;
  if (![chains, warmup, draws, thin].every(Number.isInteger) || chains < 2 || warmup < 0 || draws < 20 || thin < 1) throw new RangeError("Invalid posterior sampling configuration");
  if (!Number.isInteger(relocationMoves) || relocationMoves < 0) throw new RangeError("Invalid relocation moves");
  const logQ = q.map((v) => Math.log(v));
  // log((alpha_k)_n) for collapsed cluster-label moves. Such moves allow a
  // high-precision mode to relocate even when neighboring prior masses are tiny.
  // Without them, ordinary allocation Gibbs can retain its starting mode.
  const rising = Array.from(model.alpha, (alpha) => {
    const table = new Float64Array(rows.length + 1);
    for (let n = 1; n <= rows.length; n++) table[n] = table[n - 1] + Math.log(alpha + (n - 1));
    return table;
  });
  const all = [], meanWeights = new Float64Array(size), chainMeans = [];
  for (let chain = 0; chain < chains; chain++) {
    const random = randomGenerator(seed + chain * 0x9e3779b9), scores = [], cm = new Float64Array(size);
    // Overdispersed starts give initially negligible high-precision modes a
    // chance to enter. Their posterior weight still comes from the likelihood.
    let w = dirichlet(model.alpha.map((a) => a + .5), random);
    const counts = new Float64Array(size), labels = new Uint16Array(rows.length);
    let relocationAttempts = 0, relocationAccepted = 0;
    for (let iteration = 0; iteration < warmup + draws * thin; iteration++) {
      counts.set(model.alpha);
      for (let i = 0; i < rows.length; i++) {
        const offset = i * size;
        let total = 0;
        for (let k = 0; k < size; k++) total += w[k] * q[offset + k];
        let u = random() * total;
        for (let k = 0; k < size; k++) {
          u -= w[k] * q[offset + k];
          if (u <= 0 || k === size - 1) { counts[k]++; labels[i] = k; break; }
        }
      }
      for (let move = 0; move < relocationMoves && rows.length; move++) {
        const occupied = [];
        for (let k = 0; k < size; k++) if (counts[k] - model.alpha[k] > .5) occupied.push(k);
        const a = occupied[Math.floor(random() * occupied.length)];
        // Mix local and global symmetric proposals. Local moves resolve nearby
        // precision modes; global moves can escape the starting neighborhood.
        const offset = (1 + Math.floor(random() * 3)) * (random() < .5 ? -1 : 1);
        const b = move % 2 ? (a + offset + size) % size : Math.floor(random() * size);
        if (a === b) continue;
        relocationAttempts++;
        const na = Math.round(counts[a] - model.alpha[a]), nb = Math.round(counts[b] - model.alpha[b]);
        let logRatio = rising[a][nb] + rising[b][na] - rising[a][na] - rising[b][nb];
        for (let i = 0; i < rows.length; i++) {
          const old = labels[i];
          if (old === a || old === b) logRatio += logQ[i * size + (old === a ? b : a)] - logQ[i * size + old];
          if (logRatio === -Infinity) break;
        }
        // Choosing an occupied label and any target is symmetric under swapping:
        // the number of occupied labels does not change, including empty targets.
        if (Math.log(random()) < logRatio) {
          counts[a] = model.alpha[a] + nb; counts[b] = model.alpha[b] + na;
          for (let i = 0; i < rows.length; i++) if (labels[i] === a) labels[i] = b; else if (labels[i] === b) labels[i] = a;
          relocationAccepted++;
        }
      }
      w = dirichlet(counts, random);
      if (iteration >= warmup && (iteration - warmup) % thin === 0) {
        scores.push(100 * dot(w, model.r));
        for (let k = 0; k < size; k++) cm[k] += w[k] / draws;
      }
    }
    for (let k = 0; k < size; k++) meanWeights[k] += cm[k] / chains;
    chainMeans.push(Array.from(cm)); all.push(scores);
    options.onProgress?.({ chain: chain + 1, chains, mean: scores.reduce((a, b) => a + b, 0) / scores.length,
      relocationAcceptance: relocationAttempts ? relocationAccepted / relocationAttempts : 0 });
  }
  const samples = all.flat().sort((a, b) => a - b), diag = diagnostics(all);
  if (!rows.length) meanWeights.set(model.alpha.map((a) => a / model.config.priorStrength));
  const mean = rows.length ? 100 * dot(meanWeights, model.r) : model.config.centerScore;
  const variance = samples.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (samples.length - 1);
  return { version: model.version, config: model.config,
    sampler: { chains, warmup, draws, thin, seed, relocationMoves, relocationProposal: "symmetric-local-global" },
    observations: observations.length, informativeDecisions: rows.length,
    score: { mean, interval95: [quantile(samples, .025), quantile(samples, .975)] },
    diagnostics: { ...diag, meanMonteCarloSE: Math.sqrt(variance / diag.effectiveSamples),
      converged: diag.splitRhat < 1.01 && diag.effectiveSamples >= 400 },
    weights: Array.from(meanWeights), chainWeights: chainMeans, chains: all };
}

/** Deterministic EM screening/cluster-bootstrap fit, NOT a posterior interval.
 * Includes prior pseudo-counts. Use estimatePrismSkill for Bayesian inference.
 */
export function fitPrismSkill(observations, options = {}) {
  const model = options.model ?? createPrismSkillModel(options);
  const { rows, q, size } = prepared(model, observations), strength = model.config.priorStrength;
  const weights = rows.map((row) => options.observationWeights?.[row.inputIndex] ?? 1);
  if (weights.some((weight) => !Number.isFinite(weight) || weight < 0)) throw new RangeError("Invalid observation weight");
  let w = options.initialWeights ? Float64Array.from(options.initialWeights) : model.alpha.map((a) => a / strength), iteration = 0;
  if (w.length !== size || w.some((v) => !Number.isFinite(v) || v < 0) || Math.abs(w.reduce((a, b) => a + b, 0) - 1) > 1e-8) throw new RangeError("Invalid initial mixture");
  for (; iteration < (options.iterations ?? 4000); iteration++) {
    const counts = model.alpha.slice();
    for (let i = 0; i < rows.length; i++) {
      const offset = i * size;
      let p = 0;
      for (let k = 0; k < size; k++) p += w[k] * q[offset + k];
      for (let k = 0; k < size; k++) counts[k] += weights[i] * w[k] * q[offset + k] / p;
    }
    const total = counts.reduce((a, b) => a + b, 0), next = counts.map((c) => c / total);
    const change = Math.max(...next.map((v, k) => Math.abs(v - w[k])));
    w = next;
    if (change < 1e-8) break;
  }
  return { score: 100 * dot(w, model.r), weights: Array.from(w), iterations: iteration };
}
