import assert from "node:assert/strict";
import test from "node:test";
import { Texture } from "three";
import { ThreeAnimationController } from "../src/render/three-animation-controller.js";
import { ThreeTileFactory } from "../src/render/three-tile-factory.js";

test("an outgoing match fades independently and restores the underlying feedback", () => {
  const animations = new ThreeAnimationController(() => {}, {
    now: () => 0,
    requestFrame: () => 1,
    cancelFrame() {},
  });
  const factory = new ThreeTileFactory(new Texture());
  try {
    const outgoing = factory.create({ type: 5, highlight: "match" });
    const grayRiverTile = factory.create({
      type: 5,
      highlight: "match",
      tsumogiri: true,
    });
    const incoming = factory.create({ type: 6 });
    const { mesh: oldMesh } = outgoing.userData.feedback;
    const { mesh: grayMesh } = grayRiverTile.userData.feedback;
    factory.setMatchHighlightProgress(0.5);
    const initialOpacity = oldMesh.material.uniforms.matchOpacity.value;
    factory.setMatchHighlight(outgoing, false, animations);
    factory.setMatchHighlight(grayRiverTile, false, animations);
    factory.setMatchHighlight(incoming, true);
    factory.setMatchHighlightProgress(0);
    assert.equal(oldMesh.material.uniforms.matchOpacity.value, initialOpacity);
    assert.equal(grayMesh.material.uniforms.tsumogiriOpacity.value, 0);
    assert.equal(
      incoming.userData.feedback.mesh.material.uniforms.matchOpacity.value,
      0,
    );

    animations.tick(35);
    assert.equal(oldMesh.material.uniforms.matchOpacity.value, initialOpacity * 0.84375);
    animations.tick(70);
    assert.equal(oldMesh.visible, true);
    assert.equal(
      oldMesh.material.uniforms.matchOpacity.value,
      initialOpacity / 2,
    );
    assert.equal(grayMesh.material.uniforms.tsumogiriOpacity.value, 0.08);
    factory.setMatchHighlight(grayRiverTile, true);

    animations.tick(140);
    assert.equal(oldMesh.visible, false);
    assert.equal(oldMesh.material.uniforms.matchOpacity.value, 0);
    assert.equal(grayMesh.visible, true);
    assert.equal(grayMesh.material.uniforms.matchOpacity.value, 0);
  } finally {
    factory.destroy();
    animations.destroy();
  }
});
