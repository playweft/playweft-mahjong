import { useUiModel } from "./state.jsx";
import { Icon } from "./Icon.jsx";

export function TransientNotice() {
  const [state] = useUiModel("notice");
  return (
    <p
      id="mahjong-transient-notice"
      class={`mahjong-transient-notice${state.shown ? " is-visible" : ""}`}
      role="status"
      aria-live="polite"
      hidden={!state.visible}
    >
      {state.message}
    </p>
  );
}
