import type { APIRoute } from 'astro';

export const prerender = false;

export const GET: APIRoute = async () => {
  const body = `User-agent: *\nAllow: /\nSitemap: https://mediathek.community/sitemap.xml\n`;
  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=3600',
    },
  });
};
