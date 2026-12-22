import { en, type TranslationDictionary } from './locales/en.js';

export const SUPPORTED_LOCALES = ['en', 'hi', 'pa'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export interface LocaleMetadata {
  code: SupportedLocale;
  name: string;
  nativeName: string;
  script: string;
  dir: 'ltr' | 'rtl';
}

export const LOCALE_INFO: Record<SupportedLocale, LocaleMetadata> = {
  en: {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    script: 'Latin',
    dir: 'ltr',
  },
  hi: {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    script: 'Devanagari',
    dir: 'ltr',
  },
  pa: {
    code: 'pa',
    name: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    script: 'Gurmukhi',
    dir: 'ltr',
  },
};

const dictionaries: Partial<Record<SupportedLocale, TranslationDictionary>> & {
  en: TranslationDictionary;
} = { en };

/** Downloads a language file on first use so visitors only pay for the language they read. */
export async function loadLocale(locale: SupportedLocale): Promise<void> {
  if (dictionaries[locale]) return;
  if (locale === 'hi') dictionaries.hi = (await import('./locales/hi.js')).hi;
  if (locale === 'pa') dictionaries.pa = (await import('./locales/pa.js')).pa;
}

export const LOCALE_STORAGE_KEY = 'civora_language';

export function detectInitialLocale(): SupportedLocale {
  if (typeof window === 'undefined') return 'en';

  // 1. Check localStorage
  const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
  if (saved && (SUPPORTED_LOCALES as readonly string[]).includes(saved)) {
    return saved as SupportedLocale;
  }

  // 2. Check navigator.language
  const browserLang = navigator.language?.toLowerCase() || '';
  if (browserLang.startsWith('hi')) return 'hi';
  if (browserLang.startsWith('pa')) return 'pa';

  // 3. Default to English
  return 'en';
}

/**
 * Safely resolves a dot-notation key (e.g. 'common.submit' or 'complaints.titleLabel')
 * Falls back to English if the key is missing in the chosen language.
 */
export function resolveTranslationKey(
  locale: SupportedLocale,
  keyPath: string,
  params?: Record<string, string | number>
): string {
  const currentDict = dictionaries[locale] || dictionaries.en;
  const parts = keyPath.split('.');

  // 1. Try active locale
  let val: any = currentDict;
  for (const part of parts) {
    if (val && typeof val === 'object' && part in val) {
      val = val[part];
    } else {
      val = undefined;
      break;
    }
  }

  // 2. Fall back to English if missing or not string
  if (typeof val !== 'string') {
    let fallbackVal: any = dictionaries.en;
    for (const part of parts) {
      if (fallbackVal && typeof fallbackVal === 'object' && part in fallbackVal) {
        fallbackVal = fallbackVal[part];
      } else {
        fallbackVal = undefined;
        break;
      }
    }
    val = typeof fallbackVal === 'string' ? fallbackVal : keyPath;
  }

  // 3. Interpolate variables e.g. {{name}} or {name}
  if (params && typeof val === 'string') {
    Object.entries(params).forEach(([paramKey, paramVal]) => {
      val = (val as string)
        .replace(new RegExp(`{{\\s*${paramKey}\\s*}}`, 'g'), String(paramVal))
        .replace(new RegExp(`{\\s*${paramKey}\\s*}}`, 'g'), String(paramVal));
    });
  }

  return typeof val === 'string' ? val : keyPath;
}

/**
 * Locale-aware date formatting
 */
export function formatLocaleDate(
  date: Date | string | number,
  locale: SupportedLocale,
  options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }
): string {
  try {
    const d = new Date(date);
    if (isNaN(d.getTime())) return String(date);
    const intlLocale = locale === 'hi' ? 'hi-IN' : locale === 'pa' ? 'pa-IN' : 'en-IN';
    return new Intl.DateTimeFormat(intlLocale, options).format(d);
  } catch {
    return String(date);
  }
}

/**
 * Locale-aware number formatting
 */
export function formatLocaleNumber(
  num: number,
  locale: SupportedLocale,
  options?: Intl.NumberFormatOptions
): string {
  try {
    const intlLocale = locale === 'hi' ? 'hi-IN' : locale === 'pa' ? 'pa-IN' : 'en-IN';
    return new Intl.NumberFormat(intlLocale, options).format(num);
  } catch {
    return String(num);
  }
}
