import { localized, t } from './i18n';
import { collectionPath, sectionPath } from './routes';
import {
  PAGE_KEYS,
  SECTION_KEYS,
  SECTION_META,
  pageMatches,
  sectionMatches,
  type PageKey,
  type SectionKey,
} from './sections';
import type { Catalog, CardTarget, CardView } from './catalog';
import type { Collection } from './types';
import type { Viewer } from './viewer';

export type RowLayout = 'landscape' | 'poster' | 'ranked';

export interface RowView {
  id: string;
  title: string;
  href?: string;
  kind: 'system' | 'collection';
  layout: RowLayout;
  cards: CardView[];
}

export interface CollectionSummaryView {
  collection: Collection;
  itemCount: number;
  cover: { backdropPath?: string; posterPath?: string } | null;
}

export const MAX_ROW_CARDS = 10;

export const DEFAULT_HOME_ROWS = [
  'trending',
  'newest',
  'leaving-soon',
  'section:movies',
  'section:series',
  'section:documentary',
  'section:music',
  'section:culture',
];

type BuildCardFn = (
  catalog: Catalog,
  target: CardTarget,
  viewer: Viewer,
  options?: { note?: string; includeEpisodeLabel?: boolean },
) => CardView | null;

export function isCollectionActive(collection: Collection, now: Date): boolean {
  if (!collection.active) return true;
  const from = Date.parse(collection.active.from);
  const until = Date.parse(collection.active.until);
  if (Number.isNaN(from) || Number.isNaN(until)) return false;
  const time = now.getTime();
  return time >= from && time <= until;
}

function cardsForPage(
  catalog: Catalog,
  viewer: Viewer,
  page: PageKey,
  buildCard: BuildCardFn,
  kind: 'newest' | 'leaving' = 'newest',
): CardView[] {
  const cards: CardView[] = [];
  for (const work of catalog.works) {
    if (!pageMatches(page, work)) continue;
    const card = buildCard(catalog, { kind: 'work', id: work.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;
    if (kind === 'leaving' && !card.leavingSoon) continue;
    cards.push(card);
  }
  if (kind === 'leaving') {
    cards.sort((a, b) => (Date.parse(a.latestEndsAt ?? '') || 0) - (Date.parse(b.latestEndsAt ?? '') || 0));
  } else {
    cards.sort((a, b) => Date.parse(b.addedAt ?? '') - Date.parse(a.addedAt ?? ''));
  }
  return cards;
}

function collectionCards(
  catalog: Catalog,
  viewer: Viewer,
  collectionId: string,
  buildCard: BuildCardFn,
  scope?: PageKey,
): CardView[] {
  const collection = catalog.collectionsById.get(collectionId);
  if (!collection || !isCollectionActive(collection, viewer.now)) return [];
  const cards: CardView[] = [];
  for (const item of collection.items) {
    const target: CardTarget = item.target.kind === 'episode'
      ? { kind: 'episode', id: item.target.id }
      : { kind: 'work', id: item.target.id };
    const card = buildCard(catalog, target, viewer, {
      note: localized(item.note, viewer.lang),
      includeEpisodeLabel: false,
    });
    if (!card || card.eligibleLinks.length === 0) continue;
    if (scope && scope !== 'home' && !sectionMatches(scope, { kind: card.workKind, themes: card.workThemes })) continue;
    cards.push(card);
  }
  return cards;
}

export function getPageRowsFromCatalog(
  catalog: Catalog,
  viewer: Viewer,
  page: PageKey,
  trendingWorkIds: string[],
  buildCard: BuildCardFn,
): RowView[] {
  const lang = viewer.lang;
  const config = catalog.pages.get(page);
  const specs = config?.rows ?? (page === 'home' ? DEFAULT_HOME_ROWS : ['newest', 'leaving-soon']);
  const rows: RowView[] = [];

  for (const rawSpec of specs) {
    const [spec, scopeRaw] = rawSpec.split('|');
    const scope = scopeRaw && (PAGE_KEYS as readonly string[]).includes(scopeRaw) ? (scopeRaw as PageKey) : undefined;

    if (spec === 'trending') {
      const targetPage = scope ?? page;
      const cards: CardView[] = [];
      for (const workId of trendingWorkIds) {
        const work = catalog.worksById.get(workId);
        if (!work || !pageMatches(targetPage, work)) continue;
        const card = buildCard(catalog, { kind: 'work', id: work.id }, viewer);
        if (card && card.eligibleLinks.length > 0) cards.push(card);
        if (cards.length >= MAX_ROW_CARDS) break;
      }
      if (cards.length >= 3) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: lang === 'de' ? 'Aktuell beliebt' : 'Trending now',
          kind: 'system',
          layout: 'ranked',
          cards,
        });
      }
    } else if (spec === 'newest') {
      const cards = cardsForPage(catalog, viewer, scope ?? page, buildCard).slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: t(lang, 'rowNewest'),
          kind: 'system',
          layout: 'landscape',
          cards,
        });
      }
    } else if (spec === 'leaving-soon') {
      const cards = cardsForPage(catalog, viewer, scope ?? page, buildCard, 'leaving').slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) rows.push({ id: `${rawSpec}:${rows.length}`, title: t(lang, 'rowLeaving'), kind: 'system', layout: 'ranked', cards });
    } else if (spec.startsWith('section:')) {
      const section = spec.slice('section:'.length) as SectionKey;
      if (!SECTION_KEYS.includes(section)) continue;
      const cards = cardsForPage(catalog, viewer, section, buildCard).slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: SECTION_META[section].title[lang],
          href: sectionPath(lang, section),
          kind: 'system',
          layout: 'landscape',
          cards,
        });
      }
    } else if (spec.startsWith('collection:')) {
      const collectionId = spec.slice('collection:'.length);
      const collection = catalog.collectionsById.get(collectionId);
      if (!collection) continue;
      const cards = collectionCards(catalog, viewer, collectionId, buildCard, scope).slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: localized(collection.title, lang, collectionId),
          href: collectionPath(lang, collectionId),
          kind: 'collection',
          layout: collectionId === 'picks' ? 'poster' : 'landscape',
          cards,
        });
      }
    }
  }

  if (page === 'home' && catalog.featuredCollectionId) {
    const featuredId = catalog.featuredCollectionId;
    const alreadyInRows = specs.some((s) => s === `collection:${featuredId}` || s.startsWith(`collection:${featuredId}|`));
    const featuredCol = !alreadyInRows ? catalog.collectionsById.get(featuredId) : undefined;
    if (featuredCol && isCollectionActive(featuredCol, viewer.now)) {
      const cards = collectionCards(catalog, viewer, featuredId, buildCard).slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) {
        rows.push({
          id: `collection:${featuredId}:${rows.length}`,
          title: localized(featuredCol.title, lang, featuredId),
          href: collectionPath(lang, featuredId),
          kind: 'collection',
          layout: featuredId === 'picks' ? 'poster' : 'landscape',
          cards,
        });
      }
    }
  }

  return rows;
}

export function getHeroCardsFromCatalog(
  catalog: Catalog,
  viewer: Viewer,
  page: PageKey,
  buildCard: BuildCardFn,
): CardView[] {
  if (page === 'home' && catalog.collectionsById.has('picks')) {
    const pickCards = collectionCards(catalog, viewer, 'picks', buildCard, page).slice(0, 5);
    if (pickCards.length > 0) return pickCards;
  }

  const highlighted = catalog.works
    .filter((work) => pageMatches(page, work) && Boolean(work.highlight))
    .sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));

  const cards: CardView[] = [];
  for (const work of highlighted) {
    const card = buildCard(catalog, { kind: 'work', id: work.id }, viewer);
    if (card && card.eligibleLinks.length > 0) cards.push(card);
    if (cards.length >= 5) break;
  }

  if (cards.length === 0 && page !== 'home') {
    const fallback = cardsForPage(catalog, viewer, page, buildCard)[0];
    if (fallback) cards.push(fallback);
  }
  return cards;
}

function resolveCollectionTargetImage(
  catalog: Catalog,
  target: { kind: 'work' | 'episode'; id: string } | undefined,
): { backdropPath?: string; posterPath?: string } | null {
  if (!target?.id) return null;
  if (target.kind === 'episode') {
    const ep = catalog.episodesById.get(target.id);
    const series = ep ? catalog.worksById.get(ep.seriesId) : undefined;
    const backdropPath = ep?.images?.backdropPath ?? ep?.images?.stillPath ?? series?.images?.backdropPath;
    const posterPath = ep?.images?.posterPath ?? series?.images?.posterPath;
    return backdropPath || posterPath ? { backdropPath, posterPath } : null;
  }
  const work = catalog.worksById.get(target.id);
  if (!work?.images) return null;
  const { backdropPath, posterPath } = work.images;
  return backdropPath || posterPath ? { backdropPath, posterPath } : null;
}

export function getCollectionCoverImage(
  catalog: Catalog,
  collection: Collection,
): { backdropPath?: string; posterPath?: string } | null {
  const explicit = resolveCollectionTargetImage(catalog, collection.coverTarget);
  if (explicit) return explicit;
  for (const item of collection.items ?? []) {
    const img = resolveCollectionTargetImage(catalog, item.target);
    if (img) return img;
  }
  return null;
}

export function getCollectionsIndexViewFromCatalog(
  catalog: Catalog,
  viewer: Viewer,
  buildCard: BuildCardFn,
): CollectionSummaryView[] {
  return catalog.collections
    .filter((c) => isCollectionActive(c, viewer.now))
    .map((collection) => ({
      collection,
      itemCount: collectionCards(catalog, viewer, collection.id, buildCard).length,
      cover: getCollectionCoverImage(catalog, collection),
    }));
}

export function getCollectionViewFromCatalog(
  catalog: Catalog,
  viewer: Viewer,
  id: string,
  buildCard: BuildCardFn,
): { collection: Collection; cards: CardView[]; cover: { backdropPath?: string; posterPath?: string } | null } | null {
  const collection = catalog.collectionsById.get(id);
  if (!collection || !isCollectionActive(collection, viewer.now)) return null;
  return {
    collection,
    cards: collectionCards(catalog, viewer, id, buildCard),
    cover: getCollectionCoverImage(catalog, collection),
  };
}
