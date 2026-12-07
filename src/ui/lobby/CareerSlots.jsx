import { Button } from "../shared/FocusSurface.jsx";
import { careerSlotSummary } from "../../game/career/slot-summary.js";
import { useTranslation } from "../../i18n/preact.jsx";
import { useEffect, useRef } from "preact/hooks";

const LONG_PRESS_MS = 550;
const MOVE_TOLERANCE = 10;

function CareerSlot({ slot, career, pending, onStart, onDelete }) {
  const { t } = useTranslation();
  const press = useRef(null);
  const buttonRef = useRef(null);
  const suppressClick = useRef(false);
  function cancelPress() {
    if (press.current) press.current.window.clearTimeout(press.current.timer);
    press.current = null;
  }
  useEffect(() => {
    const document = buttonRef.current?.ownerDocument;
    const window = document?.defaultView;
    if (!window) return cancelPress;
    const cancelWhenHidden = () => { if (document.hidden) cancelPress(); };
    // A hidden/backgrounded view must not finish an old long press.
    document.addEventListener("visibilitychange", cancelWhenHidden);
    window.addEventListener("blur", cancelPress);
    return () => {
      cancelPress();
      document.removeEventListener("visibilitychange", cancelWhenHidden);
      window.removeEventListener("blur", cancelPress);
    };
  }, [pending, career]);

  function pointerDown(event) {
    cancelPress();
    suppressClick.current = false;
    if (!career || pending || event.button !== 0 || event.isPrimary === false ||
      !["touch", "pen"].includes(event.pointerType)) return;
    const button = event.currentTarget;
    const ownerWindow = button.ownerDocument.defaultView;
    const gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, window: ownerWindow };
    gesture.timer = ownerWindow.setTimeout(() => {
      press.current = null;
      if (!button.isConnected || button.disabled || button.closest("[hidden], [inert]")) return;
      // Keep suppressing the release click even when the confirmation is cancelled.
      suppressClick.current = true;
      onDelete?.(slot);
    }, LONG_PRESS_MS);
    press.current = gesture;
    button.setPointerCapture?.(event.pointerId);
  }
  function keyDown(event) {
    if (pending || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      cancelPress();
      const slots = [...event.currentTarget.closest(".career-slots").querySelectorAll("[data-career-slot]:not(:disabled)")];
      const index = slots.indexOf(event.currentTarget);
      slots[Math.max(0, Math.min(slots.length - 1, index + (event.key === "ArrowUp" ? -1 : 1)))]?.focus();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      cancelPress();
      if (career && !event.repeat) onDelete?.(slot);
    } else if (event.key === "Enter" || event.key === " ") {
      suppressClick.current = false;
    }
  }
  const summary = careerSlotSummary(career, t);
  const points = summary ? `${summary.points > 0 ? "+" : ""}${summary.points.toFixed(1)}` : null;
  const contentScore = summary?.contentScore == null ? "—" : summary.contentScore.toFixed(1);
  const accessibleLabel = [
    t("career.saveLabel", { slot, action: summary?.action ?? t("career.newGame") }),
    ...(summary ? [summary.title, summary.progress, summary.statusText, `${points} pt`,
      summary.placement ? `${t("career.contentScore")} ${contentScore}` : summary.outcomeText] : []),
  ].filter(Boolean).join(" · ");
  return (
    <Button
      ref={buttonRef}
      type="button"
      class={`career-slot${career ? "" : " is-empty"}`}
      data-career-slot={slot}
      disabled={pending}
      aria-label={accessibleLabel}
      aria-description={career ? t("career.deleteHint") : undefined}
      aria-keyshortcuts={career ? "ArrowUp ArrowDown Delete Backspace" : "ArrowUp ArrowDown"}
      onKeyDown={keyDown}
      onPointerDown={pointerDown}
      onPointerMove={(event) => {
        const gesture = press.current;
        if (gesture?.pointerId === event.pointerId &&
          Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > MOVE_TOLERANCE) {
          suppressClick.current = true;
          cancelPress();
        }
      }}
      onPointerUp={cancelPress}
      onPointerCancel={() => { suppressClick.current = true; cancelPress(); }}
      onLostPointerCapture={cancelPress}
      onContextMenu={(event) => { if (career) event.preventDefault(); }}
      onClick={(event) => {
        if (suppressClick.current) { event.preventDefault(); return; }
        onStart?.(slot);
      }}
    >
      <span class="career-slot-number" aria-hidden="true">
        {slot}
      </span>
      <span class="career-slot-info">
        <span class="career-slot-heading">
          <strong class="career-slot-title">{summary?.title ?? t("career.newGame")}</strong>
          {summary && <span class="career-slot-status" data-career-status={summary.status}>{summary.statusText}</span>}
        </span>
        {summary && <>
          <span class="career-slot-progress">{summary.progress}</span>
          <span class="career-slot-metrics">
            <span class="career-slot-metric">
              <strong>{points}<span class="career-slot-unit"> pt</span></strong>
            </span>
            {summary.placement && <span class="career-slot-metric">
              <span class="career-slot-metric-label">{t("career.contentScore")}</span>
              <strong>{contentScore}</strong>
            </span>}
            {summary.outcomeText && <span class="career-slot-outcome">{summary.outcomeText}</span>}
          </span>
        </>}
      </span>
    </Button>
  );
}

export function CareerSlots({ careers = [], pending = false, onStart, onDelete }) {
  return [1, 2, 3].map((slot) => (
    <CareerSlot key={slot} slot={slot} career={careers[slot - 1]} pending={pending} onStart={onStart} onDelete={onDelete} />
  ));
}
