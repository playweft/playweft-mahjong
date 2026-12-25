import { t } from "../i18n/index.js";
import { createPaipuContentScores } from "./paipu-content-scores.js";
import { createCareerProgressController } from "./career-progress-controller.js";
import { uiStateFor } from "../ui/shared/state.jsx";
// Loaded and initialized in the background after the lobby is visible.
import {
  AI_DELAY_MS,
  AUTO_DECISION_DELAY_MS,
  HUMAN_ID,
  NEW_HAND_DEAL_DURATION_MS,
  OWN_DRAW_ENTRY_DURATION_MS,
} from "../game/rules/constants.js";
import { MahjongDomView } from "../ui/table/dom-view.js";
import { createMahjongSessionController } from "./session-controller.js";
import { createMahjongRoomPlayerProfiles } from "../platform/room-player-profiles.js";
import { createMahjongRoomPlayerPresentations } from "../ui/table/room-player-identities.js";
import { createMahjongRoomController } from "./room-controller.js";
import {
  asArray,
  blankDoubleClickAction,
  errorMessage,
} from "../game/rules/game-format.js";
import { MahjongThreeRenderer } from "../render/three-renderer.js";
import { MahjongResultHandRenderer } from "../render/result-hand-renderer.js";
import { MahjongPresentationController } from "../ui/table/presentation-controller.js";
import { createMahjongThemeController } from "../ui/settings/theme/theme-controller.js";
import { createMahjongTableController } from "./table-controller.js";
import { createMahjongEffectRunner } from "./effect-runner.js";
import { createMahjongTransientNotice } from "../ui/shared/transient-notice.js";
import { createMahjongReplayController } from "./replay-controller.js";
import { createMahjongPlayerPresentationStore } from "../ui/table/player-presentation-store.js";
import { applyMahjongReplayPlayerPresentations } from "../ui/replay/replay-player-presentations.js";
import { createMahjongPageLifecycle } from "./page-lifecycle.js";
import { createMahjongSoloMatchController } from "./solo-match-controller.js";
import { createMahjongConnectionStatus } from "../ui/shared/connection-status.js";
import { createMahjongSoloSaveController } from "./solo-save-controller.js";
import { createMahjongAutoActionController } from "./auto-action-controller.js";
import { createMahjongSetupScreenController } from "../ui/lobby/setup-screen-controller.js";
import { createMahjongMatchCoordinator } from "./match-coordinator.js";
import { bindMahjongUi } from "../ui/table/ui-bindings.js";
import { createMahjongSettingsDialog } from "../ui/settings/settings-dialog.js";
import { createMahjongHelpIframePortal } from "../ui/shared/help-iframe-portal.js";
import { createMahjongOfflineResourceController } from "../offline/offline-resource-controller.js";
import { MahjongMatchMusic } from "../render/audio/match-music.js";
import discardSoundSource from "../assets/audio/discard-sound.js";
import defaultTableBackgroundUrl from "../assets/moonlit-table-v3.jpg?url";
import defaultPortraitsUrl from "../assets/player-portraits-v1.jpg?url";
import defaultTileFacesUrl from "../assets/tiles/riichi-faces.webp?url";
import { DEFAULT_MATCH_MUSIC_VOLUME } from "../ui/settings/theme/media-config.js";
import {
  notifyGameOfflineSettings,
  readGameOfflineSettings,
} from "../offline/game-offline-cache.js";
import { readMahjongSoloSave, writeMahjongSoloSave, clearMahjongSoloSave } from "../storage/solo-save.js";
import { setMahjongSoloOpponentPortraits } from "../game/replay/solo-save.js";
import {
  listMahjongPaipuSummaries,
  loadMahjongPaipu,
  saveMahjongPaipu,
  setMahjongPaipuContentScore,
  setMahjongPaipuPinned,
} from "../storage/paipu-store.js";
import { createMahjongCompletedPaipuSaver, fillLegacyPaipuModes } from "../game/replay/completed-paipu.js";
import { createMahjongPaipuPanel } from "../ui/replay/paipu-panel.js";
import { createMahjongCareerResult } from "../ui/result/career-result-controller.js";
import { hasPendingPlacementResult } from "../game/career/career.js";
import { careerMatchContentScore, matchContentScore } from "../game/career/content-score.js";
import { PRISM_SKILL_VERSION } from "../game/career/prism-skill.js";
import { careerPaipuId } from "../game/career/match-history.js";

export function createMahjongMatchRuntime({
  document,
  window,
  storage,
  careerStore,
  lobbyMenu,
  prepareAiResources,
  cancelAiResourceDownload,
  refreshAiResources,
  playweftClient,
  roomEntry,
  releaseFixedViewport,
  viewportScale,
  initialContext,
  initialState,
  setBridgeHandlers,
} = {}) {
  const ui = uiStateFor(document);
  const effectRunner = createMahjongEffectRunner();
  const isStandalone = window.parent === window;
  let roomPlayerProfiles;
  let roomPlayerPresentations;
  let roomController;
  let session;
  let tableController;
  let connectionStatus;
  let replayController;
  let soloController;
  let releaseUiBindings;
  setBridgeHandlers({
    onReady: (context) => {
      roomEntry.setContext(context);
      roomController?.handleReady(context);
    },
    onState: (message) => roomController?.handleState(message),
    onActionResult: (...args) => roomController?.handleActionResult(...args),
    onError: (...args) => roomController?.handleError(...args),
    onLatency: (rttMs) => connectionStatus?.setLatency(rttMs),
    onPlayerProfileChanged: (change) => roomController?.handlePlayerProfileChanged(change),
  });

  // Static icons are mounted once; dynamic controllers scope later renders.
  connectionStatus = createMahjongConnectionStatus({
    publish: (connection) => ui.navigation.commit({ connection }),
  });

  const replayPlayerPresentationStore = createMahjongPlayerPresentationStore();
  const soloPlayerPresentationStore = createMahjongPlayerPresentationStore();
  const matchCoordinator = createMahjongMatchCoordinator({
    initialMode: isStandalone ? "solo" : null,
    onModeChange(nextMode, previousMode) {
      if (previousMode === "replay" && nextMode !== "replay") {
        replayPlayerPresentationStore.clear();
      }
      connectionStatus?.setRoomActive(nextMode === "room");
      syncReplayHandVisibilityControl();
    },
  });

  const replayElements = {
    controls: document.querySelector("#paipu-playback-controls"),
    previousHand: document.querySelector("#paipu-replay-previous-hand"),
    nextHand: document.querySelector("#paipu-replay-next-hand"),
    status: document.querySelector("#paipu-replay-status"),
    speed: document.querySelector("#paipu-replay-speed"),
    stepBack: document.querySelector("#paipu-replay-step-back"),
    previousDraw: document.querySelector("#paipu-replay-previous-draw"),
    toggle: document.querySelector("#paipu-replay-toggle"),
    stepForward: document.querySelector("#paipu-replay-step-forward"),
    nextDraw: document.querySelector("#paipu-replay-next-draw"),
    progress: document.querySelector("#paipu-replay-progress"),
    stepStatus: document.querySelector("#paipu-replay-step-status"),
    handVisibility: document.querySelector("#replay-hand-visibility-button"),
    analysis: document.querySelector("#replay-ai-analysis-button"),
  };

  const paipuPanel = createMahjongPaipuPanel({
    document,
    listMahjongPaipuSummaries: listPaipuWithCareerScores,
    setMahjongPaipuPinned,
    onReplay: (id) => replayMahjongPaipu(id),
  });
  const paipuScores = createPaipuContentScores({
    findSkill(id) {
      for (const slot of [1, 2, 3]) {
        let career;
        try { career = careerStore?.read(slot); }
        catch { continue; }
        const match = career?.placement.find(({ matchId }) => careerPaipuId(matchId) === id);
        if (match?.analysis.skill) return match.analysis.skill;
      }
    },
    onSaved: () => {
      if (paipuPanel.isOpen()) return paipuPanel.renderList({ keepEntries: true });
    },
  });
  const saveCompletedPaipu = createMahjongCompletedPaipuSaver({
    save: saveMahjongPaipu,
  });

  async function syncCareerPaipuScore(slot, matchId, score, scoreVersion = PRISM_SKILL_VERSION) {
    try {
      if (!await setMahjongPaipuContentScore(careerPaipuId(matchId), score, { scoreVersion })) return false;
      careerStore.acknowledgePaipuScore(slot, matchId, score);
      return true;
    } catch (error) {
      console.warn("Mahjong paipu content score could not be saved", error);
      return false;
    }
  }

  async function listPaipuWithCareerScores() {
    const summaries = await listMahjongPaipuSummaries();
    for (const summary of summaries) {
      if (summary.contentScorePending) void paipuScores.prepare(summary.id);
    }
    const byId = new Map(summaries.map((summary) => [summary.id, summary]));
    const careers = [];
    for (const slot of [1, 2, 3]) {
      let career;
      try { career = careerStore?.read(slot); }
      catch { continue; } // A damaged career slot must not block the replay list.
      careers[slot - 1] = career;
      for (const match of career?.placement ?? []) {
        const summary = byId.get(careerPaipuId(match.matchId));
        const score = matchContentScore(match);
        if (summary && score !== null && summary.contentScore === undefined && await syncCareerPaipuScore(slot, match.matchId, score)) {
          summary.contentScore = score;
        }
      }
      for (const { matchId, score, scoreVersion } of career?.pendingPaipuScores ?? []) {
        const summary = byId.get(careerPaipuId(matchId));
        if (!summary || score === undefined) continue;
        if (summary.contentScoreVersion === PRISM_SKILL_VERSION || (summary.contentScore === score && !scoreVersion)) {
          careerStore.acknowledgePaipuScore(slot, matchId, score);
        } else if (await syncCareerPaipuScore(slot, matchId, score, scoreVersion ?? "legacy")) {
          summary.contentScore = score;
        }
      }
    }
    fillLegacyPaipuModes(summaries, careers);
    prepareCareerContentScores(careers, { refreshStale: false });
    return summaries;
  }

  const isTraining = () => matchCoordinator.getMode() === "solo" && !careerStore?.activeSlot;
  const soloSaveController = createMahjongSoloSaveController({
    isTraining,
    initialSave: readMahjongSoloSave(),
    async writeSave(save, state, evaluation) {
      if (careerStore?.activeSlot) await persistCareerMatch(save, state, evaluation);
      else writeMahjongSoloSave(save);
    },
    clearSave() {
      if (careerStore?.activeSlot) careerStore.clearMatch();
      else clearMahjongSoloSave();
    },
    humanId: HUMAN_ID,
    getThemeController: () => themeController,
    async saveCompletedPaipu(record, matchId) {
      const slot = careerStore?.activeSlot;
      const saved = await saveCompletedPaipu(record);
      if (saved?.saved === false) return;
      if (!slot) {
        if (record.pendingSkill) void paipuScores.prepare(record.id, record.pendingSkill);
        return;
      }
      if (record.id !== careerPaipuId(matchId)) return;
      // An estimate can finish while the replay write is still in flight.
      const score = careerMatchContentScore(careerStore.read(slot), matchId);
      if (score !== null) await syncCareerPaipuScore(slot, matchId, score);
    },
  });

  const careerProgress = createCareerProgressController({
    careerStore, storage, refreshResult: (career) => careerResult.refresh(career), refreshLobby: () => lobbyMenu?.refresh(),
    async onMatchContentScore(slot, matchId, score) {
      if (await syncCareerPaipuScore(slot, matchId, score) && paipuPanel.isOpen()) {
        await paipuPanel.renderList({ keepEntries: true });
      }
    },
  });
  const { prepareContentScore, prepareCareerContentScores, persistCareerMatch } = careerProgress;

  const matchMusic = new Audio();
  matchMusic.loop = true;
  matchMusic.preload = "metadata";
  matchMusic.volume = DEFAULT_MATCH_MUSIC_VOLUME;
  const riverTileSound = new Audio(discardSoundSource);
  riverTileSound.preload = "auto";
  const domView = new MahjongDomView({
    document,
    onAction: (action) =>
      tableController ? tableController.submitAction(action) : dispatch(action),
    onSelectTile: (tileId) => tableController?.selectTile(tileId),
    onDiscardTile: (tileId) => tableController?.discardOwnTile(tileId),
    onTenpaiPreviewStart: (pointerId) =>
      tableController?.beginConfirmedTenpaiPreview(pointerId),
    onTenpaiPreviewEnd: (pointerId) =>
      tableController?.endConfirmedTenpaiPreview(pointerId),
  });
  const { elements } = domView;
  const transientNotice = createMahjongTransientNotice({
    element: elements.transientNotice,
    window,
  });
  const helpIframePortal = createMahjongHelpIframePortal({
    template: elements.settingsHelpFrameTemplate,
    slot: elements.settingsHelpFrameSlot,
    panel: elements.settingsHelpPanel,
    dialog: elements.settingsDialog,
    viewport: document.querySelector("#mahjong-viewport"),
  });
  const setupScreen = createMahjongSetupScreenController({
    window,
    elements,
    transientNotice,
    getSoloSave: soloSaveController.get,
  });
  const offlineResourceController = createMahjongOfflineResourceController({
    button: document.querySelector("#mahjong-offline-action-button"),
    feedback: document.querySelector("#mahjong-offline-feedback"),
    policyRow: document.querySelector("#mahjong-offline-policy-row"),
    confirm: (message) =>
      isStandalone ? window.confirm(message) : playweftClient?.confirm(message),
    extraUrls: [
      defaultTileFacesUrl,
      defaultPortraitsUrl,
      defaultTableBackgroundUrl,
    ],
  });
  const settingsDialog = createMahjongSettingsDialog({
    trigger: elements.settingsButton,
    root: elements.settingsDialog,
    surface: elements.settingsDialogCard,
    closeButton: elements.settingsClose,
    returnButton: elements.settingsReturn,
    endMatchButton: elements.settingsEndMatch,
    tabButtons: elements.settingsTabs,
    tabPanels: elements.settingsPanels,
    gameHints: elements.gameHints,
    autoWinAfterRiichi: elements.autoWinAfterRiichi,
    doubleClickTsumogiri: elements.doubleClickTsumogiri,
    doubleClickPass: elements.doubleClickPass,
    discardVolume: elements.riverTileVolume,
    discardVolumeValue: elements.riverTileVolumeValue,
    masterVolume: elements.masterVolume,
    masterVolumeValue: elements.masterVolumeValue,
    musicVolume: elements.musicVolume,
    musicVolumeValue: elements.musicVolumeValue,
    voiceVolume: elements.voiceVolume,
    voiceVolumeValue: elements.voiceVolumeValue,
    avatarSourcePreference: elements.avatarSourcePreference,
    offlinePolicy: document.querySelector("#mahjong-offline-policy-setting"),
    offlineAction: document.querySelector("#mahjong-offline-action-button"),
    onMusicVolumeChange: () => tableController?.applyAudioVolumes(),
    onMasterVolumeChange: () => tableController?.applyAudioVolumes(),
    onVoiceVolumeChange: () => tableController?.applyAudioVolumes(),
    onGameHintsChange: () => tableController?.renderCurrentState(),
    onAvatarSourcePreferenceChange: () => {
      if (matchCoordinator.getMode() === "replay") {
        void applyReplayPlayerPresentations(
          matchCoordinator.getReplayState()?.record,
        );
        return;
      }
      const currentState = tableController?.getState?.();
      if (
        (matchCoordinator.getMode() === "solo" && matchCoordinator.getGame()) ||
        (matchCoordinator.getMode() === "room" &&
          currentState?.phase !== "lobby")
      )
        return;
      themeController?.applyPackAvatars?.();
      if (matchCoordinator.getMode() === "room")
        roomController?.syncPlayerPresentation?.();
    },
    onEndMatch: () => {
      if (matchCoordinator.getMode() === "replay")
        void exitMahjongPaipuReplay();
      else if (matchCoordinator.getMode() === "room")
        void roomController?.returnToLobby();
      else void endSoloMatch();
    },
    onOfflinePolicyChange: (policy) =>
      notifyGameOfflineSettings("mahjong", {
        ...readGameOfflineSettings("mahjong"),
        policy,
      }),
    onOfflineAction: () => void offlineResourceController.handleAction(),
    getAdditionalFocusable: () => helpIframePortal.getFocusableElements(),
    onOpenChange: (open) =>
      helpIframePortal.setActive(open && elements.settingsHelpPanel?.hidden === false),
    onTabChange: (name) => {
      helpIframePortal.setActive(name === "help");
      if (name === "offline") {
        void offlineResourceController.refresh();
        void refreshAiResources?.();
      }
    },
  });
  const autoActionController = createMahjongAutoActionController({
    renderControls: (actions) => uiStateFor(document).autoActions.commit({ actions }),
    settingsDialog,
    getMode: matchCoordinator.getMode,
    getSession: () => session,
    getRoomController: () => roomController,
    getSoloSave: () => soloSaveController.get(),
    setSoloSave: (save) => soloSaveController.set(save),
    scheduleAi,
  });

  const matchMusicController = new MahjongMatchMusic({
    audio: matchMusic,
    getVolumeScale: () =>
      settingsDialog.masterVolumeScale * settingsDialog.musicVolumeScale,
    fadeDuration: 800,
  });
  const presentation = new MahjongPresentationController({
    onHandInsertionReady: () => tableController?.renderCurrentState(),
    onKanDrawReady: () => {
      tableController?.renderCurrentState();
      session?.scheduleAi();
    },
    onResultReady: () => {
      tableController?.renderPresentationOverlays();
      replayController?.onResultReady();
      replayController?.renderControls();
    },
    onDrawRevealReady: () => tableController?.renderPresentationOverlays(),
  });
  const visualRenderer = new MahjongThreeRenderer(elements.stage, {
    onSelectTile: (tileId) => tableController?.selectTile(tileId),
    onClearSelection: () => tableController?.clearSelectedTile(),
    onHoveredTileChange: () => tableController?.renderHoveredTenpaiPreview(),
    onPreviewDragTile: (tileId) =>
      tableController?.beginDraggedTilePreview(tileId),
    onEndDragPreview: () => tableController?.endDraggedTilePreview(),
    onHandRevealComplete: (key) => tableController?.handRevealSettled(key),
    onDiscardTile: (tileId) => tableController?.discardOwnTile(tileId),
    onDoubleClickBlank() {
      if (matchCoordinator.getMode() === "replay") return;
      const current = tableController?.getState();
      const action = blankDoubleClickAction({
        doubleClickPassEnabled: settingsDialog.doubleClickPassEnabled,
        passAvailable: !elements.pass.hidden && !elements.pass.disabled,
        doubleClickTsumogiriEnabled: settingsDialog.doubleClickTsumogiriEnabled,
        riichiMode: tableController?.isRiichiMode(),
        canDiscard: current?.legalActions?.canDiscard === true,
        drawnTile: current?.drawnTile,
      });
      if (action) tableController?.submitAction(action);
    },
    onToggleScoreDisplay: () => tableController?.toggleScoreDisplay(),
  });
  visualRenderer.setViewportScale(viewportScale);
  const resultHandRenderer = new MahjongResultHandRenderer(
    elements.resultDetailContent,
    {
      handsHost: elements.resultDetailHands,
      yakuHost: elements.resultDetailYaku,
      scoreHost: elements.resultScoreContent,
      startControlHost: elements.rematch,
      onStartButtonClick: () => void tableController?.continueResult(),
      onBlankDoubleClick: () => void tableController?.continueResult(),
    },
  );
  const visualRendererReady = visualRenderer.init().catch((error) => {
    console.error("Mahjong renderer failed", error);
    throw error;
  });
  const resultHandRendererReady = resultHandRenderer.init().catch((error) => {
    console.error("Mahjong result hand renderer failed", error);
    throw error;
  });

  const themeController = createMahjongThemeController({
    document,
    window,
    isStandalone,
    confirm: (message) => playweftClient?.confirm(message),
    waitForRenderers: () =>
      Promise.all([visualRendererReady, resultHandRendererReady]),
    setRendererAppearance: ({ tablecloth, tileBack }) =>
      Promise.all([
        visualRenderer.setAppearance({ tablecloth, tileBack }),
        resultHandRenderer.setAppearance({ tablecloth, tileBack }),
      ]),
    setPlayerIdentityState: (state) => domView.applyPlayerIdentityState(state),
    getAvatarSourcePreference: () => settingsDialog.avatarSourcePreference,
    initialMatchPortraitRequest: soloSaveController.get()
      ? {
          savedPortraits: soloSaveController.get().opponentPortraits,
          randomSeed: soloSaveController.get().randomSeed,
        }
      : undefined,
    isRoomActive: () => matchCoordinator.getMode() === "room",
    onAssetsChanged() {
      tableController?.syncMatchMusic();
      if (matchCoordinator.getMode() === "room")
        roomController?.syncPlayerPresentation();
      const replayState = matchCoordinator.getReplayState();
      if (matchCoordinator.getMode() === "replay" && replayState?.record) {
        void applyReplayPlayerPresentations(replayState.record);
      }
      if (tableController?.getState()) {
        tableController.renderCurrentState();
        if (matchCoordinator.getMode() === "room") {
          void roomPlayerPresentations?.apply(tableController.getState());
        }
      }
    },
  });
  // Create the stable local default before either solo play or room identity is
  // entered. A room later replaces HUMAN_ID with the authoritative player ID.
  themeController.setRoomPlayerIdentity?.(HUMAN_ID);
  const careerResult = createMahjongCareerResult({
    document, careerStore, flush: () => storage.flush(),
    onStartLeague: async (slot) => {
      await teardownCompletedSoloMatch({ returnToIntermission: true });
      careerResult.hide();
      await startCareer(slot);
    },
    onReturnToLobby: () => teardownCompletedSoloMatch({ returnToIntermission: true }),
    showError: (message) => transientNotice.show(message),
  });

  function showCareerResult() {
    if (matchCoordinator.getMode() !== "solo" || !careerStore?.activeSlot) return false;
    const slot = careerStore.activeSlot;
    const career = careerStore.read(slot);
    if (!careerResult.show(career)) return false;
    if (hasPendingPlacementResult(career))
      for (const match of career.placement) void prepareContentScore(slot, match.matchId, match.analysis.skill);
    session?.cancelScheduledActions();
    tableController?.syncMatchMusic({ enabled: false });
    settingsDialog.setSoloMatchActive(false);
    ui.lobby.commit({ visible: false });
    ui.result.commit({ suppressed: true });
    ui.loading.commit({ visible: false });
    return true;
  }

  tableController = createMahjongTableController({
    document,
    window,
    elements,
    domView,
    visualRenderer,
    resultHandRenderer,
    presentation,
    effectRunner,
    settingsDialog,
    matchMusicController,
    riverTileSound,
    humanId: HUMAN_ID,
    getGame: matchCoordinator.getGame,
    getGameInitializing: matchCoordinator.isGameInitializing,
    getMode: matchCoordinator.getMode,
    getPlayerName: matchCoordinator.getPlayerName,
    playerNameIsAuthoritative: matchCoordinator.playerNameIsAuthoritative,
    getThemeAssetUrl: themeController.getAssetUrl,
    getRoomCharacterVoiceSource: (...args) =>
      roomPlayerPresentations?.resolveCharacterVoice(...args),
    getThemeDefaultNames: themeController.getDefaultNames,
    ensurePlayerPresentations: (state) => {
      if (
        matchCoordinator.getMode() !== "solo" ||
        !Array.isArray(state?.players)
      )
        return;
      const persisted =
        themeController.getPaipuPlayerPresentations?.(
          state.players,
          state.viewerPlayerId ||
            state.players?.[Number(state.viewerSeat) - 1] ||
            HUMAN_ID,
        ) || {};
      soloPlayerPresentationStore.replace(
        new Map(
          Object.entries(persisted).map(([playerId, presentation]) => [
            playerId,
            presentation || {},
          ]),
        ),
      );
    },
    getThemeMatchMusicUrl: themeController.getMatchMusicUrl,
    getThemeRiichiMusicUrl: themeController.getRiichiMusicUrl,
    dispatch: (...args) => session?.dispatch(...args),
    isActionInFlight: () => session?.isActionInFlight() === true,
    scheduleAi: (...args) => session?.scheduleAi(...args),
    onRerollPortraits: async () => {
      if (matchCoordinator.getMode() !== "solo") return;
      await themeController.rerollPortraits(
        crypto.randomUUID().replaceAll("-", ""),
      );
      const soloSave = soloSaveController.get();
      if (matchCoordinator.getMode() !== "solo" || !soloSave) return;
      const next = setMahjongSoloOpponentPortraits(
        soloSave,
        themeController.getPortraits(),
      );
      if (!next) return;
      soloSaveController.write(next);
    },
    onReplayAdvance: (action) => advanceMahjongPaipuReplayFromResult(action),
    onReplayResultExitStart: () => replayController?.onResultExitStart(),
    onReturnToSetup: () => teardownCompletedSoloMatch({ returnToIntermission: true }),
    onShowMatchSummary: () => {
      if (showCareerResult()) return true;
      const slot = matchCoordinator.getMode() === "solo" ? careerStore?.activeSlot : null;
      ui.matchSummary.commit({ career: Boolean(slot) });
      if (slot) void lobbyMenu?.showIntermission(slot);
      return false;
    },
    onRestartMatch: async () => {
      if (!careerStore?.activeSlot) return false;
      const slot = careerStore.activeSlot;
      await teardownCompletedSoloMatch({ returnToIntermission: true });
      await startCareer(slot);
      return true;
    },
  });

  roomPlayerProfiles = createMahjongRoomPlayerProfiles({
    isRoom: () => matchCoordinator.getMode() === "room",
    getState: () => tableController?.getState(),
    onChanged: () => void roomPlayerPresentations?.apply(),
    onOwnPlatformPortraitChanged: (source) => {
      const applied =
        roomPlayerPresentations?.setPlatformPortraitSource(source);
      roomController?.syncPlayerPresentation();
      return applied;
    },
  });
  roomPlayerPresentations = createMahjongRoomPlayerPresentations({
    isRoom: () => matchCoordinator.getMode() === "room",
    getState: () => tableController?.getState(),
    getRoomPlayerId: () => roomController?.getPlayerId(),
    getProfile: (playerId) => roomPlayerProfiles?.get(playerId),
    themeController,
    domView,
  });
  resultHandRenderer.setPlayerPresentationProvider({
    get: (context) => {
      if (matchCoordinator.getMode() === "room") {
        return roomPlayerPresentations?.getPlayerPresentation(context);
      }
      if (matchCoordinator.getMode() === "replay") {
        return replayPlayerPresentationStore.get(context);
      }
      if (matchCoordinator.getMode() === "solo") {
        return soloPlayerPresentationStore.get(context);
      }
      return themeController.getPlayerPresentation(context);
    },
    subscribe: (listener) => {
      const unsubscribeRoom =
        roomPlayerPresentations.subscribePlayerPresentations(listener);
      const unsubscribeTheme =
        themeController.subscribePlayerPresentations(listener);
      const unsubscribeReplay =
        replayPlayerPresentationStore.subscribe(listener);
      const unsubscribeSolo = soloPlayerPresentationStore.subscribe(listener);
      return () => {
        unsubscribeRoom();
        unsubscribeTheme();
        unsubscribeReplay();
        unsubscribeSolo();
      };
    },
  });

  const pageLifecycle = createMahjongPageLifecycle({
    window,
    document,
    getSession: () => session,
    getTableController: () => tableController,
    isDestroyed: matchCoordinator.isDestroyed,
    onDestroy: () => destroy(),
    resumeMatchMusic,
  });

  const ready = Promise.all([
    visualRendererReady,
    resultHandRendererReady,
    themeController.ready,
  ]).then(() => themeController.applyVisualPack());
  themeController.syncDefaultMusicCopyright();
  void themeController.refreshThemePacks();

  releaseUiBindings = bindMahjongUi({
    replayElements,
    elements,
    tableController,
    resultHandRenderer,
    autoActionController,
    getMode: matchCoordinator.getMode,
    getReplayState: matchCoordinator.getReplayState,
    getRoomController: () => roomController,
    getReplayController: () => replayController,
    initializeSoloMatch: initialize,
    pageLifecycle,
  });
  session = createMahjongSessionController({
    humanId: HUMAN_ID,
    getMode: matchCoordinator.getMode,
    getGame: matchCoordinator.getGame,
    getState: () => tableController.getState(),
    getAutoActions: () => autoActionController.get(),
    getRiichiMode: () => tableController.isRiichiMode(),
    isKanDrawPending: () => presentation.kanDrawPending,
    afterDiscardContact,
    sendRoomAction: (...args) =>
      roomController?.sendActionWithTenpaiReport(...args),
    onRoomUnavailable: () => {
      tableController.rollbackPendingDiscard();
      tableController.clearActionInFlight();
      showMessage("尚未连接到房间");
    },
    getSoloActionOptions: ({ source }) => ({ evaluateCareer: matchCoordinator.getMode() === "solo" && source === "manual" }),
    persistAcceptedAction: (...args) =>
      soloSaveController.persistAcceptedAction(...args),
    refreshProjection: tableController.refresh,
    onSoloActionAccepted(action, projection) {
      if (action.type === "riichi") {
        const event = asArray(projection?.events).find(
          (candidate) =>
            candidate?.type === "riichi" &&
            Number(candidate.playerIndex) ===
              (Number(projection?.state?.viewerSeat) ||
                (projection?.state?.players?.indexOf(HUMAN_ID) ?? 0) + 1),
        );
        autoActionController.enableAfterRiichi(projection?.state, event);
      }
      if (action.type === "next_hand" || action.type === "new_match")
        autoActionController.reset();
      tableController.clearActionUi();
    },
    onActionRejected: (code) => {
      tableController.rollbackPendingDiscard();
      tableController.clearActionInFlight();
      showMessage(errorMessage(code));
    },
    onActionError(error) {
      tableController.rollbackPendingDiscard();
      tableController.clearActionInFlight();
      console.error("Mahjong action failed", error);
      showMessage("动作处理失败，请重试");
    },
    onProjectionTransitionError(error) {
      console.error(
        "Mahjong result transition failed; restoring the projection",
        error,
      );
    },
    onAiActionRejected(outcome) {
      console.error(
        "AI action rejected",
        outcome.actorId,
        outcome.action,
        outcome.result,
      );
      showMessage("AI 动作未通过规则校验");
    },
    onAiError(error) {
      console.error("Mahjong AI worker failed", error);
      if (isTraining() && error.name === "PrismUnavailableError") {
        void teardownCompletedSoloMatch({ preserveMatch: true })
          .then(() => transientNotice.show(t("aiResources.required")));
        return;
      }
      showMessage("AI 思考失败，请刷新页面重试");
    },
    delays: {
      ai: AI_DELAY_MS,
      autoDecision: AUTO_DECISION_DELAY_MS,
      newHandDeal: NEW_HAND_DEAL_DURATION_MS,
      ownDrawEntry: OWN_DRAW_ENTRY_DURATION_MS,
    },
  });

  roomController = createMahjongRoomController({
    afterDiscardContact,
    window,
    elements,
    getPlayMode: matchCoordinator.getMode,
    setPlayMode: matchCoordinator.setMode,
    getPlayerId: matchCoordinator.getRoomPlayerId,
    setPlayerId: matchCoordinator.setRoomPlayerId,
    setPlayerName: matchCoordinator.setPlayerName,
    setHasPlatformName: matchCoordinator.setPlayerNameIsAuthoritative,
    setIsOwner: () => {},
    getGameInitializing: matchCoordinator.isGameInitializing,
    setGameInitializing: matchCoordinator.setGameInitializing,
    getDestroyed: matchCoordinator.isDestroyed,
    getClient: () => playweftClient,
    getSession: () => session,
    tableController,
    visualRendererReady,
    settingsDialog,
    transientNotice,
    roomPlayerProfiles,
    roomPlayerPresentations,
    themeController,
    beginSetupExit: setupScreen.beginExit,
    resetAutoActions: (...args) => autoActionController.reset(...args),
    syncRoomPassClaims: (...args) =>
      autoActionController.syncRoomPassClaims(...args),
    enableAutoWinAfterRiichi: (...args) =>
      autoActionController.enableAfterRiichi(...args),
    persistCompletedPaipu: saveCompletedPaipu,
    showMessage,
    showLoadingError,
    showSetupRecoveryError: setupScreen.showRecoveryError,
    showRoomSetup: setupScreen.showRoom,
    startSoloEntry: startMahjongEntry,
  });

  replayController = createMahjongReplayController({
    window,
    elements,
    replayElements,
    getGame: matchCoordinator.getGame,
    setGame: matchCoordinator.setGame,
    getGameInitializing: matchCoordinator.isGameInitializing,
    setGameInitializing: matchCoordinator.setGameInitializing,
    getPlayMode: matchCoordinator.getMode,
    setPlayMode: matchCoordinator.setMode,
    getReplayState: matchCoordinator.getReplayState,
    setReplayState: matchCoordinator.setReplayState,
    loadMahjongPaipu,
    rescoreReplay: paipuScores.rescore,
    tableController,
    presentation,
    settingsDialog,
    session,
    showMessage,
    showSetup: setupScreen.show,
    applyPlayerPresentations: applyReplayPlayerPresentations,
    prepareAiResources,
    cancelAiResourceDownload,
    setAnalysisScores: (scores) => visualRenderer.setAnalysisScores(scores),
  });

  soloController = createMahjongSoloMatchController({
    isTraining,
    elements,
    getGame: matchCoordinator.getGame,
    setGame: matchCoordinator.setGame,
    getGameInitializing: matchCoordinator.isGameInitializing,
    setGameInitializing: matchCoordinator.setGameInitializing,
    getPlayerName: matchCoordinator.getPlayerName,
    setPlayerName: matchCoordinator.setPlayerName,
    getAutoActions: () => autoActionController.get(),
    setAutoActions: (value) => autoActionController.set(value),
    getSoloSave: () => soloSaveController.get(),
    setSoloSave: (value) => soloSaveController.set(value),
    persistSave: (save) => soloSaveController.write(save),
    getMatchRules: () => careerStore?.activeSlot ? {
      multipleRon: true, tripleRonAbort: false, abortiveDraws: true,
      nagashiMangan: true, pao: true, bankruptcy: true, extensions: true, agariYame: true,
    } : null,
    getCareerTier: () => {
      const career = careerStore?.activeSlot ? careerStore.read(careerStore.activeSlot) : null;
      return career && ["ranked", "finals"].includes(career.phase) ? career.tier : null;
    },
    getCareerFinals: () => {
      const career = careerStore?.activeSlot ? careerStore.read(careerStore.activeSlot) : null;
      return career?.phase === "finals" ? career.finals : null;
    },
    onMatchReady: async () => {
      if (!careerStore?.activeSlot) return;
      // Also repairs settlement after restoring an already finished checkpoint.
      const snapshot = await matchCoordinator.getGame().checkpoint();
      await persistCareerMatch(soloSaveController.get(), snapshot.state);
      await storage.flush();
      settingsDialog.setEndMatchLabel("settings.leave");
    },
    tableController,
    themeController,
    settingsDialog,
    visualRendererReady,
    beginSetupExit: setupScreen.beginExit,
    selectedMatchRules,
    resetAutoActions: (...args) => autoActionController.reset(...args),
    syncAutoActionControls: () => autoActionController.syncControls(),
    scheduleAi,
    showLoadingError,
    showSetup: setupScreen.show,
    showSetupRecoveryError: setupScreen.showRecoveryError,
  });

  if (initialContext) {
    roomEntry.setContext(initialContext);
    roomController.handleReady(initialContext);
  }
  if (initialState) roomController.handleState(initialState);
  if (isStandalone) startMahjongEntry();

  async function replayMahjongPaipu(id) {
    return replayController?.replay(id);
  }

  async function advanceMahjongPaipuReplayFromResult(action) {
    return replayController?.advanceFromResult(action) ?? false;
  }

  async function exitMahjongPaipuReplay(options) {
    return replayController?.exit(options);
  }

  async function initialize(matchType = "east") {
    if (!isTraining() || !await lobbyMenu.prepareTraining()) return;
    return soloController?.initialize(matchType);
  }

  async function startCareer(slot) {
    if (matchCoordinator.getMode() !== "solo" || matchCoordinator.getGame() || matchCoordinator.isGameInitializing()) return;
    const career = careerStore.activate(slot);
    if (showCareerResult()) return;
    // An already settled checkpoint may have been left on the result screen.
    // It must never become the next match or be settled a second time.
    if (career.currentMatch && career.lastSettlement?.matchId === career.currentMatch.matchId) {
      careerStore.clearMatch();
      soloSaveController.set(null);
    } else soloSaveController.set(career.currentMatch);
    await storage.flush();
    await soloController.initialize("hanchan");
    if (!matchCoordinator.getGame()) {
      careerStore.deactivate();
      soloSaveController.set(readMahjongSoloSave());
      lobbyMenu?.refresh();
    }
  }

  function selectedMatchRules() {
    return Object.fromEntries(
      [...elements.setup.querySelectorAll("[data-rule]")].map((input) => [
        input.dataset.rule,
        input.checked,
      ]),
    );
  }

  function applyReplayPlayerPresentations(record) {
    return applyMahjongReplayPlayerPresentations({
      record,
      themeController,
      presentationStore: replayPlayerPresentationStore,
      domView,
    });
  }

  function syncReplayHandVisibilityControl() {
    const isReplay = matchCoordinator.getMode() === "replay";
    uiStateFor(document).autoActions.commit({
      replayMode: isReplay,
      ...(!isReplay ? { analysisEnabled: false, analysisBusy: false, showOpponentHands: false } : {}),
    });
  }

  function startMahjongEntry() {
    if (
      matchCoordinator.getMode() !== "solo" ||
      matchCoordinator.getGame() ||
      matchCoordinator.isGameInitializing()
    )
      return;
    setupScreen.show();
  }

  async function endSoloMatch() {
    if (
      !matchCoordinator.getGame() ||
      matchCoordinator.isGameInitializing() ||
      !matchCoordinator.beginEnding()
    )
      return;
    try {
      if (careerStore?.activeSlot) {
        if (session?.isActionInFlight()) return;
        session?.cancelScheduledActions();
        await soloSaveController.flushEvaluations();
        await storage.flush();
        settingsDialog.setOpen(false, { restoreFocus: false, animate: false });
        await teardownCompletedSoloMatch({ preserveMatch: true });
        return;
      }
      const message = "结束本局并返回标题？本局进度不会保留。";
      const confirmed = isStandalone
        ? window.confirm(message)
        : await playweftClient?.confirm(message);
      if (!confirmed) return;
      settingsDialog.setOpen(false, { restoreFocus: false, animate: false });
      await teardownCompletedSoloMatch();
    } catch (error) {
      console.error("Unable to confirm ending the Mahjong match", error);
    } finally {
      matchCoordinator.endEnding();
    }
  }

  async function teardownCompletedSoloMatch({ preserveMatch = false, returnToIntermission = false } = {}) {
    const careerSlot = careerStore?.activeSlot;
    session?.cancelScheduledActions();
    tableController.syncMatchMusic({ enabled: false });
    presentation.suspend();
    matchCoordinator.getGame()?.close();
    matchCoordinator.setGame(undefined);
    tableController.reset();
    ui.result.commit({ suppressed: true });
    ui.loading.commit({ visible: false });
    if (!preserveMatch) soloSaveController.clear();
    if (careerSlot) {
      careerStore.deactivate();
      soloSaveController.set(readMahjongSoloSave());
      if (returnToIntermission) await lobbyMenu?.showIntermission(careerSlot);
      else await lobbyMenu?.showCareer();
    }
    await storage.flush();
    setupScreen.show();
    settingsDialog.setSoloMatchActive(false);
    settingsDialog.setEndMatchLabel("settings.endMatch");
    await themeController.clearMatchPortraits();
  }

  function showLoadingError(message) {
    ui.loading.commit({ error: true });
    ui.loading.commit({ message: message });
    ui.loading.commit({ messageVisible: true });
  }

  function showMessage(message) {
    ui.scene.commit({ message: message });
    elements.message.classList.add("is-error");
  }

  function dispatch(action, options) {
    if (matchCoordinator.getMode() === "replay") return false;
    return session?.dispatch(action, options) ?? false;
  }

  function scheduleAi(options) {
    session?.scheduleAi(options);
  }

  function afterDiscardContact(state, callback) {
    const pending = state.pendingDiscard;
    return pending
      ? visualRenderer.afterRiverTileContact(`${pending.playerIndex}:${Number(pending.discardIndex) - 1}`, callback)
      : null;
  }

  function resumeMatchMusic() {
    tableController?.syncMatchMusic({ userGesture: true });
  }

  function destroy() {
    if (!matchCoordinator.destroy()) return;
    releaseUiBindings?.();
    careerProgress.destroy();
    careerResult.destroy();
    roomEntry.destroy();
    session?.cancelScheduledActions();
    tableController?.destroy();
    pageLifecycle.destroy();
    themeController.destroy();
    releaseFixedViewport();
    settingsDialog.destroy();
    helpIframePortal.destroy();
    visualRenderer.destroy();
    resultHandRenderer.destroy();
    matchCoordinator.getGame()?.close();
    roomController?.destroy();
    // Keep the transferred port alive until pending snapshots are acknowledged.
    void soloSaveController.flushEvaluations()
      .then(() => careerProgress.flush())
      .then(() => storage.flush())
      .catch(() => {})
      .finally(() => playweftClient?.destroy());
  }

  return {
    ready,
    initialize: (matchType) => matchCoordinator.getMode() === "room"
      ? roomController.startMatch(matchType)
      : initialize(matchType),
    startCareer,
    setViewportScale: (scale) => visualRenderer.setViewportScale(scale),
    prepareCareerContentScores,
    openSettings: () => settingsDialog.setOpen(true),
    openLobbyDialog(id) {
      if (matchCoordinator.getGame() || matchCoordinator.getMode() !== "solo") return;
      ui.lobby.commit({ dialog: id });
      if (id === "paipu-panel") void paipuPanel.renderList();
    },
    destroy,
  };
}
