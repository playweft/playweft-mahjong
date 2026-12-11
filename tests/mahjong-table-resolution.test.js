import assert from "node:assert/strict";
import test from "node:test";
import { TableRenderResolution, tableResolutionLevels } from "../src/render/table-resolution.js";
import { ThreeAnimationController } from "../src/render/three-animation-controller.js";

test("adaptive targets follow the displayed pixels, preserving the baseline on small or HiDPI screens", () => {
  assert.deepEqual(tableResolutionLevels(390 / 720, 3), [2.5]);
  assert.deepEqual(tableResolutionLevels(1, 1), [1]);
  assert.deepEqual(tableResolutionLevels(1.5, 1), [1, 1.5]);
  assert.deepEqual(tableResolutionLevels(3, 1), [1, 1.5, 2]);
  assert.deepEqual(tableResolutionLevels(2, 2.5), [2.5]);
  assert.deepEqual(tableResolutionLevels(2, 1, 2048), [1, 1.5]);
});

function fakeGl(gpuTime) {
  const queries = new Set();
  return {
    queries,
    getExtension: () => gpuTime ? { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 } : null,
    getParameter: (parameter) => parameter === 2 ? false : 8192,
    createQuery() {
      const query = {};
      queries.add(query);
      return query;
    },
    beginQuery(_target, query) { query.duration = gpuTime() * 1e6; },
    endQuery() {},
    getQueryParameter: (query, parameter) => parameter === 3 ? true : query.duration,
    deleteQuery: (query) => queries.delete(query),
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
  };
}

function sampleWindow(resolution, interval = 1000 / 60) {
  for (let index = 0; index < 120; index += 1) {
    resolution.endFrame(resolution.beginFrame(interval));
  }
}

test("frame-only detection trials one level and backs off when sustained frame times rise", () => {
  const resolution = new TableRenderResolution(fakeGl());
  assert.equal(resolution.configure(2, 1).pixelRatio, 1);
  sampleWindow(resolution);
  assert.equal(resolution.applyPending(), null);
  sampleWindow(resolution);
  assert.equal(resolution.configure(2, 1).pixelRatio, 1);
  assert.equal(resolution.applyPending().pixelRatio, 1.5);
  sampleWindow(resolution, 20);
  assert.equal(resolution.applyPending(), null);
  sampleWindow(resolution, 20);
  assert.equal(resolution.applyPending().pixelRatio, 1);
  sampleWindow(resolution);
  sampleWindow(resolution);
  assert.equal(resolution.applyPending(), null);
  assert.equal(resolution.configure(1.5, 1).pixelRatio, 1);
  sampleWindow(resolution);
  sampleWindow(resolution);
  assert.equal(resolution.applyPending().pixelRatio, 1.5);
});

test("GPU timing checks the projected pixel cost, then monitors the actual trial", () => {
  let gpuMs = 6;
  const gl = fakeGl(() => gpuMs);
  const resolution = new TableRenderResolution(gl);
  resolution.configure(1.5, 1);
  sampleWindow(resolution);
  assert.equal(resolution.applyPending(), null);
  gpuMs = 3;
  sampleWindow(resolution);
  assert.equal(resolution.applyPending().pixelRatio, 1.5);
  gpuMs = 14;
  sampleWindow(resolution);
  assert.equal(resolution.applyPending(), null);
  sampleWindow(resolution);
  assert.equal(resolution.applyPending().pixelRatio, 1);
  assert.equal(gl.queries.size, 0);
  resolution.configure(2, 1);
  gpuMs = 8;
  sampleWindow(resolution);
  assert.equal(resolution.applyPending(), null);
  sampleWindow(resolution);
  assert.equal(resolution.applyPending().pixelRatio, 1.5);
});

test("HD antialiasing trials and backs off independently of the pixel ratio", () => {
  const resolution = new TableRenderResolution(fakeGl(() => 4));
  assert.deepEqual(resolution.configure(1, 2), { pixelRatio: 2, antialias: false });
  sampleWindow(resolution);
  assert.deepEqual(resolution.applyPending(), { pixelRatio: 2, antialias: true });
  sampleWindow(resolution, 33);
  sampleWindow(resolution, 33);
  assert.deepEqual(resolution.applyPending(), { pixelRatio: 2, antialias: false });
  sampleWindow(resolution);
  assert.equal(resolution.applyPending(), null);
  assert.deepEqual(resolution.configure(0.3, 3), { pixelRatio: 2.5, antialias: false });
  sampleWindow(resolution);
  assert.equal(resolution.applyPending(), null);
});

test("frame timing skips idle gaps and repeating effects while counting animation stalls", () => {
  const intervals = [];
  let now = 0;
  const animations = new ThreeAnimationController((_shadow, interval) => intervals.push(interval), {
    now: () => now, requestFrame: () => 1, cancelFrame() {},
  });
  const tick = (time) => animations.tick(now = time);
  animations.play({ id: "glow", duration: 100, repeat: true });
  tick(16);
  tick(32);
  animations.play({ id: "draw", duration: 100 });
  tick(48);
  tick(92);
  animations.cancel("draw");
  now = 164;
  animations.play({ id: "discard", duration: 50 });
  tick(180);
  tick(196);
  assert.deepEqual(intervals, [null, null, null, 44, null, 16]);
});
