import { formatTimeLeft, getTimeLeft } from '../lib/time';

export const getLang = (): 'en' | 'de' => (document.documentElement.lang === 'en' ? 'en' : 'de');
export const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const fineHoverQuery = window.matchMedia('(hover: hover) and (pointer: fine)');

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char));

export const safeHref = (raw: string): string => {
  const trimmed = raw.trim();
  if (/^\/(?!\/)/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {}
  return '#';
};

export function updateCountdowns(root: ParentNode = document): void {
  const now = new Date();
  const lang = getLang();
  root.querySelectorAll<HTMLElement>('[data-ends-at]').forEach((element) => {
    const iso = element.dataset.endsAt;
    if (!iso) return;
    const timeLeft = getTimeLeft(iso, now);
    if (timeLeft) element.textContent = formatTimeLeft(timeLeft, lang);
  });
}
