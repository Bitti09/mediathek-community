// @ts-check
import { defineConfig } from 'astro/config';
import bunny from 'astro-adapter-bunny';
import tailwindcss from '@tailwindcss/vite';

// https://github.com/voorhoede/astro-adapter-bunny
export default defineConfig({
  site: 'https://mediathek.community',
  // Catalog pages read the request's country on the edge. Rendering runs
  // on-demand in the Edge Script; assets and demo artwork are static files in
  // Bunny Storage. imageService 'compile' (the default) keeps Astro's own
  // image service for prerendered pages and serves originals through /_image
  // on-demand, since Edge Scripts cannot run Sharp.
  output: 'server',
  session: false,
  devToolbar: { enabled: false },
  // Every page shares one global stylesheet. Inlining it removes the
  // render-blocking CSS request on first paint (PSI: ~140 ms mobile).
  build: {
    inlineStylesheets: 'always',
  },
  adapter: bunny(),
  vite: {
    plugins: [tailwindcss()],
  },
});