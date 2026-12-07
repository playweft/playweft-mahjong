import { createContext } from "preact";
import { useContext, useLayoutEffect, useMemo, useState } from "preact/hooks";
import { i18n } from "./index.js";

const snapshot = () => ({ i18n, t: i18n.getFixedT(i18n.resolvedLanguage), ready: true });
export const TranslationContext = createContext(snapshot());

export function I18nProvider({ children }) {
  const [value, setValue] = useState(snapshot);
  useLayoutEffect(() => {
    const changed = () => setValue(snapshot());
    const unsubscribe = i18n.subscribe(changed);
    changed();
    return unsubscribe;
  }, []);
  return <TranslationContext.Provider value={value}>{children}</TranslationContext.Provider>;
}

/** Matches react-i18next's common hook, including keyPrefix and tuple access. */
export function useTranslation(namespace, { keyPrefix } = {}) {
  const context = useContext(TranslationContext);
  return useMemo(() => {
    const t = context.i18n.getFixedT(context.i18n.resolvedLanguage, namespace, keyPrefix);
    return Object.assign([t, context.i18n, true], { t, i18n: context.i18n, ready: true });
  }, [context, namespace, keyPrefix]);
}

export function withTranslation(namespace, options) {
  return (Component) => function TranslatedComponent(props) {
    const { t, i18n, ready } = useTranslation(namespace, options);
    return <Component {...props} t={t} i18n={i18n} tReady={ready} />;
  };
}
