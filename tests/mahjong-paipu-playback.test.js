import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildMahjongPaipuTimeline,
  clampPaipuPosition,
  paipuHandIndexAtPosition,
  paipuNextHandPosition,
  paipuActionCountAtPosition,
  paipuPreviousHandPosition,
  paipuNextDrawPosition,
  paipuPreviousDrawPosition,
} from "../src/game/replay/paipu-playback.js";

function recordWithHands(...commandCounts) {
  return {
    hands: commandCounts.map((count, handIndex) => ({
      round: { wind: 1, number: handIndex + 1 },
      commands: Array.from({ length: count }, (_, commandIndex) => ({
        seat: 1,
        action: { type: "discard", tile: { ref: commandIndex } },
      })),
    })),
  };
}

test("paipu playback starts at the deal-in and inserts an explicit next-hand step", () => {
  const timeline = buildMahjongPaipuTimeline(recordWithHands(2, 1));

  assert.equal(timeline.steps.length, 4);
  assert.deepEqual(timeline.handStarts, [0, 3]);
  assert.equal(timeline.steps[0].kind, "action");
  assert.equal(timeline.steps[2].kind, "next-hand");
  assert.equal(paipuHandIndexAtPosition(timeline, 0), 0);
  assert.equal(paipuHandIndexAtPosition(timeline, 2), 0);
  assert.equal(paipuHandIndexAtPosition(timeline, 3), 1);
});

test("paipu playback navigation lands on complete hand starts without leaving its bounds", () => {
  const timeline = buildMahjongPaipuTimeline(recordWithHands(2, 1, 3));

  assert.equal(paipuNextHandPosition(timeline, 0), 3);
  assert.equal(paipuNextHandPosition(timeline, 4), 5);
  assert.equal(paipuPreviousHandPosition(timeline, 5), 3);
  assert.equal(paipuPreviousHandPosition(timeline, timeline.steps.length), 3);
  assert.equal(paipuPreviousHandPosition(timeline, 3), 0);
  assert.equal(clampPaipuPosition(timeline, -20), 0);
  assert.equal(clampPaipuPosition(timeline, 999), timeline.steps.length);
});

test("paipu playback hand count excludes synthetic next-hand steps", () => {
  const timeline = buildMahjongPaipuTimeline(recordWithHands(2, 1));

  assert.equal(paipuActionCountAtPosition(timeline, 0), 0);
  assert.equal(paipuActionCountAtPosition(timeline, 2), 2);
  assert.equal(paipuActionCountAtPosition(timeline, 3), 0);
  assert.equal(paipuActionCountAtPosition(timeline, timeline.steps.length), 1);
});

test("paipu playback rejects a hand without a command log", () => {
  assert.throws(
    () => buildMahjongPaipuTimeline({ hands: [{}] }),
    /invalid command log/,
  );
});

test("draw navigation uses actual claims, includes rinshan and follows the canonical viewer seat", () => {
  const discard = (seat, tile) => ({ seat, action: { type: "discard", tile, tsumogiri: false } });
  const eventDiscard = (playerIndex, tile) => ({ type: "discarded", playerIndex, tile });
  const drew = (playerIndex) => ({ type: "drew", playerIndex });
  const record = { hands: [{ round: { dealerSeat: 1 }, commands: [
    discard(1, "1m"),
    { seat: 4, action: { type: "pon", tiles: ["1m", "1m"] } },
    { seat: 2, action: { type: "chi", tiles: ["2m", "3m"] } }, // losing response
    { seat: 3, action: { type: "pass" } },
    discard(4, "2m"), // pon: no draw
    discard(1, "3m"),
    { seat: 2, action: { type: "daiminkan", tiles: ["3m", "3m", "3m"] } },
    { seat: 3, action: { type: "pass" } },
    { seat: 2, action: { type: "ankan", tile: "4m" } }, // first rinshan
    discard(2, "5m"), // second rinshan
    discard(3, "6m"),
  ], events: [eventDiscard(1, "1m"), { type: "claimed", kind: "pon", playerIndex: 4 },
    eventDiscard(4, "2m"), drew(1), eventDiscard(1, "3m"),
    { type: "claimed", kind: "kan", playerIndex: 2 }, drew(2),
    { type: "kan", playerIndex: 2 }, drew(2), eventDiscard(2, "5m"), drew(3),
    eventDiscard(3, "6m"), { type: "draw_game" }],
  }, { round: { dealerSeat: 2 }, commands: [
    { seat: 2, action: { type: "riichi", tile: "7p", tsumogiri: false } },
    { seat: 3, action: { type: "tsumo" } },
  ], events: [{ type: "riichi", playerIndex: 2, tile: "7p" }, drew(3), { type: "won", playerIndex: 3 }] }] };
  const timeline = buildMahjongPaipuTimeline(record);
  assert.deepEqual(timeline.drawPositionsBySeat, [[0, 5], [8, 9, 12], [10, 13], []]);
  assert.equal(paipuNextDrawPosition(timeline, 0, 2), 8);
  assert.equal(paipuNextDrawPosition(timeline, 8, 2), 9);
  assert.equal(paipuNextDrawPosition(timeline, 9, 2), 12);
  assert.equal(paipuPreviousDrawPosition(timeline, 12, 2), 9);
  assert.equal(paipuPreviousDrawPosition(timeline, 11, 3), 10);
  assert.equal(paipuPreviousDrawPosition(timeline, 0, 2), 0);
  assert.equal(paipuNextDrawPosition(timeline, 14, 2), 14);
  assert.equal(paipuNextDrawPosition(timeline, 3, 4), 3, "no draw is inferred from a pon turn");
});

test("a final draw in an in-progress transcript is a navigable position", () => {
  const timeline = buildMahjongPaipuTimeline({ hands: [{ round: { dealerSeat: 1 },
    commands: [{ seat: 1, action: { type: "discard", tile: "1m", tsumogiri: false } }],
    events: [{ type: "discarded", playerIndex: 1, tile: "1m" }, { type: "drew", playerIndex: 2 }],
  }] });
  assert.deepEqual(timeline.drawPositionsBySeat, [[0], [1], [], []]);
  assert.equal(paipuNextDrawPosition(timeline, 0, 2), 1);
});
