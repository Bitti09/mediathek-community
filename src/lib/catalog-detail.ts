import type { Catalog, CardView } from './catalog';
import type { Person, Work } from './types';
import type { Viewer } from './viewer';

export interface PersonCreditCard {
  card: CardView;
  role: 'cast' | 'crew';
  label: string;
}

type BuildCardFn = (
  catalog: Catalog,
  target: { kind: 'work'; id: string },
  viewer: Viewer,
) => CardView | null;

/**
 * Look up a person by TMDB ID and return all eligible catalog titles they
 * appear in. Works even when the `people` table row has not been enriched yet
 * (falls back to name/profilePath from `credits`).
 */
export function getPersonViewFromCatalog(
  catalog: Catalog,
  viewer: Viewer,
  personId: number,
  buildCard: BuildCardFn,
): { person: Person; credits: PersonCreditCard[] } | null {
  const stored = catalog.peopleById.get(personId);
  const credits: PersonCreditCard[] = [];
  let fallbackName = '';
  let fallbackProfile: string | undefined;

  for (const work of catalog.works) {
    const castHit = work.credits?.cast?.find((p) => p.id === personId);
    const crewHit = work.credits?.crew?.find((p) => p.id === personId);
    if (!castHit && !crewHit) continue;

    if (!fallbackName) fallbackName = castHit?.name || crewHit?.name || '';
    if (!fallbackProfile) fallbackProfile = castHit?.profilePath || crewHit?.profilePath;

    const card = buildCard(catalog, { kind: 'work', id: work.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;

    if (castHit) {
      credits.push({
        card,
        role: 'cast',
        label: castHit.character
          ? `${viewer.lang === 'de' ? 'als' : 'as'} ${castHit.character}`
          : (viewer.lang === 'de' ? 'Besetzung' : 'Cast'),
      });
    } else if (crewHit) {
      credits.push({
        card,
        role: 'crew',
        label: crewHit.job || crewHit.department || 'Crew',
      });
    }
  }

  if (!stored && credits.length === 0 && !fallbackName) return null;

  const person: Person = stored ?? {
    id: personId,
    name: fallbackName || `#${personId}`,
    profilePath: fallbackProfile,
    knownForDepartment: credits.some((c) => c.role === 'cast') ? 'Acting' : undefined,
  };
  return { person, credits };
}

export function getRelatedCardsFromCatalog(
  catalog: Catalog,
  viewer: Viewer,
  work: Work,
  buildCard: BuildCardFn,
  limit = 8,
): CardView[] {
  const workThemes = new Set(work.themes);
  const workGenres = new Set(work.genres ?? []);
  const workCountries = new Set(work.originCountries ?? []);
  const workPeople = new Set([
    ...(work.credits?.cast ?? []).map((p) => p.id),
    ...(work.credits?.crew ?? []).map((p) => p.id),
  ]);

  const scored: { card: CardView; score: number }[] = [];
  for (const candidate of catalog.works) {
    if (candidate.id === work.id) continue;
    const card = buildCard(catalog, { kind: 'work', id: candidate.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;

    let score = 0;
    for (const theme of candidate.themes) {
      if (workThemes.has(theme)) score += 4;
    }
    for (const genre of candidate.genres ?? []) {
      if (workGenres.has(genre)) score += 3;
    }
    if (candidate.kind === work.kind) score += 2;
    for (const country of candidate.originCountries ?? []) {
      if (workCountries.has(country)) score += 1.5;
    }
    const candidatePeople = [
      ...(candidate.credits?.cast ?? []).map((p) => p.id),
      ...(candidate.credits?.crew ?? []).map((p) => p.id),
    ];
    for (const id of candidatePeople) {
      if (workPeople.has(id)) score += 6;
    }
    scored.push({ card, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Date.parse(b.card.addedAt ?? '') - Date.parse(a.card.addedAt ?? ''),
  );

  return scored.slice(0, limit).map((entry) => entry.card);
}
