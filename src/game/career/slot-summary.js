import { careerSummary, hasPendingPlacementResult, hasPendingLeagueResult, PLACEMENT_MATCHES, LEAGUE_MATCHES } from "./career.js";
import { meanContentScore } from "./content-score.js";

const defaultT = (_key, { defaultValue }) => defaultValue;

/** Display the active match, or the last finished match while between games. */
export function careerSlotSummary(career, t = defaultT) {
  if (!career) return null;
  const placementResult = hasPendingPlacementResult(career);
  const leagueResult = hasPendingLeagueResult(career) ? career.pendingLeagueResult : null;
  const placement = career.phase === "placement" || placementResult;
  const matches = placement ? career.placement : leagueResult?.results ?? career.period.results;
  const inProgress = Boolean(!placementResult && !leagueResult && career.currentMatch &&
    career.currentMatch.matchId !== career.lastSettlement?.matchId);
  const status = inProgress ? "playing" : matches.length ? "finished" : "notStarted";
  const number = inProgress ? matches.length + 1 : Math.max(1, matches.length);
  const total = placement ? PLACEMENT_MATCHES : LEAGUE_MATCHES;
  const matchProgress = t("career.slot.matchProgress", { number, total, defaultValue: `第 ${number} / ${total} 局` });
  const season = leagueResult?.number ?? career.period.number;
  const title = placement
    ? placementResult && career.tier
      ? t("career.slot.placedTitle", { tier: career.tier, defaultValue: `定段赛 · ${career.tier}` })
      : t("career.placement", { defaultValue: "定段赛" })
    : t("career.slot.leagueTitle", { tier: career.tier, defaultValue: `${career.tier} 联赛` });
  const statusText = {
    playing: () => t("career.slot.playing", { defaultValue: "进行中" }),
    finished: () => t("career.slot.finished", { defaultValue: "结束" }),
    notStarted: () => t("career.slot.notStarted", { defaultValue: "未开始" }),
  }[status]();
  const outcome = leagueResult?.outcome;
  const outcomeText = outcome === "promoted"
    ? t("career.promoted", { tier: leagueResult.nextTier, defaultValue: `升级至 ${leagueResult.nextTier}` })
    : outcome === "relegated"
      ? t("career.relegated", { tier: leagueResult.nextTier, defaultValue: `降级至 ${leagueResult.nextTier}` })
      : outcome === "retained"
        ? t("career.retained", { tier: leagueResult.nextTier, defaultValue: `${leagueResult.nextTier} 保级` }) : null;
  return {
    title, status, statusText, placement, number, total,
    progress: placement ? matchProgress : t("career.slot.leagueProgress", {
      season, progress: matchProgress, defaultValue: `第 ${season} 期 · ${matchProgress}`,
    }),
    points: Math.round(matches.reduce((sum, match) => sum + match.points, 0) * 10) / 10,
    contentScore: placement ? meanContentScore(matches) : null,
    outcomeText,
    action: placementResult || leagueResult
      ? t("career.slot.viewResult", { defaultValue: "查看结算" }) : careerSummary(career, t).action,
  };
}
