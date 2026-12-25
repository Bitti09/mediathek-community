/**
 * Countries where the catalog is shown in full: EU 27 + EEA (IS, LI, NO) +
 * Switzerland and the United Kingdom. Everything else — including an unknown
 * country (`undefined`) — gets the scope notice instead of catalog content.
 */
export const COVERED_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU',
  'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO',
  'CH', 'GB',
]);

export function isOutOfScope(country: string | undefined): boolean {
  return !country || !COVERED_COUNTRIES.has(country.toUpperCase());
}
