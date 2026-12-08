import { uiStateFor, commitUi } from "../shared/state.jsx";
const DEFAULT_EXIT_DURATION_MS = 560;

/** Owns setup-screen visibility and its one transition used before a deal. */
export function createMahjongSetupScreenController({
  window,
  elements,
  ui = uiStateFor(elements.setup.ownerDocument),
  closePaipuPanel,
  transientNotice,
  getSoloSave,
  exitDuration = DEFAULT_EXIT_DURATION_MS,
}) {

  function show({ room = false } = {}) {
    closePaipuPanel({ animate: false, restoreFocus: false });
    ui.lobby.commit({
      inert: false, room, leaving: false, preparedForResultExit: false,
      savedMatchType: room ? null : getSoloSave()?.matchType,
      matchTypeBusy: false, visible: true,
    });
  }

  function showRoom() {
    show({ room: true });
    ui.loading.commit({ waiting: false, visible: false });
  }

  function showRecoveryError(message) {
    transientNotice.show(message);
  }

  function beginExit() {
    const menu = elements.setup.querySelector(".setup-menu");
    commitUi(() => {
      ui.lobby.patch({ inert: true, leaving: true, matchTypeBusy: true });
      ui.loading.patch({ active: true });
    });
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        menu.removeEventListener("transitionend", handleTransitionEnd);
        window.clearTimeout(fallbackTimer);
        resolve();
      };
      const handleTransitionEnd = (event) => {
        if (event.target === menu && event.propertyName === "opacity")
          finish();
      };
      const fallbackTimer = window.setTimeout(finish, exitDuration + 100);
      menu.addEventListener("transitionend", handleTransitionEnd);
    });
  }

  return { beginExit, show, showRecoveryError, showRoom };
}
