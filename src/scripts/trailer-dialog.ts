interface TrailerItem {
  provider: string;
  key: string;
  name?: string;
  type?: string;
  language?: string;
  official?: boolean;
}

export function initTrailerDialog(signal: AbortSignal, beforeOpen: () => void): void {
  const dialog = document.getElementById('trailer-dialog') as HTMLDialogElement | null;
  if (!dialog) return;

  const frame = dialog.querySelector<HTMLIFrameElement>('[data-trailer-frame]');
  const titleElement = dialog.querySelector<HTMLElement>('[data-trailer-title]');
  const closeButton = dialog.querySelector<HTMLButtonElement>('[data-trailer-close]');
  const sliderBar = dialog.querySelector<HTMLElement>('[data-trailer-slider]');
  const prevBtn = dialog.querySelector<HTMLButtonElement>('[data-trailer-prev]');
  const nextBtn = dialog.querySelector<HTMLButtonElement>('[data-trailer-next]');
  const slideLabelEl = dialog.querySelector<HTMLElement>('[data-trailer-slide-label]');
  const counterEl = dialog.querySelector<HTMLElement>('[data-trailer-counter]');
  const dotsEl = dialog.querySelector<HTMLElement>('[data-trailer-dots]');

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
    beforeOpen();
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
