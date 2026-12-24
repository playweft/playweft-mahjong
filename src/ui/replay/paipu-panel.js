import { uiStateFor } from "../shared/state.jsx";

export function createMahjongPaipuPanel({
  document,
  listMahjongPaipuSummaries,
  setMahjongPaipuPinned,
  onReplay,
}) {
  const { lobby, replayPanel: view } = uiStateFor(document);
  const isOpen = () => lobby.getSnapshot().dialog === "paipu-panel";
  let request = 0;
  async function renderList({ keepEntries = false } = {}) {
    if (!isOpen()) return;
    const current = ++request;
    view.commit({ ...(keepEntries ? {} : { summaries: [] }), loading: true, error: "" });
    try {
      const summaries = await listMahjongPaipuSummaries();
      if (isOpen() && current === request) view.commit({ summaries, loading: false });
    } catch (error) {
      console.error("Unable to read Mahjong paipu list", error);
      if (isOpen() && current === request)
        view.commit({ error: "replay.readError", loading: false });
    }
  }
  view.commit({
    onReplay: (id) => void onReplay(id),
    async onPin(summary) {
      view.commit({ busyId: summary.id });
      try {
        await setMahjongPaipuPinned(summary.id, !summary.pinned);
        await renderList({ keepEntries: true });
      } catch (error) {
        console.error("Unable to update Mahjong paipu favorite", error);
      } finally {
        view.commit({ busyId: null });
      }
    },
  });
  return { renderList, isOpen };
}
