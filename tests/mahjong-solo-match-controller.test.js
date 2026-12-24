import { createUiState } from "../src/ui/shared/state.jsx";
import assert from "node:assert/strict";
import test from "node:test";
import { createMahjongSoloMatchController } from "../src/app/solo-match-controller.js";
import { createMahjongSoloSave } from "../src/game/replay/solo-save.js";
import { HUMAN_ID, PLAYERS } from "../src/game/rules/constants.js";
import { mahjongOpeningDealerSeat } from "../src/game/rules/seat-order.js";

function fixture(matchType, { failReplay = false, prismPlayerIds, tier, finals, training = false } = {}) {
  const save = createMahjongSoloSave({
    randomSeed: "0123456789abcdef0123456789abcdef",
    matchId: "saved-match",
    matchType,
    rules: { kuitan: true },
    playerName: "存档玩家",
    prismPlayerIds,
    actions: [{ actorId: "human", action: { type: "discard", tileId: "saved-tile" } }],
  });
  const calls = [];
  let game;
  let initializing = false;
  const projection = { state: { phase: "playing" } };
  const restored = {
    async replayActions(actions) {
      calls.push(["replay", actions]);
      if (failReplay) throw new Error("restore failed");
      return { projection };
    },
    close() { calls.push(["close"]); },
  };
  const elements = {
    loading: { classList: { remove() {} }, hidden: true },
    loadingMessage: {}, loadingSpinner: {}, setup: { hidden: false },
    app: { setAttribute() {} },
  };
  const ui = createUiState();
  const controller = createMahjongSoloMatchController({
    ui,
    elements,
    getGame: () => game, setGame: (next) => { game = next; },
    getGameInitializing: () => initializing,
    setGameInitializing: (next) => { initializing = next; },
    getSoloSave: () => save,
    isTraining: () => training,
    getCareerTier: () => tier,
    getCareerFinals: () => finals,
    setSoloSave: (save) => finals || training ? calls.push(["save", save]) : assert.fail("must not replace saved match"),
    persistSave: async (save) => finals || training ? calls.push(["persist", save]) : assert.fail("must not rewrite saved match"),
    getPlayerName: () => "新玩家",
    setPlayerName: (name) => calls.push(["name", name]),
    setAutoActions() {}, syncAutoActionControls() {},
    tableController: {
      async refresh(value) { calls.push(["refresh", value]); },
      syncMatchMusic() {}, reset() {},
    },
    themeController: { async applyMatchPortraits() {} },
    settingsDialog: { setSoloMatchActive() {}, setEndMatchLabel() {} },
    visualRendererReady: Promise.resolve(),
    beginSetupExit: async () => { calls.push(["exit"]); },
    selectedMatchRules: () => assert.fail("must use saved rules"),
    scheduleAi: () => calls.push(["ai"]),
    showSetup: () => { ui.lobby.commit({ visible: true }); },
    showSetupRecoveryError: (message) => calls.push(["error", message]),
    async createGame(options) { calls.push(["create", options]); return restored; },
  });
  return { ui, controller, calls, save, elements, restored, getGame: () => game,
    isInitializing: () => initializing, projection };
}

for (const matchType of ["east", "hanchan"]) {
  test(`resuming ${matchType} training enforces three Prism opponents on existing saves`, async () => {
    const f = fixture(matchType, { training: true, prismPlayerIds: matchType === "east" ? [] : ["mahjong-ai-1"] });
    await f.controller.initialize(matchType);
    const options = f.calls.find(([name]) => name === "create")[1];
    const saved = f.calls.find(([name]) => name === "persist")[1];
    assert.equal(options.requirePrism, true);
    assert.deepEqual(new Set(options.prismPlayerIds), new Set(PLAYERS.filter(({ id }) => id !== HUMAN_ID).map(({ id }) => id)));
    assert.deepEqual(saved.prismPlayerIds, options.prismPlayerIds);
    assert.equal(saved.matchId, f.save.matchId);
    assert.deepEqual(saved.actions, f.save.actions);
  });

  test(`Mahjong waits for the ${matchType} lobby button before resuming its save`, async () => {
    const f = fixture(matchType);
    assert.equal(f.save.matchType, matchType);
    assert.deepEqual(f.calls, []);
    await f.controller.initialize(matchType === "east" ? "hanchan" : "east");
    assert.deepEqual(f.calls, []);
    await f.controller.initialize(matchType);
    const options = f.calls.find(([name]) => name === "create")[1];
    assert.equal(options.matchId, f.save.matchId);
    assert.equal(options.randomSeed, f.save.randomSeed);
    assert.equal(options.settings.matchType, matchType);
    assert.deepEqual(options.settings.rules, f.save.rules);
    assert.deepEqual(f.calls.find(([name]) => name === "replay")[1], f.save.actions);
    assert.deepEqual(f.calls.find(([name]) => name === "refresh")[1], f.projection);
    assert.equal(f.getGame(), f.restored);
    assert.equal(f.ui.lobby.getSnapshot().visible, false);
    const count = f.calls.length;
    await f.controller.initialize(matchType);
    assert.equal(f.calls.length, count);
  });
}

test("a failed Mahjong restore returns to the lobby and keeps the save for retry", async (t) => {
  t.mock.method(console, "error", () => {});
  const f = fixture("east", { failReplay: true });
  await f.controller.initialize("east");
  assert.equal(f.getGame(), undefined);
  assert.equal(f.isInitializing(), false);
  assert.equal(f.ui.lobby.getSnapshot().visible, true);
  assert.ok(f.calls.some(([name]) => name === "close"));
  assert.ok(f.calls.some(([name, message]) => name === "error" && message === "restore failed"));
  await f.controller.initialize("east");
  assert.equal(f.calls.filter(([name]) => name === "create").length, 2);
});

test("resuming a career keeps saved bot strategies even if a different tier is now reported", async () => {
  const f = fixture("hanchan", { prismPlayerIds: ["mahjong-ai-2"], tier: "A1" });
  await f.controller.initialize("hanchan");
  const options = f.calls.find(([name]) => name === "create")[1];
  assert.deepEqual(options.prismPlayerIds, ["mahjong-ai-2"]);
});

test("resuming finals requires Prism for every opponent and repairs an incomplete strategy assignment", async () => {
  const f = fixture("hanchan", { prismPlayerIds: [], tier: "A1", finals: { seed: "0123456789abcdef0123456789abcdef" } });
  await f.controller.initialize("hanchan");
  const options = f.calls.find(([name]) => name === "create")[1];
  assert.equal(options.requirePrism, true);
  assert.deepEqual(new Set(options.prismPlayerIds), new Set(PLAYERS.filter(({ id }) => id !== HUMAN_ID).map(({ id }) => id)));
  assert.deepEqual(f.calls.find(([name]) => name === "persist")[1].prismPlayerIds, options.prismPlayerIds);
  assert.equal(f.getGame(), f.restored);
});

test("all four finals start the same contestants on Prism and rotate opening winds", async () => {
  const names = ["固定玩家", "甲", "乙", "丙"];
  const finals = { seed: "0123456789abcdef0123456789abcdef", players: PLAYERS.map((player, index) => ({ id: player.id, name: names[index] })),
    results: [], opponentPortraits: { right: "a", opposite: "b", left: "c" } };
  for (let index = 0; index < 4; index++) {
    finals.results = Array(index).fill({});
    let game, save, options;
    const ui = createUiState();
    const controller = createMahjongSoloMatchController({ ui,
      elements: { setup: {}, loadingSpinner: {}, app: { setAttribute() {} } },
      getGame: () => game, setGame: (value) => { game = value; }, getGameInitializing: () => false, setGameInitializing() {},
      getPlayerName: () => "changed", getAutoActions: () => ({}), getSoloSave: () => null, setSoloSave: (value) => { save = value; },
      getCareerTier: () => "A1", getCareerFinals: () => finals,
      tableController: { syncMatchMusic() {}, async refresh() {} },
      themeController: { ready: Promise.resolve(), rerollPortraits: () => assert.fail("do not reroll finalists"),
        applyMatchPortraits: async (portraits, seed) => { assert.deepEqual(portraits, finals.opponentPortraits); assert.equal(seed, finals.seed); },
        getDefaultNames: () => ({ right: "changed" }), getPortraits: () => finals.opponentPortraits },
      settingsDialog: { setSoloMatchActive() {}, setEndMatchLabel() {} }, visualRendererReady: Promise.resolve(), beginSetupExit: async () => {},
      selectedMatchRules: () => ({}), resetAutoActions() {}, scheduleAi() {}, showLoadingError: assert.fail,
      persistSave: async () => {}, createGame: async (value) => { options = value; return { initialProjection: {} }; },
    });
    await controller.initialize("hanchan");
    assert.ok(game);
    assert.equal(mahjongOpeningDealerSeat(options.randomSeed), index + 1);
    assert.equal(options.requirePrism, true);
    assert.deepEqual(new Set(options.prismPlayerIds), new Set(PLAYERS.filter(({ id }) => id !== HUMAN_ID).map(({ id }) => id)));
    assert.deepEqual(new Map(options.players.map(({ id, name }) => [id, name])), new Map(finals.players.map(({ id, name }) => [id, name])));
    assert.equal(save.playerName, names[0]);
    assert.deepEqual(save.opponentNames, { right: "甲", opposite: "乙", left: "丙" });
    assert.deepEqual(save.prismPlayerIds, options.prismPlayerIds);
  }
});
