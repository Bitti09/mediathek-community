/**
 * Reusable Bunny Storage HTTP API client for the `mediathek-img` Storage Zone.
 * Resolves the zone password from BUNNY_STORAGE_PASSWORD or looks it up via
 * BUNNYNET_API_KEY (never logged).
 */
export const DEFAULT_STORAGE_ZONE = process.env.BUNNY_STORAGE_ZONE || 'mediathek-img';

const REGION_HOSTS = {
  DE: 'storage.bunnycdn.com',
  '': 'storage.bunnycdn.com',
  UK: 'uk.storage.bunnycdn.com',
  NY: 'ny.storage.bunnycdn.com',
  LA: 'la.storage.bunnycdn.com',
  SG: 'sg.storage.bunnycdn.com',
  SE: 'se.storage.bunnycdn.com',
  BR: 'br.storage.bunnycdn.com',
  JH: 'jh.storage.bunnycdn.com',
  SYD: 'syd.storage.bunnycdn.com',
};

export async function resolveStorageConfig(zoneName = DEFAULT_STORAGE_ZONE) {
  let password = process.env.BUNNY_STORAGE_PASSWORD || '';
  let region = (process.env.BUNNY_STORAGE_REGION || '').toUpperCase();

  if (!password && process.env.BUNNYNET_API_KEY) {
    const res = await fetch('https://api.bunny.net/storagezone', {
      headers: {
        AccessKey: process.env.BUNNYNET_API_KEY,
        accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`Bunny API lookup failed (${res.status}): ${await res.text()}`);
    }
    const zones = await res.json();
    const match = Array.isArray(zones) ? zones.find((z) => z.Name === zoneName) : null;
    if (!match) {
      throw new Error(`Storage zone "${zoneName}" not found on this Bunny account.`);
    }
    password = match.Password;
    region = String(match.Region || '').toUpperCase();
  }

  if (!password) {
    throw new Error('Set BUNNY_STORAGE_PASSWORD or BUNNYNET_API_KEY in .env.');
  }

  const host = REGION_HOSTS[region] || 'storage.bunnycdn.com';
  return { zoneName, password, region: region || 'DE', host };
}

export async function uploadToStorage(config, remotePath, buffer, contentType = 'image/jpeg') {
  const cleanPath = String(remotePath).replace(/^\/+/, '');
  const url = `https://${config.host}/${config.zoneName}/${cleanPath}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      AccessKey: config.password,
      'Content-Type': contentType,
    },
    body: buffer,
  });
  if (!res.ok) {
    throw new Error(`Storage PUT ${cleanPath} failed (${res.status})`);
  }
  return `/${cleanPath}`;
}

export async function listStorageDir(config, dirPath = '') {
  const clean = String(dirPath).replace(/^\/+|\/+$/g, '');
  const suffix = clean ? `${clean}/` : '';
  const url = `https://${config.host}/${config.zoneName}/${suffix}`;
  const res = await fetch(url, {
    headers: {
      AccessKey: config.password,
      accept: 'application/json',
    },
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Storage LIST ${suffix} failed (${res.status})`);
  return await res.json();
}

export function guessContentType(urlOrPath, headerType) {
  if (headerType && headerType.startsWith('image/')) return headerType.split(';')[0].trim();
  const lower = String(urlOrPath).toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

export async function downloadAndUpload(config, upstreamUrl, remotePath, existingSet = null) {
  const cleanPath = String(remotePath).replace(/^\/+/, '');
  if (existingSet && existingSet.has(cleanPath)) {
    return { status: 'skipped', path: cleanPath };
  }
  const res = await fetch(upstreamUrl, {
    headers: { 'User-Agent': 'Mediathek.community/1.0 (+https://mediathek.community)' },
  });
  if (!res.ok) {
    return { status: 'failed', path: cleanPath, error: `HTTP ${res.status}` };
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  const contentType = guessContentType(upstreamUrl, res.headers.get('content-type'));
  await uploadToStorage(config, cleanPath, bytes, contentType);
  if (existingSet) existingSet.add(cleanPath);
  return { status: 'uploaded', path: cleanPath, bytes: bytes.length };
}
