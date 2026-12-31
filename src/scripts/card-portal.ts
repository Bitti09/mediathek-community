import type { WatchPayload } from '../lib/watch-modal';
import { escapeHtml, fineHoverQuery, getLang, safeHref, updateCountdowns } from './dom-utils';

interface PreviewTableLink {
  channel: string;
  episodeLabel: string | null;
  endsAt: string | null;
  timeLeft: string;
  urgent: boolean;
  soon?: boolean;
}

interface PreviewSeriesCoverage {
  channel: string;
  episodeCount: number;
  episodeRange: string | null;
  endsAt: string | null;
  timeLeft: string;
  urgent: boolean;
  soon?: boolean;
}

interface CardPreviewData {
  workId: string;
  title: string;
  seriesTitle: string | null;
  episodeShort: string | null;
  href: string;
  image: string | null;
  year: number | null;
  runtime: string | null;
  themes: string[];
  description: string;
  primaryUrl: string | null;
  primaryChannel: string | null;
  primaryWatchLabel: string | null;
  primaryRegionEligible?: boolean;
  primaryRegions?: string[];
  availableCountries?: string[];
  watchPayload: WatchPayload | null;
  trailer: { provider: string; key: string } | null;
  trailers?: Array<{ provider: string; key: string; name?: string; type?: string; language?: string; official?: boolean }> | null;
  badge: { channel: string; endsAt: string; timeLeft: string; urgent: boolean; soon?: boolean } | null;
  seriesCoverage: PreviewSeriesCoverage[] | null;
  extraSeriesChannels: number;
  tableLinks: PreviewTableLink[] | null;
  extraTableLinks: number;
}

interface PreviewLabels {
  details: string;
  watchShort: string;
  trailer: string;
  tableChannel: string;
  tableEpisodes: string;
  tableTime: string;
  tableUnknown: string;
  channelsCount: string;
  episodesShort: string;
  episodeShortCount: string;
  onlyIn: string;
  onlyPlayableIn: string;
  notAvailableInRegion: string;
}

const PORTAL_FLAGS: Record<string, string> = {
  DE: '<rect width="18" height="4" fill="#111"/><rect y="4" width="18" height="4" fill="#d00"/><rect y="8" width="18" height="4" fill="#ffce00"/>',
  AT: '<rect width="18" height="4" fill="#c8102e"/><rect y="4" width="18" height="4" fill="#fff"/><rect y="8" width="18" height="4" fill="#c8102e"/>',
  CH: '<rect width="18" height="12" fill="#d52b1e"/><rect x="8" y="3" width="2" height="6" fill="#fff"/><rect x="6" y="5" width="6" height="2" fill="#fff"/>',
  FR: '<rect width="6" height="12" fill="#0055a4"/><rect x="6" width="6" height="12" fill="#fff"/><rect x="12" width="6" height="12" fill="#ef4135"/>',
  IT: '<rect width="6" height="12" fill="#009246"/><rect x="6" width="6" height="12" fill="#fff"/><rect x="12" width="6" height="12" fill="#ce2b37"/>',
  BE: '<rect width="6" height="12" fill="#111"/><rect x="6" width="6" height="12" fill="#fdda24"/><rect x="12" width="6" height="12" fill="#ef3340"/>',
  ES: '<rect width="18" height="3" fill="#aa151b"/><rect y="3" width="18" height="6" fill="#f1bf00"/><rect y="9" width="18" height="3" fill="#aa151b"/>',
  PL: '<rect width="18" height="6" fill="#fff"/><rect y="6" width="18" height="6" fill="#dc143c"/>',
  CZ: '<rect width="18" height="6" fill="#fff"/><rect y="6" width="18" height="6" fill="#d7141a"/><path d="M0 0 8 6 0 12Z" fill="#11457e"/>',
  NL: '<rect width="18" height="4" fill="#ae1c28"/><rect y="4" width="18" height="4" fill="#fff"/><rect y="8" width="18" height="4" fill="#21468b"/>',
  SE: '<rect width="18" height="12" fill="#006aa7"/><rect x="5" width="2.2" height="12" fill="#fecc02"/><rect y="4.9" width="18" height="2.2" fill="#fecc02"/>',
  DK: '<rect width="18" height="12" fill="#c60c30"/><rect x="5" width="2.2" height="12" fill="#fff"/><rect y="4.9" width="18" height="2.2" fill="#fff"/>',
  NO: '<rect width="18" height="12" fill="#ba0c2f"/><rect x="4.6" width="3" height="12" fill="#fff"/><rect y="4.5" width="18" height="3" fill="#fff"/><rect x="5.4" width="1.4" height="12" fill="#00205b"/><rect y="5.3" width="18" height="1.4" fill="#00205b"/>',
  FI: '<rect width="18" height="12" fill="#fff"/><rect x="5" width="2.2" height="12" fill="#003580"/><rect y="4.9" width="18" height="2.2" fill="#003580"/>',
  IS: '<rect width="18" height="12" fill="#02529c"/><rect x="4.8" width="2.8" height="12" fill="#fff"/><rect y="4.6" width="18" height="2.8" fill="#fff"/><rect x="5.5" width="1.4" height="12" fill="#dc1e35"/><rect y="5.3" width="18" height="1.4" fill="#dc1e35"/>',
  IE: '<rect width="6" height="12" fill="#169b62"/><rect x="6" width="6" height="12" fill="#fff"/><rect x="12" width="6" height="12" fill="#ff883e"/>',
  PT: '<rect width="7.2" height="12" fill="#046a38"/><rect x="7.2" width="10.8" height="12" fill="#da291c"/><circle cx="7.2" cy="6" r="2.1" fill="#ffe000"/><circle cx="7.2" cy="6" r="1.1" fill="#fff"/>',
  GB: '<rect width="18" height="12" fill="#012169"/><path d="M0 0 18 12M18 0 0 12" stroke="#fff" stroke-width="2.2"/><path d="M0 0 18 12M18 0 0 12" stroke="#c8102e" stroke-width="1"/><path d="M9 0v12M0 6h18" stroke="#fff" stroke-width="3.2"/><path d="M9 0v12M0 6h18" stroke="#c8102e" stroke-width="1.8"/>',
  US: '<rect width="18" height="12" fill="#fff"/><g fill="#b22234"><rect width="18" height="1.4"/><rect y="2.8" width="18" height="1.4"/><rect y="5.6" width="18" height="1.4"/><rect y="8.4" width="18" height="1.4"/><rect y="11.2" width="18" height="0.8"/></g><rect width="8" height="6.4" fill="#3c3b6e"/>',
  EU: '<rect width="18" height="12" fill="#003399"/><circle cx="9" cy="2.4" r="0.55" fill="#ffd34d"/><circle cx="11.1" cy="3.0" r="0.55" fill="#ffd34d"/><circle cx="12.5" cy="4.7" r="0.55" fill="#ffd34d"/><circle cx="13.0" cy="6.7" r="0.55" fill="#ffd34d"/><circle cx="12.3" cy="8.6" r="0.55" fill="#ffd34d"/><circle cx="10.8" cy="10.0" r="0.55" fill="#ffd34d"/><circle cx="9" cy="10.5" r="0.55" fill="#ffd34d"/><circle cx="7.2" cy="10.0" r="0.55" fill="#ffd34d"/><circle cx="5.7" cy="8.6" r="0.55" fill="#ffd34d"/><circle cx="5.0" cy="6.7" r="0.55" fill="#ffd34d"/><circle cx="5.5" cy="4.7" r="0.55" fill="#ffd34d"/><circle cx="6.9" cy="3.0" r="0.55" fill="#ffd34d"/>',
};

function renderFlagSvg(code: string): string {
  const inner = PORTAL_FLAGS[code] ?? `<rect width="18" height="12" fill="#24343a"/><text x="9" y="8.2" text-anchor="middle" font-size="5.2" font-family="system-ui, sans-serif" font-weight="700" fill="#f4eee4">${escapeHtml(code.slice(0, 2))}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 12" class="h-2.5 w-auto shrink-0 rounded-[2px] ring-1 ring-white/15" aria-hidden="true">${inner}</svg>`;
}

export function initCardPortal(
  signal: AbortSignal,
  openWatchModal: (payload: WatchPayload) => void,
): () => void {
  const portal = document.getElementById('card-preview-portal');
  const previewLabelsEl = document.getElementById('card-preview-labels');
  if (!portal || !previewLabelsEl) return () => {};

  const labels: PreviewLabels = JSON.parse(previewLabelsEl.textContent || '{}');
  let hoverTimer: number | undefined;
  let closeTimer: number | undefined;
  let openRaf = 0;
  let activeCard: HTMLElement | null = null;
  let activeWatchPayload: WatchPayload | null = null;

  const clearTimers = () => {
    if (hoverTimer !== undefined) {
      window.clearTimeout(hoverTimer);
      hoverTimer = undefined;
    }
    if (closeTimer !== undefined) {
      window.clearTimeout(closeTimer);
      closeTimer = undefined;
    }
    if (openRaf) {
      window.cancelAnimationFrame(openRaf);
      openRaf = 0;
    }
  };

  const hidePortal = () => {
    clearTimers();
    activeCard = null;
    portal.dataset.open = 'false';
  };

  const scheduleClose = () => {
    if (closeTimer !== undefined) window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(hidePortal, 220);
  };

  const renderRegionsBadge = (codes?: string[]) => {
    if (!codes || codes.length === 0) return '';
    const normalized = Array.from(new Set(codes.map((c) => c.trim().toUpperCase()).filter((c) => c && c !== 'XX')));
    if (normalized.length === 0) return '';
    const shown = normalized.slice(0, 3);
    const extra = Math.max(0, normalized.length - shown.length);
    const label = getLang() === 'de'
      ? `Abspielbar in: ${normalized.join(', ')}`
      : `Playable in: ${normalized.join(', ')}`;
    return `<span class="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/65 px-2 py-1 text-white/90 backdrop-blur-md" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" class="h-2.5 w-2.5 shrink-0" aria-hidden="true"><path d="M2.2 1.2v9.6L10.6 6 2.2 1.2Z" fill="currentColor"/></svg>
      <span class="inline-flex items-center gap-1">${shown.map(renderFlagSvg).join('')}</span>
      ${extra > 0 ? `<span class="text-[0.58rem] font-semibold text-white/75">+${extra}</span>` : ''}
    </span>`;
  };

  const renderPortal = (data: CardPreviewData, prevImgSrc?: string | null) => {
    activeWatchPayload = data.watchPayload;

    const metaBits = [
      data.year ? String(data.year) : null,
      data.runtime,
      ...data.themes.slice(0, 2),
    ].filter(Boolean) as string[];

    const shouldCrossfade = Boolean(prevImgSrc && data.image && prevImgSrc !== data.image);
    const imageHtml = data.image
      ? shouldCrossfade
        ? `<img src="${escapeHtml(prevImgSrc!)}" alt="" data-portal-prev-img class="absolute inset-0 h-full w-full object-cover object-center" aria-hidden="true" />
           <img src="${escapeHtml(data.image)}" alt="" data-portal-new-img class="portal-img-fade absolute inset-0 h-full w-full object-cover object-center opacity-0" data-vt-artwork="${escapeHtml(data.workId)}" data-vt-layout="landscape" />`
        : `<img src="${escapeHtml(data.image)}" alt="" class="h-full w-full object-cover object-center" data-vt-artwork="${escapeHtml(data.workId)}" data-vt-layout="landscape" />`
      : `<div class="media-card-art flex h-full w-full items-center justify-center"><span class="text-xs font-semibold uppercase tracking-widest text-white/55">${escapeHtml(data.title)}</span></div>`;

    const renderPrimaryButton = () => {
      if (data.watchPayload) {
        return `<button type="button" data-portal-watch-modal
            class="btn-nf-play inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.76rem] font-bold">
            <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
            <span>${escapeHtml(labels.watchShort)}</span>
            <svg viewBox="0 0 24 24" class="h-3.5 w-3.5 opacity-65" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5.5 9.5 6.5 6.5 6.5-6.5"/></svg>
          </button>`;
      }
      if (!data.primaryUrl) return '';
      if (data.primaryRegionEligible === false) {
        const regions = Array.from(
          new Set((data.primaryRegions ?? data.availableCountries ?? []).map((c) => c.trim().toUpperCase()).filter((c) => c && c !== 'XX')),
        );
        const shown = regions.slice(0, 3);
        const extra = Math.max(0, regions.length - shown.length);
        const onlyIn = labels.onlyIn;
        const tip = regions.length > 0
          ? labels.onlyPlayableIn.replace('{countries}', regions.join(', '))
          : labels.notAvailableInRegion;
        return `<div class="inline-flex" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">
            <span class="flex h-9 cursor-not-allowed items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-white/25 bg-[#121620]/82 px-3.5 text-[0.68rem] font-semibold text-white/95 backdrop-blur-sm">
              <svg viewBox="0 0 24 24" class="h-3 w-3 shrink-0" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
              <span>${escapeHtml(onlyIn)}</span>
              ${shown.map(renderFlagSvg).join('')}
              ${shown.length === 1 ? `<span>${escapeHtml(shown[0])}</span>` : ''}
              ${extra > 0 ? `<span class="text-[0.6rem] text-white/75">+${extra}</span>` : ''}
            </span>
          </div>`;
      }
      if (document.getElementById('demo-link-dialog')) {
        return `<button type="button" data-demo-watch
                data-stat-channel="${escapeHtml(data.primaryChannel ?? '')}"
                class="btn-nf-play inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.76rem] font-bold">
                <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
                <span>${escapeHtml(labels.watchShort)}</span>
                <svg viewBox="0 0 24 24" class="h-3 w-3 opacity-60" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>
              </button>`;
      }
      return `<a href="${escapeHtml(safeHref(data.primaryUrl))}" target="_blank" rel="noopener noreferrer"
              data-stat-watch-type="work"
              data-stat-watch-id="${escapeHtml(data.workId)}"
              data-stat-channel="${escapeHtml(data.primaryChannel ?? '')}"
              class="btn-nf-play inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.76rem] font-bold"
              title="${escapeHtml(data.primaryWatchLabel ?? labels.watchShort)}">
              <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
              <span>${escapeHtml(labels.watchShort)}</span>
              <svg viewBox="0 0 24 24" class="h-3 w-3 opacity-60" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>
            </a>`;
    };
    const primaryBtn = renderPrimaryButton();

    const trailerBtn = data.trailer && data.trailer.provider === 'youtube'
      ? `<button type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/25 bg-white/[0.06] px-3 text-[0.74rem] font-semibold text-white transition-colors hover:border-white/70 hover:bg-white/15"
            data-trailer-open
            data-trailer-provider="${escapeHtml(data.trailer.provider)}"
            data-trailer-key="${escapeHtml(data.trailer.key)}"
            ${data.trailers && data.trailers.length > 0 ? `data-trailer-list="${escapeHtml(JSON.stringify(data.trailers))}"` : ''}
            data-trailer-title="${escapeHtml(data.title)}">
            <svg viewBox="0 0 24 24" class="h-3 w-3" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
            <span>${escapeHtml(labels.trailer)}</span>
          </button>`
      : '';

    const detailsBtn = `<a href="${escapeHtml(safeHref(data.href))}"
          class="ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/30 bg-white/[0.06] text-white transition-colors hover:border-white hover:bg-white/15"
          title="${escapeHtml(labels.details)}"
          aria-label="${escapeHtml(`${data.title} — ${labels.details}`)}">
          <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 10.5v7"/><path d="M12 6.5h.01"/></svg>
        </a>`;

    let bodyHtml = '';
    if (data.seriesCoverage && data.seriesCoverage.length > 0) {
      const rows = data.seriesCoverage
        .map((row) => {
          const timeColor = !row.endsAt
            ? 'text-white/55'
            : row.urgent
              ? 'text-error font-bold'
              : row.soon
                ? 'text-warning font-bold'
                : 'text-white/75';
          const timeAttr = row.endsAt ? ` data-ends-at="${escapeHtml(row.endsAt)}"` : '';
          const epCountText = row.episodeCount === 1
            ? labels.episodeShortCount.replace('{count}', '1')
            : labels.episodesShort.replace('{count}', String(row.episodeCount));
          return `
            <tr class="border-t border-white/[0.07]">
              <td class="truncate px-2.5 py-1.5 text-left font-semibold text-white/95">${escapeHtml(row.channel)}</td>
              <td class="truncate px-2 py-1.5 text-left text-white/60">${escapeHtml(epCountText)}</td>
              <td class="truncate px-2.5 py-1.5 text-right tabular-nums ${timeColor}"><span${timeAttr}>${escapeHtml(row.timeLeft)}</span></td>
            </tr>`;
        })
        .join('');

      const extraBadge = data.extraSeriesChannels > 0
        ? `<span class="rounded bg-white/10 px-1.5 py-0.5 text-[0.6rem] font-semibold text-white/70">+${data.extraSeriesChannels}</span>`
        : '';

      bodyHtml = `
        <div class="mt-2.5 overflow-hidden rounded-md border border-white/10 bg-[#121212]">
          <table class="w-full table-fixed border-collapse text-[0.69rem] leading-tight">
            <colgroup><col class="w-[38%]" /><col class="w-[28%]" /><col class="w-[34%]" /></colgroup>
            <thead>
              <tr class="text-[0.55rem] uppercase tracking-[0.12em] text-white/60">
                <th class="px-2.5 pb-1 pt-1.5 text-left font-bold">${escapeHtml(labels.tableChannel)} ${extraBadge}</th>
                <th class="px-2 pb-1 pt-1.5 text-left font-bold">${escapeHtml(labels.tableEpisodes)}</th>
                <th class="px-2.5 pb-1 pt-1.5 text-right font-bold">${escapeHtml(labels.tableTime)}</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    } else if (data.tableLinks && data.tableLinks.length >= 2) {
      const rows = data.tableLinks
        .map((row) => {
          const timeColor = !row.endsAt
            ? 'text-white/55'
            : row.urgent
              ? 'text-error font-bold'
              : row.soon
                ? 'text-warning font-bold'
                : 'text-white/75';
          const timeAttr = row.endsAt ? ` data-ends-at="${escapeHtml(row.endsAt)}"` : '';
          const epTag = row.episodeLabel
            ? `<span class="ml-1.5 font-mono text-[0.6rem] text-white/60">${escapeHtml(row.episodeLabel)}</span>`
            : '';
          return `
            <tr class="border-t border-white/[0.07]">
              <td class="truncate px-2.5 py-1.5 text-left font-semibold text-white/95">${escapeHtml(row.channel)}${epTag}</td>
              <td class="truncate px-2.5 py-1.5 text-right tabular-nums ${timeColor}"><span${timeAttr}>${escapeHtml(row.timeLeft)}</span></td>
            </tr>`;
        })
        .join('');

      const extraBadge = data.extraTableLinks > 0
        ? `<span class="rounded bg-white/10 px-1.5 py-0.5 text-[0.6rem] font-semibold text-white/70">+${data.extraTableLinks}</span>`
        : '';

      bodyHtml = `
        <div class="mt-2.5 overflow-hidden rounded-md border border-white/10 bg-[#121212]">
          <table class="w-full table-fixed border-collapse text-[0.7rem] leading-tight">
            <colgroup><col class="w-[58%]" /><col class="w-[42%]" /></colgroup>
            <thead>
              <tr class="text-[0.56rem] uppercase tracking-[0.12em] text-white/60">
                <th class="px-2.5 pb-1 pt-1.5 text-left font-bold">${escapeHtml(labels.tableChannel)} ${extraBadge}</th>
                <th class="px-2.5 pb-1 pt-1.5 text-right font-bold">${escapeHtml(labels.tableTime)}</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    } else {
      const badgeStyle = data.badge?.urgent
        ? 'bg-error/15 text-error ring-1 ring-error/40'
        : data.badge?.soon
          ? 'bg-warning/15 text-warning ring-1 ring-warning/35'
          : 'bg-white/10 text-white/85 ring-1 ring-white/15';
      const singleBadge = data.badge
        ? `<div class="mt-2 inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[0.68rem] font-bold ${badgeStyle}">
             <span>${escapeHtml(data.badge.channel)}</span>
             <span>·</span>
             <span data-ends-at="${escapeHtml(data.badge.endsAt)}">${escapeHtml(data.badge.timeLeft)}</span>
           </div>`
        : data.primaryChannel
          ? `<div class="mt-2 inline-flex items-center rounded bg-white/10 px-2 py-0.5 text-[0.66rem] font-semibold text-white/85">${escapeHtml(data.primaryChannel)}</div>`
          : '';

      const desc = data.description
        ? `<p class="mt-2 line-clamp-2 text-[0.76rem] leading-relaxed text-white/70">${escapeHtml(data.description)}</p>`
        : '';

      bodyHtml = `${singleBadge}${desc}`;
    }

    const regionsBadgeHtml = renderRegionsBadge(data.availableCountries);

    portal.innerHTML = `
      <a href="${escapeHtml(safeHref(data.href))}" class="relative block aspect-video w-full overflow-hidden bg-[#0b0b0b]">
        ${imageHtml}
        <div class="card-scrim pointer-events-none absolute inset-0"></div>
        ${regionsBadgeHtml}
        <div class="pointer-events-none absolute inset-x-3 bottom-2.5">
          ${data.seriesTitle ? `<p class="truncate text-[0.6rem] font-bold uppercase tracking-[0.12em] text-white/70">${escapeHtml(data.seriesTitle)}${data.episodeShort ? ` · ${escapeHtml(data.episodeShort)}` : ''}</p>` : ''}
          <p class="line-clamp-1 font-display text-[1.05rem] font-extrabold leading-tight tracking-[-0.015em] text-white drop-shadow">${escapeHtml(data.title)}</p>
        </div>
      </a>
      <div class="portal-body-swap p-3.5">
        <div class="flex items-center gap-2">
          ${primaryBtn}
          ${trailerBtn}
          ${detailsBtn}
        </div>
        ${metaBits.length > 0 ? `<p class="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.72rem] font-medium text-white/65">${metaBits.map((bit, i) => `${i > 0 ? '<span class="text-white/30">•</span>' : ''}<span>${escapeHtml(bit)}</span>`).join('')}</p>` : ''}
        ${bodyHtml}
      </div>
    `;
    updateCountdowns(portal);
  };

  portal.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-portal-watch-modal]');
    if (!btn || !activeWatchPayload) return;
    event.preventDefault();
    openWatchModal(activeWatchPayload);
  });

  const openForCard = (card: HTMLElement) => {
    if (!fineHoverQuery.matches || window.innerWidth < 768) return;
    const raw = card.dataset.preview;
    if (!raw) return;

    let data: CardPreviewData;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    const anchor = card.querySelector<HTMLElement>('a') ?? card;
    const rect = anchor.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    if (openRaf) window.cancelAnimationFrame(openRaf);

    const wasOpen = portal.dataset.open === 'true';
    const portalWidth = Math.min(352, window.innerWidth - 32);
    const margin = 16;
    const row = card.closest<HTMLElement>('[data-row]');
    const prevPaddle = row?.querySelector<HTMLButtonElement>('[data-row-prev]:not(:disabled)');
    const nextPaddle = row?.querySelector<HTMLButtonElement>('[data-row-next]:not(:disabled)');
    const minLeft = prevPaddle && prevPaddle.offsetParent !== null
      ? Math.max(margin, Math.min(Math.floor(rect.left), Math.ceil(prevPaddle.getBoundingClientRect().left + prevPaddle.getBoundingClientRect().width / 2)))
      : margin;
    const maxRight = nextPaddle && nextPaddle.offsetParent !== null
      ? Math.min(window.innerWidth - margin, Math.max(Math.ceil(rect.right), Math.floor(nextPaddle.getBoundingClientRect().right - nextPaddle.getBoundingClientRect().width / 2)))
      : window.innerWidth - margin;
    const idealLeft = rect.left + rect.width / 2 - portalWidth / 2;
    const maxLeft = Math.max(minLeft, maxRight - portalWidth);
    const left = Math.max(minLeft, Math.min(idealLeft, maxLeft));
    const originX = Math.max(12, Math.min(88, Math.round(((rect.left + rect.width / 2 - left) / portalWidth) * 100)));

    if (wasOpen) {
      const prevImgEl = portal.querySelector<HTMLImageElement>('img[data-vt-artwork], img[data-portal-new-img]');
      const prevImgSrc = prevImgEl?.getAttribute('src') ?? null;

      portal.style.width = `${portalWidth}px`;
      portal.style.transformOrigin = `${originX}% 18%`;
      portal.style.left = `${Math.round(left)}px`;
      const prevBody = portal.querySelector<HTMLElement>('.portal-body-swap');
      if (prevBody) prevBody.style.opacity = '0.2';

      activeCard = card;
      window.setTimeout(() => {
        if (activeCard !== card) return;
        renderPortal(data, prevImgSrc);
        const nextImg = portal.querySelector<HTMLImageElement>('[data-portal-new-img]');
        const prevImg = portal.querySelector<HTMLImageElement>('[data-portal-prev-img]');
        if (nextImg) {
          const reveal = () => {
            if (activeCard !== card) return;
            window.requestAnimationFrame(() => {
              nextImg.style.opacity = '1';
              window.setTimeout(() => prevImg?.remove(), 300);
            });
          };
          if (nextImg.complete) reveal();
          else nextImg.addEventListener('load', reveal, { once: true });
        }
        const portalHeight = portal.offsetHeight || 340;
        const minTop = 76;
        let top = rect.top - 22;
        if (top + portalHeight > window.innerHeight - margin) {
          top = window.innerHeight - portalHeight - margin;
        }
        portal.style.top = `${Math.round(Math.max(minTop, top))}px`;
        const nextBody = portal.querySelector<HTMLElement>('.portal-body-swap');
        if (nextBody) {
          nextBody.style.opacity = '0.2';
          openRaf = window.requestAnimationFrame(() => {
            openRaf = 0;
            if (activeCard !== card) return;
            nextBody.style.opacity = '1';
          });
        }
      }, 60);
      return;
    }

    portal.style.transition = 'none';
    portal.dataset.open = 'false';

    renderPortal(data);

    portal.style.width = `${portalWidth}px`;
    portal.style.transformOrigin = `${originX}% 18%`;

    const portalHeight = portal.offsetHeight || 340;
    const minTop = 76;
    let top = rect.top - 22;
    if (top + portalHeight > window.innerHeight - margin) {
      top = window.innerHeight - portalHeight - margin;
    }
    top = Math.max(minTop, top);

    portal.style.left = `${Math.round(left)}px`;
    portal.style.top = `${Math.round(top)}px`;

    portal.style.transform = 'translate3d(0, 4px, 0) scale(0.94)';
    portal.style.opacity = '0';
    void portal.offsetHeight;

    activeCard = card;
    openRaf = window.requestAnimationFrame(() => {
      if (activeCard !== card) return;
      portal.style.transition = '';
      openRaf = window.requestAnimationFrame(() => {
        openRaf = 0;
        if (activeCard !== card) return;
        portal.style.transform = '';
        portal.style.opacity = '';
        portal.dataset.open = 'true';
      });
    });
  };

  const isCardMostlyVisible = (card: HTMLElement): boolean => {
    const scroller = card.closest<HTMLElement>('[data-row-scroller]');
    if (!scroller) return true;
    const sRect = scroller.getBoundingClientRect();
    const cs = window.getComputedStyle(scroller);
    const padLeft = parseFloat(cs.paddingLeft || '0') || 0;
    const padRight = parseFloat(cs.paddingRight || '0') || 0;
    const contentLeft = sRect.left + padLeft;
    const contentRight = sRect.right - padRight;
    const cRect = card.getBoundingClientRect();
    if (cRect.width <= 0) return false;
    const visibleWidth = Math.min(cRect.right, contentRight) - Math.max(cRect.left, contentLeft);
    return visibleWidth >= cRect.width * 0.75;
  };

  document.querySelectorAll<HTMLElement>('[data-media-card]').forEach((card) => {
    card.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse' || !fineHoverQuery.matches || window.innerWidth < 768) return;
      clearTimers();
      if (!isCardMostlyVisible(card)) {
        hidePortal();
        return;
      }
      if (activeCard === card && portal.dataset.open === 'true') return;
      const delay = portal.dataset.open === 'true' ? 40 : 160;
      hoverTimer = window.setTimeout(() => openForCard(card), delay);
    });

    card.addEventListener('pointerleave', () => {
      if (hoverTimer !== undefined) {
        window.clearTimeout(hoverTimer);
        hoverTimer = undefined;
      }
      if (activeCard === card) scheduleClose();
    });
  });

  portal.addEventListener('pointerenter', () => {
    if (closeTimer !== undefined) {
      window.clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  });
  portal.addEventListener('pointerleave', scheduleClose);

  window.addEventListener('scroll', hidePortal, { passive: true, signal });
  window.addEventListener('resize', hidePortal, { passive: true, signal });
  document.querySelectorAll<HTMLElement>('[data-row-scroller]').forEach((scroller) => {
    scroller.addEventListener('scroll', hidePortal, { passive: true });
  });
  document.querySelectorAll<HTMLElement>('[data-row-prev], [data-row-next]').forEach((paddle) => {
    paddle.addEventListener('pointerenter', hidePortal);
    paddle.addEventListener('click', hidePortal);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && portal.dataset.open === 'true') hidePortal();
  }, { signal });

  return hidePortal;
}
