import { CanvasTexture, Sprite, SpriteMaterial, SRGBColorSpace } from "three";
import { TILE_SIZE } from "./three-layout.js";
import { TILE_FEEDBACK_LAYER } from "./three-tile-feedback.js";

export const DISCARD_SCORE_COLORS = Object.freeze({
  matched: "#b8e2bd",
  best: "#f3dfa4",
  chosen: "#efb3ac",
  other: "#aab4ae",
});

const SCORE_TOP_OFFSET = 3; // Pixels in the 1280 × 720 game viewport.

/** Badges belong to their physical tile, including during draw animations. */
export class ThreeDiscardScores {
  constructor() {
    this.badges = new Map();
    this.materials = new Map();
  }

  material(lines) {
    const label = lines.map(({ text, tone }) => `${tone}:${text}`).join("\n");
    if (this.materials.has(label)) return this.materials.get(label);
    const multiline = lines.length > 1;
    const canvas = document.createElement("canvas");
    canvas.width = multiline ? 192 : 160;
    canvas.height = multiline ? 24 + lines.length * 68 : 96;
    const context = canvas.getContext("2d");
    context.fillStyle = "rgba(13, 35, 30, 0.94)";
    context.beginPath();
    context.roundRect(2, 2, canvas.width - 4, canvas.height - 4, 16);
    context.fill();
    context.font = `600 ${multiline ? 54 : 62}px system-ui, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    lines.forEach(({ text, tone }, index) => {
      context.fillStyle =
        DISCARD_SCORE_COLORS[tone] ?? DISCARD_SCORE_COLORS.other;
      context.fillText(
        text,
        canvas.width / 2,
        multiline ? 46 + index * 68 : 49,
      );
    });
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
    for (const {
      tileId,
      score,
      riichiScore,
      kanScore,
      scoreTone = "other",
      riichiTone = "other",
      kanTone = "other",
    } of scores ?? []) {
      const hasRiichi = Number.isFinite(riichiScore);
      const hasKan = Number.isFinite(kanScore);
      const lines = [];
      if (hasKan) lines.push({ text: `k${kanScore}`, tone: kanTone });
      if (hasRiichi) lines.push({ text: `r${riichiScore}`, tone: riichiTone });
      if (Number.isFinite(score))
        lines.push({
          text: String(score),
          tone: scoreTone,
        });
      if (!lines.length) continue;
      const tile = records.get(Number(tileId))?.tile;
      if (!tile || !activeIds.has(Number(tileId))) continue;
      active.add(Number(tileId));
      let badge = this.badges.get(Number(tileId));
      if (!badge) {
        badge = new Sprite(this.material(lines));
        badge.name = "replay-discard-score";
        badge.layers.set(TILE_FEEDBACK_LAYER);
        badge.raycast = () => {};
        badge.renderOrder = 100;
        this.badges.set(Number(tileId), badge);
      }
      badge.material = this.material(lines);
      const width = TILE_SIZE.width * (lines.length > 1 ? 0.76 : 0.66);
      const height = TILE_SIZE.height * (lines.length > 1 ? 0.46 + (lines.length - 2) * 0.18 : 0.28);
      badge.scale.set(width, height, 1);
      // The local rack uses an orthographic camera. Its tile is tilted, but a
      // Sprite stays camera-facing: align the badge's top in projected space.
      const cosine = Math.cos(tile.rotation.x), sine = Math.sin(tile.rotation.x);
      const tileTop = TILE_SIZE.height / 2 * Math.abs(cosine) + TILE_SIZE.depth / 2 * Math.abs(sine);
      const z = TILE_SIZE.depth / 2 + 0.03;
      const y = (tileTop + SCORE_TOP_OFFSET / tile.scale.y - height / 2 + z * sine) / cosine;
      badge.position.set(
        TILE_SIZE.width * 0.47 - width / 2,
        y,
        z,
      );
      if (badge.parent !== tile) tile.add(badge);
    }
    for (const [id, badge] of this.badges) {
      if (active.has(id)) continue;
      badge.removeFromParent();
      this.badges.delete(id);
    }
    const used = new Set(
      [...this.badges.values()].map((badge) => badge.material),
    );
    for (const [label, material] of this.materials) {
      if (used.has(material)) continue;
      material.map.dispose();
      material.dispose();
      this.materials.delete(label);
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
