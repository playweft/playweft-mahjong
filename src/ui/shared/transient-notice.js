import { uiStateFor } from "./state.jsx";
/** Shows short, non-blocking Mahjong status notices over any screen. */
export function createMahjongTransientNotice({
  element,
  window = globalThis.window,
  duration = 4600,
  transitionDuration = 180,
} = {}) {
  const view = element ? uiStateFor(element.ownerDocument).notice : null;
  let hideTimer = 0;
  let concealTimer = 0;

  function clearTimers() {
    window?.clearTimeout(hideTimer);
    window?.clearTimeout(concealTimer);
    hideTimer = 0;
    concealTimer = 0;
  }

  function show(message) {
    if (!element || typeof message !== "string" || !message) return;
    clearTimers();
    view.commit({ message, visible: true });
    void element.offsetWidth;
    view.commit({ shown: true });
    hideTimer = window?.setTimeout(() => {
      view.commit({ shown: false });
      concealTimer = window?.setTimeout(() => {
        if (!view.getSnapshot().shown) view.commit({ visible: false });
      }, transitionDuration);
    }, duration);
  }

  return { show, clear: clearTimers };
}
