import { MAHJONG_VIEWPORT } from "../ui/shared/fixed-viewport.js";

const WINDOW_FRAMES = 120;
const TARGET_FRAME_MS = 1000 / 60;
const SLOW_FRAME_MS = 25;
const GPU_SAMPLE_INTERVAL = 4;
const MIN_GPU_SAMPLES = 12;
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
      samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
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
  constructor(gl) {
    this.timer = new GpuFrameTimer(gl);
    this.maxWidth = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE),
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    );
    this.levels = [];
    this.level = 0;
    this.ceiling = 0;
    this.nextLevel = null;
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
      this.ceiling = levels.length - 1;
      this.resetMeasurements();
    }
    return this.levels[this.level];
  }

  clearSamples() {
    this.frameCount = 0;
    this.frameTime = 0;
    this.slowFrames = 0;
    this.gpuSamples.length = 0;
    this.timer.clear();
  }

  resetMeasurements() {
    this.nextLevel = null;
    this.fastWindows = 0;
    this.slowWindows = 0;
    this.clearSamples();
  }

  beginFrame(interval) {
    if (this.ceiling === 0 || this.nextLevel !== null || interval === null)
      return null;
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
    const {
      frameCount,
      frameTime,
      slowFrames,
      gpuSamples,
      level,
      ceiling,
      levels,
    } = this;
    const slowShare = slowFrames / frameCount;
    const meanFrame = frameTime / frameCount;
    gpuSamples.sort((a, b) => a - b);
    const gpuP90 =
      gpuSamples.length >= MIN_GPU_SAMPLES
        ? gpuSamples[Math.ceil(gpuSamples.length * 0.9) - 1]
        : null;
    const busy =
      slowShare > 0.12 ||
      meanFrame > TARGET_FRAME_MS * 1.1 ||
      (gpuP90 !== null && gpuP90 > 13);
    this.slowWindows = busy ? this.slowWindows + 1 : 0;

    if (level > 0 && this.slowWindows >= 2) {
      this.nextLevel = level - 1;
      this.ceiling = this.nextLevel;
    } else if (level < ceiling) {
      const areaFactor =
        (levels[level + 1].pixelRatio / levels[level].pixelRatio) ** 2;
      const hasSmoothFrames = meanFrame <= TARGET_FRAME_MS * 1.05;
      const projectedHeadroom =
        hasSmoothFrames &&
        slowShare <= 0.05 &&
        gpuP90 !== null &&
        gpuP90 * areaFactor <= 10;
      // Geometry and shadow work do not scale with the output pixel count.
      // Let sustained headroom at the current level qualify for a measured trial.
      const sustainedHeadroom =
        hasSmoothFrames &&
        slowShare <= 0.02 &&
        (gpuP90 === null || gpuP90 <= 10);
      this.fastWindows = sustainedHeadroom ? this.fastWindows + 1 : 0;
      if (projectedHeadroom || this.fastWindows >= 2)
        this.nextLevel = level + 1;
    }
    this.clearSamples();
  }

  applyPending() {
    if (this.nextLevel === null) return null;
    this.level = this.nextLevel;
    this.resetMeasurements();
    return this.levels[this.level];
  }
}
