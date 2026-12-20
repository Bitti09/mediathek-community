import type { Lang, LocalizedText } from './types';
import deMessages from '../../i18n/de.json';
import enMessages from '../../i18n/en.json';

export const LANGS: Lang[] = ['de', 'en'];

export function isLang(value: string | undefined): value is Lang {
  return value === 'de' || value === 'en';
}

/**
 * UI strings live in `i18n/de.json` and `i18n/en.json` so they can be edited
 * through the local admin. The `MessageKey` type comes from the German file;
 * keep both files in sync with the same keys.
 */
const de: Record<string, string> = deMessages;
const en: Record<string, string> = enMessages;

export type MessageKey = keyof typeof deMessages;
export const MESSAGES = { de, en };

export function t(lang: Lang, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const template = (lang === 'de' ? de : en)[key] ?? de[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    name in vars ? String(vars[name]) : `{${name}}`,
  );
}

/**
 * German needs a special form for "Das Erste" ("Im Ersten ansehen" instead of
 * "Auf Das Erste ansehen"); all other channels work with the generic pattern.
 */
export function watchButtonLabel(lang: Lang, channel: string): string {
  if (lang === 'de' && channel.trim() === 'Das Erste') return 'Im Ersten ansehen';
  return t(lang, 'watchAt', { channel });
}

/** Pick the requested language, falling back to the other one. */
export function localized(text: LocalizedText | undefined, lang: Lang, fallback = ''): string {
  if (!text) return fallback;
  const primary = text[lang]?.trim();
  if (primary) return primary;
  const other = lang === 'de' ? text.en : text.de;
  return other?.trim() || fallback;
}

export function otherLang(lang: Lang): Lang {
  return lang === 'de' ? 'en' : 'de';
}
