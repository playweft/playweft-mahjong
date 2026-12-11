import { useTranslation } from "../../i18n/preact.jsx";
import { useUiModel } from "../shared/state.jsx";
import { Button } from "../shared/FocusSurface.jsx";

export function MatchSummary() {
  const [state, model] = useUiModel("matchSummary");
  const { t } = useTranslation();
  const {
    visible,
    career,
    actionsRevealed,
    busy,
    room,
    rows,
    portraitSource,
    portraitPosition,
    portraitLoaded,
  } = state;
  return (
    <section
      id="match-summary"
      class="match-summary"
      aria-label="最终排名"
      hidden={!visible}
    >
      <div class="match-summary-layout">
        <div class="match-summary-photo" aria-hidden="true">
          <div
            id="match-summary-photo-crop"
            class={`match-summary-photo-crop${portraitLoaded && portraitSource ? " is-custom" : ""}`}
            style={{ "--match-summary-portrait-position": portraitPosition }}
          >
            <img
              id="match-summary-photo-image"
              alt=""
              src={portraitSource || undefined}
              data-source={portraitSource || undefined}
              hidden={!portraitLoaded || !portraitSource}
              onLoad={() => {
                if (model.getSnapshot().portraitSource === portraitSource)
                  model.patch({ portraitLoaded: true });
              }}
              onError={() => {
                if (model.getSnapshot().portraitSource === portraitSource)
                  model.patch({ portraitSource: "", portraitLoaded: false });
              }}
            />
          </div>
        </div>
        <table class="match-summary-table" aria-label="最终分数">
          <tbody id="match-summary-rows">
            {rows.map((entry) => (
              <tr key={entry.seat}>
                <td>{entry.rank}位</td>
                <td>{entry.name}</td>
                <td>{entry.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div class={`match-summary-actions${actionsRevealed ? " is-revealed" : ""}`}>
          <Button id="match-summary-rematch" type="button" disabled={busy || !actionsRevealed}>
            {state.replay ? "再次播放" : career ? t("career.nextMatch") : "再来一局"}
          </Button>
          <Button id="match-summary-setup" type="button" hidden={room} disabled={busy || !actionsRevealed}>
            {t(career ? "career.intermission.back" : "common.lobby")}
          </Button>
        </div>
      </div>
    </section>
  );
}
