// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';

// https://docs.astro.build/en/guides/integrations-guide/cloudflare/
export default defineConfig({
  site: 'https://mediathek.community',
  // Catalog pages read Cloudflare's country value on the request. Rendering runs
  // on-demand at the edge; assets, TMDB images and demo artwork are static.
  output: 'server',
  session: false,
  devToolbar: { enabled: false },
  adapter: cloudflare({
    // TMDB images are loaded from image.tmdb.org; demo artwork is local SVG.
    imageService: 'passthrough',
  }),
  vite: {
    plugins: [tailwindcss()],
  },
});
