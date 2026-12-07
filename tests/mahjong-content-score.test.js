import assert from "node:assert/strict";
import test from "node:test";
import { appendSkillObservation, meanContentScore, validSkillAnalysis, withSkillEstimate, hasCurrentSkillEstimate } from "../src/game/career/content-score.js";
import { createCareer, parseCareer } from "../src/game/career/career.js";
import { PRISM_SKILL_VERSION, PRISM_SKILL_DEFAULTS, prismSkillConfigKey } from "../src/game/career/prism-skill.js";
import { createCareerStore } from "../src/storage/career-store.js";
import { createMahjongSoloSave } from "../src/game/replay/solo-save.js";

function skill(mean, count = 1) {
  return { version: PRISM_SKILL_VERSION, observations: Array.from({ length: count }, () => ({ losses: [0, .01], selected: 0 })),
    estimate: { mean, decisions: count, converged: true, configKey: prismSkillConfigKey() } };
}
test("content score is an equal mean of match posteriors regardless of decision counts", () => {
  const matches = [70, 80, 90].map((mean, index) => ({ analysis: { skill: skill(mean, [1, 10, 100][index]) } }));
  assert.equal(meanContentScore(matches), 80);
  assert.ok(Math.abs(meanContentScore([80.04, 80.04, 80.14].map((mean) => ({ analysis: { skill: skill(mean) } }))) - 80.07333333333334) < 1e-10);
  delete matches[0].analysis.skill;
  assert.equal(meanContentScore(matches), null, "missing evidence must not manufacture a prior score");
});

test("store preserves Bayesian-only evidence and writes a completed match estimate without altering its grade or points", () => {
  const entries = new Map();
  const store = createCareerStore({ getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) });
  store.activate(1);
  const save = (matchId) => createMahjongSoloSave({ randomSeed: "0123456789abcdef0123456789abcdef", matchId, matchType: "hanchan", rules: {} });
  store.persistMatch(save("first"), { matchEnded: true, players: ["mahjong-player", "a", "b", "c"], scores: [40000, 20000, 20000, 20000] },
    { skillObservation: { losses: [0, .01], selected: 0 } });
  const before = store.read(1).placement[0];
  assert.equal(before.analysis.eligible, 0);
  assert.equal(before.analysis.skill.observations.length, 1);
  store.clearMatch(); store.persistMatch(save("second"));
  store.recordSkillEstimate(1, "first", { version: PRISM_SKILL_VERSION, config: PRISM_SKILL_DEFAULTS, observations: 1, score: { mean: 87.25 }, diagnostics: { converged: true } });
  const after = store.read(1);
  assert.equal(after.placement[0].analysis.skill.estimate.mean, 87.25);
  assert.equal(after.placement[0].points, before.points);
  assert.equal(after.analysis.matchId, "second");
  assert.equal(after.tier, null);
});
test("candidate evidence survives persistence independently of legacy review eligibility", () => {
  const career = createCareer();
  appendSkillObservation(career.analysis, { values: [0, -.1], selected: 0 });
  assert.equal(career.analysis.reviewed, 0);
  assert.deepEqual(parseCareer(JSON.stringify(career)).analysis.skill.observations, [{ losses: [0, .1], selected: 0 }]);
  for (const malformed of [ { ...skill(85), estimate: { mean: 101, decisions: 1, converged: true } },
    { ...skill(85), estimate: { mean: 85, decisions: 2, converged: true } },
    { ...skill(85), observations: [{ losses: [0, .1], selected: 2 }] } ]) assert.equal(validSkillAnalysis(malformed), false);
});
test("fresh evidence invalidates cached estimates; forced and equal menus add no information", () => {
  const analysis = { skill: skill(85) };
  appendSkillObservation(analysis, { losses: [0, 0], selected: 1 });
  assert.equal(analysis.skill.estimate.mean, 85);
  appendSkillObservation(analysis, { losses: [0, .02], selected: 1 });
  assert.equal(analysis.skill.estimate, undefined);
  assert.equal(analysis.skill.observations.length, 2);
});
test("an asynchronous estimate updates its completed match after the next match starts", () => {
  const previous = { matchId: "first", skill: skill(85) }; delete previous.skill.estimate;
  const current = { ...createCareer(), analysis: { matchId: "second" }, placement: [{ matchId: "first", analysis: previous }] };
  const result = { version: PRISM_SKILL_VERSION, config: PRISM_SKILL_DEFAULTS, observations: 1, score: { mean: 87.25 }, diagnostics: { converged: true } };
  const next = withSkillEstimate(current, "first", result);
  assert.equal(next.placement[0].analysis.skill.estimate.mean, 87.25);
  assert.equal(next.analysis, current.analysis);
  assert.equal(withSkillEstimate(current, "first", { ...result, observations: 2 }), current);
  assert.equal(withSkillEstimate(current, "first", { ...result, diagnostics: { converged: false } }), current);
});

test("old cached scores stay readable but cannot mix with scores from the current configuration", () => {
  const old = skill(87);
  delete old.estimate.configKey;
  assert.equal(validSkillAnalysis(old), true);
  assert.equal(hasCurrentSkillEstimate(old), false);
  const career = createCareer(); career.analysis.skill = old;
  assert.equal(parseCareer(JSON.stringify(career)).analysis.skill.observations.length, 1);
  assert.equal(meanContentScore([{ analysis: { skill: old } }, { analysis: { skill: skill(80) } }]), null);
  old.estimate.configKey = prismSkillConfigKey({ ...PRISM_SKILL_DEFAULTS, valueUnit: .01 });
  assert.equal(hasCurrentSkillEstimate(old), false);
  assert.equal(meanContentScore([{ analysis: { skill: old } }]), null);
  career.analysis.matchId = "first";
  const oldResult = { version: PRISM_SKILL_VERSION, config: { ...PRISM_SKILL_DEFAULTS, valueUnit: .01 },
    observations: 1, score: { mean: 87 }, diagnostics: { converged: true } };
  assert.equal(withSkillEstimate(career, "first", oldResult), career);
  const updated = withSkillEstimate(career, "first", { ...oldResult, config: PRISM_SKILL_DEFAULTS, score: { mean: 80 } });
  assert.equal(hasCurrentSkillEstimate(updated.analysis.skill), true);
  assert.equal(meanContentScore([{ analysis: updated.analysis }]), 80);
});
