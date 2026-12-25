import { estimatePrismSkill } from "../../game/career/course-score.js";

self.addEventListener("message", async ({ data }) => {
  try {
    let observations = data.observations;
    if (data.record) {
      const { reviewRecordedMatch } = await import("./recorded-match-review.js");
      observations = await reviewRecordedMatch(data.record, data.resources);
    }
    self.postMessage({ result: estimatePrismSkill(observations) });
  } catch (error) {
    self.postMessage({ error: error?.message || "Career content score failed" });
  }
});
