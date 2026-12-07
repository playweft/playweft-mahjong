import { prismDecisionQuality } from "../career/prism-review.js";
import { asArray, isRedFive, tileType } from "../rules/game-format.js";

/** Display rounding must reserve 100 for an exactly optimal action. */
export function replayRecommendationScore(loss) {
  if (!Number.isFinite(loss) || loss < 0) throw new RangeError("Invalid value loss");
  return loss === 0 ? 100 : Math.min(99, prismDecisionQuality(loss));
}

/** Runs inside the rules worker. Only the actor's public observation leaves it. */
export function replayAnalysisRequest(game, actorId) {
  const { state } = game.checkpoint();
  if (state.phase !== "playing" || state.players[state.turnIndex - 1] !== actorId) return null;
  const request = game.prismRequest(state, actorId);
  if (!request || !asArray(request.options).some(({ action }) => action.type === "discard")) return null;
  return {
    request,
    tiles: [...asArray(state.hands[actorId]), ...(state.drawnTile > 0 ? [state.drawnTile] : [])],
    drawnTile: Number(state.drawnTile) || 0,
  };
}

const identity = (tile, drawn) => `${tileType(tile)}:${isRedFive(tile)}:${drawn}`;

/** Compare ordinary discards on one scale. Equivalent physical copies share
 * a value; red fives and hand-discard/tsumogiri remain distinct choices. */
export function replayDiscardScores({ request, tiles, drawnTile }, scores) {
  const options = asArray(request.options);
  if (!Array.isArray(scores) || scores.length !== options.length || scores.some((value) => !Number.isFinite(value)))
    throw new Error("Invalid replay analysis scores");
  const candidates = new Map();
  options.forEach(({ action, wire }, index) => {
    if (action.type !== "discard") return;
    candidates.set(identity(action.tileId, wire.tsumogiri === true), scores[index]);
  });
  if (!candidates.size) return [];
  const best = Math.max(...candidates.values());
  return tiles.map((tileId) => {
    const value = candidates.get(identity(tileId, tileId === drawnTile));
    return { tileId, score: value === undefined ? null : replayRecommendationScore(Math.max(0, best - value)) };
  });
}
