const HISTORY_LIMIT = 16;

// Each career match is a fresh solo game, so its replay has index 1.
export const careerPaipuId = (matchId) => `${matchId}:1`;

function matchSummary(match, phase, season, number) {
  const { matchId, rank, score, points } = match;
  return { matchId, phase, season, number, rank, score, points };
}

/** Recover known results from earlier saves and keep the compact archive across seasons. */
export function careerRecentMatches(career) {
  const byId = new Map((career.recentMatches ?? []).map((match) => [match.matchId, match]));
  const add = (phase, season, results) => results.forEach((match, index) => {
    if (!byId.has(match.matchId)) byId.set(match.matchId, matchSummary(match, phase, season, index + 1));
  });
  add("placement", 0, career.placement);
  add("ranked", career.period.number, career.period.results);
  if (career.pendingLeagueResult) add("ranked", career.pendingLeagueResult.number, career.pendingLeagueResult.results);
  for (const finals of [career.lastFinals, career.finals]) {
    if (finals) add("finals", finals.number, finals.results);
  }
  const last = career.lastSettlement;
  if (last && career.period.number > 1 && !byId.has(last.matchId) &&
      ["promoted", "relegated", "retained", "qualified"].includes(last.outcome)) {
    byId.set(last.matchId, matchSummary(last, "ranked", career.period.number - 1, 8));
  }
  return [...byId.values()].sort((a, b) => a.season - b.season ||
    Number(a.phase === "finals") - Number(b.phase === "finals") || a.number - b.number).slice(-HISTORY_LIMIT);
}

export function archiveCareerMatch(career, match) {
  const { phase, placement, finals, period } = career;
  const season = phase === "placement" ? 0 : finals?.number ?? period.number;
  const preceding = phase === "placement" ? placement : finals?.results ?? period.results;
  return [...careerRecentMatches(career), matchSummary(match, phase, season, preceding.length + 1)].slice(-HISTORY_LIMIT);
}

export function validCareerRecentMatches(matches) {
  return matches === undefined || (Array.isArray(matches) && matches.length <= HISTORY_LIMIT &&
    matches.every((match) => match && typeof match.matchId === "string" &&
      ["placement", "ranked", "finals"].includes(match.phase) &&
      Number.isSafeInteger(match.season) && (match.phase === "placement" ? match.season === 0 : match.season > 0) &&
      Number.isInteger(match.number) && match.number >= 1 && match.number <= 8 &&
      Number.isInteger(match.rank) && match.rank >= 1 && match.rank <= 4 &&
      Number.isFinite(match.score) && Number.isFinite(match.points) &&
      (match.contentScore === undefined || (Number.isFinite(match.contentScore) && match.contentScore >= 0 && match.contentScore <= 100))) &&
    new Set(matches.map(({ matchId }) => matchId)).size === matches.length);
}
