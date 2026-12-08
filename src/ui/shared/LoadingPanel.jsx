import { useUiModel } from "./state.jsx";
import { Icon } from "./Icon.jsx";

export function LoadingPanel() {
  const [state] = useUiModel("loading");
  return (
    <section
      id="loading-panel"
      class={`loading-panel${state.active ? " is-active" : ""}${state.error ? " is-error" : ""}${state.waiting ? " is-room-waiting" : ""}`}
      role="status"
      aria-label="正在洗牌并码好牌山"
      hidden={!state.visible}
    >
      <div class="loading-card" aria-hidden="true">
        <span class="loading-spinner"></span>
      </div>
      <p id="loading-message" hidden={!state.messageVisible}>{state.message}</p>
    </section>
  );
}
