import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useTranslation } from "../../i18n/preact.jsx";
import { LobbyDialog } from "../lobby/LobbyDialog.jsx";
import { Button, FocusSurface } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";
import { useUiModel } from "../shared/state.jsx";
import { AppearanceCards, AppearanceList, ThemePacks } from "./theme/ThemeControls.jsx";

function ThemePicker({ packs, remote, onImport, onPackAction }) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const upload = useRef(null);
  useLayoutEffect(() => upload.current.focus({ preventScroll: true }), []);
  return (
    <section class="settings-theme-panel">
      <FocusSurface
        as="label"
        within
        class={`settings-theme-upload${dragging ? " is-drag-over" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          onImport(event.dataTransfer.files?.[0]);
        }}
      >
        <span>{t("settings.theme.import")}</span>
        <input
          ref={upload}
          id="settings-theme-upload"
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          onChange={(event) => {
            const input = event.currentTarget;
            onImport(input.files?.[0]);
            input.value = "";
          }}
        />
      </FocusSurface>
      <ul
        id="settings-theme-list"
        class="settings-list-card settings-theme-list"
        aria-label={t("settings.theme.list")}
      >
        <ThemePacks packs={packs} remote={remote} onPackAction={onPackAction} />
      </ul>
    </section>
  );
}

function ThemeOptions({ packs, cards, music, copyright, onAppearanceChange, onChoose }) {
  const [{ values, onValue }] = useUiModel("settings");
  const { t } = useTranslation();
  const change = useRef(null);
  const active = packs.find((pack) => pack.active);
  const name = active?.isDefault ? t("settings.theme.default") : active?.name;
  useLayoutEffect(() => {
    if (change.current.closest("dialog").open) change.current.focus({ preventScroll: true });
  }, []);
  return (
    <section class="settings-appearance-panel">
      <section class="settings-appearance-card">
        <h2 class="settings-appearance-card-title">{t("settings.theme.current")}</h2>
        <div class="settings-list-card current-theme">
          <span class="settings-theme-title" title={name}>{name}</span>
          <Button ref={change} type="button" class="change-theme" onClick={onChoose}>
            {t("settings.theme.change")}
          </Button>
        </div>
      </section>
      <section class="settings-appearance-card">
        <h2 class="settings-appearance-card-title">{t("settings.avatar.title")}</h2>
        <ul class="settings-list-card settings-appearance-list">
          <li>
            <FocusSurface as="label" within class="settings-appearance-list-item">
              <span>{t("settings.avatar.source")}</span>
              <span class="settings-appearance-select">
                <select
                  id="avatar-source-preference-setting"
                  value={values.avatar}
                  onChange={(event) => onValue?.("avatar", event.currentTarget.value)}
                >
                  <option value="auto">{t("settings.avatar.auto")}</option>
                  <option value="theme">{t("settings.avatar.theme")}</option>
                </select>
                <Icon name="chevrons-up-down" />
              </span>
            </FocusSurface>
          </li>
        </ul>
      </section>
      <AppearanceCards cards={cards} onChange={onAppearanceChange} />
      {music.length > 0 && (
        <section class="settings-sound-card">
          <h2 class="settings-sound-card-title">{t("settings.audio.music")}</h2>
          <AppearanceList rows={music} onChange={onAppearanceChange} />
          {copyright && <p class="settings-bgm-copyright">{copyright}</p>}
        </section>
      )}
    </section>
  );
}

export function CustomizeDialog() {
  const [state, view] = useUiModel("customize");
  const { t } = useTranslation();
  return (
    <LobbyDialog
      id="customize-dialog"
      title={t(state.choosing ? "settings.theme.choose" : "lobby.customize")}
      onBack={state.choosing ? () => view.commit({ choosing: false }) : undefined}
    >
      <div class="customize-dialog-body" key={state.choosing ? "picker" : "options"}>
        {state.choosing
          ? <ThemePicker {...state} />
          : <ThemeOptions {...state} onChoose={() => view.commit({ choosing: true })} />}
      </div>
    </LobbyDialog>
  );
}
