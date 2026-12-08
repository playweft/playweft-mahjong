import { useTranslation } from "../../i18n/preact.jsx";
import { useUiModel } from "../shared/state.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";

export function AiResources() {
  const [state] = useUiModel("aiResources");
  const { t } = useTranslation();
  const { complete, partial, checking, busy, downloading, available, onAction } = state;
  const unavailable = !available && !complete;
  const action = t(complete ? "aiResources.clear" : "aiResources.download");
  const label = t(downloading ? "offline.downloading" : complete ? "aiResources.complete"
    : unavailable ? "aiResources.unavailable" : partial ? "aiResources.repair" : "common.download");
  return (
    <li  id="ai-resources" class="settings-general-list-item settings-ai-resources">
      <Button id="mahjong-ai-resource-action-button"
        class={`settings-list-item-button settings-offline-action${downloading ? " is-downloading" : ""}`}
        type="button" disabled={checking || busy || downloading || unavailable}
        aria-label={action} title={action} onClick={onAction}>
        <span class="settings-general-list-label">{t("aiResources.package")}</span>
        <span class="settings-list-trailing settings-offline-action-content">
          <span>{label}</span>
          <Icon name={downloading ? "loader-circle" : complete ? "trash-2" : "download"} />
        </span>
      </Button>
    </li>
  );
}
