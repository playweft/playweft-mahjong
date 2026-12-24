import { useRef } from "preact/hooks";
import { useTranslation } from "../../i18n/preact.jsx";
import { useUiModel } from "../shared/state.jsx";
import { Button, FocusSurface } from "../shared/FocusSurface.jsx";
import { CareerSlots } from "./CareerSlots.jsx";
import { CareerOpening } from "./CareerOpening.jsx";
import { CareerIntermission } from "./CareerIntermission.jsx";
import { CareerGuide } from "./CareerGuide.jsx";
import { Icon } from "../shared/Icon.jsx";
import { CareerResourceDownload } from "./CareerResourceDownload.jsx";
import { createPortal } from "preact/compat";

export function Lobby() {
  const [state] = useUiModel("lobby");
  const { t } = useTranslation();
  const root = useRef(null);
  const {
    page,
    fading,
    transitioning,
    pending,
    careerOpening,
    careers,
    intermissionSlot,
    room,
    roomAvailable,
    roomBusy,
    onNavigate,
    onStart,
    onStartIntermission,
    onDelete,
    onCreateRoom,
    onKeyDown,
    resourceDownload,
    onCancelResourceDownload,
  } = state;
  return (
    <section
      ref={root}
      id="setup-panel"
      class={`setup-panel${state.leaving ? " is-leaving" : ""}${state.preparedForResultExit ? " is-prepared-for-result-exit" : ""}${careerOpening ? " is-career-opening" : ""}`}
      hidden={state.visible === false}
      inert={Boolean(state.inert)}
      data-room={String(Boolean(room))}
      data-lobby-view={page}
      onKeyDown={onKeyDown}
      aria-label={t("lobby.label")}
    >
      <div
        class={`setup-scene${fading ? " is-menu-fading" : ""}`}
        inert={transitioning || Boolean(careerOpening)}
      >
        <div id="setup-menu" class="setup-menu">
          <div class="setup-menu-paper">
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
                  disabled={Boolean(state.matchTypeBusy || (state.savedMatchType && state.savedMatchType !== "east"))}
                  aria-label={t("lobby.eastDescription")}
                >
                  <span class="setup-route-name">{t("lobby.east")}</span>
                  <Icon name="chevron-right" />
                </Button>
                <Button
                  class="setup-route-sign setup-route-south"
                  type="button"
                  data-match-type="hanchan"
                  disabled={Boolean(state.matchTypeBusy || (state.savedMatchType && state.savedMatchType !== "hanchan"))}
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
                <div class="setup-submenu-title">
                  <h2>{t("lobby.career")}</h2>
                  {page === "career" && <CareerGuide />}
                </div>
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
            </div>
            {page === "intermission" && careers[intermissionSlot - 1] && (
              <CareerIntermission
                key={intermissionSlot}
                career={careers[intermissionSlot - 1]}
                pending={pending}
                onBack={() => onNavigate?.("career")}
                onStart={onStartIntermission}
              />
            )}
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
        <div class="setup-secondary-actions" hidden={room || (page !== "home" && page !== "training")}>
          <Button
            class="setup-secondary-entry setup-paipu-entry"
            type="button"
            aria-haspopup="dialog"
            aria-controls="paipu-panel"
            onClick={() => state.onOpenDialog?.("paipu-panel")}
          >
            <Icon name="book-open" />
            <span>{t("lobby.replays")}</span>
          </Button>
          <Button
            class="setup-secondary-entry setup-customize-entry"
            type="button"
            aria-haspopup="dialog"
            aria-controls="customize-dialog"
            onClick={() => state.onOpenDialog?.("customize-dialog")}
          >
            <Icon name="gem" />
            <span>{t("lobby.customize")}</span>
          </Button>
        </div>
      </div>
      {careerOpening && careerOpening !== "starting" && (
        <CareerOpening phase={careerOpening} onContinue={state.onContinueCareerOpening} />
      )}
      {resourceDownload && createPortal(
        <CareerResourceDownload
          progress={resourceDownload}
          onCancel={onCancelResourceDownload}
        />,
        root.current.ownerDocument.querySelector("#ai-resource-download-host"),
      )}
    </section>
  );
}
