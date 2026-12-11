import { useTranslation } from "../../i18n/preact.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";

export function CareerOpening({ phase, onContinue }) {
  const { t } = useTranslation();
  const ready = phase === "ready";
  const open = phase === "reading" || ready;
  const showContinue = ready || phase === "leaving";

  return (
    <section
      id="career-opening"
      class={`career-opening${open ? " is-open" : ""}`}
      aria-label={t("lobby.career")}
      aria-describedby="career-opening-story"
      tabIndex={-1}
    >
      <div id="career-opening-story" class="career-opening-story">
        {t("career.openingStory").split("\n\n").map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      </div>
      <Button type="button" disabled={!ready} class={showContinue ? "is-revealed" : undefined} onClick={onContinue}>
        {t("common.continue")}
        <Icon name="chevron-right" />
      </Button>
    </section>
  );
}
