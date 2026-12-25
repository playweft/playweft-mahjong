import { evaluatePrismCareerDecision } from "../../game/career/prism-review.js";
import { handSetup, replayGameOptions, replayActionNeedsState, resolveReplayAction } from "../../game/replay/replay-utils.js";
import { fetchCachedPrismResource } from "../../offline/prism-resource-cache.js";
import { createLocalLuaGame } from "../local-lua-game.js";
import { createPrismPolicy } from "../prism-webgpu.js";

// Background work must never download the AI package without user consent.
function cachedPolicy() {
  return createPrismPolicy({
    fetchResource: (url) => fetchCachedPrismResource(url, () => {
      throw new Error("Prism is not cached");
    }),
  });
}

/** Replay independently of the visible cursor. Only the viewer's pre-action
 * snapshots are reviewed, with the same legal choices as live play. */
export async function reviewRecordedMatch(record, resources, policy = cachedPolicy()) {
  const observations = [];
  let game;
  try {
    if (!policy.available || !await policy.prepare()) throw new Error("Prism unavailable");
    game = await createLocalLuaGame({ ...replayGameOptions(record), ...resources });
    for (const [index, hand] of record.hands.entries()) {
      if (index) game.loadReplayHand(handSetup(record, index));
      for (const command of hand.commands) {
        const actor = record.players[command.seat - 1].id;
        const snapshot = game.careerReviewSnapshot(actor);
        // Locked riichi discards have no review snapshot but still need their tile ID.
        const state = snapshot ?? (replayActionNeedsState(command.action) ? game.checkpoint().state : null);
        const action = resolveReplayAction(command.action, state, actor);
        if (actor === record.viewerPlayerId && snapshot) {
          const review = await evaluatePrismCareerDecision(game, policy, action, actor, snapshot);
          if (review?.unavailable) throw new Error("Incomplete replay review");
          if (review?.skillObservation) observations.push(review.skillObservation);
        }
        if (!game.action(action, actor).accepted) throw new Error("Replay command rejected");
      }
    }
    return observations;
  } finally {
    game?.close();
    policy.close();
  }
}
