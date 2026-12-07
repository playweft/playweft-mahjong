import { estimatePrismSkill } from "../../game/career/prism-skill.js";

self.addEventListener("message", ({ data }) => {
  try {
    let result = estimatePrismSkill(data.observations, { warmup: 2000, draws: 4000 });
    if (!result.diagnostics.converged) result = estimatePrismSkill(data.observations, { warmup: 4000, draws: 12000 });
    if (!result.diagnostics.converged) throw new Error("Career skill posterior did not converge");
    self.postMessage({ result: { version: result.version, config: result.config, observations: result.observations,
      score: result.score, diagnostics: result.diagnostics } });
  } catch (error) {
    self.postMessage({ error: error?.message || "Career content score failed" });
  }
});
