import type { Lang, Work } from './types';

export const SECTION_KEYS = ['movies', 'series', 'music', 'documentary', 'culture'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const PAGE_KEYS = [...SECTION_KEYS, 'home'] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

interface SectionMeta {
  slug: Record<Lang, string>;
  title: Record<Lang, string>;
  blurb: Record<Lang, string>;
}

export const SECTION_META: Record<SectionKey, SectionMeta> = {
  movies: {
    slug: { de: 'filme', en: 'movies' },
    title: { de: 'Filme', en: 'Movies' },
    blurb: {
      de: 'Spielfilme und Klassiker aus den öffentlich-rechtlichen Mediatheken.',
      en: 'Feature films and classics from Europe’s public-service media libraries.',
    },
  },
  series: {
    slug: { de: 'serien', en: 'series' },
    title: { de: 'Serien', en: 'Series' },
    blurb: {
      de: 'Mehrteilige Geschichten, Ermittlungen und Porträts – mit den verfügbaren Folgen.',
      en: 'Multi-part stories, investigations and portraits — with their available episodes.',
    },
  },
  music: {
    slug: { de: 'musik', en: 'music' },
    title: { de: 'Musik', en: 'Music' },
    blurb: {
      de: 'Konzerte, Porträts und Musikdokumentationen.',
      en: 'Concerts, portraits and music documentaries.',
    },
  },
  documentary: {
    slug: { de: 'dokumentation', en: 'documentary' },
    title: { de: 'Dokumentation', en: 'Documentary' },
    blurb: {
      de: 'Genau hinsehen: Menschen, Orte und Fragen, die bleiben.',
      en: 'Look closer: people, places and questions that stay with you.',
    },
  },
  culture: {
    slug: { de: 'kultur', en: 'culture' },
    title: { de: 'Kultur', en: 'Culture' },
    blurb: {
      de: 'Kino, Literatur, Geschichte und Stadt – Kultur in all ihren Facetten.',
      en: 'Cinema, literature, history and the city — culture in all its facets.',
    },
  },
};

export function sectionSlug(lang: Lang, key: SectionKey): string {
  return SECTION_META[key].slug[lang];
}

export function sectionFromSlug(lang: Lang, slug: string): SectionKey | undefined {
  return SECTION_KEYS.find((key) => SECTION_META[key].slug[lang] === slug);
}

export function sectionMatches(key: SectionKey, work: Pick<Work, 'kind' | 'themes'>): boolean {
  const themes = work.themes ?? [];
  switch (key) {
    case 'movies':
      return work.kind === 'movie' && !themes.includes('documentary') && !themes.includes('music');
    case 'series':
      return work.kind === 'series' && !themes.includes('documentary') && !themes.includes('music');
    case 'music':
    case 'documentary':
    case 'culture':
      return themes.includes(key);
  }
}

/** Home page uses the page key "home"; other pages use one of the five sections. */
export function pageMatches(page: PageKey, work: Pick<Work, 'kind' | 'themes'>): boolean {
  return page === 'home' ? true : sectionMatches(page, work);
}

export function pageTitle(lang: Lang, page: PageKey): string {
  return page === 'home' ? (lang === 'de' ? 'Start' : 'Home') : SECTION_META[page].title[lang];
}

export function pageBlurb(lang: Lang, page: PageKey): string {
  return page === 'home'
    ? lang === 'de'
      ? 'Handverlesene Fundstücke aus den öffentlich-rechtlichen Mediatheken – Filme, Serien, Musik, Dokumentationen und Kultur.'
      : 'Hand-picked finds from Europe’s public-service media libraries — films, series, music, documentary and culture.'
    : SECTION_META[page].blurb[lang];
}
