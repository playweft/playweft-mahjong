import { createTranslator } from "./translator.js";
import zh from "./locales/zh.json";
import ja from "./locales/ja.json";
import ko from "./locales/ko.json";
import en from "./locales/en.json";

export const SUPPORTED_LANGUAGES = Object.freeze(["zh", "ja", "ko", "en"]);
export const LANGUAGE_STORAGE_KEY = "playweft.mahjong.language";
export const translationResources = { zh, ja, ko, en };
export const i18n = createTranslator(translationResources);

export function supportedLanguage(value) {
  const language = String(value || "").toLowerCase().split(/[-_]/)[0];
  return SUPPORTED_LANGUAGES.includes(language) ? language : null;
}

export function preferredLanguage(languages = []) {
  return languages.map(supportedLanguage).find(Boolean) || "zh";
}

/** Autonyms come from each language's own browser locale data. */
export function languageOptions(IntlApi = globalThis.Intl) {
  return SUPPORTED_LANGUAGES.map((language) => {
    let label = language;
    try {
      label = new IntlApi.DisplayNames([language], { type: "language" }).of(language) || language;
    } catch { /* Old browsers can still select by language code. */ }
    return { language, label };
  });
}

export async function initializeLanguage({ storage, document, navigator }) {
  const updateDocument = () => { document.documentElement.lang = i18n.resolvedLanguage; };
  const unsubscribe = i18n.subscribe(updateDocument);
  await i18n.changeLanguage(supportedLanguage(storage.getItem(LANGUAGE_STORAGE_KEY)) ||
    preferredLanguage(navigator.languages?.length ? navigator.languages : [navigator.language]));
  updateDocument();
  return unsubscribe;
}

export function changeLanguage(language, storage) {
  const supported = supportedLanguage(language);
  if (!supported) throw new RangeError(`Unsupported language: ${language}`);
  storage?.setItem(LANGUAGE_STORAGE_KEY, supported);
  return i18n.changeLanguage(supported);
}

/** Controllers can translate messages when they are displayed. */
export const t = (...args) => i18n.t(...args);
