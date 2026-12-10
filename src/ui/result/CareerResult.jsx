import { useTranslation } from "../../i18n/preact.jsx";
import { useUiModel } from "../shared/state.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { CAREER_RESULT_LABELS } from "./labels.js";
import { meanContentScore } from "../../game/career/content-score.js";
import { CAREER_TITLE, finalsStandings } from "../../game/career/finals.js";
import { FinalsStandings } from "./FinalsStandings.jsx";

export function CareerResult() {
  const [state] = useUiModel("careerResult");
  const { t } = useTranslation();
  const { visible, busy, settling, backRevealed, startRevealed, career, leagueResult, finalsResult, onStart, onBack } = state;
  const finals = finalsResult ? career?.lastFinals : null;
  const winner = finals ? finalsStandings(finals)[0] : null;
  const result = leagueResult ? career?.pendingLeagueResult : null;
  const matches = result?.results || career?.placement || [];
  const labels = CAREER_RESULT_LABELS[finals ? "finals" : result?.outcome || "placed"];
  const caption = finals ? winner.name : result
    ? `第 ${result.number} 期 · ${result.previousTier}${result.outcome === "qualified" ? "" :
      result.previousTier === result.nextTier ? " 保级" : ` → ${result.nextTier}`}`
    : "初始等级";
  const pointsText = (points) =>
    `${points > 0 ? "+" : ""}${points.toFixed(1)}`;
  const total =
    Math.round(matches.reduce((sum, match) => sum + match.points, 0) * 10) /
    10;
  const contentScore = leagueResult || finals ? null : meanContentScore(matches);
  return (
    <section
      id="career-result"
      class={`career-result${leagueResult || finals ? " is-league-result" : ""}${finals ? " is-finals-result" : ""}`}
      aria-labelledby="career-result-title"
      aria-busy={busy || settling}
      hidden={!visible}
      tabIndex={-1}
    >
      <div class="career-result-frame">
        <div class="career-result-paper">
          <div class="career-result-mode">
            <span data-career-brush="">{t("lobby.career")}</span>
          </div>
          <h2 id="career-result-title" data-career-brush="">
            {labels.title}
          </h2>
          <div class="career-result-rank">
            <strong
              id="career-result-grade"
              aria-live="polite"
              aria-label={finals ? t("career.finals.winner") : leagueResult ? "本期结算等级" : "初始等级"}
            >
              {finals ? CAREER_TITLE : career?.tier ?? "—"}
            </strong>
          </div>
          <p class="career-result-caption">{caption}</p>
          {finals ? <FinalsStandings finals={finals} /> : <table
            class="career-result-table"
            aria-label={
              result ? `第 ${result.number} 期八场联赛成绩` : "三场定段赛成绩"
            }
          >
            <thead>
              <tr>
                <th scope="col">场次</th>
                <th scope="col">顺位</th>
                <th scope="col">得点</th>
                <th scope="col">成绩</th>
              </tr>
            </thead>
            <tbody id="career-result-rows">
              {matches.map((match, index) => (
                <tr key={match.matchId}>
                  <td>
                    第
                    {["一", "二", "三", "四", "五", "六", "七", "八"][index]}
                    场
                  </td>
                  <td>{match.rank}位</td>
                  <td>{match.score}</td>
                  <td>{pointsText(match.points)}</td>
                </tr>
              ))}
            </tbody>
          </table>}
          <div class="career-result-summary">
            {!leagueResult && !finals && <p class="career-result-content-score" aria-live="polite" aria-atomic="true">
              <span class="career-result-summary-label">{t("career.contentScore", { defaultValue: "内容分" })}</span>{" "}
              <strong id="career-result-content-score">{contentScore === null ? "—" : contentScore.toFixed(1)}</strong>
            </p>}
            {!finals && <p class="career-result-sum">
              <span class="career-result-summary-label">合计</span>{" "}
              <span id="career-result-total" class="career-result-points">
                <strong>{pointsText(total)}</strong>{" "}<span class="career-result-unit">pt</span>
              </span>
            </p>}
          </div>
          <div class="career-result-actions">
            <Button
              id="career-result-back"
              type="button"
              class={backRevealed ? "is-revealed" : undefined}
              disabled={busy || !backRevealed}
              onClick={onBack}
            >
              <span data-career-brush="">{t("common.lobby")}</span>
            </Button>
            <Button
              id="career-result-start"
              class={`career-result-primary${startRevealed ? " is-revealed" : ""}`}
              type="button"
              disabled={busy || !startRevealed}
              onClick={onStart}
            >
              <span data-career-brush="">{labels.action}</span>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
