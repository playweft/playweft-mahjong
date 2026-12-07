import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createPrismSkillModel, estimatePrismSkill, fitPrismSkill, predictPrismSkill, prismSkillObservation, PRISM_SKILL_DEFAULTS } from "../../src/game/career/prism-skill.js";

const args = process.argv.slice(2);
const arg = (name, fallback) => { const at = args.indexOf(`--${name}`); return at < 0 ? fallback : args[at + 1]; };
if (!arg("input")) throw new Error("Usage: node build/prism/estimate_skill.mjs --input actual-games.json --output report.json [--mode posterior|validate|groups|sensitivity|jackknife]");
const bytes = await readFile(resolve(arg("input")));
const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
const data = JSON.parse(raw);
if (!Array.isArray(data.rows) || data.rows.length < 1) throw new Error("Input must contain rows of actual games, each with observations");
const observations = data.rows.flatMap((row, game) => row.observations.map((observation) => ({ ...observation, game })));
const options = { centerScore: Number(arg("center", 90)), priorStrength: Number(arg("strength", 12)), resolution: Number(arg("resolution", 33)), valueUnit: Number(arg("value-unit", PRISM_SKILL_DEFAULTS.valueUnit)) };
const model = createPrismSkillModel(options), iterations = Number(arg("iterations", 4000)), mode = arg("mode", "posterior");
const started = Date.now();
const report = { version: model.version, mode, config: model.config, inputSha256: createHash("sha256").update(raw).digest("hex"),
  games: data.rows.length, observations: observations.length,
  protocol: "Only observed Prism menus and choices. No reference-player policy or calibration position bank. Whole games, including all seats, stay in the same validation block." };
const fit = (rows, more = {}) => fitPrismSkill(rows, { model, iterations, ...more });
const sample = (rows, more = {}) => estimatePrismSkill(rows, { model, warmup: Number(arg("warmup", 3000)), draws: Number(arg("draws", 8000)), thin: 2,
  onProgress: (progress) => console.error(JSON.stringify(progress)), ...more });
function metrics(rows, predictions) {
  let nll = 0, brier = 0, predicted = 0, observed = 0;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, predicted: 0, observed: 0 })), games = {};
  rows.forEach((row, i) => {
    const { losses, selected } = prismSkillObservation(row), p = predictions[i];
    const logLoss = -Math.log(Math.max(Number.MIN_VALUE, p[selected]));
    nll += logLoss;
    brier += p.reduce((s, v, a) => s + (v - Number(a === selected)) ** 2, 0);
    const best = p.reduce((s, v, a) => s + (losses[a] === 0 ? v : 0), 0), correct = Number(losses[selected] === 0);
    predicted += best; observed += correct;
    const bin = bins[Math.min(9, Math.floor(best * 10))]; bin.n++; bin.predicted += best; bin.observed += correct;
    const g = games[row.game] ??= { n: 0, nll: 0 }; g.n++; g.nll += logLoss;
  });
  return { n: rows.length, nll: nll / rows.length, brier: brier / rows.length, predictedBest: predicted / rows.length,
    observedBest: observed / rows.length, bestECE: bins.reduce((s, b) => s + Math.abs(b.predicted - b.observed), 0) / rows.length,
    bins: bins.map((b) => ({ n: b.n, predicted: b.n ? b.predicted / b.n : null, observed: b.n ? b.observed / b.n : null })), games };
}
// A single Boltzmann precision plus uniform deviation is the previous model's
// likelihood. Fit it on the same training games; no Lua helper is involved.
function baseline(train) {
  const obs = train.map(prismSkillObservation), uniform = obs.map((o) => 1 / o.losses.length);
  let best = { nll: Infinity };
  for (let step = 0; step <= 360; step++) {
    const beta = Math.exp(Math.log(.1) + Math.log(1e8) * step / 360);
    const q = obs.map((o) => Math.exp(-beta * o.losses[o.selected]) / o.losses.reduce((s, d) => s + Math.exp(-beta * d), 0));
    let lo = 0, hi = 1;
    for (let iteration = 0; iteration < 40; iteration++) {
      const e = (lo + hi) / 2;
      let gradient = 0;
      for (let i = 0; i < q.length; i++) gradient += (uniform[i] - q[i]) / ((1 - e) * q[i] + e * uniform[i]);
      if (gradient > 0) lo = e; else hi = e;
    }
    const epsilon = (lo + hi) / 2;
    const nll = q.reduce((s, v, i) => s - Math.log((1 - epsilon) * v + epsilon * uniform[i]), 0);
    if (nll < best.nll) best = { beta, epsilon, nll };
  }
  return best;
}
function baselinePrediction(row, parameters) {
  const { losses } = prismSkillObservation(row), q = losses.map((d) => Math.exp(-parameters.beta * d)), total = q.reduce((a, b) => a + b);
  return q.map((v) => (1 - parameters.epsilon) * v / total + parameters.epsilon / q.length);
}
if (mode === "posterior") {
  report.posterior = sample(observations);
  // The raw chains stay in the output so convergence can be audited.
} else if (mode === "validate") {
  if (data.rows.length < 4) throw new Error("Validation needs at least four independent games");
  const predicted = [], oldPredicted = [], folds = [];
  for (let fold = 0; fold < 4; fold++) {
    const inFold = (o) => Math.floor(o.game * 4 / data.rows.length) === fold;
    const train = observations.filter((o) => !inFold(o)), test = observations.filter(inFold);
    const fitted = arg("posterior-prediction", "false") === "true" ? sample(train) : fit(train);
    const previous = baseline(train);
    const p = test.map((o) => predictPrismSkill(model, fitted.weights, o));
    const old = test.map((o) => baselinePrediction(o, previous));
    folds.push({ fold, trainGames: [...new Set(train.map((o) => o.game))], testGames: [...new Set(test.map((o) => o.game))],
      mixture: metrics(test, p), baseline: metrics(test, old), samplerDiagnostics: fitted.diagnostics ?? null });
    console.error(JSON.stringify({ fold, mixtureNll: folds.at(-1).mixture.nll, baselineNll: folds.at(-1).baseline.nll }));
    test.forEach((row, i) => { predicted.push({ row, p: p[i] }); oldPredicted.push({ row, p: old[i] }); });
  }
  report.inference = arg("posterior-prediction", "false") === "true" ? "posterior predictive" : "EM predictive screening (not posterior intervals)";
  report.mixture = metrics(predicted.map((x) => x.row), predicted.map((x) => x.p));
  report.baseline = metrics(oldPredicted.map((x) => x.row), oldPredicted.map((x) => x.p));
  report.folds = folds;
  const differences = Object.keys(report.mixture.games).map((key) => {
    const a = report.mixture.games[key], b = report.baseline.games[key]; return (a.nll - b.nll) / a.n;
  });
  const mean = differences.reduce((a, b) => a + b, 0) / differences.length;
  const se = Math.sqrt(differences.reduce((s, d) => s + (d - mean) ** 2, 0) / (differences.length * (differences.length - 1)));
  report.pairedGameDifference = { meanNll: mean, standardError: se,
    // 12-game experiment: Student t(11) interval. Other counts need their own t quantile.
    interval95: differences.length === 12 ? [mean - 2.200985 * se, mean + 2.200985 * se] : null };
} else if (mode === "groups") {
  report.groups = [];
  for (let first = 0; first + 2 < data.rows.length; first += 3) for (let seat = 0; seat < 4; seat++) {
    const rows = observations.filter((o) => o.game >= first && o.game < first + 3 && o.seat === seat);
    if (!rows.length) continue;
    const result = sample(rows, { seed: 20261207 + first * 4 + seat });
    report.groups.push({ first, seat, n: rows.length, score: result.score, diagnostics: result.diagnostics });
    console.error(JSON.stringify(report.groups.at(-1)));
  }
} else if (mode === "sensitivity") {
  report.inference = "EM point sensitivity; not Bayesian posterior intervals"; report.results = [];
  for (const centerScore of [50, 90]) for (const priorStrength of [3, 12, 48]) for (const resolution of [17, 33, 65]) {
    const fitted = fitPrismSkill(observations, { centerScore, priorStrength, resolution, valueUnit: model.config.valueUnit, iterations });
    report.results.push({ centerScore, priorStrength, resolution, score: fitted.score }); console.error(JSON.stringify(report.results.at(-1)));
  }
} else if (mode === "jackknife") {
  if (data.rows.length < 2) throw new Error("Cluster uncertainty needs at least two independent games");
  const full = fit(observations); report.fullPoint = full.score; report.leaveOneGameOut = [];
  for (let game = 0; game < data.rows.length; game++) {
    const fitted = fit(observations.filter((o) => o.game !== game), { initialWeights: full.weights });
    report.leaveOneGameOut.push(fitted.score); console.error(JSON.stringify({ game, score: fitted.score }));
  }
  const n = data.rows.length, mean = report.leaveOneGameOut.reduce((a, b) => a + b) / n;
  const se = Math.sqrt((n - 1) / n * report.leaveOneGameOut.reduce((s, v) => s + (v - mean) ** 2, 0));
  report.clusterUncertainty = { standardError: se,
    interval95: n === 12 ? [full.score - 2.200985 * se, full.score + 2.200985 * se] : null,
    interpretation: "Whole-game jackknife sampling interval, not a posterior credible interval or uncertainty about Prism correctness" };
} else throw new Error(`Unknown mode: ${mode}`);
report.elapsedSeconds = (Date.now() - started) / 1000;
const output = resolve(arg("output", "prism-skill-result.json"));
await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ output, elapsedSeconds: report.elapsedSeconds, score: report.posterior?.score, diagnostics: report.posterior?.diagnostics }));
