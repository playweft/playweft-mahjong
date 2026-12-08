import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { createMahjongReplayController } from "../src/app/replay-controller.js";
import { createLocalLuaGame } from "../src/runtime/local-lua-game.js";
import { replayDiscardScores, replayAnalysisScores, replayAnalysisRequest } from "../src/game/replay/ai-analysis.js";
import { decisionRecommendationScores } from "../src/game/career/decision-quality.js";
import { tileCode } from "../src/game/replay/replay-utils.js";
import { buildMahjongPaipuTimeline } from "../src/game/replay/paipu-playback.js";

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
  ].map((entry) => ({ ...entry, kanScore: null, kanTone: null })));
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

test("self-kan labels use the rightmost matching tile, including a matching draw, and share choice colors", () => {
  const observation = { drawnTile: 9, tiles: [1, 4, 2, 3, 9], selectedAction: { type: "kan", kind: "ankan", tileType: 1 }, request: { options: [
    { action: { type: "discard", tileId: 1 }, wire: { tsumogiri: false } },
    { action: { type: "discard", tileId: 9 }, wire: { tsumogiri: true } },
    { action: { type: "kan", kind: "ankan", tileType: 1 }, wire: { type: "ankan" } },
  ] } };
  const result = replayDiscardScores(observation, [0, -.005, .005]);
  assert.deepEqual(result.filter(({ kanScore }) => kanScore !== null).map(({ tileId, kanScore, kanTone }) => ({ tileId, kanScore, kanTone })),
    [{ tileId: 3, kanScore: 100, kanTone: "matched" }], "rack order, rather than tile ID, defines the rightmost copy");
  const expected = decisionRecommendationScores([.005, .01, 0]);
  assert.equal(result[0].score, expected[0], "kan and discard keep the same normalization");
  const withDraw = replayDiscardScores({ ...observation, drawnTile: 1, tiles: [4, 2, 3, 9, 1], request: {
    options: observation.request.options.map((option) => option.action.type === "discard"
      ? { ...option, wire: { tsumogiri: option.action.tileId === 1 } } : option),
  } }, [0, .005, -.005]);
  assert.equal(withDraw.find(({ kanScore }) => kanScore !== null).tileId, 1);
  assert.equal(withDraw.at(-1).kanTone, "chosen");
  assert.equal(withDraw.find(({ tileId }) => tileId === 9).scoreTone, "best");
});

test("added kan labels its remaining hand tile and multiple kan options each receive one label", () => {
  const observation = { drawnTile: 17, tiles: [1, 2, 3, 4, 21, 17], selectedAction: { type: "kan", kind: "kakan", tileType: 5 }, request: { options: [
    { action: { type: "discard", tileId: 17 }, wire: { tsumogiri: true } },
    { action: { type: "kan", kind: "ankan", tileType: 1 }, wire: { type: "ankan" } },
    { action: { type: "kan", kind: "kakan", tileType: 5 }, wire: { type: "kakan" } },
  ] } };
  const result = replayDiscardScores(observation, [-.01, -.005, 0]);
  assert.deepEqual(result.filter(({ kanScore }) => kanScore !== null).map(({ tileId }) => tileId), [4, 17]);
  assert.equal(result.at(-1).kanScore, 100);
  assert.equal(result.at(-1).kanTone, "matched");
  assert.equal(result.find(({ tileId }) => tileId === 4).score, null, "a legal kan does not invent a legal hand discard");
});

test("a real legal menu can show kan, riichi and dama scores on the same tile", async (t) => {
  const source = await readFile("src/game/rules/game.lua", "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(source));
  const game = await createLocalLuaGame({ sourceUrl: "https://test/game.lua", playerId: "p0",
    players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })), randomSeed: "0000000000000000000000003fd62b01",
    settings: { initialDealerSeat: 1, canonicalMatchSeats: true } });
  t.after(() => game.close());
  const checkpoint = game.checkpoint();
  // 1111m 234m 234p 77s 89s: discarding 1m reaches tenpai, and ankan is legal.
  checkpoint.state.hands.p0 = [1, 2, 3, 4, 5, 9, 13, 41, 45, 49, 97, 98, 101];
  checkpoint.state.drawnTile = 105;
  checkpoint.state.turnIndex = 1;
  game.restoreCheckpoint(checkpoint, "p0");
  const observation = replayAnalysisRequest(game, "p0", { type: "ankan", tile: "1m" });
  const options = Object.values(observation.request.options);
  assert.ok(options.some(({ action }) => action.type === "riichi" && action.tileId === 1));
  const values = options.map(({ action }) => action.type === "kan" ? 0 : action.type === "riichi" ? -.002 : -.01);
  const result = replayDiscardScores(observation, values);
  const tile = result.find(({ tileId }) => tileId === 4);
  assert.equal(tile.kanScore, 100);
  assert.equal(tile.kanTone, "matched");
  assert.ok(tile.riichiScore > tile.score && tile.riichiScore < 100);
  assert.equal(result.filter(({ kanScore }) => kanScore !== null).length, 1);
});

test("tsumo and abort share the tile-score baseline and preserve recorded-choice colors", () => {
  const observation = { drawnTile: 1, tiles: [1], selectedAction: { type: "abort_nine" }, request: { options: [
    { action: { type: "abort_nine" }, wire: { type: "abort_nine" } },
    { action: { type: "discard", tileId: 1 }, wire: { tsumogiri: true } },
    { action: { type: "tsumo" }, wire: { type: "tsumo" } },
  ] } };
  const result = replayAnalysisScores(observation, [-.01, -.005, 0]);
  const expected = decisionRecommendationScores([.01, .005, 0]);
  assert.deepEqual(result.actions.map(({ label, score, tone }) => ({ label, score, tone })), [
    { label: "tsumo", score: 100, tone: "best" },
    { label: "abort", score: expected[0], tone: "chosen" },
  ]);
  assert.equal(result.tiles[0].score, expected[1]);
});

test("ron, red pon variants and pass keep a fixed order and equivalent recorded copies share a color", () => {
  const observation = { phase: "claiming", tiles: [17, 18, 19], drawnTile: 0, claimOptions: [
    { kind: "ron", tileIds: [] }, { kind: "pon", tileIds: [17, 18] },
    { kind: "pon", tileIds: [18, 19] }, { kind: "pon", tileIds: [17, 19] },
  ], selectedAction: { type: "claim", option: 4 }, request: { actorId: "p1", options: [
    { action: { type: "pass" }, wire: { type: "pass" } },
    { action: { type: "claim", option: 3 }, wire: { type: "pon" } },
    { action: { type: "claim", option: 1 }, wire: { type: "ron" } },
    { action: { type: "claim", option: 2 }, wire: { type: "pon" } },
  ] } };
  const result = replayAnalysisScores(observation, [-.01, -.002, 0, -.005]);
  assert.deepEqual(result.actions.map(({ label }) => label), ["ron", "pon 05m", "pon 55m", "pass"]);
  assert.equal(result.actions[0].tone, "best");
  assert.equal(result.actions[1].tone, "chosen");
  const pass = replayAnalysisScores({ ...observation, selectedAction: { type: "pass" } }, [0, -.002, -.005, -.01]);
  assert.equal(pass.actions.at(-1).tone, "matched");
  assert.equal(pass.actions.at(-1).score, 100);
});

test("real claim menus display ordered red-aware notation without exporting other players' options", async (t) => {
  const source = await readFile("src/game/rules/game.lua", "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(source));
  const game = await createLocalLuaGame({ sourceUrl: "https://test/game.lua", playerId: "p1",
    players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })), randomSeed: "0000000000000000000000003fd62b01",
    settings: { initialDealerSeat: 1, canonicalMatchSeats: true } });
  t.after(() => game.close());
  const checkpoint = game.checkpoint();
  checkpoint.state.hands.p1 = [5, 9, 14, 15, 16, 17, 18, 21, 41, 45, 49, 97, 98];
  checkpoint.state.drawnTile = 13;
  checkpoint.state.turnIndex = 1;
  game.restoreCheckpoint(checkpoint, "p1");
  assert.equal(game.action({ type: "discard", tileId: 13 }, "p0").accepted, true);
  const before = game.checkpoint();
  const observation = replayAnalysisRequest(game, "p1", { type: "chi", tiles: ["3m", "0m"] });
  assert.equal(observation.phase, "claiming");
  assert.equal(observation.drawnTile, 0);
  assert.deepEqual(observation.tiles, checkpoint.state.hands.p1);
  const ownClaimant = Object.values(before.state.claimants).find(({ playerId }) => playerId === "p1");
  assert.equal(observation.claimOptions.length, Object.values(ownClaimant.options).length);
  assert.deepEqual(Object.keys(observation.claimOptions[0]).sort(), ["kind", "tileIds"]);
  const options = Object.values(observation.request.options);
  const result = replayAnalysisScores(observation, options.map(({ action }) =>
    action.type === "pass" ? -.01 : action.option === observation.selectedAction.option ? 0 : -.005));
  assert.deepEqual(result.tiles, []);
  assert.deepEqual(result.actions.map(({ label }) => label), ["kan", "pon", "23m", "30m", "35m", "06m", "56m", "pass"]);
  assert.equal(result.actions.find(({ label }) => label === "30m").tone, "matched");
  assert.equal(result.actions.find(({ label }) => label === "30m").score, 100);
  assert.deepEqual(game.checkpoint(), before);
  before.state.claimResponses = [{ claimant: Object.values(before.state.claimants).indexOf(ownClaimant) + 1, option: 0 }];
  game.restoreCheckpoint(before, "p1");
  assert.equal(replayAnalysisRequest(game, "p1"), null, "submitted responses are no longer actionable");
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

function fixture(t, { accepted = true, loadReplayHand = async () => ({ projection: { state: { phase: "playing" } } }),
  applyAction, prepareResources, gameOverride, applyPresentations } = {}) {
  const window = new Window();
  const unmount = mountUi(window.document);
  const query = (selector) => window.document.querySelector(selector);
  let current = { record: { viewerPlayerId: "p1", players: [{ id: "p1" }], hands: [{}] }, position: 0, speed: 1,
    playing: false, playbackRunId: 0, analysisEnabled: false, showOpponentHands: false, renderedOpponentHands: false,
    timeline: { hands: [{ round: { wind: 1, number: 1 } }], handStarts: [0], steps: [0, 1, 2].map(() => ({
      kind: "action", handIndex: 0, command: { seat: 1, action: { type: "pass" } },
    })) } };
  const evaluations = [], badges = [], errors = [], actions = [], refreshes = [], views = [], loads = [];
  let closed = 0, prepares = 0;
  const replayElements = Object.fromEntries(Object.entries({ controls: "#paipu-playback-controls",
    previousHand: "#paipu-replay-previous-hand", nextHand: "#paipu-replay-next-hand", status: "#paipu-replay-status",
    speed: "#paipu-replay-speed", stepBack: "#paipu-replay-step-back", toggle: "#paipu-replay-toggle",
    previousDraw: "#paipu-replay-previous-draw", nextDraw: "#paipu-replay-next-draw",
    stepForward: "#paipu-replay-step-forward", progress: "#paipu-replay-progress", stepStatus: "#paipu-replay-step-status",
    handVisibility: "#replay-hand-visibility-button", analysis: "#replay-ai-analysis-button",
  }).map(([key, selector]) => [key, query(selector)]));
  const controller = createMahjongReplayController({ window: { navigator: { gpu: {} } },
    elements: { result: query("#result-panel"), loading: {}, app: {} }, replayElements,
    getReplayState: () => current, setReplayState: (value) => { current = value; },
    getGame: () => gameOverride ?? ({
      loadReplayHand: (...args) => { loads.push(args); return loadReplayHand(...args); },
      replayAnalysisRequest: async (actorId, recordedAction) => ({ position: current.position, actorId, recordedAction }),
      action: async (...args) => {
        actions.push(args);
        return applyAction ? applyAction(...args) : { result: { accepted: true }, projection: { state: { phase: "playing" }, marker: actions.length } };
      },
      view: async (_, options) => {
        views.push(options);
        return { state: { phase: "playing" }, revealed: options?.revealAllHands === true };
      },
    }),
    tableController: { getState: () => ({ phase: "playing" }), refresh: async (projection) => { refreshes.push(projection); }, reset() {}, syncMatchMusic() {} },
    presentation: { resultVisible: false, suspend() {} }, showMessage: (error) => errors.push(error),
    applyPlayerPresentations: applyPresentations,
    prepareAiResources: async () => { prepares++; return prepareResources ? prepareResources() : accepted; },
    createAnalyzer: () => ({ evaluate: (observation) => new Promise((resolve) => evaluations.push({ observation, resolve })), close: () => { closed++; } }),
    setAnalysisScores: (scores) => badges.push(scores),
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  t.after(async () => { unmount(); await window.happyDOM.close(); });
  return { controller, evaluations, badges, errors, tick, current, progress: replayElements.progress,
    replayElements, actions, refreshes, views, loads,
    get prepares() { return prepares; }, get closed() { return closed; } };
}

test("a delayed replay seek keeps the requested thumb position until its state is ready", async (t) => {
  let complete;
  const pending = new Promise((resolve) => { complete = resolve; });
  const f = fixture(t, { loadReplayHand: () => pending });
  f.controller.renderControls();
  f.current.playing = true;
  f.progress.value = "2";
  const seek = f.controller.seek(2);
  assert.equal(f.progress.value, "2", "pausing for the seek must not repaint the old position");
  assert.equal(f.current.position, 0, "the authoritative position stays unchanged while loading");
  assert.equal(f.current.playing, false);
  assert.equal(f.current.seekTarget, 2);
  f.controller.renderControls();
  assert.equal(f.progress.value, "2", "intermediate refreshes retain the user's target");
  assert.equal(f.progress.getAttribute("aria-valuetext"), "2 / 3");
  complete({ projection: { state: { phase: "playing" } } });
  await seek;
  assert.equal(f.current.position, 2);
  assert.equal(f.progress.value, "2");
  assert.equal(f.current.seekTarget, undefined);
  assert.deepEqual(f.errors, []);
});

test("a failed replay seek clears its target and restores the committed thumb position", async (t) => {
  t.mock.method(console, "error", () => {});
  let fail;
  const pending = new Promise((_, reject) => { fail = reject; });
  const f = fixture(t, { loadReplayHand: () => pending });
  f.controller.renderControls();
  f.progress.value = "2";
  const seek = f.controller.seek(2);
  assert.equal(f.progress.value, "2");
  fail(new Error("Replay load failed"));
  await seek;
  assert.equal(f.current.position, 0);
  assert.equal(f.progress.value, "0");
  assert.equal(f.current.seekTarget, undefined);
  f.controller.renderControls();
  assert.equal(f.progress.value, "0", "a stale target must not survive an unsuccessful seek");
  assert.deepEqual(f.errors, ["无法跳转到该位置"]);
});

test("a newer seek supersedes a pending one without rendering its obsolete target", async (t) => {
  let complete;
  const f = fixture(t, { loadReplayHand: () => new Promise((resolve) => { complete = resolve; }) });
  const first = f.controller.seek(2);
  await f.tick();
  const latest = f.controller.seek(1);
  assert.equal(f.progress.value, "1");
  assert.equal(f.replayElements.handVisibility.getAttribute("aria-disabled"), "false");
  assert.equal(f.replayElements.analysis.getAttribute("aria-disabled"), "false");
  assert.equal(f.replayElements.speed.getAttribute("aria-disabled"), "false");
  assert.equal(f.progress.getAttribute("aria-disabled"), "false");
  complete({ projection: { state: { phase: "playing" }, marker: 0 } });
  assert.equal(await first, false);
  await latest;
  assert.equal(f.current.position, 1);
  assert.equal(f.progress.value, "1");
  assert.deepEqual(f.refreshes.map((p) => p.marker), [1]);
  assert.equal(f.loads.length, 1, "the new seek reuses the completed load");
});

test("rapid next/previous requests are based on the latest target and skip intermediate frames", async (t) => {
  let complete;
  const f = fixture(t, { loadReplayHand: () => new Promise((resolve) => { complete = resolve; }) });
  const first = f.controller.seek(1);
  await f.tick();
  const second = f.controller.advance();
  const third = f.controller.advance();
  assert.equal(f.progress.value, "3");
  const back = f.controller.stepBack();
  assert.equal(f.progress.value, "2");
  complete({ projection: { state: { phase: "playing" }, marker: 0 } });
  await Promise.all([first, second, third, back]);
  assert.equal(f.current.position, 2);
  assert.equal(f.actions.length, 2);
  assert.equal(f.loads.length, 1);
  assert.deepEqual(f.refreshes.map((p) => p.marker), [2]);
});

test("a superseded in-flight action finishes safely and the new target resumes after it", async (t) => {
  let complete;
  let calls = 0;
  const f = fixture(t, { applyAction: () => {
    calls++;
    if (calls === 1) return new Promise((resolve) => { complete = resolve; });
    return { result: { accepted: true }, projection: { state: { phase: "playing" }, marker: calls } };
  } });
  const first = f.controller.seek(2);
  await f.tick();
  const latest = f.controller.seek(3);
  complete({ result: { accepted: true }, projection: { state: { phase: "playing" }, marker: 1 } });
  await Promise.all([first, latest]);
  assert.equal(calls, 3, "the completed first action is never repeated");
  assert.equal(f.current.position, 3);
  assert.deepEqual(f.refreshes.map((p) => p.marker), [3]);
});

test("hand visibility updates immediately during a seek and reads only the final engine state", async (t) => {
  let complete;
  const f = fixture(t, { loadReplayHand: () => new Promise((resolve) => { complete = resolve; }) });
  const seek = f.controller.seek(2);
  await f.tick();
  const first = f.controller.toggleOpponentHands();
  assert.equal(f.current.showOpponentHands, true);
  assert.equal(f.replayElements.handVisibility.getAttribute("aria-pressed"), "true");
  const second = f.controller.toggleOpponentHands();
  const third = f.controller.toggleOpponentHands();
  assert.equal(f.current.showOpponentHands, true);
  assert.equal(f.views.length, 0, "the rebuilding engine is not queried for display");
  complete({ projection: { state: { phase: "playing" } } });
  await Promise.all([seek, first, second, third]);
  assert.equal(f.current.position, 2);
  assert.equal(f.refreshes.at(-1).revealed, true);
  assert.equal(f.views.length, 1, "the final projection already uses the latest preference");
  assert.equal(f.replayElements.handVisibility.getAttribute("aria-disabled"), "false");
});

test("analysis preparation does not block replay navigation", async (t) => {
  let complete;
  const f = fixture(t, { prepareResources: () => new Promise((resolve) => { complete = resolve; }) });
  const preparation = f.controller.toggleAnalysis();
  assert.equal(f.replayElements.analysis.getAttribute("aria-busy"), "true");
  await f.controller.advance();
  assert.equal(f.current.position, 1);
  assert.equal(f.replayElements.stepBack.disabled, false);
  assert.equal(f.replayElements.handVisibility.getAttribute("aria-disabled"), "false");
  complete(true);
  await preparation;
  await f.tick();
  assert.equal(f.current.analysisEnabled, true);
  assert.equal(f.evaluations[0].observation.position, 1);
});

test("an obsolete navigation failure cannot cancel or report an error for a newer target", async (t) => {
  t.mock.method(console, "error", () => {});
  let fail;
  let loads = 0;
  const f = fixture(t, { loadReplayHand: () => ++loads === 1
    ? new Promise((_, reject) => { fail = reject; })
    : Promise.resolve({ projection: { state: { phase: "playing" } } }) });
  const first = f.controller.seek(2);
  await f.tick();
  const latest = f.controller.seek(1);
  fail(new Error("Obsolete load failed"));
  await Promise.all([first, latest]);
  assert.equal(f.current.position, 1);
  assert.deepEqual(f.errors, []);
});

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

test("claim analysis finds the viewer's response after another seat without crossing into a later turn", async (t) => {
  const f = fixture(t);
  f.current.record.players = [{ id: "p0" }, { id: "p1" }, { id: "p2" }];
  f.current.timeline.steps = [
    { kind: "action", command: { seat: 3, action: { type: "pass" } } },
    { kind: "action", command: { seat: 2, action: { type: "chi", tiles: ["2s", "4s"] } } },
    { kind: "action", command: { seat: 2, action: { type: "discard", tile: "9p" } } },
  ];
  await f.controller.toggleAnalysis(); await f.tick();
  assert.deepEqual(f.evaluations[0].observation.recordedAction, { type: "chi", tiles: ["2s", "4s"] });
  f.evaluations[0].resolve({ tiles: [], actions: [{ label: "24s", score: 100, tone: "matched" }] });
  await f.tick();
  assert.equal(f.badges.at(-1).actions[0].label, "24s");
  await f.controller.toggleAnalysis();
  f.current.timeline.steps[0].command.action = { type: "discard", tile: "5m" };
  await f.controller.toggleAnalysis(); await f.tick();
  assert.equal(f.evaluations[1].observation.recordedAction, undefined);
});

test("play can be started and paused while a navigation target is still loading", async (t) => {
  let complete;
  const f = fixture(t, { loadReplayHand: () => new Promise((resolve) => { complete = resolve; }) });
  const seek = f.controller.seek(2);
  await f.tick();
  const playback = f.controller.toggle();
  assert.equal(f.current.playing, true);
  await f.controller.toggle();
  assert.equal(f.current.playing, false);
  complete({ projection: { state: { phase: "playing" } } });
  await Promise.all([seek, playback]);
  assert.equal(f.current.position, 2);
  assert.equal(f.actions.length, 2, "pausing cancels the queued playback intent");
});

test("automatic playback still advances in order after removing global UI blocking", async (t) => {
  const f = fixture(t);
  f.current.speed = 4;
  await f.controller.toggle();
  assert.equal(f.current.position, 3);
  assert.equal(f.current.playing, false);
  assert.deepEqual(f.refreshes.map((p) => p.marker), [1, 2, 3]);
  assert.deepEqual(f.errors, []);
});

test("cancelled analysis preparation cannot enable analysis after its late completion", async (t) => {
  let complete;
  const f = fixture(t, { prepareResources: () => new Promise((resolve) => { complete = resolve; }) });
  const preparation = f.controller.toggleAnalysis();
  await f.controller.toggleAnalysis();
  assert.equal(f.replayElements.analysis.getAttribute("aria-busy"), "false");
  complete(true);
  await preparation;
  assert.equal(f.current.analysisEnabled, false);
  assert.equal(f.evaluations.length, 0);
});

test("real-engine forward reuse and backward reload preserve the semantic paipu sequence", async (t) => {
  const source = await readFile("src/game/rules/game.lua", "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(source));
  const players = [1, 2, 3, 4].map((i) => ({ id: `p${i}` }));
  const options = { sourceUrl: "https://test/game.lua", playerId: "p1", players,
    randomSeed: "0000000000000000000000003fd62b01",
    settings: { initialDealerSeat: 1, canonicalMatchSeats: true } };
  const original = await createLocalLuaGame(options);
  t.after(() => original.close());
  // Durable paipu assigns fresh physical copies on load. Compare tile faces,
  // preserving red tiles, draw/hand choices and meld/discard semantics.
  const array = (value) => Array.isArray(value) ? value : Object.values(value ?? {});
  const gameplay = (state) => ({
    phase: state.phase, turnIndex: state.turnIndex, drawnTile: state.drawnTile > 0 ? tileCode(state.drawnTile) : 0,
    scores: state.scores,
    hands: Object.fromEntries(players.map(({ id }) => [id, array(state.hands[id]).map(tileCode).sort()])),
    discards: Object.fromEntries(players.map(({ id }) => [id, array(state.discards[id]).map((d) => ({ ...d, tile: tileCode(d.tile) }))])),
    melds: Object.fromEntries(players.map(({ id }) => [id, array(state.melds[id]).map((m) => ({ ...m,
      tiles: array(m.tiles).map(tileCode).sort(), ...(m.calledTile ? { calledTile: tileCode(m.calledTile) } : {}) }))])),
  });
  const expected = new Map([[0, gameplay(original.checkpoint().state)]]);
  const actualDraws = Array.from({ length: 4 }, () => new Set());
  const remember = () => {
    const commands = original.exportPaipu().hands[0].commands;
    const position = Array.isArray(commands) ? commands.length : Object.keys(commands).length;
    const state = original.checkpoint().state;
    expected.set(position, gameplay(state));
    if (state.phase === "playing" && state.drawnTile > 0) actualDraws[state.turnIndex - 1].add(position);
  };
  remember();
  for (let i = 0; i < 14; i++) {
    const state = original.checkpoint().state;
    if (state.phase === "hand_ended") break;
    if (state.phase === "claiming") {
      const plan = original.aiClaimDecisions("nobody");
      let version = plan.version;
      for (const choice of Object.values(plan.decisions).sort((a, b) => b.priority - a.priority || a.distance - b.distance)) {
        const result = original.claimResponse(choice.action, choice.actorId, version);
        version = result.version;
        if (result.accepted) remember();
      }
    } else {
      const choice = original.aiDecision("nobody");
      assert.equal(original.action(choice.action, choice.actorId).accepted, true);
      remember();
    }
  }
  const record = original.exportPaipu();
  assert.ok(record.hands[0].commands.length >= 10);
  record.viewerPlayerId = "p1";
  const replay = await createLocalLuaGame(options);
  t.after(() => replay.close());
  const game = {
    checkpoint: () => replay.checkpoint(),
    loadReplayHand: async (hand, viewer) => ({ projection: replay.loadReplayHand(hand, viewer) }),
    action: async (action, actor) => ({ result: replay.action(action, actor), projection: replay.view("p1") }),
    view: async (viewer, options) => replay.view(viewer, options),
  };
  const f = fixture(t, { gameOverride: game });
  f.current.record = record;
  f.current.timeline = buildMahjongPaipuTimeline(record);
  assert.deepEqual(f.current.timeline.drawPositionsBySeat,
    actualDraws.map((positions) => [...positions].sort((a, b) => a - b)), "draw indexes agree with real rule snapshots for every seat");
  for (const target of [6, 2, 9, 0]) {
    await f.controller.seek(target);
    assert.equal(f.current.position, target);
    assert.deepEqual(gameplay(replay.checkpoint().state), expected.get(target));
  }
  const obsolete = f.controller.seek(3);
  const latest = f.controller.seek(8);
  await Promise.all([obsolete, latest]);
  assert.equal(f.current.position, 8);
  assert.deepEqual(gameplay(replay.checkpoint().state), expected.get(8));
  assert.deepEqual(f.errors, []);
});

test("a newer target also supersedes navigation awaiting presentation completion", async (t) => {
  let complete;
  let calls = 0;
  const f = fixture(t, { applyPresentations: () => ++calls === 1
    ? new Promise((resolve) => { complete = resolve; }) : undefined });
  const first = f.controller.seek(1);
  await f.tick();
  const latest = f.controller.seek(2);
  complete();
  assert.equal(await first, false);
  await latest;
  assert.equal(f.current.position, 2);
  assert.equal(f.progress.value, "2");
  assert.deepEqual(f.refreshes.map((p) => p.marker), [1, 2]);
});

test("draw-jump controls flank the single-step buttons and use concise accessible labels", (t) => {
  const f = fixture(t);
  const toolbar = f.replayElements.previousDraw.parentElement;
  const order = [...toolbar.querySelectorAll('button')].map((button) => button.id);
  assert.equal(order.indexOf('paipu-replay-previous-draw') + 1, order.indexOf('paipu-replay-step-back'));
  assert.equal(order.indexOf('paipu-replay-step-forward') + 1, order.indexOf('paipu-replay-next-draw'));
  assert.equal(f.replayElements.previousDraw.getAttribute('aria-label'), '上次摸牌');
  assert.equal(f.replayElements.nextDraw.getAttribute('aria-label'), '下次摸牌');
  assert.ok(f.replayElements.previousDraw.querySelector('[data-lucide="chevrons-left"]'));
  assert.ok(f.replayElements.nextDraw.querySelector('[data-lucide="chevrons-right"]'));
});

test("rapid draw jumps use the latest target and disable only unavailable draw directions", async (t) => {
  let complete;
  const f = fixture(t, { loadReplayHand: () => new Promise((resolve) => { complete = resolve; }) });
  f.current.timeline.drawPositionsBySeat = [[0, 2, 3], [], [], []];
  f.controller.renderControls();
  assert.equal(f.replayElements.previousDraw.disabled, true);
  assert.equal(f.replayElements.nextDraw.disabled, false);
  const first = f.controller.nextDraw();
  await f.tick();
  assert.equal(f.progress.value, '2', JSON.stringify({target:f.current.seekTarget, position:f.current.position, errors:f.errors, loads:f.loads.length, max:f.progress.max}));
  const second = f.controller.nextDraw();
  assert.equal(f.progress.value, '3');
  assert.equal(f.replayElements.nextDraw.disabled, true);
  const back = f.controller.previousDraw();
  assert.equal(f.progress.value, '2');
  assert.equal(f.replayElements.previousDraw.disabled, false);
  complete({ projection: { state: { phase: 'playing' } } });
  await Promise.all([first, second, back]);
  assert.equal(f.current.position, 2);
  assert.deepEqual(f.refreshes.map((p) => p.marker), [2]);
});
