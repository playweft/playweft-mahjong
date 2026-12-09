import { useTranslation } from "../../i18n/preact.jsx";
import { HUMAN_ID } from "../../game/rules/constants.js";
import { FINALS_MATCHES, finalsStandings } from "../../game/career/finals.js";

export const finalsPointsText = (points) => `${points > 0 ? "+" : ""}${points.toFixed(1)}`;

export function FinalsStandings({ finals }) {
  const { t } = useTranslation();
  return <table class="career-result-table career-finals-table" aria-label={t("career.finals.standings")}>
    <thead><tr>
      <th scope="col">{t("career.finals.rank")}</th>
      <th scope="col">{t("career.finals.player")}</th>
      {Array.from({ length: FINALS_MATCHES }, (_, index) => <th scope="col" key={index}>
        {t("career.finals.match", { number: index + 1 })}
      </th>)}
      <th scope="col">{t("career.finals.total")}</th>
    </tr></thead>
    <tbody id="career-result-rows">{finalsStandings(finals).map((player) => <tr key={player.id}
      data-finalist={player.id} class={player.id === HUMAN_ID ? "is-own-result" : undefined}>
      <td>{player.rank}</td>
      <th scope="row" title={player.name}>{player.name}</th>
      {player.results.map((result, index) => <td key={index}>{finalsPointsText(result.points)}</td>)}
      <td>{finalsPointsText(player.points)}</td>
    </tr>)}</tbody>
  </table>;
}
