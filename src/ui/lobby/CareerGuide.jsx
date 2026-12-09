import { leagueThresholds, LEAGUE_MATCHES, LEAGUE_TIER_STEP } from "../../game/career/career.js";
import { FINALS_MATCHES, FINALS_QUALIFICATION_POINTS } from "../../game/career/finals.js";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useTranslation } from "../../i18n/preact.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";

const DESCRIPTION_ID = "career-guide-description";

export function CareerGuide() {
  const { t } = useTranslation();
  const container = useRef(null);
  const timer = useRef(null);
  const interaction = useRef({ pinned: false, hovered: false, focused: false });
  const [open, setOpen] = useState(false);

  function cancelTimer() {
    clearTimeout(timer.current);
    timer.current = null;
  }
  function close() {
    cancelTimer();
    interaction.current.pinned = false;
    setOpen(false);
  }
  function show() {
    cancelTimer();
    setOpen(true);
  }
  function scheduleClose() {
    cancelTimer();
    const { pinned, hovered, focused } = interaction.current;
    if (!pinned && !hovered && !focused) timer.current = setTimeout(close, 180);
  }

  useLayoutEffect(() => cancelTimer, []);
  useLayoutEffect(() => {
    if (!open) return;
    const element = container.current;
    const document = element.ownerDocument;
    const outside = (event) => { if (!element.contains(event.target)) close(); };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  return (
    <div
      class="career-guide"
      ref={container}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch") return;
        interaction.current.hovered = true;
        cancelTimer();
        if (!open) timer.current = setTimeout(show, 350);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "touch") return;
        interaction.current.hovered = false;
        scheduleClose();
      }}
    >
      <Button
        class="career-guide-trigger"
        type="button"
        aria-label={t("lobby.guide")}
        aria-expanded={open}
        aria-controls={DESCRIPTION_ID}
        aria-describedby={open ? DESCRIPTION_ID : undefined}
        onPointerDown={() => { interaction.current.focused = false; }}
        onFocus={(event) => {
          interaction.current.focused = event.currentTarget.hasAttribute("data-focus-visible-added");
          if (interaction.current.focused) show();
        }}
        onBlur={() => {
          interaction.current.focused = false;
          scheduleClose();
        }}
        onClick={() => {
          if (interaction.current.pinned) close();
          else {
            interaction.current.pinned = true;
            show();
          }
        }}
      >
        <Icon name="circle-question-mark" />
      </Button>
      <GuideDescription
        id={DESCRIPTION_ID}
        role="tooltip"
        data-open={open || undefined}
        aria-hidden={!open}
        inert={!open}
      />
    </div>
  );
}

function GuideDescription(props) {
  const { t } = useTranslation();
  const reference = leagueThresholds("C3");
  return (
    <div {...props} class="career-guide-tooltip">
      <p class="career-rules">
        {t("lobby.placementRules")}
        <br />
        {t("lobby.leagueRules", { matches: LEAGUE_MATCHES, promotion: reference.promotion,
          relegation: Math.abs(reference.relegation), tierStep: LEAGUE_TIER_STEP })}
        <br />
        {t("lobby.finalsRules", { points: FINALS_QUALIFICATION_POINTS, matches: FINALS_MATCHES })}
        <br />
        E1 → D3 → D2 → D1 → C3 → C2 → C1 → B2 → B1 → A2 → A1
      </p>
      <p class="career-evaluation-note">{t("lobby.evaluationNote")}</p>
    </div>
  );
}
