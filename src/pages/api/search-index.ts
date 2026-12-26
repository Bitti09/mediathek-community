import type { APIRoute } from 'astro';
import { buildSearchItems, getCatalog } from '../../lib/catalog';
import { COVERED_COUNTRIES, isOutOfScope } from '../../lib/geo-scope';
import { viewerFromRequest } from '../../lib/viewer';
import type { Lang } from '../../lib/types';

export const GET: APIRoute = ({ request, url }) => {
  const rawLang = url.searchParams.get('lang');
  const lang: Lang = rawLang === 'en' ? 'en' : 'de';

  const requestViewer = viewerFromRequest(lang, request);
  const rawCountry = url.searchParams.get('c')?.toUpperCase();
  const country = rawCountry && COVERED_COUNTRIES.has(rawCountry) ? rawCountry : requestViewer.country;

  if (isOutOfScope(country)) {
    return new Response('[]', {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }

  const viewer = { ...requestViewer, country };
  const items = buildSearchItems(getCatalog(), viewer);

  return new Response(JSON.stringify(items), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
    },
  });
};
