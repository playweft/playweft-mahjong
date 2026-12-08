import { estimateCareerContentScore } from "../runtime/workers/career-skill-client.js";
import { hasCurrentSkillEstimate } from "../game/career/content-score.js";

/** Serializes posterior estimates independently of rule actions and animation. */
export function createCareerProgressController({ careerStore, storage, refreshResult, refreshLobby,
  estimate = estimateCareerContentScore }) {
  let active = true;
  const contentScoreTasks = new Map();
  let contentScoreQueue = Promise.resolve();
  function prepareContentScore(slot, matchId, skill) {
    if (!active || !skill?.observations.length || hasCurrentSkillEstimate(skill)) return Promise.resolve();
    const key = `${slot}:${matchId}:${skill.observations.length}`;
    if (!contentScoreTasks.has(key)) {
      const task = contentScoreQueue.then(() => estimate(skill.observations)).then(async (result) => {
        careerStore.recordSkillEstimate(slot, matchId, result);
        await storage.flush();
        if (active) {
          if (careerStore.activeSlot === slot) refreshResult(careerStore.read(slot));
          refreshLobby?.();
        }
      }).catch((error) => console.warn("Mahjong content score could not be estimated", error))
        .finally(() => contentScoreTasks.delete(key));
      contentScoreTasks.set(key, task);
      contentScoreQueue = task;
    }
    return contentScoreTasks.get(key);
  }

  function prepareCareerContentScores(careers) {
    careers.forEach((career, index) => {
      for (const match of career?.placement ?? []) void prepareContentScore(index + 1, match.matchId, match.analysis.skill);
    });
  }

  async function persistCareerMatch(save, state, evaluation) {
    const slot = careerStore.activeSlot;
    careerStore.persistMatch(save, state, evaluation);
    if (!state?.matchEnded) return;
    // Even the match-ending animation must not wait for posterior sampling.
    void prepareContentScore(slot, save.matchId, careerStore.read(slot).analysis.skill);
  }

  return { prepareContentScore, prepareCareerContentScores, persistCareerMatch, flush: () => contentScoreQueue, destroy() { active = false; } };
}
