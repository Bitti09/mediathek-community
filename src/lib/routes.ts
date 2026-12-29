import type { Lang } from './types';
import { sectionSlug, type SectionKey } from './sections';

export const SEGMENTS = {
  title: { de: 'titel', en: 'title' },
  collection: { de: 'sammlung', en: 'collection' },
  collections: { de: 'sammlungen', en: 'collections' },
  search: { de: 'suche', en: 'search' },
  suggest: { de: 'schlage-vor', en: 'suggest' },
  about: { de: 'ueber', en: 'about' },
  imprint: { de: 'impressum', en: 'imprint' },
  privacy: { de: 'datenschutz', en: 'privacy' },
  year: { de: 'jahr', en: 'year' },
  person: { de: 'person', en: 'person' },
} as const;

export function homePath(lang: Lang): string {
  return `/${lang}/`;
}

export function sectionPath(lang: Lang, key: SectionKey): string {
  return `/${lang}/${sectionSlug(lang, key)}/`;
}

export function titlePath(lang: Lang, slug: string): string {
  return `/${lang}/${SEGMENTS.title[lang]}/${slug}/`;
}

export function episodePath(lang: Lang, seriesSlug: string, episodeId: string): string {
  const episodeSlug = episodeId.includes(':') ? episodeId.split(':').slice(1).join(':') : episodeId;
  return `${titlePath(lang, seriesSlug)}#episode-${episodeSlug}`;
}

export function collectionPath(lang: Lang, id: string): string {
  return `/${lang}/${SEGMENTS.collection[lang]}/${id}/`;
}

export function collectionsPath(lang: Lang): string {
  return `/${lang}/${SEGMENTS.collections[lang]}/`;
}

export function searchPath(lang: Lang): string {
  return `/${lang}/${SEGMENTS.search[lang]}/`;
}

export function suggestPath(lang: Lang): string {
  return `/${lang}/${SEGMENTS.suggest[lang]}/`;
}

export function livePath(lang: Lang): string {
  return `/${lang}/live/`;
}

export function aboutPath(lang: Lang): string {
  return `/${lang}/${SEGMENTS.about[lang]}/`;
}

export function imprintPath(lang: Lang): string {
  return `/${lang}/${SEGMENTS.imprint[lang]}/`;
}

export function privacyPath(lang: Lang): string {
  return `/${lang}/${SEGMENTS.privacy[lang]}/`;
}

export function yearReviewPath(lang: Lang, year: number): string {
  return `/${lang}/${SEGMENTS.year[lang]}/${year}/`;
}

export function personPath(lang: Lang, id: number): string {
  return `/${lang}/${SEGMENTS.person[lang]}/${id}/`;
}

/** Build the equivalent path in the other language from the current pathname. */
export function alternateLangPath(pathname: string, targetLang: Lang): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) return `/${targetLang}/`;
  const sourceLang = parts[0] as Lang;
  if (sourceLang !== 'de' && sourceLang !== 'en') return `/${targetLang}${pathname}`;

  const rest = parts.slice(1);
  if (rest.length === 0) return `/${targetLang}/`;

  const sectionSlugMatch = (Object.keys({
    movies: 1, series: 1, music: 1, documentary: 1, culture: 1,
  }) as SectionKey[]).find((key) => sectionSlug(sourceLang, key) === rest[0]);
  if (sectionSlugMatch) {
    return `/${targetLang}/${sectionSlug(targetLang, sectionSlugMatch)}/${rest.slice(1).join('/')}${pathname.endsWith('/') ? '/' : ''}`;
  }

  for (const kind of ['title', 'collection', 'collections', 'search', 'suggest', 'about', 'imprint', 'privacy', 'year', 'person'] as const) {
    if (rest[0] === SEGMENTS[kind][sourceLang]) {
      const mapped = `/${targetLang}/${SEGMENTS[kind][targetLang]}/${rest.slice(1).join('/')}`;
      return `${mapped}${pathname.endsWith('/') && !mapped.endsWith('/') ? '/' : ''}`;
    }
  }

  return `/${targetLang}/${rest.join('/')}${pathname.endsWith('/') ? '/' : ''}`;
}
