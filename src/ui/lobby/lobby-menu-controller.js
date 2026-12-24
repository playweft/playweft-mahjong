import { uiStateFor } from "../shared/state.jsx";
import { t } from "../../i18n/index.js";
import { opensCareerIntermission } from "../../game/career/career.js";

const CAREER_OPENING_FADE_MS = 320;
const CAREER_OPENING_READ_MS = 1000;

// Coordinates navigation and persistence; the Lobby component owns its DOM.
export function createMahjongLobbyMenu({
  document,
  window,
  careerStore,
  confirm,
  startCareer,
  showError,
  prepareAiResources = async () => true,
  cancelResourceDownload,
  prepareContentScores,
}) {
  const setup = document.querySelector("#setup-panel");
  const view = uiStateFor(document).lobby;
  let page = "home",
    intermissionSlot = null,
    transitioning = false,
    pending = false,
    destroyed = false;
  let resourcePreparation;
  let openingDone, finishOpening, openingReadTimer;
  function prepareResources(options) {
    if (resourcePreparation) return resourcePreparation;
    const task = Promise.resolve().then(() => destroyed ? false : prepareAiResources(options)).catch((error) => {
      if (!destroyed) showError(error.message || "模块下载失败，请重试");
      return false;
    }).finally(() => {
      if (resourcePreparation === task) resourcePreparation = undefined;
    });
    resourcePreparation = task;
    return task;
  }
  async function prepareTraining() {
    if (transitioning || pending || destroyed || setup.hidden || setup.dataset.room === "true") return false;
    pending = true;
    refresh();
    try {
      return await prepareResources({ requirePrism: true }) &&
        !destroyed && !setup.hidden && setup.dataset.room !== "true";
    } finally {
      pending = false;
      refresh();
    }
  }
  const motionDuration = (duration) =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 0 : duration;
  const pause = (duration) => new Promise((resolve) => window.setTimeout(resolve, motionDuration(duration)));
  async function navigate(next, { animate = true, focus = true, slot = null } = {}) {
    if (transitioning || pending || destroyed) return;
    // The room host shares the match-length menu but never runs local opponents.
    if (next === "training" && setup.dataset.room !== "true" && !await prepareTraining()) return;
    transitioning = true;
    view.commit({ transitioning: true, fading: true });
    let finishNavigation;
    const navigationDone = new Promise((resolve) => { finishNavigation = resolve; });
    if (next === "career") void prepareResources({ beforeConfirm: async () => {
      await navigationDone;
      await openingDone;
    } });
    else if (next !== "training") cancelResourceDownload?.();
    try {
      if (animate) await pause(160);
      if (destroyed) return;
      page = next;
      intermissionSlot = next === "intermission" ? slot : null;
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
            .querySelector(next === "intermission" ? "#career-intermission-start" : next === "career" ? "[data-career-slot]" : `[data-lobby-page="${next}"] button`)
            ?.focus({ preventScroll: true });
      }
    }
  }
  function refresh() {
    if (!destroyed) {
      const careers = [1, 2, 3].map((slot) => careerStore.read(slot));
      view.commit({
        page,
        intermissionSlot,
        pending,
        careers,
        room: setup.dataset.room === "true",
      });
      if (page === "career" || page === "intermission") prepareContentScores?.(careers);
    }
  }
  function showOpening() {
    openingDone = new Promise((resolve) => { finishOpening = resolve; });
    view.commit({ careerOpening: "entering" });
    const opening = setup.querySelector("#career-opening");
    void opening.offsetWidth;
    view.commit({ careerOpening: "reading" });
    opening.focus({ preventScroll: true });
    openingReadTimer = window.setTimeout(
      () => view.commit({ careerOpening: "ready" }),
      motionDuration(CAREER_OPENING_FADE_MS) + CAREER_OPENING_READ_MS,
    );
    return openingDone;
  }
  async function continueOpening() {
    if (destroyed || view.getSnapshot().careerOpening !== "ready") return;
    view.commit({ careerOpening: "leaving" });
    await pause(CAREER_OPENING_FADE_MS);
    if (destroyed) return;
    view.commit({ careerOpening: "starting" });
    finishOpening();
    openingDone = finishOpening = undefined;
  }
  async function start(slot) {
    if (pending || transitioning || destroyed) return;
    const slotButton = setup.querySelector(`[data-career-slot="${slot}"]`);
    pending = true;
    refresh();
    try {
      if (!careerStore.read(slot)) await showOpening();
      if (destroyed) return;
      // Resources may have been evicted while the save-slot menu was open.
      if (!await prepareResources() || destroyed) return;
      await startCareer(slot);
    } catch (error) {
      showError(error.message || "生涯对局准备失败，请重试");
    } finally {
      pending = false;
      refresh();
      if (!destroyed && view.getSnapshot().careerOpening) {
        view.commit({ careerOpening: null });
        if (!setup.hidden && !setup.inert && !view.getSnapshot().leaving) slotButton?.focus({ preventScroll: true });
      }
    }
  }
  function selectCareer(slot) {
    if (pending || transitioning || destroyed) return;
    const career = careerStore.read(slot);
    if (opensCareerIntermission(career)) {
      return navigate("intermission", { slot });
    }
    return start(slot);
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
    onStart: selectCareer,
    onStartIntermission: () => { if (page === "intermission") return start(intermissionSlot); },
    onContinueCareerOpening: continueOpening,
    onDelete: remove,
    onCancelResourceDownload: cancelResourceDownload,
    onKeyDown(event) {
      if (event.key === "Escape" && page !== "home" && !pending) {
        event.preventDefault();
        void navigate(page === "intermission" ? "career" : "home");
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
    prepareTraining,
    showCareer: () => navigate("career", { animate: false, focus: false }),
    showIntermission(slot) {
      if (page === "intermission" && intermissionSlot === slot) refresh();
      else return navigate("intermission", { slot, animate: false, focus: false });
    },
    destroy() {
      destroyed = true;
      window.clearTimeout(openingReadTimer);
      finishOpening?.();
      cancelResourceDownload?.();
      observer.disconnect();
      view.commit({
        onNavigate: undefined,
        onStart: undefined,
        onStartIntermission: undefined,
        careerOpening: null,
        onContinueCareerOpening: undefined,
        onDelete: undefined,
        onKeyDown: undefined,
        onCancelResourceDownload: undefined,
      });
    },
  };
}
