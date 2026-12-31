/**
 * Image origin: a bunny.net Pull Zone serving provider-isolated folders
 * from the `mediathek-img` Storage Zone (/tmdb/, /tvmaze/, /tvdb/, /wiki/).
 * Also stays backwards-compatible with legacy TMDB `/abc.jpg` paths.
 */
export const IMAGE_CDN_ORIGIN = 'https://img.mediathek.community';

export function getImageCdnOrigin(): string {
  return IMAGE_CDN_ORIGIN;
}

export interface ImageSource {
  src: string;
  srcSet?: string;
  sizes?: string;
  remote: boolean;
}

type ImageVariant = 'backdrop' | 'poster' | 'still' | 'profile';

const PROVIDER_PREFIXES = ['tmdb:', 'tvmaze:', 'tvdb:', 'wiki:'] as const;

/**
 * Image paths in the catalog are either:
 *  - local paths like `/demo/art/…` (our own demo artwork),
 *  - provider-prefixed Storage Zone paths like `tvdb:/posters/123.jpg`,
 *    `tvmaze:/shows/45.jpg`, `wiki:/Q123.jpg`, or `tmdb:/posters/abc.jpg`,
 *  - legacy TMDB paths like `/abc.jpg` (mapped into `/tmdb/t/p/w{size}{path}`
 *    or fallback Storage path), or
 *  - full URLs (passed through unchanged).
 */
export function imageSource(
  path: string | undefined,
  variant: ImageVariant = 'backdrop',
  sizes?: string,
): ImageSource | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path) || path.startsWith('/demo/')) {
    return { src: path, remote: /^https?:\/\//i.test(path) };
  }

  const origin = getImageCdnOrigin();
  for (const prefix of PROVIDER_PREFIXES) {
    if (path.startsWith(prefix)) {
      const provider = prefix.slice(0, -1);
      const rest = path.slice(prefix.length).replace(/^\/+/, '');
      return {
        src: `${origin}/${provider}/${rest}`,
        sizes,
        remote: true,
      };
    }
  }

  if (!path.startsWith('/')) {
    return { src: path, remote: false };
  }

  const base = `${origin}/t/p`;
  const widths =
    variant === 'profile'
      ? [185]
      : variant === 'poster'
        ? [342, 500, 780]
        : variant === 'still'
          ? [500, 780]
          : [780, 1280, 1920];
  const fallbackWidth =
    variant === 'profile' ? 185 : variant === 'poster' ? 500 : variant === 'still' ? 780 : 1280;
  return {
    src: `${base}/w${fallbackWidth}${path}`,
    srcSet: widths.length > 1 ? widths.map((w) => `${base}/w${w}${path} ${w}w`).join(', ') : undefined,
    sizes,
    remote: true,
  };
}

/** Two-letter code → emoji is deliberately NOT used; flags are inline SVG components. */
export function flagCode(code: string): string {
  return code.toUpperCase();
}
