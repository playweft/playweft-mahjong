import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { createMahjongReplayController } from "../src/app/replay-controller.js";
import { createLocalLuaGame } from "../src/runtime/local-lua-game.js";
import { replayRecommendationScore, replayDiscardScores, replayAnalysisRequest } from "../src/game/replay/ai-analysis.js";
import { decisionQuality, decisionRecommendationScore } from "../src/game/career/decision-quality.js";

test("action quality is linear from 100 to 60, then decays smoothly toward zero", () => {
  assert.equal(decisionQuality(0), 100);
  assert.equal(decisionQuality(.001), 92);
  assert.equal(decisionQuality(.0025), 80);
  assert.equal(decisionQuality(.005), 60);
  assert.ok(decisionQuality(.005 - 1e-9) > 60);
  assert.ok(decisionQuality(.005 + 1e-9) < 60);
  assert.ok(decisionQuality(5 / 3) < .01);
  for (let i = 1; i <= 10000; i++) {
    assert.ok(decisionQuality(i / 6000) <= decisionQuality((i - 1) / 6000));
  }
});

test("replay uses the shared quality mapping, reserving 100 for exact zero loss", () => {
  assert.equal(replayRecommendationScore, decisionRecommendationScore);
  for (const score of [decisionRecommendationScore, replayRecommendationScore]) {
    assert.equal(score(0), 100);
    assert.equal(score(Number.EPSILON), 99);
    assert.equal(score(.00001), 99);
    assert.equal(score(.001), 92);
    assert.equal(score(.002), 84);
    assert.equal(score(.005), 60);
    assert.equal(score(.006), 52);
    assert.equal(score(.01), 28);
    assert.equal(score(5 / 3), 0);
    assert.equal(score(100), 0);
    const losses = [0, .00001, .001, .002, .005, .006, .01, .1, .5, 1, 5 / 3, 2];
    assert.ok(losses.every((loss, i) => i === 0 || score(loss) <= score(losses[i - 1])));
  }
  for (const score of [decisionQuality, decisionRecommendationScore, replayRecommendationScore]) {
    for (const loss of [-.001, NaN, Infinity, -Infinity]) assert.throws(() => score(loss), RangeError);
  }
});

test("discard analysis shares equivalent copies but separates red tiles and tsumogiri", () => {
  const discard = (tileId, tsumogiri = false) => ({ action: { type: "discard", tileId }, wire: { type: "discard", tsumogiri } });
  const observation = { drawnTile: 4, tiles: [1, 2, 5, 4, 17, 18, 9], request: { options: [
    discard(1), discard(5), discard(4, true), discard(17), discard(18),
    { action: { type: "riichi", tileId: 5 }, wire: { type: "riichi" } },
  ] } };
  const scores = [0, -.01, -.00001, -.02, -.04, 100];
  assert.deepEqual(replayDiscardScores(observation, scores), [
    { tileId: 1, score: 100 }, { tileId: 2, score: 100 }, { tileId: 5, score: 28 },
    { tileId: 4, score: 99 }, { tileId: 17, score: 9 }, { tileId: 18, score: 2 }, { tileId: 9, score: null },
  ]);
  assert.deepEqual(replayDiscardScores(observation, scores.map((value) => value + 2)), replayDiscardScores(observation, scores));
  assert.throws(() => replayDiscardScores(observation, [NaN]), /Invalid/);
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
    getGame: () => ({ replayAnalysisRequest: async () => ({ position: current.position }),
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
