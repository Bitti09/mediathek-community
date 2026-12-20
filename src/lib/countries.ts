import type { AudioKind, AudioTrack, Lang, Quality, Technical } from './types';

interface CountryNames {
  de: string;
  en: string;
}

export const COUNTRIES: Record<string, CountryNames> = {
  DE: { de: 'Deutschland', en: 'Germany' },
  AT: { de: 'Österreich', en: 'Austria' },
  CH: { de: 'Schweiz', en: 'Switzerland' },
  FR: { de: 'Frankreich', en: 'France' },
  IT: { de: 'Italien', en: 'Italy' },
  ES: { de: 'Spanien', en: 'Spain' },
  GB: { de: 'Vereinigtes Königreich', en: 'United Kingdom' },
  US: { de: 'Vereinigte Staaten', en: 'United States' },
  PL: { de: 'Polen', en: 'Poland' },
  CZ: { de: 'Tschechien', en: 'Czechia' },
  NL: { de: 'Niederlande', en: 'Netherlands' },
  BE: { de: 'Belgien', en: 'Belgium' },
  LU: { de: 'Luxemburg', en: 'Luxembourg' },
  SE: { de: 'Schweden', en: 'Sweden' },
  DK: { de: 'Dänemark', en: 'Denmark' },
  NO: { de: 'Norwegen', en: 'Norway' },
  FI: { de: 'Finnland', en: 'Finland' },
  PT: { de: 'Portugal', en: 'Portugal' },
  IE: { de: 'Irland', en: 'Ireland' },
  IS: { de: 'Island', en: 'Iceland' },
  JP: { de: 'Japan', en: 'Japan' },
  CA: { de: 'Kanada', en: 'Canada' },
  EU: { de: 'Europäische Union', en: 'European Union' },
};

export function countryName(code: string, lang: Lang): string {
  return COUNTRIES[code.toUpperCase()]?.[lang] ?? code.toUpperCase();
}

export const LANGUAGES: Record<string, CountryNames> = {
  de: { de: 'Deutsch', en: 'German' },
  en: { de: 'Englisch', en: 'English' },
  fr: { de: 'Französisch', en: 'French' },
  es: { de: 'Spanisch', en: 'Spanish' },
  it: { de: 'Italienisch', en: 'Italian' },
  pt: { de: 'Portugiesisch', en: 'Portuguese' },
  nl: { de: 'Niederländisch', en: 'Dutch' },
  pl: { de: 'Polnisch', en: 'Polish' },
  cs: { de: 'Tschechisch', en: 'Czech' },
  sv: { de: 'Schwedisch', en: 'Swedish' },
  da: { de: 'Dänisch', en: 'Danish' },
  no: { de: 'Norwegisch', en: 'Norwegian' },
  fi: { de: 'Finnisch', en: 'Finnish' },
  ar: { de: 'Arabisch', en: 'Arabic' },
  ja: { de: 'Japanisch', en: 'Japanese' },
  tr: { de: 'Türkisch', en: 'Turkish' },
  ru: { de: 'Russisch', en: 'Russian' },
  uk: { de: 'Ukrainisch', en: 'Ukrainian' },
};

/** Normalise BCP 47 tags like "de-DE" or "de-SDH" to their base language. */
export function baseLanguage(tag: string): string {
  return tag.toLowerCase().split(/[-_]/)[0] ?? tag.toLowerCase();
}

export function languageName(tag: string, lang: Lang): string {
  const base = baseLanguage(tag);
  return LANGUAGES[base]?.[lang] ?? tag;
}

const QUALITY_LABELS: Record<Quality, string> = {
  sd: 'SD',
  hd: 'HD',
  fullHd: 'Full HD',
  uhd: '4K UHD',
};

const AUDIO_KIND: Record<AudioKind, CountryNames> = {
  original: { de: 'Originalton', en: 'Original audio' },
  dubbed: { de: 'Synchronisiert', en: 'Dubbed' },
  'voice-over': { de: 'Voice-over', en: 'Voice-over' },
  'audio-description': { de: 'Audiodeskription', en: 'Audio description' },
};

export function qualityLabel(quality: Quality | undefined): string | null {
  return quality ? QUALITY_LABELS[quality] ?? quality : null;
}

export function audioLabel(track: AudioTrack, lang: Lang): string {
  return `${AUDIO_KIND[track.kind]?.[lang] ?? track.kind}: ${languageName(track.language, lang)}`;
}

export function subtitlesLabel(subtitles: string[] | undefined, lang: Lang): string {
  if (!subtitles || subtitles.length === 0) return '';
  return subtitles.map((tag) => languageName(tag, lang)).join(', ');
}

export function audioSummary(technical: Technical | undefined, lang: Lang): string[] {
  return (technical?.audio ?? []).map((track) => audioLabel(track, lang));
}
