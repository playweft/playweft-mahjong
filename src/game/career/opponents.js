import { CAREER_TIERS } from "./career.js";
import { HUMAN_ID } from "../rules/constants.js";

export function careerPrismTarget(tier) {
  const index = CAREER_TIERS.indexOf(tier);
  if (index < 0) throw new RangeError("无效的联赛等级");
  return 3 * index / (CAREER_TIERS.length - 1);
}

/** The fractional part adds one bot with that probability, never per move. */
export function selectPrismPlayers(target, opponents, random = Math.random) {
  if (!Number.isFinite(target) || target < 0 || target > opponents.length || new Set(opponents).size !== opponents.length) {
    throw new RangeError("Invalid Prism opponent count");
  }
  const whole = Math.floor(target);
  const count = whole + Number(target > whole && random() < target - whole);
  if (!count) return [];
  if (count === opponents.length) return [...opponents];
  const shuffled = [...opponents];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled.slice(0, count);
}

// Independent stream: selecting bot strategies must not consume the wall RNG.
function rosterRandom(seed) {
  let state = 0x811c9dc5;
  for (const char of `career-prism-v1:${seed}`) state = Math.imul(state ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ state >>> 15, state | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

export function careerPrismPlayers({ tier, seed, playerIds, humanId = HUMAN_ID }) {
  // Placement and practice retain their existing default policy.
  if (tier == null) return undefined;
  return selectPrismPlayers(careerPrismTarget(tier), playerIds.filter((id) => id !== humanId), rosterRandom(seed));
}
