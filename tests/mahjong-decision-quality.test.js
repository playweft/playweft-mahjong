import assert from "node:assert/strict";
import test from "node:test";
import { decisionQualities, decisionRecommendationScores } from "../src/game/career/decision-quality.js";

test("uniform-prior binary quality agrees with the analytic 60-point comparison", () => {
  // For gap=delta, q(best|r)=(1+r)/2. With uniform r, posterior means
  // are 5/9 and 1/3, so their relative quality is exactly 3/5.
  const quality = decisionQualities([0, .005]);
  assert.equal(quality[0], 100);
  assert.ok(Math.abs(quality[1] - 60) < .01, "deterministic quadrature resolves the analytic ratio");
  assert.deepEqual(decisionRecommendationScores([0, .005]), [100, 60]);
});

test("quality uses the whole menu, is invariant to option order, and respects value ordering", () => {
  const losses = [0, .001, .005, .006, .02];
  const quality = decisionQualities(losses);
  assert.ok(Math.abs(decisionQualities([0, .005, .006, .02])[1] - decisionQualities([0, .005])[1]) > 1);
  assert.ok(quality.every((value, i) => value >= 0 && value <= 100 && (i === 0 || value <= quality[i - 1])));
  const reversed = decisionQualities([...losses].reverse()).reverse();
  quality.forEach((value, i) => assert.ok(Math.abs(value - reversed[i]) < 1e-10));
  assert.deepEqual(decisionRecommendationScores([0]), [100]);
  assert.deepEqual(decisionRecommendationScores([0, 0, 0]), [100, 100, 100]);
  assert.deepEqual(decisionRecommendationScores([0, .005, 0]), [100, 60, 100]);
});

test("positive losses cannot round to 100, and invalid menus cannot produce a score", () => {
  for (const loss of [Number.MIN_VALUE, Number.EPSILON, 1e-8]) {
    assert.deepEqual(decisionRecommendationScores([0, loss]), [100, 99]);
  }
  assert.deepEqual(decisionRecommendationScores([0, 5 / 3]), [100, 0]);
  for (const losses of [[], null, .005, [1, 2], [0, -.001], [0, NaN], [0, Infinity]]) {
    assert.throws(() => decisionQualities(losses), RangeError);
    assert.throws(() => decisionRecommendationScores(losses), RangeError);
  }
});
