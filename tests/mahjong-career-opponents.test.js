import { createUiState } from "../src/ui/shared/state.jsx";
import assert from "node:assert/strict";
import test from "node:test";
import { CAREER_TIERS } from "../src/game/career/career.js";
import { careerPrismTarget, selectPrismPlayers, careerPrismPlayers } from "../src/game/career/opponents.js";
import { createMahjongSoloSave, normalizeMahjongSoloSave, appendMahjongSoloAction } from "../src/game/replay/solo-save.js";
import { createMahjongSoloMatchController } from "../src/app/solo-match-controller.js";
import { HUMAN_ID, PLAYERS } from "../src/game/rules/constants.js";

test("career tiers interpolate Prism counts linearly from E1=0 to A1=3", () => {
  const expected = [0, .3, .6, .9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3];
  CAREER_TIERS.forEach((tier, index) => assert.equal(careerPrismTarget(tier), expected[index]));
  assert.throws(() => careerPrismTarget("unknown"), RangeError);
});

test("1.75 guarantees one Prism and adds a second only on the 75 percent roll", () => {
  const opponents = ["a", "b", "c"];
  assert.equal(selectPrismPlayers(1.75, opponents, () => .749999).length, 2);
  assert.equal(selectPrismPlayers(1.75, opponents, () => .75).length, 1);
  assert.equal(selectPrismPlayers(0, opponents, () => assert.fail("no roll needed")).length, 0);
  assert.equal(selectPrismPlayers(3, opponents, () => assert.fail("no roll needed")).length, 3);
  assert.throws(() => selectPrismPlayers(4, opponents), RangeError);
});

test("seeded career rosters stay fixed while fractional counts and seats have the intended distribution", () => {
  const playerIds = PLAYERS.map((player) => player.id);
  const counts = new Map(playerIds.slice(1).map((id) => [id, 0]));
  let total = 0;
  for (let seed = 0; seed < 10000; seed += 1) {
    const options = { tier: "C2", seed: String(seed), playerIds };
    const roster = careerPrismPlayers(options);
    assert.deepEqual(careerPrismPlayers(options), roster);
    assert.ok(roster.length === 1 || roster.length === 2);
    assert.ok(!roster.includes(HUMAN_ID));
    total += roster.length;
    for (const id of roster) counts.set(id, counts.get(id) + 1);
  }
  assert.ok(Math.abs(total / 10000 - 1.5) < .02);
  for (const count of counts.values()) assert.ok(Math.abs(count / 10000 - .5) < .02);
  assert.equal(careerPrismPlayers({ tier: null, seed: "seed", playerIds }), undefined);
});

test("saved Prism identities survive normalization, action journals and reloads", () => {
  const ids = [PLAYERS[2].id];
  const save = createMahjongSoloSave({ randomSeed: "0123456789abcdef0123456789abcdef", matchId: "mixed", matchType: "hanchan", rules: {}, prismPlayerIds: ids });
  ids.push(PLAYERS[3].id);
  assert.deepEqual(save.prismPlayerIds, [PLAYERS[2].id]);
  const appended = appendMahjongSoloAction(save, { type: "pass" }, HUMAN_ID);
  assert.deepEqual(normalizeMahjongSoloSave(JSON.parse(JSON.stringify(appended))).prismPlayerIds, save.prismPlayerIds);
  assert.equal(normalizeMahjongSoloSave({ ...save, prismPlayerIds: ["same", "same"] }), null);
  assert.deepEqual(createMahjongSoloSave({ ...save, prismPlayerIds: [] }).prismPlayerIds, []);
});

for (const [tier, count] of [["E1", 0], ["A1", 3], ["C2", null], [undefined, 3]]) {
  test(`new ${tier ?? "training"} games pass the selected roster to the worker and save`, async () => {
    let game;
    let save;
    let options;
    const elements = { loading: { classList: { remove() {} } }, loadingMessage: {}, loadingSpinner: {}, setup: {}, app: { setAttribute() {} } };
    const controller = createMahjongSoloMatchController({ elements, ui: createUiState(),
      getGame: () => game, setGame: (value) => game = value, getGameInitializing: () => false, setGameInitializing() {},
      getSoloSave: () => save, setSoloSave: (value) => save = value, getPlayerName: () => "玩家", getAutoActions: () => ({}),
      isTraining: () => tier === undefined, getCareerTier: () => tier, getMatchRules: () => ({}), persistSave: async () => {},
      tableController: { syncMatchMusic() {}, async refresh() {} },
      themeController: { ready: Promise.resolve(), async rerollPortraits() {}, getPortraits: () => ({}) },
      settingsDialog: { setSoloMatchActive() {}, setEndMatchLabel() {} }, visualRendererReady: Promise.resolve(), beginSetupExit: () => Promise.resolve(),
      resetAutoActions() {}, scheduleAi() {}, showLoadingError: assert.fail,
      createGame: async (value) => { options = value; return { initialProjection: { state: {} } }; },
    });
    await controller.initialize("hanchan");
    assert.equal(Boolean(options.requirePrism), tier === undefined);
    assert.deepEqual(options.prismPlayerIds, save.prismPlayerIds);
    if (count === null) assert.ok(save.prismPlayerIds.length === 1 || save.prismPlayerIds.length === 2);
    else assert.equal(save.prismPlayerIds.length, count);
    assert.ok(!save.prismPlayerIds.includes(HUMAN_ID));
  });
}
