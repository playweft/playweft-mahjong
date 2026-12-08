import { Button, FocusSurface } from "../shared/FocusSurface.jsx";
import { ViewComponent } from "../shared/component.js";
import { Icon } from "../shared/Icon.jsx";
import { AiResources } from "./AiResources.jsx";

export class OfflineResources extends ViewComponent {
  state = { status: "idle", checking: true, animate: false, feedback: "" };
  render() {
    const { t } = this.context;
    const { status, checking, animate, feedback } = this.state;
    const { policy, onPolicy, onAction } = this.props;
    const downloading = status === "downloading",
      complete = status === "complete";
    const icon = downloading
      ? "loader-circle"
      : complete
        ? "trash-2"
        : "download";
    const label = downloading ? t("offline.downloading") : complete ? t("common.delete") : t("common.download");
    const action = downloading
      ? t("offline.cancel")
      : complete
        ? t("offline.delete")
        : t("offline.download");
    return (
      <div ref={this.bind} id="offline-resources">
        <h2 class="settings-general-heading">{t("offline.title")}</h2>
        <ul
          class="settings-list-card settings-general-list settings-offline-list"
          aria-label={t("offline.label")}
        >
          <li class="settings-general-list-item">
            <Button
              id="mahjong-offline-action-button"
              class={`settings-list-item-button settings-offline-action${downloading ? " is-downloading" : ""}`}
              type="button"
              disabled={checking}
              aria-label={action}
              title={action}
              onClick={onAction}
            >
              <span class="settings-general-list-label">{t("offline.package")}</span>
              <span class="settings-list-trailing settings-offline-action-content">
                <span>{label}</span>
                <Icon name={icon} />
              </span>
            </Button>
          </li>
          <li
            id="mahjong-offline-policy-row"
            class={`settings-general-list-item settings-offline-policy${animate ? " is-animated" : ""}${complete ? " is-expanded" : ""}`}
            inert={!complete}
            aria-hidden={String(!complete)}
          >
            <div class="settings-offline-policy-content">
              <hr />
              <FocusSurface as="label" within
                class="settings-list-item-button"
                htmlFor="mahjong-offline-policy-setting"
              >
                <span class="settings-general-list-label">{t("offline.policy")}</span>
                <span class="settings-list-trailing settings-general-select">
                  <select
                    id="mahjong-offline-policy-setting"
                    aria-label={t("offline.policy")}
                    disabled={!complete}
                    value={policy}
                    onChange={onPolicy}
                  >
                    <option value="network-first">{t("offline.networkFirst")}</option>
                    <option value="local-first">{t("offline.localFirst")}</option>
                  </select>
                  <Icon
                    class="settings-general-select-icon"
                    name="chevrons-up-down"
                  />
                </span>
              </FocusSurface>
            </div>
          </li>
          <AiResources />
        </ul>
        <p
          id="mahjong-offline-feedback"
          class="settings-offline-feedback"
          role="status"
          aria-live="polite"
        >
          {typeof feedback === "string" ? feedback : t(feedback.key, feedback.values)}
        </p>
      </div>
    );
  }
}
