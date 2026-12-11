import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { h, render } from "preact";
import { mountUi } from "./helpers/ui.jsx";
import { uiStateFor } from "../src/ui/shared/state.jsx";
import { createMahjongSettingsDialog } from "../src/ui/settings/settings-dialog.js";
import { loadGameStorageCache } from "../src/storage/game-storage-cache.js";
import { MAHJONG_STORAGE_KEYS } from "../src/storage/initialize.js";
import { SUPPORTED_LANGUAGES, LANGUAGE_STORAGE_KEY, i18n, initializeLanguage,
  supportedLanguage, preferredLanguage, languageOptions, changeLanguage, translationResources } from "../src/i18n/index.js";
import { createTranslator } from "../src/i18n/translator.js";
import { I18nProvider, useTranslation, withTranslation } from "../src/i18n/preact.jsx";

test("lightweight translator falls back per key and interpolates plain values without evaluating them", () => {
  const translator = createTranslator({
    zh: { onlyChinese: "中文 {{name}}", empty: "", nested: { message: "{{name}} / {{count}} / {{user.name}}" } },
    en: { hello: "Hello {{name}}" },
  }, { language: "en" });
  assert.equal(translator.t("onlyChinese", { name: "A" }), "中文 A");
  assert.equal(translator.t("empty", { defaultValue: "wrong" }), "");
  assert.equal(translator.t("missing", { defaultValue: "Hi {{name}}", name: "A" }), "Hi A");
  assert.equal(translator.t("missing"), "missing");
  assert.equal(translator.t("nested.message", { name: "$&<b>", count: 0, user: { name: "B" } }), "$&<b> / 0 / B");
  assert.equal(translator.t("hello"), "Hello {{name}}");
  assert.equal(translator.t("constructor.name"), "constructor.name");
  assert.equal(translator.getFixedT("zh", "nested")("message", { name: "A", count: 2, user: { name: "B" } }), "A / 2 / B");
});

test("plurals follow each language's rules and language subscriptions can be released", async () => {
  const translator = createTranslator({
    zh: { item_other: "{{count}} 项" },
    en: { item_zero: "No items", item_one: "One item", item_other: "{{count}} items" },
    ja: { item_other: "{{count}} 件" },
    ko: { item_other: "{{count}}개" },
  });
  assert.equal(translator.t("item", { lng: "en", count: 0 }), "No items");
  assert.equal(translator.t("item", { lng: "en", count: 1 }), "One item");
  assert.equal(translator.t("item", { lng: "en", count: 1.5 }), "1.5 items");
  for (const [lng, expected] of [["zh", "1 项"], ["ja", "1 件"], ["ko", "1개"]]) {
    assert.equal(translator.t("item", { lng, count: 1 }), expected);
  }
  const languages = [];
  const unsubscribe = translator.subscribe((language) => languages.push(language));
  await translator.changeLanguage("en-US");
  await translator.changeLanguage("en");
  assert.deepEqual(languages, ["en"], "same-language calls do not reset component state");
  const fixed = translator.getFixedT("en");
  unsubscribe();
  await translator.changeLanguage("ja");
  assert.deepEqual(languages, ["en"]);
  assert.equal(fixed("item", { count: 1 }), "One item");
  assert.equal(translator.t("item", { count: 1 }), "1 件");
  await assert.rejects(translator.changeLanguage("fr"), RangeError);
  assert.equal(translator.language, "ja");
});

test("browser languages are normalized and language names are requested in their own locales", () => {
  assert.equal(supportedLanguage("ja-JP"), "ja");
  assert.equal(supportedLanguage("zh-Hant-TW"), "zh");
  assert.equal(supportedLanguage("fr"), null);
  assert.equal(preferredLanguage(["fr-FR", "ko-KR", "en-US"]), "ko");
  assert.equal(preferredLanguage(["fr"]), "zh");
  const requests = [];
  const options = languageOptions({ DisplayNames: class {
    constructor(locales, config) { requests.push({ locales, config }); this.locale = locales[0]; }
    of(language) { return `${this.locale}:${language}`; }
  } });
  assert.deepEqual(options.map(({ label }) => label), ["zh:zh", "ja:ja", "ko:ko", "en:en"]);
  assert.ok(requests.every(({ locales, config }, index) => locales[0] === SUPPORTED_LANGUAGES[index] && config.type === "language"));
  assert.deepEqual(languageOptions({}).map(({ label }) => label), SUPPORTED_LANGUAGES);
});

test("all four catalogs cover the same keys and interpolation values, with working plurals", () => {
  function entries(value, prefix = "") {
    return Object.entries(value).flatMap(([key, text]) => typeof text === "string"
      ? [[prefix + key, [...text.matchAll(/{{\s*([^},]+)/g)].map((match) => match[1]).sort()]]
      : entries(text, prefix + key + "."));
  }
  const expected = entries(translationResources.zh);
  for (const language of SUPPORTED_LANGUAGES) {
    assert.deepEqual(entries(translationResources[language]), expected, language);
    assert.ok(languageOptions().find((option) => option.language === language).label);
  }
  assert.equal(i18n.t("settings.theme.items", { lng: "en", count: 1 }), "1 customization item");
  assert.equal(i18n.t("settings.theme.items", { lng: "en", count: 2 }), "2 customization items");
});

test("saved language wins over the browser, document language follows changes, and explicit choice is persisted", async (t) => {
  const window = new Window();
  const entries = new Map([[LANGUAGE_STORAGE_KEY, "ja"]]);
  const storage = { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
  const release = await initializeLanguage({ storage, document: window.document, navigator: { languages: ["ko-KR"] } });
  t.after(async () => { release(); await i18n.changeLanguage("zh"); await window.happyDOM.close(); });
  assert.equal(i18n.resolvedLanguage, "ja");
  assert.equal(window.document.documentElement.lang, "ja");
  await changeLanguage("en-US", storage);
  assert.equal(entries.get(LANGUAGE_STORAGE_KEY), "en");
  assert.equal(window.document.documentElement.lang, "en");
  assert.throws(() => changeLanguage("fr", storage), RangeError);
  assert.ok(MAHJONG_STORAGE_KEYS.includes(LANGUAGE_STORAGE_KEY));
});

test("general settings places appearance above resources and switches both class and hook components without resetting UI state", async (t) => {
  await i18n.changeLanguage("zh");
  const window = new Window();
  window.matchMedia = () => ({ matches: true });
  const unmount = mountUi(window.document);
  const entries = new Map();
  const storage = await loadGameStorageCache({ gameId: "mahjong", keys: [LANGUAGE_STORAGE_KEY], backend: {
    getItem: async () => null, setItem: async (key, value) => entries.set(key, value), removeItem: async (key) => entries.delete(key),
  } });
  const document = window.document;
  const release = await initializeLanguage({ storage, document, navigator: { languages: ["zh-CN"] } });
  const root = document.querySelector("#settings-dialog");
  const settings = createMahjongSettingsDialog({ root, trigger: document.querySelector("#settings-button"),
    surface: root.querySelector(".settings-dialog-card"), tabButtons: [...root.querySelectorAll("[data-settings-tab]")] });
  t.after(async () => { settings.destroy(); release(); unmount(); await i18n.changeLanguage("zh"); await window.happyDOM.close(); });
  settings.setOpen(true);
  document.querySelector("#settings-offline-tab").click();
  const general = document.querySelector("#settings-offline-panel");
  assert.equal(general.firstElementChild.className, "settings-general-appearance");
  assert.equal(general.children[1].id, "offline-resources");
  const select = document.querySelector("#language-setting");
  assert.deepEqual([...select.options].map((option) => option.textContent), languageOptions().map(({ label }) => label));
  const lobby = uiStateFor(document).lobby;
  const offline = uiStateFor(document).resources;
  offline.commit({ feedback: { key: "offline.complete", values: { count: 4 } } });
  for (const [language, tab, heading, career] of [
    ["ja", "一般", "表示", "キャリア"], ["ko", "일반", "화면", "입지전"], ["en", "General", "Appearance", "Career"], ["zh", "通用", "外观", "雀生涯"],
  ]) {
    select.value = language;
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    await storage.flush();
    assert.equal(document.querySelector("#settings-offline-tab").textContent.trim(), tab);
    assert.equal(document.querySelector("#settings-general-appearance-title").textContent, heading);
    assert.equal(document.querySelector(".setup-career-name").textContent.trim(), career);
    assert.equal(document.querySelector(".career-result-mode").textContent.trim(), career);
    assert.equal(root.hidden, false);
    assert.equal(general.hidden, false);
    assert.equal(uiStateFor(document).lobby, lobby);
    assert.equal(select, document.querySelector("#language-setting"));
    assert.equal(entries.get(LANGUAGE_STORAGE_KEY), language);
    assert.equal(document.documentElement.lang, language);
    assert.match(document.querySelector("#mahjong-offline-feedback").textContent, /4/);
    const common = translationResources[language].common;
    assert.equal(document.querySelector("#settings-return-button").textContent, common.lobby);
    assert.equal(document.querySelector("#match-summary-setup").textContent, common.lobby);
    assert.equal(document.querySelector("#career-result-back").textContent, translationResources[language].career.intermission.back);
    settings.setSoloMatchActive(true);
    settings.setEndMatchLabel("common.lobby");
    assert.equal(document.querySelector("#settings-end-match-button").textContent, common.lobby);
    assert.equal(document.querySelector("#settings-return-button").textContent, common.resume);
    settings.setEndMatchLabel("settings.leave");
    assert.equal(document.querySelector("#settings-end-match-button").textContent, translationResources[language].settings.leave);
    settings.setEndMatchLabel("settings.endMatch");
    settings.setSoloMatchActive(false);
  }
});

test("translation hook supports key prefixes, interpolation, tuple and HOC access, and safely renders user text", async (t) => {
  const window = new Window();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: window.document, configurable: true });
  const host = window.document.createElement("div");
  window.document.body.append(host);
  function Example() {
    const { t } = useTranslation(undefined, { keyPrefix: "common" });
    const [settingsT] = useTranslation("settings", { keyPrefix: "general" });
    return h("p", null, t("player", { seat: "<img src=x>" }), " / ", settingsT("language"));
  }
  const Wrapped = withTranslation(undefined, { keyPrefix: "common" })(({ t }) => h("button", null, t("cancel")));
  render(h(I18nProvider, null, h(Example), h(Wrapped)), host);
  t.after(async () => {
    render(null, host);
    if (previous) Object.defineProperty(globalThis, "document", previous); else delete globalThis.document;
    await i18n.changeLanguage("zh"); await window.happyDOM.close();
  });
  await i18n.changeLanguage("en");
  await window.happyDOM.whenAsyncComplete();
  assert.equal(host.querySelector("p").textContent, "Player <img src=x> / Language");
  assert.equal(host.querySelector("button").textContent, "Cancel");
  assert.equal(host.querySelector("img"), null);
  assert.equal(i18n.t("missing", { defaultValue: "fallback" }), "fallback");
});
