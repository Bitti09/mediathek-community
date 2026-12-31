import { formatTimeLeft, getTimeLeft } from '../lib/time';
import type { WatchEpisodePayload, WatchLinkPayload, WatchPayload } from '../lib/watch-modal';

const getLang = (): 'en' | 'de' => (document.documentElement.lang === 'en' ? 'en' : 'de');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const fineHoverQuery = window.matchMedia('(hover: hover) and (pointer: fine)');

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char));

const safeHref = (raw: string): string => {
  const trimmed = raw.trim();
  if (/^\/(?!\/)/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {}
  return '#';
};

function applySavedAccent(doc: Document = document): void {
  try {
    const saved = localStorage.getItem('mc-accent');
    if (saved === 'blue' || saved === 'amber' || saved === 'coral') {
      doc.documentElement.dataset.accent = saved;
    }
  } catch {}
}

function clearActiveViewTransition(): void {
  document.querySelectorAll<HTMLElement>('[data-vt-active]').forEach((el) => {
    el.style.viewTransitionName = '';
    delete el.dataset.vtActive;
  });
}

// ---------------------------------------------------------------------------
// Live countdowns (<span data-ends-at="…"> initial server text </span>)
// ---------------------------------------------------------------------------
function updateCountdowns(root: ParentNode = document): void {
  const now = new Date();
  const lang = getLang();
  root.querySelectorAll<HTMLElement>('[data-ends-at]').forEach((element) => {
    const iso = element.dataset.endsAt;
    if (!iso) return;
    const timeLeft = getTimeLeft(iso, now);
    if (timeLeft) element.textContent = formatTimeLeft(timeLeft, lang);
  });
}
window.setInterval(() => updateCountdowns(), 30_000);

let pageAbort: AbortController | null = null;
let hidePortalNow = () => {};

function initPage(): void {
  pageAbort?.abort();
  pageAbort = new AbortController();
  const { signal } = pageAbort;
  const lang = getLang();

  clearActiveViewTransition();
  updateCountdowns();

  // Dynamic shared-element view-transition name on the exact clicked card image
  document.addEventListener(
    'click',
    (event) => {
      if (reduceMotion) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      if (anchor.target === '_blank' || anchor.hasAttribute('data-watch-open') || anchor.hasAttribute('data-demo-watch')) return;
      if (anchor.origin !== window.location.origin) return;
      if (anchor.hash && anchor.pathname === window.location.pathname) return;
      const container = anchor.closest<HTMLElement>('[data-media-card], #card-preview-portal') ?? anchor;
      const img = container.querySelector<HTMLImageElement>('img[data-vt-artwork][data-vt-layout="landscape"]');
      if (!img) return;
      const workId = img.dataset.vtArtwork;
      if (!workId || !/^[a-zA-Z0-9_-]+$/.test(workId)) return;
      clearActiveViewTransition();
      img.style.viewTransitionName = `hero-${workId}`;
      img.dataset.vtActive = 'true';
    },
    { capture: true, signal },
  );

// ---------------------------------------------------------------------------
// Scroll-aware floating glass header
// ---------------------------------------------------------------------------
const anyHeader = document.querySelector<HTMLElement>('[data-site-header]');
const syncHeaderHeight = () => {
  if (!anyHeader) return;
  const measured = Math.ceil(anyHeader.getBoundingClientRect().height);
  if (measured > 0) {
    document.documentElement.style.setProperty('--site-header-height', `${measured}px`);
  }
};
if (anyHeader) {
  syncHeaderHeight();
  window.addEventListener('resize', syncHeaderHeight, { passive: true, signal });
}

const siteHeader = document.querySelector<HTMLElement>('[data-site-header][data-overlay="true"]');
if (siteHeader) {
  const syncHeader = () => {
    siteHeader.dataset.scrolled = window.scrollY > 36 ? 'true' : 'false';
  };
  syncHeader();
  window.addEventListener('scroll', syncHeader, { passive: true, signal });
}

// ---------------------------------------------------------------------------
// Inline desktop header search
// ---------------------------------------------------------------------------
const headerSearch = document.querySelector<HTMLFormElement>('[data-header-search]');
if (headerSearch) {
  const toggle = headerSearch.querySelector<HTMLButtonElement>('[data-header-search-toggle]');
  const input = headerSearch.querySelector<HTMLInputElement>('input[name="q"]');

  let focusTimer: number | undefined;
  signal.addEventListener('abort', () => {
    if (focusTimer !== undefined) window.clearTimeout(focusTimer);
  }, { once: true });

  const setOpen = (open: boolean) => {
    headerSearch.dataset.open = open ? 'true' : 'false';
    toggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (input) {
      input.tabIndex = open ? 0 : -1;
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      if (open) focusTimer = window.setTimeout(() => { if (!signal.aborted) input.focus(); }, 60);
    }
  };

  toggle?.addEventListener('click', () => {
    const isOpen = headerSearch.dataset.open === 'true';
    if (isOpen && input && input.value.trim()) {
      headerSearch.requestSubmit();
      return;
    }
    setOpen(!isOpen);
  });

  headerSearch.addEventListener('submit', (event) => {
    if (!input || !input.value.trim()) {
      event.preventDefault();
      setOpen(true);
    }
  });

  document.addEventListener('click', (event) => {
    if (headerSearch.dataset.open !== 'true') return;
    if (headerSearch.contains(event.target as Node)) return;
    if (input && !input.value.trim()) setOpen(false);
  }, { signal });

  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      input.value = '';
      setOpen(false);
      toggle?.focus();
    }
  });
}

// ---------------------------------------------------------------------------
// Horizontal rows: full-height edge paddles + page indicator bars
// ---------------------------------------------------------------------------
document.querySelectorAll<HTMLElement>('[data-row]').forEach((row) => {
  const scroller = row.querySelector<HTMLElement>('[data-row-scroller]');
  const prev = row.querySelector<HTMLButtonElement>('[data-row-prev]');
  const next = row.querySelector<HTMLButtonElement>('[data-row-next]');
  const pagesEl = row.querySelector<HTMLElement>('[data-row-pages]');
  if (!scroller) return;

  const sync = () => {
    const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const atStart = scroller.scrollLeft <= 6;
    const atEnd = scroller.scrollLeft >= max - 6 || max <= 0;

    if (prev) prev.disabled = atStart;
    if (next) next.disabled = atEnd;

    if (pagesEl) {
      const pageCount = max <= 8 ? 0 : Math.min(8, Math.ceil(scroller.scrollWidth / Math.max(1, scroller.clientWidth * 0.85)));
      if (pageCount <= 1) {
        pagesEl.innerHTML = '';
      } else {
        const progress = max > 0 ? scroller.scrollLeft / max : 0;
        const activePage = Math.min(pageCount - 1, Math.round(progress * (pageCount - 1)));
        pagesEl.innerHTML = Array.from({ length: pageCount }, (_, i) =>
          `<span class="block h-[2px] w-3 rounded-full transition-colors ${i === activePage ? 'bg-white' : 'bg-white/25'}"></span>`,
        ).join('');
      }
    }
  };

  const scrollBy = (direction: 1 | -1) => {
    scroller.scrollBy({
      left: direction * Math.round(scroller.clientWidth * 0.84),
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  };

  prev?.addEventListener('click', () => scrollBy(-1));
  next?.addEventListener('click', () => scrollBy(1));
  scroller.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('resize', sync, { passive: true, signal });
  sync();
});

// ---------------------------------------------------------------------------
// Watch modal (<dialog id="watch-dialog">) — multi-channel movies & series
// ---------------------------------------------------------------------------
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

const watchDialog = document.getElementById('watch-dialog') as HTMLDialogElement | null;
const watchLabelsEl = document.getElementById('watch-dialog-labels');
let openWatchModal = (_payload: WatchPayload) => {};

if (watchDialog && watchLabelsEl) {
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

  openWatchModal = (payload: WatchPayload) => {
    hidePortalNow();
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
}

// ---------------------------------------------------------------------------
// Floating desktop hover preview card (lift-and-expand)
// ---------------------------------------------------------------------------
interface PreviewTableLink {
  channel: string;
  episodeLabel: string | null;
  endsAt: string | null;
  timeLeft: string;
  urgent: boolean;
}

interface PreviewSeriesCoverage {
  channel: string;
  episodeCount: number;
  episodeRange: string | null;
  endsAt: string | null;
  timeLeft: string;
  urgent: boolean;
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
  availableCountries?: string[];
  watchPayload: WatchPayload | null;
  trailer: { provider: string; key: string } | null;
  trailers?: Array<{ provider: string; key: string; name?: string; type?: string; language?: string; official?: boolean }> | null;
  badge: { channel: string; endsAt: string; timeLeft: string; urgent: boolean } | null;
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
}

const portal = document.getElementById('card-preview-portal');
const previewLabelsEl = document.getElementById('card-preview-labels');

if (portal && previewLabelsEl) {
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
  hidePortalNow = hidePortal;

  const scheduleClose = () => {
    if (closeTimer !== undefined) window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(hidePortal, 220);
  };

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

  const renderRegionsBadge = (codes?: string[]) => {
    if (!codes || codes.length === 0) return '';
    const normalized = Array.from(new Set(codes.map((c) => c.trim().toUpperCase()).filter((c) => c && c !== 'XX')));
    if (normalized.length === 0) return '';
    const shown = normalized.slice(0, 3);
    const extra = Math.max(0, normalized.length - shown.length);
    const flagsHtml = shown.map((code) => {
      const inner = PORTAL_FLAGS[code] ?? `<rect width="18" height="12" fill="#24343a"/><text x="9" y="8.2" text-anchor="middle" font-size="5.2" font-family="system-ui, sans-serif" font-weight="700" fill="#f4eee4">${escapeHtml(code.slice(0, 2))}</text>`;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 12" class="h-2.5 w-auto shrink-0 rounded-[2px] ring-1 ring-white/15" aria-hidden="true">${inner}</svg>`;
    }).join('');
    const label = getLang() === 'de'
      ? `Abspielbar in: ${normalized.join(', ')}`
      : `Playable in: ${normalized.join(', ')}`;
    return `<span class="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/65 px-2 py-1 text-white/90 backdrop-blur-md" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" class="h-2.5 w-2.5 shrink-0" aria-hidden="true"><path d="M2.2 1.2v9.6L10.6 6 2.2 1.2Z" fill="currentColor"/></svg>
      <span class="inline-flex items-center gap-1">${flagsHtml}</span>
      ${extra > 0 ? `<span class="text-[0.58rem] font-semibold text-white/75">+${extra}</span>` : ''}
    </span>`;
  };

  const renderPortal = (data: CardPreviewData) => {
    activeWatchPayload = data.watchPayload;

    const metaBits = [
      data.year ? String(data.year) : null,
      data.runtime,
      ...data.themes.slice(0, 2),
    ].filter(Boolean) as string[];

    const imageHtml = data.image
      ? `<img src="${escapeHtml(data.image)}" alt="" class="h-full w-full object-cover object-center" data-vt-artwork="${escapeHtml(data.workId)}" data-vt-layout="landscape" />`
      : `<div class="media-card-art flex h-full w-full items-center justify-center"><span class="text-xs font-semibold uppercase tracking-widest text-white/55">${escapeHtml(data.title)}</span></div>`;

    const primaryBtn = data.watchPayload
      ? `<button type="button" data-portal-watch-modal
            class="btn-nf-play inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.76rem] font-bold">
            <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
            <span>${escapeHtml(labels.watchShort)}</span>
            <svg viewBox="0 0 24 24" class="h-3.5 w-3.5 opacity-65" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5.5 9.5 6.5 6.5 6.5-6.5"/></svg>
          </button>`
      : data.primaryUrl
        ? document.getElementById('demo-link-dialog')
          ? `<button type="button" data-demo-watch
                data-stat-channel="${escapeHtml(data.primaryChannel ?? '')}"
                class="btn-nf-play inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.76rem] font-bold">
                <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
                <span>${escapeHtml(labels.watchShort)}</span>
                <svg viewBox="0 0 24 24" class="h-3 w-3 opacity-60" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>
              </button>`
          : `<a href="${escapeHtml(safeHref(data.primaryUrl))}" target="_blank" rel="noopener noreferrer"
              data-stat-watch-type="work"
              data-stat-watch-id="${escapeHtml(data.workId)}"
              data-stat-channel="${escapeHtml(data.primaryChannel ?? '')}"
              class="btn-nf-play inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.76rem] font-bold"
              title="${escapeHtml(data.primaryWatchLabel ?? labels.watchShort)}">
              <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>
              <span>${escapeHtml(labels.watchShort)}</span>
              <svg viewBox="0 0 24 24" class="h-3 w-3 opacity-60" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>
            </a>`
        : '';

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
          const timeColor = !row.endsAt ? 'text-white/55' : row.urgent ? 'text-warning font-bold' : 'text-white/75';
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
          const timeColor = !row.endsAt ? 'text-white/55' : row.urgent ? 'text-warning font-bold' : 'text-white/75';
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
      const singleBadge = data.badge
        ? `<div class="mt-2 inline-flex items-center gap-1.5 rounded bg-warning/15 px-2 py-0.5 text-[0.68rem] font-bold text-warning ring-1 ring-warning/35">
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
    const idealLeft = rect.left + rect.width / 2 - portalWidth / 2;
    const left = Math.max(margin, Math.min(idealLeft, window.innerWidth - portalWidth - margin));

    // Align transform-origin horizontally with the hovered card center so edge cards bloom smoothly inward
    const originX = Math.max(12, Math.min(88, Math.round(((rect.left + rect.width / 2 - left) / portalWidth) * 100)));

    if (wasOpen) {
      // Smoothly glide to the new sibling card and crossfade its content without re-popping.
      portal.style.width = `${portalWidth}px`;
      portal.style.transformOrigin = `${originX}% 18%`;
      portal.style.left = `${Math.round(left)}px`;
      const prevBody = portal.querySelector<HTMLElement>('.portal-body-swap');
      if (prevBody) prevBody.style.opacity = '0.2';

      activeCard = card;
      window.setTimeout(() => {
        if (activeCard !== card) return;
        renderPortal(data);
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

    // Initial open: commit near-card-size closed frame first, then glide smoothly open.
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

  document.querySelectorAll<HTMLElement>('[data-media-card]').forEach((card) => {
    card.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse' || !fineHoverQuery.matches || window.innerWidth < 768) return;
      clearTimers();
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
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && portal.dataset.open === 'true') hidePortal();
  }, { signal });
}

// ---------------------------------------------------------------------------
// Series season + broadcaster filters on TitlePage
// ---------------------------------------------------------------------------
const episodesSection = document.querySelector<HTMLElement>('[data-episodes-section]');
if (episodesSection) {
  const seasonSelect = episodesSection.querySelector<HTMLSelectElement>('[data-season-select]');
  const channelButtons = Array.from(episodesSection.querySelectorAll<HTMLButtonElement>('[data-episode-channel-filter]'));
  const episodes = Array.from(episodesSection.querySelectorAll<HTMLElement>('[data-episode-season]'));

  let activeSeason = seasonSelect?.value ?? 'all';
  let activeChannel = 'all';

  const applyEpisodeFilters = () => {
    episodes.forEach((ep) => {
      const seasonMatch = activeSeason === 'all' || ep.dataset.episodeSeason === activeSeason;
      let channels: string[] = [];
      try {
        channels = JSON.parse(ep.dataset.episodeChannels || '[]');
      } catch {
        channels = [];
      }
      const channelMatch = activeChannel === 'all' || channels.includes(activeChannel);
      ep.hidden = !(seasonMatch && channelMatch);

      ep.querySelectorAll<HTMLElement>('[data-episode-link-channel]').forEach((row) => {
        row.hidden = activeChannel !== 'all' && row.dataset.episodeLinkChannel !== activeChannel;
      });
    });

    channelButtons.forEach((btn) => {
      const isActive = (btn.dataset.episodeChannelFilter ?? 'all') === activeChannel;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      if (isActive) {
        btn.className = activeChannel === 'all'
          ? 'rounded-full bg-white px-3 py-1 text-[0.72rem] font-bold text-[#0c0f15] transition-colors'
          : 'rounded-full bg-primary px-3 py-1 text-[0.72rem] font-bold text-primary-content transition-colors';
      } else {
        btn.className = 'rounded-full px-3 py-1 text-[0.72rem] font-semibold text-white/75 transition-colors hover:bg-white/[0.08] hover:text-white';
      }
    });
  };

  seasonSelect?.addEventListener('change', () => {
    activeSeason = seasonSelect.value || 'all';
    applyEpisodeFilters();
  });

  channelButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeChannel = btn.dataset.episodeChannelFilter ?? 'all';
      applyEpisodeFilters();
    });
  });

  applyEpisodeFilters();
}

// ---------------------------------------------------------------------------
// Local accent color chooser (footer 3-dot swatch picker, localStorage only)
// ---------------------------------------------------------------------------
const accentButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-accent-pick]'));
if (accentButtons.length > 0) {
  const syncAccentButtons = () => {
    const active = document.documentElement.dataset.accent || 'blue';
    accentButtons.forEach((btn) => {
      const isActive = btn.dataset.accentPick === active;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.classList.toggle('ring-2', isActive);
      btn.classList.toggle('ring-white', isActive);
      btn.classList.toggle('scale-110', isActive);
    });
  };

  accentButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.accentPick;
      if (next !== 'blue' && next !== 'amber' && next !== 'coral') return;
      document.documentElement.dataset.accent = next;
      try {
        localStorage.setItem('mc-accent', next);
      } catch {}
      syncAccentButtons();
    });
  });

  syncAccentButtons();
}

// ---------------------------------------------------------------------------
// Desktop DEMO chip → toggles wide centered 2nd pill below the nav pill
// ---------------------------------------------------------------------------
const demoToggle = document.querySelector<HTMLButtonElement>('[data-demo-toggle]');
const demoPanel = document.querySelector<HTMLElement>('[data-demo-panel]');
const demoClose = document.querySelector<HTMLButtonElement>('[data-demo-close]');
if (demoToggle && demoPanel) {
  const setDemoOpen = (open: boolean) => {
    demoPanel.dataset.open = open ? 'true' : 'false';
    demoPanel.classList.toggle('lg:hidden', !open);
    demoPanel.classList.toggle('lg:flex', open);
    demoToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  demoToggle.addEventListener('click', () => {
    setDemoOpen(demoPanel.dataset.open !== 'true');
  });
  demoClose?.addEventListener('click', () => setDemoOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && demoPanel.dataset.open === 'true') setDemoOpen(false);
  }, { signal });
}

// ---------------------------------------------------------------------------
// Demo mode: intercept watch links and show a "no real link" modal
// ---------------------------------------------------------------------------
const demoLinkDialog = document.getElementById('demo-link-dialog') as HTMLDialogElement | null;
if (demoLinkDialog) {
  const demoLinkChannelEl = demoLinkDialog.querySelector<HTMLElement>('[data-demo-link-channel]');
  demoLinkDialog.querySelectorAll<HTMLButtonElement>('[data-demo-link-close]').forEach((btn) => {
    btn.addEventListener('click', () => demoLinkDialog.close());
  });
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement | null;
      const trigger = target?.closest<HTMLElement>(
        '[data-demo-watch], a[data-stat-watch-id], a[data-stat-watch-type], [data-watch-body] a[target="_blank"]',
      );
      if (!trigger) return;
      event.preventDefault();
      event.stopPropagation();
      if (demoLinkChannelEl) {
        demoLinkChannelEl.textContent = trigger.dataset.statChannel || trigger.textContent?.trim() || '—';
      }
      if (!demoLinkDialog.open) demoLinkDialog.showModal();
    },
    { capture: true, signal },
  );
}

// ---------------------------------------------------------------------------
// Trailer dialog — click-to-load, no third-party request before a click
// ---------------------------------------------------------------------------
const dialog = document.getElementById('trailer-dialog') as HTMLDialogElement | null;
if (dialog) {
  const frame = dialog.querySelector<HTMLIFrameElement>('[data-trailer-frame]');
  const titleElement = dialog.querySelector<HTMLElement>('[data-trailer-title]');
  const closeButton = dialog.querySelector<HTMLButtonElement>('[data-trailer-close]');
  const sliderBar = dialog.querySelector<HTMLElement>('[data-trailer-slider]');
  const prevBtn = dialog.querySelector<HTMLButtonElement>('[data-trailer-prev]');
  const nextBtn = dialog.querySelector<HTMLButtonElement>('[data-trailer-next]');
  const slideLabelEl = dialog.querySelector<HTMLElement>('[data-trailer-slide-label]');
  const counterEl = dialog.querySelector<HTMLElement>('[data-trailer-counter]');
  const dotsEl = dialog.querySelector<HTMLElement>('[data-trailer-dots]');

  type TrailerItem = {
    provider: string;
    key: string;
    name?: string;
    type?: string;
    language?: string;
    official?: boolean;
  };

  let playlist: TrailerItem[] = [];
  let slideIndex = 0;
  let baseTitle = '';

  const renderSlide = (index: number) => {
    if (!frame || playlist.length === 0) return;
    slideIndex = ((index % playlist.length) + playlist.length) % playlist.length;
    const item = playlist[slideIndex];
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.key)}?autoplay=1&rel=0&modestbranding=1`;
    frame.title = baseTitle ? `Trailer: ${baseTitle}` : 'Trailer';
    if (titleElement) titleElement.textContent = baseTitle;

    const multi = playlist.length > 1;
    if (sliderBar) {
      sliderBar.classList.toggle('hidden', !multi);
      sliderBar.classList.toggle('flex', multi);
    }
    if (multi) {
      const metaBits = [
        item.name || item.type || 'Trailer',
        item.language ? item.language.toUpperCase() : '',
        item.official ? 'Official' : '',
      ].filter(Boolean);
      if (slideLabelEl) slideLabelEl.textContent = metaBits.join(' · ');
      if (counterEl) counterEl.textContent = `${slideIndex + 1} / ${playlist.length}`;
      if (dotsEl) {
        dotsEl.innerHTML = playlist
          .map(
            (_, i) =>
              `<button type="button" data-trailer-dot="${i}" aria-label="Trailer ${i + 1}" class="h-1.5 rounded-full transition-all ${
                i === slideIndex ? 'w-5 bg-primary' : 'w-1.5 bg-white/30 hover:bg-white/60'
              }"></button>`,
          )
          .join('');
      }
    }
  };

  const resetTrailer = () => {
    if (frame) frame.src = 'about:blank';
    playlist = [];
    slideIndex = 0;
  };

  const openTrailer = (trigger: HTMLElement) => {
    const provider = trigger.dataset.trailerProvider;
    const key = trigger.dataset.trailerKey;
    baseTitle = trigger.dataset.trailerTitle ?? '';

    let items: TrailerItem[] = [];
    if (trigger.dataset.trailerList) {
      try {
        const parsed = JSON.parse(trigger.dataset.trailerList);
        if (Array.isArray(parsed)) {
          items = parsed.filter((tr) => tr && tr.provider === 'youtube' && tr.key);
        }
      } catch {
        items = [];
      }
    }
    if (items.length === 0 && key && provider === 'youtube') {
      items = [{ provider: 'youtube', key }];
    }
    if (!frame || items.length === 0) return;

    playlist = items;
    hidePortalNow();
    renderSlide(0);
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  };

  prevBtn?.addEventListener('click', () => renderSlide(slideIndex - 1));
  nextBtn?.addEventListener('click', () => renderSlide(slideIndex + 1));
  dotsEl?.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-trailer-dot]');
    if (!btn) return;
    renderSlide(Number(btn.dataset.trailerDot ?? 0));
  });
  dialog.addEventListener('keydown', (event) => {
    if (playlist.length <= 1) return;
    if (event.key === 'ArrowLeft') renderSlide(slideIndex - 1);
    else if (event.key === 'ArrowRight') renderSlide(slideIndex + 1);
  });

  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const trigger = target?.closest<HTMLElement>('[data-trailer-open]');
    if (!trigger) return;
    event.preventDefault();
    openTrailer(trigger);
  }, { signal });

  closeButton?.addEventListener('click', () => {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    resetTrailer();
  });

  dialog.addEventListener('close', resetTrailer);
  dialog.addEventListener('cancel', resetTrailer);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      resetTrailer();
    }
  });
}

// ---------------------------------------------------------------------------
// Anonymous, cookie-less aggregate view & watch-click counter (POST /api/hit)
// Zero cookies (credentials: 'omit'), zero localStorage, zero personal data.
// ---------------------------------------------------------------------------
function sendStatHit(payload: Record<string, string>): void {
  try {
    void fetch('/api/hit', {
      method: 'POST',
      credentials: 'omit',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    // Never affect user navigation if analytics beacon fails.
  }
}

const mainEl = document.getElementById('main');
const statType = mainEl?.dataset.statType;
const statId = mainEl?.dataset.statId;
if (statType && statId) {
  let sentView = false;
  const fireView = () => {
    if (sentView) return;
    if ((document.visibilityState as string) === 'prerender') return;
    sentView = true;
    const hit: Record<string, string> = {
      event: 'view',
      targetType: statType,
      targetId: statId,
      lang,
    };
    if (document.referrer) {
      try {
        const refHost = new URL(document.referrer).hostname;
        if (refHost && refHost !== window.location.hostname) hit.referrer = refHost;
      } catch {
        // Ignore malformed referrer.
      }
    }
    sendStatHit(hit);
  };

  if ((document.visibilityState as string) === 'prerender') {
    document.addEventListener('prerenderingchange', fireView, { once: true, signal });
  } else {
    fireView();
  }
}

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null;
  const link = target?.closest<HTMLElement>('[data-stat-watch-id]');
  if (!link) return;
  const targetId = link.dataset.statWatchId;
  const channel = link.dataset.statChannel;
  const targetType = link.dataset.statWatchType || 'work';
  if (!targetId || !channel) return;
  sendStatHit({
    event: 'watch',
    targetType,
    targetId,
    channel,
    lang,
  });
}, { signal });

// ---------------------------------------------------------------------------
// Bot-obfuscated legal contact details (<ObfuscatedText />)
// ---------------------------------------------------------------------------
document.querySelectorAll<HTMLElement>('[data-obf]').forEach((el) => {
  const payload = el.dataset.obf;
  const seed = Number(el.dataset.obfK ?? 0);
  const kind = el.dataset.obfKind || 'text';
  if (!payload || !Number.isFinite(seed)) return;
  try {
    const raw = atob(payload);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) {
      bytes[i] = raw.charCodeAt(i) ^ ((seed + i * 13) & 0xff);
    }
    const text = new TextDecoder().decode(bytes);
    el.textContent = '';
    if (kind === 'email') {
      const a = document.createElement('a');
      a.href = `mailto:${text}`;
      a.textContent = text;
      el.appendChild(a);
    } else if (kind === 'multiline') {
      const lines = text.replace(/\\+r?\\+n/g, '\n').split(/\r?\n|\s*\|\s*/).map((l) => l.trim()).filter(Boolean);
      lines.forEach((line, idx) => {
        if (idx > 0) el.appendChild(document.createElement('br'));
        el.appendChild(document.createTextNode(line));
      });
    } else {
      el.textContent = text;
    }
  } catch {
    // Keep noscript fallback untouched if decoding fails.
  }
});
}

document.addEventListener('astro:before-swap', (event) => {
  const newDoc = (event as Event & { newDocument?: Document }).newDocument;
  if (newDoc) applySavedAccent(newDoc);
  pageAbort?.abort();
  pageAbort = null;
  hidePortalNow();
  hidePortalNow = () => {};
  ['watch-dialog', 'trailer-dialog', 'demo-link-dialog'].forEach((id) => {
    const dlg = document.getElementById(id) as HTMLDialogElement | null;
    if (dlg?.open && typeof dlg.close === 'function') dlg.close();
  });
  const trailerFrame = document.querySelector<HTMLIFrameElement>('[data-trailer-frame]');
  if (trailerFrame) trailerFrame.src = 'about:blank';
});

document.addEventListener('astro:page-load', () => {
  initPage();
});
