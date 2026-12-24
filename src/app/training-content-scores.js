import { skillEstimateMean, validSkillAnalysis } from "../game/career/content-score.js";
import { estimateCareerContentScore } from "../runtime/workers/career-skill-client.js";
import { loadMahjongPaipu, setMahjongPaipuContentScore } from "../storage/paipu-store.js";

// Write the replay first. An interrupted estimate can resume from its own
// observations even after a rematch replaces the training save.
export function createTrainingContentScores({
  estimate = estimateCareerContentScore,
  load = loadMahjongPaipu,
  setScore = setMahjongPaipuContentScore,
  onSaved,
}) {
  const pending = new Map();
  let queue = Promise.resolve();
  function prepare(id, skill) {
    if (pending.has(id)) return pending.get(id);
    const task = queue.then(async () => {
      const evidence = skill ?? (await load(id))?.pendingSkill;
      if (!validSkillAnalysis(evidence) || !evidence?.observations.length) return;
      const score = skillEstimateMean(evidence, await estimate(evidence.observations));
      if (score !== null && await setScore(id, score)) await onSaved?.();
    }).catch((error) => console.warn("Mahjong training score could not be saved", error))
      .finally(() => pending.delete(id));
    pending.set(id, task);
    queue = task;
    return task;
  }
  return { prepare };
}
