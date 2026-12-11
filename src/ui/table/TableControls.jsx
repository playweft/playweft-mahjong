import { useUiModel } from "../shared/state.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";

export function TableControls() {
  const [state] = useUiModel("navigation");
  const [{ careerOpening }] = useUiModel("lobby");
  const connection = state.connection ?? {};
  return (
    <nav
      class="table-controls"
      hidden={Boolean(careerOpening)}
      aria-label="牌桌导航"
      id="table-controls"
    >
      <span id="connection-status" class={`table-connection-status${connection.level ? ` is-${connection.level}` : ""}`} hidden={!connection.visible} aria-label={connection.label || undefined}>
        <span id="connection-latency" class="table-connection-latency">{connection.latencyText}</span>
        <Icon
          name="signal-high"
          class="table-connection-icon"
          data-connection-level="strong"
          hidden={connection.level !== "strong"}
        />
        <Icon
          name="signal-medium"
          class="table-connection-icon"
          hidden={connection.level !== "medium"}
          data-connection-level="medium"
        />
        <Icon
          name="signal-low"
          class="table-connection-icon"
          hidden={connection.level !== "weak"}
          data-connection-level="weak"
        />
      </span>
      <Button
        id="settings-button"
        class="table-control table-control-settings"
        type="button"
        aria-label="打开设置"
        aria-haspopup="dialog"
        aria-expanded={String(state.settingsOpen)}
        onClick={state.onSettings}
      >
        <Icon name="cog" />
      </Button>
    </nav>
  );
}
