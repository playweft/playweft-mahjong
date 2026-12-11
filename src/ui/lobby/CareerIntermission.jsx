import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../i18n/preact.jsx";
import { hasPendingCareerResult, LEAGUE_MATCHES, PLACEMENT_MATCHES } from "../../game/career/career.js";
import { careerMatchContentScore } from "../../game/career/content-score.js";
import { FINALS_MATCHES } from "../../game/career/finals.js";
import { careerPaipuId, careerRecentMatches } from "../../game/career/match-history.js";
import { Button } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";

function pointsText(points) {
  const rounded = Math.round(points * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}`;
}

export function CareerIntermission({ career, pending, onBack, onStart }) {
  const { t, i18n } = useTranslation();
  const [replayScores, setReplayScores] = useState(null);
  useEffect(() => {
    let mounted = true;
    import("../../storage/paipu-store.js").then(({ listMahjongPaipuSummaries }) =>
      listMahjongPaipuSummaries()).then((summaries) => {
      if (mounted) setReplayScores(new Map(summaries.map(({ id, contentScore }) => [id, contentScore])));
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  const { phase, period, finals, placement } = career;
  const isPlacement = phase === "placement";
  const results = isPlacement ? placement : (finals ?? period).results;
  const total = isPlacement ? PLACEMENT_MATCHES : finals ? FINALS_MATCHES : LEAGUE_MATCHES;
  const periodLabel = t("career.intermission.period", { period: (finals ?? period).number });
  const stage = isPlacement ? t("career.placement") : finals ? t("career.finals.title") :
    t("career.slot.leagueTitle", { tier: career.tier });
  const points = pointsText(results.reduce((sum, match) => sum + match.points, 0));
  const showResult = hasPendingCareerResult(career);
  const matches = careerRecentMatches(career).slice(-5).reverse();
  const formatScore = new Intl.NumberFormat(i18n.resolvedLanguage, { useGrouping: false });
  const matchPeriod = (match) => {
    if (match.phase === "placement") return t("career.placement");
    const label = t("career.intermission.period", { period: match.season });
    return match.phase === "finals" ? `${label} · ${t("career.intermission.finals")}` : label;
  };

  return (
    <div class="career-intermission" data-lobby-page="intermission">
      <header class="career-intermission-header">
        <Button class="career-intermission-back" type="button" disabled={pending} onClick={onBack}>
          <Icon name="chevron-left" />
          {t("career.intermission.slots")}
        </Button>
        <h2>{t("lobby.career")}</h2>
        <p class="career-intermission-stage">{isPlacement ? stage : `${stage} · ${periodLabel}`}</p>
      </header>
      <div class="career-intermission-grid">
        <Button id="career-intermission-start" class="career-intermission-start" type="button" disabled={pending} aria-busy={pending} onClick={onStart}>
          {!showResult && <span class="career-intermission-round">
            {t("career.intermission.round", { number: results.length + 1, total })}
          </span>}
          <span class="career-intermission-action">{t(showResult ? "career.slot.viewResult" : "career.nextMatch")}</span>
          <Icon name="chevron-right" />
        </Button>
        <section class="career-intermission-history" aria-labelledby="career-intermission-history">
          <header>
            <h3 id="career-intermission-history">{t("career.intermission.history")}</h3>
            <p>{t("career.intermission.total", { points })}</p>
          </header>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("career.intermission.season")}</th>
                <th scope="col">{t("career.intermission.match")}</th>
                <th scope="col">{t("career.intermission.rank")}</th>
                <th scope="col">{t("career.intermission.score")}</th>
                <th scope="col">PT</th>
                <th scope="col">{t("career.contentScore")}</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((match, index) => {
                const contentScore = match.contentScore ?? careerMatchContentScore(career, match.matchId) ??
                  replayScores?.get(careerPaipuId(match.matchId));
                const previous = matches[index - 1];
                const sectionStart = previous && (previous.season !== match.season || previous.phase !== match.phase);
                return (
                  <tr key={match.matchId} data-section-start={sectionStart || undefined}>
                    <td>{matchPeriod(match)}</td>
                    <td>{t("career.finals.match", { number: match.number })}</td>
                    <td>{t("career.intermission.placing", { rank: match.rank })}</td>
                    <td>{formatScore.format(match.score)}</td>
                    <td>{pointsText(match.points)}</td>
                    <td>{contentScore?.toFixed(1) ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!matches.length && <p class="career-intermission-empty">{t("career.intermission.empty")}</p>}
        </section>
      </div>
    </div>
  );
}
