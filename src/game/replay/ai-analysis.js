import { decisionRecommendationScores } from "../career/decision-quality.js";
import { decisionKey } from "../career/evaluate-decision.js";
import { asArray, isRedFive, tileType } from "../rules/game-format.js";
import { resolveReplayAction } from "./replay-utils.js";

/** Runs inside the rules worker. Only the actor's public observation leaves it. */
export function replayAnalysisRequest(game, actorId, recordedAction) {
  const { state } = game.checkpoint();
  if (state.phase !== "playing" || state.players[state.turnIndex - 1] !== actorId) return null;
  const request = game.prismRequest(state, actorId);
  if (!request || !asArray(request.options).some(({ action }) => action.type === "discard")) return null;
  return {
    request,
    tiles: [...asArray(state.hands[actorId]), ...(state.drawnTile > 0 ? [state.drawnTile] : [])],
    drawnTile: Number(state.drawnTile) || 0,
    selectedAction: recordedAction ? resolveReplayAction(recordedAction, state, actorId) : null,
  };
}

const identity = (tile, drawn) => `${tileType(tile)}:${isRedFive(tile)}:${drawn}`;
const tileActionKey = (type, tile, drawn) => `${type}:${identity(tile, drawn)}`;
const optionKey = ({ action, wire }, actorId) => ["discard", "riichi"].includes(action.type)
  ? tileActionKey(action.type, action.tileId, wire.tsumogiri === true)
  : decisionKey({}, actorId, action);

/** All legal actions share one quality scale, including riichi, dama and wins.
 * Equivalent physical copies share a value; red and drawn tiles stay distinct. */
export function replayDiscardScores({ request, tiles, drawnTile, selectedAction }, scores) {
  const options = asArray(request.options);
  if (!Array.isArray(scores) || scores.length !== options.length || scores.some((value) => !Number.isFinite(value)))
    throw new Error("Invalid replay analysis scores");
  const candidates = new Map();
  options.forEach((option, index) => {
    const key = optionKey(option, request.actorId);
    if (!key) throw new Error("Invalid replay analysis action");
    candidates.set(key, Math.max(candidates.get(key) ?? -Infinity, scores[index]));
  });
  if (!candidates.size) return [];
  const best = Math.max(...candidates.values());
  const recommendations = decisionRecommendationScores([...candidates.values()].map((value) => best - value));
  const byAction = new Map([...candidates.keys()].map((key, index) => [key, recommendations[index]]));
  const selectedKey = selectedAction ? optionKey({ action: selectedAction,
    wire: { tsumogiri: selectedAction.tileId === drawnTile } }, request.actorId) : null;
  const selectedIsBest = candidates.get(selectedKey) === best;
  const tone = (key) => !candidates.has(key) ? null : candidates.get(key) === best
    ? selectedIsBest ? "matched" : "best"
    : key === selectedKey ? "chosen" : "other";
  return tiles.map((tileId) => {
    const drawn = tileId === drawnTile;
    const discard = tileActionKey("discard", tileId, drawn), riichi = tileActionKey("riichi", tileId, drawn);
    return { tileId, score: byAction.get(discard) ?? null, riichiScore: byAction.get(riichi) ?? null,
      scoreTone: tone(discard), riichiTone: tone(riichi) };
  });
}
