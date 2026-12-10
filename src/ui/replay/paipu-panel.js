import { uiStateFor } from "../shared/state.jsx";

export function createMahjongPaipuPanel({
  document,
  window,
  elements,
  getGame,
  getPlayMode,
  listMahjongPaipuSummaries,
  setMahjongPaipuPinned,
  onReplay,
}) {
  const view = uiStateFor(document).replayPanel;
  let openingFrame = 0,
    closingTimer = 0,
    open = false,
    returnFocus = null,
    request = 0;
  async function show() {
    if (getGame() || getPlayMode() !== "solo" || open) return;
    if (openingFrame) window.cancelAnimationFrame(openingFrame);
    if (closingTimer) window.clearTimeout(closingTimer);
    openingFrame = closingTimer = 0;
    returnFocus = document.activeElement;
    open = true;
    view.commit({ visible: true, open: false });
    await renderList();
    openingFrame = window.requestAnimationFrame(() => {
      openingFrame = 0;
      if (open) {
        view.commit({ open: true });
        elements.card?.focus({ preventScroll: true });
      }
    });
  }
  function finishClose(restoreFocus) {
    if (open) return;
    if (closingTimer) window.clearTimeout(closingTimer);
    closingTimer = 0;
    request += 1;
    view.commit({ visible: false, summaries: [], loading: false });
    if (restoreFocus) returnFocus?.focus?.({ preventScroll: true });
    returnFocus = null;
  }
  function hide({ animate = true, restoreFocus = true } = {}) {
    if (!open && !view.getSnapshot().visible) return;
    if (openingFrame) window.cancelAnimationFrame(openingFrame);
    if (closingTimer) window.clearTimeout(closingTimer);
    openingFrame = closingTimer = 0;
    open = false;
    view.commit({ open: false });
    if (
      animate &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches !== true
    )
      closingTimer = window.setTimeout(() => finishClose(restoreFocus), 240);
    else finishClose(restoreFocus);
  }
  async function renderList({ keepEntries = false } = {}) {
    const current = ++request;
    view.commit({ ...(keepEntries ? {} : { summaries: [] }), loading: true, error: "" });
    try {
      const summaries = await listMahjongPaipuSummaries();
      if (current === request) view.commit({ summaries, loading: false });
    } catch (error) {
      console.error("Unable to read Mahjong paipu list", error);
      if (current === request)
        view.commit({ error: "牌谱暂时无法读取", loading: false });
    }
  }
  view.commit({
    onReplay: (id) => void onReplay(id),
    async onPin(summary) {
      view.commit({ busyId: summary.id });
      try {
        await setMahjongPaipuPinned(summary.id, !summary.pinned);
        await renderList();
      } catch (error) {
        console.error("Unable to update Mahjong paipu favorite", error);
      } finally {
        view.commit({ busyId: null });
      }
    },
  });
  return { show, hide, renderList, isOpen: () => open };
}
