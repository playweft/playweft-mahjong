import { uiStateFor } from "../ui/shared/state.jsx";
import { t } from "../i18n/index.js";

export function createAiResourceController({ element, resources, confirm, showError, available }) {
  const view = uiStateFor(element.ownerDocument).aiResources;
  let complete = false, partial = false, checking = true, busy = false, downloading = false;
  let generation = 0, destroyed = false;
  function render() {
    if (!destroyed) view.commit({ complete, partial, checking, busy, downloading, available });
  }
  async function refresh() {
    if (destroyed || busy || downloading) return;
    const current = ++generation;
    checking = true;
    render();
    try {
      const state = await resources.status();
      if (destroyed || current !== generation) return;
      complete = state.missing.length === 0;
      partial = !complete && state.missing.length < state.manifest.resources.length;
    } catch {
      // A failed metadata request is not a successful cache check. The shared
      // preparation reports actionable errors if the user retries the download.
      if (destroyed || current !== generation) return;
      complete = partial = false;
    } finally {
      if (!destroyed && current === generation) { checking = false; render(); }
    }
  }
  async function handleAction() {
    if (destroyed || busy || downloading || checking || (!available && !complete)) return;
    const restoreFocus = element.contains(element.ownerDocument.activeElement);
    ++generation;
    busy = true;
    render();
    try {
      if (complete) {
        if (await confirm(t("aiResources.confirmClear")) && !destroyed) await resources.clear();
      } else await resources.prepare();
    } catch (error) {
      if (!destroyed) showError(error.message || t("aiResources.failed"));
    } finally {
      busy = false;
      await refresh();
      if (restoreFocus && !destroyed) element.querySelector("button")?.focus({ preventScroll: true });
    }
  }
  view.commit({ onAction: () => void handleAction() });
  render();
  return {
    refresh,
    handleAction,
    setProgress(progress) {
      const active = Boolean(progress);
      if (destroyed || active === downloading) return;
      downloading = active;
      ++generation;
      checking = false;
      render();
      if (!active && !busy) void refresh();
    },
    destroy() {
      destroyed = true;
      ++generation;
      view.commit({ onAction: undefined });
    },
  };
}
