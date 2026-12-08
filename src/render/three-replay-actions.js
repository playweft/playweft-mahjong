import { CanvasTexture, Sprite, SpriteMaterial, SRGBColorSpace } from "three";
import { DISCARD_SCORE_COLORS } from "./three-discard-scores.js";
import { TILE_FEEDBACK_LAYER } from "./three-tile-feedback.js";

const FONT_SIZE = 16;
const ROW_HEIGHT = 22;
const PADDING = 8;
const GAP = 8;
const RESOLUTION = 2;

/** A read-only list in hand-overlay coordinates, anchored at the tile baseline. */
export class ThreeReplayActions {
  update(parent, drawSlot, actions) {
    if (!actions?.length) { this.clear(); return; }
    const label = JSON.stringify(actions.map(({ label, score, tone }) => [label, score, tone]));
    if (label !== this.label) {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      context.font = `600 ${FONT_SIZE * RESOLUTION}px system-ui, sans-serif`;
      const texts = actions.map(({ label, score }) => `${label} ${score}`);
      const width = Math.ceil(Math.max(...texts.map((text) => context.measureText(text).width)) / RESOLUTION) + PADDING * 2;
      const height = actions.length * ROW_HEIGHT + PADDING * 2;
      canvas.width = width * RESOLUTION;
      canvas.height = height * RESOLUTION;
      context.fillStyle = "rgba(13, 35, 30, 0.94)";
      context.beginPath();
      context.roundRect(0, 0, canvas.width, canvas.height, 8 * RESOLUTION);
      context.fill();
      context.font = `600 ${FONT_SIZE * RESOLUTION}px system-ui, sans-serif`;
      context.textAlign = "left";
      context.textBaseline = "middle";
      actions.forEach(({ tone }, index) => {
        context.fillStyle = DISCARD_SCORE_COLORS[tone] ?? DISCARD_SCORE_COLORS.other;
        context.fillText(texts[index], PADDING * RESOLUTION,
          (PADDING + (index + .5) * ROW_HEIGHT) * RESOLUTION);
      });
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      const material = new SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, toneMapped: false });
      if (!this.sprite) {
        this.sprite = new Sprite(material);
        this.sprite.name = "replay-action-scores";
        this.sprite.layers.set(TILE_FEEDBACK_LAYER);
        this.sprite.center.set(0, 0);
        this.sprite.raycast = () => {};
        this.sprite.renderOrder = 100;
      } else {
        this.disposeMaterial();
        this.sprite.material = material;
      }
      this.sprite.scale.set(width, height, 1);
      this.label = label;
    }
    this.sprite.position.set(drawSlot.x + drawSlot.tileWidth / 2 + GAP,
      drawSlot.y - drawSlot.tileHeight / 2, 1);
    if (this.sprite.parent !== parent) parent.add(this.sprite);
  }

  disposeMaterial() {
    this.sprite?.material.map.dispose();
    this.sprite?.material.dispose();
  }

  clear() {
    this.sprite?.removeFromParent();
    this.disposeMaterial();
    this.sprite = undefined;
    this.label = undefined;
  }
}
