import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { createMahjongReplayController } from "../src/app/replay-controller.js";
import { createLocalLuaGame } from "../src/runtime/local-lua-game.js";
import { replayDiscardScores, replayAnalysisRequest } from "../src/game/replay/ai-analysis.js";
import { decisionRecommendationScores } from "../src/game/career/decision-quality.js";
import { tileCode } from "../src/game/replay/replay-utils.js";

test("riichi and dama share a baseline, retaining red tiles and tsumogiri distinctions", () => {
  const discard = (tileId, tsumogiri = false) => ({ action: { type: "discard", tileId }, wire: { type: "discard", tsumogiri } });
  const observation = { drawnTile: 4, tiles: [1, 2, 5, 4, 17, 18, 9], request: { options: [
    discard(1), discard(5), discard(4, true), discard(17), discard(18),
    { action: { type: "riichi", tileId: 5 }, wire: { type: "riichi" } },
  ] } };
  const scores = [0, -.01, -.00001, -.02, -.04, .005];
  assert.deepEqual(replayDiscardScores(observation, scores), [
    { tileId: 1, score: 64, riichiScore: null, scoreTone: "other", riichiTone: null },
    { tileId: 2, score: 64, riichiScore: null, scoreTone: "other", riichiTone: null },
    { tileId: 5, score: 32, riichiScore: 100, scoreTone: "other", riichiTone: "best" },
    { tileId: 4, score: 63, riichiScore: null, scoreTone: "other", riichiTone: null },
    { tileId: 17, score: 20, riichiScore: null, scoreTone: "other", riichiTone: null },
    { tileId: 18, score: 11, riichiScore: null, scoreTone: "other", riichiTone: null },
    { tileId: 9, score: null, riichiScore: null, scoreTone: null, riichiTone: null },
  ]);
  assert.deepEqual(replayDiscardScores(observation, scores.map((value) => value + 2)), replayDiscardScores(observation, scores));
  assert.throws(() => replayDiscardScores(observation, [NaN]), /Invalid/);
});

test("recorded riichi and dama selections receive independent matching or error colors", () => {
  const observation = { drawnTile: 0, tiles: [1, 2, 5], request: { options: [
    { action: { type: "discard", tileId: 1 }, wire: { tsumogiri: false } },
    { action: { type: "riichi", tileId: 1 }, wire: { tsumogiri: false } },
    { action: { type: "discard", tileId: 5 }, wire: { tsumogiri: false } },
  ] } };
  const values = [0, .005, -.005];
  const wrong = replayDiscardScores({ ...observation, selectedAction: { type: "discard", tileId: 2 } }, values);
  assert.equal(wrong[0].scoreTone, "chosen");
  assert.equal(wrong[1].scoreTone, "chosen", "equivalent physical copies share the recorded action");
  assert.equal(wrong[0].riichiTone, "best");
  assert.equal(wrong[2].scoreTone, "other");
  const right = replayDiscardScores({ ...observation, selectedAction: { type: "riichi", tileId: 2 } }, values);
  assert.equal(right[0].riichiTone, "matched");
  assert.equal(right[1].riichiTone, "matched");
  assert.equal(right[0].scoreTone, "other", "dama does not inherit riichi's selected color");
  assert.deepEqual(right.map(({ score, riichiScore }) => [score, riichiScore]),
    wrong.map(({ score, riichiScore }) => [score, riichiScore]), "selection colors never change model quality");
});

test("non-discard legal actions also participate in replay normalization", () => {
  const observation = { drawnTile: 0, tiles: [1], selectedAction: { type: "tsumo" }, request: { options: [
    { action: { type: "discard", tileId: 1 }, wire: { tsumogiri: false } },
    { action: { type: "riichi", tileId: 1 }, wire: { tsumogiri: false } },
    { action: { type: "tsumo" }, wire: { type: "tsumo" } },
  ] } };
  const expected = decisionRecommendationScores([.01, .005, 0]);
  const [tile] = replayDiscardScores(observation, [-.01, -.005, 0]);
  assert.equal(tile.score, expected[0]);
  assert.equal(tile.riichiScore, expected[1]);
  assert.ok(tile.riichiScore < 100, "riichi cannot be perfect when a better win is available");
  assert.equal(tile.scoreTone, "other");
  assert.equal(tile.riichiTone, "other");
});

test("duplicated physical copies cannot change the posterior action quality", () => {
  const discard = (tileId) => ({ action: { type: "discard", tileId }, wire: { type: "discard", tsumogiri: false } });
  const base = { drawnTile: 0, tiles: [1, 2, 5], request: { options: [discard(1), discard(5)] } };
  const expected = replayDiscardScores(base, [0, -.005]);
  const duplicate = { ...base, request: { options: [discard(1), discard(5), discard(2)] } };
  assert.deepEqual(replayDiscardScores(duplicate, [0, -.005, 0]), expected);
  assert.deepEqual(replayDiscardScores(duplicate, [0, -.005, -.0001]), expected);
  const riichi = (tileId) => ({ action: { type: "riichi", tileId }, wire: { tsumogiri: false } });
  const withRiichi = { ...base, request: { options: [...base.request.options, riichi(1)] } };
  const duplicateRiichi = { ...base, request: { options: [...withRiichi.request.options, riichi(2)] } };
  assert.deepEqual(replayDiscardScores(duplicateRiichi, [0, -.005, .005, .005]),
    replayDiscardScores(withRiichi, [0, -.005, .005]));
});

test("replay observations stay canonical, hide opponents even in an open-hand view, and never mutate the engine", async (t) => {
  const source = await readFile("src/game/rules/game.lua", "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(source));
  const game = await createLocalLuaGame({ sourceUrl: "https://test/game.lua", playerId: "p1",
    players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })), randomSeed: "0000000000000000000000003fd62b01",
    settings: { initialDealerSeat: 2, canonicalMatchSeats: true } });
  t.after(() => game.close());
  const before = game.checkpoint();
  game.view("p1", { revealAllHands: true });
  const observation = replayAnalysisRequest(game, "p1");
  assert.ok(observation);
  assert.equal(observation.request.seat, 1);
  assert.equal(observation.tiles.length, 14);
  assert.equal("state" in observation, false);
  for (const event of Object.values(observation.request.events)) {
    if (event.type === "start_kyoku") Object.values(event.tehais).forEach((hand, seat) => {
      assert.ok(Object.values(hand).every((tile) => seat === 1 || tile === "?"));
    });
  }
  assert.equal(replayAnalysisRequest(game, "p0"), null);
  const chosen = observation.tiles[0];
  const withSelection = replayAnalysisRequest(game, "p1", { type: "discard", tile: tileCode(chosen), tsumogiri: false });
  assert.deepEqual(withSelection.selectedAction, { type: "discard", tileId: chosen });
  assert.deepEqual(withSelection.request, observation.request, "recorded action is display metadata, not inference input");
  assert.deepEqual(game.checkpoint(), before);
});

function fixture(t, { accepted = true } = {}) {
  const window = new Window();
  const unmount = mountUi(window.document);
  const query = (selector) => window.document.querySelector(selector);
  let current = { record: { viewerPlayerId: "p1", players: [{ id: "p1" }] }, position: 0, speed: 1,
    playing: false, playbackRunId: 0, busy: false, analysisEnabled: false,
    timeline: { hands: [{ round: { wind: 1, number: 1 } }], handStarts: [0], steps: [0, 1, 2].map(() => ({
      kind: "action", handIndex: 0, command: { seat: 1, action: { type: "pass" } },
    })) } };
  const evaluations = [], badges = [], errors = [];
  let closed = 0, prepares = 0;
  const replayElements = Object.fromEntries(Object.entries({ controls: "#paipu-playback-controls",
    previousHand: "#paipu-replay-previous-hand", nextHand: "#paipu-replay-next-hand", status: "#paipu-replay-status",
    speed: "#paipu-replay-speed", stepBack: "#paipu-replay-step-back", toggle: "#paipu-replay-toggle",
    stepForward: "#paipu-replay-step-forward", progress: "#paipu-replay-progress", stepStatus: "#paipu-replay-step-status",
    handVisibility: "#replay-hand-visibility-button", analysis: "#replay-ai-analysis-button",
  }).map(([key, selector]) => [key, query(selector)]));
  const controller = createMahjongReplayController({ window: { navigator: { gpu: {} } },
    elements: { result: query("#result-panel"), loading: {}, app: {} }, replayElements,
    getReplayState: () => current, setReplayState: (value) => { current = value; },
    getGame: () => ({ replayAnalysisRequest: async (actorId, recordedAction) => ({ position: current.position, actorId, recordedAction }),
      action: async () => ({ result: { accepted: true }, projection: { state: { phase: "playing" } } }) }),
    tableController: { getState: () => ({ phase: "playing" }), refresh: async () => {} },
    presentation: { resultVisible: false }, showMessage: (error) => errors.push(error),
    prepareAiResources: async () => { prepares++; return accepted; },
    createAnalyzer: () => ({ evaluate: (observation) => new Promise((resolve) => evaluations.push({ observation, resolve })), close: () => { closed++; } }),
    setDiscardScores: (scores) => badges.push(scores),
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  t.after(async () => { unmount(); await window.happyDOM.close(); });
  return { controller, evaluations, badges, errors, tick, current,
    get prepares() { return prepares; }, get closed() { return closed; } };
}

test("declined download does not start replay analysis", async (t) => {
  const f = fixture(t, { accepted: false });
  await f.controller.toggleAnalysis(); await f.tick();
  assert.equal(f.prepares, 1);
  assert.equal(f.current.analysisEnabled, false);
  assert.equal(f.evaluations.length, 0);
});

test("slow analysis does not block playback and cannot paint a stale turn or reappear after switching off", async (t) => {
  const f = fixture(t);
  await f.controller.toggleAnalysis(); await f.tick();
  assert.equal(f.evaluations.length, 1);
  assert.deepEqual(f.evaluations[0].observation.recordedAction, { type: "pass" });
  await f.controller.advance();
  assert.equal(f.current.position, 1, "playback advances while the GPU request is unresolved");
  f.evaluations[0].resolve([{ tileId: 1, score: 100 }]); await f.tick();
  assert.equal(f.evaluations.length, 2);
  assert.ok(f.badges.every((value) => value === null), "old-position scores were discarded");
  f.evaluations[1].resolve([{ tileId: 5, score: 95 }]); await f.tick();
  assert.deepEqual(f.badges.at(-1), [{ tileId: 5, score: 95 }]);
  await f.controller.advance(); await f.tick();
  await f.controller.toggleAnalysis();
  f.evaluations[2].resolve([{ tileId: 9, score: 100 }]); await f.tick();
  assert.equal(f.badges.at(-1), null);
  assert.equal(f.closed, 1);
  assert.deepEqual(f.errors, []);
});
