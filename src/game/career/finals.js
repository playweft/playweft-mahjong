import { HUMAN_ID, PLAYERS } from "../rules/constants.js";

export const FINALS_MATCHES = 4;
// Mean fourth-place score in A1, 2021–2026: 878.8 / 288 pt per match.
// Eight matches give 24.411… pt; round upward to the game's 0.1 pt precision.
export const FINALS_QUALIFICATION_POINTS = 24.5;
export const CAREER_TITLE = "雀王";
const round = (value) => Math.round(value * 10) / 10;

/** Scores stay attached to player IDs, even when opening winds change. */
export function matchPlayerResults(state) {
  if (!Array.isArray(state?.players) || state.players.length !== 4 ||
      state.players.some((id) => typeof id !== "string" || !id) || new Set(state.players).size !== 4 ||
      !Array.isArray(state.scores) || state.scores.length !== 4 || !state.scores.every(Number.isFinite))
    throw new Error("生涯结算缺少有效成绩");
  return state.players.map((playerId, seat) => {
    const score = state.scores[seat];
    const rank = 1 + state.scores.filter((other, index) => other > score || (other === score && index < seat)).length;
    return { playerId, rank, score, points: round((score - 25000) / 1000 + [30, 10, -10, -30][rank - 1]) };
  });
}

export function createFinals(career, state, humanId = HUMAN_ID) {
  const save = career.currentMatch;
  const names = Object.fromEntries(PLAYERS.map(({ id, name }, index) => [id,
    (index === 0 ? save.playerName : save.opponentNames?.[["right", "opposite", "left"][index - 1]]) || name]));
  return {
    number: career.period.number,
    seed: save.randomSeed,
    players: state.players.map((id) => ({ id, name: id === humanId ? save.playerName || names[id] || "你" : names[id] || id })),
    opponentPortraits: { ...save.opponentPortraits },
    results: [],
  };
}

/** Ties: most firsts, then seconds, then thirds, then the last match's rank. */
export function finalsStandings(finals) {
  const rows = finals.players.map((player) => {
    const results = finals.results.map((match) => match.players.find((entry) => entry.playerId === player.id));
    return { ...player, results, points: round(results.reduce((sum, result) => sum + result.points, 0)),
      rankCounts: [1, 2, 3, 4].map((rank) => results.filter((result) => result.rank === rank).length) };
  });
  rows.sort((a, b) => {
    if (a.points !== b.points) return b.points - a.points;
    for (let index = 0; index < 3; index++) {
      if (a.rankCounts[index] !== b.rankCounts[index]) return b.rankCounts[index] - a.rankCounts[index];
    }
    return (a.results.at(-1)?.rank ?? 0) - (b.results.at(-1)?.rank ?? 0);
  });
  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

export function validFinals(value, validResult, complete = false) {
  if (!value || !Number.isSafeInteger(value.number) || value.number < 1 || !/^[0-9a-f]{32}$/.test(value.seed ?? "") ||
      !Array.isArray(value.players) || value.players.length !== 4 ||
      value.players.some((player) => !player || typeof player.id !== "string" || !player.id || typeof player.name !== "string") ||
      new Set(value.players.map((player) => player.id)).size !== 4 || !value.players.some((player) => player.id === HUMAN_ID) ||
      !value.opponentPortraits || typeof value.opponentPortraits !== "object" || Array.isArray(value.opponentPortraits) ||
      ["right", "opposite", "left"].some((position) => typeof value.opponentPortraits[position] !== "string") ||
      !Array.isArray(value.results) || (complete ? value.results.length !== FINALS_MATCHES : value.results.length >= FINALS_MATCHES) ||
      new Set(value.results.map((match) => match?.matchId)).size !== value.results.length) return false;
  return value.results.every((match) => {
    if (!validResult(match) || !Array.isArray(match.players) || match.players.length !== 4 ||
        match.players.some((entry) => !entry || !value.players.some((player) => player.id === entry.playerId))) return false;
    try {
      const expected = matchPlayerResults({ players: match.players.map((entry) => entry.playerId), scores: match.players.map((entry) => entry.score) });
      if (!expected.every((entry, index) => entry.rank === match.players[index].rank && entry.points === match.players[index].points)) return false;
      const own = expected.find((entry) => entry.playerId === HUMAN_ID);
      return own.rank === match.rank && own.score === match.score && own.points === match.points;
    } catch { return false; }
  });
}
