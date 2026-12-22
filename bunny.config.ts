import { defineConfig } from 'astro-adapter-bunny/config';

// Read by the deploy actions (voorhoede/astro-adapter-bunny), not by the build.
export default defineConfig({
  storage: { region: 'DE' },
  pullZone: {
    regions: ['EU'],
    minimumTls: '1.2',
    // No visitor IPs in the logs — the site stands on running no tracking.
    anonymizeIps: true,
  },
});