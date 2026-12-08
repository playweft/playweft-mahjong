import { decisionRecommendationScores } from "../career/decision-quality.js";
import { decisionKey } from "../career/evaluate-decision.js";
import { asArray, isRedFive, tileType } from "../rules/game-format.js";
import { resolveReplayAction, tileCode } from "./replay-utils.js";

/** Runs inside the rules worker. Only the actor's public observation leaves it. */
export function replayAnalysisRequest(game, actorId, recordedAction) {
  const { state } = game.checkpoint();
  if (state.phase !== "claiming" &&
      (state.phase !== "playing" || state.players[state.turnIndex - 1] !== actorId)) return null;
  const request = game.prismRequest(state, actorId);
  if (!request || !asArray(request.options).length) return null;
  const drawnTile = state.phase === "playing" ? Number(state.drawnTile) || 0 : 0;
  const claimant = state.phase === "claiming" ? asArray(state.claimants).find(({ playerId }) => playerId === actorId) : null;
  return {
    request,
    phase: state.phase,
    tiles: [...asArray(state.hands[actorId]), ...(drawnTile > 0 ? [drawnTile] : [])],
    drawnTile,
    claimOptions: asArray(claimant?.options).map(({ kind, tileIds }) => ({ kind, tileIds: asArray(tileIds) })),
    selectedAction: recordedAction ? resolveReplayAction(recordedAction, state, actorId) : null,
  };
}

const identity = (tile, drawn) => `${tileType(tile)}:${isRedFive(tile)}:${drawn}`;
const tileActionKey = (type, tile, drawn) => `${type}:${identity(tile, drawn)}`;
const optionKey = ({ action, wire }, actorId, claimOptions) => ["discard", "riichi"].includes(action.type)
  ? tileActionKey(action.type, action.tileId, wire.tsumogiri === true)
  : decisionKey({ claimants: [{ playerId: actorId, options: claimOptions }] }, actorId, action);

const actionOrder = { tsumo: 0, ron: 0, kan: 1, pon: 2, chi: 3, abort_nine: 4, pass: 5 };
const compareTiles = (a, b) => tileType(a) - tileType(b) || Number(isRedFive(b)) - Number(isRedFive(a));
const tileNotation = (tiles) => {
  const codes = [...tiles].sort(compareTiles).map(tileCode);
  return codes.map((code) => code[0]).join("") + (codes[0]?.[1] ?? "");
};

/** All legal actions share one quality scale, including riichi, dama and wins.
 * Equivalent physical copies share a value; red and drawn tiles stay distinct. */
export function replayAnalysisScores({ request, tiles, drawnTile, selectedAction, phase = "playing", claimOptions = [] }, scores) {
  const options = asArray(request.options);
  if (!Array.isArray(scores) || scores.length !== options.length || scores.some((value) => !Number.isFinite(value)))
    throw new Error("Invalid replay analysis scores");
  const candidates = new Map();
  options.forEach((option, index) => {
    const key = optionKey(option, request.actorId, claimOptions);
    if (!key) throw new Error("Invalid replay analysis action");
    candidates.set(key, Math.max(candidates.get(key) ?? -Infinity, scores[index]));
  });
  if (!candidates.size) return { tiles: [], actions: [] };
  const best = Math.max(...candidates.values());
  const recommendations = decisionRecommendationScores([...candidates.values()].map((value) => best - value));
  const byAction = new Map([...candidates.keys()].map((key, index) => [key, recommendations[index]]));
  const selectedKey = selectedAction ? optionKey({ action: selectedAction,
    wire: { tsumogiri: selectedAction.tileId === drawnTile } }, request.actorId, claimOptions) : null;
  const selectedIsBest = candidates.get(selectedKey) === best;
  const tone = (key) => !candidates.has(key) ? null : candidates.get(key) === best
    ? selectedIsBest ? "matched" : "best"
    : key === selectedKey ? "chosen" : "other";
  const kans = new Map();
  for (const option of options) {
    const { action } = option;
    if (action.type !== "kan" || !["ankan", "kakan"].includes(action.kind)) continue;
    // The observation follows the rack's left-to-right order, with the draw
    // appended. A kan belongs to the whole set, so label only its rightmost copy.
    const tileId = tiles.findLast((tile) => tileType(tile) === Number(action.tileType));
    if (tileId !== undefined) kans.set(tileId, optionKey(option, request.actorId));
  }
  const tileScores = phase === "claiming" ? [] : tiles.map((tileId) => {
    const drawn = tileId === drawnTile;
    const discard = tileActionKey("discard", tileId, drawn), riichi = tileActionKey("riichi", tileId, drawn);
    const kan = kans.get(tileId);
    return { tileId, score: byAction.get(discard) ?? null, riichiScore: byAction.get(riichi) ?? null,
      scoreTone: tone(discard), riichiTone: tone(riichi),
      kanScore: byAction.get(kan) ?? null, kanTone: tone(kan) };
  });
  const actions = new Map();
  for (const option of options) {
    const { action } = option;
    const claim = action.type === "claim" ? claimOptions[action.option - 1] : null;
    const kind = claim?.kind ?? action.type;
    if (!(kind in actionOrder)) continue;
    // Self-kans stay on their rightmost tile. Only daiminkan joins the list.
    if (action.type === "kan") continue;
    const key = optionKey(option, request.actorId, claimOptions);
    const consumed = [...(claim?.tileIds ?? [])].sort(compareTiles);
    actions.set(key, { key, kind, consumed, label: kind === "chi" ? tileNotation(consumed)
      : kind === "abort_nine" ? "abort" : kind, score: byAction.get(key), tone: tone(key) });
  }
  const ponCount = [...actions.values()].filter(({ kind }) => kind === "pon").length;
  const rows = [...actions.values()].sort((a, b) => actionOrder[a.kind] - actionOrder[b.kind] ||
    a.consumed.length - b.consumed.length ||
    a.consumed.reduce((order, tile, index) => order || compareTiles(tile, b.consumed[index]), 0));
  return { tiles: tileScores, actions: rows.map(({ consumed, ...row }) => ({ ...row,
    label: row.kind === "pon" && ponCount > 1 ? `pon ${tileNotation(consumed)}` : row.label })) };
}

export function replayDiscardScores(observation, scores) {
  return replayAnalysisScores(observation, scores).tiles;
}
