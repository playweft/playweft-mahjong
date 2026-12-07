import { Button } from "../shared/FocusSurface.jsx";
import { careerSummary } from "../../game/career/career.js";
import { useTranslation } from "../../i18n/preact.jsx";

export function CareerSlots({ careers = [], pending = false, onStart }) {
  const { t } = useTranslation();
  return [1, 2, 3].map((slot) => {
    const career = careers[slot - 1];
    const summary = careerSummary(career, t);
    const last = career?.lastSettlement;
    const verdict =
      last &&
      t(`career.${last.outcome}`, { tier: last.nextTier });
    return (
      <Button
        key={slot}
        type="button"
        class={`career-slot${career ? "" : " is-empty"}`}
        data-career-slot={slot}
        disabled={pending}
        aria-label={t("career.saveLabel", { slot, action: career ? summary.action : t("career.newGame") })}
        onClick={() => onStart?.(slot)}
      >
        <span class="career-slot-number" aria-hidden="true">
          {slot}
        </span>
        <span class="career-slot-info">
          <strong>{career ? summary.heading : t("career.newGame")}</strong>
          {career && (
            <span class="career-slot-progress">
              {summary.progress}
              {career.currentMatch && career.lastSettlement?.matchId !== career.currentMatch.matchId ? ` · ${t("career.resume")}` : ""}
            </span>
          )}
          {verdict && <span class="career-slot-detail">{verdict}</span>}
        </span>
        <span class="career-slot-arrow" aria-hidden="true">
          ›
        </span>
      </Button>
    );
  });
}
