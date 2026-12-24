import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { uiStateFor } from "../src/ui/shared/state.jsx";
import { createMahjongPaipuPanel } from "../src/ui/replay/paipu-panel.js";
import { MahjongDomView } from "../src/ui/table/dom-view.js";
import { createMahjongSettingsDialog } from "../src/ui/settings/settings-dialog.js";
import { loadGameStorageCache } from "../src/storage/game-storage-cache.js";
import { createMahjongCareerResult } from "../src/ui/result/career-result-controller.js";

function fixture(t) {
  const window = new Window();
  window.matchMedia = () => ({ matches: true });
  const unmount = mountUi(window.document);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    value: window.document,
    writable: true,
    configurable: true,
  });
  t.after(async () => {
    unmount();
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete globalThis.document;
    await window.happyDOM.close();
  });
  return { window, document: window.document };
}
function game(overrides = {}) {
  return {
    phase: "playing",
    players: ["a", "b", "c", "d"],
    playerNames: ["你", "右", "对", "左"],
    scores: [25000, 25000, 25000, 25000],
    handCounts: { a: 13, b: 13, c: 13, d: 13 },
    ownHand: [1, 5, 9],
    drawnTile: 9,
    legalActions: { canDiscard: true },
    roundWind: 1,
    handNumber: 1,
    wallCount: 68,
    turnIndex: 1,
    ...overrides,
  };
}

test("table snapshot updates retain the Three.js host and render numeric hand tiles with one action", (t) => {
  const { document } = fixture(t);
  const actions = [];
  const dom = new MahjongDomView({
    onAction: (action) => actions.push(action),
  });
  const host = document.querySelector("#mahjong-stage");
  const canvas = document.createElement("canvas");
  host.append(canvas);
  const state = game({
    legalActions: { claims: [{ kind: "pon", option: 7 }] },
  });
  dom.render(state, [], 1, "你");
  assert.equal(
    document
      .querySelector('#hand-bottom [data-tile-id="1"]')
      .getAttribute("aria-label"),
    "一万",
  );
  document.querySelector(".claim-pon").click();
  assert.deepEqual(actions, [{ type: "claim", option: 7 }]);
  dom.render({ ...state, wallCount: 67 }, [], 5, "你");
  assert.equal(document.querySelector("#mahjong-stage"), host);
  assert.equal(host.firstChild, canvas);
  assert.equal(
    document.querySelector("#hand-bottom .is-selected").dataset.tileId,
    "5",
  );
  dom.stopCountdown();
});

test("a grouped claim opens a keyboard-dismissible picker and submits the selected option once", (t) => {
  const { document, window } = fixture(t);
  const actions = [];
  const dom = new MahjongDomView({
    onAction: (action) => actions.push(action),
  });
  const state = game({
    legalActions: {
      claims: [
        { kind: "chi", option: 2, tileTypes: [1, 2, 3] },
        { kind: "chi", option: 3, tileTypes: [2, 3, 4] },
      ],
    },
  });
  dom.render(state, [], 0, "你");
  const button = document.querySelector(".claim-chi");
  button.click();
  assert.equal(button.getAttribute("aria-expanded"), "true");
  assert.equal(document.activeElement.className, "claim-choice");
  document
    .querySelector(".claim-choice-layer")
    .dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  assert.equal(button.getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement, button);
  button.click();
  document.querySelectorAll(".claim-choice")[1].click();
  assert.deepEqual(actions, [{ type: "claim", option: 3 }]);
  dom.stopCountdown();
});

test("multiple self-kans share one picker and only the selected set is submitted", (t) => {
  const { document, window } = fixture(t);
  const actions = [];
  const dom = new MahjongDomView({ onAction: (action) => actions.push(action) });
  const ankan = { kind: "ankan", tileType: 5 };
  const kakan = { kind: "kakan", tileType: 14, meldIndex: 1 };
  const state = game({
    moveCount: 10,
    ownHand: [1, 2, 3, 4, 17, 18, 19, 21, 33, 54],
    drawnTile: 20,
    melds: { a: [{ kind: "pon", tiles: [14, 14, 14], red: [true, false, false] }] },
    legalActions: { canDiscard: true, selfKans: [ankan, kakan] },
  });
  const renderDock = (snapshot) => dom.render(snapshot, [], 0, "你");
  renderDock(state);
  assert.equal(document.querySelectorAll(".claim-kan").length, 1);
  const kanButton = () => document.querySelector(".claim-kan");
  kanButton().click();
  assert.deepEqual(actions, []);
  const layer = document.querySelector(".claim-choice-layer");
  assert.equal(layer.hidden, false);
  const options = [...layer.querySelectorAll(".claim-choice")];
  assert.equal(options.length, 2);
  assert.equal(document.activeElement, options[0]);
  for (const [index, type] of [[0, "5"], [1, "14"]]) {
    assert.match(options[index].getAttribute("aria-label"), /^杠：/);
    assert.doesNotMatch(options[index].textContent, /暗杠|加杠/);
    const tiles = [...options[index].querySelectorAll(".tile-claim-choice")];
    assert.deepEqual(tiles.map((tile) => tile.dataset.type), Array(4).fill(type));
    assert.equal(tiles.filter((tile) => tile.classList.contains("is-red-five")).length, 1);
  }
  layer.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(layer.hidden, true);
  assert.equal(document.activeElement, kanButton());
  kanButton().click();
  layer.click();
  assert.equal(layer.hidden, true);
  assert.deepEqual(actions, []);

  kanButton().click();
  renderDock({ ...state, drawnTile: 8, legalActions: {
    ...state.legalActions, selfKans: [{ kind: "ankan", tileType: 1 }, kakan],
  } });
  assert.equal(kanButton().getAttribute("aria-expanded"), "false");
  kanButton().click();
  const choice = document.querySelectorAll(".claim-choice")[1];
  choice.click();
  choice.click();
  assert.equal(kanButton().getAttribute("aria-expanded"), "false");
  assert.deepEqual(actions, [{ type: "kan", kind: "kakan", tileType: 14 }]);
  dom.stopCountdown();
});

test("single self-kan and open kan submit through their respective action paths", (t) => {
  const { document } = fixture(t);
  const actions = [];
  const dom = new MahjongDomView({ onAction: (action) => actions.push(action) });
  dom.render(game({
    ownHand: [1, 2, 3],
    drawnTile: 4,
    legalActions: { selfKans: [{ kind: "ankan", tileType: 1 }] },
  }), [], 0, "你");
  document.querySelector(".claim-kan").click();
  assert.equal(document.querySelector(".claim-choice-layer"), null);
  dom.render(game({ phase: "claiming", legalActions: { claims: [{ kind: "kan", option: 2 }] } }), [], 0, "你");
  document.querySelector(".claim-kan").click();
  assert.deepEqual(actions, [{ type: "kan", kind: "ankan", tileType: 1 }, { type: "claim", option: 2 }]);
  dom.stopCountdown();
});

test("spectator and in-flight snapshots cannot offer player actions", (t) => {
  const { document } = fixture(t);
  const dom = new MahjongDomView({ onAction: assert.fail });
  const state = game({
    legalActions: {
      canDiscard: true,
      canTsumo: true,
      canRiichi: true,
      claims: [{ kind: "ron", option: 1 }],
    },
  });
  for (const options of [{ readOnly: true }, { actionInFlight: true }]) {
    dom.render(state, [], 0, "你", options);
    assert.equal(document.querySelector("#claim-actions").hidden, true);
    assert.equal(document.querySelector("#tsumo-button").hidden, true);
    assert.equal(document.querySelector("#riichi-button").hidden, true);
  }
  dom.stopCountdown();
});

test("customization opens the theme picker as a second page and returns to the active theme", (t) => {
  const { document, window } = fixture(t);
  const { lobby, customize } = uiStateFor(document);
  const settings = document.querySelector("#settings-dialog");
  assert.deepEqual([...settings.querySelectorAll("[data-settings-tab]")]
    .map((button) => button.dataset.settingsTab), ["operation", "offline", "sound", "help"]);
  assert.equal(settings.querySelector("#avatar-source-preference-setting"), null);

  const packs = [
    { id: "first", name: "暮色", active: true, itemCount: 0 },
    { id: "second", name: "月夜", active: false, itemCount: 0 },
  ];
  customize.commit({
    packs,
    onPackAction(action, id) {
      assert.equal(action, "activate");
      customize.commit({ packs: packs.map((pack) => ({ ...pack, active: pack.id === id })), choosing: false });
    },
  });
  lobby.commit({ onOpenDialog: (dialog) => lobby.commit({ dialog }) });
  document.querySelector(".setup-customize-entry").click();
  const dialog = document.querySelector("#customize-dialog");
  const current = () => dialog.querySelector(".current-theme .settings-theme-title").textContent;
  assert.ok(dialog.open);
  assert.equal(current(), "暮色");
  assert.equal(dialog.querySelector("#settings-theme-list"), null);
  dialog.querySelector(".change-theme").click();
  assert.ok(dialog.querySelector("#settings-theme-upload"));
  assert.equal(dialog.querySelector("#avatar-source-preference-setting"), null);
  dialog.dispatchEvent(new window.Event("cancel", { cancelable: true }));
  assert.ok(dialog.open);
  assert.equal(current(), "暮色");
  dialog.querySelector(".change-theme").click();
  dialog.querySelector('button[data-pack-id="second"]').click();
  assert.equal(current(), "月夜");
  assert.ok(dialog.querySelector("#avatar-source-preference-setting"));
  dialog.querySelector(".settings-dialog-close").click();
  assert.equal(dialog.open, false);
  assert.equal(settings.hidden, true);
});

function replaySummary(id, contentScore) {
  return {
    id, contentScore, viewerPlayerId: "me",
    players: ["a", "b", "me", "c"].map((id, index) => ({
      id, name: id, seat: index + 1, score: [16000, 41000, 28000, 15000][index],
    })),
  };
}

test("replay metadata shows the lobby mode before the localized player count and match length", (t) => {
  const { document } = fixture(t);
  const { lobby, replayPanel } = uiStateFor(document);
  lobby.commit({ dialog: "paipu-panel" });
  const three = replaySummary("three").players.slice(0, 3);
  replayPanel.commit({ summaries: [
    { ...replaySummary("1"), lobbyMode: "career", matchType: "hanchan" },
    { ...replaySummary("2"), lobbyMode: "training", matchType: "east" },
    { ...replaySummary("3"), lobbyMode: "friends", matchType: "hanchan", players: three },
    { ...replaySummary("4"), matchType: "east", players: three },
    { ...replaySummary("5"), matchType: "hanchan" },
  ] });
  const rows = [...document.querySelectorAll(".paipu-entry-meta")];
  assert.deepEqual(rows.map((row) => [...row.querySelectorAll("span")].map((label) => label.textContent)), [
    ["雀生涯", "四人南"], ["修練戦", "四人东"], ["友人戦", "三人南"], ["三人东"], ["四人南"],
  ]);
});

test("replay badges follow the viewer after sorting and use the content score thresholds", (t) => {
  const { document } = fixture(t);
  const { lobby, replayPanel } = uiStateFor(document);
  lobby.commit({ dialog: "paipu-panel" });
  const cases = [
    [100, "gold"], [90, "gold"], [89.9, "purple"], [85, "purple"],
    [84.9, "blue"], [80, "blue"], [79.9, "green"], [75, "green"],
    [74.9, "white"], [0, "white"], [undefined, null],
  ];
  replayPanel.commit({ summaries: cases.map(([score], i) => replaySummary(String(i), score)) });
  const entries = document.querySelectorAll(".paipu-entry");
  assert.equal(entries.length, cases.length);
  cases.forEach(([score, color], index) => {
    const entry = entries[index];
    const players = entry.querySelectorAll(".paipu-entry-player");
    assert.equal(players[1].classList.contains("is-local"), true);
    assert.equal(entry.querySelectorAll(".paipu-entry-content-score").length, color ? 1 : 0);
    if (!color) return;
    const badge = players[1].querySelector(".paipu-entry-player-score + .paipu-entry-content-score");
    assert.equal(badge.dataset.color, color);
    assert.equal(badge.textContent, score.toFixed(1));
  });
});

test("a late replay list cannot replace the next dialog's records", async (t) => {
  const { document } = fixture(t);
  const { lobby } = uiStateFor(document);
  const pending = [];
  const panel = createMahjongPaipuPanel({
    document,
    listMahjongPaipuSummaries: () => new Promise((resolve) => pending.push(resolve)),
  });
  let loading;
  lobby.commit({ onOpenDialog(dialog) {
    lobby.commit({ dialog });
    loading = panel.renderList();
  } });
  const entry = document.querySelector(".setup-paipu-entry");
  const dialog = document.querySelector("#paipu-panel");
  entry.click();
  assert.ok(dialog.open);
  const firstLoad = loading;
  dialog.querySelector(".settings-dialog-close").click();
  assert.equal(panel.isOpen(), false);
  entry.click();
  pending[1]([replaySummary("new", 87.2)]);
  await loading;
  pending[0]([]);
  await firstLoad;
  assert.match(dialog.textContent, /87\.2/);
  assert.equal(dialog.querySelectorAll(".paipu-entry").length, 1);
  assert.equal(dialog.querySelector("#paipu-empty").hidden, true);
});

test("settings tabs, persisted toggles, sliders and focus are driven by the component", async (t) => {
  const { document, window } = fixture(t);
  const writes = new Map();
  await loadGameStorageCache({
    gameId: "mahjong",
    keys: [],
    backend: {
      getItem: async (key) => writes.get(key) ?? null,
      setItem: async (key, value) => writes.set(key, value),
      removeItem: async (key) => writes.delete(key),
    },
  });
  const root = document.querySelector("#settings-dialog");
  const surface = root.querySelector(".settings-dialog-card");
  const trigger = document.querySelector("#settings-button");
  const musicChanges = [];
  const settings = createMahjongSettingsDialog({
    trigger,
    root,
    surface,
    tabButtons: [...root.querySelectorAll("[data-settings-tab]")],
    onMusicVolumeChange: () => musicChanges.push(settings.musicVolumeScale),
  });
  t.after(() => settings.destroy());
  trigger.focus();
  trigger.click();
  assert.equal(root.hidden, false);
  assert.equal(document.activeElement, surface);
  document.querySelector("#settings-sound-tab").click();
  assert.equal(document.querySelector("#settings-sound-panel").hidden, false);
  const music = document.querySelector("#music-volume-setting");
  music.value = "15";
  music.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.deepEqual(musicChanges, [0.15]);
  assert.equal(
    document.querySelector("#music-volume-value").textContent,
    "15%",
  );
  document.querySelector("#settings-operation-tab").click();
  const hints = document.querySelector("#game-hints-setting");
  hints.checked = false;
  hints.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(settings.gameHintsEnabled, false);
  document.dispatchEvent(
    new window.KeyboardEvent("keydown", { key: "Escape" }),
  );
  assert.equal(root.hidden, true);
  assert.equal(document.activeElement, trigger);
});

test("room settings expose lobby return only to the current host and keep resume separate", (t) => {
  const { document } = fixture(t);
  const root = document.querySelector("#settings-dialog");
  let exits = 0;
  const settings = createMahjongSettingsDialog({
    trigger: document.querySelector("#settings-button"), root,
    surface: root.querySelector(".settings-dialog-card"),
    tabButtons: [...root.querySelectorAll("[data-settings-tab]")],
    onEndMatch: () => exits++,
  });
  t.after(() => settings.destroy());
  const exit = document.querySelector("#settings-end-match-button");
  const resume = document.querySelector("#settings-return-button");
  settings.setRoomMatchActive(true, false);
  settings.setOpen(true);
  assert.equal(exit.hidden, true);
  assert.equal(resume.textContent, "返回对局");
  resume.click();
  assert.equal(root.hidden, true);
  assert.equal(exits, 0);
  settings.setRoomMatchActive(true, true);
  settings.setOpen(true);
  assert.equal(exit.hidden, false);
  assert.equal(exit.textContent, "返回大厅");
  assert.equal(resume.textContent, "返回对局");
  exit.click();
  assert.equal(exits, 1);
  settings.setRoomMatchActive(true, false);
  assert.equal(exit.hidden, true, "losing ownership updates an already open dialog");
  settings.setRoomMatchActive(false, true);
  assert.equal(exit.hidden, true);
  assert.equal(resume.textContent, "返回大厅");
  settings.setSoloMatchActive(true);
  settings.setEndMatchLabel("settings.leave");
  assert.equal(exit.hidden, false);
  assert.equal(exit.textContent, "暂时离开");
  assert.equal(resume.textContent, "返回对局");
});

test("a match summary renders rows while portrait loads cannot replace a newer selection", async (t) => {
  const { document, window } = fixture(t);
  const dom = new MahjongDomView({});
  dom.render(
    game({ phase: "hand_ended", draw: true, results: [] }),
    [],
    0,
    "你",
  );
  dom.setMatchSummary({
    visible: true,
    rows: [{ seat: 1, rank: 1, name: "你", score: 36000 }],
    portraitSource: "one.png",
  });
  const summary = document.querySelector("#match-summary");
  assert.equal(summary.hidden, false);
  assert.deepEqual(
    [...summary.querySelectorAll("td")].map((cell) => cell.textContent),
    ["1位", "你", "36000"],
  );
  dom.setMatchSummary({ portraitSource: "two.png" });
  const image = document.querySelector("#match-summary-photo-image");
  image.dispatchEvent(new window.Event("load"));
  await Promise.resolve();
  assert.equal(image.dataset.source, "two.png");
  assert.equal(image.hidden, false);
  dom.stopCountdown();
});
