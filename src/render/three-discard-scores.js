import { CanvasTexture, Sprite, SpriteMaterial, SRGBColorSpace } from "three";
import { TILE_SIZE } from "./three-layout.js";
import { TILE_FEEDBACK_LAYER } from "./three-tile-feedback.js";

/** Badges belong to their physical tile, including during draw animations. */
export class ThreeDiscardScores {
  constructor() {
    this.badges = new Map();
    this.materials = new Map();
  }

  material(score) {
    const label = String(score);
    if (this.materials.has(label)) return this.materials.get(label);
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 96;
    const context = canvas.getContext("2d");
    context.fillStyle = "rgba(13, 35, 30, 0.94)";
    context.beginPath();
    context.roundRect(2, 2, 156, 92, 16);
    context.fill();
    context.fillStyle = "#fff0c9";
    context.font = "600 62px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(label, 80, 49);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const material = new SpriteMaterial({
      map: texture,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.materials.set(label, material);
    return material;
  }

  update(records, activeIds, scores) {
    const active = new Set();
    for (const { tileId, score } of scores ?? []) {
      if (!Number.isFinite(score)) continue;
      const tile = records.get(Number(tileId))?.tile;
      if (!tile || !activeIds.has(Number(tileId))) continue;
      active.add(Number(tileId));
      let badge = this.badges.get(Number(tileId));
      if (!badge) {
        badge = new Sprite(this.material(score));
        badge.name = "replay-discard-score";
        badge.layers.set(TILE_FEEDBACK_LAYER);
        badge.raycast = () => {};
        badge.renderOrder = 100;
        badge.scale.set(TILE_SIZE.width * 0.66, TILE_SIZE.height * 0.28, 1);
        badge.position.set(
          TILE_SIZE.width * 0.14,
          TILE_SIZE.height * 0.35,
          TILE_SIZE.depth / 2 + 0.03,
        );
        this.badges.set(Number(tileId), badge);
      }
      badge.material = this.material(score);
      if (badge.parent !== tile) tile.add(badge);
    }
    for (const [id, badge] of this.badges) {
      if (active.has(id)) continue;
      badge.removeFromParent();
      this.badges.delete(id);
    }
  }

  clear() {
    for (const badge of this.badges.values()) badge.removeFromParent();
    this.badges.clear();
    for (const material of this.materials.values()) {
      material.map.dispose();
      material.dispose();
    }
    this.materials.clear();
  }
}
