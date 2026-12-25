// The lobby is independent of the Three.js match runtime.
import { createPlayweftClient } from "../platform/playweft-client.js";
import { initializeMahjongStorage } from "../storage/initialize.js";
import { createCareerStore } from "../storage/career-store.js";
import { createMahjongLobbyMenu } from "../ui/lobby/lobby-menu-controller.js";
import { readMahjongSoloSave } from "../storage/solo-save.js";
import { deferMahjongDecorativeAssets } from "../ui/lobby/deferred-visual-assets.js";
import { bindFixedViewport } from "../ui/shared/fixed-viewport.js";
import { createMahjongPageLifecycle } from "./page-lifecycle.js";
import { createMahjongSetupScreenController } from "../ui/lobby/setup-screen-controller.js";
import { createMahjongTransientNotice } from "../ui/shared/transient-notice.js";
import { createMahjongRoomEntry } from "../ui/lobby/room-entry.js";
import { createMahjongRuntimePreloader } from "../runtime/runtime-preloader.js";
import { createCareerResourcePreparation } from "../ui/lobby/career-resources.js";
import { createAiResourceController } from "../offline/ai-resource-controller.js";
import { uiStateFor } from "../ui/shared/state.jsx";
import { initializeLanguage } from "../i18n/index.js";
import defaultTableBackgroundUrl from "../assets/moonlit-table-v3.jpg?url";
import defaultPortraitsUrl from "../assets/player-portraits-v1.jpg?url";
import defaultResultTableclothUrl from "../assets/felt-skin-moonwave-v1.jpg?url";
import defaultLobbyBackgroundUrl from "../assets/waiting-evening-v1.jpg?url";
import defaultTileFacesUrl from "../assets/tiles/riichi-faces.webp?url";

export async function createMahjongApplication({
  document = globalThis.document,
  window = globalThis.window,
} = {}) {
  const ui = uiStateFor(document);
  const elements = {
    app: document.querySelector("#mahjong-app"),
    setup: document.querySelector("#setup-panel"),
    loading: document.querySelector("#loading-panel"),
    loadingMessage: document.querySelector("#loading-message"),
  };
  const settingsButton = document.querySelector("#settings-button");
  deferMahjongDecorativeAssets({ document, window, urls: {
    "--mahjong-default-portrait-image": defaultPortraitsUrl,
    "--mahjong-default-table-background-image": defaultTableBackgroundUrl,
    "--mahjong-result-tablecloth-image": defaultResultTableclothUrl,
    "--mahjong-setup-background-image": defaultLobbyBackgroundUrl,
    "--mahjong-tile-face-image": defaultTileFacesUrl,
  } });

  let handlers;
  let initialContext;
  let initialState;
  let runtime;
  let lobbyReady = false;
  let destroyed = false;
  let pendingEntry = false;
  const standalone = window.parent === window;
  const transientNotice = createMahjongTransientNotice({
    element: document.querySelector("#mahjong-transient-notice"), window,
  });
  const client = standalone ? undefined : createPlayweftClient({
    onReady(context) {
      initialContext = context;
      roomEntry?.setContext(context);
      if (handlers) handlers.onReady(context);
      else if (lobbyReady) showLobby();
    },
    onState(message) {
      initialState = message;
      if (handlers) handlers.onState(message);
      else if (lobbyReady) showLobby();
    },
    onActionResult: (...args) => handlers?.onActionResult(...args),
    onError: (...args) => handlers?.onError(...args),
    onLatency: (...args) => handlers?.onLatency(...args),
    onPlayerProfileChanged: (...args) => handlers?.onPlayerProfileChanged(...args),
    // Start a clean solo page after the platform removes the room membership.
    onRoomClosed: () => window.location.reload(),
  });
  let roomEntry;
  const storage = await initializeMahjongStorage(client);
  const releaseLanguage = await initializeLanguage({ storage, document, navigator: window.navigator });
  const careerStore = createCareerStore(storage);
  let aiResourceController;
  const careerResources = createCareerResourcePreparation({ window,
    confirm: (message) => standalone ? window.confirm(message) : client.confirm(message),
    onProgress: (resourceDownload) => {
      uiStateFor(document).lobby.commit({ resourceDownload });
      aiResourceController?.setProgress(resourceDownload);
    },
  });
  const prepareAiResources = (options) => careerResources.prepare({
    ...options,
    onChecking: (active) => ui.busyOverlay.commit({ active, onCancel: active ? careerResources.cancel : undefined }),
  });
  aiResourceController = createAiResourceController({
    element: document.querySelector("#ai-resources"), resources: careerResources,
    confirm: (message) => standalone ? window.confirm(message) : client.confirm(message),
    showError: (message) => transientNotice.show(message),
    available: Boolean(window.navigator.gpu),
  });
  const lobbyMenu = createMahjongLobbyMenu({ document, window, careerStore,
    confirm: (message) => standalone ? window.confirm(message) : client.confirm(message),
    startCareer: (slot) => enter((readyRuntime) => readyRuntime.startCareer(slot)),
    showError: (message) => transientNotice.show(message),
    prepareAiResources,
    cancelResourceDownload: () => careerResources.cancel(),
    prepareContentScores: (careers) => runtime?.prepareCareerContentScores(careers),
  });
  roomEntry = createMahjongRoomEntry({
    button: document.querySelector("#create-room-button"),
    getClient: () => client,
    beforeCreate: () => storage.flush(),
    showError: (message) => transientNotice.show(message),
  });
  if (initialContext) roomEntry.setContext(initialContext);
  let viewportScale;
  const releaseFixedViewport = bindFixedViewport(
    document.querySelector("#mahjong-viewport"), elements.app,
    (scale) => {
      viewportScale = scale;
      runtime?.setViewportScale(scale);
    },
  );
  const setup = createMahjongSetupScreenController({
    window, elements, transientNotice,
    getSoloSave: readMahjongSoloSave,
  });

  function showLobby() {
    if (!standalone && initialContext?.mode === "room") {
      if (initialState?.state?.phase === "lobby" && initialState.state.roomIsOwner) {
        setup.showRoom();
      } else {
        ui.lobby.commit({ visible: false });
        showWaiting();
      }
    } else {
      setup.show();
      ui.loading.commit({ visible: false });
    }
    elements.app.setAttribute("aria-busy", "false");
  }
  function showWaiting() {
    ui.lobby.commit({ inert: true });
    ui.loading.commit({ visible: true });
    ui.loading.commit({ error: false });
    ui.loading.commit({ active: true });
    ui.loading.commit({ messageVisible: false });
  }
  function showError() {
    ui.lobby.commit({ inert: false });
    ui.loading.commit({ visible: true });
    ui.loading.commit({ error: true, active: true });
    ui.loading.commit({ message: "对局资源加载失败，请刷新页面重试" });
    ui.loading.commit({ messageVisible: true });
  }

  lobbyReady = true;
  showLobby();
  const lifecycle = createMahjongPageLifecycle({ window, document });
  const lobbyShown = lifecycle.revealAppAfterStyles();
  const preloader = createMahjongRuntimePreloader({
    window, document, lobbyShown,
    async loadRuntime() {
      const { createMahjongMatchRuntime } = await import("./match-runtime.js");
      if (destroyed) throw new DOMException("Mahjong page closed", "AbortError");
      runtime = createMahjongMatchRuntime({
        document, window, storage, playweftClient: client, roomEntry,
        careerStore, lobbyMenu,
        prepareAiResources,
        cancelAiResourceDownload: () => careerResources.cancel(),
        refreshAiResources: () => aiResourceController.refresh(),
        releaseFixedViewport, viewportScale, initialContext, initialState,
        setBridgeHandlers: (next) => { handlers = next; },
      });
      lobbyMenu.refresh();
      if (pendingEntry) showWaiting();
      return runtime;
    },
  });
  let warmed = false;
  ui.lobby.commit({
    onOpenDialog: (id) => warmed
      ? runtime.openLobbyDialog(id)
      : enter((readyRuntime) => readyRuntime.openLobbyDialog(id)),
  });
  void preloader.ready.then(() => { warmed = true; }, (error) => {
    if (destroyed) return;
    console.error("Mahjong runtime warm-up failed", error);
    if (!pendingEntry) transientNotice.show("对局资源加载失败，请刷新页面重试");
  });

  async function enter(action) {
    if (pendingEntry || destroyed) return;
    pendingEntry = true;
    showWaiting();
    try {
      const readyRuntime = await preloader.ready;
      if (destroyed) return;
      ui.lobby.commit({ inert: false });
      ui.loading.commit({ visible: false });
      await action(readyRuntime);
    } catch (error) {
      if (!destroyed) showError();
    } finally {
      pendingEntry = false;
    }
  }
  function onEarlyClick(event) {
    if (warmed || destroyed) return;
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const type = button.dataset.matchType;
    if (!type && button !== settingsButton) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void enter((readyRuntime) => type
      ? readyRuntime.initialize(type)
      : readyRuntime.openSettings());
  }
  // Capture prevents the runtime's listeners from also handling an early click
  // while renderer initialization is still pending.
  document.addEventListener("click", onEarlyClick, true);
  function onPageHide(event) {
    if (!event.persisted) destroy();
  }
  window.addEventListener("pagehide", onPageHide);
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    releaseLanguage();
    handlers = undefined;
    document.removeEventListener("click", onEarlyClick, true);
    window.removeEventListener("pagehide", onPageHide);
    preloader.destroy();
    ui.lobby.commit({ dialog: null, onOpenDialog: undefined });
    lobbyMenu.destroy();
    aiResourceController.destroy();
    if (!runtime) {
      roomEntry.destroy();
      releaseFixedViewport();
      void storage.flush().catch(() => {}).finally(() => client?.destroy());
    }
  }
  return { ready: preloader.ready, destroy };
}
