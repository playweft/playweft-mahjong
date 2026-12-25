import { estimateCareerContentScore } from "../runtime/workers/career-skill-client.js";
import { careerMatchContentScore, hasCurrentSkillEstimate } from "../game/career/content-score.js";

/** Serializes posterior estimates independently of rule actions and animation. */
export function createCareerProgressController({ careerStore, storage, refreshResult, refreshLobby,
  onMatchContentScore, estimate = estimateCareerContentScore }) {
  let active = true;
  const contentScoreTasks = new Map();
  let contentScoreQueue = Promise.resolve();
  function prepareContentScore(slot, matchId, skill) {
    if (!active || !skill?.observations.length || hasCurrentSkillEstimate(skill)) return Promise.resolve();
    const key = `${slot}:${matchId}:${skill.observations.length}`;
    if (!contentScoreTasks.has(key)) {
      const task = contentScoreQueue.then(() => estimate(skill.observations)).then(async (result) => {
        careerStore.recordSkillEstimate(slot, matchId, result);
        const career = careerStore.read(slot);
        const score = careerMatchContentScore(career, matchId);
        if (score === null) return;
        await storage.flush();
        if (active) {
          if (careerStore.activeSlot === slot && career?.placement?.some((match) => match.matchId === matchId)) {
            refreshResult(careerStore.read(slot));
          }
          refreshLobby?.();
        }
        await onMatchContentScore?.(slot, matchId, score);
      }).catch((error) => console.warn("Mahjong content score could not be estimated", error))
        .finally(() => contentScoreTasks.delete(key));
      contentScoreTasks.set(key, task);
      contentScoreQueue = task;
    }
    return contentScoreTasks.get(key);
  }

  function prepareCareerContentScores(careers, { refreshStale = true } = {}) {
    careers.forEach((career, index) => {
      for (const match of career?.placement ?? []) {
        if (refreshStale || !match.analysis.skill?.estimate) void prepareContentScore(index + 1, match.matchId, match.analysis.skill);
      }
      for (const match of career?.pendingPaipuScores ?? []) void prepareContentScore(index + 1, match.matchId, match.skill);
    });
  }

  async function persistCareerMatch(save, state, evaluation) {
    const slot = careerStore.activeSlot;
    careerStore.persistMatch(save, state, evaluation);
    if (!state?.matchEnded) return;
    // Even the match-ending animation must not wait for score estimation.
    const career = careerStore.read(slot);
    const pending = career.pendingPaipuScores?.find(({ matchId }) => matchId === save.matchId);
    void prepareContentScore(slot, save.matchId, pending?.skill ?? career.analysis.skill);
  }

  return { prepareContentScore, prepareCareerContentScores, persistCareerMatch, flush: () => contentScoreQueue, destroy() { active = false; } };
}
