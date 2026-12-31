import type { WatchEpisodePayload, WatchLinkPayload, WatchPayload } from '../lib/watch-modal';
import { escapeHtml, safeHref, updateCountdowns } from './dom-utils';

interface WatchDialogLabels {
  eyebrow: string;
  close: string;
  watchShort: string;
  fullDetails: string;
  allChannels: string;
  allSeasons: string;
  seasonNumber: string;
  endsOn: string;
  endsUnknown: string;
  unverifiedNote: string;
  quality: string;
  audio: string;
  subtitles: string;
  episodesShort: string;
  episodeShortCount: string;
}

export function initWatchDialog(
  signal: AbortSignal,
  beforeOpen: () => void,
): (payload: WatchPayload) => void {
  const watchDialog = document.getElementById('watch-dialog') as HTMLDialogElement | null;
  const watchLabelsEl = document.getElementById('watch-dialog-labels');
  if (!watchDialog || !watchLabelsEl) return () => {};

  const wLabels: WatchDialogLabels = JSON.parse(watchLabelsEl.textContent || '{}');
  const titleEl = watchDialog.querySelector<HTMLElement>('[data-watch-title]');
  const controlsEl = watchDialog.querySelector<HTMLElement>('[data-watch-controls]');
  const bodyEl = watchDialog.querySelector<HTMLElement>('[data-watch-body]');
  const detailsLink = watchDialog.querySelector<HTMLAnchorElement>('[data-watch-details]');
  const closeBtn = watchDialog.querySelector<HTMLButtonElement>('[data-watch-close]');

  let currentPayload: WatchPayload | null = null;
  let activeChannel = 'all';
  let activeSeason = 'all';

  const closeWatch = () => {
    if (typeof watchDialog.close === 'function') watchDialog.close();
    else watchDialog.removeAttribute('open');
  };

  const renderMovieLinks = (links: WatchLinkPayload[]) => {
    return `<div class="grid gap-2.5">${links
      .map((link) => {
        const badgeClass = link.urgent
          ? 'bg-warning/15 text-warning ring-1 ring-warning/40'
          : 'bg-white/[0.07] text-white/75 ring-1 ring-white/10';
        const techBits = [
          link.quality ? `<span class="rounded bg-white/[0.06] px-1.5 py-0.5 font-semibold text-white/80">${escapeHtml(link.quality)}</span>` : '',
          link.audio.length > 0 ? `<span class="text-white/60">${escapeHtml(link.audio.join(' · '))}</span>` : '',
          link.subtitles ? `<span class="text-white/65">${escapeHtml(wLabels.subtitles)}: ${escapeHtml(link.subtitles)}</span>` : '',
        ].filter(Boolean).join('<span class="text-white/25">·</span>');

        const dateLine = link.exactEnd
          ? wLabels.endsOn.replace('{date}', link.exactEnd)
          : wLabels.endsUnknown;

        return `
          <div class="rounded-md border border-white/[0.09] bg-[#121212] p-3.5 transition-colors hover:border-white/25">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-[0.94rem] font-bold text-white">${escapeHtml(link.channel)}</span>
                  ${link.unverified ? `<span class="rounded bg-white/[0.08] px-1.5 py-0.5 text-[0.58rem] font-semibold uppercase tracking-wider text-white/55">${escapeHtml(wLabels.unverifiedNote)}</span>` : ''}
                  <span class="rounded px-2 py-0.5 text-[0.68rem] font-bold tabular-nums ${badgeClass}"${link.endsAt ? ` data-ends-at="${escapeHtml(link.endsAt)}"` : ''}>
                    ${escapeHtml(link.timeLeft)}
                  </span>
                </div>
                <p class="mt-1 text-[0.72rem] text-white/60">${escapeHtml(dateLine)}</p>
                ${techBits ? `<div class="mt-2 flex flex-wrap items-center gap-1.5 text-[0.7rem]">${techBits}</div>` : ''}
              </div>
              <a
                href="${escapeHtml(safeHref(link.url))}"
                target="_blank"
                rel="noopener noreferrer"
                data-stat-watch-type="work"
                data-stat-watch-id="${escapeHtml(currentPayload?.workId ?? '')}"
                data-stat-channel="${escapeHtml(link.channel)}"
                class="btn-nf-play inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-4 text-[0.8rem] font-bold"
              >
                <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
                <span>${escapeHtml(link.watchLabel)}</span>
                <svg viewBox="0 0 24 24" class="h-3 w-3 opacity-65" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>
              </a>
            </div>
          </div>`;
      })
      .join('')}</div>`;
  };

  const renderSeriesBody = (episodes: WatchEpisodePayload[]) => {
    const filtered = episodes
      .filter((ep) => activeSeason === 'all' || String(ep.season) === activeSeason)
      .map((ep) => ({
        ...ep,
        links: activeChannel === 'all' ? ep.links : ep.links.filter((l) => l.channel === activeChannel),
      }))
      .filter((ep) => ep.links.length > 0);

    if (filtered.length === 0) return '';

    return `<div class="space-y-3">${filtered
      .map((ep) => {
        const rows = ep.links
          .map((link) => {
            const badgeClass = link.urgent
              ? 'bg-warning/15 text-warning ring-1 ring-warning/40'
              : 'bg-white/[0.06] text-white/70';
            const tech = [
              link.quality,
              link.audio.length > 0 ? link.audio.join(', ') : null,
              link.subtitles ? `${wLabels.subtitles}: ${link.subtitles}` : null,
            ].filter(Boolean).join(' · ');

            return `
              <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-white/[0.03]">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-[0.82rem] font-bold text-white">${escapeHtml(link.channel)}</span>
                    <span class="rounded px-1.5 py-0.5 text-[0.64rem] font-bold tabular-nums ${badgeClass}"${link.endsAt ? ` data-ends-at="${escapeHtml(link.endsAt)}"` : ''}>
                      ${escapeHtml(link.timeLeft)}
                    </span>
                  </div>
                  ${tech ? `<p class="mt-0.5 truncate text-[0.68rem] text-white/60">${escapeHtml(tech)}</p>` : ''}
                </div>
                <a
                  href="${escapeHtml(safeHref(link.url))}"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-stat-watch-type="work"
                  data-stat-watch-id="${escapeHtml(currentPayload?.workId ?? '')}"
                  data-stat-channel="${escapeHtml(link.channel)}"
                  class="btn-nf-play inline-flex h-8 shrink-0 items-center gap-1.5 rounded px-3 text-[0.74rem] font-bold"
                >
                  <svg viewBox="0 0 24 24" class="h-3 w-3" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
                  <span>${escapeHtml(wLabels.watchShort)}</span>
                  <svg viewBox="0 0 24 24" class="h-3 w-3 opacity-65" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>
                </a>
              </div>`;
          })
          .join('');

        return `
          <div class="overflow-hidden rounded-md border border-white/[0.09] bg-[#121212]">
            <div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/[0.07] bg-white/[0.025] px-3 py-2">
              <div class="flex min-w-0 items-baseline gap-2">
                <span class="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[0.64rem] font-bold text-white/85">${escapeHtml(ep.code)}</span>
                <span class="truncate font-display text-[0.92rem] font-bold text-white">${escapeHtml(ep.title)}</span>
              </div>
              ${ep.airDate ? `<span class="shrink-0 text-[0.68rem] text-white/60">${escapeHtml(ep.airDate)}</span>` : ''}
            </div>
            <div class="divide-y divide-white/[0.06]">${rows}</div>
          </div>`;
      })
      .join('')}</div>`;
  };

  const renderWatchModal = () => {
    if (!currentPayload || !bodyEl || !controlsEl) return;
    if (titleEl) titleEl.textContent = currentPayload.title;
    if (detailsLink) detailsLink.href = currentPayload.href;

    if (currentPayload.kind === 'series' && currentPayload.episodes.length > 0) {
      const seasons = Array.from(new Set(currentPayload.episodes.map((ep) => ep.season))).sort((a, b) => a - b);
      const hasChannelFilters = currentPayload.channels.length >= 2;
      const hasSeasonSelect = seasons.length > 1;

      if (hasChannelFilters || hasSeasonSelect) {
        controlsEl.classList.remove('hidden');
        const channelPills = hasChannelFilters
          ? [
              `<button type="button" data-wm-channel="all" class="rounded px-2.5 py-1 text-[0.72rem] transition-colors ${activeChannel === 'all' ? 'bg-white font-bold text-[#141414]' : 'border border-white/15 bg-white/[0.04] font-semibold text-white/75 hover:border-white/35 hover:text-white'}">${escapeHtml(wLabels.allChannels)} (${currentPayload.episodes.length})</button>`,
              ...currentPayload.channels.map(
                (ch) => `<button type="button" data-wm-channel="${escapeHtml(ch.channel)}" class="rounded px-2.5 py-1 text-[0.72rem] transition-colors ${activeChannel === ch.channel ? 'bg-primary font-bold text-white' : 'border border-white/15 bg-white/[0.04] font-semibold text-white/75 hover:border-white/35 hover:text-white'}">${escapeHtml(ch.channel)} <span class="opacity-70">(${ch.count})</span></button>`,
              ),
            ].join('')
          : '';

        const seasonDropdown = hasSeasonSelect
          ? `<select data-wm-season class="ml-auto h-8 rounded border border-white/20 bg-[#242424] px-2.5 text-[0.76rem] font-semibold text-white focus:border-white focus:outline-none">
              <option value="all"${activeSeason === 'all' ? ' selected' : ''}>${escapeHtml(wLabels.allSeasons)}</option>
              ${seasons.map((s) => `<option value="${s}"${activeSeason === String(s) ? ' selected' : ''}>${escapeHtml(wLabels.seasonNumber.replace('{season}', String(s)))}</option>`).join('')}
            </select>`
          : '';

        controlsEl.innerHTML = `<div class="flex flex-wrap items-center gap-1.5">${channelPills}${seasonDropdown}</div>`;
      } else {
        controlsEl.classList.add('hidden');
        controlsEl.innerHTML = '';
      }

      bodyEl.innerHTML = renderSeriesBody(currentPayload.episodes);
    } else {
      controlsEl.classList.add('hidden');
      controlsEl.innerHTML = '';
      bodyEl.innerHTML = renderMovieLinks(currentPayload.links);
    }

    updateCountdowns(watchDialog);
  };

  controlsEl?.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-wm-channel]');
    if (!btn) return;
    activeChannel = btn.dataset.wmChannel ?? 'all';
    renderWatchModal();
  });

  controlsEl?.addEventListener('change', (event) => {
    const sel = (event.target as HTMLElement | null)?.closest<HTMLSelectElement>('[data-wm-season]');
    if (!sel) return;
    activeSeason = sel.value || 'all';
    renderWatchModal();
  });

  const openWatchModal = (payload: WatchPayload) => {
    beforeOpen();
    currentPayload = payload;
    activeChannel = 'all';
    activeSeason = 'all';
    renderWatchModal();
    if (typeof watchDialog.showModal === 'function') {
      if (!watchDialog.open) watchDialog.showModal();
    } else {
      watchDialog.setAttribute('open', '');
    }
  };

  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const trigger = target?.closest<HTMLElement>('[data-watch-open]');
    if (!trigger) return;
    const raw = trigger.dataset.watchPayload;
    if (!raw) return;
    try {
      const payload: WatchPayload = JSON.parse(raw);
      event.preventDefault();
      openWatchModal(payload);
    } catch {
      // Let native href fallback navigate normally.
    }
  }, { signal });

  closeBtn?.addEventListener('click', closeWatch);
  watchDialog.addEventListener('click', (event) => {
    if (event.target === watchDialog) closeWatch();
  });

  return openWatchModal;
}
