import { PRISM_SKILL_VERSION, prismSkillObservation, prismSkillConfigKey } from "./prism-skill.js";
import { careerRecentMatches } from "./match-history.js";

export function hasCurrentSkillEstimate(skill) {
  return Boolean(skill?.estimate && skill.estimate.configKey === prismSkillConfigKey());
}

export function appendSkillObservation(analysis, input) {
  const observation = prismSkillObservation(input);
  if (observation.losses.length < 2 || observation.losses.every((loss) => loss === 0)) return;
  analysis.skill ??= { version: PRISM_SKILL_VERSION, observations: [] };
  analysis.skill.observations.push(observation);
  delete analysis.skill.estimate;
}

export function validSkillAnalysis(skill) {
  if (skill === undefined) return true;
  // V1 stored the same candidate losses. Only the estimator changed.
  if (!skill || ![PRISM_SKILL_VERSION, "prism-precision-mixture-v1"].includes(skill.version) || !Array.isArray(skill.observations) || skill.observations.length > 4096 ||
      !skill.observations.every((o) => o && Array.isArray(o.losses) && o.losses.length >= 2 && o.losses.length <= 64 &&
        o.losses.every((loss) => Number.isFinite(loss) && loss >= 0) && Math.min(...o.losses) === 0 && o.losses.some((loss) => loss > 0) &&
        Number.isInteger(o.selected) && o.selected >= 0 && o.selected < o.losses.length)) return false;
  const e = skill.estimate;
  return e === undefined || (e && e.decisions === skill.observations.length && e.converged === true &&
    (e.configKey === undefined || typeof e.configKey === "string") &&
    Number.isFinite(e.mean) && e.mean >= 0 && e.mean <= 100);
}

export function matchContentScore(match) {
  const skill = match?.analysis?.skill;
  return validSkillAnalysis(skill) && hasCurrentSkillEstimate(skill) ? skill.estimate.mean : null;
}

export function careerMatchContentScore(career, matchId) {
  return career?.pendingPaipuScores?.find((match) => match.matchId === matchId)?.score ??
    matchContentScore(career?.placement?.find((match) => match.matchId === matchId));
}

export function validPendingPaipuScores(matches) {
  return matches === undefined || (Array.isArray(matches) && matches.every((match) =>
    match && typeof match.matchId === "string" && (match.skill === undefined
      ? Number.isFinite(match.score) && match.score >= 0 && match.score <= 100
      : match.score === undefined && validSkillAnalysis(match.skill) && match.skill.observations.length > 0)) &&
    new Set(matches.map(({ matchId }) => matchId)).size === matches.length);
}

/** Each match has its own posterior. Match length never weights the final mean. */
export function meanContentScore(matches) {
  if (!matches?.length) return null;
  const scores = matches.map(matchContentScore);
  return scores.some((score) => score === null) ? null : scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

export function validatedContentScore(result) {
  if (result?.version !== PRISM_SKILL_VERSION || !result.config ||
      prismSkillConfigKey(result.config) !== prismSkillConfigKey() || !result.diagnostics?.converged ||
      !Number.isSafeInteger(result.observations) || result.observations < 1 ||
      !Number.isFinite(result.score?.mean) || result.score.mean < 0 || result.score.mean > 100) return null;
  return result.score.mean;
}

export function skillEstimateMean(evidence, result) {
  if (!evidence || evidence.observations.length !== result?.observations) return null;
  return validatedContentScore(result);
}

export function withSkillEstimate(career, matchId, result) {
  const pending = career.pendingPaipuScores?.find((match) => match.matchId === matchId);
  const analysis = career.analysis.matchId === matchId ? career.analysis : career.placement.find((match) => match.matchId === matchId)?.analysis;
  const evidence = pending ? pending.skill : analysis?.skill;
  const mean = skillEstimateMean(evidence, result);
  if (mean === null) return career;
  if (pending) {
    return {
      ...career,
      pendingPaipuScores: career.pendingPaipuScores.map((match) => match === pending ? { matchId, score: mean, scoreVersion: PRISM_SKILL_VERSION } : match),
      recentMatches: careerRecentMatches(career).map((match) =>
        match.matchId === matchId ? { ...match, contentScore: mean } : match),
    };
  }
  const skill = { ...evidence, estimate: {
    mean, decisions: result.observations, converged: true, configKey: prismSkillConfigKey(result.config),
  } };
  const nextAnalysis = { ...analysis, skill };
  const update = (match) => match?.matchId === matchId ? { ...match, analysis: nextAnalysis } : match;
  return { ...career, analysis: career.analysis.matchId === matchId ? nextAnalysis : career.analysis, placement: career.placement.map(update),
    lastSettlement: update(career.lastSettlement) };
}
