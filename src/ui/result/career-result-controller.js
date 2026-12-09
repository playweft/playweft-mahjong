import {
  hasPendingLeagueResult,
  hasPendingFinalsResult,
  hasPendingPlacementResult,
  isPlacementScoringPending,
} from "../../game/career/career.js";

export { CAREER_RESULT_LABELS } from "./labels.js";
import { uiStateFor } from "../shared/state.jsx";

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
  let busy = false,
    slot = null,
    previousFocus,
    leagueResult = false,
    finalsResult = false;
  function show(career) {
    const placement = hasPendingPlacementResult(career);
    finalsResult = hasPendingFinalsResult(career);
    if (!placement && !finalsResult && !hasPendingLeagueResult(career)) return false;
    leagueResult = !placement && !finalsResult;
    slot = careerStore.activeSlot;
    previousFocus = document.activeElement;
    const settling = isPlacementScoringPending(career);
    view.commit({ career, leagueResult, finalsResult, visible: true, settling });
    panel.querySelector(settling ? "#career-result-back" : "#career-result-start").focus({ preventScroll: true });
    return true;
  }
  function hide() {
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
    onStart: () => { if (!view.getSnapshot().settling) void finish(onStartLeague); },
    onBack: () => void finish(onReturnToLobby),
  });
  return {
    show,
    refresh(career) {
      if (view.getSnapshot().visible && view.getSnapshot().career?.careerId === career?.careerId)
        view.commit({ career, settling: isPlacementScoringPending(career) });
    },
    hide,
    destroy() {
      hide();
      view.commit({ onStart: undefined, onBack: undefined });
    },
  };
}
