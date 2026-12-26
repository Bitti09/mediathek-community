/**
 * The one inline script in every page: restores the saved accent color before
 * first paint. It is rendered verbatim via `set:html` in `BaseLayout.astro` and
 * hashed into the `script-src` directive of the Content-Security-Policy in
 * `src/middleware.ts`. Keep both in sync — the hash is computed from this exact
 * string at startup, so editing this file is safe; adding any *other* inline
 * executable script is not.
 */
export const THEME_ACCENT_SCRIPT = `try {
  const saved = localStorage.getItem('mc-accent');
  if (saved === 'blue' || saved === 'amber' || saved === 'coral') {
    document.documentElement.dataset.accent = saved;
  }
} catch {}`;