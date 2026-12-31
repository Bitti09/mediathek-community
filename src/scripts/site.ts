import { initCardPortal } from './card-portal';
import { getLang, reduceMotion, updateCountdowns } from './dom-utils';
import { initTrailerDialog } from './trailer-dialog';
import { initWatchDialog } from './watch-dialog';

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

window.setInterval(() => updateCountdowns(), 30_000);

let pageAbort: AbortController | null = null;
let hidePortalNow = () => {};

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

  // Scroll-aware floating glass header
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

  // Inline desktop header search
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

  // Horizontal rows: full-height edge paddles + page indicator bars
  document.querySelectorAll<HTMLElement>('[data-row]').forEach((row) => {
    const scroller = row.querySelector<HTMLElement>('[data-row-scroller]');
    const prev = row.querySelector<HTMLButtonElement>('[data-row-prev]');
    const next = row.querySelector<HTMLButtonElement>('[data-row-next]');
    const pagesEl = row.querySelector<HTMLElement>('[data-row-pages]');
    if (!scroller) return;

    const sync = () => {
      const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      if (prev) prev.disabled = scroller.scrollLeft <= 6;
      if (next) next.disabled = scroller.scrollLeft >= max - 6 || max <= 0;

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
      const gap = parseFloat(window.getComputedStyle(scroller).columnGap || '16') || 16;
      scroller.scrollBy({
        left: direction * Math.round(scroller.clientWidth + gap),
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    };

    prev?.addEventListener('click', () => scrollBy(-1));
    next?.addEventListener('click', () => scrollBy(1));
    scroller.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync, { passive: true, signal });
    sync();
  });

  // Modals & floating desktop hover preview portal
  const openWatchModal = initWatchDialog(signal, () => hidePortalNow());
  hidePortalNow = initCardPortal(signal, openWatchModal);
  initTrailerDialog(signal, () => hidePortalNow());

  // Series season + broadcaster filters on TitlePage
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
        btn.className = isActive
          ? activeChannel === 'all'
            ? 'rounded-full bg-white px-3 py-1 text-[0.72rem] font-bold text-[#0c0f15] transition-colors'
            : 'rounded-full bg-primary px-3 py-1 text-[0.72rem] font-bold text-primary-content transition-colors'
          : 'rounded-full px-3 py-1 text-[0.72rem] font-semibold text-white/75 transition-colors hover:bg-white/[0.08] hover:text-white';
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

  // Local accent color chooser (footer 3-dot swatch picker, localStorage only)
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

  // Desktop DEMO chip toggle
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
    demoToggle.addEventListener('click', () => setDemoOpen(demoPanel.dataset.open !== 'true'));
    demoClose?.addEventListener('click', () => setDemoOpen(false));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && demoPanel.dataset.open === 'true') setDemoOpen(false);
    }, { signal });
  }

  // Demo mode: intercept watch links and show a "no real link" modal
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

  // Anonymous, cookie-less aggregate view & watch-click counter (POST /api/hit)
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
        } catch {}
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
    sendStatHit({ event: 'watch', targetType, targetId, channel, lang });
  }, { signal });

  // Floating back-to-top button
  const scrollTopBtn = document.querySelector<HTMLButtonElement>('[data-scroll-top]');
  if (scrollTopBtn) {
    const syncScrollTop = () => {
      scrollTopBtn.dataset.visible = window.scrollY > 400 ? 'true' : 'false';
    };
    syncScrollTop();
    window.addEventListener('scroll', syncScrollTop, { passive: true, signal });
    scrollTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }

  // Bot-obfuscated legal contact details (<ObfuscatedText />)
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
    } catch {}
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
