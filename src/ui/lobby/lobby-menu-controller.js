import { uiStateFor } from "../shared/state.jsx";
import { t } from "../../i18n/index.js";

// Coordinates navigation and persistence; the Lobby component owns its DOM.
export function createMahjongLobbyMenu({
  document,
  window,
  careerStore,
  confirm,
  startCareer,
  showError,
  prepareCareerResources = async () => true,
  cancelResourceDownload,
  prepareContentScores,
}) {
  const setup = document.querySelector("#setup-panel");
  const view = uiStateFor(document).lobby;
  let page = "home",
    transitioning = false,
    pending = false,
    destroyed = false;
  let careerPreparation;
  function prepareResources(options) {
    if (careerPreparation) return careerPreparation;
    const task = Promise.resolve().then(() => destroyed ? false : prepareCareerResources(options)).catch((error) => {
      if (!destroyed) showError(error.message || "模块下载失败，请重试");
      return false;
    }).finally(() => {
      if (careerPreparation === task) careerPreparation = undefined;
    });
    careerPreparation = task;
    return task;
  }
  const pause = (duration) =>
    new Promise((resolve) =>
      window.setTimeout(
        resolve,
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
          ? 0
          : duration,
      ),
    );
  async function navigate(next, { animate = true, focus = true } = {}) {
    if (transitioning || pending || destroyed) return;
    transitioning = true;
    view.commit({ transitioning: true, fading: true });
    let finishNavigation;
    const navigationDone = new Promise((resolve) => { finishNavigation = resolve; });
    if (next === "career") void prepareResources({ beforeConfirm: () => navigationDone });
    else cancelResourceDownload?.();
    try {
      if (animate) await pause(160);
      if (destroyed) return;
      page = next;
      refresh();
      void setup.querySelector(".setup-menu-paper").offsetWidth;
      view.commit({ fading: false });
      if (animate) await pause(160);
    } finally {
      finishNavigation();
      transitioning = false;
      if (!destroyed) {
        view.commit({ transitioning: false, fading: false });
        if (focus && page === next)
          setup
            .querySelector(next === "career" ? "[data-career-slot]" : `[data-lobby-page="${next}"] button`)
            ?.focus({ preventScroll: true });
      }
    }
  }
  function refresh() {
    if (!destroyed) {
      const careers = [1, 2, 3].map((slot) => careerStore.read(slot));
      view.commit({
        page,
        pending,
        careers,
        room: setup.dataset.room === "true",
      });
      if (page === "career") prepareContentScores?.(careers);
    }
  }
  async function start(slot) {
    if (pending || transitioning || destroyed) return;
    pending = true;
    refresh();
    try {
      // Resources may have been evicted while the save-slot menu was open.
      if (!await prepareResources() || destroyed) return;
      await startCareer(slot);
    } catch (error) {
      showError(error.message || "生涯对局准备失败，请重试");
    } finally {
      pending = false;
      refresh();
    }
  }
  async function remove(slot) {
    if (pending || transitioning || destroyed || page !== "career" || !careerStore.read(slot)) return;
    const wasFocused = document.activeElement?.dataset.careerSlot === String(slot);
    pending = true;
    refresh();
    try {
      if (!await confirm(t("career.confirmDelete", { slot })) || destroyed) return;
      await careerStore.remove(slot);
    } catch (error) {
      showError(error.message || t("career.deleteFailed"));
    } finally {
      pending = false;
      refresh();
      if (wasFocused && !destroyed && !setup.hidden && page === "career")
        setup.querySelector(`[data-career-slot="${slot}"]`)?.focus({ preventScroll: true });
    }
  }
  view.commit({
    onNavigate: navigate,
    onStart: start,
    onDelete: remove,
    onCancelResourceDownload: cancelResourceDownload,
    onKeyDown(event) {
      if (event.key === "Escape" && page !== "home" && !pending) {
        event.preventDefault();
        void navigate("home");
      }
    },
  });
  const observer = new window.MutationObserver(() => {
    if (!setup.hidden) refresh();
  });
  observer.observe(setup, {
    attributes: true,
    attributeFilter: ["hidden", "data-room"],
  });
  refresh();
  return {
    refresh,
    showCareer: () => navigate("career", { animate: false, focus: false }),
    destroy() {
      destroyed = true;
      cancelResourceDownload?.();
      observer.disconnect();
      view.commit({
        onNavigate: undefined,
        onStart: undefined,
        onDelete: undefined,
        onKeyDown: undefined,
        onCancelResourceDownload: undefined,
      });
    },
  };
}
