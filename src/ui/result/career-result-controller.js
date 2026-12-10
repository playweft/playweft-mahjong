import {
  hasPendingLeagueResult,
  hasPendingFinalsResult,
  hasPendingPlacementResult,
  isPlacementScoringPending,
} from "../../game/career/career.js";
import { RESULT_ACTION_REVEAL_DELAY_MS } from "../../game/rules/constants.js";

export { CAREER_RESULT_LABELS } from "./labels.js";
import { uiStateFor } from "../shared/state.jsx";

const PENDING_PLACEMENT_BACK_DELAY_MS = 2500;

export function createMahjongCareerResult({
  document,
  careerStore,
  flush,
  onStartLeague,
  onReturnToLobby,
  showError,
}) {
  const panel = document.querySelector("#career-result");
  const view = uiStateFor(document).careerResult;
  const window = document.defaultView;
  let busy = false,
    slot = null,
    previousFocus,
    leagueResult = false,
    finalsResult = false,
    revealTimer;
  function schedulePlacementActions(settling) {
    window.clearTimeout(revealTimer);
    // Scoring can take longer than the read time. Offer a way back while it runs.
    revealTimer = window.setTimeout(() => {
      view.commit({ backRevealed: true, startRevealed: !settling });
    }, settling ? PENDING_PLACEMENT_BACK_DELAY_MS : RESULT_ACTION_REVEAL_DELAY_MS);
  }
  function show(career) {
    const placement = hasPendingPlacementResult(career);
    finalsResult = hasPendingFinalsResult(career);
    if (!placement && !finalsResult && !hasPendingLeagueResult(career)) return false;
    leagueResult = !placement && !finalsResult;
    slot = careerStore.activeSlot;
    previousFocus = document.activeElement;
    const settling = isPlacementScoringPending(career);
    window.clearTimeout(revealTimer);
    view.commit({ career, leagueResult, finalsResult, visible: true, settling,
      backRevealed: !placement, startRevealed: !placement });
    (placement ? panel : panel.querySelector("#career-result-start")).focus({ preventScroll: true });
    if (placement) schedulePlacementActions(settling);
    return true;
  }
  function hide() {
    window.clearTimeout(revealTimer);
    view.commit({ visible: false });
    if (previousFocus?.isConnected && !previousFocus.closest("[hidden]"))
      previousFocus.focus({ preventScroll: true });
  }
  async function finish(callback) {
    if (busy || !view.getSnapshot().visible || !slot) return;
    busy = true;
    view.commit({ busy });
    try {
      if (finalsResult) careerStore.acknowledgeFinalsResult();
      else if (leagueResult) careerStore.acknowledgeLeagueResult();
      else if (!view.getSnapshot().settling) careerStore.acknowledgePlacementResult();
      await flush();
      await callback(slot);
      hide();
    } catch (error) {
      showError(error?.message || "生涯结果保存失败，请重试");
    } finally {
      busy = false;
      view.commit({ busy });
    }
  }
  view.commit({
    onStart: () => { if (view.getSnapshot().startRevealed) void finish(onStartLeague); },
    onBack: () => { if (view.getSnapshot().backRevealed) void finish(onReturnToLobby); },
  });
  return {
    show,
    refresh(career) {
      const current = view.getSnapshot();
      if (!current.visible || current.career?.careerId !== career?.careerId) return;
      const settling = isPlacementScoringPending(career);
      view.commit({ career, settling });
      if (current.settling && !settling) schedulePlacementActions(false);
    },
    hide,
    destroy() {
      hide();
      view.commit({ onStart: undefined, onBack: undefined });
    },
  };
}
