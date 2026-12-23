import { readRuntimeEnv } from './runtime-env';

export function getImageCdnOrigin(): string {
  const configured = readRuntimeEnv('PUBLIC_IMAGE_CDN_BASE');
  return (configured || 'https://image.tmdb.org').replace(/\/+$/, '');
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
 *  - TMDB paths like `/abc.jpg`, loaded via `PUBLIC_IMAGE_CDN_BASE` (e.g. Bunny
 *    Pull Zone `https://mediathek-img.b-cdn.net`) or TMDB directly.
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
