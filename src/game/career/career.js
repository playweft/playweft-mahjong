import { HUMAN_ID } from "../rules/constants.js";
import { normalizeMahjongSoloSave } from "../replay/solo-save.js";
import { effectiveReviewCount, normalizeAnalysis } from "./review-samples.js";
import { validReviewEvidence, validLegacyPrismReviews } from "./legacy-analysis.js";
import { validSkillAnalysis, validPendingPaipuScores, meanContentScore, hasCurrentSkillEstimate } from "./content-score.js";
import { prismSkillConfigKey } from "./prism-skill.js";
import { FINALS_MATCHES, FINALS_QUALIFICATION_POINTS, createFinals, finalsStandings, matchPlayerResults, validFinals } from "./finals.js";
import { archiveCareerMatch, validCareerRecentMatches } from "./match-history.js";

export const CAREER_KEYS = [1, 2, 3].map((slot) => `playweft.mahjong.career.slot-${slot}.v1`);
export const CAREER_TIERS = ["E1", "D3", "D2", "D1", "C3", "C2", "C1", "B2", "B1", "A2", "A1"];
export const PLACEMENT_MATCHES = 3;
export const PLACEMENT_C2_POINTS = 120;
export const PLACEMENT_C2_CONTENT_SCORE = 85;
export const PLACEMENT_MIN_REVIEWS = 30;
export const PLACEMENT_SCORING_VERSION = "bayesian-content-placement-v3";
export const LEAGUE_MATCHES = 8;
export const LEAGUE_PROMOTION_BASE = 30;
export const LEAGUE_TIER_STEP = 1;
export const LEAGUE_RETENTION_WIDTH = 70;
export const CAREER_AI_VERSION = "discard-policy-v1";
const round = (value) => Math.round(value * 10) / 10;

export function leagueThresholds(tier) {
  const index = CAREER_TIERS.indexOf(tier);
  if (index < 0) throw new RangeError("无效的联赛等级");
  const promotion = LEAGUE_PROMOTION_BASE + index * LEAGUE_TIER_STEP;
  return {
    promotion: index === CAREER_TIERS.length - 1 ? null : promotion,
    relegation: index === 0 ? null : promotion - LEAGUE_RETENTION_WIDTH,
  };
}

export function createCareer({ id = crypto.randomUUID(), now = Date.now() } = {}) {
  return {
    schemaVersion: 1, rulesVersion: 1, careerId: id,
    createdAt: now, updatedAt: now, revision: 0,
    phase: "placement", tier: null, highestTier: null,
    placement: [], period: { number: 1, results: [] },
    completedMatches: 0, history: [], lastSettlement: null,
    placementResultSeen: false,
    pendingLeagueResult: null,
    finals: null, lastFinals: null, finalsResultSeen: true,
    analysis: { matchId: null, eligible: 0, agreed: 0, unavailable: 0, reviewed: 0, version: CAREER_AI_VERSION },
    currentMatch: null,
  };
}

const validAnalysis = (value) => value && value.version === CAREER_AI_VERSION &&
  [value.eligible, value.agreed, value.unavailable].every((n) => Number.isSafeInteger(n) && n >= 0) &&
  Number.isSafeInteger(value.reviewed) && value.reviewed >= 0 && value.reviewed <= value.eligible &&
  (value.qualityTotal === undefined || (Number.isSafeInteger(value.qualityTotal) && value.qualityTotal >= 0 && value.qualityTotal <= value.reviewed * 100)) &&
  (value.majorMistakes === undefined || (Number.isSafeInteger(value.majorMistakes) && value.majorMistakes >= 0 && value.majorMistakes <= value.reviewed)) &&
  (value.legacyReviewed === undefined || (Number.isFinite(value.legacyReviewed) && value.legacyReviewed >= 0 && value.legacyReviewed <= value.reviewed)) &&
  value.agreed <= value.eligible && (value.matchId === null || typeof value.matchId === "string") &&
  validSkillAnalysis(value.skill) && validReviewEvidence(value.evidence) && validLegacyPrismReviews(value.prism) &&
  Object.values(value.prism?.hands ?? {}).reduce((sum, hand) => sum + hand.reviewed, 0) <= value.reviewed &&
  effectiveReviewCount([value]) <= value.reviewed + 1e-9;
const validResult = (value) => value && typeof value.matchId === "string" &&
  Number.isFinite(value.points) && Number.isFinite(value.score) &&
  Number.isInteger(value.rank) && value.rank >= 1 && value.rank <= 4 && validAnalysis(value.analysis);
const validLeagueResult = (value) => value && Number.isSafeInteger(value.number) && value.number >= 1 &&
  typeof value.matchId === "string" && CAREER_TIERS.includes(value.previousTier) && CAREER_TIERS.includes(value.nextTier) &&
  ["promoted", "relegated", "retained", "qualified"].includes(value.outcome) && Number.isFinite(value.total) &&
  (value.outcome !== "qualified" || (value.previousTier === "A1" && value.nextTier === "A1" && value.total >= FINALS_QUALIFICATION_POINTS)) &&
  Array.isArray(value.results) && value.results.length === LEAGUE_MATCHES && value.results.every(validResult) &&
  value.results.at(-1).matchId === value.matchId &&
  round(value.results.reduce((sum, result) => sum + result.points, 0)) === value.total;

export function parseCareer(raw) {
  if (raw === null) return null;
  const value = JSON.parse(raw);
  if (!value || value.schemaVersion !== 1 || value.rulesVersion !== 1 ||
      typeof value.careerId !== "string" || !value.careerId ||
      !["placement", "ranked", "finals"].includes(value.phase) ||
      (value.phase === "placement" ? value.tier !== null : !CAREER_TIERS.includes(value.tier)) ||
      (value.highestTier !== null && !CAREER_TIERS.includes(value.highestTier)) ||
      !Array.isArray(value.placement) || value.placement.length > PLACEMENT_MATCHES ||
      !value.placement.every(validResult) ||
      (value.phase !== "placement" && value.placement.length !== PLACEMENT_MATCHES) ||
      (value.phase === "placement" && value.placement.length === PLACEMENT_MATCHES &&
        (value.completedMatches !== PLACEMENT_MATCHES || value.lastSettlement?.outcome !== "recorded" ||
          value.lastSettlement?.matchId !== value.placement.at(-1).matchId)) ||
      !Number.isSafeInteger(value.period?.number) || value.period.number < 1 ||
      !Array.isArray(value.period.results) || value.period.results.length >= LEAGUE_MATCHES ||
      !value.period.results.every(validResult) ||
      !Number.isSafeInteger(value.completedMatches) || value.completedMatches < 0 ||
      !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      (value.placementResultSeen !== undefined && typeof value.placementResultSeen !== "boolean") ||
      (value.placementScoring !== undefined && (!value.placementScoring ||
        typeof value.placementScoring.version !== "string" || typeof value.placementScoring.configKey !== "string" ||
        (value.placementScoring.quality !== null && (!Number.isFinite(value.placementScoring.quality) ||
          value.placementScoring.quality < 0 || value.placementScoring.quality > 100)))) ||
      (value.pendingLeagueResult != null && (!validLeagueResult(value.pendingLeagueResult) ||
        value.pendingLeagueResult.nextTier !== value.tier || value.pendingLeagueResult.number + 1 !== value.period.number ||
        value.pendingLeagueResult.matchId !== value.lastSettlement?.matchId)) ||
      (value.phase === "finals" ? value.tier !== "A1" || !validFinals(value.finals, validResult) ||
        value.finals.number + 1 !== value.period.number || value.period.results.length !== 0 : value.finals != null) ||
      (value.lastFinals != null && (!validFinals(value.lastFinals, validResult, true) ||
        value.lastFinals.matchId !== value.lastFinals.results.at(-1).matchId || value.lastFinals.number >= value.period.number)) ||
      (value.finalsResultSeen !== undefined && typeof value.finalsResultSeen !== "boolean") ||
      (value.finalsResultSeen === false && (!value.lastFinals || value.phase !== "ranked" ||
        value.lastFinals.matchId !== value.lastSettlement?.matchId)) ||
      ![value.createdAt, value.updatedAt].every(Number.isFinite) ||
      !Array.isArray(value.history) || value.history.length > 32 ||
      !validAnalysis(value.analysis) ||
      !validPendingPaipuScores(value.pendingPaipuScores) ||
      !validCareerRecentMatches(value.recentMatches) ||
      (value.lastSettlement !== null && (!validResult(value.lastSettlement) ||
        !["recorded", "placed", "promoted", "relegated", "retained", "qualified", "champion", "finalist"].includes(value.lastSettlement.outcome))) ||
      (value.currentMatch !== null && !normalizeMahjongSoloSave(value.currentMatch))) {
    throw new Error("生涯存档格式无效，原始数据已保留。");
  }
  for (const analysis of [value.analysis, ...value.placement.map((match) => match.analysis),
    ...value.period.results.map((match) => match.analysis), value.lastSettlement?.analysis,
    ...(value.pendingLeagueResult?.results ?? []).map((match) => match.analysis)]) {
    if (analysis) normalizeAnalysis(analysis);
  }
  return value;
}

export function placementTier(results) {
  const points = round(results.reduce((total, result) => total + result.points, 0));
  if (points >= PLACEMENT_C2_POINTS) return "C2";
  const reviewed = effectiveReviewCount(results.map((result) => result.analysis));
  // Use the same equal mean of per-match posteriors shown as content score.
  // Missing evidence is neutral, never replaced by old single-action quality.
  const quality = meanContentScore(results) ?? 80;
  if (points >= 90 && reviewed >= PLACEMENT_MIN_REVIEWS &&
      quality > PLACEMENT_C2_CONTENT_SCORE + 1e-9) return "C2";
  // Internal placement-only correction:
  // clamp(4 * (meanQuality - 80), -80, 80) * min(1, reviewed / 60).
  // Keep fractional evidence intact rather than rounding a small sample.
  // Zero reviews naturally contribute zero; mistakes already reduce quality.
  const qualityOffset = (quality - 80) * reviewed;
  const boundedOffset = Math.max(-20 * reviewed, Math.min(20 * reviewed, qualityOffset));
  const adjustedPoints = points + 4 * boundedOffset / Math.max(60, reviewed);
  // Capped per-hand weights introduce fractions; preserve inclusive grade
  // boundaries despite machine-precision summation differences.
  const reaches = (threshold) => adjustedPoints >= threshold - 1e-9;
  return reaches(90) ? "C3" : reaches(30) ? "D1" : reaches(-30) ? "D2" : reaches(-90) ? "D3" : "E1";
}

export function isPlacementScoringPending(career) {
  return Boolean(career?.phase === "placement" && career.placement.length === PLACEMENT_MATCHES);
}

/** Finalize only once all available candidate evidence has a current estimate. */
export function finalizeCareerPlacement(career) {
  if (!isPlacementScoringPending(career) || career.placement.some((match) =>
    match.analysis.skill?.observations.length && !hasCurrentSkillEstimate(match.analysis.skill))) return career;
  const tier = placementTier(career.placement);
  return { ...career, phase: "ranked", tier, highestTier: tier,
    placementScoring: { version: PLACEMENT_SCORING_VERSION, configKey: prismSkillConfigKey(), quality: meanContentScore(career.placement) },
    lastSettlement: { ...career.lastSettlement, outcome: "placed", nextTier: tier } };
}

// Old saves can reveal their initial grade once, unless league play has already begun.
export function hasPendingPlacementResult(career) {
  return Boolean(career && !career.placementResultSeen &&
    career.completedMatches === PLACEMENT_MATCHES &&
    ((career.phase === "ranked" && career.lastSettlement?.outcome === "placed") || isPlacementScoringPending(career)) &&
    (!career.currentMatch || career.currentMatch.matchId === career.lastSettlement.matchId));
}

export function hasPendingLeagueResult(career) {
  const result = career?.pendingLeagueResult;
  return Boolean(["ranked", "finals"].includes(career?.phase) && result &&
    career.lastSettlement?.matchId === result.matchId &&
    (!career.currentMatch || career.currentMatch.matchId === result.matchId));
}

export function hasPendingFinalsResult(career) {
  return Boolean(career?.phase === "ranked" && career.finalsResultSeen === false && career.lastFinals &&
    career.lastFinals.matchId === career.lastSettlement?.matchId &&
    (!career.currentMatch || career.currentMatch.matchId === career.lastFinals.matchId));
}

export function hasPendingCareerResult(career) {
  return hasPendingPlacementResult(career) || hasPendingLeagueResult(career) || hasPendingFinalsResult(career);
}

export function hasUnfinishedCareerMatch(career) {
  return Boolean(career?.currentMatch && career.currentMatch.matchId !== career.lastSettlement?.matchId);
}

export function opensCareerIntermission(career) {
  return Boolean(career?.completedMatches && !hasUnfinishedCareerMatch(career) && !hasPendingCareerResult(career));
}

export function settleCareer(career, state, humanId = HUMAN_ID, now = Date.now()) {
  const matchId = career.currentMatch?.matchId;
  if (!matchId || !state?.matchEnded || career.lastSettlement?.matchId === matchId) return career;
  if (isPlacementScoringPending(career)) throw new Error("定级内容分尚未结算");
  const players = matchPlayerResults(state);
  const own = players.find((player) => player.playerId === humanId);
  if (!own) throw new Error("生涯结算缺少有效成绩");
  const { rank, score, points } = own;
  // 25,000 starting/return points, +30/+10/-10/-30 placement bonus. This is
  // our game progression rule, not an assertion of official league scoring.
  const result = { matchId, rank, score, points,
    analysis: { ...career.analysis }, endedAt: now };
  const next = structuredClone(career);
  next.recentMatches = archiveCareerMatch(career, result);
  if (next.phase !== "placement" && next.analysis.skill?.observations.length) {
    // Keep evidence until its score is written to the replay, even after a new season starts.
    (next.pendingPaipuScores ??= []).push({ matchId, skill: next.analysis.skill });
    delete next.analysis.skill;
    delete result.analysis.skill;
  }
  const previousTier = career.tier;
  let outcome = "recorded";
  let total = result.points;
  if (next.phase === "placement") {
    next.placement.push(result);
    total = round(next.placement.reduce((sum, entry) => sum + entry.points, 0));
  } else if (next.phase === "finals") {
    if (players.some((player) => !next.finals.players.some(({ id }) => id === player.playerId)))
      throw new Error("决赛选手与存档不匹配");
    next.finals.results.push({ ...result, players });
    total = round(next.finals.results.reduce((sum, match) => sum + match.points, 0));
    if (next.finals.results.length === FINALS_MATCHES) {
      const standings = finalsStandings(next.finals);
      outcome = standings[0].id === humanId ? "champion" : "finalist";
      next.lastFinals = { ...next.finals, matchId };
      next.finalsResultSeen = false;
      next.finals = null;
      next.phase = "ranked";
      next.history = [...next.history, { number: next.lastFinals.number, tier: "A1", nextTier: "A1",
        points: total, outcome, rank: standings.find((player) => player.id === humanId).rank }].slice(-32);
    }
  } else {
    next.period.results.push(result);
    total = round(next.period.results.reduce((sum, entry) => sum + entry.points, 0));
    if (next.period.results.length === LEAGUE_MATCHES) {
      const index = CAREER_TIERS.indexOf(next.tier);
      const { promotion, relegation } = leagueThresholds(next.tier);
      const direction = promotion !== null && total >= promotion ? 1 :
        relegation !== null && total <= relegation ? -1 : 0;
      const nextIndex = Math.max(0, Math.min(CAREER_TIERS.length - 1, index + direction));
      next.tier = CAREER_TIERS[nextIndex];
      outcome = nextIndex > index ? "promoted" : nextIndex < index ? "relegated" : "retained";
      if (previousTier === "A1" && total >= FINALS_QUALIFICATION_POINTS) {
        outcome = "qualified";
        next.finals = createFinals(next, state, humanId);
        next.phase = "finals";
      }
      next.pendingLeagueResult = {
        number: next.period.number, matchId, previousTier, nextTier: next.tier,
        total, outcome, results: next.period.results,
      };
      next.history = [...next.history, { number: next.period.number, tier: previousTier, nextTier: next.tier, points: total, outcome }].slice(-32);
      next.period = { number: next.period.number + 1, results: [] };
      if (nextIndex > CAREER_TIERS.indexOf(next.highestTier)) next.highestTier = next.tier;
    }
  }
  next.completedMatches += 1;
  next.lastSettlement = { ...result, outcome, previousTier, nextTier: next.tier, total };
  next.updatedAt = now;
  return finalizeCareerPlacement(next);
}

export function careerSummary(career, t = (_key, { defaultValue }) => defaultValue) {
  if (!career) return {
    heading: t("career.notStarted", { defaultValue: "尚未开始" }),
    progress: t("career.intro", { defaultValue: "三场南风战，开启定段" }),
    action: t("career.startPlacement", { defaultValue: "开始定段赛" }),
  };
  const pending = hasUnfinishedCareerMatch(career);
  if (hasPendingFinalsResult(career)) return {
    heading: t("career.finals.title", { defaultValue: "雀王决赛" }),
    progress: t("career.finals.completed", { defaultValue: "决赛结束" }),
    action: t("career.slot.viewResult", { defaultValue: "查看结算" }),
  };
  if (career.phase === "finals") return {
    heading: t("career.finals.title", { defaultValue: "雀王决赛" }),
    progress: t("career.finals.progress", { count: career.finals.results.length, total: FINALS_MATCHES,
      defaultValue: `已完成 ${career.finals.results.length} / ${FINALS_MATCHES} 场` }),
    action: pending ? t("career.resume", { defaultValue: "继续对局" }) : t("career.nextMatch", { defaultValue: "开始下一场" }),
  };
  if (isPlacementScoringPending(career)) return {
    heading: t("career.placement", { defaultValue: "定段赛" }),
    progress: t("career.placementProgress", { count: PLACEMENT_MATCHES, defaultValue: `已完成 ${PLACEMENT_MATCHES} / ${PLACEMENT_MATCHES} 场` }),
    action: t("career.slot.viewResult", { defaultValue: "查看结算" }),
  };
  if (career.phase === "placement") return {
    heading: t("career.placement", { defaultValue: "定段赛" }),
    progress: t("career.placementProgress", { count: career.placement.length, defaultValue: `已完成 ${career.placement.length} / ${PLACEMENT_MATCHES} 场` }),
    action: pending ? t("career.resume", { defaultValue: "继续对局" }) : t("career.startMatch", { number: career.placement.length + 1, defaultValue: `开始第 ${career.placement.length + 1} 场` }),
  };
  const total = round(career.period.results.reduce((sum, result) => sum + result.points, 0));
  return { heading: t("career.tier", { tier: career.tier, defaultValue: `${career.tier} 级` }),
    progress: t("career.leagueSummary", { season: career.period.number, count: career.period.results.length, points: `${total > 0 ? "+" : ""}${total.toFixed(1)}`,
      defaultValue: `第 ${career.period.number} 期 · ${career.period.results.length} / ${LEAGUE_MATCHES} 场 · ${total > 0 ? "+" : ""}${total.toFixed(1)} pt` }),
    action: pending ? t("career.resume", { defaultValue: "继续对局" }) : t("career.nextMatch", { defaultValue: "开始下一场" }) };
}
