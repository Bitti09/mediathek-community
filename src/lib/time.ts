export type TimeLeft =
  | { kind: 'days'; value: number }
  | { kind: 'hours'; value: number }
  | { kind: 'underHour' }
  | { kind: 'expired' };

const HOUR = 3_600_000;
export const DAY_MS = 86_400_000;
export const URGENT_MS = 3 * DAY_MS;
export const SOON_MS = 14 * DAY_MS;

export type ExpiryTier = 'urgent' | 'soon' | 'normal';

export function getExpiryTier(remaining: number | null, timeLeft?: TimeLeft | null): ExpiryTier {
  if ((remaining !== null && remaining > 0 && remaining <= URGENT_MS) || timeLeft?.kind === 'underHour') {
    return 'urgent';
  }
  if (remaining !== null && remaining > 0 && remaining < SOON_MS) {
    return 'soon';
  }
  return 'normal';
}

const DAY = DAY_MS;

export function remainingMs(endsAt: string | undefined, now: Date = new Date()): number | null {
  if (!endsAt) return null;
  const time = Date.parse(endsAt);
  if (Number.isNaN(time)) return null;
  return time - now.getTime();
}

/**
 * Round down so the UI never overstates the remaining time:
 * 49 h -> 2 days, 47 h -> 47 hours, 30 min -> under 1 hour.
 */
export function getTimeLeft(endsAt: string | undefined, now: Date = new Date()): TimeLeft | null {
  const ms = remainingMs(endsAt, now);
  if (ms === null) return null;
  if (ms <= 0) return { kind: 'expired' };
  if (ms >= 2 * DAY) return { kind: 'days', value: Math.floor(ms / DAY) };
  if (ms >= HOUR) return { kind: 'hours', value: Math.floor(ms / HOUR) };
  return { kind: 'underHour' };
}

const LABELS = {
  de: {
    days: (n: number) => (n === 1 ? 'Noch 1 Tag' : `Noch ${n} Tage`),
    hours: (n: number) => (n === 1 ? 'Noch 1 Std.' : `Noch ${n} Std.`),
    underHour: () => 'Noch unter 1 Std.',
    expired: () => 'Abgelaufen',
  },
  en: {
    days: (n: number) => (n === 1 ? '1 day left' : `${n} days left`),
    hours: (n: number) => (n === 1 ? '1 hour left' : `${n} hours left`),
    underHour: () => 'Under 1 hour left',
    expired: () => 'Expired',
  },
} as const;

export function formatTimeLeft(timeLeft: TimeLeft | null, lang: 'de' | 'en'): string {
  if (!timeLeft) return '';
  const labels = LABELS[lang];
  switch (timeLeft.kind) {
    case 'days':
      return labels.days(timeLeft.value);
    case 'hours':
      return labels.hours(timeLeft.value);
    case 'underHour':
      return labels.underHour();
    case 'expired':
      return labels.expired();
  }
}

export function formatExactEnd(
  endsAt: string | undefined,
  lang: 'de' | 'en',
  timezone = 'Europe/Berlin',
): string | null {
  if (!endsAt) return null;
  const date = new Date(endsAt);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/Berlin',
    }).format(date);
  }
}

export function formatAddedDate(iso: string | undefined, lang: 'de' | 'en'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Berlin',
  }).format(date);
}
