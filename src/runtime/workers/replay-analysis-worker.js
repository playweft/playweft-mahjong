import { createPrismPolicy } from "../prism-webgpu.js";
import { replayAnalysisScores } from "../../game/replay/ai-analysis.js";

const policy = createPrismPolicy();
self.addEventListener("message", async ({ data: { id, observation } }) => {
  try {
    const result = await policy.evaluate(observation.request);
    if (!result) throw new Error("AI analysis is unavailable");
    self.postMessage({ id, scores: replayAnalysisScores(observation, result.scores) });
  } catch (error) {
    self.postMessage({ id, error: error?.message || "AI analysis failed" });
  }
});
