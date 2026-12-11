import { createMahjongTableResults } from "./table-results-controller.js";
import { uiStateFor } from "../ui/shared/state.jsx";
import { createMahjongTableAudio } from "./table-audio-controller.js";
import {
  AUTO_DECISION_DELAY_MS,
  DRAW_REVEAL_CARD_DELAY_MS,
  DRAW_REVEAL_CARD_GAP_MS,
  DRAW_REVEAL_VISIBLE_BASE_MS,
  DRAW_REVEAL_VISIBLE_EXTENSION_MS,
  DRAW_REVEAL_VISIBLE_PER_TENPAI_PLAYER_MS,
  HAND_END_PRESENTATION_DELAY_MS,
  HAND_INSERTION_DELAY_MS,
} from "../game/rules/constants.js";
import {
  asArray,
  canDiscardHandTile,
  clearedTableState,
  deferredHandInsertion,
  exhaustiveDrawPresentation,
} from "../game/rules/game-format.js";
import {
  applyMahjongPendingDiscard,
  createMahjongPendingDiscard,
  pendingDiscardState,
} from "../ui/table/pending-discard.js";
import { createMahjongTableTenpaiState } from "../ui/table/table-tenpai-state.js";
import {
  mahjongPresentationSeat,
  mahjongSeatForPlayer,
} from "../game/rules/seat-order.js";
import { roomActionStateKey } from "../game/rules/room-action-reconciliation.js";
import { SCORE_DISPLAY_DURATION_MS } from "../render/three-console.js";

const KAN_DRAW_PAUSE_MS = 300;

/**
 * Owns the table projection and every visual/audio consequence of it. The
 * session controller owns rule actions; accepted projections enter here and
 * effects are always isolated from that authoritative action lifecycle.
 */
export function createMahjongTableController({
  document = window.document,
  window: browserWindow = window,
  elements,
  domView,
  visualRenderer,
  resultHandRenderer,
  presentation,
  effectRunner,
  settingsDialog,
  matchMusicController,
  riverTileSound,
  humanId,
  getGame,
  getGameInitializing,
  getMode,
  getPlayerName,
  playerNameIsAuthoritative,
  getThemeAssetUrl,
  getRoomCharacterVoiceSource,
  getThemeDefaultNames,
  ensurePlayerPresentations,
  getThemeMatchMusicUrl,
  getThemeRiichiMusicUrl,
  dispatch,
  isActionInFlight,
  scheduleAi,
  onRerollPortraits,
  onReplayAdvance,
  onReplayResultExitStart,
  onReturnToSetup,
  onRestartMatch,
  onShowMatchSummary,
} = {}) {
  const ui = uiStateFor(document);
  let state;
  let viewerSeat = 1;
  let viewerRole = "player";
  let serverTimeAtSync = 0;
  let visibleEvents = [];
  let selectedTileId = 0;
  let riichiMode = false;
  let selectionBeforeRiichi = 0;
  let pendingDiscard = null;
  let pendingDiscardRecovery = null;
  let discardSubmissionPending = false;
  let actionInFlight = null;
  const tenpaiState = createMahjongTableTenpaiState();
  let riichiTenpaiRequest = 0;
  let riichiTenpaiKey = "";
  let scoreDisplayMode = "score";
  let scoreDisplayTimer = 0;
  const audio = createMahjongTableAudio({
    document, window: browserWindow, getState: () => state, getGame, getGameInitializing, getMode,
    getThemeMatchMusicUrl, getThemeRiichiMusicUrl, getThemeAssetUrl, getRoomCharacterVoiceSource,
    presentationViewerSeat, settingsDialog, matchMusicController, riverTileSound, visualRenderer, effectRunner,
  });
  const { syncMatchMusic, syncMatchMusicForHandState, applyMatchMusicVolume,
    applyAudioVolumes, playRiverTileSound, playRoleVoices, cancelPendingRiverTileSound } = audio;
  const results = createMahjongTableResults({
    ui, elements, window: browserWindow, getState: () => state, getViewerSeat: () => viewerSeat,
    getMode, getPlayerName, getThemeDefaultNames, viewerNameIsAuthoritative,
    presentationViewerSeat, domView, resultHandRenderer, visualRenderer,
    dispatch, isActionInFlight, renderCurrentState, renderResultExitTable, refresh,
    syncMatchMusic, onRestartMatch, onReturnToSetup, onReplayAdvance,
    onReplayResultExitStart, onRerollPortraits, onShowMatchSummary,
  });
  const { continueResult, restartMatchFromSummary, returnToSetupFromSummary,
    dismissResultForReplay, syncResultPage, clearResultPageReadyPending,
    renderMatchSummary, isResultBlankSpace } = results;



  function getState() {
    return state;
  }

  function projectionViewerSeat(projection) {
    const players = asArray(projection?.state?.players);
    const viewerPlayerId =
      projection?.viewer?.playerId || projection?.state?.viewerPlayerId || "";
    const derivedSeat = viewerPlayerId
      ? mahjongSeatForPlayer(players, viewerPlayerId)
      : 0;
    if (derivedSeat > 0) return derivedSeat;
    const annotatedSeat = Number(projection?.viewer?.seat);
    if (Number.isInteger(annotatedSeat) && annotatedSeat >= 1 && annotatedSeat <= 4)
      return annotatedSeat;
    const fallbackSeat = players.indexOf(humanId) + 1;
    return fallbackSeat > 0 ? fallbackSeat : 1;
  }

  function projectionViewerRole(projection) {
    const explicitRole = projection?.viewer?.role;
    if (explicitRole === "spectator" || explicitRole === "player")
      return explicitRole;
    const players = asArray(projection?.state?.players);
    const viewerPlayerId =
      projection?.viewer?.playerId || projection?.state?.viewerPlayerId || "";
    if (!players.length || !viewerPlayerId) return "player";
    return players.includes(viewerPlayerId)
      ? "player"
      : "spectator";
  }

  function localContextState(current = state) {
    if (!current) return current;
    return {
      ...current,
      viewerSeat,
      viewerPlayerId:
        viewerRole === "spectator"
          ? ""
          : current.viewerPlayerId || current.players?.[viewerSeat - 1] || humanId,
    };
  }

  function isRiichiMode() {
    return riichiMode;
  }

  function isReplayReadOnly() {
    return getMode?.() === "replay";
  }

  function isSpectator() {
    return viewerRole === "spectator";
  }

  function isReadOnly() {
    return isReplayReadOnly() || isSpectator();
  }

  function viewerNameIsAuthoritative() {
    return !isSpectator() && playerNameIsAuthoritative?.() === true;
  }

  function presentationViewerSeat() {
    return viewerSeat || 1;
  }

  function clearActionUi() {
    riichiMode = false;
    selectionBeforeRiichi = 0;
    selectedTileId = 0;
    clearTenpaiPreviewIntent();
  }

  function reset() {
    audio.reset();
    pendingDiscard = null;
    pendingDiscardRecovery = null;
    discardSubmissionPending = false;
    actionInFlight = null;
    tenpaiState.reset();
    riichiTenpaiRequest += 1;
    riichiTenpaiKey = "";
    state = undefined;
    viewerSeat = 1;
    viewerRole = "player";
    serverTimeAtSync = 0;
    visibleEvents = [];
    clearActionUi();
    results.reset();
    if (scoreDisplayTimer) browserWindow.clearTimeout(scoreDisplayTimer);
    scoreDisplayTimer = 0;
    scoreDisplayMode = "score";
  }

  function toggleScoreDisplay() {
    if (!state) return false;
    scoreDisplayMode = "difference";
    if (scoreDisplayTimer) browserWindow.clearTimeout(scoreDisplayTimer);
    scoreDisplayTimer = browserWindow.setTimeout(() => {
      scoreDisplayTimer = 0;
      scoreDisplayMode = "score";
      renderCurrentState();
    }, SCORE_DISPLAY_DURATION_MS);
    renderCurrentState();
    return true;
  }

  async function refresh(
    projection,
    { ownDiscardedTile = 0, animateDealIn = false } = {},
  ) {
    const currentGame = getGame?.();
    if (!projection && getMode?.() === "solo") {
      projection = await currentGame?.view(humanId);
    }
    if (!projection || (getMode?.() === "solo" && currentGame !== getGame?.()))
      return;
    const previousState = state;
    viewerRole = projectionViewerRole(projection);
    viewerSeat = viewerRole === "spectator" ? 0 : projectionViewerSeat(projection);
    state = projection.state;
    if (
      actionInFlight &&
      roomActionStateKey(localContextState(state)) !== actionInFlight.baseStateKey
    ) {
      actionInFlight = null;
    }
    reconcilePendingDiscard(state);
    if (!pendingDiscard) discardSubmissionPending = false;
    const projectionEvents = asArray(projection.events);
    if (
      projectionEvents.some(
        (event) => event?.type === "next_hand" || event?.type === "new_match",
      ) ||
      (previousState?.phase === "hand_ended" && state?.phase === "playing")
    ) {
      tenpaiState.clearHand?.();
    }
    tenpaiState.sync(localContextState(state));
    if (!hasLocalRiichi(state)) {
      riichiTenpaiRequest += 1;
      riichiTenpaiKey = "";
    }
    if (state?.phase !== "playing") {
      riichiTenpaiRequest += 1;
      riichiTenpaiKey = "";
      clearTenpaiPreviewIntent();
    }
    const projectionServerTime = Number(projection.serverTime);
    serverTimeAtSync = Number.isFinite(projectionServerTime)
      ? projectionServerTime
      : 0;
    if (
      selectedTileId &&
      (state?.phase === "hand_ended" ||
        !orderedOwnTiles(state).includes(selectedTileId))
    ) {
      selectedTileId = 0;
      selectionBeforeRiichi = 0;
    }
    if (riichiMode && !state.legalActions?.canRiichi) {
      riichiMode = false;
      selectionBeforeRiichi = 0;
    }
    const events = projectionEvents;
    visibleEvents = events;
    effectRunner.runAll([
      ["match music", () => syncMatchMusicForHandState(previousState, state)],
      ["result state", () => syncResultPage(state)],
      ["role voices", () => playRoleVoices(events)],
      ["kan draw presentation", () => queueKanDraw(events)],
      [
        "hand insertion presentation",
        () => queueHandInsertion(previousState, events, ownDiscardedTile),
      ],
      [
        "hand-end presentation",
        () => presentation.syncHandEnd(handEndPresentationPlan(state)),
      ],
    ]);
    renderCurrentState({ animateDealIn });
    syncSoloRiichiTenpai(currentGame);
    effectRunner.run("river tile sound", () => playRiverTileSound(events));
  }

  function applyLegalActions(legalActions) {
    if (!state || !legalActions || typeof legalActions !== "object") return;
    state = {
      ...state,
      legalActions,
      furiten: legalActions.furiten === true,
    };
    if (riichiMode && !state.legalActions.canRiichi) {
      riichiMode = false;
      selectionBeforeRiichi = 0;
    }
    renderCurrentState();
  }

  function isOptimisticTableAction(action) {
    return (getMode?.() === "room" &&
      ["claim", "kan", "tsumo", "pass", "abort_nine"].includes(action?.type)) ||
      (getMode?.() === "solo" && state?.phase === "claiming" &&
        ["claim", "pass"].includes(action?.type));
  }

  function submitAction(action) {
    if (isReadOnly()) return false;
    const optimistic = isOptimisticTableAction(action);
    if (optimistic) {
      if (actionInFlight || isActionInFlight?.()) return false;
      actionInFlight = {
        action,
        baseStateKey: roomActionStateKey(localContextState(state)),
      };
      renderCurrentState();
    }
    const dispatched = dispatch?.(action);
    if (!optimistic) return dispatched;
    const clearIfFailed = (accepted) => {
      if (accepted !== false) return accepted;
      clearActionInFlight();
      return accepted;
    };
    if (dispatched === false) return clearIfFailed(false);
    if (typeof dispatched?.then === "function") void dispatched.then(clearIfFailed);
    return dispatched;
  }

  function clearActionInFlight() {
    if (!actionInFlight) return false;
    actionInFlight = null;
    if (state) renderCurrentState();
    return true;
  }

  function renderCurrentState({ animateDealIn = false } = {}) {
    const renderState = presentedState();
    const revealedPlayerIndices = handRevealPlayerIndices(state);
    const coveredPlayerIndices = handCoveredPlayerIndices(state);
    const handRevealKey = handEndPresentationKey(state);
    effectRunner.run("table overlays", () =>
      renderPresentationOverlays(renderState, { animateDealIn }),
    );
    effectRunner.run("table scene", () =>
      visualRenderer.render(renderState, visibleEvents, {
        ...domView.visualUi(getPlayerName?.(), selectedTileId),
        readOnly: isReadOnly(),
        actionInFlight: Boolean(actionInFlight),
        ...(scoreDisplayMode === "difference" ? { scoreDisplayMode } : {}),
        ...(isSpectator()
          ? { isSpectator: true, viewerSeat: 1 }
          : viewerSeat === 1
            ? {}
            : { viewerSeat }),
        dealInKey: animateDealIn ? handDealInKey(state) : "",
        animateDealIn,
        riichiMode,
        riichiCandidateTiles: asArray(state?.legalActions?.riichiTiles),
        showGameHints: settingsDialog.gameHintsEnabled,
        revealPlayerIndices: revealedPlayerIndices,
        coveredPlayerIndices,
        handRevealKey,
        animateHandReveal:
          Boolean(handRevealKey) &&
          revealedPlayerIndices.length + coveredPlayerIndices.length > 0 &&
          !presentation.resultVisible,
        handRevealDelay: isExhaustiveDrawRevealState(state)
          ? AUTO_DECISION_DELAY_MS
          : 0,
        delayHandRevealForCallout: visibleEvents.some(
          (event) => event.type === "won",
        ),
        deferredHandInsertionSeat:
          Number(presentation.handInsertion?.seat) || 0,
        deferredHandInsertionIndex:
          Number(presentation.handInsertion?.rackIndex) || 0,
      }),
    );
  }

  function renderPresentationOverlays(
    renderState = presentedState(),
    { animateDealIn = false } = {},
  ) {
    if (!renderState) return;
    ensurePlayerPresentations?.(renderState);
    effectRunner.run("table DOM", () =>
      domView.render(
        renderState,
        visibleEvents,
        selectedTileId,
        getPlayerName?.(),
        {
          showResult: presentation.resultVisible,
          showGameHints: settingsDialog.gameHintsEnabled,
          showDrawReveal:
            isDrawRevealState(state) &&
            presentation.drawRevealVisible &&
            !presentation.resultVisible,
          resultPage: results.pageIndex,
          dealInKey: animateDealIn ? handDealInKey(state) : "",
          animateDealIn,
          riichiMode,
          confirmedTenpai: visibleConfirmedTenpai(renderState),
          tenpaiPreview: visibleTenpaiPreview(renderState),
          defaultNames: getThemeDefaultNames?.(),
          playerNameIsAuthoritative: viewerNameIsAuthoritative(),
          serverTime: serverTimeAtSync,
          readOnly: isReadOnly(),
          ...(isSpectator()
            ? { isSpectator: true, viewerSeat: 1 }
            : viewerSeat === 1
              ? {}
              : { viewerSeat }),
          hideCountdown: discardSubmissionPending,
          resultPageReady:
            state?.resultPageReady === true || results.readyPending,
          actionInFlight: Boolean(actionInFlight),
        },
      ),
    );
    if (results.summaryVisible) {
      effectRunner.run("result hand cleanup", () => resultHandRenderer.hide());
      effectRunner.run("match summary", () => renderMatchSummary());
    } else {
      effectRunner.run("result hand", () =>
        resultHandRenderer.render(
          renderState,
          results.pageIndex,
          getPlayerName?.(),
          {
            defaultNames: getThemeDefaultNames?.(),
            playerNameIsAuthoritative: viewerNameIsAuthoritative(),
            viewerSeat: viewerSeat || 1,
            resultPageReady:
              state?.resultPageReady === true || results.readyPending,
          },
        ),
      );
    }
  }

  function renderResultExitTable(tableState) {
    const renderState = clearedTableState(tableState ?? state);
    visibleEvents = [];
    selectedTileId = 0;
    riichiMode = false;
    clearPostDiscardTenpai();
    effectRunner.run("result exit DOM", () =>
      domView.render(
        { ...renderState, legalActions: {} },
        [],
        selectedTileId,
        getPlayerName?.(),
        {
          preserveResult: true,
          riichiMode,
          serverTime: serverTimeAtSync,
          defaultNames: getThemeDefaultNames?.(),
          playerNameIsAuthoritative: viewerNameIsAuthoritative(),
          viewerSeat: viewerSeat || 1,
          readOnly: isReadOnly(),
          isSpectator: isSpectator(),
        },
      ),
    );
    const staticState = { ...renderState, legalActions: {} };
    effectRunner.run("result exit scene", () =>
      visualRenderer.render(staticState, [], {
        ...domView.visualUi(getPlayerName?.(), selectedTileId),
        viewerSeat: viewerSeat || 1,
        isSpectator: isSpectator(),
        readOnly: isReadOnly(),
        riichiMode,
        ...(scoreDisplayMode === "difference" ? { scoreDisplayMode } : {}),
        riichiCandidateTiles: [],
        revealPlayerIndices: [],
        coveredPlayerIndices: [],
        handRevealKey: "",
        animateHandReveal: false,
        dealInKey: "",
        animateDealIn: false,
        delayHandRevealForCallout: false,
        deferredHandInsertionSeat: 0,
        deferredHandInsertionIndex: 0,
      }),
    );
  }

  function presentedState() {
    let presented = state;
    if (presentation.kanDrawPending)
      presented = {
        ...presented,
        drawnTile: 0,
        drawnPlayerIndex: 0,
        legalActions: {},
      };
    if (Number(presentation.handInsertion?.seat) === viewerSeat) {
      presented = {
        ...presented,
        ownHand: presentation.handInsertion.ownHand,
        drawnTile: presentation.handInsertion.drawnTile,
      };
    }
    return pendingDiscard
      ? applyMahjongPendingDiscard(presented, pendingDiscard)
      : presented;
  }

  function reconcilePendingDiscard(nextState) {
    const status = pendingDiscardState(localContextState(nextState), pendingDiscard);
    if (status !== "confirmed" && status !== "rejected") return;
    tenpaiState.resolvePendingDiscard(status, localContextState(nextState));
    pendingDiscard = null;
    pendingDiscardRecovery = null;
  }

  function clearPostDiscardTenpai() {
    tenpaiState.clearHand?.();
  }

  function hasLocalRiichi(current = state) {
    const playerId = asArray(current?.players)[viewerSeat - 1];
    return Boolean(playerId && current?.riichi?.[playerId] === true);
  }

  function visibleConfirmedTenpai(current = state) {
    return tenpaiState.confirmed(localContextState(current));
  }

  function clearTenpaiPreviewIntent({ source } = {}) {
    return tenpaiState.clearPreviewIntent({ source });
  }

  function visibleTenpaiPreview(current = state) {
    const hoverId = visualRenderer.getHoveredTileId?.() || 0;
    const hoverCanDiscard = hoverId && !isReadOnly() && !discardSubmissionPending &&
      current?.legalActions?.canDiscard === true &&
      orderedOwnTiles(current).includes(hoverId) &&
      (!riichiMode || asArray(state?.legalActions?.riichiTiles).includes(hoverId));
    return tenpaiState.preview({
      state: localContextState(current),
      legalActions: state?.legalActions,
      selectedTileId,
      hoveredTileId: hoverCanDiscard ? hoverId : 0,
      riichiMode,
    });
  }

  function renderHoveredTenpaiPreview() {
    if (state) domView.renderTenpaiPreview(visibleTenpaiPreview(presentedState()));
  }

  function queueKanDraw(events) {
    const kan = asArray(events).find(
      (event) =>
        event?.type === "claimed" &&
        ["kan", "ankan", "kakan"].includes(event.kind),
    );
    if (!kan) return;
    const draw = asArray(events).find(
      (event) =>
        event?.type === "drew" &&
        Number(event.playerIndex) === Number(kan.playerIndex),
    );
    if (!draw) return;
    const key = [
      Number(state?.roundWind) || 0,
      Number(state?.handNumber) || 0,
      Number(state?.honba) || 0,
      Number(state?.moveCount) || 0,
      kan.kind,
      Number(kan.playerIndex) || 0,
    ].join(":");
    presentation.scheduleKanDraw(key, KAN_DRAW_PAUSE_MS);
  }

  function queueHandInsertion(previousState, events, ownDiscardedTile = 0) {
    if (isSpectator()) return;
    if (state?.phase === "hand_ended") {
      presentation.cancelHandInsertion();
      return;
    }
    const discard = asArray(events).find(
      (event) =>
        (event?.type === "discarded" || event?.type === "riichi") &&
        typeof event.fromDrawn === "boolean",
    );
    if (!discard) return;
    const key = [
      Number(state?.roundWind) || 0,
      Number(state?.handNumber) || 0,
      Number(state?.honba) || 0,
      Number(state?.moveCount) || 0,
      discard.type,
      Number(discard.playerIndex) || 0,
      Number(discard.tile) || 0,
      String(discard.fromDrawn),
    ].join(":");
    presentation.scheduleHandInsertion(
      key,
      deferredHandInsertion(previousState, events, {
        ownDiscardedTile,
        viewerSeat,
      }),
      HAND_INSERTION_DELAY_MS,
    );
  }

  function handEndPresentationKey(current) {
    if (current?.phase !== "hand_ended") return "";
    if (current.result?.abortive === true)
      return `${current.moveCount}:abortive-draw:${current.abortiveReason || current.result.reason || "unknown"}`;
    if (
      current.abortiveReason === "九种九牌" &&
      Number(current.abortivePlayerIndex) > 0
    )
      return `${current.moveCount}:nine-terminals:${current.abortivePlayerIndex}`;
    const exhaustive = exhaustiveDrawPresentation(current);
    if (exhaustive.revealed.length + exhaustive.covered.length > 0)
      return `${current.moveCount}:exhaustive-draw`;
    if (current.winType === "nagashi")
      return `${current.moveCount}:nagashi:${asArray(current.winners).join(",")}`;
    if (current.draw) return "";
    const winners = asArray(current.winners);
    return winners.length
      ? `${current.moveCount}:${current.winType}:${winners.join(",")}`
      : "";
  }

  function handDealInKey(current) {
    if (!current || current.phase === "hand_ended") return "";
    return [
      Number(current.roundWind) || 0,
      Number(current.handNumber) || 0,
      Number(current.honba) || 0,
      Number(current.moveCount) || 0,
    ].join(":");
  }

  function isDrawRevealState(current) {
    return (
      current?.phase === "hand_ended" &&
      (current.winType === "nagashi" ||
        (current.draw === true &&
          (current.result?.abortive === true ||
            isExhaustiveDrawRevealState(current))))
    );
  }

  function isExhaustiveDrawRevealState(current) {
    return (
      current?.phase === "hand_ended" &&
      current.draw === true &&
      current.result?.abortive !== true &&
      Array.isArray(current.result?.tenpai)
    );
  }

  function handEndPresentationPlan(current) {
    const key = handEndPresentationKey(current);
    if (!key) return null;
    const showDrawReveal = isDrawRevealState(current);
    const handMotionCount =
      handRevealPlayerIndices(current).length +
      handCoveredPlayerIndices(current).length;
    const waitForHandReveal = showDrawReveal && handMotionCount > 0;
    return {
      key,
      waitForHandReveal,
      showDrawReveal,
      drawRevealDelay: waitForHandReveal
        ? DRAW_REVEAL_CARD_GAP_MS
        : DRAW_REVEAL_CARD_DELAY_MS,
      drawRevealDuration: showDrawReveal
        ? drawRevealVisibleDuration(current)
        : 0,
      resultDelay: HAND_END_PRESENTATION_DELAY_MS,
    };
  }

  function drawRevealVisibleDuration(current) {
    const tenpaiPlayerCount = asArray(current?.result?.tenpaiWaits).filter(
      (waits) => asArray(waits).length > 0,
    ).length;
    return (
      DRAW_REVEAL_VISIBLE_BASE_MS +
      DRAW_REVEAL_VISIBLE_EXTENSION_MS +
      tenpaiPlayerCount * DRAW_REVEAL_VISIBLE_PER_TENPAI_PLAYER_MS
    );
  }

  function handRevealPlayerIndices(current) {
    if (getMode?.() === "replay" && current?.revealAllHands === true) {
      return Array.from({ length: 4 }, (_, index) => index + 1).filter(
        (seat) => seat !== viewerSeat,
      );
    }
    if (current?.winType === "nagashi") return [];
    const exhaustive = exhaustiveDrawPresentation(current);
    if (exhaustive.revealed.length + exhaustive.covered.length > 0)
      return exhaustive.revealed;
    if (current?.abortiveReason === "九种九牌") {
      const seat = Number(current.abortivePlayerIndex) || 0;
      return seat > 0 ? [seat] : [];
    }
    return asArray(current?.winners)
      .map((id) => asArray(current.players).indexOf(id) + 1)
      .filter((seat) => seat > 0);
  }

  function handCoveredPlayerIndices(current) {
    const exhaustive = exhaustiveDrawPresentation(current);
    return exhaustive.revealed.length + exhaustive.covered.length > 0
      ? exhaustive.covered
      : [];
  }

  function selectTile(tileId) {
    if (isReadOnly()) return;
    const renderState = presentedState();
    const selectableTiles = orderedOwnTiles(renderState);
    if (
      !selectableTiles.includes(Number(tileId)) ||
      state?.phase === "hand_ended"
    )
      return;
    if (
      riichiMode &&
      !asArray(state?.legalActions?.riichiTiles).includes(Number(tileId))
    )
      return;
    selectedTileId = selectedTileId === tileId ? 0 : tileId;
    renderTileSelection(renderState, { animateMatchingTiles: true });
  }

  function clearSelectedTile() {
    if (!selectedTileId) return;
    selectedTileId = 0;
    renderTileSelection(presentedState());
  }

  function beginConfirmedTenpaiPreview(pointerId = 0) {
    const renderState = presentedState();
    if (!tenpaiState.beginConfirmedPreview(renderState, pointerId)) return false;
    renderTileSelection(renderState);
    return true;
  }

  function endConfirmedTenpaiPreview(pointerId = 0) {
    if (!tenpaiState.endConfirmedPreview(pointerId)) return false;
    renderTileSelection(presentedState());
    return true;
  }

  function applyRiichiTenpai(report) {
    // A transient worker miss must not erase an already confirmed riichi wait.
    // The authoritative state remains riichi until the hand ends; keep the
    // last valid wait available for both the badge and an active long-press.
    if (
      hasLocalRiichi(state) &&
      (!Array.isArray(report?.waits) || report.waits.length === 0)
    ) return;
    if (!tenpaiState.applyLockedWait(report)) return;
    if (state) renderCurrentState();
  }

  function syncSoloRiichiTenpai(currentGame) {
    if (
      getMode?.() !== "solo" ||
      state?.phase !== "playing" ||
      !hasLocalRiichi(state) ||
      typeof currentGame?.currentGameTenpaiReport !== "function"
    )
      return;
    const key = JSON.stringify([
      state.moveCount,
      state.turnIndex,
      state.drawnTile,
      state.ownHand,
      state.riichi,
      state.furiten,
    ]);
    if (key === riichiTenpaiKey) return;
    riichiTenpaiKey = key;
    const request = ++riichiTenpaiRequest;
    void currentGame.currentGameTenpaiReport(humanId).then(
      (report) => {
        if (
          request !== riichiTenpaiRequest ||
          currentGame !== getGame?.() ||
          key !== riichiTenpaiKey ||
          state?.phase !== "playing" ||
          !hasLocalRiichi(state)
        )
          return;
        applyRiichiTenpai(report?.tenpai ? report : null);
      },
      (error) => console.error("Mahjong riichi tenpai preview failed", error),
    );
  }

  function beginDraggedTilePreview(tileId) {
    tenpaiState.beginDragPreview(tileId);
    renderTileSelection(presentedState());
  }

  function endDraggedTilePreview() {
    if (!tenpaiState.endDragPreview()) return false;
    renderTileSelection(presentedState());
    return true;
  }

  function renderTileSelection(renderState, { animateMatchingTiles = false } = {}) {
    const ui = domView.renderSelection(
      renderState,
      selectedTileId,
      getPlayerName?.(),
      {
        riichiMode,
        showGameHints: settingsDialog.gameHintsEnabled,
        tenpaiPreview: visibleTenpaiPreview(renderState),
        readOnly: isReadOnly(),
        isSpectator: isSpectator(),
      },
    );
    visualRenderer.updateSelection(
      {
        ...ui,
        riichiMode,
        readOnly: isReadOnly(),
        isSpectator: isSpectator(),
        riichiCandidateTiles: asArray(state?.legalActions?.riichiTiles),
        showGameHints: settingsDialog.gameHintsEnabled,
        deferredHandInsertionSeat: Number(presentation.handInsertion?.seat) || 0,
        deferredHandInsertionIndex:
          Number(presentation.handInsertion?.rackIndex) || 0,
      },
      { animateMatchingTiles },
    );
  }

  function orderedOwnTiles(current) {
    return [
      ...asArray(current?.ownHand).map(Number),
      ...(Number(current?.drawnTile) > 0 ? [Number(current.drawnTile)] : []),
    ];
  }

  function discardSelected() {
    if (isReadOnly()) return false;
    if (!selectedTileId || !state?.legalActions?.canDiscard) return;
    if (isActionInFlight?.()) return;
    let action;
    if (riichiMode) {
      if (!asArray(state.legalActions.riichiTiles).includes(selectedTileId))
        return;
      action = { type: "riichi", tileId: selectedTileId };
    } else {
      action = { type: "discard", tileId: selectedTileId };
    }
    submitDiscard(action);
  }

  function discardOwnTile(tileId) {
    if (isReadOnly()) return false;
    if (isActionInFlight?.()) return;
    if (
      !canDiscardHandTile({
        canDiscard: state?.legalActions?.canDiscard,
        riichiDeclared:
          state?.riichi?.[state?.players?.[viewerSeat - 1]] === true,
        drawnTile: state?.drawnTile,
        tileId,
      })
    )
      return;
    selectedTileId = Number(tileId) || 0;
    discardSelected();
  }

  function submitDiscard(action) {
    if (isReadOnly()) return false;
    const nextPending = getMode?.() === "room"
      ? createMahjongPendingDiscard(localContextState(state), action)
      : null;
    clearTenpaiPreviewIntent({ source: "drag" });
    discardSubmissionPending = true;
    if (nextPending) {
      tenpaiState.setPendingDiscard(
        state?.legalActions,
        action,
        localContextState(state),
      );
      pendingDiscard = nextPending;
      pendingDiscardRecovery = {
        selectedTileId,
        riichiMode,
        selectionBeforeRiichi,
      };
      selectedTileId = 0;
      riichiMode = false;
      selectionBeforeRiichi = 0;
      renderCurrentState();
    } else {
      tenpaiState.confirmImmediateDiscard(state?.legalActions, action);
      renderPresentationOverlays();
    }
    const dispatched = dispatch?.(action);
    if (!nextPending) {
      if (dispatched === false) {
        discardSubmissionPending = false;
        renderPresentationOverlays();
      } else if (typeof dispatched?.then === "function") {
        void dispatched.then((accepted) => {
          if (accepted !== false) return;
          discardSubmissionPending = false;
          renderPresentationOverlays();
        });
      }
      return dispatched;
    }
    if (dispatched === false) {
      rollbackPendingDiscard(nextPending.key);
    } else if (typeof dispatched?.then === "function") {
      void dispatched.then((accepted) => {
        if (accepted !== false) return;
        rollbackPendingDiscard(nextPending.key);
      });
    }
    return dispatched;
  }

  function rollbackPendingDiscard(key = "") {
    if (!pendingDiscard || (key && key !== pendingDiscard.key)) return false;
    const recovery = pendingDiscardRecovery;
    pendingDiscard = null;
    pendingDiscardRecovery = null;
    discardSubmissionPending = false;
    tenpaiState.rollbackPendingDiscard();
    if (
      recovery &&
      state?.legalActions?.canDiscard === true &&
      orderedOwnTiles(state).includes(recovery.selectedTileId)
    ) {
      selectedTileId = recovery.selectedTileId;
      riichiMode = recovery.riichiMode;
      selectionBeforeRiichi = recovery.selectionBeforeRiichi;
    }
    if (state) renderCurrentState();
    return true;
  }

  function enterRiichiMode() {
    if (isReadOnly()) return false;
    if (
      !state?.legalActions?.canRiichi ||
      !asArray(state.legalActions.riichiTiles).length
    )
      return;
    selectionBeforeRiichi = selectedTileId;
    selectedTileId = 0;
    riichiMode = true;
    renderCurrentState();
  }

  function cancelRiichiMode() {
    if (!riichiMode) return;
    riichiMode = false;
    selectedTileId = orderedOwnTiles(presentedState()).includes(
      selectionBeforeRiichi,
    )
      ? selectionBeforeRiichi
      : 0;
    selectionBeforeRiichi = 0;
    renderCurrentState();
  }

  function suspend() {
    cancelPendingRiverTileSound();
    matchMusicController.suspend();
    riverTileSound.pause();
    presentation.suspend();
  }

  function resume() {
    syncMatchMusic();
    visualRenderer.resume();
    resultHandRenderer.resume();
    browserWindow.requestAnimationFrame(() => {
      if (state?.phase === "hand_ended") {
        void refresh();
        return;
      }
      renderCurrentState();
      visualRenderer.resume();
      scheduleAi?.();
    });
  }

  function destroy() {
    results.destroy();
    cancelPendingRiverTileSound();
    if (scoreDisplayTimer) browserWindow.clearTimeout(scoreDisplayTimer);
    scoreDisplayTimer = 0;
    presentation.destroy();
    audio.destroy();
  }

  return {
    getState,
    isRiichiMode,
    clearActionUi,
    reset,
    refresh,
    applyLegalActions,
    renderCurrentState,
    toggleScoreDisplay,
    renderPresentationOverlays,
    applyMatchMusicVolume,
    applyAudioVolumes,
    syncMatchMusic,
    dismissResultForReplay,
    selectTile,
    clearSelectedTile,
    renderHoveredTenpaiPreview,
    beginConfirmedTenpaiPreview,
    endConfirmedTenpaiPreview,
    applyRiichiTenpai,
    beginDraggedTilePreview,
    endDraggedTilePreview,
    discardOwnTile,
    rollbackPendingDiscard,
    submitAction,
    clearActionInFlight,
    enterRiichiMode,
    cancelRiichiMode,
    continueResult,
    clearResultPageReadyPending,
    restartMatchFromSummary,
    returnToSetupFromSummary,
    isResultBlankSpace,
    handRevealSettled(key) {
      presentation.handRevealSettled(key);
    },
    suspend,
    resume,
    destroy,
  };
}
