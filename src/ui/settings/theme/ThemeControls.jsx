import { Button, FocusSurface } from "../../shared/FocusSurface.jsx";
import { render } from "preact";
import { Icon } from "../../shared/Icon.jsx";
import { I18nProvider, useTranslation } from "../../../i18n/preact.jsx";

function PackAction({ label, action, id = "", url, icon }) {
  return (
    <Button
      type="button"
      class="settings-theme-icon-button"
      data-pack-action={action}
      data-pack-id={id}
      data-pack-url={url}
      aria-label={label}
      title={label}
    >
      <Icon name={icon} />
    </Button>
  );
}
function ThemePacks({ packs, remote }) {
  const { t } = useTranslation();
  return (
    <>
      {packs.map((pack) => (
        <li
          key={pack.id}
          class={pack.active ? "is-active" : ""}
          data-pack-id={pack.id}
        >
          <Button
            type="button"
            class="settings-theme-select"
            data-pack-action="activate"
            data-pack-id={pack.id}
            disabled={pack.active}
          >
            <span class="settings-theme-row-details">
              <span class="settings-theme-title">{pack.name}</span>
              <small>
                {pack.isDefault
                  ? t("settings.theme.builtin")
                  : t("settings.theme.items", { count: pack.assetNames.length })}
              </small>
            </span>
          </Button>
          <span class="settings-theme-actions">
            {pack.active && (
              <span
                class="settings-theme-current"
                aria-label={t("settings.theme.active")}
                title={t("settings.theme.active")}
              >
                <Icon name="check" />
              </span>
            )}
            {!pack.isDefault && (
              <PackAction
                label={t("common.delete")}
                action="delete"
                id={pack.id}
                icon="trash-2"
              />
            )}
          </span>
        </li>
      ))}
      {remote.map((pack) => (
        <li key={pack.url} class="is-remote">
          <span class="settings-theme-row-details">
            <span class="settings-theme-title">{pack.name}</span>
            <small>{t("settings.theme.online")}</small>
          </span>
          <span class="settings-theme-actions">
            <PackAction
              label={t("common.download")}
              action="download"
              url={pack.url}
              icon="download"
            />
          </span>
        </li>
      ))}
    </>
  );
}
function AppearanceList({ rows }) {
  const { t } = useTranslation();
  return (
    <ul class="settings-list-card settings-appearance-list">
      {rows.map((row) => (
        <li key={row.key}>
          <FocusSurface as="label" within
            class={`settings-appearance-list-item${row.disabled ? " is-disabled" : ""}`}
          >
            <span>{t(`settings.appearance.${row.key.startsWith("portrait:") ? "self" : row.key}`, { defaultValue: row.label })}</span>
            <span class="settings-appearance-select">
              <select
                data-appearance-key={row.key}
                disabled={row.disabled}
                value={row.selected}
              >
                {row.emptyLabel && <option value="">{t(row.emptyLabel)}</option>}
                {row.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <Icon name="chevrons-up-down" />
            </span>
          </FocusSurface>
        </li>
      ))}
    </ul>
  );
}
export function renderThemePacks(element, packs, remote) {
  if (element?.nodeType === 1)
    render(<I18nProvider><ThemePacks packs={packs} remote={remote} /></I18nProvider>, element);
}
function AppearanceCards({ cards }) {
  const { t } = useTranslation();
  return cards.map((card) => (
    <section key={card.title} class="settings-appearance-card">
      <h2 class="settings-appearance-card-title">{t(card.title)}</h2>
      <AppearanceList rows={card.rows} />
    </section>
  ));
}
export function renderAppearanceCards(element, cards) {
  if (element?.nodeType === 1)
    render(
      <I18nProvider><AppearanceCards cards={cards} /></I18nProvider>,
      element,
    );
}
export function renderSoundOptions(element, rows) {
  if (element?.nodeType === 1) render(<I18nProvider><AppearanceList rows={rows} /></I18nProvider>, element);
}
export function unmountThemeControls(...elements) {
  for (const element of elements)
    if (element?.nodeType === 1) render(null, element);
}
