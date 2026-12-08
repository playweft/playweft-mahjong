import assert from "node:assert/strict";
import test from "node:test";
import { Group } from "three";
import { ThreeReplayActions } from "../src/render/three-replay-actions.js";
import { ownHandOverlayTransform } from "../src/render/three-layout.js";
import { DISCARD_SCORE_COLORS } from "../src/render/three-discard-scores.js";

test("action rows keep top-down order while growing upwards from the tile baseline", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement() {
    const canvas = { drawn: [] };
    const context = { beginPath() {}, roundRect() {}, fill() {}, measureText: (text) => ({ width: text.length * 18 }),
      fillText(text, x, y) { canvas.drawn.push({ text, x, y, color: this.fillStyle }); } };
    canvas.getContext = () => context;
    return canvas;
  } } });
  const labels = new ThreeReplayActions(), parent = new Group();
  t.after(() => {
    labels.clear();
    if (previous) Object.defineProperty(globalThis, "document", previous); else delete globalThis.document;
  });
  const slot = ownHandOverlayTransform(13, 1280, 720, { drawn: true });
  const rows = [{ label: "ron", score: 100, tone: "best" }, { label: "kan", score: 70, tone: "other" },
    { label: "pon", score: 68, tone: "other" }, { label: "30m", score: 65, tone: "chosen" },
    { label: "pass", score: 0, tone: "other" }];
  labels.update(parent, slot, rows);
  const sprite = labels.sprite, image = sprite.material.map.image;
  assert.deepEqual(image.drawn.map(({ text }) => text), ["ron 100", "kan 70", "pon 68", "30m 65", "pass 0"]);
  assert.equal(image.drawn[3].color, DISCARD_SCORE_COLORS.chosen);
  assert.ok(image.drawn.every(({ y }, index) => index === 0 || y > image.drawn[index - 1].y));
  assert.equal(sprite.center.y, 0);
  const baseline = slot.y - slot.tileHeight / 2;
  assert.equal(sprite.position.y, baseline);
  assert.ok(sprite.position.x > slot.x + slot.tileWidth / 2);
  assert.ok(sprite.position.x + sprite.scale.x < 640, "the complete label stays inside the viewport");
  const height = sprite.scale.y, material = sprite.material;
  let disposed = 0; material.addEventListener("dispose", () => disposed++);
  labels.update(parent, slot, rows.slice(-1));
  assert.equal(labels.sprite, sprite);
  assert.equal(sprite.position.y, baseline);
  assert.ok(sprite.scale.y < height);
  assert.equal(disposed, 1);
  const updated = sprite.material;
  labels.update(parent, slot, rows.slice(-1));
  assert.equal(sprite.material, updated, "unchanged labels reuse their texture");
  labels.update(parent, slot, []);
  assert.equal(parent.children.length, 0);
  assert.equal(labels.sprite, undefined);
});
