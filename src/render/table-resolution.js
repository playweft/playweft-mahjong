import { MAHJONG_VIEWPORT } from "../ui/shared/fixed-viewport.js";

const WINDOW_FRAMES = 120;
const SLOW_FRAME_MS = 25;
const GPU_SAMPLE_INTERVAL = 4;
const MIN_GPU_SAMPLES = 12;
const GPU_BUDGET_MS = 13;
const GPU_HEADROOM_MS = 10;
const REQUIRED_WINDOWS = 2;
const INITIAL_RETRY_MS = 10_000;
const MAX_RETRY_MS = 60_000;
const HD_PIXEL_RATIO = 1920 / MAHJONG_VIEWPORT.width;
const MIN_ANTIALIAS_PIXEL_RATIO = 1600 / MAHJONG_VIEWPORT.width;

export function tableResolutionLevels(
  viewportScale,
  devicePixelRatio,
  maxWidth = Infinity,
) {
  const dpr = devicePixelRatio || 1;
  const maxRatio = maxWidth / MAHJONG_VIEWPORT.width;
  const baseline = Math.min(dpr, 2.5, maxRatio);
  const requested = Math.min(viewportScale * dpr, 2, maxRatio);
  // A 16×9 step keeps the two buffers the same integer size at fractional scales.
  const target = Math.floor(requested * 80 + 1e-6) / 80;
  const levels = [baseline];
  for (const candidate of [Math.min(HD_PIXEL_RATIO, target), target]) {
    if (candidate >= levels.at(-1) * 1.08) levels.push(candidate);
  }
  return levels;
}

function tableQualityLevels(viewportScale, devicePixelRatio, maxWidth) {
  const visibleRatio = viewportScale * (devicePixelRatio || 1);
  const levels = [];
  let antialias = false;
  for (const pixelRatio of tableResolutionLevels(
    viewportScale,
    devicePixelRatio,
    maxWidth,
  )) {
    levels.push({ pixelRatio, antialias });
    if (
      !antialias &&
      Math.min(pixelRatio, visibleRatio) >= MIN_ANTIALIAS_PIXEL_RATIO
    ) {
      // Try AA separately so a slow trial can keep the same render resolution.
      antialias = true;
      levels.push({ pixelRatio, antialias });
    }
  }
  return levels;
}

class GpuFrameTimer {
  constructor(gl) {
    this.gl = gl;
    this.extension = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    this.pending = [];
  }

  begin() {
    if (!this.extension || this.pending.length >= 4) return null;
    const query = this.gl.createQuery();
    if (query) this.gl.beginQuery(this.extension.TIME_ELAPSED_EXT, query);
    return query;
  }

  end(query) {
    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.pending.push(query);
  }

  collect(samples) {
    const { gl, extension, pending } = this;
    if (!pending.length) return;
    if (gl.getParameter(extension.GPU_DISJOINT_EXT)) {
      samples.length = 0;
      this.clear();
      return;
    }
    while (
      pending.length &&
      gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)
    ) {
      const query = pending.shift();
      const duration = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      if (Number.isFinite(duration) && duration > 0) samples.push(duration);
      gl.deleteQuery(query);
    }
  }

  clear() {
    for (const query of this.pending) this.gl.deleteQuery(query);
    this.pending.length = 0;
  }
}

/** Measures a bounded number of actual animation frames at each quality level. */
export class TableRenderResolution {
  constructor(gl, { now = () => performance.now() } = {}) {
    this.timer = new GpuFrameTimer(gl);
    this.now = now;
    this.maxWidth = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE),
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    );
    this.levels = [];
    this.level = 0;
    this.retries = new Map();
    this.lastChange = null;
    this.gpuSamples = [];
    this.resetMeasurements();
  }

  configure(viewportScale, devicePixelRatio) {
    const levels = tableQualityLevels(
      viewportScale,
      devicePixelRatio,
      this.maxWidth,
    );
    if (
      levels.length !== this.levels.length ||
      levels.some(
        ({ pixelRatio, antialias }, index) =>
          pixelRatio !== this.levels[index].pixelRatio ||
          antialias !== this.levels[index].antialias,
      )
    ) {
      this.levels = levels;
      this.level = 0;
      this.retries.clear();
      this.resetMeasurements();
    }
    return this.levels[this.level];
  }

  clearSamples() {
    this.frameCount = 0;
    this.windowStartedAt = 0;
    this.frameTime = 0;
    this.slowFrames = 0;
    this.gpuSamples.length = 0;
    this.timer.clear();
  }

  resetMeasurements() {
    this.pendingChange = null;
    this.headroomWindows = 0;
    this.overBudgetWindows = 0;
    this.stableWindows = 0;
    this.clearSamples();
  }

  beginFrame(interval) {
    if (!this.timer.extension || this.levels.length < 2 || this.pendingChange || interval === null)
      return null;
    if (this.frameCount === 0) this.windowStartedAt = this.now();
    this.frameCount += 1;
    this.frameTime += interval;
    if (interval > SLOW_FRAME_MS) this.slowFrames += 1;
    if (this.frameCount % GPU_SAMPLE_INTERVAL !== 0) return null;
    this.timer.collect(this.gpuSamples);
    if (this.frameCount < WINDOW_FRAMES) return this.timer.begin();
    this.finishWindow();
    return null;
  }

  endFrame(query) {
    if (query) this.timer.end(query);
  }

  finishWindow() {
    const { frameCount, frameTime, slowFrames, gpuSamples, level } = this;
    gpuSamples.sort((a, b) => a - b);
    const gpuP90Ms =
      gpuSamples.length >= MIN_GPU_SAMPLES
        ? gpuSamples[Math.ceil(gpuSamples.length * 0.9) - 1]
        : null;
    const overBudget = gpuP90Ms !== null && gpuP90Ms > GPU_BUDGET_MS;
    const retryAt = this.retries.get(level + 1)?.retryAt ?? 0;
    const hasHeadroom = gpuP90Ms !== null && gpuP90Ms < GPU_HEADROOM_MS &&
      this.windowStartedAt >= retryAt;
    this.overBudgetWindows = overBudget ? this.overBudgetWindows + 1 : 0;
    this.headroomWindows = hasHeadroom ? this.headroomWindows + 1 : 0;
    this.stableWindows = gpuP90Ms !== null && !overBudget ? this.stableWindows + 1 : 0;
    if (this.stableWindows >= REQUIRED_WINDOWS) this.retries.delete(level);

    const lower = level > 0 && this.overBudgetWindows >= REQUIRED_WINDOWS;
    const raise = level < this.levels.length - 1 && this.headroomWindows >= REQUIRED_WINDOWS;
    if (lower || raise) {
      this.pendingChange = {
        level: lower ? level - 1 : level + 1,
        reason: lower ? "gpu-over-budget" : "gpu-headroom",
        thresholdMs: lower ? GPU_BUDGET_MS : GPU_HEADROOM_MS,
        gpuP90Ms,
        gpuSampleCount: gpuSamples.length,
        meanFrameMs: frameTime / frameCount,
        slowFrameShare: slowFrames / frameCount,
      };
    }
    this.clearSamples();
  }

  applyPending() {
    if (!this.pendingChange) return null;
    const { level: nextLevel, ...measurement } = this.pendingChange;
    const previousLevel = this.level;
    const changedAt = this.now();
    let cooldownMs = 0;
    if (nextLevel < previousLevel) {
      const lastCooldown = this.retries.get(previousLevel)?.cooldownMs;
      cooldownMs = lastCooldown ? Math.min(lastCooldown * 2, MAX_RETRY_MS) : INITIAL_RETRY_MS;
      this.retries.set(previousLevel, { cooldownMs, retryAt: changedAt + cooldownMs });
    }
    this.level = nextLevel;
    this.lastChange = {
      ...measurement,
      from: this.levels[previousLevel],
      to: this.levels[nextLevel],
      changedAt,
      cooldownMs,
    };
    this.resetMeasurements();
    return this.levels[this.level];
  }
}
