import { Button, FocusSurface } from "../shared/FocusSurface.jsx";
import { OfflineResources } from "./OfflineResources.jsx";
import { ViewComponent } from "../shared/component.js";
import { Icon } from "../shared/Icon.jsx";
import { GeneralAppearance } from "./GeneralAppearance.jsx";

export class SettingsDialog extends ViewComponent {
  state = {
    visible: false,
    open: false,
    tab: "operation",
    copyright: "",
    soloActive: false,
    roomActive: false,
    roomIsOwner: false,
    endLabel: "结束本局",
    values: {
      gameHints: true,
      autoWin: false,
      tsumogiri: false,
      pass: false,
      master: 100,
      music: 32,
      voice: 100,
      discard: 100,
      avatar: "auto",
      offline: "network-first",
    },
  };
  render() {
    const { t } = this.context;
    const {
      visible,
      open,
      tab,
      soloActive,
      roomActive,
      roomIsOwner,
      endLabel,
      values,
      onClose,
      onTab,
      onTabKeyDown,
      onValue,
      onEndMatch,
      onOfflineAction,
    } = this.state;
    const volumeLabel = (value) => (Number(value) === 0 ? t("settings.audio.muted") : `${value}%`);
    return (
      <section
        ref={this.bind}
        id="settings-dialog"
        class={`settings-dialog${open ? " is-open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        hidden={!visible}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose?.();
        }}
      >
        <div class="settings-dialog-card" tabIndex="-1">
          <header class="settings-dialog-header">
            <Button
              id="settings-close-button"
              class="settings-dialog-close"
              type="button"
              aria-label={t("settings.close")}
              onClick={onClose}
            >
              <Icon name="x" />
            </Button>
            <div class="settings-tabs" role="tablist" aria-label={t("settings.content")}>
              <Button
                id="settings-operation-tab"
                type="button"
                role="tab"
                aria-selected={String(tab === "operation")}
                aria-controls="settings-operation-panel"
                data-settings-tab="operation"
                tabIndex={tab === "operation" ? 0 : -1}
                onClick={() => onTab?.("operation")}
                onKeyDown={onTabKeyDown}
              >
                {t("settings.tabs.operation")}
              </Button>
              <Button
                id="settings-offline-tab"
                type="button"
                role="tab"
                aria-selected={String(tab === "offline")}
                aria-controls="settings-offline-panel"
                data-settings-tab="offline"
                tabIndex={tab === "offline" ? 0 : -1}
                onClick={() => onTab?.("offline")}
                onKeyDown={onTabKeyDown}
              >
                {t("settings.tabs.general")}
              </Button>
              <Button
                id="settings-theme-tab"
                type="button"
                role="tab"
                aria-selected={String(tab === "theme")}
                aria-controls="settings-theme-panel"
                data-settings-tab="theme"
                tabIndex={tab === "theme" ? 0 : -1}
                onClick={() => onTab?.("theme")}
                onKeyDown={onTabKeyDown}
              >
                {t("settings.tabs.theme")}
              </Button>
              <Button
                id="settings-appearance-tab"
                type="button"
                role="tab"
                aria-selected={String(tab === "appearance")}
                aria-controls="settings-appearance-panel"
                data-settings-tab="appearance"
                tabIndex={tab === "appearance" ? 0 : -1}
                onClick={() => onTab?.("appearance")}
                onKeyDown={onTabKeyDown}
              >
                {t("settings.tabs.appearance")}
              </Button>
              <Button
                id="settings-sound-tab"
                type="button"
                role="tab"
                aria-selected={String(tab === "sound")}
                aria-controls="settings-sound-panel"
                data-settings-tab="sound"
                tabIndex={tab === "sound" ? 0 : -1}
                onClick={() => onTab?.("sound")}
                onKeyDown={onTabKeyDown}
              >
                {t("settings.tabs.sound")}
              </Button>
              <Button
                id="settings-help-tab"
                type="button"
                role="tab"
                aria-selected={String(tab === "help")}
                aria-controls="settings-help-panel"
                data-settings-tab="help"
                tabIndex={tab === "help" ? 0 : -1}
                onClick={() => onTab?.("help")}
                onKeyDown={onTabKeyDown}
              >
                {t("settings.tabs.help")}
              </Button>
            </div>
          </header>
          <div class="settings-dialog-body">
            <div
              id="settings-operation-panel"
              class="settings-tab-panel settings-operation-panel"
              role="tabpanel"
              aria-labelledby="settings-operation-tab"
              data-settings-panel="operation"
              hidden={tab !== "operation"}
            >
              <FocusSurface as="label" within class="settings-option" htmlFor="game-hints-setting">
                <input
                  id="game-hints-setting"
                  type="checkbox"
                  checked={values.gameHints}
                  onChange={(event) =>
                    onValue?.("gameHints", event.currentTarget.checked)
                  }
                />
                <span>{t("settings.hints")}</span>
              </FocusSurface>
              <FocusSurface as="label" within
                class="settings-option"
                htmlFor="auto-win-after-riichi-setting"
              >
                <input
                  id="auto-win-after-riichi-setting"
                  type="checkbox"
                  checked={values.autoWin}
                  onChange={(event) =>
                    onValue?.("autoWin", event.currentTarget.checked)
                  }
                />
                <span>{t("settings.autoWin")}</span>
              </FocusSurface>
              <FocusSurface as="label" within
                class="settings-option"
                htmlFor="double-click-tsumogiri-setting"
              >
                <input
                  id="double-click-tsumogiri-setting"
                  type="checkbox"
                  checked={values.tsumogiri}
                  onChange={(event) =>
                    onValue?.("tsumogiri", event.currentTarget.checked)
                  }
                />
                <span>{t("settings.tsumogiri")}</span>
              </FocusSurface>
              <FocusSurface as="label" within
                class="settings-option"
                htmlFor="double-click-pass-setting"
              >
                <input
                  id="double-click-pass-setting"
                  type="checkbox"
                  checked={values.pass}
                  onChange={(event) =>
                    onValue?.("pass", event.currentTarget.checked)
                  }
                />
                <span>{t("settings.pass")}</span>
              </FocusSurface>
            </div>
            <div
              id="settings-sound-panel"
              class="settings-tab-panel settings-sound-panel"
              role="tabpanel"
              aria-labelledby="settings-sound-tab"
              data-settings-panel="sound"
              hidden={tab !== "sound"}
            >
              <section class="settings-sound-card">
                <h2 class="settings-sound-card-title">{t("settings.audio.volume")}</h2>
                <ul
                  class="settings-list-card settings-sound-list"
                  aria-label={t("settings.audio.label")}
                >
                  <FocusSurface as="li" within>
                    <label htmlFor="master-volume-setting">{t("settings.audio.master")}</label>
                    <span class="settings-sound-control">
                      <input
                        id="master-volume-setting"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={values.master}
                        aria-valuetext={volumeLabel(values.master)}
                        onInput={(event) =>
                          onValue?.("master", event.currentTarget.value)
                        }
                      />
                      <output
                        id="master-volume-value"
                        htmlFor="master-volume-setting"
                      >
                        {volumeLabel(values.master)}
                      </output>
                    </span>
                  </FocusSurface>
                  <FocusSurface as="li" within>
                    <label htmlFor="music-volume-setting">{t("settings.audio.music")}</label>
                    <span class="settings-sound-control">
                      <input
                        id="music-volume-setting"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={values.music}
                        aria-valuetext={volumeLabel(values.music)}
                        onInput={(event) =>
                          onValue?.("music", event.currentTarget.value)
                        }
                      />
                      <output
                        id="music-volume-value"
                        htmlFor="music-volume-setting"
                      >
                        {volumeLabel(values.music)}
                      </output>
                    </span>
                  </FocusSurface>
                  <FocusSurface as="li" within>
                    <label htmlFor="voice-volume-setting">{t("settings.audio.voice")}</label>
                    <span class="settings-sound-control">
                      <input
                        id="voice-volume-setting"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={values.voice}
                        aria-valuetext={volumeLabel(values.voice)}
                        onInput={(event) =>
                          onValue?.("voice", event.currentTarget.value)
                        }
                      />
                      <output
                        id="voice-volume-value"
                        htmlFor="voice-volume-setting"
                      >
                        {volumeLabel(values.voice)}
                      </output>
                    </span>
                  </FocusSurface>
                  <FocusSurface as="li" within>
                    <label htmlFor="discard-volume-setting">{t("settings.audio.effects")}</label>
                    <span class="settings-sound-control">
                      <input
                        id="discard-volume-setting"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={values.discard}
                        aria-valuetext={volumeLabel(values.discard)}
                        onInput={(event) =>
                          onValue?.("discard", event.currentTarget.value)
                        }
                      />
                      <output
                        id="discard-volume-value"
                        htmlFor="discard-volume-setting"
                      >
                        {volumeLabel(values.discard)}
                      </output>
                    </span>
                  </FocusSurface>
                </ul>
              </section>
              <section class="settings-sound-card">
                <h2 class="settings-sound-card-title">{t("settings.audio.music")}</h2>
                <div
                  id="settings-sound-controls"
                  class="settings-sound-controls"
                  hidden
                ></div>
                <p
                  id="default-bgm-copyright"
                  class="settings-bgm-copyright"
                  hidden={!this.state.copyright}
                >
                  {this.state.copyright}
                </p>
              </section>
            </div>
            <div
              id="settings-offline-panel"
              class="settings-tab-panel settings-operation-panel"
              role="tabpanel"
              aria-labelledby="settings-offline-tab"
              data-settings-panel="offline"
              hidden={tab !== "offline"}
            >
              <GeneralAppearance onLanguage={(language) => onValue?.("language", language)} />
              <OfflineResources
                policy={values.offline}
                onPolicy={(event) =>
                  onValue?.("offline", event.currentTarget.value)
                }
                onAction={onOfflineAction}
              />
            </div>
            <div
              id="settings-theme-panel"
              class="settings-tab-panel settings-theme-panel"
              role="tabpanel"
              aria-labelledby="settings-theme-tab"
              data-settings-panel="theme"
              hidden={tab !== "theme"}
            >
              <FocusSurface as="label" within
                class="settings-theme-upload"
                htmlFor="settings-theme-upload"
              >
                <span>{t("settings.theme.import")}</span>
                <input
                  id="settings-theme-upload"
                  type="file"
                  accept=".zip,application/zip,application/x-zip-compressed"
                />
              </FocusSurface>
              <ul
                id="settings-theme-list"
                class="settings-list-card settings-theme-list"
                aria-label={t("settings.theme.list")}
              ></ul>
            </div>
            <div
              id="settings-appearance-panel"
              class="settings-tab-panel settings-appearance-panel"
              role="tabpanel"
              aria-labelledby="settings-appearance-tab"
              data-settings-panel="appearance"
              hidden={tab !== "appearance"}
            >
              <section class="settings-appearance-card">
                <h2 class="settings-appearance-card-title">{t("settings.avatar.title")}</h2>
                <ul class="settings-list-card settings-appearance-list">
                  <FocusSurface as="li" within>
                    <label
                      class="settings-appearance-list-item"
                      htmlFor="avatar-source-preference-setting"
                    >
                      <span>{t("settings.avatar.source")}</span>
                      <span class="settings-appearance-select">
                        <select
                          id="avatar-source-preference-setting"
                          value={values.avatar}
                          onChange={(event) =>
                            onValue?.("avatar", event.currentTarget.value)
                          }
                        >
                          <option value="auto">{t("settings.avatar.auto")}</option>
                          <option value="theme">{t("settings.tabs.theme")}</option>
                        </select>
                        <Icon name="chevrons-up-down" />
                      </span>
                    </label>
                  </FocusSurface>
                </ul>
              </section>
              <div
                id="settings-appearance-controls"
                class="settings-appearance-controls"
                hidden
              ></div>
            </div>
            <div
              id="settings-help-panel"
              class="settings-tab-panel settings-help-panel"
              role="tabpanel"
              aria-labelledby="settings-help-tab"
              data-settings-panel="help"
              hidden={tab !== "help"}
            >
              <div
                id="settings-help-frame-slot"
                class="settings-help-iframe-placeholder"
              ></div>
              <template
                id="settings-help-frame-template"
                dangerouslySetInnerHTML={{
                  __html:
                    `<iframe id="settings-help-frame" title="${t('settings.helpTitle')}" src="./help.html"></iframe>`,
                }}
              />
            </div>
          </div>
          <footer class="settings-dialog-footer">
            <Button
              id="settings-end-match-button"
              class="settings-dialog-end-match"
              type="button"
              hidden={!soloActive && !(roomActive && roomIsOwner)}
              onClick={onEndMatch}
            >
              {roomActive ? t("common.lobby") : t({ "结束本局": "settings.endMatch", "暂时离开": "settings.leave", "保存并返回": "settings.saveLeave" }[endLabel], { defaultValue: endLabel })}
            </Button>
            <Button
              id="settings-return-button"
              class="settings-dialog-return"
              type="button"
              onClick={onClose}
            >
              {soloActive || roomActive ? t("common.resume") : t("common.lobby")}
            </Button>
          </footer>
        </div>
      </section>
    );
  }
}
