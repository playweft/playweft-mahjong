/** Our bundled dictionaries need only lookup, interpolation, plurals and updates. */
export function createTranslator(resources, { language = "zh", fallbackLanguage = "zh" } = {}) {
  const listeners = new Set();
  const pluralRules = new Map();
  const normalize = (value) => {
    const base = String(value || "").toLowerCase().split(/[-_]/)[0];
    return Object.hasOwn(resources, base) ? base : null;
  };
  let current = normalize(language) || fallbackLanguage;

  function lookup(object, path) {
    for (const part of String(path).split(".")) {
      if (!object || typeof object !== "object" || !Object.hasOwn(object, part)) return undefined;
      object = object[part];
    }
    return object;
  }

  function message(language, key, count) {
    if (typeof count === "number" && Number.isFinite(count)) {
      const zero = count === 0 && lookup(resources[language], `${key}_zero`);
      if (typeof zero === "string") return zero;
      if (!pluralRules.has(language)) pluralRules.set(language, new Intl.PluralRules(language));
      const category = pluralRules.get(language).select(count);
      const plural = lookup(resources[language], `${key}_${category}`);
      if (typeof plural === "string") return plural;
    }
    const value = lookup(resources[language], key);
    return typeof value === "string" ? value : undefined;
  }

  function t(key, options = {}) {
    const selected = normalize(options.lng) || current;
    const text = message(selected, key, options.count) ??
      message(fallbackLanguage, key, options.count) ?? options.defaultValue ?? String(key);
    // Return plain text. Preact escapes it; translations never generate HTML.
    return String(text).replace(/{{\s*([\w.]+)\s*}}/g, (placeholder, name) => {
      const value = lookup(options, name);
      return value === undefined ? placeholder : String(value ?? "");
    });
  }

  return {
    get language() { return current; },
    get resolvedLanguage() { return current; },
    t,
    getFixedT(language, namespace, keyPrefix) {
      const prefix = [namespace === "translation" ? "" : namespace, keyPrefix].filter(Boolean).join(".");
      return (key, options) => t(prefix ? `${prefix}.${key}` : key, { lng: language, ...options });
    },
    async changeLanguage(language) {
      const next = normalize(language);
      if (!next) throw new RangeError(`Unsupported language: ${language}`);
      if (next !== current) {
        current = next;
        for (const listener of [...listeners]) listener(next);
      }
      return t;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
