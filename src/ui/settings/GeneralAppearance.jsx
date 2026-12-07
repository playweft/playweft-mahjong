import { useTranslation } from "../../i18n/preact.jsx";
import { languageOptions } from "../../i18n/index.js";
import { Icon } from "../shared/Icon.jsx";
import { FocusSurface } from "../shared/FocusSurface.jsx";

const languages = languageOptions();

export function GeneralAppearance({ onLanguage }) {
  const { t, i18n } = useTranslation();
  return (
    <section class="settings-general-appearance" aria-labelledby="settings-general-appearance-title">
      <h2 id="settings-general-appearance-title" class="settings-general-heading">{t("settings.general.appearance")}</h2>
      <ul class="settings-list-card settings-general-list">
        <li class="settings-general-list-item">
          <FocusSurface as="label" within class="settings-list-item-button" htmlFor="language-setting">
            <span class="settings-general-list-label">{t("settings.general.language")}</span>
            <span class="settings-list-trailing settings-general-select">
              <select id="language-setting" value={i18n.resolvedLanguage}
                onChange={(event) => onLanguage?.(event.currentTarget.value)}>
                {languages.map(({ language, label }) => (
                  <option key={language} value={language} lang={language}>{label}</option>
                ))}
              </select>
              <Icon class="settings-general-select-icon" name="chevrons-up-down" />
            </span>
          </FocusSurface>
        </li>
      </ul>
    </section>
  );
}
