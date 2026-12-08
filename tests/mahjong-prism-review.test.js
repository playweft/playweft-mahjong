import { effectiveReviewCount } from "../src/game/career/review-samples.js";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { evaluatePrismCareerDecision, PRISM_REVIEW_MODEL } from "../src/game/career/prism-review.js";
import { decisionRecommendationScores } from "../src/game/career/decision-quality.js";
import { accumulateReview, summarizeReviews } from "./fixtures/legacy-career/review-statistics.js";
import { createCareer, parseCareer, placementTier } from "../src/game/career/career.js";
import { createLocalLuaGame } from "../src/runtime/local-lua-game.js";
import { createPrismPolicy } from "../src/runtime/prism-webgpu.js";
import * as encoder from "../src/runtime/prism/encoder.generated.js";
import { PRISM_SKILL_VERSION, prismSkillConfigKey } from "../src/game/career/prism-skill.js";

const state = { phase: "playing", players: ["human", "a", "b", "c"], turnIndex: 1, drawnTile: 2,
  roundWind: 1, handNumber: 1, honba: 0, dealerIndex: 1, prismHistory: [{}] };
const discard = (tileId) => ({ action: { type: "discard", tileId }, wire: { type: "discard" } });
async function review(scores, action = { type: "discard", tileId: 1 }, overrides = {}, options = [discard(1), discard(5)]) {
  return evaluatePrismCareerDecision({ prismRequest: () => ({ options }),
    aiActionReview: () => assert.fail("Prism review must not run Lua candidate analysis") },
  { available: true, evaluate: async () => ({ scores }) }, action, "human", { ...state, ...overrides });
}

const actionQuality = (evaluation) => decisionRecommendationScores(evaluation.skillObservation.losses)[evaluation.skillObservation.selected];
function assertRestored(career) {
  const restored = parseCareer(JSON.stringify(career));
  assert.deepEqual(restored.analysis.skill, career.analysis.skill);
  assert.equal(effectiveReviewCount([restored.analysis]), summarizeReviews([career.analysis]).reviewed);
  assert.equal(restored.analysis.qualityTotal, undefined);
  assert.equal(restored.analysis.majorMistakes, undefined);
  assert.equal(restored.analysis.evidence, undefined);
  assert.deepEqual(parseCareer(JSON.stringify(restored)), restored);
}

test("review shares posterior action quality while retaining raw Bayesian evidence", async () => {
  const equal = await review([0, 0.001]);
  assert.equal(actionQuality(equal), 89);
  assert.equal(equal.agreed, false, "exact agreement remains distinct from decision quality");
  const bad = await review([0, 0.012]);
  assert.equal(actionQuality(bad), 37);
  assert.equal(bad.review.major, undefined);
  assert.equal(bad.review.policy, PRISM_REVIEW_MODEL);
  assert.deepEqual(bad.skillObservation, { losses: [.012, 0], selected: 0 });
  assert.equal(actionQuality(await review([10, 10.012])), actionQuality(bad));
  for (const loss of [0, .002, .005, .01, .02, .1]) {
    assert.equal(actionQuality(await review([0, loss])), decisionRecommendationScores([loss, 0])[0]);
  }
});

test("riichi and dama share one candidate evaluation and physical copies do not become errors", async () => {
  const options = [discard(1), { action: { type: "riichi", tileId: 1 }, wire: { type: "riichi" } }];
  assert.equal((await review([0, .012], { type: "discard", tileId: 3 }, {}, options)).review.scoreLoss, .012);
  assert.equal(actionQuality(await review([0, .012], { type: "riichi", tileId: 3 }, {}, options)), 100);
  const duplicate = await review([0, .05], { type: "discard", tileId: 2 }, {}, [discard(1), discard(2)]);
  assert.equal(actionQuality(duplicate), 100, "hand-discard and tsumogiri remain different observations");
  assert.equal(await review([0, 0], { type: "discard", tileId: 1 }, {}, [discard(1), discard(3)]), null);
});

test("obvious passes and wins retain Bayesian evidence without inflating legacy quality", async () => {
  const claimState = { phase: "claiming", claimants: [{ playerId: "human", options: [{ kind: "pon", tileIds: [1, 2] }] }] };
  const options = [{ action: { type: "pass" }, wire: { type: "pass" } },
    { action: { type: "claim", option: 1 }, wire: { type: "pon" } }];
  const pass = await review([0, -.1], { type: "pass" }, claimState, options);
  assert.equal(pass.eligible, undefined);
  assert.deepEqual(pass.skillObservation, { losses: [0, .1], selected: 0 });
  assert.equal((await review([0, .02], { type: "pass" }, claimState, options)).review.scoreLoss, .02);
  const ron = { ...claimState, claimants: [{ playerId: "human", options: [{ kind: "ron", tileIds: {} }] }] };
  options[1].wire.type = "ron";
  const win = await review([0, .02], options[1].action, ron, options);
  assert.equal(win.eligible, undefined);
  assert.deepEqual(win.skillObservation, { losses: [.02, 0], selected: 1 });
  assert.equal((await review([0, .02], { type: "pass" }, ron, options)).review.scoreLoss, .02);
});

test("forced, invalid and unavailable neural reviews cannot manufacture bad decisions", async () => {
  assert.equal(await review([0], { type: "discard", tileId: 1 }, {}, [discard(1)]), null);
  assert.deepEqual(await review([NaN, 0]), { unavailable: true });
  assert.deepEqual(await review([0]), { unavailable: true });
  assert.deepEqual(await review([0, .1], { type: "discard", tileId: 42 }), { unavailable: true });
  let fallbacks = 0;
  const fallback = { aiActionReview() { fallbacks++; return null; } };
  assert.deepEqual(await evaluatePrismCareerDecision(fallback, { available: false }, { type: "discard", tileId: 1 }, "human", state), { unavailable: true });
  assert.deepEqual(await evaluatePrismCareerDecision({ ...fallback, prismRequest: () => null }, { available: true },
    { type: "discard", tileId: 1 }, "human", state), { unavailable: true });
  assert.deepEqual(await evaluatePrismCareerDecision({ ...fallback, prismRequest: () => ({ options: [discard(1), discard(5)] }) },
    { available: true, evaluate: async () => null }, { type: "discard", tileId: 1 }, "human", state), { unavailable: true });
  assert.equal(fallbacks, 0, "unavailable Prism must never produce heuristic action quality");
});

function record(analysis, hand, quality = 100, major = false) {
  analysis.eligible++;
  accumulateReview(analysis, { quality, major, prism: { version: 1, model: PRISM_REVIEW_MODEL, hand } });
}
test("neural evidence caps each hand, shrinks small samples and retains late mistakes", () => {
  const analysis = createCareer().analysis;
  record(analysis, "1:1:0:1");
  assert.ok(summarizeReviews([analysis]).quality < 82);
  for (let i = 0; i < 99; i++) record(analysis, "1:1:0:1");
  const before = summarizeReviews([analysis]);
  assert.equal(before.reviewed, 6);
  record(analysis, "1:1:0:1", 0, true);
  const after = summarizeReviews([analysis]);
  assert.equal(after.reviewed, 6);
  assert.ok(after.quality < before.quality);
  assert.ok(after.majorRate > 0);
});

test("Bayesian quality affects placement; legacy quality and mistake evidence do not", () => {
  const career = createCareer();
  for (let i = 1; i <= 6; i++) for (let j = 0; j < 6; j++) record(career.analysis, `1:${i}:0:1`);
  career.analysis.skill = { version: PRISM_SKILL_VERSION, observations: [{ losses: [0, .005], selected: 0 }],
    estimate: { mean: 95, decisions: 1, converged: true, configKey: prismSkillConfigKey() } };
  assert.equal(placementTier([{ points: 90, analysis: career.analysis }]), "C2");
  assert.equal(summarizeReviews([career.analysis]).reviewed, 36);
  assertRestored(career);
  career.analysis.eligible++;
  accumulateReview(career.analysis, { quality: 20, major: true, evidence: { hand: "2:1:0:1",
    dimensions: { defense: { confidence: 2, loss: 80, major: true, reason: "fixture" } } } });
  assert.equal(career.analysis.evidence.legacy.reviewed, 0);
  assert.equal(summarizeReviews([career.analysis]).reviewed, 37);
  assertRestored(career);
  assert.equal(placementTier([{ points: 90, analysis: career.analysis }]), "C2");
  assert.equal(placementTier([{ points: 120, analysis: career.analysis }]), "C2");
  const invalid = structuredClone(career);
  invalid.analysis.prism.hands["1:1:0:1"].reviewed = 500;
  assert.throws(() => parseCareer(JSON.stringify(invalid)));
});

test("a public pre-action snapshot recreates the same legal Prism request without hidden hands or future tiles", async (t) => {
  const source = await readFile("src/game/rules/game.lua", "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(source));
  const game = await createLocalLuaGame({ sourceUrl: "https://test/game.lua", playerId: "human",
    players: ["human", "a", "b", "c"].map((id) => ({ id })), randomSeed: "0000000000000000000000000000002a",
    settings: { initialDealerSeat: 1, canonicalMatchSeats: true } });
  t.after(() => game.close());
  const before = structuredClone(game.checkpoint());
  const snapshot = game.careerReviewSnapshot("human");
  const request = game.prismRequest(snapshot, "human");
  assert.deepEqual(request, game.prismRequest(before.state, "human"));
  assert.deepEqual(Object.keys(snapshot.hands), ["human"]);
  for (const event of Object.values(snapshot.prismHistory)) {
    if (event.type === "start_kyoku") Object.values(event.tehais).slice(1).forEach((hand) => assert.ok(hand.every((tile) => tile === "?")));
    if (event.type === "tsumo" && event.actor !== 0) assert.equal(event.pai, "?");
  }
  const selected = request.options[0].action;
  assert.equal(game.action(selected, "human").accepted, true);
  const after = structuredClone(game.checkpoint());
  const evaluated = await evaluatePrismCareerDecision(game, { available: true, evaluate: async () => ({ scores: request.options.map(() => 0) }) }, selected, "human", snapshot);
  assert.equal(actionQuality(evaluated), 100);
  assert.deepEqual(game.checkpoint(), after);
});

test("model review reconstructs independent contexts and never accepts its own recommended move", async () => {
  const fixtures = JSON.parse(gunzipSync(await readFile("tests/fixtures/prism-v760/reference.json.gz")));
  const fixture = fixtures[0];
  const commands = [];
  const policy = createPrismPolicy({ gpu: {}, onUnavailable: assert.fail,
    loadRuntime: async () => ({ createPrismGpuNetwork: async () => ({ run: async () => fixture.raw.SCORES.data, close() {} }) }),
    loadEncoder: async () => ({ initialize() {}, encode(command) { commands.push(JSON.parse(command)); return JSON.stringify(fixture.raw); },
      accept: () => assert.fail("review must not accept the recommended action") }),
    fetchResource: async (url) => url.endsWith("weights.json") ? new Response("{}") : new Response(new Uint8Array(16)),
  });
  try {
    const request = { actorId: "human", seat: fixture.wire.seat, events: fixture.wire.events,
      options: fixture.wire.actions.map((wire) => ({ wire })), furiten: true };
    const first = await policy.evaluate(request);
    const second = await policy.evaluate(request);
    assert.deepEqual(first.scores, fixture.raw.SCORES.data);
    assert.deepEqual(second, first);
    assert.equal(commands[0].furiten, true);
    assert.notEqual(commands[0].key, commands[2].key);
    assert.equal(commands.filter((command) => command.close).length, 2);
    assert.deepEqual(commands[0].events, request.events);
  } finally { policy.close(); }
});

test("independent encoder reviews restore only the observer's private furiten", async () => {
  encoder.initialize(new Int8Array(gunzipSync(await readFile("public/ai/prism-v760/hand-shape-v4.bin.gz"))));
  const [{ wire }] = JSON.parse(gunzipSync(await readFile("tests/fixtures/prism-v760/reference.json.gz")));
  const normal = JSON.parse(encoder.encode(JSON.stringify({ ...wire, key: "review-normal" })));
  const furiten = JSON.parse(encoder.encode(JSON.stringify({ ...wire, key: "review-furiten", furiten: true })));
  assert.notDeepEqual(furiten, normal);
  encoder.encode(JSON.stringify({ key: "review-normal", close: true }));
  encoder.encode(JSON.stringify({ key: "review-furiten", close: true }));
});
