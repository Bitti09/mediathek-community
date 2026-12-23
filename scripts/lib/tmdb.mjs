/**
 * TMDB client shared by the admin Studio (admin/lib/tmdb.mjs re-exports this)
 * and the scripts that hydrate rows (tmdb-sync, Studio). Pure HTTP: reads
 * TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY from the env object passed in.
 */
export class TmdbError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'TmdbError';
    this.status = status;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function tmdbConfig(env = process.env) {
  const readToken = env.TMDB_READ_ACCESS_TOKEN?.trim();
  const apiKey = env.TMDB_API_KEY?.trim();
  return { configured: Boolean(readToken || apiKey), readToken, apiKey };
}

async function request(env, endpoint, params = {}) {
  const { readToken, apiKey } = tmdbConfig(env);
  if (!readToken && !apiKey) {
    throw new TmdbError(503, 'TMDB ist nicht konfiguriert. Setze TMDB_READ_ACCESS_TOKEN oder TMDB_API_KEY.');
  }
  const url = new URL(`https://api.themoviedb.org/3${endpoint}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  if (!readToken && apiKey) url.searchParams.set('api_key', apiKey);
  let response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        ...(readToken ? { Authorization: `Bearer ${readToken}` } : {}),
      },
    });
  } catch (error) {
    throw new TmdbError(502, `TMDB nicht erreichbar: ${error.message}`);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const hint = response.status === 401 ? ' TMDB-Key/Token prüfen.' : '';
    throw new TmdbError(502, `TMDB ${response.status} für ${endpoint}.${hint} ${body.slice(0, 160)}`.trim());
  }
  return response.json();
}

function pickTrailer(resultsByLanguage) {
  const candidates = [];
  const seen = new Set();
  for (const [queryLanguage, results] of resultsByLanguage) {
    for (const video of results ?? []) {
      if (video.site !== 'YouTube' || !video.key) continue;
      const type = String(video.type ?? '').toLowerCase();
      if (!['trailer', 'teaser'].includes(type)) continue;
      if (seen.has(video.key)) continue;
      seen.add(video.key);
      const lang = video.iso_639_1 ?? '';
      let score = 0;
      if (video.official) score += 100;
      if (type === 'trailer') score += 20;
      if (lang === 'de') score += 8;
      else if (lang === 'en') score += 6;
      else if (lang === queryLanguage) score += 3;
      candidates.push({ video, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0]?.video;
  if (!best) return null;
  return {
    provider: 'youtube',
    key: best.key,
    ...(best.iso_639_1 ? { language: best.iso_639_1 } : {}),
    official: Boolean(best.official),
  };
}

function yearOf(date) {
  if (typeof date !== 'string' || date.length < 4) return undefined;
  const year = Number(date.slice(0, 4));
  return Number.isFinite(year) && year > 1800 ? year : undefined;
}

function cleanText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

const CREW_PRIORITY = [
  'Director', 'Creator', 'Series Composition', 'Screenplay', 'Writer', 'Story',
  'Executive Producer', 'Producer', 'Director of Photography', 'Editor',
  'Original Music Composer', 'Music', 'Production Design', 'Costume Design',
  'Visual Effects Supervisor', 'Casting',
];

function crewRank(job) {
  const index = CREW_PRIORITY.indexOf(job);
  return index === -1 ? 999 : index;
}

function collectCredits(type, de, en) {
  const source = type === 'tv'
    ? (de.aggregate_credits ?? en.aggregate_credits ?? de.credits ?? en.credits)
    : (de.credits ?? en.credits);
  if (!source || typeof source !== 'object') return undefined;

  const castRaw = Array.isArray(source.cast) ? source.cast : [];
  const crewRaw = Array.isArray(source.crew) ? source.crew : [];

  const cast = castRaw
    .filter((p) => p && typeof p.id === 'number' && p.name)
    .slice()
    .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999))
    .slice(0, 10)
    .map((p) => {
      const roles = Array.isArray(p.roles)
        ? p.roles.slice().sort((a, b) => (b.episode_count ?? 0) - (a.episode_count ?? 0))
        : [];
      const character = (typeof p.character === 'string' && p.character.trim())
        ? p.character.trim()
        : String(roles.find((role) => role?.character)?.character ?? '').trim();
      return {
        id: p.id,
        name: p.name,
        ...(character ? { character: character.slice(0, 160) } : {}),
      };
    });

  const crewCandidates = [];
  for (const p of crewRaw) {
    if (!p || typeof p.id !== 'number' || !p.name) continue;
    if (Array.isArray(p.jobs) && p.jobs.length > 0) {
      const jobs = p.jobs
        .filter((entry) => entry && entry.job)
        .slice()
        .sort((a, b) => crewRank(a.job) - crewRank(b.job) || (b.episode_count ?? 0) - (a.episode_count ?? 0));
      const best = jobs[0];
      if (!best || crewRank(best.job) === 999) continue;
      crewCandidates.push({ id: p.id, name: p.name, job: best.job, department: p.department, rank: crewRank(best.job) });
    } else if (p.job) {
      const rank = crewRank(p.job);
      if (rank === 999) continue;
      crewCandidates.push({ id: p.id, name: p.name, job: p.job, department: p.department, rank });
    }
  }
  crewCandidates.sort((a, b) => a.rank - b.rank);
  const seen = new Set();
  const crew = [];
  for (const person of crewCandidates) {
    if (seen.has(person.id)) continue;
    seen.add(person.id);
    const entry = { id: person.id, name: person.name, job: person.job };
    if (person.department) entry.department = person.department;
    crew.push(entry);
    if (crew.length >= 10) break;
  }

  if (cast.length === 0 && crew.length === 0) return undefined;
  return {
    ...(cast.length > 0 ? { cast } : {}),
    ...(crew.length > 0 ? { crew } : {}),
  };
}

export async function searchTmdb(env, { type, query, year }) {
  if (!['movie', 'tv'].includes(type)) throw new TmdbError(400, 'type muss "movie" oder "tv" sein.');
  const q = String(query ?? '').trim();
  if (q.length < 2) throw new TmdbError(400, 'Suchbegriff benötigt mindestens zwei Zeichen.');
  const params = { query: q, language: 'de-DE', include_adult: 'false' };
  if (year) params[type === 'tv' ? 'first_air_date_year' : 'year'] = year;
  const data = await request(env, type === 'tv' ? '/search/tv' : '/search/movie', params);
  return (data.results ?? []).slice(0, 12).map((item) => ({
    id: item.id,
    type,
    title: item.title || item.name || '',
    originalTitle: item.original_title || item.original_name || '',
    year: (item.release_date || item.first_air_date || '').slice(0, 4) || null,
    overview: item.overview || '',
    posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w342${item.poster_path}` : null,
  }));
}

export async function fetchWorkEnrichment(env, type, id) {
  const endpoint = `/${type === 'tv' ? 'tv' : 'movie'}/${id}`;
  const appendToResponse = type === 'tv' ? 'videos,aggregate_credits,credits' : 'videos,credits';
  const [de, en] = await Promise.all([
    request(env, endpoint, { language: 'de-DE', append_to_response: appendToResponse }),
    request(env, endpoint, { language: 'en-US', append_to_response: appendToResponse }),
  ]);
  await sleep(20);
  const movie = type !== 'tv';
  const title = {};
  const deTitle = cleanText(movie ? de.title : de.name) ?? cleanText(movie ? de.original_title : de.original_name);
  const enTitle = cleanText(movie ? en.title : en.name) ?? cleanText(movie ? en.original_title : en.original_name);
  if (deTitle) title.de = deTitle;
  if (enTitle) title.en = enTitle;

  const description = {};
  if (cleanText(de.overview)) description.de = cleanText(de.overview);
  if (cleanText(en.overview)) description.en = cleanText(en.overview);

  const year = movie
    ? yearOf(de.release_date) ?? yearOf(en.release_date)
    : yearOf(de.first_air_date) ?? yearOf(en.first_air_date);
  const runtime = movie ? (de.runtime || en.runtime) : (de.episode_run_time?.[0] ?? en.episode_run_time?.[0]);
  const countries = (de.origin_country?.length ? de.origin_country : en.origin_country ?? []).map((code) => String(code).toUpperCase());
  const images = {};
  const poster = de.poster_path || en.poster_path;
  const backdrop = de.backdrop_path || en.backdrop_path;
  if (poster) images.posterPath = poster;
  if (backdrop) images.backdropPath = backdrop;
  const trailer = pickTrailer([
    ['de', de.videos?.results],
    ['en', en.videos?.results],
  ]);
  const credits = collectCredits(movie ? 'movie' : 'tv', de, en);
  return {
    tmdbType: movie ? 'movie' : 'tv',
    title,
    description,
    year,
    runtimeMinutes: runtime || undefined,
    originCountries: countries.length ? countries : undefined,
    images: Object.keys(images).length ? images : undefined,
    trailer: trailer ?? undefined,
    credits,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchEpisodeEnrichment(env, { seriesId, seasonNumber, episodeNumber }) {
  const endpoint = `/tv/${seriesId}/season/${seasonNumber}/episode/${episodeNumber}`;
  const [de, en] = await Promise.all([
    request(env, endpoint, { language: 'de-DE' }),
    request(env, endpoint, { language: 'en-US' }),
  ]);
  await sleep(20);
  const title = {};
  if (cleanText(de.name)) title.de = cleanText(de.name);
  if (cleanText(en.name)) title.en = cleanText(en.name);
  const description = {};
  if (cleanText(de.overview)) description.de = cleanText(de.overview);
  if (cleanText(en.overview)) description.en = cleanText(en.overview);
  const still = de.still_path || en.still_path;
  return {
    title,
    description,
    airDate: de.air_date || en.air_date || undefined,
    images: still ? { stillPath: still } : undefined,
    fetchedAt: new Date().toISOString(),
  };
}
