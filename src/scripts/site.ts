import { formatTimeLeft, getTimeLeft } from '../lib/time';

const lang = document.documentElement.lang === 'en' ? 'en' : 'de';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// Live countdowns (<span data-ends-at="…"> initial server text </span>)
// ---------------------------------------------------------------------------
function updateCountdowns(): void {
  const now = new Date();
  document.querySelectorAll<HTMLElement>('[data-ends-at]').forEach((element) => {
    const iso = element.dataset.endsAt;
    if (!iso) return;
    const timeLeft = getTimeLeft(iso, now);
    if (timeLeft) element.textContent = formatTimeLeft(timeLeft, lang);
  });
}
updateCountdowns();
window.setInterval(updateCountdowns, 30_000);

// ---------------------------------------------------------------------------
// Horizontal rows: prev/next buttons
// ---------------------------------------------------------------------------
document.querySelectorAll<HTMLElement>('[data-row]').forEach((row) => {
  const scroller = row.querySelector<HTMLElement>('[data-row-scroller]');
  const prev = row.querySelector<HTMLButtonElement>('[data-row-prev]');
  const next = row.querySelector<HTMLButtonElement>('[data-row-next]');
  if (!scroller || !prev || !next) return;

  const sync = () => {
    const max = scroller.scrollWidth - scroller.clientWidth;
    const atStart = scroller.scrollLeft <= 4;
    const atEnd = scroller.scrollLeft >= max - 4 || max <= 0;
    prev.disabled = atStart;
    next.disabled = atEnd;
    prev.classList.toggle('opacity-30', atStart);
    next.classList.toggle('opacity-30', atEnd);
  };

  const scrollBy = (direction: 1 | -1) => {
    scroller.scrollBy({
      left: direction * Math.round(scroller.clientWidth * 0.82),
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  };

  prev.addEventListener('click', () => scrollBy(-1));
  next.addEventListener('click', () => scrollBy(1));
  scroller.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('resize', sync, { passive: true });
  sync();
});

// ---------------------------------------------------------------------------
// Trailer dialog — click-to-load, no third-party request before a click
// ---------------------------------------------------------------------------
const dialog = document.getElementById('trailer-dialog') as HTMLDialogElement | null;
if (dialog) {
  const frame = dialog.querySelector<HTMLIFrameElement>('[data-trailer-frame]');
  const titleElement = dialog.querySelector<HTMLElement>('[data-trailer-title]');
  const closeButton = dialog.querySelector<HTMLButtonElement>('[data-trailer-close]');

  const resetTrailer = () => {
    if (frame) frame.src = 'about:blank';
  };

  const openTrailer = (trigger: HTMLElement) => {
    const provider = trigger.dataset.trailerProvider;
    const key = trigger.dataset.trailerKey;
    const title = trigger.dataset.trailerTitle ?? '';
    if (!frame || !key || provider !== 'youtube') return;
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0&modestbranding=1`;
    frame.title = title ? `Trailer: ${title}` : 'Trailer';
    if (titleElement) titleElement.textContent = title;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  };

  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const trigger = target?.closest<HTMLElement>('[data-trailer-open]');
    if (!trigger) return;
    event.preventDefault();
    openTrailer(trigger);
  });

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
