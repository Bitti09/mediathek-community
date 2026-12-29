export type Lang = 'de' | 'en';

export interface LocalizedText {
  de?: string;
  en?: string;
}

export type Theme = 'documentary' | 'music' | 'culture';

export type Quality = 'sd' | 'hd' | 'fullHd' | 'uhd';

export type AudioKind = 'original' | 'dubbed' | 'voice-over' | 'audio-description';

export interface AudioTrack {
  language: string;
  kind: AudioKind;
  /** Raw broadcaster audio tag (e.g. "VO" = original version). */
  sourceTag?: string;
}

export interface Technical {
  quality?: Quality;
  audio?: AudioTrack[];
  subtitles?: string[];
}

export interface Availability {
  endsAt?: string;
  declaredEnd?: string;
  timezone?: string;
  regionMode?: 'only' | 'except' | 'all' | 'unknown';
  regions?: string[];
  reachable?: boolean;
  state?: 'active' | 'ended' | 'unverified';
  observedAt?: string;
}

export interface Images {
  backdropPath?: string;
  posterPath?: string;
  stillPath?: string;
}

export interface TrailerRef {
  provider: string;
  key: string;
  name?: string;
  type?: string;
  language?: string;
  official?: boolean;
}

export interface TmdbMovieRef {
  type: 'movie';
  id: number;
  matchedBy?: string;
  fetchedAt?: string;
}

export interface TmdbTvRef {
  type: 'tv';
  id: number;
  matchedBy?: string;
  fetchedAt?: string;
}

export type TmdbRef = TmdbMovieRef | TmdbTvRef;

export interface TmdbEpisodeRef {
  type: 'tv';
  seriesId: number;
  seasonNumber: number;
  episodeNumber: number;
  fetchedAt?: string;
}

export interface CreditPerson {
  id: number;
  name: string;
  /** Cast only: character or role name. */
  character?: string;
  /** Crew only: job title and department as returned by TMDB. */
  job?: string;
  department?: string;
  profilePath?: string;
}

export interface Credits {
  cast?: CreditPerson[];
  crew?: CreditPerson[];
}

export interface Person {
  id: number;
  name: string;
  biography?: LocalizedText;
  birthday?: string;
  deathday?: string;
  placeOfBirth?: string;
  knownForDepartment?: string;
  profilePath?: string;
  imdbId?: string;
  homepage?: string;
  tmdbFetchedAt?: string;
}

export interface Work {
  id: string;
  kind: 'movie' | 'series';
  title: LocalizedText;
  description?: LocalizedText;
  year?: number;
  firstAirYear?: number;
  totalSeasons?: number;
  totalEpisodes?: number;
  ageRating?: string;
  runtimeMinutes?: number;
  themes: Theme[];
  genres?: string[];
  tags?: string[];
  originCountries: string[];
  highlight?: number;
  addedAt: string;
  tmdb?: TmdbRef;
  images?: Images;
  trailer?: TrailerRef;
  trailers?: TrailerRef[];
  credits?: Credits;
  broadcasterSeriesIds?: Record<string, string>;
}

export interface Episode {
  id: string;
  seriesId: string;
  season: number;
  episode: number;
  title: LocalizedText;
  description?: LocalizedText;
  airDate?: string;
  addedAt?: string;
  tmdb?: TmdbEpisodeRef;
  images?: Images;
  trailer?: TrailerRef;
}

export type LinkTargetKind = 'movie' | 'episode';

export interface LinkTarget {
  kind: LinkTargetKind;
  id: string;
}

export interface Link {
  id: string;
  broadcaster: string;
  channel: string;
  sourceId: string;
  officialUrl: string;
  target: LinkTarget;
  firstSeenAt?: string;
  availability: Availability;
  technical?: Technical;
}

export type CollectionTargetKind = 'work' | 'episode';

export interface CollectionItem {
  target: {
    kind: CollectionTargetKind;
    id: string;
  };
  note?: LocalizedText;
}

export interface CollectionActiveWindow {
  from: string;
  until: string;
}

export interface Collection {
  id: string;
  title: LocalizedText;
  description?: LocalizedText;
  active?: CollectionActiveWindow;
  coverTarget?: {
    kind: CollectionTargetKind;
    id: string;
  };
  items: CollectionItem[];
}

export interface PageConfig {
  rows: string[];
}

export interface LiveEntry {
  id: string;
  broadcaster: string;
  channel: string;
  topics?: string[];
  language?: string;
  originCountry?: string;
  officialUrl: string;
  availability: Availability;
}
