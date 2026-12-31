import type { Lang } from './types';
import type { CardView, LinkView } from './catalog';
import { audioSummary, qualityLabel, subtitlesLabel } from './countries';
import { t, watchButtonLabel } from './i18n';
import { formatAddedDate, formatTimeLeft, URGENT_MS } from './time';

export interface WatchLinkPayload {
  channel: string;
  broadcaster: string;
  url: string;
  watchLabel: string;
  endsAt?: string;
  exactEnd?: string;
  timeLeft: string;
  urgent: boolean;
  unverified: boolean;
  quality?: string;
  audio: string[];
  subtitles?: string;
}

export interface WatchEpisodePayload {
  code: string;
  season: number;
  episode: number;
  title: string;
  airDate?: string;
  links: WatchLinkPayload[];
}

export interface WatchPayload {
  kind: 'movie' | 'series';
  workId: string;
  title: string;
  href: string;
  channels: { channel: string; count: number }[];
  links: WatchLinkPayload[];
  episodes: WatchEpisodePayload[];
}

export function serializeWatchLink(view: LinkView, lang: Lang): WatchLinkPayload {
  const model = view.link;
  const quality = qualityLabel(model.technical?.quality) || undefined;
  const audio = audioSummary(model.technical, lang);
  const subtitles = subtitlesLabel(model.technical?.subtitles, lang) || undefined;
  const urgent = view.remainingMs !== null && view.remainingMs > 0 && view.remainingMs <= URGENT_MS;

  return {
    channel: model.channel,
    broadcaster: model.broadcaster,
    url: model.officialUrl,
    watchLabel: watchButtonLabel(lang, model.channel),
    endsAt: model.availability.endsAt,
    exactEnd: view.exactEnd ?? undefined,
    timeLeft: model.availability.endsAt ? formatTimeLeft(view.timeLeft, lang) : t(lang, 'endsUnknown'),
    urgent: urgent || view.timeLeft?.kind === 'underHour',
    unverified: view.unverified,
    quality,
    audio,
    subtitles,
  };
}

export function buildWatchPayload(card: CardView, lang: Lang): WatchPayload {
  const isSeries = card.targetKind === 'series';

  if (isSeries && card.episodeViews && card.episodeViews.length > 0) {
    const episodes: WatchEpisodePayload[] = card.episodeViews.map((ep) => ({
      code: ep.code,
      season: ep.season,
      episode: ep.episode,
      title: ep.title,
      airDate: ep.airDate ? formatAddedDate(ep.airDate, lang) : undefined,
      links: ep.links.map((view) => serializeWatchLink(view, lang)),
    }));

    const channels = (card.channelCoverage ?? []).map((cov) => ({
      channel: cov.channel,
      count: cov.episodeCount,
    }));

    return {
      kind: 'series',
      workId: card.workId,
      title: card.title,
      href: card.href,
      channels,
      links: [],
      episodes,
    };
  }

  return {
    kind: 'movie',
    workId: card.workId,
    title: card.title,
    href: card.href,
    channels: card.channelLabels.map((channel) => ({ channel, count: 1 })),
    links: card.eligibleLinks.map((view) => serializeWatchLink(view, lang)),
    episodes: [],
  };
}
