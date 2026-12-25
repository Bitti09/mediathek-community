/**
 * Image origin: a bunny.net Pull Zone proxying https://image.tmdb.org.
 * Fixed on purpose — no environment variable.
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

/**
 * Image paths in the catalog are either:
 *  - local paths like `/demo/art/…` (our own demo artwork), or
 *  - TMDB paths like `/abc.jpg`, loaded via the image CDN
 *    (`https://img.mediathek.community`, a bunny.net Pull Zone proxying TMDB).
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

  const base = `${getImageCdnOrigin()}/t/p`;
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
