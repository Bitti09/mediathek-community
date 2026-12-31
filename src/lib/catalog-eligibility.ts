import type { Availability, Lang, Link, LiveEntry, Theme } from './types';
import { remainingMs } from './time';
import type { Viewer } from './viewer';

export const THEME_LABELS: Record<Theme, Record<Lang, string>> = {
  documentary: { de: 'Dokumentation', en: 'Documentary' },
  music: { de: 'Musik', en: 'Music' },
  culture: { de: 'Kultur', en: 'Culture' },
};

export function themeLabel(theme: Theme, lang: Lang): string {
  return THEME_LABELS[theme]?.[lang] ?? theme;
}

export function isRegionEligible(availability: Availability, country?: string): boolean {
  if (!country) return true;
  const mode = availability.regionMode ?? 'unknown';
  const regions = (availability.regions ?? []).map((code) => code.toUpperCase());
  if (mode === 'only') return regions.includes(country);
  if (mode === 'except') return !regions.includes(country);
  // "all" and "unknown" are kept visible; unknown is labelled as unverified where relevant.
  return true;
}

export function isLinkActive(link: Link, now: Date): boolean {
  if (link.availability.state === 'ended') return false;
  const ms = remainingMs(link.availability.endsAt, now);
  if (ms !== null && ms <= 0) return false;
  return true;
}

export function isLinkEligible(link: Link, viewer: Pick<Viewer, 'country' | 'now'>): boolean {
  return isLinkActive(link, viewer.now);
}

/** Collect deduplicated, sorted ISO country codes from active links' availability. */
export function collectAvailableCountries(views: { link: Link }[]): string[] {
  const codes = new Set<string>();
  for (const view of views) {
    const mode = view.link.availability.regionMode ?? 'unknown';
    if (mode === 'only') {
      for (const region of view.link.availability.regions ?? []) {
        const code = region.trim().toUpperCase();
        if (code && code !== 'XX') codes.add(code);
      }
    }
  }
  return Array.from(codes).sort();
}

export function isLiveEntryEligible(entry: LiveEntry, viewer: Pick<Viewer, 'country'>): boolean {
  if (entry.availability.state === 'ended') return false;
  return isRegionEligible(entry.availability, viewer.country);
}
