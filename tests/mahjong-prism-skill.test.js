import assert from "node:assert/strict";
import test from "node:test";
import { createPrismSkillModel, prismSkillObservation, prismSkillProbabilities,
  predictPrismSkill, estimatePrismSkill, fitPrismSkill } from "../build/prism/precision-mixture.mjs";

const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

test("skill prior is specified without positions or a reference player", () => {
  for (const centerScore of [10, 50, 90, 99]) {
    const model = createPrismSkillModel({ centerScore });
    assert.ok(Math.abs(model.alpha.reduce((a, b) => a + b) - 12) < 1e-10);
    assert.ok(Math.abs(dot(model.r, model.alpha) / 12 * 100 - centerScore) < 1e-8);
  }
  assert.throws(() => createPrismSkillModel({ centerScore: 100 }), RangeError);
});

test("score has the declared binary reference-gap meaning", () => {
  const model = createPrismSkillModel();
  const observation = { losses: [0, model.config.valueUnit], selected: 0 };
  for (let k = 0; k < model.r.length; k++) {
    const p = prismSkillProbabilities(model, observation, k)[0];
    assert.ok(Math.abs(2 * p - 1 - model.r[k]) < 1e-12);
  }
  const w = model.alpha.map((a) => a / 12);
  assert.ok(Math.abs(predictPrismSkill(model, w, observation)[0] - .95) < 1e-12);
});

test("physical duplicates do not alter the decision menu; red and draw keys remain distinct", () => {
  assert.deepEqual(prismSkillObservation({ values: [5, 5, 4, 3], keys: ["5m:hand", "5m:hand", "5mr:hand", "5m:draw"], selected: 1 }),
    { losses: [0, 1, 2], selected: 0 });
  assert.deepEqual(prismSkillObservation({ values: [105, 104], selected: 1 }),
    prismSkillObservation({ losses: [0, 1], selected: 1 }));
  assert.throws(() => prismSkillObservation({ values: [NaN, 0], selected: 0 }), TypeError);
  assert.throws(() => prismSkillObservation({ losses: [0, 1], selected: 2 }), TypeError);
});

test("uninformative menus retain the prior, including forced choices", () => {
  const result = estimatePrismSkill([{ losses: [0], selected: 0 }, { losses: [0, 0, 0], selected: 2 }],
    { centerScore: 50, chains: 2, warmup: 0, draws: 200, thin: 1 });
  assert.equal(result.informativeDecisions, 0);
  assert.equal(result.score.mean, 50);
});

test("Bayesian sampler agrees with the analytic posterior mean for one choice", () => {
  const model = createPrismSkillModel({ centerScore: 50 });
  const observation = { losses: [0, .01], selected: 0 };
  const q = model.r.map((_, k) => prismSkillProbabilities(model, observation, k)[0]);
  const normalizer = dot(model.alpha, q);
  const expected = 100 * (dot(model.alpha, model.r) +
    model.alpha.reduce((sum, a, k) => sum + a * q[k] * model.r[k], 0) / normalizer) / 13;
  const result = estimatePrismSkill([observation], { model, warmup: 100, draws: 1500, thin: 1 });
  assert.ok(Math.abs(result.score.mean - expected) < .6, `${result.score.mean} vs ${expected}`);
  assert.ok(result.score.interval95[0] < expected && result.score.interval95[1] > expected);
});

test("easy correct choices supply little positive evidence; an obvious mistake supplies negative evidence", () => {
  const model = createPrismSkillModel({ centerScore: 50 });
  const updateMean = (loss, selected) => {
    const q = model.r.map((_, k) => prismSkillProbabilities(model, { losses: [0, loss], selected }, k)[selected]);
    return 100 * (dot(model.alpha, model.r) + model.alpha.reduce((s, a, k) => s + a * q[k] * model.r[k], 0) / dot(model.alpha, q)) / 13;
  };
  assert.ok(updateMean(1, 0) - 50 < updateMean(.01, 0) - 50);
  assert.ok(50 - updateMean(1, 1) > updateMean(1, 0) - 50);
  assert.ok(Math.abs(updateMean(1e-12, 0) - 50) < .01);
});

test("collapsed relocation preserves the analytic two-choice posterior", () => {
  const model = createPrismSkillModel({ centerScore: 50, resolution: 9 });
  const rows = [{ losses: [0, .01], selected: 0 }, { losses: [0, .02], selected: 1 }];
  const q = rows.map((row) => model.r.map((_, k) => prismSkillProbabilities(model, row, k)[row.selected]));
  let mass = 0, weighted = 0;
  for (let a = 0; a < model.r.length; a++) for (let b = 0; b < model.r.length; b++) {
    const p = model.alpha[a] * (model.alpha[b] + Number(a === b)) * q[0][a] * q[1][b];
    mass += p; weighted += p * (dot(model.alpha, model.r) + model.r[a] + model.r[b]) / 14;
  }
  const result = estimatePrismSkill(rows, { model, warmup: 300, draws: 3000, thin: 1, relocationMoves: 8 });
  assert.ok(Math.abs(result.score.mean - 100 * weighted / mass) < .6);
});

test("screening fit respects observation weights even when forced observations are skipped", () => {
  const observations = [{ losses: [0], selected: 0 }, { losses: [0, .01], selected: 1 }];
  const result = fitPrismSkill(observations, { observationWeights: [1, 0] });
  assert.ok(Math.abs(result.score - 90) < 1e-8);
  assert.throws(() => fitPrismSkill(observations, { observationWeights: [1, -1] }), RangeError);
});
