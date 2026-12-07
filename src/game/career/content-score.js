import { PRISM_SKILL_VERSION, prismSkillObservation, prismSkillConfigKey } from "./prism-skill.js";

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
  if (!skill || skill.version !== PRISM_SKILL_VERSION || !Array.isArray(skill.observations) || skill.observations.length > 4096 ||
      !skill.observations.every((o) => o && Array.isArray(o.losses) && o.losses.length >= 2 && o.losses.length <= 64 &&
        o.losses.every((loss) => Number.isFinite(loss) && loss >= 0) && Math.min(...o.losses) === 0 && o.losses.some((loss) => loss > 0) &&
        Number.isInteger(o.selected) && o.selected >= 0 && o.selected < o.losses.length)) return false;
  const e = skill.estimate;
  return e === undefined || (e && e.decisions === skill.observations.length && e.converged === true &&
    (e.configKey === undefined || typeof e.configKey === "string") &&
    Number.isFinite(e.mean) && e.mean >= 0 && e.mean <= 100);
}

/** Each match has its own posterior. Match length never weights the final mean. */
export function meanContentScore(matches) {
  if (!matches?.length) return null;
  const scores = matches.map((match) => {
    const skill = match.analysis?.skill;
    return validSkillAnalysis(skill) && hasCurrentSkillEstimate(skill) ? skill.estimate.mean : null;
  });
  return scores.some((score) => score === null) ? null : scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

export function withSkillEstimate(career, matchId, result) {
  const analysis = career.analysis.matchId === matchId ? career.analysis : career.placement.find((match) => match.matchId === matchId)?.analysis;
  if (!analysis?.skill?.observations.length ||
      result?.version !== PRISM_SKILL_VERSION || !result.config || prismSkillConfigKey(result.config) !== prismSkillConfigKey() || !result.diagnostics?.converged ||
      result.observations !== analysis.skill.observations.length || !Number.isFinite(result.score?.mean) ||
      result.score.mean < 0 || result.score.mean > 100) return career;
  const skill = { ...analysis.skill, estimate: {
    mean: result.score.mean, decisions: result.observations, converged: true, configKey: prismSkillConfigKey(result.config),
  } };
  const nextAnalysis = { ...analysis, skill };
  const update = (match) => match?.matchId === matchId ? { ...match, analysis: nextAnalysis } : match;
  return { ...career, analysis: career.analysis.matchId === matchId ? nextAnalysis : career.analysis, placement: career.placement.map(update),
    lastSettlement: update(career.lastSettlement) };
}
