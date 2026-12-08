import { Button, FocusSurface } from "../shared/FocusSurface.jsx";
import { ViewComponent } from "../shared/component.js";
import { CareerSlots } from "./CareerSlots.jsx";
import { Icon } from "../shared/Icon.jsx";
import { CareerResourceDownload } from "./CareerResourceDownload.jsx";
import { createPortal } from "preact/compat";

export class Lobby extends ViewComponent {
  state = {
    page: "home",
    fading: false,
    transitioning: false,
    pending: false,
    careers: [],
    room: false,
    roomAvailable: false,
    roomBusy: false,
  };
  render() {
    const { t } = this.context;
    const {
      page,
      fading,
      transitioning,
      pending,
      careers,
      room,
      roomAvailable,
      roomBusy,
      onNavigate,
      onStart,
      onDelete,
      onCreateRoom,
      onKeyDown,
      resourceDownload,
      onCancelResourceDownload,
    } = this.state;
    return (
      <section
        ref={this.bind}
        id="setup-panel"
        class="setup-panel"
        data-lobby-view={page}
        onKeyDown={onKeyDown}
        aria-label={t("lobby.label")}
      >
        <div class="setup-scene">
          <div id="setup-menu" class="setup-menu">
            <div
              class={`setup-menu-paper${fading ? " is-menu-fading" : ""}`}
              inert={transitioning}
            >
              <div
                class="setup-lobby-page"
                data-lobby-page="home"
                hidden={page !== "home"}
              >
                <div class="setup-match-options" aria-label={t("lobby.chooseMode")}>
                  <Button
                    class="setup-route-sign setup-route-east"
                    type="button"
                    data-lobby-target="career"
                    onClick={() => onNavigate?.("career")}
                    hidden={room}
                    disabled={pending}
                    aria-busy={pending}
                  >
                    <span class="setup-route-name setup-career-name">
                      {t("lobby.career")}
                    </span>
                  </Button>
                  <Button
                    class="setup-route-sign"
                    type="button"
                    data-lobby-target="training"
                    onClick={() => onNavigate?.("training")}
                  >
                    <span class="setup-route-name">{t("lobby.training")}</span>
                  </Button>
                  <Button
                    id="create-room-button"
                    class="setup-route-sign setup-room-entry"
                    type="button"
                    hidden={!roomAvailable}
                    disabled={roomBusy}
                    aria-busy={String(roomBusy)}
                    onClick={onCreateRoom}
                  >
                    <span class="setup-route-name" data-room-entry-label="">
                      {roomBusy ? t("lobby.creating") : t("lobby.friends")}
                    </span>
                  </Button>
                </div>
              </div>
              <div
                class="setup-lobby-page"
                data-lobby-page="training"
                hidden={page !== "training"}
              >
                <header class="setup-submenu-header">
                  <Button
                    type="button"
                    data-lobby-target="home"
                    onClick={() => onNavigate?.("home")}
                    aria-label={t("common.backHome")}
                  >
                    <Icon name="chevron-left" />
                    {t("common.back")}
                  </Button>
                  <h2>{t("lobby.training")}</h2>
                </header>
                <div class="setup-match-options" aria-label={t("lobby.chooseLength")}>
                  <Button
                    class="setup-route-sign setup-route-east"
                    type="button"
                    data-match-type="east"
                    aria-label={t("lobby.eastDescription")}
                  >
                    <span class="setup-route-name">{t("lobby.east")}</span>
                    <Icon name="chevron-right" />
                  </Button>
                  <Button
                    class="setup-route-sign setup-route-south"
                    type="button"
                    data-match-type="hanchan"
                    aria-label={t("lobby.southDescription")}
                  >
                    <span class="setup-route-name">{t("lobby.south")}</span>
                    <Icon name="chevron-right" />
                  </Button>
                </div>
              </div>
              <div
                class="setup-lobby-page setup-career-page"
                data-lobby-page="career"
                hidden={page !== "career"}
              >
                <header class="setup-submenu-header">
                  <Button
                    type="button"
                    data-lobby-target="home"
                    onClick={() => onNavigate?.("home")}
                    aria-label={t("common.backHome")}
                  >
                    <Icon name="chevron-left" />
                    {t("common.back")}
                  </Button>
                  <h2>{t("lobby.career")}</h2>
                </header>
                <div
                  id="career-slots"
                  class="career-slots"
                  aria-label={t("lobby.slots")}
                >
                  <CareerSlots
                    careers={careers}
                    pending={pending}
                    onStart={onStart}
                    onDelete={onDelete}
                  />
                </div>
                <details class="career-guide">
                  <FocusSurface as="summary">{t("lobby.guide")}</FocusSurface>
                  <p class="career-rules">
                    {t("lobby.placementRules")}
                    <br />
                    {t("lobby.leagueRules")}
                    <br />
                    E1 → D3 → D2 → D1 → C3 → C2 → C1 → B2 → B1 → A2 → A1
                  </p>
                  <p class="career-evaluation-note">
                    {t("lobby.evaluationNote")}
                  </p>
                </details>
              </div>
              <div class="setup-menu-divider" aria-hidden="true">
                <span></span>
              </div>
              <div class="setup-secondary-actions">
                <Button
                  class="setup-secondary-entry setup-paipu-entry"
                  type="button"
                  aria-label={t("lobby.replays")}
                >
                  <Icon name="book-open" />
                  <span>{t("lobby.replays")}</span>
                </Button>
              </div>
              <details class="rule-options" hidden={page !== "training"}>
                <FocusSurface as="summary">
                  {t("lobby.advanced")}
                  <Icon name="chevron-right" />
                </FocusSurface>
                <div class="rule-options-list">
                  <FocusSurface as="label" within>
                    <input
                      type="checkbox"
                      data-rule="multipleRon"
                      defaultChecked
                    />{" "}
                    {t("lobby.rules.multipleRon")}
                  </FocusSurface>
                  <FocusSurface as="label" within>
                    <input type="checkbox" data-rule="tripleRonAbort" />{" "}
                    {t("lobby.rules.tripleRon")}
                  </FocusSurface>
                  <FocusSurface as="label" within>
                    <input
                      type="checkbox"
                      data-rule="abortiveDraws"
                      defaultChecked
                    />{" "}
                    {t("lobby.rules.abortive")}
                  </FocusSurface>
                  <FocusSurface as="label" within>
                    <input
                      type="checkbox"
                      data-rule="nagashiMangan"
                      defaultChecked
                    />{" "}
                    {t("lobby.rules.nagashi")}
                  </FocusSurface>
                  <FocusSurface as="label" within>
                    <input type="checkbox" data-rule="pao" defaultChecked />{" "}
                    {t("lobby.rules.pao")}
                  </FocusSurface>
                  <FocusSurface as="label" within>
                    <input
                      type="checkbox"
                      data-rule="bankruptcy"
                      defaultChecked
                    />{" "}
                    {t("lobby.rules.bankruptcy")}
                  </FocusSurface>
                  <FocusSurface as="label" within>
                    <input
                      type="checkbox"
                      data-rule="extensions"
                      defaultChecked
                    />{" "}
                    {t("lobby.rules.extensions")}
                  </FocusSurface>
                  <FocusSurface as="label" within>
                    <input
                      type="checkbox"
                      data-rule="agariYame"
                      defaultChecked
                    />{" "}
                    {t("lobby.rules.agariYame")}
                  </FocusSurface>
                </div>
              </details>
            </div>
          </div>
          <h1 class="setup-title" aria-label="麻将">
            <img
              src={
                new URL("../../assets/lobby-title.svg", import.meta.url).href
              }
              alt=""
              aria-hidden="true"
            />
          </h1>
        </div>
        {resourceDownload && createPortal(
          <CareerResourceDownload
            progress={resourceDownload}
            onCancel={onCancelResourceDownload}
          />,
          this.element.ownerDocument.querySelector("#ai-resource-download-host"),
        )}
      </section>
    );
  }
}
