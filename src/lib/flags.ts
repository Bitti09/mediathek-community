const EU_STARS = [
  [9, 2.4], [11.1, 3.0], [12.5, 4.7], [13.0, 6.7], [12.3, 8.6], [10.8, 10.0],
  [9, 10.5], [7.2, 10.0], [5.7, 8.6], [5.0, 6.7], [5.5, 4.7], [6.9, 3.0],
].map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="0.55" fill="#ffd34d" stroke="none"/>`).join('');

export const FLAGS: Record<string, string> = {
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
  EU: `<rect width="18" height="12" fill="#003399"/>${EU_STARS}`,
};

export function normalizeRegionCodes(codes?: string[]): string[] {
  if (!codes || codes.length === 0) return [];
  return Array.from(
    new Set(codes.map((c) => c.trim().toUpperCase()).filter((c) => c && c !== 'XX')),
  );
}

export function flagSvgInner(code: string): string {
  const normalized = (code || 'XX').toUpperCase();
  return (
    FLAGS[normalized] ??
    `<rect width="18" height="12" fill="#24343a"/><text x="9" y="8.2" text-anchor="middle" font-size="5.2" font-family="system-ui, sans-serif" font-weight="700" fill="#f4eee4">${normalized.slice(0, 2).replace(/[^A-Z0-9]/g, '')}</text>`
  );
}
