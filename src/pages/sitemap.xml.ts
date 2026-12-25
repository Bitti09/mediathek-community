import type { APIRoute } from 'astro';
import { getCatalog, workSlug } from '../lib/catalog';
import { isOutOfScope } from '../lib/geo-scope';
import { homePath, sectionPath, titlePath, collectionPath, personPath, yearReviewPath } from '../lib/routes';
import { SECTION_KEYS } from '../lib/sections';
import { isYearReviewActive } from '../lib/stats';
import { resolveViewerCountry } from '../lib/viewer';

export const prerender = false;

const SITE = 'https://mediathek.community';

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const GET: APIRoute = async ({ request }) => {
  const { country } = resolveViewerCountry(request, { dev: import.meta.env.DEV });

  // Out-of-scope visitors (including crawlers from outside the covered
  // countries) see the scope notice, not the catalog. Do not advertise
  // catalog URLs to them.
  if (isOutOfScope(country)) {
    const urls = ['/de/', '/en/'].map((path) => `  <url><loc>${xmlEscape(SITE + path)}</loc></url>`).join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
    return new Response(xml, {
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }

  const catalog = getCatalog();
  const now = new Date();
  const entries = new Set<string>();

  for (const lang of ['de', 'en'] as const) {
    entries.add(homePath(lang));
    for (const key of SECTION_KEYS) entries.add(sectionPath(lang, key));
    for (const work of catalog.works) entries.add(titlePath(lang, workSlug(work)));
    for (const collection of catalog.collections) entries.add(collectionPath(lang, collection.id));
    for (const personId of catalog.peopleById.keys()) entries.add(personPath(lang, personId));
    if (isYearReviewActive(now)) entries.add(yearReviewPath(lang, now.getUTCFullYear()));
  }

  const urls = Array.from(entries)
    .sort()
    .map((path) => `  <url><loc>${xmlEscape(SITE + path)}</loc></url>`)
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;

  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=300',
    },
  });
};
