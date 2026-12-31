import { formatTimeLeft } from './time';
import { THEME_LABELS } from './catalog-eligibility';
import type { Catalog, CardView } from './catalog';
import type { Viewer } from './viewer';

export interface SearchItem {
  id: string;
  href: string;
  kind: 'movie' | 'series';
  title: string;
  originalTitle?: string;
  year?: number;
  description: string;
  themes: string[];
  genres: string[];
  channels: string[];
  audioLanguages: string[];
  subtitleLanguages: string[];
  qualities: string[];
  image?: string;
  leavingSoon: boolean;
  latestEndsAt?: string;
  latestTimeLeftText?: string;
  /** TMDB person ids, used for person-filtered searches from cast/crew boxes. */
  castIds: number[];
  crewIds: number[];
  /** All credit names; included in the free-text search index. */
  peopleNames: string[];
}

const searchItemsCache = new Map<string, { at: number; items: SearchItem[] }>();

export function clearSearchItemsCache(): void {
  searchItemsCache.clear();
}

export function buildSearchItemsFromCatalog(
  catalog: Catalog,
  viewer: Viewer,
  buildCard: (catalog: Catalog, target: { kind: 'work'; id: string }, viewer: Viewer) => CardView | null,
  cacheTtlMs: number,
): SearchItem[] {
  const canCache = cacheTtlMs > 0;
  const cacheKey = `${viewer.lang}:${viewer.country ?? 'none'}`;
  if (canCache) {
    const cached = searchItemsCache.get(cacheKey);
    if (cached && Date.now() - cached.at < cacheTtlMs) return cached.items;
  }

  const items: SearchItem[] = [];
  for (const work of catalog.works) {
    const card = buildCard(catalog, { kind: 'work', id: work.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;
    const cast = work.credits?.cast ?? [];
    const crew = work.credits?.crew ?? [];
    const uniqueIds = (people: { id: number }[]) =>
      Array.from(new Set(people.map((person) => Number(person.id)).filter((id) => Number.isFinite(id))));
    const peopleNames = Array.from(new Set([...cast, ...crew].map((person) => person.name).filter(Boolean)));
    items.push({
      id: work.id,
      href: card.href,
      kind: work.kind,
      title: card.title,
      year: card.year,
      description: card.description,
      themes: work.themes.map((theme) => THEME_LABELS[theme][viewer.lang]),
      genres: work.genres ?? [],
      channels: Array.from(new Set(card.eligibleLinks.map((view) => view.link.channel))),
      audioLanguages: Array.from(
        new Set(
          card.eligibleLinks.flatMap((view) =>
            (view.link.technical?.audio ?? []).map((track) => track.language.toLowerCase()),
          ),
        ),
      ).sort(),
      subtitleLanguages: Array.from(
        new Set(
          card.eligibleLinks.flatMap((view) =>
            (view.link.technical?.subtitles ?? []).map((code) => code.toLowerCase()),
          ),
        ),
      ).sort(),
      qualities: Array.from(
        new Set(
          card.eligibleLinks
            .map((view) => view.link.technical?.quality)
            .filter((q): q is NonNullable<typeof q> => Boolean(q)),
        ),
      ),
      image: card.image?.src,
      leavingSoon: card.leavingSoon,
      latestEndsAt: card.latestEndsAt,
      latestTimeLeftText: card.latestTimeLeft ? formatTimeLeft(card.latestTimeLeft, viewer.lang) : undefined,
      castIds: uniqueIds(cast),
      crewIds: uniqueIds(crew),
      peopleNames,
    });
  }
  if (canCache) {
    searchItemsCache.set(cacheKey, { at: Date.now(), items });
  }
  return items;
}
