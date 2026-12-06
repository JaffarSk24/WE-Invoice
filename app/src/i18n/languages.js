// The interface languages (07-ui-ux-i18n.md § 7.5). This file is the only
// place that knows which languages exist: plain data plus small pure
// helpers, ported from WE Budget.
//
//   code     key in prefs.language and the name of the dictionary file
//   name     native name, shown in the language picker
//   locale   BCP 47 locale for Intl (dates, numbers, money)
//   decimal  the decimal separator shown in amounts; input accepts both
//   load     the dictionary, loaded on first use as its own chunk. Slovak
//            (the reference) and English (the fallback) are bundled.
export const LANGUAGES = [
  { code: 'sk', name: 'Slovenčina', english: 'Slovak', locale: 'sk-SK', decimal: ',' },
  { code: 'cs', name: 'Čeština', english: 'Czech', locale: 'cs-CZ', decimal: ',', load: () => import('./cs/index.js') },
  { code: 'en', name: 'English', english: 'English', locale: 'en-GB', decimal: '.' },
  { code: 'de', name: 'Deutsch', english: 'German', locale: 'de-DE', decimal: ',', load: () => import('./de/index.js') },
  { code: 'ru', name: 'Русский', english: 'Russian', locale: 'ru-RU', decimal: ',', load: () => import('./ru/index.js') },
  { code: 'uk', name: 'Українська', english: 'Ukrainian', locale: 'uk-UA', decimal: ',', load: () => import('./uk/index.js') }
];

export const DEFAULT_LANGUAGE = 'sk';
export const FALLBACK_LANGUAGE = 'en';

const BY_CODE = new Map(LANGUAGES.map(l => [l.code, l]));

export function isRegistered(code) {
  return BY_CODE.has(code);
}

// Unknown codes get Slovak, so a helper never throws on old or foreign data.
export function languageInfo(code) {
  return BY_CODE.get(code) || BY_CODE.get(DEFAULT_LANGUAGE);
}

export const localeOf = (code) => languageInfo(code).locale;
export const decimalOf = (code) => languageInfo(code).decimal;

export function languageOptions() {
  return LANGUAGES.map(l => ({ value: l.code, label: l.name }));
}

// The maintained languages are Slovak, Russian and English. Czech, German
// and Ukrainian stay selectable but are no longer updated (texts added since
// show in English), so a system language only ever leads to a maintained
// one: Czech systems get Slovak, Ukrainian systems Russian, all others
// English.
const SYSTEM_DEFAULTS = Object.freeze({ sk: 'sk', cs: 'sk', ru: 'ru', uk: 'ru', en: 'en' });

// The language for the first browser language ("sk-SK", "uk-UA") that maps
// to a maintained one; null when none does.
export function matchBrowserLanguage(list = []) {
  for (const tag of list || []) {
    const code = String(tag || '').toLowerCase().split(/[-_]/)[0];
    if (SYSTEM_DEFAULTS[code]) return SYSTEM_DEFAULTS[code];
  }
  return null;
}

// The saved language when it is ours (any of the six), otherwise the one
// for the system language, otherwise English.
export function resolveLanguage(saved, browserLanguages = []) {
  if (isRegistered(saved)) return saved;
  return matchBrowserLanguage(browserLanguages) || FALLBACK_LANGUAGE;
}
