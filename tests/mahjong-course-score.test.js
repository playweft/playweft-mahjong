import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { estimatePrismSkill } from "../src/game/career/course-score.js";
import { PRISM_SKILL_VERSION, prismSkillConfigKey } from "../src/game/career/prism-skill.js";
import { hasCurrentSkillEstimate, withSkillEstimate } from "../src/game/career/content-score.js";
import { createCareer, parseCareer } from "../src/game/career/career.js";

const choice = (selected, losses = [0, .005]) => ({ losses, selected });
const grade = (rows) => estimatePrismSkill(rows).score.mean;

test("course scores are deterministic, reward optimal play exactly and ignore forced and tied menus", () => {
  const none = [choice(0, [0]), choice(1, [0, 0])];
  assert.equal(estimatePrismSkill(none), null);
  assert.equal(grade([choice(0), choice(1, [0, 0, 1])]), 100);
  const rows = [choice(1), choice(0)];
  assert.equal(grade(rows), grade([...none, ...rows]));
  // At the reference gap, the model gives (1+s)/2 to the better choice.
  // Beta(4,1) posterior means for a single error vs a single success are 2/3 and 22/27.
  assert.ok(Math.abs(grade([choice(1)]) - 100 * 9 / 11) < 1e-8);
  assert.ok(grade([choice(1, [0, 1e-10])]) > 99.9999);
});

test("a better option on a fixed menu never lowers the grade, including extreme losses", () => {
  const choices = [0, 1e-7, .0002, .001, .005, .05, .5, 5 / 3];
  const rows = [choice(1), choice(0), choice(0), choice(1, [.01, 0])];
  const scores = choices.map((_, i) => grade([...rows, choice(i, choices)]));
  for (let i = 1; i < scores.length; i++) {
    assert.ok(Number.isFinite(scores[i]) && scores[i] < scores[i - 1]);
  }
});

test("archived menus match the independently integrated reference for the opening seat", async () => {
  const archive = await readFile("docs/benchmarks/prism-skill-2026-12-07/lua-observations.json.gz");
  const first = JSON.parse(gunzipSync(archive)).rows[0].observations.filter((o) => o.seat === 0);
  assert.ok(Math.abs(grade(first) - 73.75000759) < .00001);
});

test("old candidate evidence survives save parsing but its prior score must be recomputed", () => {
  const career = createCareer();
  career.analysis.matchId = "old";
  career.analysis.skill = {
    version: "prism-precision-mixture-v1", observations: [choice(0)],
    estimate: { configKey: "old-config", mean: 80, decisions: 1, converged: true },
  };
  const restored = parseCareer(JSON.stringify(career));
  assert.equal(hasCurrentSkillEstimate(restored.analysis.skill), false);
  const result = estimatePrismSkill(restored.analysis.skill.observations);
  assert.equal(result.version, PRISM_SKILL_VERSION);
  const updated = withSkillEstimate(restored, "old", result);
  assert.equal(updated.analysis.skill.estimate.configKey, prismSkillConfigKey());
  assert.equal(updated.analysis.skill.estimate.mean, 100);
});
