import { asArray, matchResultRows, resultDetailPageCount } from "../game/rules/game-format.js";
import { mahjongPresentationSeat } from "../game/rules/seat-order.js";
import { RESULT_ACTION_REVEAL_DELAY_MS } from "../game/rules/constants.js";

const RESULT_PAGE_TRANSITION_MS = 920;
const RESULT_EXIT_DURATION_MS = 320;
const NEW_HAND_TABLE_PAUSE_MS = 360;
const MATCH_SUMMARY_PORTRAIT_POSITIONS = [
  "0% 0%",
  "100% 0%",
  "0% 100%",
  "100% 100%",
];
const MATCH_SUMMARY_POSITIONS = ["bottom", "right", "top", "left"];


/** Owns result-page progression and its transitions, separate from table input. */
export function createMahjongTableResults({
  ui, elements, window: browserWindow, getState, getViewerSeat, getMode, getPlayerName,
  getThemeDefaultNames, viewerNameIsAuthoritative, presentationViewerSeat,
  domView, resultHandRenderer, visualRenderer, dispatch, isActionInFlight,
  renderCurrentState, renderResultExitTable, refresh, syncMatchMusic,
  onRestartMatch, onReturnToSetup, onReplayAdvance, onReplayResultExitStart,
  onRerollPortraits, onShowMatchSummary,
}) {
  let active = true;
  const pendingWaits = new Set();
  let resultPageIndex = 0;
  let resultPageKey = "";
  let resultPageReadyPending = false;
  let resultPageAnimating = false;
  let matchSummaryVisible = false;
  let summaryActionsTimer;
  async function continueResult() {
    if (
      resultPageAnimating ||
      matchSummaryVisible ||
      getState()?.phase !== "hand_ended" ||
      elements.result.hidden ||
      elements.result.inert
    )
      return;
    if (getMode?.() === "room") {
      if (getState().matchEnded && getState().resultSummaryVisible) return;
      if (
        getState().resultPageReady === true ||
        resultPageReadyPending ||
        isActionInFlight?.()
      )
        return;
      resultPageReadyPending = true;
      const defaultNames = getThemeDefaultNames?.();
      domView.renderResult(getState(), getPlayerName?.(), true, resultPageIndex, {
        defaultNames,
        playerNameIsAuthoritative: viewerNameIsAuthoritative(),
        viewerSeat: getViewerSeat() || 1,
        resultPageReady: true,
      });
      resultHandRenderer.render(getState(), resultPageIndex, getPlayerName?.(), {
        defaultNames,
        playerNameIsAuthoritative: viewerNameIsAuthoritative(),
        viewerSeat: getViewerSeat() || 1,
        resultPageReady: true,
      });
      const waiting = await advanceFromResult({ type: "result_ready" });
      if (!waiting) {
        resultPageReadyPending = false;
        renderCurrentState();
      }
      return;
    }
    const detailCount = resultDetailPageCount(getState());
    resultPageAnimating = true;
    ui.result.commit({ busy: true });
    try {
      if (resultPageIndex < detailCount) {
        const outgoing = elements.resultDetailContent.cloneNode(true);
        copyCanvasBitmaps(elements.resultDetailContent, outgoing);
        for (const node of [outgoing, ...outgoing.querySelectorAll("[id]")])
          node.removeAttribute("id");
        outgoing.classList.add("is-step-previous");
        outgoing.setAttribute("aria-hidden", "true");
        elements.resultTrack.prepend(outgoing);
        resultPageIndex += 1;
        const defaultNames = getThemeDefaultNames?.();
        domView.renderResult(getState(), getPlayerName?.(), true, resultPageIndex, {
          defaultNames,
          playerNameIsAuthoritative: viewerNameIsAuthoritative(),
          viewerSeat: getViewerSeat() || 1,
        });
        resultHandRenderer.render(getState(), resultPageIndex, getPlayerName?.(), {
          defaultNames,
          playerNameIsAuthoritative: viewerNameIsAuthoritative(),
          viewerSeat: getViewerSeat() || 1,
        });
        void elements.resultTrack.offsetWidth;
        elements.resultTrack.classList.add("is-step-advancing");
        await waitForAnimation(
          elements.resultTrack,
          "result-page-step",
          RESULT_PAGE_TRANSITION_MS,
        );
        if (!active) return;
        return;
      }
      if (getState().matchEnded) {
        showMatchSummary();
        return;
      }
      syncMatchMusic({ transition: "next-hand" });
      const advanced = await advanceFromResult({ type: "next_hand" });
      if (!advanced && getState()?.phase === "hand_ended") syncMatchMusic();
    } finally {
      resultPageAnimating = false;
      ui.result.commit({ busy: false });
      resetResultPageTrack();
      if (getState()?.phase === "hand_ended")
        ui.result.commit({ exiting: false });
    }
  }

  async function restartMatchFromSummary() {
    if (
      !matchSummaryVisible ||
      !ui.matchSummary.getSnapshot().actionsRevealed ||
      !getState()?.matchEnded ||
      resultPageAnimating
    )
      return;
    resultPageAnimating = true;
    ui.matchSummary.commit({ busy: true });
    try {
      if (await onRestartMatch?.()) return;
      syncMatchMusic({ transition: "next-hand" });
      const advanced = await advanceFromResult({ type: "new_match" });
      if (!advanced && getState()?.phase === "hand_ended") syncMatchMusic();
    } finally {
      resultPageAnimating = false;
      ui.matchSummary.commit({ busy: false });
      resetResultPageTrack();
      if (getState()?.phase === "hand_ended")
        ui.result.commit({ exiting: false });
    }
  }

  async function returnToSetupFromSummary() {
    if (
      getMode?.() !== "solo" ||
      !matchSummaryVisible ||
      !ui.matchSummary.getSnapshot().actionsRevealed ||
      !getState()?.matchEnded ||
      resultPageAnimating
    )
      return;
    resultPageAnimating = true;
    ui.matchSummary.commit({ busy: true });
    try {
      ui.lobby.commit({ leaving: false });
      ui.lobby.commit({ preparedForResultExit: true });
      ui.lobby.commit({ visible: true });
      ui.result.commit({ exiting: true });
      await waitForAnimation(
        elements.result,
        "result-screen-exit",
        RESULT_EXIT_DURATION_MS,
      );
      if (!active) return;
      hideMatchSummary();
      syncMatchMusic({ enabled: false });
      await onReturnToSetup?.();
    } finally {
      resultPageAnimating = false;
      ui.matchSummary.commit({ busy: false });
      resetResultPageTrack();
      ui.result.commit({ exiting: false });
    }
  }

  async function advanceFromResult(action) {
    if (getMode?.() === "replay") return onReplayAdvance?.(action) ?? false;
    if (getMode?.() === "room") {
      if (!getState() || isActionInFlight?.()) return false;
      await dispatch?.(action);
      return isActionInFlight?.() === true;
    }
    return dispatch?.(action, {
      onAcceptedProjection: async (projection) => {
        if (!active) return;
        renderResultExitTable(projection?.state);
        ui.result.commit({ exiting: true });
        await waitForAnimation(
          elements.result,
          "result-screen-exit",
          RESULT_EXIT_DURATION_MS,
        );
        if (!active) return;
        hideMatchSummary();
        ui.result.commit({ suppressed: true });
        ui.result.commit({ exiting: false });
        await waitForDelay(NEW_HAND_TABLE_PAUSE_MS);
        if (!active) return;
        visualRenderer.prepareDealIn();
        if (action.type === "new_match") await onRerollPortraits?.();
        await refresh(projection, { animateDealIn: true });
      },
    });
  }

  async function dismissResultForReplay() {
    if (getState()?.phase !== "hand_ended" || elements.result.hidden) return;
    renderResultExitTable(getState());
    onReplayResultExitStart?.();
    ui.result.commit({ exiting: true });
    try {
      await waitForAnimation(
        elements.result,
        "result-screen-exit",
        RESULT_EXIT_DURATION_MS,
      );
      if (!active) return;
      hideMatchSummary();
      ui.result.commit({ suppressed: true });
      await waitForDelay(NEW_HAND_TABLE_PAUSE_MS);
      if (!active) return;
      visualRenderer.prepareDealIn();
    } finally {
      ui.result.commit({ exiting: false });
    }
  }

  function syncResultPage(current) {
    const key =
      current?.phase === "hand_ended"
        ? [
            current.roundWind,
            current.handNumber,
            current.moveCount,
            current.winType || "draw",
            ...asArray(current.winners),
          ].join(":")
        : "";
    const page =
      current?.phase === "hand_ended" && getMode?.() === "room"
        ? Math.max(0, Number(current.resultPage) || 0)
        : 0;
    resultPageReadyPending = current?.resultPageReady === true;
    const keyChanged = key !== resultPageKey;
    const pageChanged = page !== resultPageIndex;
    if (!keyChanged && !pageChanged) return;
    resultPageKey = key;
    resultPageIndex = page;
    resultPageAnimating = false;
    if (current?.resultSummaryVisible === true) showMatchSummary();
    else hideMatchSummary();
    ui.result.commit({ busy: current?.resultPageReady === true });
    ui.result.commit({ exiting: false });
    resetResultPageTrack();
  }

  function clearResultPageReadyPending() {
    if (!resultPageReadyPending) return;
    resultPageReadyPending = false;
    renderCurrentState();
  }

  function showMatchSummary() {
    if (!getState()?.matchEnded) return;
    if (onShowMatchSummary?.(getState())) {
      resultHandRenderer.hide();
      return;
    }
    matchSummaryVisible = true;
    domView.setMatchSummary({ visible: true, room: getMode?.() === "room" });
    resultHandRenderer.hide();
    renderMatchSummary();
  }

  function hideMatchSummary() {
    matchSummaryVisible = false;
    clearSummaryActionsTimer();
    domView.setMatchSummary({ visible: false, room: false, actionsRevealed: false });
  }

  function clearSummaryActionsTimer() {
    browserWindow.clearTimeout(summaryActionsTimer);
    summaryActionsTimer = undefined;
  }

  function renderMatchSummary() {
    if (
      summaryActionsTimer === undefined &&
      !ui.matchSummary.getSnapshot().actionsRevealed &&
      !elements.result.hidden && !elements.result.inert
    ) {
      summaryActionsTimer = browserWindow.setTimeout(() => {
        summaryActionsTimer = undefined;
        ui.matchSummary.commit({ actionsRevealed: true });
      }, RESULT_ACTION_REVEAL_DELAY_MS);
    }
    const rows = matchResultRows(getState(), getPlayerName?.(), {
      defaultNames: getThemeDefaultNames?.(),
      playerNameIsAuthoritative: viewerNameIsAuthoritative(),
      viewerSeat: presentationViewerSeat(),
    });
    const winner = rows[0];
    if (!winner) return;
    domView.setMatchSummary({ rows });
    renderMatchSummaryPortrait(winner.seat);
  }

  function renderMatchSummaryPortrait(seat) {
    const index = mahjongPresentationSeat(seat, presentationViewerSeat()) - 1;
    const position = MATCH_SUMMARY_POSITIONS[index] || "bottom";
    const stationImage = elements.stations[position]?.querySelector(
      "[data-player-avatar]",
    );
    const source = stationImage?.dataset.source || "";
    domView.setMatchSummary({ portraitSource: source,
      portraitPosition: MATCH_SUMMARY_PORTRAIT_POSITIONS[index] || "0% 0%" });
  }

  function isResultBlankSpace(target) {
    return (
      target === elements.result ||
      target === elements.resultStage ||
      target === elements.resultTrack ||
      target === elements.resultDetailContent ||
      target === elements.resultScoreContent
    );
  }

  function copyCanvasBitmaps(source, clone) {
    const sourceCanvases = source.querySelectorAll("canvas");
    const cloneCanvases = clone.querySelectorAll("canvas");
    sourceCanvases.forEach((canvas, index) => {
      const copy = cloneCanvases[index];
      if (!copy) return;
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext("2d")?.drawImage(canvas, 0, 0);
    });
  }

  function resetResultPageTrack() {
    const { resultTrack } = elements;
    resultTrack.classList.add("is-step-resetting");
    resultTrack
      .querySelectorAll(".is-step-previous")
      .forEach((page) => page.remove());
    resultTrack.classList.remove("is-step-advancing");
    void resultTrack.offsetWidth;
    resultTrack.classList.remove("is-step-resetting");
  }

  function waitForDelay(duration) {
    return new Promise((resolve) => {
      const finish = () => { browserWindow.clearTimeout(timer); pendingWaits.delete(finish); resolve(); };
      const timer = browserWindow.setTimeout(finish, duration);
      pendingWaits.add(finish);
    });
  }

  function waitForAnimation(element, animationName, duration) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        pendingWaits.delete(finish);
        element.removeEventListener("animationend", handleAnimationEnd);
        browserWindow.clearTimeout(fallbackTimer);
        resolve();
      };
      const handleAnimationEnd = (event) => {
        if (event.target === element && event.animationName === animationName)
          finish();
      };
      const fallbackTimer = browserWindow.setTimeout(finish, duration + 100);
      pendingWaits.add(finish);
      element.addEventListener("animationend", handleAnimationEnd);
    });
  }

  return {
    get pageIndex() { return resultPageIndex; },
    get readyPending() { return resultPageReadyPending; },
    get summaryVisible() { return matchSummaryVisible; },
    continueResult, restartMatchFromSummary, returnToSetupFromSummary,
    dismissResultForReplay, syncResultPage, clearResultPageReadyPending,
    renderMatchSummary, isResultBlankSpace,
    destroy() { active = false; clearSummaryActionsTimer(); for (const finish of pendingWaits) finish(); },
    reset() {
      resultPageIndex = 0; resultPageKey = "";
      resultPageReadyPending = false; resultPageAnimating = false;
      hideMatchSummary(); resetResultPageTrack();
    },
  };
}
