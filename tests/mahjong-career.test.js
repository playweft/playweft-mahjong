import assert from "node:assert/strict";
import test from "node:test";
import { CAREER_KEYS, CAREER_TIERS, createCareer, parseCareer, settleCareer, placementTier, careerSummary, hasPendingPlacementResult, leagueThresholds } from "../src/game/career/career.js";
import { createCareerStore } from "../src/storage/career-store.js";
import { createMahjongSoloSave } from "../src/game/replay/solo-save.js";
import { evaluateCareerDecision } from "./fixtures/legacy-career/evaluate-decision.js";
import { careerSlotSummary } from "../src/game/career/slot-summary.js";
import { PRISM_SKILL_VERSION, prismSkillConfigKey } from "../src/game/career/prism-skill.js";

const save = (id) => createMahjongSoloSave({ randomSeed: "0123456789abcdef0123456789abcdef", matchId: id, matchType: "hanchan", rules: {} });
function completed(career, id, scores = [40000, 20000, 20000, 20000]) {
  const current = { ...career, currentMatch: save(id), analysis: { ...career.analysis, matchId: id } };
  return settleCareer(current, { matchEnded: true, players: ["mahjong-player", "a", "b", "c"], scores });
}
function ranked() {
  let career = createCareer();
  for (let index = 0; index < 3; index++) career = completed(career, `placement-${index}`, [30000, 25000, 24000, 21000]);
  return career;
}

test("three completed matches place a career and settlement is idempotent", () => {
  let career = createCareer();
  career = completed(career, "first");
  assert.equal(career.phase, "placement");
  assert.equal(career.placement.length, 1);
  const repeated = settleCareer(career, { matchEnded: true });
  assert.equal(repeated, career);
  career = completed(career, "second");
  assert.equal(career.tier, null);
  career = completed(career, "third");
  assert.equal(career.phase, "ranked");
  assert.equal(career.tier, "C2");
  assert.equal(career.completedMatches, 3);
  assert.equal(career.period.results.length, 0);
  assert.deepEqual(parseCareer(JSON.stringify(career)), career);
});

test("league changes tier only after eight matches and starts a fresh period", () => {
  let career = ranked();
  for (let index = 0; index < 7; index++) career = completed(career, `period-${index}`);
  assert.equal(career.tier, "C3");
  assert.equal(career.period.results.length, 7);
  career = completed(career, "eighth");
  assert.equal(career.tier, "C2");
  assert.equal(career.highestTier, "C2");
  assert.equal(career.lastSettlement.outcome, "promoted");
  assert.equal(career.lastSettlement.total, 360);
  assert.deepEqual(career.period, { number: 2, results: [] });
  for (let index = 0; index < 8; index++) career = completed(career, `loss-${index}`, [10000, 30000, 30000, 30000]);
  assert.equal(career.tier, "C3");
  assert.equal(career.highestTier, "C2");
  assert.equal(career.lastSettlement.outcome, "relegated");
});

test("initial grade stays pending across reload until acknowledged, with compatibility for old slots", () => {
  assert.equal(hasPendingPlacementResult(completed(createCareer(), "first")), false);
  const entries = new Map();
  const storage = { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
  const store = createCareerStore(storage);
  store.write(1, ranked());
  const reloaded = createCareerStore(storage);
  assert.equal(hasPendingPlacementResult(reloaded.activate(1)), true);
  reloaded.clearMatch();
  assert.equal(hasPendingPlacementResult(reloaded.read(1)), true);
  reloaded.acknowledgePlacementResult();
  assert.equal(hasPendingPlacementResult(createCareerStore(storage).read(1)), false);
  const old = ranked();
  delete old.placementResultSeen;
  assert.equal(hasPendingPlacementResult(parseCareer(JSON.stringify(old))), true);
  old.currentMatch = save("league-already-started");
  assert.equal(hasPendingPlacementResult(old), false);
  assert.equal(hasPendingPlacementResult(completed(ranked(), "league-finished")), false);
});

test("E1 and A1 bound the ladder, neutral total retains tier", () => {
  for (const [tier, scores] of [["E1", [10000, 30000, 30000, 30000]], ["A1", [40000, 20000, 20000, 20000]], ["B2", [15000, 70000, 10000, 5000]]]) {
    let career = { ...ranked(), tier, highestTier: tier };
    for (let index = 0; index < 8; index++) career = completed(career, `match-${index}`, scores);
    assert.equal(career.tier, tier);
    assert.equal(career.lastSettlement.outcome, tier === "A1" ? "qualified" : "retained");
  }
  assert.equal(CAREER_TIERS[0], "E1");
  assert.equal(CAREER_TIERS.at(-1), "A1");
});

const leagueLines = [
  ["E1", 30, null], ["D3", 31, -39], ["D2", 32, -38],
  ["D1", 33, -37], ["C3", 34, -36], ["C2", 35, -35],
  ["C1", 36, -34], ["B2", 37, -33], ["B1", 38, -32],
  ["A2", 39, -31], ["A1", null, -30],
];

function leagueAtTotal(tier, total) {
  let career = { ...ranked(), tier, highestTier: tier };
  const perMatch = Math.round(total / 8 * 10) / 10;
  let accumulated = 0;
  for (let index = 0; index < 8; index++) {
    const points = index === 7 ? Math.round((total - accumulated) * 10) / 10 : perMatch;
    // Use real, zero-sum score sheets: second place for positive points,
    // third place for negative points, throughout these threshold cases.
    const score = (points >= 0 ? 15000 : 35000) + points * 1000;
    const scores = points >= 0 ? [score, 50000, (50000 - score) / 2, (50000 - score) / 2] :
      [score, (100000 - score) / 2, (100000 - score) / 2, 0];
    career = completed(career, `threshold-${tier}-${total}-${index}`, scores);
    accumulated += points;
  }
  assert.equal(career.lastSettlement.total, total);
  return career;
}

test("league thresholds rise by one point per tier and keep a 70-point retention band", () => {
  assert.deepEqual(leagueLines.map(([tier]) => tier), CAREER_TIERS);
  for (const [tier, promotion, relegation] of leagueLines) {
    assert.deepEqual(leagueThresholds(tier), { promotion, relegation });
    if (promotion !== null && relegation !== null) assert.equal(promotion - relegation, 70);
  }
  assert.throws(() => leagueThresholds("S"), RangeError);
});

test("all tiers settle at inclusive promotion and relegation boundaries, retaining just inside", () => {
  for (const [tier, promotion, relegation] of leagueLines) {
    const index = CAREER_TIERS.indexOf(tier);
    for (const [boundary, delta, outcome, nextIndex] of [
      [promotion, 0, "promoted", index + 1],
      [promotion, -0.1, "retained", index],
      [relegation, 0, "relegated", index - 1],
      [relegation, 0.1, "retained", index],
    ]) {
      if (boundary === null) continue;
      const total = Math.round((boundary + delta) * 10) / 10;
      const career = leagueAtTotal(tier, total);
      assert.equal(career.lastSettlement.outcome, outcome, `${tier} at ${total}`);
      assert.equal(career.tier, CAREER_TIERS[nextIndex]);
      assert.equal(career.pendingLeagueResult.total, total);
      assert.equal(career.pendingLeagueResult.previousTier, tier);
      assert.equal(career.history.at(-1).points, total);
      assert.deepEqual(career.period, { number: 2, results: [] });
      assert.deepEqual(parseCareer(JSON.stringify(career)), career);
    }
  }
});

function placementResults(points, { reviewed = 0, quality = 100, major = 0, agreed = 0 } = {}) {
  const results = ranked().placement.map((result) => ({ ...result, points: 0, analysis: {
    ...result.analysis, eligible: 0, agreed: 0, reviewed: 0, qualityTotal: 0, majorMistakes: 0,
  } }));
  results[0].points = points;
  Object.assign(results[0].analysis, { eligible: Math.max(reviewed, agreed), agreed, reviewed, qualityTotal: Math.round(quality * reviewed), majorMistakes: major });
  if (reviewed) for (const result of results) result.analysis.skill = {
    version: PRISM_SKILL_VERSION, observations: [{ losses: [0, .005], selected: 0 }],
    estimate: { mean: quality, decisions: 1, converged: true, configKey: prismSkillConfigKey() },
  };
  return results;
}

test("120 total points grants C2 independently of decision quality and sample size", () => {
  assert.equal(placementTier(placementResults(120)), "C2");
  assert.equal(placementTier(placementResults(119.9)), "C3");
  assert.equal(placementTier(placementResults(120, { reviewed: 30, quality: 0, major: 30 })), "C2");
  assert.equal(placementTier(placementResults(1000)), "C2");
});

test("a saved placement from the previous rule is not recalculated on load or repeated settlement", () => {
  let career = createCareer();
  for (let index = 0; index < 3; index++) career = completed(career, `previous-${index}`);
  career.tier = career.highestTier = "C3";
  career.lastSettlement.nextTier = "C3";
  career.placementScoring.version = "bayesian-content-placement-v2";
  const loaded = parseCareer(JSON.stringify(career));
  assert.equal(loaded.placement.reduce((sum, result) => sum + result.points, 0), 135);
  assert.equal(loaded.tier, "C3");
  assert.equal(loaded.placementScoring.version, "bayesian-content-placement-v2");
  assert.equal(settleCareer(loaded, { matchEnded: true }), loaded);
});

test("90-point Bayesian route uses strict content score >85 and at least 30 reviews without a mistake-rate gate", () => {
  assert.equal(placementTier(placementResults(90, { reviewed: 30, quality: 85.1, major: 3 })), "C2");
  assert.equal(placementTier(placementResults(90, { reviewed: 30, quality: 85, major: 3 })), "C3");
  assert.equal(placementTier(placementResults(90, { reviewed: 30, quality: 84.9, major: 3 })), "C3");
  assert.equal(placementTier(placementResults(90, { reviewed: 30, quality: 80, major: 3 })), "C3");
  assert.equal(placementTier(placementResults(90, { reviewed: 30, quality: 90, major: 30 })), "C2");
  assert.equal(placementTier(placementResults(90, { reviewed: 29 })), "C3");
  assert.equal(placementTier(placementResults(90, { agreed: 100 })), "C3");
  assert.equal(placementTier(placementResults(89.9, { reviewed: 30 })), "C3", "quality correction cannot bypass the raw-point C2 requirement");
});

test("C2 uses the equal mean of three Bayesian match scores instead of weighted legacy quality", () => {
  const results = placementResults(90, { reviewed: 30, quality: 80 });
  results[0].analysis = { ...results[0].analysis, eligible: 5, reviewed: 5, qualityTotal: 500 };
  results[1].analysis = { ...results[1].analysis, eligible: 25, reviewed: 25, qualityTotal: 1900 };
  for (const [index, quality] of [100, 75, 80].entries()) results[index].analysis.skill.estimate.mean = quality;
  assert.equal(placementTier(results), "C3");
  results[2].analysis.skill.estimate.mean = 80.3;
  assert.equal(placementTier(results), "C2");
});

test("missing or neutral-quality reviews preserve the raw-point grade thresholds", () => {
  for (const [points, tier] of [[90, "C3"], [89.9, "D1"], [30, "D1"], [29.9, "D2"], [-30, "D2"], [-30.1, "D3"], [-90, "D3"], [-90.1, "E1"]]) {
    assert.equal(placementTier(placementResults(points)), tier);
    assert.equal(placementTier(placementResults(points, { reviewed: 60, quality: 80 })), tier);
    assert.equal(placementTier(placementResults(points, { reviewed: 60, quality: 80, major: 12 })), tier, "major mistakes are not deducted twice");
  }
});

test("Bayesian content score changes initial grades with a bounded hidden-point correction", () => {
  for (const [points, quality, tier] of [
    [0, 100, "D1"], [0, 90, "D1"], [0, 80, "D2"], [0, 70, "D3"],
    [0, 60, "D3"], [0, 0, "D3"], [20, 90, "D1"], [-20, 70, "D3"],
    [10, 100, "C3"], [119.9, 60, "D1"],
  ]) {
    assert.equal(placementTier(placementResults(points, { reviewed: 60, quality })), tier,
      `raw ${points}, quality ${quality}`);
  }
});

test("quality corrections shrink with sample size and reach full weight at 60 reviews", () => {
  assert.equal(placementTier(placementResults(0, { reviewed: 15 })), "D2"); // +20
  assert.equal(placementTier(placementResults(0, { reviewed: 30 })), "D1"); // +40
  assert.equal(placementTier(placementResults(-50, { reviewed: 59 })), "D2");
  assert.equal(placementTier(placementResults(-50, { reviewed: 60 })), "D1");
  assert.equal(placementTier(placementResults(9.9, { reviewed: 600 })), "D1", "more samples cannot exceed +80");
  assert.equal(placementTier(placementResults(0, { reviewed: 15, quality: 60 })), "D2"); // -20
  assert.equal(placementTier(placementResults(0, { reviewed: 30, quality: 60 })), "D3"); // -40
  assert.equal(placementTier(placementResults(-10, { reviewed: 600, quality: 0 })), "D3", "correction is capped at -80");
});

test("hidden-point thresholds retain inclusive boundaries without promoting to C2", () => {
  for (const [points, tier] of [
    [-170.1, "E1"], [-170, "D3"], [-110.1, "D3"], [-110, "D2"],
    [-50.1, "D2"], [-50, "D1"], [9.9, "D1"], [10, "C3"],
  ]) assert.equal(placementTier(placementResults(points, { reviewed: 60 })), tier);
  assert.equal(placementTier(placementResults(89.9, { reviewed: 60 })), "C3");
  assert.equal(placementTier(placementResults(90, { reviewed: 60, quality: 90, major: 60 })), "C2", "legacy major-mistake counters no longer affect placement");
  assert.equal(placementTier(placementResults(120, { reviewed: 60, quality: 0, major: 60 })), "C2", "the raw 120-point route remains independent");
});

test("quality correction equally averages match posteriors and preserves fractional boundaries", () => {
  const results = placementResults(0, { reviewed: 60, quality: 80 });
  Object.assign(results[0].analysis, { eligible: 6, reviewed: 6, qualityTotal: 600 });
  Object.assign(results[1].analysis, { eligible: 54, reviewed: 54, qualityTotal: 3240 });
  for (const [index, quality] of [100, 60, 60].entries()) results[index].analysis.skill.estimate.mean = quality;
  assert.equal(placementTier(results), "D2"); // Q = 73.33, not legacy weighted Q = 64.
  const partial = placementResults(26, { reviewed: 14, quality: 1180 / 14 });
  assert.equal(placementTier(partial), "D1", "pooling before division preserves an exact +4 boundary");
  partial[0].analysis.skill.estimate.mean -= .1;
  assert.equal(placementTier(partial), "D2", "the internal adjusted total is not rounded up to a displayed point precision");
});

test("near-equivalent alternatives receive placement credit despite low exact agreement", () => {
  const results = ranked().placement.map((entry) => ({ ...entry, analysis: {
    ...entry.analysis, eligible: 20, agreed: 0, reviewed: 20, qualityTotal: 2000, majorMistakes: 0,
    skill: { version: PRISM_SKILL_VERSION, observations: [{ losses: [0, .005], selected: 0 }],
      estimate: { mean: 100, decisions: 1, converged: true, configKey: prismSkillConfigKey() } },
  } }));
  assert.equal(placementTier(results), "C2");
  for (const result of results) { result.analysis.qualityTotal = 800; result.analysis.majorMistakes = 10; result.analysis.skill.estimate.mean = 40; }
  assert.equal(placementTier(results), "D2");
});

test("career slots isolate games, track decisions and retain a finished checkpoint", () => {
  const entries = new Map();
  const storage = { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
  const store = createCareerStore(storage);
  assert.throws(() => store.activate(4));
  store.activate(1);
  store.persistMatch(save("one"));
  store.persistMatch(save("one"), null, { eligible: true, agreed: false, review: { quality: 80, major: false } });
  assert.equal(store.read(1).analysis.eligible, 1);
  assert.equal(store.read(1).analysis.qualityTotal, undefined);
  store.deactivate();
  store.activate(2);
  store.persistMatch(save("two"));
  assert.equal(store.read(1).currentMatch.matchId, "one");
  assert.equal(store.read(2).currentMatch.matchId, "two");
  assert.equal(store.read(3), null);
  assert.equal(entries.size, 2);
  store.activate(1);
  const state = { matchEnded: true, players: ["a", "mahjong-player", "b", "c"], scores: [20000, 40000, 20000, 20000] };
  store.persistMatch(save("one"), state);
  store.persistMatch(save("one"), state);
  assert.equal(store.read(1).placement.length, 1);
  assert.equal(store.read(1).placement[0].rank, 1);
  assert.equal(store.read(1).placement[0].points, 45);
  assert.equal(store.read(1).currentMatch.matchId, "one");
  store.clearMatch();
  assert.equal(store.read(1).currentMatch, null);
  assert.equal(store.read(1).completedMatches, 1);
  assert.ok(CAREER_KEYS.every((key) => key.startsWith("playweft.mahjong.career.")));
});

test("bad saves are rejected without replacing their contents", () => {
  for (const mutation of [
    (c) => { c.schemaVersion = 0; }, (c) => { c.currentMatch = {}; },
    (c) => { c.phase = "ranked"; c.tier = "S"; },
    (c) => { c.analysis.agreed = 1; }, (c) => { c.lastSettlement = {}; },
  ]) {
    const career = createCareer(); mutation(career);
    assert.throws(() => parseCareer(JSON.stringify(career)));
  }
  assert.throws(() => parseCareer("broken"));
  assert.equal(parseCareer(null), null);
});

test("career discard review uses concrete evidence, preserves equivalent copies and skips forced turns", () => {
  const state = { phase: "playing", turnIndex: 1, players: ["mahjong-player"], hands: { "mahjong-player": [18, 19, 17, 2] }, drawnTile: 3, riichi: {} };
  let scoreLoss = 10;
  const game = { checkpoint: () => ({ state }), aiAction: () => assert.fail("review must reuse its own recommendation"),
    aiActionReview: (_state, _actor, action) => state.riichi["mahjong-player"] ? null : ({ mode: "push", scoreLoss,
      decisionCount: 3, bestAction: { type: "discard", tileId: 18 },
      context: { hand: "1:1:0:1", pressure: 0, objective: "normal" }, evidenceCandidates: [
        { action, selected: true, shanten: scoreLoss >= 314 ? 2 : 0, ukeire: 8, value: 2, shape: 3, risk: 0 },
        { action: { type: "discard", tileId: 18 }, shanten: 0, ukeire: 8, value: 2, shape: 3, risk: 0 },
      ] }) };
  const close = evaluateCareerDecision(game, { type: "discard", tileId: 2 }, "mahjong-player");
  assert.equal(close.agreed, false);
  assert.equal(close.review.quality, 80, "unrevealing choices stay neutral instead of adding perfect samples");
  assert.deepEqual(close.review.evidence.dimensions, {});
  assert.equal(evaluateCareerDecision(game, { type: "discard", tileId: 19 }, "mahjong-player").agreed, true);
  assert.equal(evaluateCareerDecision(game, { type: "discard", tileId: 17 }, "mahjong-player").agreed, false);
  scoreLoss = 314;
  assert.equal(evaluateCareerDecision(game, { type: "discard", tileId: 2 }, "mahjong-player").review.quality, 0);
  state.riichi["mahjong-player"] = true;
  assert.equal(evaluateCareerDecision(game, { type: "discard", tileId: 2 }, "mahjong-player"), null);
  assert.equal(evaluateCareerDecision(game, { type: "pass" }, "mahjong-player"), null);
});

test("decision review includes the riichi choice even when the discarded tile matches", () => {
  const state = { phase: "playing", turnIndex: 1, players: ["human"], hands: { human: [1] }, drawnTile: 2, riichi: {} };
  const game = { checkpoint: () => ({ state }), aiActionReview: () => ({
    bestAction: { type: "riichi", tileId: 1 }, riichiAvailable: true, mode: "push", scoreLoss: 152,
    decisionCount: 2, riichiReason: "live_wait", riichiPreference: 152,
    context: { hand: "1:1:0:1", pressure: 0, objective: "normal" }, evidenceCandidates: [
      { action: { type: "discard", tileId: 1 }, tileKey: "1:plain", selected: true, score: 0,
        shanten: 0, ukeire: 8, value: 2, shape: 3, risk: 0 },
      { action: { type: "riichi", tileId: 1 }, tileKey: "1:plain", score: 152,
        shanten: 0, ukeire: 8, value: 2, shape: 3, risk: 0 },
    ],
  }) };
  const result = evaluateCareerDecision(game, { type: "discard", tileId: 1 }, "human");
  assert.equal(result.eligible, true, "one tile kind can still offer two distinct decisions");
  assert.equal(result.agreed, false);
  assert.equal(result.review.quality, 75);
  assert.equal(result.review.major, false, "a heuristic riichi margin alone cannot establish a major error");
});

test("a career slot stays active after placement, including on resume", () => {
  const entries = new Map();
  const storage = { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
  const store = createCareerStore(storage);
  assert.equal(store.activeSlot, null);
  store.activate(1);
  for (let index = 0; index < 3; index++) {
    assert.equal(store.activeSlot, 1);
    store.persistMatch(save(`placement-${index}`), { matchEnded: true,
      players: ["mahjong-player", "a", "b", "c"], scores: [40000, 20000, 20000, 20000] });
    store.clearMatch();
  }
  assert.equal(store.read(1).phase, "ranked");
  assert.equal(store.activeSlot, 1);
  const reloaded = createCareerStore(storage);
  reloaded.activate(1);
  assert.equal(reloaded.activeSlot, 1);
  reloaded.activate(2);
  assert.equal(reloaded.activeSlot, 2);
  reloaded.deactivate();
  assert.equal(reloaded.activeSlot, null);
});

test("slot summaries identify resumable games and next periods", () => {
  assert.equal(careerSummary(null).action, "开始定段赛");
  assert.equal(careerSummary(createCareer()).action, "开始第 1 场");
  const career = ranked();
  assert.match(careerSummary(career).heading, /C3/);
  assert.equal(careerSummary(career).action, "开始下一场");
  career.currentMatch = save("pending");
  assert.equal(careerSummary(career).action, "继续对局");
});

test("placement slot distinguishes the last finished match from the match in progress", () => {
  let career = createCareer();
  assert.equal(careerSlotSummary(career).status, "notStarted");
  assert.equal(careerSlotSummary(career).progress, "第 1 / 3 局");
  career.currentMatch = save("first");
  assert.equal(careerSlotSummary(career).status, "playing");
  assert.equal(careerSlotSummary(career).points, 0);
  career.analysis.skill = { version: PRISM_SKILL_VERSION,
    observations: [{ losses: [0, .01], selected: 0 }], estimate: { mean: 87.2, decisions: 1, converged: true, configKey: prismSkillConfigKey() } };
  career = completed(career, "first");
  career.currentMatch = null;
  const finished = careerSlotSummary(career);
  assert.equal(finished.progress, "第 1 / 3 局");
  assert.equal(finished.statusText, "结束");
  assert.equal(finished.points, 45);
  assert.equal(finished.contentScore, 87.2);
  career.currentMatch = save("second");
  const active = careerSlotSummary(career);
  assert.equal(active.progress, "第 2 / 3 局");
  assert.equal(active.statusText, "进行中");
  assert.equal(active.points, 45, "unfinished matches cannot supply final match pt");
  assert.equal(active.contentScore, 87.2);
});

test("completed placement remains 3/3 until acknowledged; league then begins at 1/8", () => {
  const career = ranked();
  career.currentMatch = null;
  let summary = careerSlotSummary(career);
  assert.equal(summary.placement, true);
  assert.equal(summary.progress, "第 3 / 3 局");
  assert.equal(summary.status, "finished");
  assert.equal(summary.action, "查看结算");
  career.placementResultSeen = true;
  summary = careerSlotSummary(career);
  assert.equal(summary.placement, false);
  assert.equal(summary.progress, "第 1 期 · 第 1 / 8 局");
  assert.equal(summary.status, "notStarted");
  assert.equal(summary.points, 0);
  assert.equal(summary.contentScore, null);
  assert.equal(summary.outcomeText, null);
});

test("league slot preserves the finished period before moving to a fresh period", () => {
  let career = { ...ranked(), placementResultSeen: true };
  career = completed(career, "league-first");
  career.currentMatch = save("league-second");
  let summary = careerSlotSummary(career);
  assert.equal(summary.progress, "第 1 期 · 第 2 / 8 局");
  assert.equal(summary.status, "playing");
  assert.equal(summary.points, 45);
  assert.equal(summary.contentScore, null);
  for (let i = 1; i < 8; i++) career = completed(career, `league-${i}`);
  career.currentMatch = null;
  summary = careerSlotSummary(career);
  assert.equal(career.period.number, 2);
  assert.equal(summary.progress, "第 1 期 · 第 8 / 8 局");
  assert.equal(summary.status, "finished");
  assert.equal(summary.points, 360);
  assert.equal(summary.outcomeText, "升级至 C2");
  career.pendingLeagueResult = null;
  summary = careerSlotSummary(career);
  assert.equal(summary.progress, "第 2 期 · 第 1 / 8 局");
  assert.equal(summary.status, "notStarted");
  assert.equal(summary.points, 0);
  assert.equal(summary.outcomeText, null, "last period's verdict must not leak into the new period");
});
