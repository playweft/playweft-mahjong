import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { tileCode } from "../src/game/replay/replay-utils.js";
import { reviewRecordedMatch } from "../src/runtime/workers/recorded-match-review.js";
import { createLocalLuaGame } from "../src/runtime/local-lua-game.js";
import {
  summarizeMahjongPaipu,
  validateMahjongPaipu,
} from "../src/storage/paipu-store.js";
import { createMahjongCompletedPaipuSaver, fillLegacyPaipuModes } from "../src/game/replay/completed-paipu.js";
import { createCareer } from "../src/game/career/career.js";

const HUMAN_ID = "human";
const PLAYERS = [
  { id: HUMAN_ID, name: "你" },
  { id: "ai-1", name: "一号" },
  { id: "ai-2", name: "二号" },
  { id: "ai-3", name: "三号" },
];

const seedFor = (value) => value.toString(16).padStart(32, "0");

test("legacy replay modes use known career matches and leave ambiguous solo hanchans unlabeled", () => {
  const career = createCareer();
  career.placement.push({ matchId: "solo-first" });
  career.recentMatches = [{ matchId: "solo-ranked", phase: "ranked", season: 1, number: 1 }];
  const summaries = [
    { id: "solo-first:1" }, { id: "solo-ranked:1" }, { id: "a:room" },
    { id: "solo-b:1", matchType: "east" }, { id: "solo-c:2", matchType: "hanchan" },
    { id: "solo-d:1", matchType: "hanchan" }, { id: "solo-e:1", lobbyMode: "training" },
  ];
  fillLegacyPaipuModes(summaries, [null, career]);
  assert.deepEqual(summaries.map((summary) => summary.lobbyMode),
    ["career", "career", "friends", "training", "training", undefined, "training"]);
});

test("completed Mahjong paipu writes are deduplicated by match id", async () => {
  const writes = [];
  const save = createMahjongCompletedPaipuSaver({
    save: async (record) => {
      writes.push(record.id);
      await Promise.resolve();
      return { saved: true };
    },
  });
  const record = { id: "room-1:room", status: "completed" };

  await Promise.all([save(record), save({ ...record })]);

  assert.deepEqual(writes, [record.id]);
  assert.deepEqual(await save({ ...record }), {
    saved: false,
    reason: "duplicate",
  });
  assert.deepEqual(await save({ id: "", status: "completed" }), {
    saved: false,
    reason: "incomplete",
  });
});

async function createGame(t, seed) {
  const source = await readFile("src/game/rules/game.lua", "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(source));
  return createLocalLuaGame({
    sourceUrl: "https://games.example.test/mahjong/game.lua",
    players: PLAYERS,
    playerId: HUMAN_ID,
    randomSeed: seedFor(seed),
    matchId: `paipu-${seed}`,
  });
}

test("mahjong paipu captures a fixed-width full wall and accepted actions", async (t) => {
  let game;
  for (let seed = 1; seed <= 16; seed += 1) {
    game = await createGame(t, seed);
    if (game.view(HUMAN_ID).state.turnIndex === 1) break;
    game.close();
    game = undefined;
  }
  t.after(() => game?.close());

  assert.ok(game, "a deterministic seed should give the human the opening turn");
  const before = game.view(HUMAN_ID);
  const tileId = Number(before.state.drawnTile) || before.state.ownHand.at(-1);
  assert.equal(game.action({ type: "discard", tileId }, HUMAN_ID).accepted, true);

  const record = game.exportPaipu();
  const hand = record.hands[0];
  assert.deepEqual(hand.scoreHistoryBefore, [
    {
      roundWind: 1,
      handNumber: 1,
      honba: 0,
      scores: [25000, 25000, 25000, 25000],
    },
  ]);
  const tiles = hand.wall.match(/../g);
  const command = hand.commands.at(-1);
  const discarded = hand.events.find((event) => event.type === "discarded");

  assert.equal(record.status, "in_progress");
  assert.equal(record.game.randomSeed, undefined);
  assert.equal(tiles.length, 136);
  assert.equal(tiles.filter((tile) => tile === "0m").length, 1);
  assert.equal(tiles.filter((tile) => tile === "5m").length, 3);
  assert.equal(command.seat, 1);
  assert.match(command.action.tile, /^(?:[1-9][mps]|0[mps]|[1-7]z)$/);
  assert.match(command.action.tile, /^(?:[1-9][mps]|0[mps]|[1-7]z)$/);
  assert.equal(typeof command.action.tsumogiri, "boolean");
  assert.equal(typeof discarded.tile, "string");
});

test("replay rescoring recovers the viewer's original action with the live public Prism menu", async (t) => {
  const game = await createGame(t, 7);
  t.after(() => game.close());
  const { state } = game.view(HUMAN_ID);
  const actor = state.players[state.turnIndex - 1];
  const snapshot = game.careerReviewSnapshot(actor);
  const request = game.prismRequest(snapshot, actor);
  assert.equal(game.action({ type: "discard", tileId: snapshot.drawnTile }, actor).accepted, true);
  const record = { ...game.exportPaipu(), viewerPlayerId: actor };
  let closed = false;
  const policy = {
    available: true, prepare: async () => true, close: () => { closed = true; },
    async evaluate(actual) {
      // Reconstructing a wall can renumber identical physical tiles.
      const menu = (options) => options.map(({ wire }) => ({ ...wire, tile: tileCode(wire.tile + 1) }));
      assert.deepEqual(menu(actual.options), menu(request.options));
      assert.deepEqual(actual.history, request.history);
      assert.equal(actual.actorId, actor);
      return { scores: actual.options.map(({ wire }) => wire.tsumogiri ? .01 : 0) };
    },
  };
  const resources = { sourceUrl: "https://games.example.test/mahjong/game.lua" };
  const observations = await reviewRecordedMatch(record, resources, policy);
  assert.ok(closed);
  assert.equal(observations.length, 1);
  assert.equal(observations[0].losses[observations[0].selected], 0);
  assert.ok(observations[0].losses.includes(.01));
  closed = false;
  policy.evaluate = async () => null;
  await assert.rejects(reviewRecordedMatch(record, resources, policy), /Incomplete replay review/);
  assert.ok(closed);
});

test("mahjong replay view can reveal every opponent hand without changing the normal view", async (t) => {
  const game = await createGame(t, 7);
  t.after(() => game.close());

  const concealed = game.view(HUMAN_ID);
  const revealed = game.view(HUMAN_ID, { revealAllHands: true });
  const activePlayerId = revealed.state.players[revealed.state.turnIndex - 1];

  assert.deepEqual(concealed.state.revealedHands, {});
  assert.equal(revealed.state.revealAllHands, true);
  assert.deepEqual(
    revealed.state.players.slice(1).map((playerId) => revealed.state.revealedHands[playerId].length),
    revealed.state.players.slice(1).map((playerId) => revealed.state.handCounts[playerId]),
  );
  assert.equal(
    Boolean(revealed.state.revealedDrawnTiles[activePlayerId]),
    revealed.state.drawnPlayerIndex > 0,
  );
});

test("mahjong paipu replay uses the saved wall instead of the random seed", async (t) => {
  let sourceGame;
  for (let seed = 1; seed <= 16; seed += 1) {
    sourceGame = await createGame(t, seed);
    if (sourceGame.view(HUMAN_ID).state.turnIndex === 1) break;
    sourceGame.close();
    sourceGame = undefined;
  }
  t.after(() => sourceGame?.close());
  assert.ok(sourceGame);

  const before = sourceGame.view(HUMAN_ID);
  const tileId = Number(before.state.drawnTile) || before.state.ownHand.at(-1);
  assert.equal(sourceGame.action({ type: "discard", tileId }, HUMAN_ID).accepted, true);
  const record = sourceGame.exportPaipu();
  const wall = record.hands[0].wall;
  const replay = await createLocalLuaGame({
    sourceUrl: "https://games.example.test/mahjong/game.lua",
    players: PLAYERS,
    playerId: HUMAN_ID,
    randomSeed: seedFor(99),
    matchId: "paipu-replay",
    settings: {
      matchType: record.game.matchType,
      rules: record.game.rules,
      replayHand: {
        wall,
        round: record.hands[0].round,
        startScores: record.hands[0].startScores,
        scoreHistoryBefore: record.hands[0].scoreHistoryBefore,
      },
    },
  });
  t.after(() => replay.close());

  assert.equal(replay.exportPaipu().hands[0].wall, wall);
  assert.equal(typeof record.hands[0].commands[0].action.tile, "string");
  assert.equal(record.formatVersion, 3);
});

test("mahjong paipu loads a selected hand into the existing local game", async (t) => {
  const game = await createGame(t, 7);
  t.after(() => game.close());
  const sourceHand = game.exportPaipu().hands[0];
  const matchId = game.matchId;
  const targetHand = {
    wall: sourceHand.wall,
    round: {
      wind: 2,
      number: 4,
      dealerSeat: 3,
      honba: 2,
      riichiSticks: 1,
    },
    startScores: [31800, 24700, 22100, 21400],
    scoreHistoryBefore: [
      {
        roundWind: 1,
        handNumber: 1,
        honba: 0,
        scores: [25000, 25000, 25000, 25000],
      },
      {
        roundWind: 1,
        handNumber: 2,
        honba: 0,
        scores: [31800, 24700, 22100, 21400],
      },
    ],
  };

  const projection = game.loadReplayHand(targetHand, HUMAN_ID);

  assert.equal(game.matchId, matchId);
  assert.equal(projection.state.roundWind, targetHand.round.wind);
  assert.equal(projection.state.handNumber, targetHand.round.number);
  assert.equal(projection.state.dealerIndex, targetHand.round.dealerSeat);
  assert.equal(projection.state.honba, targetHand.round.honba);
  assert.equal(projection.state.riichiSticks, targetHand.round.riichiSticks);
  assert.deepEqual(projection.state.scores, targetHand.startScores);
  assert.deepEqual(projection.state.scoreHistory, targetHand.scoreHistoryBefore);
  assert.equal(projection.state.wallCount, 69);
});

test("mahjong local runtime can restart after an interrupted replay", async (t) => {
  let game;
  for (let seed = 1; seed <= 16; seed += 1) {
    game = await createGame(t, seed);
    if (game.view(HUMAN_ID).state.turnIndex === 1) break;
    game.close();
    game = undefined;
  }
  t.after(() => game?.close());

  assert.ok(game, "a deterministic seed should give the human the opening turn");
  const before = game.view(HUMAN_ID);
  const tileId = Number(before.state.drawnTile) || before.state.ownHand.at(-1);
  assert.equal(game.action({ type: "discard", tileId }, HUMAN_ID).accepted, true);

  const restarted = game.restart(HUMAN_ID);

  assert.equal(restarted.state.moveCount, before.state.moveCount);
  assert.equal(restarted.state.turnIndex, before.state.turnIndex);
  assert.deepEqual(restarted.state.ownHand, before.state.ownHand);
  assert.equal(restarted.state.drawnTile, before.state.drawnTile);
});

test("mahjong paipu storage accepts completed records and derives a history summary", () => {
  const wall = "1m".repeat(4) + "2m".repeat(132);
  const record = {
    format: "longern.riichi.paipu",
    formatVersion: 3,
    id: "solo-example:1",
    viewerPlayerId: "ai-2",
    status: "completed",
    completedAtMs: 1_780_000_000_000,
    game: { matchType: "east" },
    players: PLAYERS.map((player, index) => ({
      seat: index + 1,
      id: player.id,
      name: player.name,
      kind: index === 0 ? "human" : "ai",
    })),
    playerPresentations: {
      human: {
        portraitMode: "character",
        themeCharacter: { packId: "moonlit", characterId: "fox" },
        builtinCharacterId: "builtin-1",
      },
    },
    hands: [{
      wall,
      commands: [],
      events: [],
      end: { kind: "exhaustive_draw", winnerSeats: [], results: [] },
    }],
    final: { scores: [32000, 26000, 23000, 19000], ranks: [1, 2, 3, 4] },
  };

  const valid = validateMahjongPaipu(record);
  assert.deepEqual(valid.playerPresentations, record.playerPresentations);
  const summary = summarizeMahjongPaipu(valid);

  assert.deepEqual(summary.finalScores, record.final.scores);
  assert.equal(summary.playerName, "二号");
  assert.deepEqual(summary.players, [
    { seat: 1, id: "human", name: "你", score: 32000 },
    { seat: 2, id: "ai-1", name: "一号", score: 26000 },
    { seat: 3, id: "ai-2", name: "二号", score: 23000 },
    { seat: 4, id: "ai-3", name: "三号", score: 19000 },
  ]);
  assert.equal(summary.rank, 3);
  assert.equal(summary.handCount, 1);
  assert.throws(
    () => validateMahjongPaipu({ ...record, formatVersion: 2 }),
    /Unsupported Mahjong paipu format/,
  );
  assert.throws(
    () => validateMahjongPaipu({
      ...record,
      hands: [{
        ...record.hands[0],
        end: {
          kind: "ron",
          winnerSeats: [1],
          results: [{ payment: "2000点", yaku: [{ name: "立直", han: 1 }] }],
        },
      }],
    }),
    /language-dependent|unstructured payment/,
  );
  assert.throws(
    () => validateMahjongPaipu({ ...record, status: "in_progress" }),
    /completed Mahjong paipu/,
  );
  assert.throws(
    () => validateMahjongPaipu({ ...record, viewerPlayerId: "missing" }),
    /viewer player id is not in the player list/,
  );
});
