import assert from "node:assert/strict";
import test from "node:test";
import { h, render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { Window } from "happy-dom";
import { createUiState, UiStateProvider, useUiModel, commitUi, uiStateFor } from "../src/ui/shared/state.jsx";
import { mountUi } from "./helpers/ui.jsx";
import { createCareerProgressController } from "../src/app/career-progress-controller.js";
import { createMahjongTableAudio } from "../src/app/table-audio-controller.js";
import { RESULT_ACTION_REVEAL_DELAY_MS } from "../src/game/rules/constants.js";
import { MahjongDomView } from "../src/ui/table/dom-view.js";
import { ThreeTableInput } from "../src/render/three-table-input.js";
import { OWN_HAND_DRAG } from "../src/render/three-layout.js";

const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

test("related UI snapshots commit together without intermediate table/hand combinations", async () => {
  const window = new Window(), ui = createUiState(), frames = [];
  function Probe() {
    const [scene] = useUiModel("scene"), [dock] = useUiModel("dock");
    useLayoutEffect(() => { frames.push([scene.heading, dock.selectedTileId]); });
    return h("output", null, `${scene.heading}:${dock.selectedTileId}`);
  }
  render(h(UiStateProvider, { state: ui }, h(Probe)), window.document.body);
  frames.length = 0;
  commitUi(() => { ui.scene.patch({ heading: "新回合" }); ui.dock.patch({ selectedTileId: 7 }); });
  assert.deepEqual(frames, [["新回合", 7]]);
  assert.equal(window.document.body.textContent, "新回合:7");
  render(null, window.document.body);
  await window.happyDOM.close();
});

test("separate app documents have independent UI state and ordinary updates retain canvas/focus", async () => {
  const a = new Window(), b = new Window();
  const releaseA = mountUi(a.document), releaseB = mountUi(b.document);
  const canvasHost = a.document.querySelector("#mahjong-stage");
  const button = a.document.querySelector("#settings-button");
  button.focus();
  uiStateFor(a.document).lobby.commit({ page: "career" });
  uiStateFor(a.document).scene.commit({ heading: "更新" });
  assert.equal(a.document.querySelector('[data-lobby-page="career"]').hidden, false);
  assert.equal(b.document.querySelector('[data-lobby-page="career"]').hidden, true);
  assert.equal(a.document.querySelector("#mahjong-stage"), canvasHost);
  assert.equal(a.document.activeElement, button);
  releaseA(); releaseB(); await a.happyDOM.close(); await b.happyDOM.close();
});

test("posterior work is deduplicated/serialized and teardown prevents late UI refresh without losing results", async () => {
  const first = deferred(), recorded = [], estimated = [], refreshed = [];
  const store = { activeSlot: 1, recordSkillEstimate: (...args) => recorded.push(args), read: () => ({}) };
  const progress = createCareerProgressController({ careerStore: store, storage: { async flush() {} },
    estimate(observations) { estimated.push(observations); return estimated.length === 1 ? first.promise : Promise.resolve("second"); },
    refreshResult: () => refreshed.push("result"), refreshLobby: () => refreshed.push("lobby"),
  });
  const skill = { observations: [{ losses: [0, .01], selected: 0 }] };
  const a = progress.prepareContentScore(1, "a", skill);
  assert.equal(progress.prepareContentScore(1, "a", skill), a);
  const b = progress.prepareContentScore(1, "b", skill);
  await Promise.resolve(); assert.equal(estimated.length, 1);
  progress.destroy(); first.resolve("first"); await Promise.all([a, b]);
  assert.deepEqual(recorded.map(([slot, match, value]) => [slot, match, value]), [[1, "a", "first"], [1, "b", "second"]]);
  assert.deepEqual(refreshed, []);
  await progress.prepareContentScore(1, "c", skill); assert.equal(estimated.length, 2);
});

function inputFixture() {
  const captured = new Set(), discarded = [];
  const tile = { parent: {}, userData: { tileId: 7, discardable: true }, position: { x: 10, y: 20 } };
  const host = { ui: {}, state: { legalActions: { canDiscard: true } }, viewport: { width: 1280, height: 720 },
    renderer: { domElement: { style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      setPointerCapture: (id) => captured.add(id), hasPointerCapture: (id) => captured.has(id), releasePointerCapture: (id) => captured.delete(id) } },
    pickTile: () => tile, pickTableTile: () => null, pickTableConsole: () => null,
    cancelOwnTileMotion() {}, setHoveredTile() {}, drawFrame() {},
    callbacks: { onDiscardTile: (id) => discarded.push(id), onSelectTile() {} },
  };
  return { host, tile, captured, discarded, input: new ThreeTableInput(host) };
}
const pointer = (y) => ({ pointerId: 1, button: 0, clientX: 640, clientY: y, preventDefault() {} });

test("extracted pointer gestures preserve discard capture/release and cancelled gestures restore the tile", () => {
  const f = inputFixture();
  f.input.handlePointerDown(pointer(690));
  f.input.handlePointerMove(pointer(OWN_HAND_DRAG.discardLineY - 20));
  f.input.handlePointerUp(pointer(OWN_HAND_DRAG.discardLineY - 20));
  assert.deepEqual(f.discarded, [7]); assert.equal(f.captured.size, 0);
  const g = inputFixture();
  g.input.handlePointerDown(pointer(690)); g.input.handlePointerMove(pointer(600)); g.input.cancelDrag();
  assert.deepEqual(g.tile.position, { x: 10, y: 20 }); assert.equal(g.captured.size, 0); assert.deepEqual(g.discarded, []);
});

test("a read-only projection cannot finish an earlier drag as a player discard", () => {
  const f = inputFixture(); f.input.handlePointerDown(pointer(690));
  f.input.handlePointerMove(pointer(OWN_HAND_DRAG.discardLineY - 20));
  f.host.ui.readOnly = true; f.input.handlePointerUp(pointer(500));
  assert.equal(f.captured.size, 0); assert.equal(f.input.dragState, null); assert.deepEqual(f.discarded, []);
});

test("teardown prevents a voice resolved late from starting", async () => {
  const source = deferred(), created = [], timers = [];
  const settingsDialog = { masterVolumeScale: 1, voiceVolumeScale: 1 };
  const audio = createMahjongTableAudio({
    document: { baseURI: "https://example.com/" }, window: { setTimeout: (callback) => { timers.push(callback); return callback; }, clearTimeout() {} },
    getState: () => ({ moveCount: 1 }), getMode: () => "solo", getThemeAssetUrl: () => source.promise,
    presentationViewerSeat: () => 1, settingsDialog, matchMusicController: { sync() {}, applyVolume() {} },
    riverTileSound: { pause() {} }, visualRenderer: {}, effectRunner: { run: (_, fn) => fn() },
    createAudio: (url) => { created.push(url); return { preload: "", addEventListener() {}, remove() {}, pause() {}, play: () => Promise.resolve() }; },
  });
  audio.playRoleVoices([{ type: "riichi", playerIndex: 1 }]); audio.destroy();
  source.resolve("voice.mp3"); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(timers, []); assert.deepEqual(created, []);
});

test("destroying a result transition releases its timer without starting a new deal", async () => {
  const { createMahjongTableResults } = await import("../src/app/table-results-controller.js");
  const window = new Window(), calls = [], ui = createUiState();
  const result = window.document.createElement("section");
  const controller = createMahjongTableResults({ ui, elements: { result }, window,
    getState: () => ({ phase: "hand_ended" }), renderResultExitTable() {},
    visualRenderer: { prepareDealIn: () => calls.push("deal") },
  });
  const exiting = controller.dismissResultForReplay();
  controller.destroy(); await exiting;
  assert.deepEqual(calls, []);
  assert.equal(ui.result.getSnapshot().exiting, false);
  await window.happyDOM.close();
});

test("the extracted result flow presents the accepted next-hand state before starting its deal", async () => {
  const { createMahjongTableResults } = await import("../src/app/table-results-controller.js");
  const window = new Window(), ui = createUiState(), shown = [], calls = [];
  let state = { phase: "hand_ended", draw: true, matchEnded: false };
  const projection = { state: { phase: "playing" } };
  const result = window.document.createElement("section"), resultTrack = window.document.createElement("div");
  const controller = createMahjongTableResults({
    ui, elements: { result, resultTrack },
    window: { setTimeout: (fn) => window.setTimeout(fn, 0), clearTimeout: (id) => window.clearTimeout(id) },
    getState: () => state, getMode: () => "solo", syncMatchMusic() {},
    renderResultExitTable: (value) => shown.push(value),
    visualRenderer: { prepareDealIn: () => calls.push("deal") },
    domView: { setMatchSummary() {} },
    dispatch: async (action, { onAcceptedProjection }) => { assert.equal(action.type, "next_hand"); await onAcceptedProjection(projection); return true; },
    refresh: async (value, options) => { assert.equal(options.animateDealIn, true); state = value.state; },
  });
  await controller.continueResult();
  assert.deepEqual(shown, [projection.state]);
  assert.deepEqual(calls, ["deal"]);
  assert.equal(state.phase, "playing");
  assert.equal(ui.result.getSnapshot().busy, false);
  controller.destroy(); await window.happyDOM.close();
});

test("final ranking blocks both actions during the reading delay and cancels a stale reveal", async () => {
  const { createMahjongTableResults } = await import("../src/app/table-results-controller.js");
  const window = new Window(), { document } = window;
  const unmount = mountUi(document);
  const ui = uiStateFor(document), calls = [], timers = new Map();
  const domView = new MahjongDomView({ document });
  const state = { phase: "hand_ended", draw: true, matchEnded: true,
    players: ["human", "a", "b", "c"], scores: [40000, 20000, 20000, 20000] };
  const controller = createMahjongTableResults({
    ui, elements: domView.elements, window: {
      setTimeout(fn, delay) { assert.equal(delay, RESULT_ACTION_REVEAL_DELAY_MS); timers.set(fn, delay); return fn; },
      clearTimeout(id) { timers.delete(id); },
    },
    getState: () => state, getMode: () => "solo", getPlayerName: () => "玩家",
    viewerNameIsAuthoritative: () => true, presentationViewerSeat: () => 1,
    domView, resultHandRenderer: { hide() {} },
    onRestartMatch: () => { calls.push("restart"); return true; },
    onReturnToSetup: () => calls.push("lobby"),
  });
  try {
    domView.renderResult(state, "玩家");
    await controller.continueResult();
    const buttons = [...document.querySelectorAll(".match-summary-actions button")];
    assert.equal(document.querySelector("#match-summary").hidden, false);
    assert.ok(buttons.every((button) => button.disabled));
    await controller.restartMatchFromSummary();
    await controller.returnToSetupFromSummary();
    await controller.continueResult();
    controller.renderMatchSummary();
    assert.deepEqual(calls, []);
    assert.equal(timers.size, 1);
    const [reveal] = timers.keys();
    timers.delete(reveal);
    reveal();
    assert.ok(buttons.every((button) => !button.disabled));
    assert.ok(document.querySelector(".match-summary-actions").classList.contains("is-revealed"));
    await controller.restartMatchFromSummary();
    assert.deepEqual(calls, ["restart"]);

    controller.reset();
    await controller.continueResult();
    assert.equal(timers.size, 1);
    controller.reset();
    assert.equal(timers.size, 0);
    assert.ok(buttons.every((button) => button.disabled));
  } finally {
    controller.destroy(); unmount(); await window.happyDOM.close();
  }
});
