import assert from "node:assert/strict";
import test from "node:test";
import { Object3D } from "three";
import { ThreeDiscardScores, DISCARD_SCORE_COLORS } from "../src/render/three-discard-scores.js";
import { TILE_SIZE } from "../src/render/three-layout.js";

function fixture(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    createElement() {
      const canvas = { drawn: [] };
      const context = { beginPath() {}, roundRect() {}, fill() {},
        fillText(text, x, y) { canvas.drawn.push({ text, x, y, color: this.fillStyle }); } };
      canvas.getContext = () => context;
      return canvas;
    },
  } });
  const scores = new ThreeDiscardScores();
  const records = new Map([1, 2, 3].map((id) => [id, { tile: new Object3D() }]));
  const active = new Set(records.keys());
  t.after(() => {
    scores.clear();
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete globalThis.document;
  });
  return { scores, records, update: (values) => scores.update(records, active, values) };
}

test("riichi and dama render two compact lines with independent semantic colors", (t) => {
  const f = fixture(t);
  f.update([{ tileId: 1, score: 37, riichiScore: 87, scoreTone: "chosen", riichiTone: "best" }]);
  const badge = f.scores.badges.get(1), image = badge.material.map.image;
  assert.deepEqual(image.drawn.map(({ text, color }) => ({ text, color })), [
    { text: "r87", color: DISCARD_SCORE_COLORS.best },
    { text: "37", color: DISCARD_SCORE_COLORS.chosen },
  ]);
  assert.ok(image.drawn[0].y < image.drawn[1].y);
  assert.ok(Math.abs(badge.position.x + badge.scale.x / 2 - TILE_SIZE.width * .47) < 1e-12);
  assert.ok(Math.abs(badge.position.y + badge.scale.y / 2 - TILE_SIZE.height * .49) < 1e-12);
  const twoLineHeight = badge.scale.y, oldMaterial = badge.material;
  let disposed = 0;
  oldMaterial.addEventListener("dispose", () => disposed++);
  f.update([{ tileId: 1, score: 0, scoreTone: "other" }]);
  assert.deepEqual(badge.material.map.image.drawn.map(({ text }) => text), ["0"]);
  assert.ok(badge.scale.y < twoLineHeight);
  assert.equal(disposed, 1, "obsolete two-line textures are released");
  assert.equal(f.scores.materials.size, 1);
});

test("color changes invalidate a cached label and unavailable actions have no badge", (t) => {
  const f = fixture(t);
  f.update([{ tileId: 1, score: 100, scoreTone: "best" }, { tileId: 2, score: null, riichiScore: null }]);
  const badge = f.scores.badges.get(1), old = badge.material;
  assert.equal(f.records.get(2).tile.children.length, 0);
  f.update([{ tileId: 1, score: 100, scoreTone: "matched" }]);
  assert.notEqual(badge.material, old);
  assert.equal(badge.material.map.image.drawn[0].color, DISCARD_SCORE_COLORS.matched);
  assert.equal(f.scores.materials.size, 1);
  f.update([{ tileId: 1, score: null, riichiScore: null }]);
  assert.equal(f.scores.badges.size, 0);
  assert.equal(f.scores.materials.size, 0);
  assert.equal(f.records.get(1).tile.children.length, 0);
});

test("kan, riichi and dama stack three lines without clipping and retain independent colors", (t) => {
  const f = fixture(t);
  f.update([{ tileId: 1, kanScore: 100, riichiScore: 87, score: 37,
    kanTone: "best", riichiTone: "other", scoreTone: "chosen" }]);
  const badge = f.scores.badges.get(1), image = badge.material.map.image;
  assert.deepEqual(image.drawn.map(({ text, color }) => ({ text, color })), [
    { text: "k100", color: DISCARD_SCORE_COLORS.best },
    { text: "r87", color: DISCARD_SCORE_COLORS.other },
    { text: "37", color: DISCARD_SCORE_COLORS.chosen },
  ]);
  assert.equal(image.height, 228);
  for (const { y } of image.drawn) assert.ok(y - 27 > 4 && y + 27 < image.height - 4);
  assert.ok(Math.abs(badge.position.y + badge.scale.y / 2 - TILE_SIZE.height * .49) < 1e-12);
  assert.ok(badge.scale.y < TILE_SIZE.height);
  f.update([{ tileId: 1, kanScore: 87, score: 37 }]);
  assert.deepEqual(badge.material.map.image.drawn.map(({ text }) => text), ["k87", "37"]);
  f.update([{ tileId: 1, kanScore: 0, score: null, riichiScore: null }]);
  assert.deepEqual(badge.material.map.image.drawn.map(({ text }) => text), ["k0"], "illegal discards have no row, and zero is a real kan score");
  assert.equal(f.scores.materials.size, 1);
});
