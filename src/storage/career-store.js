import { getGameStorage } from "./game-storage-cache.js";
import { recordReviewSample } from "../game/career/review-samples.js";
import { appendSkillObservation, withSkillEstimate } from "../game/career/content-score.js";
import { careerRecentMatches } from "../game/career/match-history.js";
import {
  CAREER_KEYS, CAREER_AI_VERSION, createCareer, parseCareer,
  hasPendingPlacementResult, hasPendingLeagueResult, hasPendingFinalsResult, settleCareer, finalizeCareerPlacement, isPlacementScoringPending,
} from "../game/career/career.js";

export function createCareerStore(storage = getGameStorage("mahjong")) {
  let activeSlot = null;
  function key(slot) {
    if (!Number.isInteger(slot) || slot < 1 || slot > 3) throw new RangeError("Invalid career slot");
    return CAREER_KEYS[slot - 1];
  }
  function read(slot) { return parseCareer(storage.getItem(key(slot))); }
  function write(slot, career) {
    const next = { ...career, revision: career.revision + 1, updatedAt: Date.now() };
    storage.setItem(key(slot), JSON.stringify(next));
    return next;
  }
  return {
    read, write,
    async remove(slot) {
      const slotKey = key(slot);
      const previous = storage.getItem(slotKey);
      if (previous === null) return;
      storage.removeItem(slotKey);
      try {
        await storage.flush?.();
      } catch (error) {
        // Keep the save available if its deletion was not acknowledged.
        storage.setItem(slotKey, previous);
        throw error;
      }
      if (activeSlot === slot) activeSlot = null;
    },
    get activeSlot() { return activeSlot; },
    activate(slot) {
      key(slot);
      let career = read(slot);
      if (!career) career = write(slot, createCareer());
      const finalized = finalizeCareerPlacement(career);
      if (finalized !== career) career = write(slot, finalized);
      activeSlot = slot;
      return career;
    },
    deactivate() { activeSlot = null; },
    acknowledgePlacementResult() {
      if (!activeSlot) throw new Error("No active career");
      const career = read(activeSlot);
      if (hasPendingPlacementResult(career) && !isPlacementScoringPending(career)) write(activeSlot, { ...career, placementResultSeen: true });
    },
    acknowledgeLeagueResult() {
      if (!activeSlot) throw new Error("No active career");
      const career = read(activeSlot);
      if (hasPendingLeagueResult(career)) write(activeSlot, {
        ...career, pendingLeagueResult: null, recentMatches: careerRecentMatches(career),
      });
    },
    acknowledgeFinalsResult() {
      if (!activeSlot) throw new Error("No active career");
      const career = read(activeSlot);
      if (hasPendingFinalsResult(career)) write(activeSlot, { ...career, finalsResultSeen: true });
    },
    recordSkillEstimate(slot, matchId, result) {
      const career = read(slot);
      if (!career) return;
      const next = withSkillEstimate(career, matchId, result);
      if (next !== career) write(slot, finalizeCareerPlacement(next));
    },
    acknowledgePaipuScore(slot, matchId, score) {
      const career = read(slot);
      if (!career?.pendingPaipuScores?.some((match) => match.matchId === matchId && match.score === score)) return;
      write(slot, { ...career, pendingPaipuScores: career.pendingPaipuScores.filter((match) => match.matchId !== matchId) });
    },
    persistMatch(save, state, evaluation) {
      if (!activeSlot) throw new Error("No active career");
      let career = read(activeSlot);
      if (career.currentMatch && career.currentMatch.matchId !== save.matchId)
        throw new Error("生涯对局与存档不匹配");
      if (career.analysis.matchId !== save.matchId) {
        career.analysis = { matchId: save.matchId, eligible: 0, agreed: 0, unavailable: 0, reviewed: 0, version: CAREER_AI_VERSION };
      }
      career.currentMatch = save;
      if (evaluation?.skillObservation) appendSkillObservation(career.analysis, evaluation.skillObservation);
      if (evaluation?.eligible) {
        career.analysis.eligible += 1;
        career.analysis.agreed += evaluation.agreed ? 1 : 0;
        if (evaluation.review) {
          recordReviewSample(career.analysis, evaluation.review);
        }
      } else if (evaluation?.unavailable) career.analysis.unavailable += 1;
      career = settleCareer(career, state);
      write(activeSlot, career);
      return true;
    },
    clearMatch() {
      if (!activeSlot) return;
      const career = read(activeSlot);
      write(activeSlot, { ...career, currentMatch: null });
    },
  };
}
