import { skillEstimateMean, validatedContentScore, validSkillAnalysis } from "../game/career/content-score.js";
import { PRISM_SKILL_VERSION } from "../game/career/prism-skill.js";
import { estimateCareerContentScore, reestimateReplayScore } from "../runtime/workers/career-skill-client.js";
import { loadMahjongPaipu, setMahjongPaipuContentScore } from "../storage/paipu-store.js";

// Serialize background work across replays, independent of the visible replay engine.
export function createPaipuContentScores({
  estimate = estimateCareerContentScore,
  reviewReplay = reestimateReplayScore,
  load = loadMahjongPaipu,
  setScore = setMahjongPaipuContentScore,
  findSkill,
  onSaved,
}) {
  const pending = new Map();
  let queue = Promise.resolve();

  function enqueue(id, calculate) {
    if (pending.has(id)) return pending.get(id);
    const task = queue.then(async () => {
      const score = await calculate();
      if (score === null || !await setScore(id, score)) return;
      await onSaved?.();
    }).catch((error) => console.warn("Mahjong replay score could not be updated", error))
      .finally(() => pending.delete(id));
    pending.set(id, task);
    queue = task;
    return task;
  }

  async function fromEvidence(skill) {
    if (!validSkillAnalysis(skill) || !skill?.observations.length) return null;
    return skillEstimateMean(skill, await estimate(skill.observations));
  }

  // A rematch may already have replaced the training save.
  function prepare(id, skill) {
    return enqueue(id, async () => fromEvidence(skill ?? (await load(id))?.pendingSkill));
  }

  function rescore(record) {
    if (!Number.isFinite(record.contentScore) || record.contentScoreVersion === PRISM_SKILL_VERSION) return;
    return enqueue(record.id, async () => {
      // Recheck after queueing: another view or a pending placement may have updated the score.
      const saved = await load(record.id);
      if (!Number.isFinite(saved?.contentScore) || saved.contentScoreVersion === PRISM_SKILL_VERSION) return null;
      const skill = saved.pendingSkill ?? (saved.lobbyMode === "training" ? null : findSkill?.(saved.id));
      if (skill?.observations.length) return fromEvidence(skill);
      const result = await reviewReplay(saved);
      return validatedContentScore(result);
    });
  }

  return { prepare, rescore };
}
