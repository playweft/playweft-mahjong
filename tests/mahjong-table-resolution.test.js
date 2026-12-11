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

function sampleFrames(resolution, { interval = 1000 / 60, count = 120 } = {}) {
  for (let index = 0; index < count; index += 1) {
    resolution.endFrame(resolution.beginFrame(interval));
  }
}

test("browsers without GPU timing stay at the baseline quality", () => {
  const resolution = new TableRenderResolution(fakeGl());
  assert.equal(resolution.configure(2, 1).pixelRatio, 1);
  sampleFrames(resolution, { count: 240 });
  assert.equal(resolution.applyPending(), null);
  sampleFrames(resolution, { interval: 33, count: 240 });
  assert.equal(resolution.applyPending(), null);
  assert.equal(resolution.lastChange, null);
});

test("quality decisions require consecutive valid GPU windows outside the thresholds", () => {
  let gpuMs = 9;
  const gl = fakeGl(() => gpuMs);
  const resolution = new TableRenderResolution(gl);
  resolution.configure(1.5, 1);
  sampleFrames(resolution);
  assert.equal(resolution.applyPending(), null);
  gpuMs = 10;
  sampleFrames(resolution, { count: 240 });
  assert.equal(resolution.applyPending(), null);
  gpuMs = 9;
  sampleFrames(resolution, { count: 240 });
  assert.equal(resolution.applyPending().pixelRatio, 1.5);

  gpuMs = 14;
  sampleFrames(resolution);
  assert.equal(resolution.applyPending(), null);
  gpuMs = 0;
  sampleFrames(resolution);
  assert.equal(resolution.applyPending(), null);
  gpuMs = 14;
  sampleFrames(resolution);
  assert.equal(resolution.applyPending(), null);
  gpuMs = 13;
  sampleFrames(resolution, { count: 240 });
  assert.equal(resolution.applyPending(), null);
  gpuMs = 14;
  sampleFrames(resolution);
  assert.equal(resolution.applyPending(), null);
  sampleFrames(resolution);
  assert.equal(resolution.applyPending().pixelRatio, 1);
  assert.equal(resolution.lastChange.reason, "gpu-over-budget");
  assert.equal(resolution.lastChange.gpuP90Ms, 14);
  assert.equal(resolution.lastChange.thresholdMs, 13);
  assert.equal(gl.queries.size, 0);
});

test("HD antialiasing recovers at the same resolution and backs off longer after a failed retry", () => {
  let gpuMs = 4;
  let now = 0;
  const resolution = new TableRenderResolution(fakeGl(() => gpuMs), { now: () => now });
  const withoutAA = { pixelRatio: 2, antialias: false };
  const withAA = { pixelRatio: 2, antialias: true };
  assert.deepEqual(resolution.configure(1, 2), withoutAA);
  sampleFrames(resolution, { count: 240 });
  assert.deepEqual(resolution.applyPending(), withAA);
  gpuMs = 11;
  sampleFrames(resolution, { interval: 33, count: 240 });
  assert.equal(resolution.applyPending(), null);
  assert.deepEqual(resolution.configure(1, 2), withAA);

  gpuMs = 14;
  sampleFrames(resolution, { interval: 33, count: 240 });
  now = 100;
  assert.deepEqual(resolution.applyPending(), withoutAA);
  assert.equal(resolution.lastChange.cooldownMs, 10_000);
  assert.equal(resolution.lastChange.meanFrameMs, 33);
  assert.equal(resolution.lastChange.slowFrameShare, 1);

  gpuMs = 4;
  resolution.resetMeasurements();
  assert.deepEqual(resolution.configure(1, 2), withoutAA);
  now = 10_099;
  sampleFrames(resolution, { count: 241 });
  now = 10_100;
  sampleFrames(resolution, { count: 119 + 120 });
  assert.equal(resolution.applyPending(), null);
  sampleFrames(resolution);
  assert.deepEqual(resolution.applyPending(), withAA);
  assert.equal(resolution.lastChange.reason, "gpu-headroom");

  gpuMs = 14;
  sampleFrames(resolution, { count: 240 });
  assert.deepEqual(resolution.applyPending(), withoutAA);
  assert.equal(resolution.lastChange.cooldownMs, 20_000);
  gpuMs = 4;
  now += 10_000;
  sampleFrames(resolution, { count: 240 });
  assert.equal(resolution.applyPending(), null);
  now += 10_000;
  sampleFrames(resolution, { count: 240 });
  assert.deepEqual(resolution.applyPending(), withAA);

  gpuMs = 11;
  sampleFrames(resolution, { count: 240 });
  gpuMs = 14;
  sampleFrames(resolution, { count: 240 });
  assert.deepEqual(resolution.applyPending(), withoutAA);
  assert.equal(resolution.lastChange.cooldownMs, 10_000);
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
