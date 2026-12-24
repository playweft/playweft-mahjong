import { appendSkillObservation } from "../game/career/content-score.js";
import { appendMahjongSoloAction, MAHJONG_SOLO_CHECKPOINT_VERSION, MAHJONG_SOLO_ENGINE_CHECKPOINT_VERSION, setMahjongSoloCheckpoint } from "../game/replay/solo-save.js";
import { clearMahjongSoloSave, writeMahjongSoloSave } from "../storage/solo-save.js";

/** Keeps local-match persistence separate from the action and UI lifecycles. */
export function createMahjongSoloSaveController({
  initialSave,
  isTraining = () => false,
  writeSave = writeMahjongSoloSave,
  clearSave = clearMahjongSoloSave,
  humanId,
  getThemeController,
  saveCompletedPaipu,
}) {
  let save = initialSave;
  let saveGeneration = 0;
  const pendingEvaluations = new Map();

  function get() {
    return save;
  }

  function set(next) {
    if (save?.matchId !== next?.matchId) saveGeneration += 1;
    save = next;
  }

  function write(next = save, state, evaluation) {
    if (next && isTraining() && evaluation?.skillObservation) {
      const skill = next.trainingSkill;
      const analysis = { skill: skill && { ...skill, observations: [...skill.observations] } };
      appendSkillObservation(analysis, evaluation.skillObservation);
      next = { ...next, trainingSkill: analysis.skill };
    }
    set(next);
    if (next) return writeSave(next, state, evaluation);
  }

  function clear() {
    saveGeneration += 1;
    clearSave();
    save = null;
  }

  function deferEvaluation(evaluation, matchId, generation) {
    const task = Promise.resolve(evaluation)
      .catch(() => ({ unavailable: true }))
      .then((result) => {
        if (!result || saveGeneration !== generation || save?.matchId !== matchId) return;
        // Use the latest journal, never the older snapshot whose move was reviewed.
        if (isTraining() && !result.skillObservation) return;
        return write(save, undefined, result);
      })
      .catch((error) => console.warn("Mahjong decision evaluation could not be saved", error))
      .finally(() => pendingEvaluations.delete(task));
    pendingEvaluations.set(task, generation);
  }

  async function flushEvaluations() {
    const generation = saveGeneration;
    let pending;
    do {
      pending = [...pendingEvaluations].filter(([, owner]) => owner === generation).map(([task]) => task);
      await Promise.all(pending);
    } while (pending.length);
  }

  async function persistAcceptedAction(action, actorId, projection, game, evaluation) {
    let checkpointState;
    if (!save) return;
    let next = appendMahjongSoloAction(save, action, actorId);
    if (!next) return;
    const generation = saveGeneration;
    const deferredEvaluation = typeof evaluation?.then === "function" ? evaluation : null;
    if (deferredEvaluation) evaluation = null;
    if (projection?.state?.phase === "hand_ended" && game) {
      try {
        const snapshot = await game.checkpoint();
        checkpointState = snapshot.state;
        next =
          setMahjongSoloCheckpoint(next, {
            formatVersion: MAHJONG_SOLO_CHECKPOINT_VERSION,
            actionIndex: next.actions.length,
            state: snapshot.state,
            events: snapshot.events,
            engineVersion: MAHJONG_SOLO_ENGINE_CHECKPOINT_VERSION,
            stateVersion: snapshot.version,
          }) || next;
      } catch (error) {
        console.warn(
          "Mahjong save checkpoint failed; keeping the action log",
          error,
        );
      }
    }
    if (projection?.state?.matchEnded) {
      await flushEvaluations();
      if (deferredEvaluation) evaluation = await deferredEvaluation.catch(() => ({ unavailable: true }));
    }
    if (generation !== saveGeneration || save?.matchId !== next.matchId) return;
    if (isTraining()) {
      // Rematches reuse the Lua game and matchId but start a new replay and posterior.
      if (action.type === "new_match") {
        saveGeneration += 1;
        delete next.trainingSkill;
      } else if (save.trainingSkill) {
        // A deferred review may have completed during checkpointing.
        next.trainingSkill = save.trainingSkill;
      }
    }
    await write(next, checkpointState, evaluation);
    if (deferredEvaluation && !projection?.state?.matchEnded)
      deferEvaluation(deferredEvaluation, next.matchId, generation);
    if (!projection?.state?.matchEnded || !game?.exportPaipu || generation !== saveGeneration) return;
    const training = isTraining();
    const trainingSkill = training ? save.trainingSkill : null;
    try {
      const paipu = {
        ...(await game.exportPaipu()),
        lobbyMode: training ? "training" : "career",
        viewerPlayerId: game.playerId || humanId,
        ...(trainingSkill?.observations.length ? { pendingSkill: trainingSkill } : {}),
      };
      const themeController = getThemeController?.();
      paipu.playerPresentations =
        next.playerPresentations ||
        themeController?.getPaipuPlayerPresentations?.(
          paipu.players,
          paipu.viewerPlayerId,
        ) ||
        {};
      if (paipu.status === "completed") await saveCompletedPaipu?.(paipu, next.matchId);
    } catch (error) {
      console.warn("Mahjong paipu save failed", error);
    }
  }

  return { clear, get, persistAcceptedAction, flushEvaluations, set, write };
}
