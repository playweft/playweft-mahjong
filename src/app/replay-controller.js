import { resultDetailPageCount } from "../game/rules/game-format.js";
import {
  buildMahjongPaipuTimeline,
  clampPaipuPosition,
  paipuHandIndexAtPosition,
  paipuActionCountAtPosition,
  paipuNextHandPosition,
  paipuPreviousHandPosition,
  paipuPreviousDrawPosition,
  paipuNextDrawPosition,
} from "../game/replay/paipu-playback.js";
import {
  replayActionNeedsState,
  resolveReplayAction,
  waitForReplayDelay,
  waitForReplayStep,
} from "../game/replay/replay-utils.js";
import { createLocalLuaGame } from "../runtime/workers/local-game-worker-client.js";
import { createReplayAnalyzer } from "../runtime/workers/replay-analysis-client.js";
import { t } from "../i18n/index.js";

const REPLAY_STEP_DELAY_MS = 780;
const REPLAY_RESULT_PAGE_DELAY_MS = 2400;
const REPLAY_SPEEDS = [0.5, 1, 2, 4];

export function createMahjongReplayController({
  window,
  elements,
  replayElements,
  getGame,
  setGame,
  getGameInitializing,
  getPlayMode,
  setPlayMode,
  setGameInitializing,
  getReplayState,
  setReplayState,
  closePaipuPanel,
  loadMahjongPaipu,
  tableController,
  presentation,
  settingsDialog,
  session,
  showMessage,
  showSetup,
  applyPlayerPresentations,
  prepareAiResources = async () => true,
  cancelAiResourceDownload,
  setAnalysisScores = () => {},
  createAnalyzer = createReplayAnalyzer,
}) {
  let replayRunId = 0;
  let analysisRunId = 0;
  let analyzer;
  let analysisTask;
  let analysisRequested = false;
  let transportQueue = Promise.resolve();
  let engineOwner;
  let enginePosition;
  let engineProjection;
  let visibilityTask;
  let visibilityRequested = false;
  let visibilityRunId = 0;
  let analysisPreparation;

  function state() {
    return getReplayState();
  }

  function handleSummaryReplay(event) {
    if (!state()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void seek(0);
  }

  function handleSummaryExit(event) {
    if (!state()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void exit({ returnToSetup: true });
  }

  elements.matchSummaryRematch?.addEventListener(
    "click",
    handleSummaryReplay,
    true,
  );
  elements.matchSummarySetup?.addEventListener(
    "click",
    handleSummaryExit,
    true,
  );

  async function replay(id) {
    if (getGame() || getGameInitializing()) return;
    let record;
    try {
      record = await loadMahjongPaipu(id);
    } catch (error) {
      console.error("Unable to load Mahjong paipu", error);
      showMessage("牌谱读取失败");
      return;
    }
    let timeline;
    try {
      timeline = buildMahjongPaipuTimeline(record);
    } catch (error) {
      console.error("Mahjong paipu timeline is invalid", error);
      showMessage("牌谱格式无效");
      return;
    }
    closePaipuPanel({ animate: false, restoreFocus: false });
    setGameInitializing(true);
    setPlayMode("replay");
    elements.setup.hidden = true;
    elements.result.hidden = true;
    elements.loading.hidden = false;
    elements.loading.classList.add("is-active");
    try {
      const replayGame = await createReplayGame(record, 0);
      setGame(replayGame);
      setReplayState({
        record,
        timeline,
        position: 0,
        speed: 1,
        playing: false,
        playbackRunId: 0,
        showOpponentHands: false,
        renderedOpponentHands: false,
        analysisEnabled: false,
        resultTransitioning: false,
      });
      if (elements.matchSummaryRematch)
        elements.matchSummaryRematch.textContent = "再次播放";
      await applyPlayerPresentations?.(presentationRecord(record));
      presentation.suspend();
      tableController.reset();
      await tableController.refresh(replayGame.initialProjection, { animateDealIn: true });
      elements.loading.hidden = true;
      elements.app.setAttribute("aria-busy", "false");
      settingsDialog.setSoloMatchActive(true);
      settingsDialog.setEndMatchLabel("common.lobby");
      replayElements.controls.hidden = false;
      renderControls();
    } catch (error) {
      console.error("Mahjong paipu replay failed", error);
      await exit({ returnToSetup: true });
      showMessage("牌谱回放无法启动");
    } finally {
      setGameInitializing(false);
      elements.loading.hidden = true;
    }
  }

  async function createReplayGame(record, handIndex = 0) {
    const hand = record.hands[handIndex];
    if (!hand) throw new Error("Paipu hand is missing");
    return createLocalLuaGame({
      sourceUrl: "./game.lua",
      players: record.players.map(({ id, name }) => ({ id, name })),
      playerId: record.viewerPlayerId,
      randomSeed: crypto.randomUUID().replaceAll("-", ""),
      matchId: `replay-${record.id}-${crypto.randomUUID()}`,
      settings: {
        matchType: record.game.matchType,
        rules: record.game.rules,
        canonicalMatchSeats: true,
        initialDealerSeat: 1,
        replayHand: handSetup(record, handIndex),
      },
    });
  }

  function handSetup(record, handIndex) {
    const hand = record.hands[handIndex];
    if (!hand) throw new Error("Paipu hand is missing");
    return {
      wall: hand.wall,
      round: hand.round,
      startScores: hand.startScores,
      scoreHistoryBefore: hand.scoreHistoryBefore,
    };
  }

  function presentationRecord(record) {
    return record;
  }

  function actionForStep(current, step) {
    return {
      action: structuredClone(step.command.action),
      actorId: current.record.players[step.command.seat - 1]?.id,
      animateDealIn: false,
    };
  }

  async function resolvedActionForStep(current, step, game = getGame()) {
    const entry = actionForStep(current, step);
    if (!replayActionNeedsState(entry.action)) return entry;
    const checkpoint = await game?.checkpoint?.();
    if (!checkpoint?.state) throw new Error("Replay state is unavailable");
    return {
      ...entry,
      action: resolveReplayAction(entry.action, checkpoint.state, entry.actorId),
    };
  }

  function requestedPosition(current) {
    return current.seekTarget ?? current.position;
  }

  function advance({ automatic = false } = {}) {
    const current = state();
    if (!current || requestedPosition(current) >= current.timeline.steps.length) return Promise.resolve(false);
    if (!automatic) stopPlayback(current);
    return requestTransport(current, requestedPosition(current) + 1, "advance");
  }

  function stepBack() {
    const current = state();
    return current ? seek(requestedPosition(current) - 1) : Promise.resolve(false);
  }

  function drawTarget(current, next) {
    const seat = current.record.players.findIndex(({ id }) => id === current.record.viewerPlayerId) + 1;
    return (next ? paipuNextDrawPosition : paipuPreviousDrawPosition)(current.timeline, requestedPosition(current), seat);
  }

  function navigateDraw(next) {
    const current = state();
    if (!current) return Promise.resolve(false);
    const target = drawTarget(current, next);
    return target === requestedPosition(current) ? Promise.resolve(false) : seek(target);
  }

  const previousDraw = () => navigateDraw(false);
  const nextDraw = () => navigateDraw(true);

  function seek(position) {
    const current = state();
    if (!current) return Promise.resolve(false);
    const target = clampPaipuPosition(current.timeline, position);
    stopPlayback(current);
    if (target === current.seekTarget) {
      renderControls();
      return transportQueue;
    }
    if (current.seekTarget === undefined && target === current.position &&
        (engineOwner !== current || enginePosition === target)) {
      renderControls();
      return Promise.resolve(false);
    }
    return requestTransport(current, target, "seek");
  }

  function requestTransport(current, target, kind) {
    const runId = ++replayRunId;
    current.seekTarget = target;
    clearAnalysis();
    renderControls();
    const valid = () => current === state() && runId === replayRunId;
    const task = transportQueue.then(async () => {
      if (!valid()) return false;
      try {
        return await applyTransport(current, target, kind, valid);
      } catch (error) {
        // A failed or superseded mutation leaves the engine position unknown.
        if (engineOwner === current) {
          enginePosition = undefined;
          engineProjection = undefined;
        }
        if (valid()) {
          console.error("Mahjong paipu navigation failed", error);
          stopPlayback(current);
          showMessage(kind === "seek" ? "无法跳转到该位置" : "牌谱回放中断");
        }
        return false;
      } finally {
        if (valid()) {
          delete current.seekTarget;
          renderControls();
          scheduleAnalysis();
        }
      }
    });
    // Only rule mutations are serialized. New input replaces the desired target
    // immediately; queued obsolete targets are skipped before touching the game.
    transportQueue = task;
    return task;
  }

  async function applyTransport(current, target, kind, valid) {
    const game = getGame();
    if (engineOwner !== current) {
      engineOwner = current;
      enginePosition = current.position;
      engineProjection = undefined;
    }
    const handIndex = paipuHandIndexAtPosition(current.timeline, target);
    const handStart = current.timeline.handStarts[handIndex];
    const singleStep = kind === "advance" && enginePosition === current.position && target === enginePosition + 1;
    const canContinue = engineProjection && enginePosition <= target &&
      paipuHandIndexAtPosition(current.timeline, enginePosition) === handIndex;
    if (!singleStep && !canContinue) {
      const loaded = await game?.loadReplayHand(handSetup(current.record, handIndex), current.record.viewerPlayerId);
      if (!loaded?.projection) throw new Error("Replay hand could not be loaded");
      // Track completed mutations even when their requested frame is obsolete.
      enginePosition = handStart;
      engineProjection = loaded.projection;
    }
    let lastAction;
    let nextHand = false;
    while (enginePosition < target) {
      if (!valid()) return false;
      const index = enginePosition;
      const step = current.timeline.steps[index];
      if (step.kind === "next-hand") {
        const loaded = await game?.loadReplayHand(handSetup(current.record, step.handIndex), current.record.viewerPlayerId);
        if (!loaded?.projection) throw new Error("Replay hand could not be loaded");
        engineProjection = loaded.projection;
        nextHand = true;
      } else {
        const { action, actorId } = await resolvedActionForStep(current, step, game);
        if (!valid()) return false;
        const outcome = await game?.action(action, actorId);
        if (!outcome?.result?.accepted) {
          throw new Error(`Replay action ${index} was rejected: ${outcome?.result?.error?.code || "unknown"}`);
        }
        engineProjection = outcome.projection;
        lastAction = action;
      }
      enginePosition = index + 1;
    }
    if (!valid()) return false;
    let projection, revealed;
    do {
      revealed = Boolean(current.showOpponentHands);
      projection = await replayView(current, engineProjection, revealed);
      if (!valid()) return false;
    } while (revealed !== Boolean(current.showOpponentHands));
    if (!projection) throw new Error("Replay state is unavailable");
    if (!singleStep) {
      presentation.suspend();
      tableController.reset();
      elements.result.hidden = true;
    }
    current.position = target;
    await tableController.refresh(projection, {
      animateDealIn: singleStep ? nextHand : target === 0,
      ownDiscardedTile: singleStep && ["discard", "riichi"].includes(lastAction?.type) ? Number(lastAction.tileId) || 0 : 0,
    });
    current.renderedOpponentHands = revealed;
    if (!valid()) return false;
    if (!singleStep) await applyPlayerPresentations?.(presentationRecord(current.record));
    if (!valid()) return false;
    if (revealed !== Boolean(current.showOpponentHands)) void refreshVisibility();
    return projection.state?.phase === "hand_ended" ? "hand-ended" : true;
  }

  async function toggle() {
    const current = state();
    if (!current) return;
    if (current.playing) {
      pause();
      return;
    }
    if (requestedPosition(current) >= current.timeline.steps.length) return;
    tableController.syncMatchMusic();
    current.playing = true;
    const runId = ++current.playbackRunId;
    renderControls();
    while (isActive(current, runId)) {
      await transportQueue;
      if (!isActive(current, runId)) break;
      const advanced = await advance({ automatic: true });
      if (!advanced || !current.playing || current.position >= current.timeline.steps.length) break;
      if (advanced === "hand-ended") {
        const continued = await autoAdvanceResult(current, runId);
        if (!continued) break;
      }
      await waitForReplayStep(current.speed, REPLAY_STEP_DELAY_MS);
    }
    if (current === state() && runId === current.playbackRunId) {
      current.playing = false;
      renderControls();
    }
  }

  function stopPlayback(current) {
    current.playing = false;
    current.playbackRunId += 1;
  }

  function pause() {
    const current = state();
    if (!current) return;
    stopPlayback(current);
    renderControls();
  }

  async function autoAdvanceResult(current, playbackRunId) {
    if (!(await waitForResult(current, playbackRunId))) return false;
    const detailCount = resultDetailPageCount(tableController.getState());
    for (let page = 0; page < detailCount; page += 1) {
      await waitForReplayDelay(REPLAY_RESULT_PAGE_DELAY_MS);
      if (!isActive(current, playbackRunId)) return false;
      await tableController.continueResult();
    }
    await waitForReplayDelay(REPLAY_RESULT_PAGE_DELAY_MS);
    if (!isActive(current, playbackRunId)) return false;
    if (tableController.getState()?.matchEnded) return false;
    await tableController.continueResult();
    return isActive(current, playbackRunId) && tableController.getState()?.phase !== "hand_ended";
  }

  async function waitForResult(current, playbackRunId) {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (!isActive(current, playbackRunId)) return false;
      if (
        !elements.result.hidden &&
        !elements.result.inert &&
        elements.result.getAttribute("aria-hidden") === "false"
      ) return true;
      await new Promise((resolve) => window.setTimeout(resolve, 100));
    }
    return false;
  }

  function isActive(current, playbackRunId) {
    return current === state() && current.playing && playbackRunId === current.playbackRunId;
  }

  async function advanceFromResult(action) {
    const current = state();
    if (
      !current ||
      current.seekTarget !== undefined ||
      action?.type !== "next_hand" ||
      current.timeline.steps[current.position]?.kind !== "next-hand"
    ) return false;
    const runId = replayRunId;
    await tableController.dismissResultForReplay();
    if (current !== state() || runId !== replayRunId) return false;
    return advance({ automatic: current.playing });
  }

  function nextHand(current) {
    if (!current || current !== state()) return Promise.resolve(false);
    const position = requestedPosition(current);
    const target = paipuNextHandPosition(current.timeline, position);
    return target === position ? Promise.resolve(false) : seek(target);
  }

  function previousHand(current) {
    if (!current || current !== state()) return Promise.resolve(false);
    const position = requestedPosition(current);
    const target = paipuPreviousHandPosition(current.timeline, position);
    return target === position ? Promise.resolve(false) : seek(target);
  }

  function cycleSpeed() {
    const current = state();
    if (!current) return;
    const index = REPLAY_SPEEDS.indexOf(current.speed);
    current.speed = REPLAY_SPEEDS[(index + 1) % REPLAY_SPEEDS.length];
    renderControls();
  }

  async function replayView(current, fallbackProjection, revealed = Boolean(current?.showOpponentHands)) {
    if (!revealed) return fallbackProjection;
    const game = getGame();
    if (typeof game?.view !== "function") return fallbackProjection;
    return game.view(current.record.viewerPlayerId, { revealAllHands: true });
  }

  function toggleOpponentHands() {
    const current = state();
    if (!current) return Promise.resolve(false);
    current.showOpponentHands = !current.showOpponentHands;
    visibilityRunId += 1;
    renderControls();
    return refreshVisibility();
  }

  function refreshVisibility() {
    visibilityRequested = true;
    if (visibilityTask) return visibilityTask;
    visibilityTask = (async () => {
      while (visibilityRequested) {
        visibilityRequested = false;
        const current = state();
        if (!current) continue;
        await transportQueue;
        if (current !== state()) continue;
        if (current.seekTarget !== undefined) { visibilityRequested = true; continue; }
        const revealed = Boolean(current.showOpponentHands);
        if (current.renderedOpponentHands === revealed) continue;
        const runId = replayRunId, visibilityId = visibilityRunId;
        const valid = () => current === state() && runId === replayRunId && visibilityId === visibilityRunId;
        try {
          const projection = await getGame()?.view(current.record.viewerPlayerId, { revealAllHands: revealed });
          if (current !== state()) continue;
          if (!valid()) { visibilityRequested = true; continue; }
          if (!projection) throw new Error("Replay state is unavailable");
          await tableController.refresh(projection);
          current.renderedOpponentHands = revealed;
        } catch (error) {
          if (!valid()) continue;
          current.showOpponentHands = Boolean(current.renderedOpponentHands);
          console.error("Mahjong replay hand visibility toggle failed", error);
          showMessage("无法切换其他玩家手牌显示");
          renderControls();
        }
      }
      return true;
    })().finally(() => { visibilityTask = undefined; });
    return visibilityTask;
  }

  function clearAnalysis() {
    analysisRunId += 1;
    setAnalysisScores(null);
  }

  function scheduleAnalysis() {
    if (!state()?.analysisEnabled) return;
    analysisRequested = true;
    if (analysisTask) return;
    analysisTask = (async () => {
      // Coalesce seeks/fast playback while one GPU evaluation is in flight.
      while (analysisRequested) {
        analysisRequested = false;
        const current = state();
        if (!current?.analysisEnabled || current.seekTarget !== undefined) continue;
        const runId = analysisRunId;
        const position = current.position;
        const valid = () => current === state() && current.analysisEnabled && current.seekTarget === undefined &&
          analysisRunId === runId && current.position === position;
        try {
          let recordedAction;
          // Responses can be logged in another seat's order. Look only through
          // this contiguous response window for the viewer's actual choice.
          for (let index = position; index < current.timeline.steps.length; index++) {
            const step = current.timeline.steps[index];
            if (step.kind !== "action") break;
            const response = ["chi", "pon", "daiminkan", "ron", "pass"].includes(step.command.action.type);
            if (index > position && !response) break;
            if (current.record.players[step.command.seat - 1]?.id === current.record.viewerPlayerId) {
              recordedAction = step.command.action;
              break;
            }
            if (!response) break;
          }
          const observation = await getGame()?.replayAnalysisRequest(current.record.viewerPlayerId, recordedAction);
          if (!valid() || !observation) continue;
          analyzer ??= createAnalyzer();
          const scores = await analyzer.evaluate(observation);
          if (valid()) setAnalysisScores(scores);
        } catch (error) {
          if (!valid()) continue;
          current.analysisEnabled = false;
          clearAnalysis();
          analyzer?.close();
          analyzer = undefined;
          console.error("Mahjong replay AI analysis failed", error);
          showMessage(t("replay.analysisFailed"));
          renderControls();
        }
      }
    })().finally(() => {
      analysisTask = undefined;
      if (analysisRequested) scheduleAnalysis();
    });
  }

  async function toggleAnalysis() {
    const current = state();
    if (!current || !window.navigator.gpu) return;
    if (analysisPreparation?.current === current) {
      analysisPreparation = undefined;
      cancelAiResourceDownload?.();
      renderControls();
      return;
    }
    if (current.analysisEnabled) {
      current.analysisEnabled = false;
      analysisRequested = false;
      clearAnalysis();
      analyzer?.close();
      analyzer = undefined;
      renderControls();
      return;
    }
    pause();
    const preparation = { current };
    analysisPreparation = preparation;
    renderControls();
    try {
      if (!await prepareAiResources() || current !== state() || analysisPreparation !== preparation) return;
      current.analysisEnabled = true;
    } catch (error) {
      if (current === state() && analysisPreparation === preparation) showMessage(error.message || t("replay.analysisFailed"));
    } finally {
      if (analysisPreparation === preparation) {
        analysisPreparation = undefined;
        renderControls();
        scheduleAnalysis();
      }
    }
  }

  function renderControls() {
    const current = state();
    if (!current || !replayElements.controls) return;
    const { timeline } = current;
    const position = requestedPosition(current);
    const handIndex = paipuHandIndexAtPosition(timeline, position);
    const hand = timeline.hands[handIndex];
    const actionCount = paipuActionCountAtPosition(timeline, position);
    const result = elements.result;
    const resultVisible =
      tableController?.getState?.()?.phase === "hand_ended" &&
      result &&
      !result.hidden &&
      result.getAttribute("aria-hidden") === "false" &&
      presentation?.resultVisible === true &&
      current.resultTransitioning !== true;
    replayElements.controls.classList.toggle("is-result-visible", Boolean(resultVisible));
    const roundWind = ["东", "南", "西", "北"][Math.max(0, Number(hand?.round?.wind) - 1)] || "牌谱";
    const roundNumber = Number(hand?.round?.number) || handIndex + 1;
    const completed = position >= timeline.steps.length;
    replayElements.status.textContent = `${roundWind}${roundNumber}-${Number(hand?.round?.honba) || 0}`;
    if (replayElements.stepStatus) replayElements.stepStatus.textContent = `${actionCount}手`;
    replayElements.progress.max = String(timeline.steps.length);
    replayElements.progress.value = String(position);
    replayElements.progress.setAttribute("aria-valuetext", `${position} / ${timeline.steps.length}`);
    replayElements.controls.setAttribute("aria-busy", String(current.seekTarget !== undefined));
    setControlState(replayElements.previousHand, paipuPreviousHandPosition(timeline, position) === position);
    setControlState(replayElements.nextHand, paipuNextHandPosition(timeline, position) === position);
    setControlState(replayElements.stepBack, position === 0);
    setControlState(replayElements.previousDraw, drawTarget(current, false) === position);
    setControlState(replayElements.stepForward, completed);
    setControlState(replayElements.nextDraw, drawTarget(current, true) === position);
    setControlState(replayElements.toggle, completed && !current.playing);
    setControlState(replayElements.speed, false);
    replayElements.progress.setAttribute("aria-disabled", "false");
    replayElements.speed.textContent = `${current.speed}×`;
    replayElements.toggle.setAttribute("aria-label", current.playing ? "暂停" : "播放");
    replayElements.toggle.setAttribute("aria-pressed", String(current.playing));
    replayElements.toggle.title = current.playing ? "暂停" : "播放";
    replayElements.toggle.querySelector('[data-lucide="play"]')?.toggleAttribute("hidden", current.playing);
    replayElements.toggle.querySelector('[data-lucide="pause"]')?.toggleAttribute("hidden", !current.playing);
    const visibility = replayElements.handVisibility;
    if (replayElements.analysis) {
      replayElements.analysis.setAttribute("aria-pressed", String(Boolean(current.analysisEnabled)));
      replayElements.analysis.setAttribute("aria-busy", String(analysisPreparation?.current === current));
      setControlState(replayElements.analysis, !window.navigator.gpu);
    }
    if (visibility) {
      visibility.setAttribute("aria-pressed", String(current.showOpponentHands));
      visibility.setAttribute("aria-label", current.showOpponentHands ? "隐藏其他玩家手牌" : "显示其他玩家手牌");
      visibility.title = current.showOpponentHands ? "隐藏其他玩家手牌" : "显示其他玩家手牌";
      visibility.querySelector('[data-lucide="eye"]')?.toggleAttribute("hidden", current.showOpponentHands);
      visibility.querySelector('[data-lucide="eye-off"]')?.toggleAttribute("hidden", !current.showOpponentHands);
      setControlState(visibility, false);
    }
  }

  function setControlState(element, unavailable) {
    element.disabled = unavailable;
    element.setAttribute("aria-disabled", String(unavailable));
  }

  function onResultExitStart() {
    const current = state();
    if (!current) return;
    current.resultTransitioning = true;
    renderControls();
  }

  function onResultReady() {
    const current = state();
    if (!current) return;
    current.resultTransitioning = false;
    renderControls();
  }

  async function exit({ returnToSetup = true } = {}) {
    const current = state();
    if (!current && getPlayMode() !== "replay") return;
    replayRunId += 1;
    visibilityRunId += 1;
    visibilityRequested = false;
    analysisPreparation = undefined;
    pause();
    clearAnalysis();
    analysisRequested = false;
    analyzer?.close();
    analyzer = undefined;
    cancelAiResourceDownload?.();
    setReplayState(null);
    replayElements.controls.hidden = true;
    if (elements.matchSummaryRematch)
      elements.matchSummaryRematch.textContent = "再来一局";
    const replayGame = getGame();
    setGame(undefined);
    try {
      session?.cancelScheduledActions();
      tableController.syncMatchMusic({ enabled: false });
      presentation.suspend();
      replayGame?.close();
      tableController.reset();
    } catch (error) {
      console.error("Mahjong paipu replay cleanup failed", error);
    } finally {
      elements.result.hidden = true;
      elements.loading.hidden = true;
      setPlayMode("solo");
      settingsDialog.setOpen(false, { restoreFocus: false, animate: false });
      settingsDialog.setSoloMatchActive(false);
      settingsDialog.setEndMatchLabel("settings.endMatch");
      if (returnToSetup) showSetup();
    }
  }

  return {
    replay,
    advance,
    stepBack,
    previousDraw,
    nextDraw,
    seek,
    toggle,
    pause,
    nextHand,
    previousHand,
    cycleSpeed,
    toggleOpponentHands,
    toggleAnalysis,
    onResultExitStart,
    onResultReady,
    renderControls,
    advanceFromResult,
    exit,
  };
}
