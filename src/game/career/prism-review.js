import { decisionKey, evaluateCareerDecision } from "./evaluate-decision.js";
import { prismSkillObservation } from "./prism-skill.js";

export const PRISM_REVIEW_MODEL = "epsilon-prism-v760";
// Units are the model's [2/3, 1/3, 0, -1] placement utility, not match pt.
// These are product thresholds, not a calibrated estimate of player rank.
export const PRISM_REVIEW_TOLERANCE = 0.002;
export const PRISM_MAJOR_LOSS = 0.01;
// Product interpolation anchors, not a bound enforced on network outputs.
export const PRISM_MAX_VALUE_LOSS = 5 / 3;
const DECISIONS = new Set(["discard", "riichi", "kan", "claim", "pass", "tsumo", "abort_nine"]);
const values = (table) => Array.isArray(table) ? table : Object.values(table ?? {});

export function prismDecisionQuality(loss) {
  const valueLoss = Math.min(PRISM_MAX_VALUE_LOSS, Math.max(0, loss));
  const quality = 100 * (1 - Math.sqrt(valueLoss / PRISM_MAX_VALUE_LOSS));
  return valueLoss === 0 ? 100 : Math.min(99, Math.round(quality));
}

function actionKey(state, actorId, action) {
  const key = decisionKey(state, actorId, action);
  if (!key) return null;
  return ["discard", "riichi"].includes(action.type)
    ? `${key}:${action.tileId === state.drawnTile ? "draw" : "hand"}` : key;
}

/** A read-only review of the actual pre-action snapshot, in the review worker. */
export async function evaluatePrismCareerDecision(game, policy, action, actorId, state) {
  if (!DECISIONS.has(action?.type)) return null;
  if (!state || !["playing", "claiming"].includes(state.phase) ||
      (state.phase === "playing" && state.players[state.turnIndex - 1] !== actorId)) return null;
  const fallback = () => evaluateCareerDecision(game, action, actorId, state);
  if (!policy?.available || !state.prismHistory) return fallback();
  try {
    const request = game.prismRequest(state, actorId);
    if (!request) return fallback();
    const options = values(request.options);
    const keys = options.map(({ action: candidate }) => actionKey(state, actorId, candidate));
    if (keys.some((key) => !key)) return { unavailable: true };
    if (new Set(keys).size <= 1) return null;
    const selected = keys.indexOf(actionKey(state, actorId, action));
    if (selected < 0) return { unavailable: true };
    const evaluated = await policy.evaluate(request);
    if (!evaluated) return fallback();
    const scores = evaluated.scores;
    if (!Array.isArray(scores) || scores.length !== options.length || scores.some((score) => !Number.isFinite(score))) {
      return { unavailable: true };
    }
    const loss = Math.max(0, Math.max(...scores) - scores[selected]);
    const skillObservation = prismSkillObservation({ values: scores, keys, selected });
    // An obvious pass or taking a preferred win cannot dilute difficult
    // decisions. Declining a useful call/win still contributes its full loss.
    const selectedKind = options[selected].wire.type;
    if (["pass", "ron", "tsumo"].includes(selectedKind) && loss <= PRISM_REVIEW_TOLERANCE) return { skillObservation };
    const hand = `${state.roundWind}:${state.handNumber}:${state.honba}:${state.dealerIndex}`;
    return { eligible: true, agreed: loss <= 1e-6, skillObservation, review: {
      quality: prismDecisionQuality(loss), major: loss >= PRISM_MAJOR_LOSS - 1e-9,
      scoreLoss: loss, policy: PRISM_REVIEW_MODEL,
      prism: { version: 1, model: PRISM_REVIEW_MODEL, hand },
    } };
  } catch (error) {
    console.warn("Prism career review failed", error);
    return { unavailable: true };
  }
}
