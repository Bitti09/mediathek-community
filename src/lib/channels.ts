/**
 * Channel marks are intentionally typographic by default.
 *
 * If a broadcaster's logo usage guidelines allow displaying its mark, place the
 * unmodified SVG in `public/channels/<broadcaster>.svg` and register it here.
 * Channel marks may only be rendered in the card channel label and on the
 * outbound "Watch at …" button — never in the site identity, header, hero,
 * footer, social images or favicon. Keep a note of the source and permission.
 */
export const CHANNEL_LOGOS: Record<string, string> = {
  // 'broadcaster-key': '/channels/broadcaster-key.svg',
};

export function channelLogo(broadcaster: string): string | undefined {
  return CHANNEL_LOGOS[broadcaster.toLowerCase()];
}
