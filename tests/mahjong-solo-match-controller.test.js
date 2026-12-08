import { createUiState } from "../src/ui/shared/state.jsx";
import assert from "node:assert/strict";
import test from "node:test";
import { createMahjongSoloMatchController } from "../src/app/solo-match-controller.js";
import { createMahjongSoloSave } from "../src/game/replay/solo-save.js";

function fixture(matchType, { failReplay = false, prismPlayerIds, tier } = {}) {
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
    getCareerTier: () => tier,
    setSoloSave: () => assert.fail("must not replace saved match"),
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
