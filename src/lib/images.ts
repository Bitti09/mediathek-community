const TMDB_BASE = 'https://image.tmdb.org/t/p';

export interface ImageSource {
  src: string;
  srcSet?: string;
  sizes?: string;
  remote: boolean;
}

type ImageVariant = 'backdrop' | 'poster' | 'still';

/**
 * Image paths in the catalog are either:
 *  - local paths like `/demo/art/…` (our own demo artwork), or
 *  - TMDB paths like `/abc.jpg`, which are loaded from TMDB's image CDN.
 * Full URLs are passed through unchanged.
 */
export function imageSource(
  path: string | undefined,
  variant: ImageVariant = 'backdrop',
  sizes?: string,
): ImageSource | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path) || path.startsWith('/demo/') || !path.startsWith('/')) {
    return { src: path, remote: /^https?:\/\//i.test(path) };
  }

  const widths = variant === 'poster' ? [342, 500, 780] : variant === 'still' ? [500, 780] : [780, 1280, 1920];
  const fallbackWidth = variant === 'poster' ? 500 : variant === 'still' ? 780 : 1280;
  return {
    src: `${TMDB_BASE}/w${fallbackWidth}${path}`,
    srcSet: widths.map((w) => `${TMDB_BASE}/w${w}${path} ${w}w`).join(', '),
    sizes,
    remote: true,
  };
}

/** Two-letter code → emoji is deliberately NOT used; flags are inline SVG components. */
export function flagCode(code: string): string {
  return code.toUpperCase();
}
